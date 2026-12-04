/**
 * Chrome DevTools 连接状态（Host 半边）。
 *
 * 目的：让标题栏那个按钮**不触发授权框**就能知道自己是不是已经连上 Chrome。
 * 判定方法完全不碰浏览器：
 *   1. 检查 chrome-devtools MCP 工具是否已在宿主注册；
 *   2. 读 Chrome 的 `<User Data>/DevToolsActivePort` 拿到 CDP 端口；
 *   3. `netstat -ano` 同时覆盖 IPv4/IPv6：先确认回环地址正在 LISTENING（过滤崩溃残留的过期端口文件），
 *      再找“远端是回环该端口、状态 ESTABLISHED”的连接，拿属主 PID；
 *   4. 对新出现的 PID 校验属主（`tasklist` 确认 `node.exe`，并尝试通过 CIM 确认是当前 DSH 后代或
 *      chrome-devtools 进程，结果按 PID 缓存并在连接断开或过期后自动失效）。
 * 只有第 4 步成立才算 connected；没注册工具=no-mcp，没端口或未监听=no-chrome，有监听没连接=idle。
 *
 * 连接动作只有一个：用最便宜的浏览器工具（默认 list_pages）触发 MCP 自己的那条 CDP 连接，
 * 于是 Chrome 弹一次授权框、用户点 Allow，之后整个 DSH 进程生命周期内所有会话复用这条连接。
 *
 * 路由（前缀，需通过宿主的 connection.requestRejection 鉴权）：
 *   GET  {routePrefix}/status[?force=1]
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
  statusCacheMs: 800,
  pidCacheTtlMs: 60_000,
}

/**
 * 解析 Windows `netstat -ano` 输出，同时覆盖 IPv4 和 IPv6。
 * 导出仅供单测或复用，不影响插件运行。
 */
export function parseNetstatForPort(stdout, port) {
  const loopbackTargets = new Set([`127.0.0.1:${port}`, `[::1]:${port}`])
  const listenTargets = new Set([
    `127.0.0.1:${port}`,
    `[::1]:${port}`,
    `0.0.0.0:${port}`,
    `[::]:${port}`,
  ])
  let listening = false
  const pids = new Set()

  for (const line of stdout.split(/\r?\n/)) {
    if (!line.includes(`:${port}`)) continue
    const cols = line.trim().split(/\s+/)
    if (cols.length < 5 || cols[0] !== 'TCP') continue
    const [, localAddr, foreignAddr, sockState, pid] = cols
    if (sockState === 'LISTENING' && listenTargets.has(localAddr)) {
      listening = true
      continue
    }
    if (sockState === 'ESTABLISHED' && loopbackTargets.has(foreignAddr) && /^\d+$/.test(pid)) {
      pids.add(pid)
    }
  }
  return { listening, pids: [...pids] }
}

/**
 * 从 MCP 工具返回值中提取“不抛异常但标记失败”的错误信息。
 */
export function extractToolError(result, describeFn = describeError) {
  if (result === null || result === undefined || typeof result !== 'object') return null
  if (result.isError === true) {
    if (Array.isArray(result.content)) {
      const text = result.content
        .map((item) => (typeof item === 'string' ? item : item?.text))
        .filter(Boolean)
        .join('\n')
        .trim()
      if (text !== '') return text
    }
    if (result.error !== undefined && result.error !== null) return describeFn(result.error)
    return 'MCP tool returned an error'
  }
  if (result.ok === false && result.error !== undefined && result.error !== null) {
    return describeFn(result.error)
  }
  return null
}

function describeError(error) {
  if (error === undefined || error === null) return 'unknown error'
  if (typeof error === 'string') return error
  if (error instanceof Error) return error.message
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/**
 * @param ctx Cordis 上下文。
 * @param config 见 cordis.patch.yml 的 config。
 */
export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...(config ?? {}) }
  const routePrefix = (
    typeof cfg.routePrefix === 'string' && cfg.routePrefix !== ''
      ? cfg.routePrefix
      : DEFAULTS.routePrefix
  ).replace(/\/+$/, '') || DEFAULTS.routePrefix

  const localAppData = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local')
  const userDataDir = typeof cfg.chromeUserDataDir === 'string' && cfg.chromeUserDataDir !== ''
    ? cfg.chromeUserDataDir
    : path.join(localAppData, 'Google', 'Chrome', 'User Data')

  const state = {
    connecting: false,
    lastError: null,
    lastAttemptAt: 0,
    lastConnectedAt: 0,
    lastPid: null,
  }
  let cache = { at: 0, value: null }
  let cacheGen = 0
  let probeGen = 0
  let probePending = null
  let pending = null
  let activeController = null
  let activeTimer = null
  let wasConnected = false
  let disposed = false
  /** @type {Map<string, { match: boolean, at: number }>} */
  const pidCache = new Map()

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

  async function inspectPortSockets(port) {
    try {
      const { stdout } = await run('netstat', ['-ano'], {
        windowsHide: true, timeout: 5_000, maxBuffer: 8 * 1024 * 1024,
      })
      return { ok: true, ...parseNetstatForPort(stdout, port) }
    } catch {
      return { ok: false, listening: false, pids: [] }
    }
  }

  async function isNodeProcess(pid) {
    try {
      const { stdout } = await run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
        windowsHide: true, timeout: 5_000,
      })
      return /^"node\.exe",/im.test(stdout)
    } catch {
      return false
    }
  }

  /**
   * 尝试通过 CIM 校验该 node.exe 是否属于当前 DSH 进程树或 chrome-devtools MCP，
   * 减少本机其他 node 工具（如 Playwright）连着 Chrome 时的误报。
   * CIM 不可用时返回 null，交由调用方安全回退到 tasklist 结果。
   */
  async function inspectNodeOwnership(pid) {
    if (!/^\d+$/.test(pid)) return false
    const script = [
      `$cur=${pid};$root=${process.pid};$desc=$false;$cmd='';`,
      'for($i=0;$i -lt 8 -and $cur -gt 0;$i++){',
      '$p=Get-CimInstance Win32_Process -Filter ("ProcessId="+$cur) -ErrorAction Stop;',
      'if(-not $p){break}',
      'if($i -eq 0){$cmd=[string]$p.CommandLine}',
      'if([int]$p.ParentProcessId -eq $root){$desc=$true;break}',
      '$cur=[int]$p.ParentProcessId',
      '}',
      '[pscustomobject]@{desc=$desc;cmd=$cmd}|ConvertTo-Json -Compress',
    ].join('')
    try {
      const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true, timeout: 4_000,
      })
      const parsed = JSON.parse(stdout.trim())
      if (parsed.desc === true) return true
      if (typeof parsed.cmd === 'string' && parsed.cmd.trim() !== '') {
        return /chrome[-_]?devtools/i.test(parsed.cmd)
      }
      // 成功查到进程信息但非当前进程树且无法读取命令行（通常是其他用户/提权进程），不视为当前 MCP。
      return false
    } catch {
      return null
    }
  }

  async function isChromeMcpProcess(pid) {
    const now = Date.now()
    const cached = pidCache.get(pid)
    if (cached !== undefined && now - cached.at < cfg.pidCacheTtlMs) {
      return cached.match
    }
    const isNode = await isNodeProcess(pid)
    let match = false
    if (isNode) {
      const owned = await inspectNodeOwnership(pid)
      match = owned === null ? true : owned
    }
    pidCache.set(pid, { match, at: Date.now() })
    return match
  }

  function prunePidCache(activePids) {
    const active = new Set(activePids)
    for (const pid of pidCache.keys()) {
      if (!active.has(pid)) pidCache.delete(pid)
    }
  }

  async function probeNow() {
    const checkedAt = Date.now()
    const toolReady = ctx.tools.get(cfg.toolName) !== undefined
    if (!toolReady) {
      wasConnected = false
      pidCache.clear()
      return { state: 'no-mcp', connected: false, toolReady: false, port: null, pid: null, checkedAt }
    }

    const port = await readDevToolsPort()
    if (port === null) {
      wasConnected = false
      pidCache.clear()
      return { state: 'no-chrome', connected: false, toolReady: true, port: null, pid: null, checkedAt }
    }

    const sockets = await inspectPortSockets(port)
    prunePidCache(sockets.pids)

    if (sockets.ok && !sockets.listening) {
      // DevToolsActivePort 存在但端口已无人监听（Chrome 崩溃或被强杀残留）。
      wasConnected = false
      return { state: 'no-chrome', connected: false, toolReady: true, port: null, pid: null, checkedAt }
    }

    for (const pid of sockets.pids) {
      if (await isChromeMcpProcess(pid)) {
        state.lastPid = pid
        // 探测到已连通时清空陈旧报错，避免后续断开时翻出几小时前的旧错误。
        state.lastError = null
        if (!wasConnected) {
          state.lastConnectedAt = checkedAt
          wasConnected = true
        }
        return { state: 'connected', connected: true, toolReady: true, port, pid, checkedAt }
      }
    }

    wasConnected = false
    return { state: 'idle', connected: false, toolReady: true, port, pid: null, checkedAt }
  }

  async function probe(force = false) {
    const now = Date.now()
    if (!force && cache.value !== null && now - cache.at < cfg.statusCacheMs) return cache.value
    if (!force && probePending !== null) return probePending
    const gen = ++probeGen
    const runProbe = probeNow().then((value) => {
      if (gen >= cacheGen) {
        cacheGen = gen
        cache = { at: Date.now(), value }
      }
      return value
    })
    probePending = runProbe.finally(() => {
      if (probePending === runProbe) probePending = null
    })
    return probePending
  }

  function statusPayload(link) {
    return {
      ...link,
      connecting: state.connecting,
      lastError: state.lastError,
      lastAttemptAt: state.lastAttemptAt,
      lastConnectedAt: state.lastConnectedAt,
      pid: link.connected === true ? (link.pid ?? null) : null,
      lastPid: state.lastPid,
    }
  }

  // ---- 连接 ---------------------------------------------------------------

  async function runConnect(definition) {
    state.connecting = true
    state.lastAttemptAt = Date.now()
    state.lastError = null

    const controller = new AbortController()
    activeController = controller

    let timer = null
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const timeoutError = new Error('connect timeout')
        controller.abort(timeoutError)
        reject(timeoutError)
      }, cfg.connectTimeoutMs)
      activeTimer = timer
    })

    const callId = `chrome-link-connect-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    // 直接调工具定义：这是“替 MCP 发起它自己的第一次调用”，
    // 建立的连接随后由所有会话复用。
    const execPromise = Promise.resolve().then(() => definition.execute({}, {
      callId,
      rootCallId: callId,
      name: definition.name,
      arguments: {},
      signal: controller.signal,
      deferContext() {},
      concludeTurn() {},
    }))
    // 若超时先触发，吸收后续延迟抛出的异常避免 UnhandledPromiseRejection。
    execPromise.catch(() => {})

    try {
      const result = await Promise.race([execPromise, timeoutPromise])
      const toolError = extractToolError(result, describeError)
      if (toolError !== null) {
        state.lastError = toolError
        return { ok: false, error: state.lastError }
      }
      state.lastConnectedAt = Date.now()
      state.lastError = null
      return { ok: true }
    } catch (error) {
      if (!disposed) {
        state.lastError = describeError(error)
      }
      return { ok: false, error: state.lastError ?? describeError(error) }
    } finally {
      if (timer !== null) clearTimeout(timer)
      if (activeTimer === timer) activeTimer = null
      if (activeController === controller) activeController = null
      state.connecting = false
      cache = { at: 0, value: null }
    }
  }

  /** 单飞：同步进入 connecting 状态，连点按钮不会堆出多个授权框。 */
  function connect(definition) {
    pending ??= runConnect(definition).finally(() => { pending = null })
    return pending
  }

  if (typeof ctx.on === 'function') {
    ctx.on('dispose', () => {
      disposed = true
      if (activeTimer !== null) {
        clearTimeout(activeTimer)
        activeTimer = null
      }
      if (activeController !== null) {
        activeController.abort(new Error('plugin disposed'))
        activeController = null
      }
    })
  }

  // ---- HTTP 路由 ----------------------------------------------------------

  function reply(res, status, body, headOnly = false) {
    const text = JSON.stringify(body)
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.setHeader('content-length', Buffer.byteLength(text))
    res.end(headOnly ? undefined : text)
  }

  function handler(req, res) {
    void (async () => {
      try {
        // 与宿主其它自建路由同一套口径：先过信任栅栏（未认证 401、跨站 403）。
        const connection = ctx.get('connection')
        if (connection !== undefined && typeof connection.requestRejection === 'function') {
          const rejection = connection.requestRejection({ headers: req.headers })
          if (rejection !== undefined) {
            const error = rejection === 403 ? 'forbidden' : 'unauthorized'
            reply(res, rejection, { ok: false, error }, req.method === 'HEAD')
            return
          }
        }

        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const sub = url.pathname.slice(routePrefix.length) || '/'

        if (sub === '/status' && (req.method === 'GET' || req.method === 'HEAD')) {
          const force = url.searchParams.get('force') === '1' || url.searchParams.get('force') === 'true'
          const link = await probe(force)
          reply(res, 200, { ok: true, ...statusPayload(link) }, req.method === 'HEAD')
          return
        }

        if (sub === '/connect' && req.method === 'POST') {
          if (pending !== null || state.connecting) {
            const link = await probe(true)
            reply(res, 200, { ok: true, started: false, busy: true, ...statusPayload(link) })
            return
          }
          const definition = ctx.tools.get(cfg.toolName)
          if (definition === undefined) {
            state.lastAttemptAt = Date.now()
            state.lastError = `MCP tool ${cfg.toolName} is not registered (chrome-devtools MCP not connected)`
            const link = await probe(true)
            reply(res, 503, { ok: false, started: false, error: state.lastError, ...statusPayload(link) })
            return
          }
          // 先同步进入 connecting 并立好单飞锁，再立刻回 202，避免竞态且保证响应中 connecting=true。
          const base = cache.value
          cache = { at: 0, value: null }
          void connect(definition)
          const link = base !== null && base.toolReady === true
            ? base
            : {
              state: 'idle',
              connected: false,
              toolReady: true,
              port: null,
              pid: null,
              checkedAt: Date.now(),
            }
          reply(res, 202, { ok: true, started: true, ...statusPayload(link) })
          return
        }

        reply(res, 404, { ok: false, error: 'not found' }, req.method === 'HEAD')
      } catch (error) {
        try {
          reply(res, 500, { ok: false, error: describeError(error) }, req.method === 'HEAD')
        } catch {
          // 响应已发出，忽略。
        }
      }
    })()
  }

  ctx.inject(['webServer'], (inner) => {
    inner.effect(() => inner.webServer.register({
      kind: 'prefix',
      path: routePrefix,
      handler,
    }))
  })
}
