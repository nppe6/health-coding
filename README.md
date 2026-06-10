# Health Coding 健康编码提醒

一款守护程序员健康的 VS Code / Cursor 插件：**久坐**与**喝水**的强制全屏提醒。到点后弹出一个几乎不可关闭的模态窗口，必须点击确认按钮才能继续编码。

## 功能 Features

- **两个独立计时器**：久坐（默认 60 分钟）、喝水（默认 45 分钟），互不干扰，确认后各自重置。
- **强制全屏提醒**：到点弹出占满编辑区的 Webview 弹窗，并拦截 `Esc` / `Ctrl+W` / 命令面板等常见逃逸入口；尝试手动关闭会立即重新弹出。
- **强制等待**：确认按钮默认延迟 3 秒激活（可配置 0–30 秒），确保提醒被注意到。
- **空闲自动暂停**：离开电脑（无键鼠活动或窗口失焦）超过阈值时自动冻结倒计时，回来后继续 —— 避免一坐下就被弹。
- **状态持久化**：计时进度、暂停状态、今日统计都会保存，`Reload Window` 或重启后不丢。
- **健康统计**：记录今日已起身 / 喝水次数，在状态栏 tooltip 与弹窗里展示正反馈。
- **状态栏倒计时**：`🧍 mm:ss  💧 mm:ss`，点击可暂停 / 开启。
- **极简配置**：核心只暴露间隔与启用开关。

> ⚠️ 说明：VS Code 扩展 API 没有真正的"锁定操作系统 UI"能力。本插件在 VS Code 窗口内尽最大可能逼近"不可关闭模态"，但无法阻止你切到别的应用或物理关闭编辑器。它的目标是"强提醒"，而非系统级强制。

## 配置项 Settings

| 配置键 | 默认 | 说明 |
| --- | --- | --- |
| `healthCoding.sitReminder.enabled` | `true` | 启用久坐提醒 |
| `healthCoding.sitReminder.interval` | `60` | 久坐间隔（分钟，1–480） |
| `healthCoding.drinkReminder.enabled` | `true` | 启用喝水提醒 |
| `healthCoding.drinkReminder.interval` | `45` | 喝水间隔（分钟，1–480） |
| `healthCoding.confirmDelaySeconds` | `3` | 确认按钮激活前的等待秒数（0–30） |
| `healthCoding.idleAutoPause.enabled` | `true` | 空闲时自动冻结倒计时 |
| `healthCoding.idleThresholdMinutes` | `5` | 判定为空闲的无活动时长（分钟，1–60） |
| `healthCoding.showStatusBar` | `true` | 是否显示状态栏倒计时 |

## 命令 Commands

- `Health Coding: 启用/暂停提醒`
- `Health Coding: 重置所有计时器`
- `Health Coding: 测试久坐提醒` / `测试喝水提醒`
- `Health Coding: 打开设置`

## 开发 Development

```bash
npm install
npm run compile        # 单次构建（类型检查 + 打包）
npm run watch          # 监听构建，改动自动重编
```

## 实际测试 How to Test

本插件是 VS Code 扩展，**不能**直接用 `node` 运行，必须在「扩展开发宿主」里测。

### 第一步：启动调试

1. 用 VS Code 打开本项目目录（`d:\work\easy\Health-Coding`）。
2. 先跑一次 `npm install`（只需一次）。
3. 按 **`F5`**（或菜单 运行 → 启动调试）。VS Code 会自动构建并弹出一个新窗口，标题带 `[扩展开发主机]` / `[Extension Development Host]`，这个新窗口里已经加载了本插件。
4. 看新窗口**右下角状态栏**，应出现 `🧍 60:00  💧 45:00` 的倒计时——说明插件已激活。

> 若按 F5 没反应，确认 [.vscode/launch.json](.vscode/launch.json) 存在；它已配好 `preLaunchTask` 自动构建。

### 第二步：立即预览弹窗（不用等 60 分钟）

在「扩展开发主机」窗口里按 `Ctrl+Shift+P` 打开命令面板，运行：

- **`Health Coding: 测试久坐提醒`** → 立刻弹出久坐全屏弹窗
- **`Health Coding: 测试喝水提醒`** → 立刻弹出喝水全屏弹窗

弹窗里观察：确认按钮先灰着倒数 3 秒 → 然后激活 → 点击后弹窗关闭。

### 第三步：逐项验证四类功能

| 功能 | 怎么测 | 预期 |
| --- | --- | --- |
| **强制模态** | 弹窗出现后，试按 `Esc`、`Ctrl+W`，或点别的编辑器 | 关不掉 / 立刻被拉回；底部状态栏提示「请先完成休息并点击确认」 |
| **内部命令已隐藏** | 命令面板搜 `internal` | 搜不到 `internalBlocked`（修复项） |
| **真实到点** | 设置里把 `sitReminder.interval` 改成 `1`（分钟），等 1 分钟 | 自动弹出久坐提醒 |
| **空闲自动暂停** | 把 `idleThresholdMinutes` 改成 `1`，触发倒计时后**停手 1 分钟**（别动键鼠） | 状态栏变 `$(coffee) 空闲中`，倒计时冻结；敲一下键盘 → 恢复倒数 |
| **状态持久化** | 让倒计时走一会 → 命令面板运行 `Developer: Reload Window` | 重载后倒计时**从上次进度继续**，不归零；暂停状态也保留 |
| **健康统计** | 用「测试久坐提醒」确认几次 → 鼠标悬停状态栏 | tooltip 显示「今日已完成 🧍×N 💧×N」；弹窗里显示「今天第 N 次」 |

> 修改设置：在「扩展开发主机」窗口里 `Ctrl+,` 打开设置，搜 `Health Coding` 即可调；改完即时生效（无需重启）。

### 第四步（可选）：打包成 .vsix 真正安装

确认无误后，可打包成安装包，在日常使用的 VS Code 里长期使用：

```bash
npm install -g @vscode/vsce
vsce package                       # 生成 health-coding-0.1.0.vsix
```

然后在 VS Code 里：命令面板 → `Extensions: Install from VSIX...` → 选刚生成的 `.vsix` 文件。

> 注：`vsce package` 可能提示缺少 `repository`、`LICENSE` 等字段，仅为警告，不影响本地安装；如需发布到市场再补全。

## 实现要点

- `src/timerManager.ts`：1 秒心跳轮询驱动两个独立 `dueAt` 时间戳，负责到点触发、状态栏刷新、暂停/恢复、配置热更新、空闲冻结、持久化与统计。基于墙钟时间，电脑休眠唤醒后能正确触发。
- `src/reminderPanel.ts`：创建 `WebviewPanel`，通过 `onDidDispose` 重开、`onDidChangeViewState` 拉回前台、上下文键 + keybindings 拦截逃逸来逼近强制模态；已加可见性判断避免每秒夺焦点。
- `src/config.ts`：读取并归一化 `settings.json` 配置（含间隔/延迟/空闲阈值的边界裁剪）。
- `src/extension.ts`：注册命令、监听配置变更、注入 `context` 用于持久化。
