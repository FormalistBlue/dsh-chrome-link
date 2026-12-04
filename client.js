/**
 * Chrome DevTools 连接状态按钮（Client 半边）。
 *
 * 挂在会话标题栏右上角的 `conversation.session.header.utilities`：与「打开右侧边栏」按钮、
 * 会话 ⋯ 菜单同一排，取正 order 排在所有 utility 最右侧，紧贴它们左边。
 *   - 绿点 = 已连上 Chrome（chrome-devtools 工具可以直接用）；
 *   - 灰点 = 未连接 / 未检测到 Chrome 或 MCP（点一下触发检测或连接）；
 *   - 黄点（呼吸） = 连接中；
 *   - 红点 = 最近一次连接失败（悬停显示原因，点击可重试）。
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

    const ROUTE = '/chrome-link'
    const IDLE_POLL_MS = 5_000
    const CONNECTED_POLL_MS = 12_000
    const FAST_POLL_MS = 1_000
    const FOCUS_DEBOUNCE_MS = 400
    const MAX_CONSECUTIVE_FAILURES = 3
    const STYLE_ID = 'dsh-chrome-link-styles'

    const DICT = {
      zh: {
        label: 'Chrome 调试连接',
        connected: '已连接：chrome-devtools 工具可用，DSH 所有会话共用这条连接（点击重新检测）',
        connecting: '正在连接：请在 Chrome 弹窗里点 Allow',
        checking: '正在检测连接状态…',
        idle: '未连接（点击发起连接，Chrome 会请求授权）',
        'no-chrome': 'Chrome 未运行，或未开启“允许远程调试”（点击重新检测）',
        'no-mcp': 'chrome-devtools MCP 未就绪（点击重新检测）',
        unknown: '正在读取连接状态…',
        error: '连接失败',
      },
      en: {
        label: 'Chrome debug link',
        connected: 'Connected: chrome-devtools tools are available; every DSH session shares this link (click to re-check)',
        connecting: 'Connecting: click Allow in the Chrome prompt',
        checking: 'Checking link status…',
        idle: 'Not connected (click to connect; Chrome will ask for permission)',
        'no-chrome': 'Chrome is not running, or remote debugging is off (click to re-check)',
        'no-mcp': 'chrome-devtools MCP is not ready (click to re-check)',
        unknown: 'Reading link status…',
        error: 'Connection failed',
      },
    }

    /** Locale-bound translator; replaced once the locale service is available. */
    let translate = (key) => DICT.zh[key] ?? key

    // 尺寸对齐标题栏的紧凑控件：28×28、18px 图标、label-secondary 颜色。
    // 圆点 6px 贴右下角，用标题栏底色（conversation 根背景）做描边，
    // 这样 hover 时也不会和按钮背景糊在一起。
    const STYLES = [
      '.dl-chip{box-sizing:border-box;display:grid;place-items:center;flex:none;width:28px;height:28px;',
      'padding:0;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent;',
      'color:var(--dsw-alias-label-secondary);cursor:pointer;position:relative}',
      '.dl-chip:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12));',
      'color:var(--dsw-alias-label-primary)}',
      '.dl-chip:focus-visible{outline:2px solid var(--dsw-alias-accent,#4a7dff);outline-offset:-2px}',
      '.dl-chip[data-state="connecting"],.dl-chip[data-state="checking"]{cursor:progress}',
      '.dl-chip[data-state="connecting"] svg,.dl-chip[data-state="checking"] svg{animation:dl-pulse 1.1s ease-in-out infinite}',
      '.dl-dot{position:absolute;right:3px;bottom:3px;width:6px;height:6px;border-radius:999px;',
      'box-shadow:0 0 0 1.5px var(--dsw-alias-bg-base,#fff)}',
      '@keyframes dl-pulse{0%,100%{opacity:.4}50%{opacity:1}}',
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

    function dotColor(snapshot) {
      if (snapshot.connected === true) return 'var(--dsw-static-green-500,#22a06b)'
      if (snapshot.connecting === true || snapshot.state === 'connecting') return 'var(--dsw-static-amber-500,#d68b00)'
      if (hasError(snapshot)) return 'var(--dsw-static-red-500,#d93025)'
      return 'var(--dsw-alias-label-tertiary,#9aa0a6)'
    }

    function describe(state, snapshot) {
      if (snapshot.connecting === true) return translate('connecting')
      if (state === 'checking') return translate('checking')
      if (snapshot.connected === true) return translate('connected')
      if (state === 'no-chrome') return translate('no-chrome')
      if (state === 'no-mcp') return translate('no-mcp')
      if (state === 'idle') return translate('idle')
      return translate('unknown')
    }

    function nextPollDelay(snapshot) {
      if (snapshot.connecting === true) return FAST_POLL_MS
      if (snapshot.connected === true) return CONNECTED_POLL_MS
      return IDLE_POLL_MS
    }

    function ChromeLinkButton() {
      const [snapshot, setSnapshot] = React.useState({
        state: 'unknown',
        connected: false,
        connecting: false,
        lastError: null,
      })
      const [checking, setChecking] = React.useState(false)
      const [inlineStyles] = React.useState(() => !ensureStyles())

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
          const fallback = { state: 'unknown', connected: false, connecting: false, lastError: null }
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
          if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', refreshOnReturn)
          }
          if (typeof window !== 'undefined') {
            window.removeEventListener('focus', refreshOnReturn)
          }
        }
      }, [clearTimer, fetchStatus, schedule])

      const onClick = React.useCallback(() => {
        const current = snapshotRef.current
        if (current.connecting === true || checkingRef.current) return

        // 已连接 / 无 Chrome / 无 MCP 时先强制刷新一次状态：
        // 若发现已切到 idle（例如刚打开 Chrome 或连接刚断开），自动发起连接；
        // 否则直接展示最新状态，避免在无 Chrome 时盲目触发 list_pages 或已连接时误提示点 Allow。
        if (current.connected === true || current.state === 'no-chrome' || current.state === 'no-mcp') {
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

      const state = snapshot.connecting === true
        ? 'connecting'
        : (checking ? 'checking' : snapshot.state)
      const title = describe(state, snapshot)
      const failed = hasError(snapshot)
      // title 给鼠标悬停；aria-label 带上功能名和失败原因，读屏/键盘用户才不用悬停
      // 就能知道这个按钮是干什么的、以及为什么没连上。
      const detail = failed
        ? `${title}; ${translate('error')}: ${String(snapshot.lastError)}`
        : title

      return h(React.Fragment, null,
        inlineStyles ? h('style', null, STYLES) : null,
        h('button', {
          type: 'button',
          className: 'dl-chip',
          'data-chrome-link': '',
          title: detail,
          'aria-label': `${translate('label')} · ${detail}`,
          'aria-busy': snapshot.connecting === true || checking ? 'true' : undefined,
          'data-state': state,
          onClick,
        },
          h('svg', {
            width: 18, height: 18, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false',
          },
            h('rect', {
              x: 3.25, y: 4.5, width: 17.5, height: 15, rx: 3,
              fill: 'none', stroke: 'currentColor', strokeWidth: 1.5,
            }),
            h('path', {
              d: 'M3.5 8.75h17', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round',
            }),
            h('circle', { cx: 6.35, cy: 6.65, r: 0.8, fill: 'currentColor' }),
            h('circle', { cx: 9.05, cy: 6.65, r: 0.8, fill: 'currentColor' }),
            h('path', {
              d: 'M8.4 12.6h7.2M8.4 15.6h4.4',
              stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', opacity: 0.5,
            }),
          ),
          h('span', { className: 'dl-dot', style: { background: dotColor(snapshot) } }),
        ),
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

        // 会话标题栏右上角：utilities 是「打开右侧边栏」按钮（corner）左边紧邻的一排。
        // order 取正值排在 open-in-app(-10)、forge(-8)、schedule(-5) 之后，
        // 也就是这一排的最右侧，紧贴会话 ⋯ 菜单与侧边栏开合按钮。
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'chrome-link',
          order: 10,
        }, ChromeLinkButton))
      },
    }
  },
})
