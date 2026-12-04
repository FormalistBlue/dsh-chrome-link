/**
 * Chrome DevTools 连接状态按钮（Client 半边）。
 *
 * 挂在侧栏底部的 `sidebar.footer.action`（和 Settings、cost-meter 同一排）：
 *   - 绿点 = 已连上 Chrome（chrome-devtools 工具可以直接用）；
 *   - 灰点 = 未连接（点一下触发一次 CDP 连接，Chrome 会弹一次授权框）；
 *   - 黄点 = 连接中。
 *
 * 状态只读 Host 的 `/chrome-link/status`（netstat 探测，不碰浏览器），所以轮询不会弹框。
 *
 * @module @local/dsh-chrome-link/client
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-chrome-link',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const ROUTE = '/chrome-link'
    const POLL_MS = 5_000
    const FAST_POLL_MS = 1_000

    const DICT = {
      zh: {
        label: 'Chrome 调试连接',
        connected: '已连接：chrome-devtools 工具可用（点击重新确认）',
        connecting: '正在连接：请在 Chrome 弹窗里点 Allow',
        idle: '未连接（点击发起连接，Chrome 会请求授权）',
        'no-chrome': 'Chrome 未运行，或未开启“允许远程调试”',
        unknown: '正在读取连接状态…',
        error: '连接失败',
      },
      en: {
        label: 'Chrome debug link',
        connected: 'Connected: chrome-devtools tools are available (click to re-check)',
        connecting: 'Connecting: click Allow in the Chrome prompt',
        idle: 'Not connected (click to connect; Chrome will ask for permission)',
        'no-chrome': 'Chrome is not running, or remote debugging is off',
        unknown: 'Reading link status…',
        error: 'Connection failed',
      },
    }

    /** Locale-bound translator; replaced once the locale service is available. */
    let translate = (key) => DICT.zh[key] ?? key

    const STYLES = [
      '.dl-wrap{position:relative;flex:0 0 36px;align-self:center;width:36px;height:36px;margin:4px 2px;box-sizing:border-box}',
      '.dl-chip{box-sizing:border-box;display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;',
      'border-radius:var(--dsw-radius-md,12px);background:transparent;color:var(--dsw-alias-label-primary);',
      'cursor:pointer;position:relative}',
      '.dl-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dl-chip:focus-visible{outline:2px solid var(--dsw-alias-accent,#4a7dff);outline-offset:-2px}',
      '.dl-chip[data-state="connecting"]{cursor:progress}',
      '.dl-chip[data-state="connecting"] svg{animation:dl-pulse 1.1s ease-in-out infinite}',
      '.dl-dot{position:absolute;right:6px;bottom:6px;width:8px;height:8px;border-radius:999px;',
      'box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-1,#fff)}',
      '@keyframes dl-pulse{0%,100%{opacity:.4}50%{opacity:1}}',
    ].join('')

    function dotColor(snapshot) {
      if (snapshot.connected === true) return 'var(--dsw-static-green-500,#22a06b)'
      if (snapshot.connecting === true || snapshot.state === 'connecting') return 'var(--dsw-static-amber-500,#d68b00)'
      return 'var(--dsw-alias-label-tertiary,#9aa0a6)'
    }

    function describe(state, snapshot) {
      if (snapshot.connecting === true) return translate('connecting')
      if (snapshot.connected === true) return translate('connected')
      if (state === 'no-chrome') return translate('no-chrome')
      if (state === 'idle') return translate('idle')
      return translate('unknown')
    }

    function ChromeLinkButton() {
      const [snapshot, setSnapshot] = React.useState({ state: 'unknown', connected: false, connecting: false })
      const fastRef = React.useRef(false)

      React.useEffect(() => {
        let stopped = false
        let timer = null
        const tick = async () => {
          if (stopped) return
          try {
            const response = await fetch(`${ROUTE}/status`, {
              headers: { accept: 'application/json' },
              cache: 'no-store',
            })
            if (response.ok) {
              const next = await response.json()
              if (!stopped) {
                setSnapshot(next)
                fastRef.current = next.connecting === true
              }
            }
          } catch {
            // Host 重启或页面切换期间忽略：下一次轮询自会恢复。
          }
          if (!stopped) timer = setTimeout(tick, fastRef.current ? FAST_POLL_MS : POLL_MS)
        }
        void tick()
        return () => {
          stopped = true
          if (timer !== null) clearTimeout(timer)
        }
      }, [])

      const onClick = React.useCallback(() => {
        fastRef.current = true
        setSnapshot((prev) => ({ ...prev, connecting: true }))
        void fetch(`${ROUTE}/connect`, {
          method: 'POST',
          headers: { accept: 'application/json' },
        }).catch(() => {})
      }, [])

      const state = snapshot.connecting === true ? 'connecting' : snapshot.state
      const title = describe(state, snapshot)
      const failed = snapshot.lastError !== null && snapshot.lastError !== undefined && snapshot.connected !== true

      return h('div', { className: 'dl-wrap' },
        h('style', null, STYLES),
        h('button', {
          type: 'button',
          className: 'dl-chip',
          title: failed ? `${title}\n${String(snapshot.lastError)}` : title,
          'aria-label': title,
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
