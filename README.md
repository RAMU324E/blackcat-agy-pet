# blackcat-agy-pet（黑猫 AGY 桌宠）

基于 [Elainadesne/agy-catgirl-pet](https://github.com/Elainadesne/agy-catgirl-pet) 深度二次定制的 Antigravity 黑猫异色瞳桌面宠物插件。

采用 WebGL2 软变形与弹簧物理活立绘引擎、独立 Electron 透明悬浮窗，默认贴附在 Antigravity 窗口右下角，并通过 Antigravity Hooks 与 Sidecar 实时联动思考、工具执行、报错与完工状态。

## 核心特性

- **定制黑猫异色瞳立绘 + 6 套高清重绘表情**
  - 内置定制黑猫女仆异色瞳主角色（`assets/pet-custom/`），独立分层渲染主体、呆毛与弹簧物理尾巴。
  - 6 套像素级对齐的高清重绘面部表情：`blink`（闭眼）、`happy`（笑眼）、`smug`（得意坏笑）、`focus`（专注）、`shock`（惊讶）、`talk`（开口说话）。
  - 支持在侧边控制台实时切换 **黑猫定制皮肤（`custom`）** 与 **经典猫娘皮肤（`classic`）**，立绘坐标与分层 rig 自动适配。
- **90° 侧边探头贴边模式**
  - 支持 `stand`（正常站立）、`auto`（边缘自动探头）、`ears`（贴边露耳）、`head`（贴边探头）姿态切换。
  - 贴边状态下双爪固定抓紧 Antigravity 右边框，语音气泡自动切换至左侧方向尾巴，避免遮挡对话区域。
- **极简哑光深灰气泡**
  - 哑光深灰高对比度气泡卡片，搭配无缝 SVG 指向尾巴与状态圆点，去除冗余闪烁动效，融入 Antigravity 暗色工作区。
- **静默 Antigravity 额度胶囊与详情卡片**
  - 支持 `pill`（底部胶囊）/ `click`（点击展开）/ `always`（常驻卡片）/ `off`（关闭）四种显示模式，可按 `auto` / `gemini` / `claude` 聚焦模型组。
  - 展示 5h 窗口与周额度百分比、重置倒计时，以及当前会话轮次与工具调用统计。
  - 默认直接读取 `agy-powertools` 的本地缓存（`~/.gemini/antigravity/plugin_data/agy-powertools/quota-samples.json`），零后台子进程、无 Windows CMD 黑框闪烁；未安装 `agy-powertools` 时，也可通过面板手动点击刷新按钮按需触发一次 `agy usage --json` 读取。
- **Windows 11 + Electron 35 稳定性增强**
  - 修复 Antigravity 最小化时被误判为失联而脱附到桌面的问题（仅匹配 `antigravity` 进程并在尺寸过滤前检测 `IsIconic`）。
  - 修复 `transparent: true, focusable: false` 窗口在 Alt-Tab 失焦或 Windows 录屏/截图遮罩后永久丧失拖拽交互的问题：以渲染层可见性切换与 WebGL 暂停替代 `win.hide()` / `win.showInactive()`，并结合主进程 `GetCursorPos` 命中轮询与 60fps 拖拽循环保证恢复后即可自由拖动。

## 目录结构

```text
blackcat-agy-pet/
├── assets/
│   ├── pet-custom/          # 定制黑猫异色瞳立绘、6 套高清重绘表情与侧边猫爪
│   └── pet/                 # 经典猫娘立绘资源（双皮肤热切用）
├── desktop/
│   ├── main.cjs             # Electron 透明悬浮窗、托盘、贴附与主进程拖拽
│   ├── preload.cjs          # 安全 IPC 桥接
│   └── window-tracker.cjs   # Win32 DWM 窗口追踪器
├── renderer/
│   ├── overlay.html / .js   # 桌面透明悬浮层（立绘 + 气泡 + 额度胶囊）
│   ├── panel.html / .js     # Antigravity 侧边控制面板
│   └── pet-engine/          # WebGL2 软变形、弹簧物理、双皮肤 rig 与对话引擎
├── server/
│   └── index.mjs            # 本地 Hub 服务、SSE 事件流、静默额度读取与桌面托管
├── sidecars/catgirl-pet/
│   └── sidecar.json         # Antigravity Sidecar 声明
├── scripts/
│   ├── hook-bridge.mjs      # Antigravity Hooks 事件桥接脚本
│   ├── install-agy-plugin.ps1 # Windows 一键安装脚本
│   └── launch-desktop.mjs   # 独立启动悬浮窗脚本
├── hooks.json               # Antigravity Hooks 配置
└── plugin.json              # Antigravity Plugin 元信息
```

## 安装与使用（Windows）

### 方式一：一键脚本安装（推荐）

```powershell
git clone https://github.com/RAMU324E/blackcat-agy-pet.git
cd blackcat-agy-pet
powershell -ExecutionPolicy Bypass -File scripts/install-agy-plugin.ps1 -LocalCopy
```

脚本会自动完成以下操作：
1. 复制插件到 `~/.gemini/config/plugins/blackcat-agy-pet`；
2. 将 `hooks.json` 中的 `hook-bridge.mjs` 自动写入当前机器的绝对路径；
3. 安装 Electron 依赖。

安装完成后，在 Antigravity 中打开 **Customizations / Plugins** 启用 `blackcat-agy-pet`，并在 Sidecar 列表中启动 **黑猫桌宠** 即可自动拉起桌面悬浮黑猫。

### 方式二：本地开发 / 独立调试

```powershell
npm install
npm start
```

默认监听 `http://127.0.0.1:17342`：
- 控制面板：`http://127.0.0.1:17342/panel`
- 悬浮层调试页：`http://127.0.0.1:17342/overlay`
- 状态检查：`http://127.0.0.1:17342/api/state`

## 交互说明

- **左键拖动**：自由调整在 Antigravity 窗口内的位置；拖至右边框附近松手自动吸附进入 90° 侧边探头模式。
- **左键轻点**：互动戳一戳，随机触发表情与吐槽气泡。
- **右键菜单 / 系统托盘**：快速切换皮肤、贴边姿态、缩放比例、额度显示模式、睡眠或隐藏。

## 致谢与许可

- 本项目基于 [Elainadesne/agy-catgirl-pet](https://github.com/Elainadesne/agy-catgirl-pet)（MIT License）开发，感谢原作者设计的 WebGL2 软变形与弹簧物理活立绘框架以及 Antigravity Sidecar/Hooks 集成架构。
- 本仓库同样以 **MIT License** 开源，详见 [LICENSE](LICENSE)。
