# Chrome 调试连接

在 DSH 侧栏底部（Settings 上方）加一个 36×36 的连接状态按钮，解决一个具体痛点：
**Chrome 的「Allow remote debugging?」授权框是按 WebSocket 连接弹的**，而 chrome-devtools MCP
只在第一次真正用到浏览器时才建立那条连接——于是授权框经常在你不在屏幕前的时候冒出来，工具调用
只能干等到超时。

这个按钮把那一次授权提前到你方便的时候：看到灰点就点一下，去 Chrome 点 Allow，之后**整个 DSH
进程生命周期内所有会话、所有工作区都复用这条连接**，不会再弹。

## 状态含义

| 圆点 | 含义 |
| --- | --- |
| 绿 | 已连接：`mcp__chrome-devtools__*` 工具可以直接用 |
| 灰 | 未连接：点一下发起连接，Chrome 会请求授权 |
| 黄（呼吸） | 连接中：去 Chrome 弹窗里点 Allow |
| 灰 + 悬停提示「Chrome 未运行」 | Chrome 没开，或 `chrome://inspect/#remote-debugging` 的开关没打开 |

## 它是怎么判定状态的

不调用任何浏览器工具（否则每次轮询都会弹授权框），只做三件事：

1. 读 `<User Data>/DevToolsActivePort` 拿到 Chrome 当前的 CDP 端口；
2. `netstat -ano -p TCP` 找「远端是该端口、状态 ESTABLISHED」的连接，取出属主 PID；
3. `tasklist` 确认属主是 `node.exe`（也就是 DSH 起的 chrome-devtools MCP 子进程）。

第 3 步成立才算「已连接」。因此在 Chrome 重启、MCP 子进程重启、DSH 重启之后，按钮会自动变灰，
你可以再点一次，而不是等到某个对话卡住才发现。

## 点一下发生了什么

`POST /chrome-link/connect` 会用最便宜的浏览器工具 `list_pages` 触发 MCP 自己的那条 CDP 连接
（只列标签页，不新建也不切换）。Chrome 随即弹出授权框；你点 Allow 后连接建立，按钮在 1 秒内变绿。
如果 120 秒内没有点 Allow，这次尝试会结束并在按钮悬停提示里留下错误，不影响后续再点。

连接是「单飞」的：连点按钮不会堆出多个授权框。

## 配置（`cordis.patch.yml`）

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `routePrefix` | `/chrome-link` | HTTP 前缀路由；改动后客户端也要同步 |
| `toolName` | `mcp__chrome-devtools__list_pages` | 用来触发连接的工具，必须是需要浏览器的工具 |
| `connectTimeoutMs` | `120000` | 等你点 Allow 的时间上限 |
| `statusCacheMs` | `1500` | 状态探测缓存，避免同一秒重复跑 netstat |
| `chromeUserDataDir` | `%LOCALAPPDATA%\Google\Chrome\User Data` | 非默认 profile 位置时改这里 |

## 限制与边界

- 只适用于 Windows（依赖 `netstat` / `tasklist` 的探测方式）。
- 「已连接」的判定是启发式的：只要有一个 `node.exe` 与该 CDP 端口保持连接就算。本机同时有别的
  node 工具直连 Chrome 调试端口时，可能出现误报（此时 Chrome 那边其实也已被授权，工具仍可用）。
- 按钮自己**不会**替你点 Allow：授权始终是人在 Chrome 里点的。
- 授权绑定的是「那条连接」：Chrome 重启、MCP 子进程重启（含安装/更新插件触发 profile reload）、
  DSH 重启，都会让按钮回到灰色。

## 验证过的内容

- 侧栏底部出现按钮，且与 Settings、cost-meter 同排渲染；
- 已连接时读数为绿色，`GET /chrome-link/status` 返回 `connected: true` 及当前 CDP 端口；
- 按钮悬停提示会带上最近一次失败原因。
