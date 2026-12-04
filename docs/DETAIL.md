# Chrome 调试连接

在 DSH 侧栏左下角（与 Settings 等侧栏底部操作按钮同排）固定展示一个宽屏状态胶囊（Chrome 图标 + 状态文案 + 状态指示点），
无论处于会话页、新建会话首页还是插件/设置面板，位置与样式都完全统一。不用悬停就能直接看出当前连接状态，
悬停或键盘聚焦时向上弹出结构化状态卡片，展示 **DSH MCP ↔ Chrome** 链路节点、CDP 端口、MCP 进程 PID、报错详情与下一步操作提示。解决一个具体痛点：
**Chrome 的「Allow remote debugging?」授权框是按 WebSocket 连接弹的**，而 chrome-devtools MCP
只在第一次真正用到浏览器时才建立那条连接——于是授权框经常在你不在屏幕前的时候冒出来，工具调用
只能干等到超时。

这个按钮把那一次授权提前到你方便的时候：看到「未连接」就点一下，去 Chrome 点 Allow，之后**整个 DSH
进程生命周期内所有会话、所有工作区都复用这条连接**，不会再弹。

## 状态含义

| 胶囊样式 | 图标与标识 | 含义 |
| --- | --- | --- |
| 绿色胶囊 · `已连接` | 彩色 Chrome 图标 + 绿点 | 已连接：`mcp__chrome-devtools__*` 工具可以直接用；悬停可见 CDP 端口、PID 与连通时间（点击重新检测） |
| 中性实线胶囊 · `未连接` | 单色 Chrome 图标 + 空心点 | Chrome 远程调试端口已就绪但尚未建立 MCP 连接：点一下发起连接，Chrome 会请求一次授权 |
| 琥珀胶囊 · `等待授权…` | 彩色 Chrome 图标 + 旋转授权弧 + 闪烁黄点 | 连接中：请切到 Chrome 弹窗里点 Allow |
| 红色胶囊 · `连接失败` | 红色调 Chrome 图标 + 红点 | 最近一次连接失败：悬停卡片可看完整错误原因，点击可重试 |
| 虚线灰胶囊 · `无 Chrome` | 弱化斜线 Chrome 图标 + 灰点 | Chrome 没开、已崩溃退出，或 `chrome://inspect/#remote-debugging` 开关未打开（点击重新检测） |
| 虚线灰胶囊 · `无 MCP` | 弱化 Chrome 图标 + 灰点 | `chrome-devtools` MCP 工具尚未在宿主注册（点击重新检测） |

## 它是怎么判定状态的

不调用任何浏览器工具（否则每次轮询都会弹授权框），只做四件事：

1. 检查宿主工具注册表是否已存在目标 MCP 工具（默认 `mcp__chrome-devtools__list_pages`）；
2. 读 `<User Data>/DevToolsActivePort` 拿到 Chrome 当前的 CDP 端口；
3. `netstat -ano`（同时覆盖 IPv4 / IPv6）确认回环端口确实处于 `LISTENING`（避免 Chrome 崩溃残留的过期文件误判），再查找远端为回环该端口且状态为 `ESTABLISHED` 的属主 PID；
4. 对新出现的 PID 用 `tasklist` 确认为 `node.exe`，并尝试通过 CIM 校验其是否属于当前 DSH 进程树或 `chrome-devtools` 命令行（结果按 PID 缓存，连接断开或到期后自动失效；CIM 不可用时回退到 `node.exe` 判断）。

第 4 步成立才算「已连接」。因此在 Chrome 重启、MCP 子进程重启、DSH 重启之后，按钮会自动变灰，
你可以再点一次，而不是等到某个对话卡住才发现。

同时，页面切到后台或最小化时会自动暂停轮询以减少开销；去 Chrome 点完 Allow 切回 DSH 窗口时，
会通过 `visibilitychange` / `focus` 立即刷新一次状态。

## 点一下发生了什么

- 当前为 **未连接（`idle`）** 时：`POST /chrome-link/connect` 会用最便宜的浏览器工具 `list_pages` 触发 MCP 自己的那条 CDP 连接（只列标签页，不新建也不切换）。Chrome 随即弹出授权框；你点 Allow 后切回 DSH（或在 1 秒内）按钮变绿。如果 120 秒内没有点 Allow 或工具返回错误，这次尝试会结束、圆点变红并在按钮悬停提示里留下错误，不影响后续再点。
- 当前为 **已连接 / 无 Chrome / MCP 未就绪** 时：点击会先强制重新检测一次状态（`GET /chrome-link/status?force=1`）；若发现已变为 `idle`（例如刚打开 Chrome 或连接刚断开），会自动发起连接，避免在 Chrome 未运行时盲目触发工具调用。

连接是「单飞」的：连点按钮不会堆出多个授权框。

## 配置（`cordis.patch.yml`）

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `routePrefix` | `/chrome-link` | HTTP 前缀路由；改动后客户端也要同步 |
| `toolName` | `mcp__chrome-devtools__list_pages` | 用来触发连接的工具，必须是需要浏览器的工具 |
| `connectTimeoutMs` | `120000` | 等你点 Allow 的时间上限 |
| `statusCacheMs` | `800` | 状态探测缓存（低于连接中 1s 快速轮询间隔），避免并发重复跑 netstat |
| `pidCacheTtlMs` | `60000` | 已校验 PID 的缓存有效期，稳态下避免每次轮询重复调用 `tasklist` / CIM |
| `chromeUserDataDir` | `%LOCALAPPDATA%\Google\Chrome\User Data` | 非默认 profile 位置时改这里 |

## 限制与边界

- 只适用于 Windows（依赖 `netstat` / `tasklist` / CIM 的探测方式）。
- 若宿主环境中 WMI/CIM 不可用，进程校验会自动回退到仅校验 `node.exe`；此时如果本机同时有别的 `node.exe` 直连同一 Chrome 调试端口，可能出现误报（注意 Chrome 的远程调试授权按连接独立，其他工具已授权不代表 DSH 已授权）。
- 按钮自己**不会**替你点 Allow：授权始终是人在 Chrome 里点的。
- 授权绑定的是「那条连接」：Chrome 重启、MCP 子进程重启（含安装/更新插件触发 profile reload）、
  DSH 重启，都会让按钮回到未连接状态。
- 按钮固定在**侧栏左下角**，所有页面保持统一位置；连接本身是整个 DSH 进程级的，与哪个会话无关，任何页面里连上之后所有会话共用。
