# Chrome 调试连接

在 DSH 会话标题栏右上角（「打开右侧边栏」按钮左边、会话 ⋯ 菜单旁）加一个 28×28 的连接状态按钮，解决一个具体痛点：
**Chrome 的「Allow remote debugging?」授权框是按 WebSocket 连接弹的**，而 chrome-devtools MCP
只在第一次真正用到浏览器时才建立那条连接——于是授权框经常在你不在屏幕前的时候冒出来，工具调用
只能干等到超时。

这个按钮把那一次授权提前到你方便的时候：看到灰点就点一下，去 Chrome 点 Allow，之后**整个 DSH
进程生命周期内所有会话、所有工作区都复用这条连接**，不会再弹。

## 状态含义

| 圆点 | 含义 |
| --- | --- |
| 绿 | 已连接：`mcp__chrome-devtools__*` 工具可以直接用（点击可重新检测） |
| 灰 | 未连接：点一下发起连接，Chrome 会请求授权 |
| 黄（呼吸） | 连接中：去 Chrome 弹窗里点 Allow |
| 红 | 最近一次连接失败：悬停可看错误原因，点击可重试 |
| 灰 + 悬停提示「Chrome 未运行」 | Chrome 没开、已崩溃退出，或 `chrome://inspect/#remote-debugging` 开关未打开 |
| 灰 + 悬停提示「MCP 未就绪」 | `chrome-devtools` MCP 工具尚未在宿主注册 |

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
  DSH 重启，都会让按钮回到灰色。
- 按钮长在**会话标题栏**的右侧工具区，所以只在有会话时出现：新建会话的首页（Hero）和「没有任何会话」时，
  宿主不渲染标题栏工具区，按钮也随之隐藏；发出第一条消息后即可见。连接本身是整个 DSH 进程级的，
  与哪个会话无关，任何会话里连上之后所有会话共用。
