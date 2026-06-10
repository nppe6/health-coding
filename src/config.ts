import * as vscode from "vscode";

/** 提醒类型：久坐 / 喝水 */
export type ReminderKind = "sit" | "drink";

/** 单个提醒的运行时配置 */
export interface ReminderSettings {
  enabled: boolean;
  /** 间隔，单位毫秒 */
  intervalMs: number;
}

/** 全局生效配置快照 */
export interface HealthConfig {
  sit: ReminderSettings;
  drink: ReminderSettings;
  /** 确认按钮激活前的强制等待秒数 */
  confirmDelaySeconds: number;
  showStatusBar: boolean;
  /** 提醒时进入禅模式铺满全屏 */
  fullScreenReminder: boolean;
  /** 空闲自动暂停开关 */
  idleAutoPauseEnabled: boolean;
  /** 判定为空闲的无活动时长，单位毫秒 */
  idleThresholdMs: number;
}

const SECTION = "healthCoding";

/** 从 settings.json 读取并归一化配置 */
export function readConfig(): HealthConfig {
  const cfg = vscode.workspace.getConfiguration(SECTION);

  const sitInterval = clampMinutes(cfg.get<number>("sitReminder.interval", 60));
  const drinkInterval = clampMinutes(cfg.get<number>("drinkReminder.interval", 45));

  return {
    sit: {
      enabled: cfg.get<boolean>("sitReminder.enabled", true),
      intervalMs: sitInterval * 60_000,
    },
    drink: {
      enabled: cfg.get<boolean>("drinkReminder.enabled", true),
      intervalMs: drinkInterval * 60_000,
    },
    confirmDelaySeconds: clampDelay(cfg.get<number>("confirmDelaySeconds", 3)),
    showStatusBar: cfg.get<boolean>("showStatusBar", true),
    fullScreenReminder: cfg.get<boolean>("fullScreenReminder", false),
    idleAutoPauseEnabled: cfg.get<boolean>("idleAutoPause.enabled", true),
    idleThresholdMs: clampIdleMinutes(cfg.get<number>("idleThresholdMinutes", 5)) * 60_000,
  };
}

/** 配置项是否属于本扩展 */
export function affectsHealthCoding(e: vscode.ConfigurationChangeEvent): boolean {
  return e.affectsConfiguration(SECTION);
}

function clampMinutes(v: number): number {
  if (!Number.isFinite(v) || v < 1) {
    return 1;
  }
  return Math.min(v, 480);
}

function clampDelay(v: number): number {
  if (!Number.isFinite(v) || v < 0) {
    return 0;
  }
  return Math.min(v, 30);
}

function clampIdleMinutes(v: number): number {
  if (!Number.isFinite(v) || v < 1) {
    return 1;
  }
  return Math.min(v, 60);
}

/** 每种提醒展示的文案 */
export const REMINDER_COPY: Record<
  ReminderKind,
  { emoji: string; title: string; subtitle: string; button: string }
> = {
  sit: {
    emoji: "🧍",
    title: "该起身活动了！",
    subtitle: "休息一下眼睛，站起来伸展身体，走动走动。",
    button: "已休息，继续工作",
  },
  drink: {
    emoji: "💧",
    title: "该喝水了！",
    subtitle: "补充水分，保持健康，给身体充个电。",
    button: "已喝水，继续工作",
  },
};
