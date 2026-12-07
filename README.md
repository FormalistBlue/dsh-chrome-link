# dsh-chrome-link

DSH 侧栏左下角的 Chrome 连接状态胶囊：一眼看出 chrome-devtools MCP 有没有连上 Chrome，点一下就提前触发授权。

## 为什么需要它

Chrome 的「Allow remote debugging?」授权框是按 WebSocket 连接弹的，而 chrome-devtools MCP 只在第一次真正用到浏览器时才建立那条连接——于是授权框经常在你不在屏幕前的时候冒出来，工具调用只能干等到超时。

这个按钮把那一次授权提前到你方便的时候：看到「未连接」就点一下，去 Chrome 点 Allow，之后整个 DSH 进程生命周期内所有会话、所有工作区都复用这条连接，不会再弹。

## 状态一览

| 胶囊 | 含义 |
| --- | --- |
| 绿色 · 已连接 | `mcp__chrome-devtools__*` 工具可以直接用（悬停看端口与 PID，点击重新检测） |
| 实线 · 未连接 | Chrome 调试端口就绪但 MCP 未连上：点一下发起连接，Chrome 会请求授权 |
| 琥珀 · 等待授权… | 连接中，请切到 Chrome 弹窗点 Allow |
| 红色 · 连接失败 | 悬停看错误原因，点击重试 |
| 灰色 · 无 Chrome | Chrome 没开，或 `chrome://inspect/#remote-debugging` 开关没打开 |
| 灰色 · 无 MCP | `chrome-devtools` MCP 尚未在宿主注册 |

## 用法

- **未连接** → 点一下，去 Chrome 点 Allow；连上后按钮变绿，所有会话共用。
- **已连接** → 直接用浏览器工具，无需其他操作。
- **变灰了**（Chrome 重启 / MCP 重启 / DSH 重启）→ 再点一次即可。

按钮自己不会替你点 Allow：授权始终是人在 Chrome 里点的。

## 安装与配置

以 link 方式装进 DSH profile（`package.json` 已声明 `dsh.bundle` 与 `dsh.client`）。可调项见 [`cordis.patch.yml`](cordis.patch.yml)：`routePrefix`、`toolName`、`connectTimeoutMs`、`statusCacheMs`、`pidCacheTtlMs`、`chromeUserDataDir`。

## 限制

- 仅支持 **Windows**（依赖 `netstat` / `tasklist` / CIM 探测进程）。
- 授权绑定的是「那条连接」，连接断了按钮会自动变灰而不是假装还连着。

更细的判定逻辑、状态机与边界情况见 [docs/DETAIL.md](docs/DETAIL.md)。
