import * as vscode from "vscode";
import { affectsHealthCoding } from "./config";
import { TimerManager } from "./timerManager";
import { ReminderPanel } from "./reminderPanel";

let manager: TimerManager | undefined;

export function activate(context: vscode.ExtensionContext): void {
  manager = new TimerManager(context);
  manager.start();
  context.subscriptions.push({ dispose: () => manager?.dispose() });

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (affectsHealthCoding(e)) {
        manager?.applyConfig();
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("healthCoding.toggle", () => {
      manager?.togglePause();
    }),
    vscode.commands.registerCommand("healthCoding.resetTimers", () => {
      manager?.resetAll();
      vscode.window.setStatusBarMessage("🩺 计时器已重置", 2000);
    }),
    vscode.commands.registerCommand("healthCoding.testSit", () => {
      void manager?.testReminder("sit");
    }),
    vscode.commands.registerCommand("healthCoding.testDrink", () => {
      void manager?.testReminder("drink");
    }),
    vscode.commands.registerCommand("healthCoding.openSettings", () => {
      void vscode.commands.executeCommand(
        "workbench.action.openSettings",
        "@ext:nppe6.health-coding"
      );
    }),
    // 提醒锁定期间被绑定到逃逸快捷键的 no-op 命令
    vscode.commands.registerCommand("healthCoding.internalBlocked", () => {
      vscode.window.setStatusBarMessage(
        "⏳ 请先完成休息并点击确认按钮~",
        1500
      );
    })
  );
}

export function deactivate(): void {
  manager?.dispose();
  manager = undefined;
  ReminderPanel.forceExitZen();
  void vscode.commands.executeCommand("setContext", "healthCoding.reminderActive", false);
}
