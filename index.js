/**
 * Chrome DevTools 连接状态（Host 半边）。
 *
 * 目的：让侧栏那个按钮**不触发授权框**就能知道自己是不是已经连上 Chrome。
 * 判定方法完全不碰浏览器：
 *   1. 读 Chrome 的 `<User Data>/DevToolsActivePort` 拿到 CDP 端口；
 *   2. `netstat -ano -p TCP` 找“对端是该端口、ESTABLISHED”的连接，拿属主 PID；
 *   3. `tasklist` 确认属主是 node.exe —— 也就是 DSH 起的那个 chrome-devtools MCP 子进程。
 * 只有第 3 步成立才算 connected；没端口=Chrome 没开/调试开关关着，有端口没连接=未授权。
 *
 * 连接动作只有一个：用最便宜的浏览器工具（默认 list_pages）触发 MCP 自己的那条 CDP 连接，
 * 于是 Chrome 弹一次授权框、用户点 Allow，之后整个 DSH 进程生命周期内所有会话复用这条连接。
 *
 * 路由（前缀，需通过宿主的 connection.requestRejection 鉴权）：
 *   GET  {routePrefix}/status
 *   POST {routePrefix}/connect
 *
 * @module @local/dsh-chrome-link
 */

import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Cordis 插件名（日志用）。 */
export const name = 'chrome-link'

/** 需要工具注册表来触发 MCP 调用。 */
export const inject = ['tools']

const DEFAULTS = {
  routePrefix: '/chrome-link',
  toolName: 'mcp__chrome-devtools__list_pages',
  connectTimeoutMs: 120_000,
  statusCacheMs: 1_500,
}

/**
 * @param ctx Cordis 上下文。
 * @param config 见 cordis.patch.yml 的 config。
 */
export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...(config ?? {}) }
  const userDataDir = typeof cfg.chromeUserDataDir === 'string' && cfg.chromeUserDataDir !== ''
    ? cfg.chromeUserDataDir
    : path.join(
      process.env.LOCALAPPDATA ?? path.join(process.env.USERPROFILE ?? '', 'AppData', 'Local'),
      'Google', 'Chrome', 'User Data',
    )

  const state = {
    connecting: false,
    lastError: null,
    lastAttemptAt: 0,
    lastConnectedAt: 0,
    lastPid: null,
  }
  let cache = { at: 0, value: null }
  let pending = null

  // ---- 探测 ---------------------------------------------------------------

  async function readDevToolsPort() {
    try {
      const text = await readFile(path.join(userDataDir, 'DevToolsActivePort'), 'utf8')
      const first = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean)
      const port = Number(first)
      return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null
    } catch {
      return null
    }
  }

  async function establishedPids(port) {
    try {
      const { stdout } = await run('netstat', ['-ano', '-p', 'TCP'], {
        windowsHide: true, timeout: 5_000, maxBuffer: 8 * 1024 * 1024,
      })
      const pids = new Set()
      for (const line of stdout.split(/\r?\n/)) {
        if (!line.includes('ESTABLISHED') || !line.includes(`:${port}`)) continue
        const cols = line.trim().split(/\s+/)
        // 本地端口是随机端口，只有“远端等于 CDP 端口”的行才说明有客户端连着 Chrome。
        if (!cols[2]?.endsWith(`:${port}`)) continue
        const pid = cols[cols.length - 1]
        if (/^\d+$/.test(pid)) pids.add(pid)
      }
      return [...pids]
    } catch {
      return []
    }
  }

  async function isNodeProcess(pid) {
    try {
      const { stdout } = await run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
        windowsHide: true, timeout: 5_000,
      })
      return /node\.exe/i.test(stdout)
    } catch {
      return false
    }
  }

  async function probeNow() {
    const checkedAt = Date.now()
    const port = await readDevToolsPort()
    if (port === null) {
      return { state: 'no-chrome', connected: false, port: null, checkedAt }
    }
    const pids = await establishedPids(port)
    for (const pid of pids) {
      if (await isNodeProcess(pid)) {
        state.lastPid = pid
        return { state: 'connected', connected: true, port, pid, checkedAt }
      }
    }
    return { state: 'idle', connected: false, port, checkedAt }
  }

  async function probe(force = false) {
    const now = Date.now()
    if (!force && cache.value !== null && now - cache.at < cfg.statusCacheMs) return cache.value
    const value = await probeNow()
    cache = { at: Date.now(), value }
    return value
  }

  function statusPayload(link) {
    return {
      ...link,
      connecting: state.connecting,
      lastError: state.lastError,
      lastAttemptAt: state.lastAttemptAt,
      lastConnectedAt: state.lastConnectedAt,
      pid: link.pid ?? state.lastPid,
    }
  }

  // ---- 连接 ---------------------------------------------------------------

  function describe(error) {
    if (error === undefined || error === null) return 'unknown error'
    if (typeof error === 'string') return error
    if (error instanceof Error) return error.message
    try {
      return JSON.stringify(error)
    } catch {
      return String(error)
    }
  }

  async function runConnect() {
    const definition = ctx.tools.get(cfg.toolName)
    if (definition === undefined) {
      state.lastError = `MCP tool ${cfg.toolName} is not registered (chrome-devtools MCP not connected)`
      return { ok: false, error: state.lastError }
    }
    state.connecting = true
    state.lastAttemptAt = Date.now()
    state.lastError = null
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('connect timeout')), cfg.connectTimeoutMs)
    try {
      // 直接调工具定义：这是“替 MCP 发起它自己的第一次调用”，
      // 建立的连接随后由所有会话复用。
      await definition.execute({}, {
        callId: 'chrome-link-connect',
        rootCallId: 'chrome-link-connect',
        name: definition.name,
        arguments: {},
        signal: controller.signal,
        deferContext() {},
        concludeTurn() {},
      })
      state.lastConnectedAt = Date.now()
      return { ok: true }
    } catch (error) {
      state.lastError = describe(error)
      return { ok: false, error: state.lastError }
    } finally {
      clearTimeout(timer)
      state.connecting = false
      cache = { at: 0, value: null }
    }
  }

  /** 单飞：连点按钮不会堆出多个授权框。 */
  function connect() {
    pending ??= runConnect().finally(() => { pending = null })
    return pending
  }

  // ---- HTTP 路由 ----------------------------------------------------------

  function reply(res, status, body) {
    const text = JSON.stringify(body)
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(text)
  }

  function handler(req, res) {
    void (async () => {
      try {
        // 与宿主其它自建路由同一套口径：先过信任栅栏（未认证 401、跨站 403）。
        const connection = ctx.get('connection')
        if (connection !== undefined && typeof connection.requestRejection === 'function') {
          const rejection = connection.requestRejection({ headers: req.headers })
          if (rejection !== undefined) {
            reply(res, rejection, { ok: false, error: 'unauthorized' })
            return
          }
        }

        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const sub = url.pathname.slice(cfg.routePrefix.length) || '/'

        if (sub === '/status' && (req.method === 'GET' || req.method === 'HEAD')) {
          const link = await probe()
          reply(res, 200, { ok: true, ...statusPayload(link) })
          return
        }

        if (sub === '/connect' && req.method === 'POST') {
          if (state.connecting) {
            const link = await probe(true)
            reply(res, 200, { ok: true, started: false, busy: true, ...statusPayload(link) })
            return
          }
          // 先回“已开始”，让浏览器侧立刻切成“连接中”，不占住这个请求 120 秒。
          const link = await probe()
          reply(res, 202, { ok: true, started: true, ...statusPayload(link) })
          void connect()
          return
        }

        reply(res, 404, { ok: false, error: 'not found' })
      } catch (error) {
        try {
          reply(res, 500, { ok: false, error: describe(error) })
        } catch {
          // 响应已发出，忽略。
        }
      }
    })()
  }

  ctx.inject(['webServer'], (inner) => {
    inner.effect(() => inner.webServer.register({
      kind: 'prefix',
      path: cfg.routePrefix,
      handler,
    }))
  })
}
