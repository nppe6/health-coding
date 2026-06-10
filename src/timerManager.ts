import * as vscode from "vscode";
import { HealthConfig, ReminderKind, readConfig, REMINDER_COPY } from "./config";
import { ReminderPanel } from "./reminderPanel";

interface TimerState {
  /** 下次提醒的目标时间戳(ms)；undefined 表示该提醒已禁用 */
  dueAt?: number;
}

/** 持久化的运行时状态 */
interface PersistState {
  sitDueAt?: number;
  drinkDueAt?: number;
  paused: boolean;
}

/** 持久化的今日统计 */
interface StatsState {
  date: string;
  sit: number;
  drink: number;
}

const PERSIST_KEY = "healthCoding.persist.v1";
const STATS_KEY = "healthCoding.stats.v1";

/**
 * 管理久坐 / 喝水两个独立计时器，并负责：
 *  - 到点触发强制提醒；
 *  - 确认后重置对应计时器；
 *  - 状态栏倒计时展示；
 *  - 锁定期间周期性把提醒拉回前台；
 *  - 空闲自动暂停（离开电脑时冻结倒计时）；
 *  - 计时进度 / 暂停状态 / 今日统计持久化。
 *
 * 采用单一 1s 心跳轮询而非两个 setTimeout，便于状态栏刷新与暂停/恢复。
 */
export class TimerManager {
  private config: HealthConfig;
  private readonly state: Record<ReminderKind, TimerState> = {
    sit: {},
    drink: {},
  };

  /** 全局暂停开关（通过命令切换） */
  private paused = false;
  /** 正在处理某个提醒（防止心跳重入） */
  private handling = false;

  /** 空闲检测 */
  private lastActivityAt = Date.now();
  private lastTickAt = Date.now();

  /** 今日统计 */
  private stats: StatsState;

  private heartbeat?: ReturnType<typeof setInterval>;
  private readonly statusBar: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly context: vscode.ExtensionContext) {
    this.config = readConfig();
    this.stats = this.loadStats();
    this.statusBar = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100
    );
    this.statusBar.command = "healthCoding.toggle";

    if (!this.restoreState()) {
      this.scheduleAll();
    }
    this.subscribeActivity();
  }

  start(): void {
    this.heartbeat = setInterval(() => this.onTick(), 1000);
    this.refreshStatusBar();
  }

  dispose(): void {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = undefined;
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
    this.statusBar.dispose();
  }

  /** 配置变更后重新应用（保留仍启用计时器的剩余时间，新启用的重新计时） */
  applyConfig(): void {
    const prev = this.config;
    this.config = readConfig();
    this.reschedule("sit", prev.sit.intervalMs);
    this.reschedule("drink", prev.drink.intervalMs);
    this.persist();
    this.refreshStatusBar();
  }

  /** 切换全局暂停 */
  togglePause(): void {
    this.paused = !this.paused;
    // 暂停期间倒计时被 onTick 冻结(dueAt 随真实时间顺延)，剩余时间保持不变，
    // 恢复后自然从剩余处继续，无需重置。
    this.persist();
    this.refreshStatusBar();
    vscode.window.setStatusBarMessage(
      this.paused ? "🩺 健康提醒已暂停" : "🩺 健康提醒已开启",
      2500
    );
  }

  /** 重置所有计时器 */
  resetAll(): void {
    this.scheduleAll();
    this.persist();
    this.refreshStatusBar();
  }

  /** 手动触发一次提醒（测试用），不影响排程，不计入统计 */
  async testReminder(kind: ReminderKind): Promise<void> {
    await this.fire(kind, /* resetAfter */ false);
  }

  // ---- 内部实现 ----

  private scheduleAll(): void {
    this.schedule("sit");
    this.schedule("drink");
  }

  private schedule(kind: ReminderKind): void {
    const s = this.config[kind];
    this.state[kind].dueAt = s.enabled ? Date.now() + s.intervalMs : undefined;
  }

  /** 配置变更：仅当间隔或启用状态变化时调整 dueAt */
  private reschedule(kind: ReminderKind, prevIntervalMs: number): void {
    const s = this.config[kind];
    const st = this.state[kind];

    if (!s.enabled) {
      st.dueAt = undefined;
      return;
    }
    // 之前禁用、现在启用 -> 重新计时
    if (st.dueAt === undefined) {
      st.dueAt = Date.now() + s.intervalMs;
      return;
    }
    // 间隔变化 -> 按差值平移到点时间
    if (s.intervalMs !== prevIntervalMs) {
      st.dueAt = st.dueAt - prevIntervalMs + s.intervalMs;
      if (st.dueAt < Date.now()) {
        st.dueAt = Date.now() + 1000;
      }
    }
  }

  private onTick(): void {
    const now = Date.now();
    const elapsed = Math.max(0, now - this.lastTickAt);
    this.lastTickAt = now;

    // 锁定期间：把提醒拉回前台，状态栏照常刷新
    if (ReminderPanel.isActive) {
      ReminderPanel.keepInFront();
      this.refreshStatusBar();
      return;
    }

    if (this.paused) {
      // 暂停期间冻结倒计时：顺延 dueAt，保持剩余时间不变，恢复后继续
      this.freeze(now, elapsed);
      this.refreshStatusBar();
      return;
    }

    // 空闲冻结：顺延未到点的 dueAt，保持剩余时间不变，且不触发提醒
    if (this.isIdle(now)) {
      this.freeze(now, elapsed);
      this.refreshStatusBar(/* idle */ true);
      return;
    }

    this.refreshStatusBar();

    if (this.handling) {
      return;
    }

    // 久坐优先于喝水（仅当两者同 tick 到点时）
    const due: ReminderKind | undefined =
      this.isDue("sit", now) ? "sit" : this.isDue("drink", now) ? "drink" : undefined;

    if (due) {
      void this.fire(due, /* resetAfter */ true);
    }
  }

  private isIdle(now: number): boolean {
    if (!this.config.idleAutoPauseEnabled) {
      return false;
    }
    // 仅以"距上次活动的时长"判定空闲。窗口失焦不立即算空闲——
    // 失焦后不再刷新 lastActivityAt，自然在阈值满后才进入空闲。
    return now - this.lastActivityAt > this.config.idleThresholdMs;
  }

  /** 冻结倒计时：把未到点的 dueAt 顺延 elapsed，保持剩余时间不变（暂停/空闲共用） */
  private freeze(now: number, elapsed: number): void {
    for (const kind of ["sit", "drink"] as const) {
      const dueAt = this.state[kind].dueAt;
      if (dueAt !== undefined && dueAt > now) {
        this.state[kind].dueAt = dueAt + elapsed;
      }
    }
  }

  private isDue(kind: ReminderKind, now: number): boolean {
    const dueAt = this.state[kind].dueAt;
    return dueAt !== undefined && now >= dueAt;
  }

  private async fire(kind: ReminderKind, resetAfter: boolean): Promise<void> {
    this.handling = true;
    try {
      // 真实提醒预先计入"今天第 N 次"用于弹窗文案
      const todayCount = resetAfter ? this.todayCountFor(kind) + 1 : 0;
      await ReminderPanel.show(
        kind,
        this.config.confirmDelaySeconds,
        todayCount,
        this.config.fullScreenReminder
      );
      if (resetAfter) {
        // 用户已确认 -> 累加统计并重置该计时器
        this.bumpStats(kind);
        this.schedule(kind);
        this.persist();
      }
    } finally {
      this.handling = false;
      this.refreshStatusBar();
    }
  }

  private refreshStatusBar(idle = false): void {
    if (!this.config.showStatusBar) {
      this.statusBar.hide();
      return;
    }

    if (this.paused) {
      this.statusBar.text = "$(debug-pause) 健康提醒已暂停";
      this.statusBar.tooltip = this.buildTooltip("点击开启久坐/喝水提醒");
      this.statusBar.show();
      return;
    }

    if (idle) {
      this.statusBar.text = "$(coffee) 空闲中";
      this.statusBar.tooltip = this.buildTooltip("检测到你已离开，倒计时已冻结；回来即自动继续");
      this.statusBar.show();
      return;
    }

    const parts: string[] = [];
    const sit = this.formatRemaining("sit");
    const drink = this.formatRemaining("drink");
    if (sit) {
      parts.push(`${REMINDER_COPY.sit.emoji} ${sit}`);
    }
    if (drink) {
      parts.push(`${REMINDER_COPY.drink.emoji} ${drink}`);
    }

    if (parts.length === 0) {
      this.statusBar.text = "$(heart) 健康提醒";
      this.statusBar.tooltip = this.buildTooltip("久坐与喝水提醒均已禁用，点击切换");
    } else {
      this.statusBar.text = parts.join("  ");
      this.statusBar.tooltip = this.buildTooltip(
        "距离下次提醒的倒计时 (久坐 / 喝水)，点击可暂停/开启"
      );
    }
    this.statusBar.show();
  }

  private buildTooltip(headline: string): vscode.MarkdownString {
    const md = new vscode.MarkdownString(
      `${headline}\n\n今日已完成　${REMINDER_COPY.sit.emoji} ×${this.stats.sit}　${REMINDER_COPY.drink.emoji} ×${this.stats.drink}`
    );
    md.supportThemeIcons = true;
    return md;
  }

  /** 返回 "mm:ss"；禁用则返回空串 */
  private formatRemaining(kind: ReminderKind): string {
    const dueAt = this.state[kind].dueAt;
    if (dueAt === undefined) {
      return "";
    }
    const ms = Math.max(0, dueAt - Date.now());
    const totalSec = Math.ceil(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  // ---- 活动监听（空闲检测） ----

  private subscribeActivity(): void {
    const markActive = () => {
      this.lastActivityAt = Date.now();
    };
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument(markActive),
      vscode.window.onDidChangeTextEditorSelection(markActive),
      vscode.window.onDidChangeActiveTextEditor(markActive),
      vscode.window.onDidChangeWindowState((e) => {
        // 重新聚焦 VS Code 视为一次活动；失焦不处理，让 lastActivityAt 停住，
        // 经过空闲阈值后才进入空闲（而非一失焦就空闲）。
        if (e.focused) {
          this.lastActivityAt = Date.now();
        }
      })
    );
  }

  // ---- 持久化 ----

  /** 恢复计时进度与暂停状态；返回是否已成功恢复 dueAt */
  private restoreState(): boolean {
    const saved = this.context.globalState.get<PersistState>(PERSIST_KEY);
    if (!saved) {
      return false;
    }
    this.paused = saved.paused;

    const now = Date.now();
    const apply = (kind: ReminderKind, dueAt?: number): void => {
      const s = this.config[kind];
      if (!s.enabled) {
        this.state[kind].dueAt = undefined;
        return;
      }
      // 已过期（reload 期间到点）则从现在重新计，避免一打开就弹
      this.state[kind].dueAt =
        dueAt !== undefined && dueAt > now ? dueAt : now + s.intervalMs;
    };
    apply("sit", saved.sitDueAt);
    apply("drink", saved.drinkDueAt);
    return true;
  }

  private persist(): void {
    const data: PersistState = {
      sitDueAt: this.state.sit.dueAt,
      drinkDueAt: this.state.drink.dueAt,
      paused: this.paused,
    };
    void this.context.globalState.update(PERSIST_KEY, data);
  }

  // ---- 统计 ----

  private loadStats(): StatsState {
    const today = this.todayKey();
    const saved = this.context.globalState.get<StatsState>(STATS_KEY);
    if (saved && saved.date === today) {
      return saved;
    }
    return { date: today, sit: 0, drink: 0 };
  }

  private todayCountFor(kind: ReminderKind): number {
    // 跨天时归零
    if (this.stats.date !== this.todayKey()) {
      this.stats = { date: this.todayKey(), sit: 0, drink: 0 };
    }
    return this.stats[kind];
  }

  private bumpStats(kind: ReminderKind): void {
    const today = this.todayKey();
    if (this.stats.date !== today) {
      this.stats = { date: today, sit: 0, drink: 0 };
    }
    this.stats[kind] += 1;
    void this.context.globalState.update(STATS_KEY, this.stats);
  }

  private todayKey(): string {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  }
}
