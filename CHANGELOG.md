# Changelog

本项目所有重要变更都会记录在此文件。
格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.1.1] - 2026-06-10

### 修复 Fixed

- **空闲判定**：窗口失焦不再立即进入「空闲中」，改为统一按 `idleThresholdMinutes` 阈值判定（失焦后停止计活动时间，满阈值才冻结）。
- **暂停/恢复**：暂停期间冻结倒计时，恢复后从剩余时间继续，不再被重置成满间隔。

## [0.1.0] - 2026-06-10

### 新增 Added

- **双独立计时器**：久坐（默认 60 分钟）与喝水（默认 45 分钟）互不干扰，确认后各自重置。
- **强制全屏提醒**：到点弹出占满编辑区的 Webview 弹窗；拦截 `Esc` / `Ctrl+W` / 命令面板等逃逸入口，手动关闭会立即重新弹出。
- **强制等待**：确认按钮默认延迟 3 秒激活（可配 0–30 秒）。
- **空闲自动暂停**：离开电脑（无键鼠活动或窗口失焦）超过阈值时冻结倒计时，回来后自动继续，剩余时间原样保留。
- **状态持久化**：计时进度、暂停状态、今日统计保存至 `globalState`，`Reload Window` / 重启后不丢。
- **健康统计**：记录今日已起身 / 喝水次数，在状态栏 tooltip 与弹窗中展示正反馈。
- **全屏强制模式**（可选，默认关闭）：`healthCoding.fullScreenReminder` 开启后提醒时进入禅模式铺满全屏，确认后还原。
- **状态栏倒计时**：`🧍 mm:ss  💧 mm:ss`，点击可暂停 / 开启。
- 命令：启用/暂停、重置计时器、测试久坐/喝水提醒、打开设置。
- 配置项：久坐/喝水的启用与间隔、确认延迟、空闲自动暂停与阈值、状态栏开关、全屏模式。

[Unreleased]: https://github.com/nppe6/health-coding/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/nppe6/health-coding/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/nppe6/health-coding/releases/tag/v0.1.0
