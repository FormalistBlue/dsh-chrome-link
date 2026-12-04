/**
 * Chrome DevTools 连接状态控件（Client 半边）。
 *
 * 统一固定在侧栏左下角的 `sidebar.footer.action`（与 Settings、cost-meter 同排，全页面位置一致）：
 *   - 默认宽屏胶囊样式：Chrome 图标 + 直观状态文案 + 状态指示点，无需悬停即可一眼识别连接状态；
 *   - 悬停 / 键盘聚焦：向上弹出结构化状态卡片（DSH MCP ↔ Chrome 链路图、CDP 端口/PID、错误详情与操作提示）。
 *
 * 状态只读 Host 的 `/chrome-link/status`（被动端口/进程探测，不碰浏览器），所以轮询不会弹框。
 * 页面隐藏时自动暂停轮询，切回窗口时立即刷新状态。
 *
 * @module @local/dsh-chrome-link/client
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-chrome-link',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    let createPortal = null
    try {
      const ReactDOM = require('react-dom')
      if (ReactDOM && typeof ReactDOM.createPortal === 'function') {
        createPortal = ReactDOM.createPortal
      }
    } catch {
      // 宿主未暴露 react-dom 时回退到组件内相对定位。
    }

    const ROUTE = '/chrome-link'
    const IDLE_POLL_MS = 5_000
    const CONNECTED_POLL_MS = 12_000
    const FAST_POLL_MS = 1_000
    const FOCUS_DEBOUNCE_MS = 400
    const MAX_CONSECUTIVE_FAILURES = 3
    const HOVER_OPEN_DELAY_MS = 110
    const CARD_WIDTH = 276
    const STYLE_ID = 'dsh-chrome-link-styles'

    const DICT = {
      zh: {
        label: 'Chrome 调试连接',
        // 胶囊短文案
        'short-connected': '已连接',
        'short-connecting': '等待授权…',
        'short-checking': '检测中…',
        'short-idle': '未连接',
        'short-no-chrome': '无 Chrome',
        'short-no-mcp': '无 MCP',
        'short-error': '连接失败',
        'short-unknown': '状态未知',
        'short-loading': '读取中…',
        // 状态卡片徽章
        'badge-connected': '已连通',
        'badge-connecting': '等待授权',
        'badge-checking': '检测中',
        'badge-idle': '待连接',
        'badge-no-chrome': 'Chrome 未就绪',
        'badge-no-mcp': 'MCP 未就绪',
        'badge-error': '连接失败',
        'badge-unknown': '未响应',
        'badge-loading': '读取中',
        // 详细说明
        connected: 'chrome-devtools 工具已就绪，当前 DSH 所有会话共用这条连接。',
        connecting: '已向 Chrome 发起连接，请在 Chrome 弹出的授权框中点击 Allow。',
        checking: '正在刷新本地 Chrome 与 MCP 连接状态…',
        idle: '已检测到 Chrome 远程调试端口，尚未建立 MCP 连接。',
        'no-chrome': '未检测到运行中的 Chrome，或尚未开启“允许远程调试”。',
        'no-mcp': 'chrome-devtools MCP 工具尚未在宿主注册。',
        unknown: '正在读取本地连接状态…',
        unreachable: '无法访问本地状态服务，请稍后重试。',
        error: '连接失败',
        'error-desc': '最近一次建立连接未成功，可查看下方原因并点击重试。',
        // 链路图
        'node-mcp': 'DSH MCP',
        'node-chrome': 'Chrome',
        'link-connected': '链路已通',
        'link-connecting': '授权中…',
        'link-idle': '待建立',
        'link-error': '已中断',
        'link-offline': '未连通',
        // 元信息
        'meta-port': 'CDP 端口',
        'meta-pid': 'MCP 进程',
        'meta-since': '连通时间',
        // 底部提示
        'hint-connected': '点击重新检测连接状态',
        'hint-connecting': '切到 Chrome 弹窗点击 Allow 后自动更新',
        'hint-checking': '正在探测本地端口与进程…',
        'hint-idle': '点击发起连接 · Chrome 将弹出一次授权',
        'hint-no-chrome': '打开 Chrome 并启用远程调试后点击重新检测',
        'hint-no-mcp': '确认 chrome-devtools MCP 已启用后点击检测',
        'hint-error': '点击重试建立连接',
        'hint-unknown': '点击刷新状态',
      },
      en: {
        label: 'Chrome debug link',
        // Pill short labels
        'short-connected': 'Linked',
        'short-connecting': 'Allow…',
        'short-checking': 'Checking…',
        'short-idle': 'Unlinked',
        'short-no-chrome': 'No Chrome',
        'short-no-mcp': 'No MCP',
        'short-error': 'Failed',
        'short-unknown': 'Unknown',
        'short-loading': 'Loading…',
        // Card badges
        'badge-connected': 'Connected',
        'badge-connecting': 'Waiting',
        'badge-checking': 'Checking',
        'badge-idle': 'Ready',
        'badge-no-chrome': 'Chrome Off',
        'badge-no-mcp': 'MCP Off',
        'badge-error': 'Failed',
        'badge-unknown': 'Offline',
        'badge-loading': 'Reading',
        // Descriptions
        connected: 'chrome-devtools tools are ready. All DSH sessions share this link.',
        connecting: 'Connection requested. Click Allow in the Chrome permission prompt.',
        checking: 'Refreshing local Chrome & MCP link status…',
        idle: 'Chrome remote debugging port is open, but MCP is not linked yet.',
        'no-chrome': 'Chrome is not running, or remote debugging is turned off.',
        'no-mcp': 'chrome-devtools MCP tool is not registered in the host yet.',
        unknown: 'Reading local link status…',
        unreachable: 'Could not reach the local status endpoint.',
        error: 'Connection failed',
        'error-desc': 'The last connection attempt failed. Check the reason below and click to retry.',
        // Link chain
        'node-mcp': 'DSH MCP',
        'node-chrome': 'Chrome',
        'link-connected': 'Active',
        'link-connecting': 'Authorizing',
        'link-idle': 'Idle',
        'link-error': 'Failed',
        'link-offline': 'Offline',
        // Metadata
        'meta-port': 'CDP Port',
        'meta-pid': 'MCP PID',
        'meta-since': 'Linked At',
        // Action hints
        'hint-connected': 'Click to re-check status',
        'hint-connecting': 'Updates automatically after clicking Allow in Chrome',
        'hint-checking': 'Probing local port and process…',
        'hint-idle': 'Click to connect · Chrome will prompt once',
        'hint-no-chrome': 'Enable Chrome remote debugging, then click to re-check',
        'hint-no-mcp': 'Enable chrome-devtools MCP, then click to re-check',
        'hint-error': 'Click to retry connection',
        'hint-unknown': 'Click to refresh status',
      },
    }

    /** Locale-bound translator; replaced once the locale service is available. */
    let translate = (key) => DICT.zh[key] ?? key

    const STYLES = [
      // ---- 侧栏底部容器（垂直对齐 36px footer 槽位，宽度自适应胶囊内容） ----
      '.dl-wrap{position:relative;display:inline-flex;align-items:center;flex:0 0 auto;align-self:center;',
      'height:36px;margin:4px 2px;box-sizing:border-box}',

      // ---- 默认宽屏状态胶囊（Chrome 图标 + 状态文案 + 状态指示点） ----
      '.dl-chip{box-sizing:border-box;position:relative;display:inline-flex;align-items:center;gap:6px;flex:none;',
      'height:32px;padding:0 10px 0 7px;border-radius:999px;border:1px solid rgba(128,128,128,.22);',
      'background:rgba(128,128,128,.07);color:var(--dsw-alias-label-secondary,#5f6368);',
      'font-family:inherit;font-size:12px;font-weight:500;line-height:1;letter-spacing:-.01em;',
      'white-space:nowrap;cursor:pointer;user-select:none;',
      'transition:background-color .16s ease,border-color .16s ease,color .16s ease,transform .12s ease}',
      '.dl-chip:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));',
      'border-color:rgba(128,128,128,.36);color:var(--dsw-alias-label-primary)}',
      '.dl-chip:active{transform:translateY(.5px)}',
      '.dl-chip:focus-visible{outline:2px solid var(--dsw-alias-accent,#4a7dff);outline-offset:1px}',

      // ---- 状态配色 ----
      '.dl-chip[data-state="connected"]{background:rgba(34,160,107,.11);border-color:rgba(34,160,107,.28);',
      'color:var(--dsw-static-green-500,#22a06b)}',
      '.dl-chip[data-state="connected"]:hover{background:rgba(34,160,107,.18);border-color:rgba(34,160,107,.44);',
      'color:var(--dsw-static-green-500,#22a06b)}',

      '.dl-chip[data-state="connecting"]{background:rgba(214,139,0,.12);border-color:rgba(214,139,0,.36);',
      'color:var(--dsw-static-amber-500,#d68b00);cursor:progress}',
      '.dl-chip[data-state="connecting"]:hover{background:rgba(214,139,0,.19);border-color:rgba(214,139,0,.48);',
      'color:var(--dsw-static-amber-500,#d68b00)}',

      '.dl-chip[data-state="checking"]{cursor:progress}',

      '.dl-chip[data-state="error"]{background:rgba(217,48,37,.10);border-color:rgba(217,48,37,.32);',
      'color:var(--dsw-static-red-500,#d93025)}',
      '.dl-chip[data-state="error"]:hover{background:rgba(217,48,37,.17);border-color:rgba(217,48,37,.46);',
      'color:var(--dsw-static-red-500,#d93025)}',

      '.dl-chip[data-state="no-chrome"],.dl-chip[data-state="no-mcp"]{background:transparent;',
      'border-style:dashed;border-color:rgba(128,128,128,.26);',
      'color:var(--dsw-alias-label-tertiary,#8c9196)}',
      '.dl-chip[data-state="no-chrome"]:hover,.dl-chip[data-state="no-mcp"]:hover{',
      'background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.10));',
      'border-color:rgba(128,128,128,.40);color:var(--dsw-alias-label-secondary)}',

      // ---- 图标、标签与状态点 ----
      '.dl-ico{display:inline-flex;align-items:center;justify-content:center;flex:none;width:17px;height:17px}',
      '.dl-label{line-height:1}',
      '.dl-dot{box-sizing:border-box;flex:none;width:6px;height:6px;border-radius:999px}',
      '.dl-dot[data-tone="green"]{background:var(--dsw-static-green-500,#22a06b);',
      'box-shadow:0 0 0 2px rgba(34,160,107,.22)}',
      '.dl-dot[data-tone="amber"]{background:var(--dsw-static-amber-500,#d68b00);',
      'box-shadow:0 0 0 2px rgba(214,139,0,.22);animation:dl-pulse 1.15s ease-in-out infinite}',
      '.dl-dot[data-tone="red"]{background:var(--dsw-static-red-500,#d93025);',
      'box-shadow:0 0 0 2px rgba(217,48,37,.22)}',
      '.dl-dot[data-tone="idle"]{background:transparent;border:1.5px solid var(--dsw-alias-label-tertiary,#9aa0a6)}',
      '.dl-dot[data-tone="muted"]{background:var(--dsw-alias-label-tertiary,#9aa0a6);opacity:.6}',

      // ---- SVG 旋转动画 ----
      '.dl-spin{transform-origin:12px 12px;animation:dl-spin 1s linear infinite}',
      '@keyframes dl-spin{to{transform:rotate(360deg)}}',
      '@keyframes dl-pulse{0%,100%{opacity:.45;transform:scale(.92)}50%{opacity:1;transform:scale(1.08)}}',

      // ---- 悬停 / 聚焦状态卡片（向上弹出） ----
      '.dl-card{box-sizing:border-box;width:' + CARD_WIDTH + 'px;padding:12px 13px;border-radius:12px;',
      'background:var(--dsw-alias-bg-elevated,var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base,#fff)));',
      'color:var(--dsw-alias-label-primary,#1f2328);',
      'border:1px solid var(--dsw-alias-border-primary,rgba(128,128,128,.22));',
      'box-shadow:0 12px 32px rgba(0,0,0,.18),0 2px 8px rgba(0,0,0,.08);',
      'pointer-events:none;z-index:99999;font-family:inherit;text-align:left;',
      'animation:dl-card-in .14s cubic-bezier(.2,.8,.2,1)}',
      '.dl-card[data-portal="false"]{position:absolute;bottom:calc(100% + 8px);left:0}',
      '@keyframes dl-card-in{from{opacity:0;transform:translateY(4px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}',

      '.dl-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:9px}',
      '.dl-card-title{display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:600;',
      'color:var(--dsw-alias-label-primary);min-width:0}',
      '.dl-badge{flex:none;display:inline-flex;align-items:center;gap:5px;padding:2px 7px;border-radius:999px;',
      'font-size:11px;font-weight:600;line-height:1.35}',
      '.dl-badge[data-tone="green"]{background:rgba(34,160,107,.14);color:var(--dsw-static-green-500,#22a06b)}',
      '.dl-badge[data-tone="amber"]{background:rgba(214,139,0,.15);color:var(--dsw-static-amber-500,#d68b00)}',
      '.dl-badge[data-tone="red"]{background:rgba(217,48,37,.14);color:var(--dsw-static-red-500,#d93025)}',
      '.dl-badge[data-tone="idle"],.dl-badge[data-tone="muted"]{background:rgba(128,128,128,.12);',
      'color:var(--dsw-alias-label-secondary,#6e7781)}',

      // ---- 3 节点链路状态条：DSH MCP ── 链路 ── Chrome ----
      '.dl-chain{display:flex;align-items:center;gap:6px;padding:8px 10px;margin-bottom:9px;border-radius:8px;',
      'background:rgba(128,128,128,.07);border:1px solid rgba(128,128,128,.12)}',
      '.dl-node{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:600;',
      'color:var(--dsw-alias-label-primary);white-space:nowrap}',
      '.dl-node[data-ok="off"]{color:var(--dsw-alias-label-tertiary,#8c9196)}',
      '.dl-ndot{width:6px;height:6px;border-radius:999px;flex:none}',
      '.dl-ndot[data-ok="on"]{background:var(--dsw-static-green-500,#22a06b)}',
      '.dl-ndot[data-ok="wait"]{background:var(--dsw-static-amber-500,#d68b00);animation:dl-pulse 1.15s ease-in-out infinite}',
      '.dl-ndot[data-ok="err"]{background:var(--dsw-static-red-500,#d93025)}',
      '.dl-ndot[data-ok="off"]{background:var(--dsw-alias-label-tertiary,#9aa0a6);opacity:.6}',

      '.dl-bridge{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:2px}',
      '.dl-bridge-line{width:100%;height:0;border-top:1.5px dashed rgba(128,128,128,.35)}',
      '.dl-bridge[data-link="connected"] .dl-bridge-line{border-top-style:solid;',
      'border-top-color:var(--dsw-static-green-500,#22a06b)}',
      '.dl-bridge[data-link="connecting"] .dl-bridge-line{border-top-color:var(--dsw-static-amber-500,#d68b00);',
      'animation:dl-pulse 1.1s ease-in-out infinite}',
      '.dl-bridge[data-link="error"] .dl-bridge-line{border-top-color:var(--dsw-static-red-500,#d93025)}',
      '.dl-bridge-tag{font-size:10px;font-weight:500;line-height:1.2;color:var(--dsw-alias-label-tertiary,#8c9196)}',
      '.dl-bridge[data-link="connected"] .dl-bridge-tag{color:var(--dsw-static-green-500,#22a06b)}',
      '.dl-bridge[data-link="connecting"] .dl-bridge-tag{color:var(--dsw-static-amber-500,#d68b00)}',
      '.dl-bridge[data-link="error"] .dl-bridge-tag{color:var(--dsw-static-red-500,#d93025)}',

      // ---- 描述、元信息与错误框 ----
      '.dl-card-desc{margin:0 0 8px;font-size:12px;line-height:1.45;color:var(--dsw-alias-label-secondary,#5f6368)}',
      '.dl-meta{display:flex;flex-direction:column;gap:4px;margin:0 0 8px;padding:7px 9px;border-radius:7px;',
      'background:rgba(128,128,128,.06);font-size:11px;line-height:1.35}',
      '.dl-meta-row{display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.dl-meta-k{color:var(--dsw-alias-label-tertiary,#8c9196)}',
      '.dl-meta-v{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;',
      'color:var(--dsw-alias-label-primary)}',

      '.dl-err{margin:0 0 8px;padding:7px 9px;border-radius:7px;background:rgba(217,48,37,.09);',
      'border-left:2.5px solid var(--dsw-static-red-500,#d93025);font-size:11px;line-height:1.4;',
      'color:var(--dsw-static-red-500,#d93025);word-break:break-word;display:-webkit-box;',
      '-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}',

      '.dl-card-foot{padding-top:7px;border-top:1px solid rgba(128,128,128,.14);font-size:11px;line-height:1.35;',
      'color:var(--dsw-alias-label-tertiary,#8c9196);display:flex;align-items:center;gap:5px}',

      '@media (prefers-reduced-motion:reduce){',
      '.dl-spin,.dl-dot,.dl-ndot,.dl-bridge-line,.dl-card{animation:none!important}',
      '.dl-chip{transition:none!important}',
      '}',
    ].join('')

    function ensureStyles() {
      if (typeof document === 'undefined' || !document.head) return false
      const existing = document.getElementById(STYLE_ID)
      if (existing !== null) {
        // 模块热替换后同一个页面里可能还挂着上一份样式，内容不一致时刷新它。
        if (existing.textContent !== STYLES) existing.textContent = STYLES
        return true
      }
      const el = document.createElement('style')
      el.id = STYLE_ID
      el.textContent = STYLES
      document.head.appendChild(el)
      return true
    }

    function hasError(snapshot) {
      return snapshot.connected !== true
        && snapshot.connecting !== true
        && typeof snapshot.lastError === 'string'
        && snapshot.lastError.length > 0
    }

    function resolveVisualState(snapshot, checking) {
      if (snapshot.connecting === true) return 'connecting'
      if (checking) return 'checking'
      if (snapshot.connected === true) return 'connected'
      if (hasError(snapshot)) return 'error'
      if (snapshot.state === 'idle' || snapshot.state === 'no-chrome' || snapshot.state === 'no-mcp') {
        return snapshot.state
      }
      return 'unknown'
    }

    function resolveTone(visualState) {
      if (visualState === 'connected') return 'green'
      if (visualState === 'connecting') return 'amber'
      if (visualState === 'error') return 'red'
      if (visualState === 'idle' || visualState === 'checking') return 'idle'
      return 'muted'
    }

    function shortLabel(visualState, unreachable) {
      if (visualState === 'unknown') {
        return translate(unreachable ? 'short-unknown' : 'short-loading')
      }
      return translate(`short-${visualState}`)
    }

    function badgeLabel(visualState, unreachable) {
      if (visualState === 'unknown') {
        return translate(unreachable ? 'badge-unknown' : 'badge-loading')
      }
      return translate(`badge-${visualState}`)
    }

    function describeState(visualState, snapshot, unreachable) {
      if (visualState === 'unknown') {
        return translate(unreachable ? 'unreachable' : 'unknown')
      }
      if (visualState === 'error') {
        if (snapshot.state === 'no-mcp') return translate('no-mcp')
        if (snapshot.state === 'no-chrome') return translate('no-chrome')
        return translate('error-desc')
      }
      return translate(visualState)
    }

    function actionHint(visualState) {
      return translate(`hint-${visualState}`)
    }

    function formatClockTime(timestamp) {
      if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) return null
      try {
        const d = new Date(timestamp)
        const hh = String(d.getHours()).padStart(2, '0')
        const mm = String(d.getMinutes()).padStart(2, '0')
        const ss = String(d.getSeconds()).padStart(2, '0')
        return `${hh}:${mm}:${ss}`
      } catch {
        return null
      }
    }

    function nextPollDelay(snapshot) {
      if (snapshot.connecting === true) return FAST_POLL_MS
      if (snapshot.connected === true) return CONNECTED_POLL_MS
      return IDLE_POLL_MS
    }

    /**
     * 几何精确的 Chrome 图标：
     * - connected / connecting：彩色四色 Chrome 轮盘（connecting 叠加旋转授权弧）；
     * - idle / checking / error / unknown：极简线性 Chrome 图标（checking 叠加旋转探测弧）；
     * - no-chrome / no-mcp：弱化线性 Chrome 图标（no-chrome 带离线斜线）。
     */
    function ChromeIcon({ visualState, size = 17 }) {
      const colorized = visualState === 'connected' || visualState === 'connecting'
      const spinning = visualState === 'connecting' || visualState === 'checking'
      const slashed = visualState === 'no-chrome'
      const dimmed = visualState === 'no-chrome' || visualState === 'no-mcp' || visualState === 'unknown'

      const wheelTransform = spinning
        ? 'translate(12 12) scale(0.76) translate(-12 -12)'
        : undefined

      const wheel = colorized
        ? h('g', { transform: wheelTransform },
          h('circle', { cx: 12, cy: 12, r: 9.25, fill: '#EA4335' }),
          h('path', {
            d: 'M8.28 14.15 L4.04 6.81 A9.5 9.5 0 0 1 20.47 7.7 L12 7.7 A4.3 4.3 0 0 0 8.28 14.15 Z',
            fill: '#EA4335',
          }),
          h('path', {
            d: 'M12 7.7 L20.47 7.7 A9.5 9.5 0 0 1 11.49 21.49 L15.72 14.15 A4.3 4.3 0 0 0 12 7.7 Z',
            fill: '#FBBC05',
          }),
          h('path', {
            d: 'M15.72 14.15 L11.49 21.49 A9.5 9.5 0 0 1 4.04 6.81 L8.28 14.15 A4.3 4.3 0 0 0 15.72 14.15 Z',
            fill: '#34A853',
          }),
          h('circle', { cx: 12, cy: 12, r: 4.3, fill: '#ffffff' }),
          h('circle', { cx: 12, cy: 12, r: 3.25, fill: '#4285F4' }),
        )
        : h('g', {
          transform: wheelTransform,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.65,
          strokeLinecap: 'round',
          opacity: dimmed ? 0.65 : 0.92,
        },
          h('circle', { cx: 12, cy: 12, r: 9.25 }),
          h('circle', { cx: 12, cy: 12, r: 3.9 }),
          h('path', { d: 'M12 8.1h8.39M15.38 13.95l-4.2 7.26M8.62 13.95L4.43 6.69' }),
        )

      const spinnerRing = spinning
        ? h('circle', {
          className: 'dl-spin',
          cx: 12,
          cy: 12,
          r: 10.6,
          fill: 'none',
          stroke: visualState === 'connecting'
            ? 'var(--dsw-static-amber-500,#d68b00)'
            : 'currentColor',
          strokeWidth: 1.85,
          strokeLinecap: 'round',
          strokeDasharray: '22 46',
        })
        : null

      const slashMark = slashed
        ? h('path', {
          d: 'M4.2 4.2L19.8 19.8',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.85,
          strokeLinecap: 'round',
        })
        : null

      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        'aria-hidden': 'true',
        focusable: 'false',
      }, wheel, spinnerRing, slashMark)
    }

    /**
     * 悬停 / 聚焦状态卡片：直观展示「DSH MCP ↔ Chrome」链路各环节状态、端口/PID、
     * 报错详情与下一步提示。
     */
    function StatusPopover({ visualState, snapshot, unreachable, coords }) {
      const tone = resolveTone(visualState)
      const failed = hasError(snapshot)

      // 判定链路两端节点状态
      const mcpOk = snapshot.toolReady === true
        ? 'on'
        : (snapshot.state === 'no-mcp' ? 'err' : 'off')

      let chromeOk = 'off'
      if (visualState === 'connected' || visualState === 'idle') {
        chromeOk = 'on'
      } else if (visualState === 'connecting') {
        chromeOk = 'wait'
      } else if (visualState === 'error') {
        chromeOk = snapshot.port !== null && snapshot.port !== undefined ? 'on' : 'off'
      }

      let linkKey = 'offline'
      if (visualState === 'connected') linkKey = 'connected'
      else if (visualState === 'connecting') linkKey = 'connecting'
      else if (visualState === 'error') linkKey = 'error'
      else if (visualState === 'idle') linkKey = 'idle'

      const metaRows = []
      if (typeof snapshot.port === 'number' && snapshot.port > 0) {
        metaRows.push([translate('meta-port'), `127.0.0.1:${snapshot.port}`])
      }
      if (snapshot.connected === true && snapshot.pid !== null && snapshot.pid !== undefined) {
        metaRows.push([translate('meta-pid'), `PID ${snapshot.pid}`])
      }
      const since = snapshot.connected === true ? formatClockTime(snapshot.lastConnectedAt) : null
      if (since !== null) {
        metaRows.push([translate('meta-since'), since])
      }

      const usePortal = createPortal !== null && coords !== null && typeof document !== 'undefined' && document.body
      const cardStyle = usePortal
        ? {
          position: 'fixed',
          left: `${coords.left}px`,
          bottom: `${coords.bottom}px`,
        }
        : undefined

      const card = h('div', {
        className: 'dl-card',
        role: 'tooltip',
        'data-portal': usePortal ? 'true' : 'false',
        style: cardStyle,
      },
        // 顶栏：图标 + 插件名 + 状态徽章
        h('div', { className: 'dl-card-head' },
          h('span', { className: 'dl-card-title' },
            h(ChromeIcon, { visualState, size: 17 }),
            h('span', null, translate('label')),
          ),
          h('span', { className: 'dl-badge', 'data-tone': tone }, badgeLabel(visualState, unreachable)),
        ),

        // 链路图：DSH MCP ── 链路状态 ── Chrome
        h('div', { className: 'dl-chain' },
          h('span', { className: 'dl-node', 'data-ok': mcpOk === 'on' ? 'on' : 'off' },
            h('span', { className: 'dl-ndot', 'data-ok': mcpOk }),
            h('span', null, translate('node-mcp')),
          ),
          h('span', { className: 'dl-bridge', 'data-link': linkKey },
            h('span', { className: 'dl-bridge-line' }),
            h('span', { className: 'dl-bridge-tag' }, translate(`link-${linkKey}`)),
          ),
          h('span', { className: 'dl-node', 'data-ok': chromeOk === 'off' ? 'off' : 'on' },
            h('span', { className: 'dl-ndot', 'data-ok': chromeOk }),
            h('span', null, translate('node-chrome')),
          ),
        ),

        // 状态说明
        h('p', { className: 'dl-card-desc' }, describeState(visualState, snapshot, unreachable)),

        // 实时端口 / PID / 连通时间
        metaRows.length > 0
          ? h('div', { className: 'dl-meta' },
            metaRows.map(([k, v]) => h('div', { className: 'dl-meta-row', key: k },
              h('span', { className: 'dl-meta-k' }, k),
              h('span', { className: 'dl-meta-v' }, v),
            )),
          )
          : null,

        // 错误信息框
        failed
          ? h('div', { className: 'dl-err' }, `${translate('error')}: ${String(snapshot.lastError)}`)
          : null,

        // 下一步操作提示
        h('div', { className: 'dl-card-foot' },
          h('span', null, actionHint(visualState)),
        ),
      )

      return usePortal ? createPortal(card, document.body) : card
    }

    /** 侧栏左下角 Chrome 调试连接状态胶囊按钮。 */
    function ChromeLinkButton() {
      const [snapshot, setSnapshot] = React.useState({
        state: 'unknown',
        connected: false,
        connecting: false,
        toolReady: false,
        port: null,
        pid: null,
        lastConnectedAt: 0,
        lastError: null,
      })
      const [checking, setChecking] = React.useState(false)
      const [unreachable, setUnreachable] = React.useState(false)
      const [popoverOpen, setPopoverOpen] = React.useState(false)
      const [popoverCoords, setPopoverCoords] = React.useState(null)
      const [inlineStyles] = React.useState(() => !ensureStyles())

      const buttonRef = React.useRef(null)
      const hoverTimerRef = React.useRef(null)
      const snapshotRef = React.useRef(snapshot)
      snapshotRef.current = snapshot

      const stoppedRef = React.useRef(false)
      const timerRef = React.useRef(null)
      const seqRef = React.useRef(0)
      const failCountRef = React.useRef(0)
      const lastFetchAtRef = React.useRef(0)
      const checkingRef = React.useRef(false)

      const clearTimer = React.useCallback(() => {
        if (timerRef.current !== null) {
          clearTimeout(timerRef.current)
          timerRef.current = null
        }
      }, [])

      const clearHoverTimer = React.useCallback(() => {
        if (hoverTimerRef.current !== null) {
          clearTimeout(hoverTimerRef.current)
          hoverTimerRef.current = null
        }
      }, [])

      const computeCoords = React.useCallback(() => {
        if (!buttonRef.current || typeof window === 'undefined') return null
        const rect = buttonRef.current.getBoundingClientRect()
        const margin = 8
        const maxLeft = Math.max(margin, window.innerWidth - CARD_WIDTH - margin)
        const left = Math.min(Math.max(margin, rect.left), maxLeft)
        const bottom = Math.max(margin, window.innerHeight - rect.top + 8)
        return { left, bottom }
      }, [])

      const openPopoverNow = React.useCallback(() => {
        clearHoverTimer()
        setPopoverCoords(computeCoords())
        setPopoverOpen(true)
      }, [clearHoverTimer, computeCoords])

      const openPopoverDelayed = React.useCallback(() => {
        clearHoverTimer()
        hoverTimerRef.current = setTimeout(() => {
          hoverTimerRef.current = null
          if (!stoppedRef.current) {
            setPopoverCoords(computeCoords())
            setPopoverOpen(true)
          }
        }, HOVER_OPEN_DELAY_MS)
      }, [clearHoverTimer, computeCoords])

      const closePopover = React.useCallback(() => {
        clearHoverTimer()
        setPopoverOpen(false)
      }, [clearHoverTimer])

      React.useEffect(() => {
        if (!popoverOpen || typeof window === 'undefined') return undefined
        const reposition = () => {
          setPopoverCoords(computeCoords())
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') closePopover()
        }
        window.addEventListener('resize', reposition)
        window.addEventListener('scroll', reposition, true)
        window.addEventListener('keydown', onKeyDown)
        return () => {
          window.removeEventListener('resize', reposition)
          window.removeEventListener('scroll', reposition, true)
          window.removeEventListener('keydown', onKeyDown)
        }
      }, [popoverOpen, computeCoords, closePopover])

      const fetchStatusRef = React.useRef(null)

      const schedule = React.useCallback((delayMs) => {
        clearTimer()
        if (stoppedRef.current) return
        if (typeof document !== 'undefined' && document.hidden) return
        timerRef.current = setTimeout(() => {
          timerRef.current = null
          if (fetchStatusRef.current) void fetchStatusRef.current(false)
        }, delayMs)
      }, [clearTimer])

      const fetchStatus = React.useCallback(async (force = false) => {
        clearTimer()
        if (stoppedRef.current) return null
        const seq = ++seqRef.current
        const url = force ? `${ROUTE}/status?force=1` : `${ROUTE}/status`
        try {
          const response = await fetch(url, {
            headers: { accept: 'application/json' },
            cache: 'no-store',
          })
          if (stoppedRef.current || seq !== seqRef.current) return null
          if (response.ok) {
            const next = await response.json()
            if (stoppedRef.current || seq !== seqRef.current) return null
            failCountRef.current = 0
            setUnreachable(false)
            lastFetchAtRef.current = Date.now()
            snapshotRef.current = next
            setSnapshot(next)
            schedule(nextPollDelay(next))
            return next
          }
        } catch {
          // Host 重启或网络瞬断：累计失败达到阈值后降级为 unknown，避免一直展示过期绿点。
        }
        if (stoppedRef.current || seq !== seqRef.current) return null
        failCountRef.current += 1
        if (failCountRef.current >= MAX_CONSECUTIVE_FAILURES) {
          const fallback = {
            state: 'unknown',
            connected: false,
            connecting: false,
            toolReady: false,
            port: null,
            pid: null,
            lastConnectedAt: 0,
            lastError: null,
          }
          setUnreachable(true)
          snapshotRef.current = fallback
          setSnapshot(fallback)
        }
        schedule(IDLE_POLL_MS)
        return null
      }, [clearTimer, schedule])

      fetchStatusRef.current = fetchStatus

      const startConnect = React.useCallback(async () => {
        clearTimer()
        if (stoppedRef.current) return
        const seq = ++seqRef.current
        setSnapshot((prev) => {
          const next = { ...prev, connecting: true, lastError: null }
          snapshotRef.current = next
          return next
        })
        try {
          const response = await fetch(`${ROUTE}/connect`, {
            method: 'POST',
            headers: { accept: 'application/json' },
          })
          if (stoppedRef.current || seq !== seqRef.current) return
          let payload = null
          try {
            payload = await response.json()
          } catch {
            // 非 JSON 错误响应兜底。
          }
          if (stoppedRef.current || seq !== seqRef.current) return
          if (response.ok && payload !== null) {
            failCountRef.current = 0
            setUnreachable(false)
            lastFetchAtRef.current = Date.now()
            const next = {
              ...payload,
              connecting: payload.connecting === true || payload.started === true,
            }
            snapshotRef.current = next
            setSnapshot(next)
            schedule(FAST_POLL_MS)
            return
          }
          const errMsg = (payload && typeof payload.error === 'string' && payload.error)
            ? payload.error
            : `HTTP ${response.status}`
          const next = {
            ...(payload ?? snapshotRef.current),
            connecting: false,
            lastError: errMsg,
          }
          snapshotRef.current = next
          setSnapshot(next)
          schedule(IDLE_POLL_MS)
        } catch (error) {
          if (stoppedRef.current || seq !== seqRef.current) return
          const errMsg = (error instanceof Error && error.message) ? error.message : translate('error')
          setSnapshot((prev) => {
            const next = { ...prev, connecting: false, lastError: errMsg }
            snapshotRef.current = next
            return next
          })
          schedule(IDLE_POLL_MS)
        }
      }, [clearTimer, schedule])

      React.useEffect(() => {
        stoppedRef.current = false
        ensureStyles()
        if (typeof document === 'undefined' || !document.hidden) {
          void fetchStatus(false)
        }

        const refreshOnReturn = () => {
          if (stoppedRef.current) return
          if (typeof document !== 'undefined' && document.hidden) {
            clearTimer()
            return
          }
          if (Date.now() - lastFetchAtRef.current >= FOCUS_DEBOUNCE_MS) {
            void fetchStatus(true)
          } else {
            schedule(nextPollDelay(snapshotRef.current))
          }
        }

        if (typeof document !== 'undefined') {
          document.addEventListener('visibilitychange', refreshOnReturn)
        }
        if (typeof window !== 'undefined') {
          window.addEventListener('focus', refreshOnReturn)
        }

        return () => {
          stoppedRef.current = true
          clearTimer()
          clearHoverTimer()
          if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', refreshOnReturn)
          }
          if (typeof window !== 'undefined') {
            window.removeEventListener('focus', refreshOnReturn)
          }
        }
      }, [clearTimer, clearHoverTimer, fetchStatus, schedule])

      const onClick = React.useCallback(() => {
        const current = snapshotRef.current
        if (current.connecting === true || checkingRef.current) return

        // 已连接 / 无 Chrome / 无 MCP / 状态未知时先强制刷新一次状态：
        // 若发现已切到 idle（例如刚打开 Chrome 或连接刚断开），自动发起连接；
        // 否则直接展示最新状态，避免在无 Chrome 时盲目触发 list_pages 或已连接时误提示点 Allow。
        if (
          current.connected === true
          || current.state === 'no-chrome'
          || current.state === 'no-mcp'
          || current.state === 'unknown'
        ) {
          checkingRef.current = true
          setChecking(true)
          void fetchStatus(true).then((fresh) => {
            checkingRef.current = false
            if (!stoppedRef.current) setChecking(false)
            if (!stoppedRef.current && fresh !== null && fresh.state === 'idle' && fresh.connecting !== true) {
              void startConnect()
            }
          })
          return
        }

        void startConnect()
      }, [fetchStatus, startConnect])

      const visualState = resolveVisualState(snapshot, checking)
      const tone = resolveTone(visualState)
      const failed = hasError(snapshot)
      const desc = describeState(visualState, snapshot, unreachable)
      const ariaDetail = failed
        ? `${desc} ${translate('error')}: ${String(snapshot.lastError)}`
        : `${desc} ${actionHint(visualState)}`

      return h('span', { className: 'dl-wrap' },
        inlineStyles ? h('style', null, STYLES) : null,
        h('button', {
          ref: buttonRef,
          type: 'button',
          className: 'dl-chip',
          'data-chrome-link': '',
          'aria-label': `${translate('label')} · ${badgeLabel(visualState, unreachable)} · ${ariaDetail}`,
          'aria-busy': snapshot.connecting === true || checking ? 'true' : undefined,
          'data-state': visualState,
          onClick,
          onMouseEnter: openPopoverDelayed,
          onMouseLeave: closePopover,
          onFocus: openPopoverNow,
          onBlur: closePopover,
        },
          h('span', { className: 'dl-ico' },
            h(ChromeIcon, { visualState, size: 17 }),
          ),
          h('span', { className: 'dl-label' }, shortLabel(visualState, unreachable)),
          h('span', { className: 'dl-dot', 'data-tone': tone }),
        ),
        popoverOpen
          ? h(StatusPopover, {
            visualState,
            snapshot,
            unreachable,
            coords: popoverCoords,
          })
          : null,
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // 文案走宿主 locale 服务；拿不到就退回内置中文，绝不让按钮因为文案而消失。
        try {
          const locale = typeof ctx.get === 'function' ? ctx.get('locale') : undefined
          if (locale !== undefined && locale !== null) {
            locale.register('chrome-link', 'zh', DICT.zh)
            locale.register('chrome-link', 'en', DICT.en)
            translate = locale.bind('chrome-link')
          }
        } catch {
          // 忽略：继续用 DICT.zh。
        }

        // 统一固定在侧栏左下角，所有页面（会话、新建会话首页、插件/设置面板等）保持同一位置。
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'chrome-link',
          order: 5,
          label: () => translate('label'),
        }, ChromeLinkButton))
      },
    }
  },
})
