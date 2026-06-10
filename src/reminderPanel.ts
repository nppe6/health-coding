import * as vscode from "vscode";
import { ReminderKind, REMINDER_COPY } from "./config";

/**
 * 强制性全屏提醒弹窗。
 *
 * VS Code 没有真正的"锁定 UI"API，因此我们用一组手段尽可能逼近"不可关闭的模态"：
 *  1. 在 ViewColumn.One 创建占满编辑区的 Webview，并夺取焦点；
 *  2. 设置上下文键 `healthCoding.reminderActive`，配合 package.json 里的 keybindings
 *     把 Esc / Ctrl+W / 命令面板等常见逃逸入口拦截为 no-op；
 *  3. 监听 onDidDispose —— 若用户在确认前关闭面板，立即重新弹出；
 *  4. 监听 onDidChangeViewState —— 若面板失去可见/激活状态，强制重新 reveal；
 *  5. 只有点击弹窗内的确认按钮，才会真正销毁面板并解除锁定。
 *
 * 同一时刻只允许一个提醒存在；若两个计时器几乎同时触发，后者排队。
 */
export class ReminderPanel {
  private static current: ReminderPanel | undefined;
  /** 我们是否主动进入了禅模式（绑定到提醒的全局生命周期，跨 reopen 保持） */
  private static enteredZen = false;

  /** 是否有提醒正在展示 */
  static get isActive(): boolean {
    return ReminderPanel.current !== undefined;
  }

  /**
   * 展示一个强制提醒。
   * @param todayCount 含本次在内、今日该类提醒已完成的次数（用于正反馈文案；0 表示不展示）。
   * @param fullScreen 是否进入禅模式铺满全屏。
   * @returns 当用户点击确认后 resolve。
   */
  static show(
    kind: ReminderKind,
    confirmDelaySeconds: number,
    todayCount = 0,
    fullScreen = false
  ): Promise<void> {
    if (ReminderPanel.current) {
      // 已有提醒在展示 —— 不叠加，直接复用其完成 Promise。
      return ReminderPanel.current.donePromise;
    }
    const panel = new ReminderPanel(kind, confirmDelaySeconds, todayCount);
    ReminderPanel.current = panel;
    if (fullScreen && !ReminderPanel.enteredZen) {
      ReminderPanel.enteredZen = true;
      void vscode.commands.executeCommand("workbench.action.toggleZenMode");
    }
    return panel.donePromise;
  }

  /** 兜底：扩展停用/异常时，若仍处于我们开启的禅模式，尽量还原 */
  static forceExitZen(): void {
    if (ReminderPanel.enteredZen) {
      ReminderPanel.enteredZen = false;
      void vscode.commands.executeCommand("workbench.action.toggleZenMode");
    }
  }

  /** 强制把当前提醒置顶（计时器在锁定期间周期性调用，防止被绕过） */
  static keepInFront(): void {
    ReminderPanel.current?.reveal();
  }
  private readonly panel: vscode.WebviewPanel;
  private readonly donePromise: Promise<void>;
  private resolveDone!: () => void;
  private confirmed = false;
  private disposed = false;
  private readonly disposables: vscode.Disposable[] = [];

  private constructor(
    private readonly kind: ReminderKind,
    private readonly confirmDelaySeconds: number,
    private readonly todayCount: number
  ) {
    this.donePromise = new Promise<void>((resolve) => {
      this.resolveDone = resolve;
    });

    void vscode.commands.executeCommand("setContext", "healthCoding.reminderActive", true);

    this.panel = vscode.window.createWebviewPanel(
      "healthCoding.reminder",
      "🩺 健康提醒",
      { viewColumn: vscode.ViewColumn.One, preserveFocus: false },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        enableFindWidget: false,
      }
    );

    this.panel.webview.html = this.buildHtml();

    // 来自 webview 的确认消息
    this.disposables.push(
      this.panel.webview.onDidReceiveMessage((msg) => {
        if (msg?.type === "confirm") {
          this.confirmAndClose();
        }
      })
    );

    // 用户尝试手动关闭面板 —— 若尚未确认，立刻重开
    this.disposables.push(
      this.panel.onDidDispose(() => {
        if (this.confirmed || this.disposed) {
          return;
        }
        this.reopen();
      })
    );

    // 面板失去激活/可见 —— 强制拉回前台
    this.disposables.push(
      this.panel.onDidChangeViewState(() => {
        if (this.confirmed || this.disposed) {
          return;
        }
        if (!this.panel.visible || !this.panel.active) {
          this.reveal();
        }
      })
    );
  }

  private reveal(): void {
    if (this.disposed || this.confirmed) {
      return;
    }
    // 已在前台则跳过，避免每秒夺焦点造成抖动；仅在失焦/不可见时拉回。
    if (this.panel.active && this.panel.visible) {
      return;
    }
    try {
      this.panel.reveal(vscode.ViewColumn.One, false);
    } catch {
      /* 面板可能正在销毁，忽略 */
    }
  }

  /** onDidDispose 触发后的重新弹出（用户强行关闭面板的情况） */
  private reopen(): void {
    // 当前面板对象已死，新建一个顶替，复用同一个完成 Promise。
    const replacement = new ReminderPanel(
      this.kind,
      this.confirmDelaySeconds,
      this.todayCount
    );
    // 把完成回调转交给新面板
    replacement.donePromiseProxyResolve = this.resolveDone;
    ReminderPanel.current = replacement;
    this.cleanupLocalOnly();
  }

  /** 仅清理本对象的监听器，不动全局锁定状态（用于 reopen 接力） */
  private cleanupLocalOnly(): void {
    this.disposed = true;
    for (const d of this.disposables) {
      try {
        d.dispose();
      } catch {
        /* ignore */
      }
    }
    this.disposables.length = 0;
  }

  /** 供 reopen 接力使用：覆盖完成回调 */
  private set donePromiseProxyResolve(fn: () => void) {
    this.resolveDone = fn;
  }

  private confirmAndClose(): void {
    if (this.confirmed) {
      return;
    }
    this.confirmed = true;
    void vscode.commands.executeCommand("setContext", "healthCoding.reminderActive", false);

    this.cleanupLocalOnly();
    ReminderPanel.current = undefined;

    // 若提醒期间进入了禅模式，确认后还原
    ReminderPanel.forceExitZen();

    try {
      this.panel.dispose();
    } catch {
      /* ignore */
    }
    this.resolveDone();
  }

  private buildHtml(): string {
    const copy = REMINDER_COPY[this.kind];
    const nonce = makeNonce();
    const accent = this.kind === "sit" ? "#34d399" : "#38bdf8";
    const accent2 = this.kind === "sit" ? "#059669" : "#0284c7";
    const delay = Math.max(0, Math.floor(this.confirmDelaySeconds));
    const statsLine =
      this.todayCount > 0
        ? `今天第 ${this.todayCount} 次,继续保持 💪`
        : "";

    return /* html */ `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy"
  content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  :root {
    --accent: ${accent};
    --accent2: ${accent2};
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100vh; overflow: hidden;
    font-family: -apple-system, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
    color: #f8fafc;
    user-select: none;
  }
  body {
    display: flex; align-items: center; justify-content: center;
    background:
      radial-gradient(1200px 600px at 50% -10%, rgba(56,189,248,0.10), transparent 60%),
      linear-gradient(160deg, #0b1120 0%, #111827 100%);
    animation: fadein 420ms ease-out;
  }
  @keyframes fadein { from { opacity: 0; } to { opacity: 1; } }
  .card {
    text-align: center;
    padding: 56px 48px;
    max-width: 720px;
    width: min(90vw, 720px);
    background: rgba(255,255,255,0.03);
    border: 1px solid rgba(255,255,255,0.08);
    border-radius: 28px;
    box-shadow: 0 30px 80px rgba(0,0,0,0.55);
    backdrop-filter: blur(6px);
  }
  .emoji {
    font-size: 96px; line-height: 1;
    animation: float 2.6s ease-in-out infinite;
  }
  @keyframes float {
    0%,100% { transform: translateY(0); }
    50% { transform: translateY(-14px); }
  }
  h1 {
    margin: 28px 0 14px;
    font-size: 44px; font-weight: 800; letter-spacing: 1px;
    background: linear-gradient(90deg, var(--accent), #fff);
    -webkit-background-clip: text; background-clip: text; color: transparent;
  }
  p.subtitle {
    margin: 0 0 40px; font-size: 20px; line-height: 1.6;
    color: #cbd5e1;
  }
  button {
    appearance: none; border: none; cursor: pointer;
    font-size: 19px; font-weight: 700; color: #06251f;
    padding: 16px 40px; border-radius: 999px;
    background: linear-gradient(90deg, var(--accent), var(--accent2));
    box-shadow: 0 12px 28px rgba(0,0,0,0.35);
    transition: transform 120ms ease, opacity 200ms ease, filter 200ms ease;
    min-width: 240px;
  }
  button:hover:not(:disabled) { transform: translateY(-2px); filter: brightness(1.06); }
  button:active:not(:disabled) { transform: translateY(0); }
  button:disabled { cursor: not-allowed; opacity: 0.45; filter: grayscale(0.3); }
  .hint {
    margin-top: 22px; font-size: 14px; color: #64748b; min-height: 20px;
  }
  .stats {
    margin-top: 14px; font-size: 15px; color: var(--accent); font-weight: 600;
    min-height: 18px;
  }
  .ring {
    display: inline-flex; align-items: center; justify-content: center;
    width: 22px; height: 22px; margin-right: 8px; vertical-align: -5px;
    border: 3px solid rgba(255,255,255,0.25);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
  <div class="card">
    <div class="emoji">${copy.emoji}</div>
    <h1>${copy.title}</h1>
    <p class="subtitle">${copy.subtitle}</p>
    <button id="confirmBtn" disabled>${copy.button}</button>
    <div class="hint" id="hint"></div>
    <div class="stats">${statsLine}</div>
  </div>

<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const btn = document.getElementById("confirmBtn");
  const hint = document.getElementById("hint");
  const label = ${JSON.stringify(copy.button)};
  let remaining = ${delay};

  function tick() {
    if (remaining > 0) {
      hint.innerHTML = '<span class="ring"></span>请稍候 ' + remaining + ' 秒，认真休息一下…';
      btn.textContent = label + ' (' + remaining + ')';
      remaining -= 1;
      setTimeout(tick, 1000);
    } else {
      btn.disabled = false;
      btn.textContent = label;
      hint.textContent = "点击按钮即可继续工作";
      btn.focus();
    }
  }

  btn.addEventListener("click", () => {
    if (btn.disabled) return;
    btn.disabled = true;
    vscode.postMessage({ type: "confirm" });
  });

  // 阻止 webview 内部的右键菜单等干扰
  document.addEventListener("contextmenu", (e) => e.preventDefault());

  tick();
</script>
</body>
</html>`;
  }
}

function makeNonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 32; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}
