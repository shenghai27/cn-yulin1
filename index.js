/**
 * Host half of dsh-free-model-finder.
 *
 * Exposes /api/free-model-finder/* on the in-app web server:
 *   GET  /candidates  -> configured providers/models with a free hint
 *   POST /run         -> probe each candidate with a tiny real request,
 *                        skip failures, switch the live session + default to
 *                        the best working free model, return a report.
 *   GET  /status      -> last run report (also carries the full catalog)
 *   POST /select      -> switch the live session + default to one specific
 *                        model chosen from the right-click catalog menu.
 *
 * All model calls go through ctx.llm.stream; failures are terminal `finish`
 * chunks with reason.kind 'error' or 'aborted'. No credentials are read or
 * written by this plugin.
 */

const API_PREFIX = '/api/free-model-finder'

// A probe is a liveness check, not a benchmark. Reasoning models reserve output
// for thinking; too-small a cap makes healthy models reject the request.
const PROBE_TIMEOUT_MS = 12000
const PROBE_MAX_TOKENS = 128

// Candidates whose model id / name carries a free hint. Word boundaries keep
// "freedom" / "not-free-tier" from being treated as free, because one false
// positive would exclude every other candidate from the probe pool.
function looksFree(id, name) {
  const s = `${id || ''} ${name || ''}`.toLowerCase()
  // Reject explicit negations first ("not free", "non-free", "no free tier").
  if (/(?:not|non|no)-?(?:a-?)?[-_\s]?free/.test(s)) return false
  return /(^|[^a-z0-9])(free|freebie|trial|gratis)([^a-z0-9]|$)|(^|[^a-z0-9])0-?cost([^a-z0-9]|$)|zero-?cost/.test(s)
}

function failureOf(chunk) {
  if (chunk && chunk.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
    return chunk.reason.failure || { code: chunk.reason.kind, message: chunk.reason.kind }
  }
  return undefined
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', chunk => {
      data += chunk
      if (data.length > 64 * 1024) reject(new Error('body too large'))
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

export const inject = ['llm', 'agents']

export function apply(ctx) {
  const llm = ctx.llm
  let lastReport = { at: 0, status: 'idle', checked: 0, catalog: [], available: [], failed: [], selected: null }

  async function enumerate() {
    const providers = []
    const catalogErrors = []
    try {
      const list = llm.listProviders ? llm.listProviders() : []
      for (const p of Array.isArray(list) ? list : []) {
        if (p && typeof p.id === 'string') providers.push({ provider: p.id, name: p.name || p.id })
      }
    } catch { /* provider registry unavailable */ }

    // Only include configurable routes that are actually declared/configured.
    // listConfigurableProviders() also returns never-configured catalog entries;
    // those have no adapter and would only produce NO_ADAPTER noise below.
    try {
      if (typeof llm.listConfigurableProviders === 'function') {
        const extra = llm.listConfigurableProviders() || []
        for (const c of extra) {
          if (c && typeof c.provider === 'string' && c.declared !== false
            && !providers.some(x => x.provider === c.provider)) {
            providers.push({ provider: c.provider, name: c.displayName || c.provider })
          }
        }
      }
    } catch { /* optional registry unavailable */ }

    const out = []
    for (const p of providers) {
      try {
        const models = await llm.listModels(p.provider)
        for (const m of Array.isArray(models) ? models : []) {
          if (!m || typeof m.id !== 'string') continue
          out.push({
            provider: p.provider,
            providerName: p.name,
            model: m.id,
            name: m.name || m.id,
            freeHint: looksFree(m.id, m.name),
            badge: m.badge ? (typeof m.badge.text === 'string' ? m.badge.text : m.badge.text?.en || '') : '',
          })
        }
      } catch (err) {
        // A dormant/unregistered route is expected; a failure for a registered
        // route is real information the caller should see, not a silent drop.
        const code = String(err?.code || err?.message || err || 'UNKNOWN')
        if (code !== 'NO_ADAPTER') catalogErrors.push({ provider: p.provider, error: code })
      }
    }
    return { models: out, catalogErrors }
  }

  async function probeOne(entry, signal) {
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    let externalAbort = false
    if (signal) {
      if (signal.aborted) { controller.abort(); externalAbort = true }
      else signal.addEventListener('abort', onAbort, { once: true })
    }
    let timedOut = false
    const onTimeout = () => { timedOut = true; controller.abort() }
    const timer = setTimeout(onTimeout, PROBE_TIMEOUT_MS)
    let terminal = 'unknown'
    let failure
    try {
      for await (const chunk of llm.stream({
        provider: entry.provider,
        model: entry.model,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }],
        maxTokens: PROBE_MAX_TOKENS,
        signal: controller.signal,
      })) {
        if (chunk && chunk.type === 'finish') {
          terminal = chunk.reason?.kind || 'unknown'
          failure = failureOf(chunk)
          break
        }
      }
    } catch (err) {
      terminal = 'error'
      failure = { code: 'PROBE_EXCEPTION', message: String(err?.message || err) }
    } finally {
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
    }
    const ok = terminal === 'stop' || terminal === 'max-tokens' || terminal === 'tool-calls'
    // Aborted/time-limited is "unknown", never a dead model: it only means we
    // stopped waiting, not that the provider rejected the request.
    const aborted = !ok && (timedOut || externalAbort || signal?.aborted || terminal === 'aborted')
    return {
      ok,
      aborted,
      terminal,
      failure: failure ? String(failure.code || failure.message || 'error') : undefined,
    }
  }

  function currentSessionId() {
    const agents = typeof ctx.agents?.list === 'function' ? ctx.agents.list() : []
    if (!agents.length) return undefined
    // DSH's Agent has no public createdAt; prefer the session header timestamp
    // when available, otherwise take the last registered live agent.
    const created = a => Number(a?.session?.header?.createdAt ?? a?.createdAt ?? 0)
    const agent = agents.reduce((a, b) => (created(b) >= created(a) ? b : a), agents[0])
    return agent?.session?.id || agent?.id || undefined
  }

  async function switchModel(selection, signal) {
    const next = { provider: selection.provider, model: selection.model }
    const sessionId = currentSessionId()
    // Track each path honestly: a missing service or a failed call must not be
    // reported to the user as a successful switch.
    const result = { sessionId, session: 'unavailable', default: 'unavailable', ok: false }

    const controller = typeof ctx.get === 'function' ? ctx.get('sessionController') : undefined
    if (sessionId && controller && typeof controller.selectModel === 'function') {
      try {
        await controller.selectModel({ sessionId, ...next })
        result.session = 'ok'
      } catch (err) {
        result.session = 'failed'
        result.sessionError = String(err?.message || err)
      }
    }

    const defaults = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : undefined
    if (defaults && typeof defaults.saveSelection === 'function') {
      try {
        await defaults.saveSelection(next)
        result.default = 'ok'
      } catch (err) {
        result.default = 'failed'
        result.defaultError = String(err?.message || err)
      }
    }

    // Only claim a session switch when the live session was actually selected.
    // selectModel() persists the default itself, so a default-only write is a
    // partial result, not a successful session switch.
    result.ok = result.session === 'ok'
    result.partial = !result.ok && result.default === 'ok'
    if (!result.ok) {
      result.reason = result.session === 'failed'
        ? result.sessionError
        : (result.partial ? 'Default model saved, but no live session was switched'
          : (result.default === 'failed' ? result.defaultError : 'No model selection service available'))
    }
    return result
  }

  async function run(signal) {
    const { models: candidates, catalogErrors } = await enumerate()
    if (candidates.length === 0) {
      lastReport = { at: Date.now(), status: 'done', checked: 0, catalog: [], available: [], failed: [], selected: null, message: 'No configured models' }
      return lastReport
    }
    const free = candidates.filter(c => c.freeHint)
    const pool = free.length ? free : candidates
    const available = []
    const failed = []
    let selected = null
    let aborted = false

    // Sequential probing keeps provider rate limits and cost low.
    for (const entry of pool) {
      if (signal?.aborted) break
      const result = await probeOne(entry, signal)
      if (result.aborted) { aborted = true; continue }
      if (result.ok) available.push({ ...entry, terminal: result.terminal })
      else failed.push({ ...entry, error: result.failure || result.terminal })
    }

    if (available.length) {
      const best = available[0]
      const applied = await switchModel(best, signal)
      selected = { ...best, ...applied }
    }

    lastReport = {
      at: Date.now(),
      status: aborted ? 'aborted' : 'done',
      checked: pool.length,
      catalog: candidates,
      catalogErrors,
      available: available.map(a => ({ provider: a.provider, model: a.model, name: a.name })),
      failed: failed.map(f => ({ provider: f.provider, model: f.model, name: f.name, error: f.error })),
      selected,
    }
    return lastReport
  }

  async function selectOne(provider, model) {
    const applied = await switchModel({ provider, model })
    // Always re-enumerate so the catalog reflects current configuration even
    // when the menu was opened before a config change.
    const { models: enumerated } = await enumerate()
    let catalog = enumerated
    if (!catalog.length) catalog = lastReport.catalog || []
    const entry = catalog.find(c => c.provider === provider && c.model === model)
      || { provider, model, name: model }
    lastReport = { ...lastReport, catalog, selected: { ...entry, ...applied } }
    return { ok: applied.ok, reason: applied.reason, applied, catalog, selected: lastReport.selected }
  }

  // Serve the JSON API in its own fiber so a composition without a web server
  // never breaks the model lane. `ctx.inject` waits for the service to exist.
  ctx.inject(['webServer'], scoped => {
    const server = scoped.webServer
    const handler = async (req, res) => {
      const url = new URL(req.url || '/', 'http://localhost')
      const path = url.pathname.slice(API_PREFIX.length).replace(/\/+$/, '') || '/'
      const method = String(req.method || 'GET').toUpperCase()
      const send = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(payload))
      }
      try {
        if (path === '/candidates' && method === 'GET') {
          const { models, catalogErrors } = await enumerate()
          return send(200, { candidates: models, catalogErrors })
        }
        if (path === '/providers' && method === 'GET') {
          const registered = llm.listProviders ? llm.listProviders() : []
          const configurable = typeof llm.listConfigurableProviders === 'function' ? await llm.listConfigurableProviders() : []
          const arkModels = await llm.listModels('doubao-ark').then(m => ({ ok: true, models: m })).catch(e => ({ ok: false, error: String(e?.message || e) }))
          return send(200, { registered, configurable, arkModels })
        }
        if (path === '/probe' && method === 'GET') {
          const provider = url.searchParams.get('provider') || ''
          const model = url.searchParams.get('model') || ''
          if (!provider || !model) return send(400, { error: 'provider and model query parameters are required' })
          const controller = new AbortController()
          const onAbort = () => controller.abort()
          req.once('aborted', onAbort)
          try {
            const result = await probeOne({ provider, model }, controller.signal)
            return send(200, { provider, model, ...result })
          } finally { req.removeListener('aborted', onAbort) }
        }
        if (path === '/status' && method === 'GET') return send(200, lastReport)
        if (path === '/run' && method === 'POST') {
          const controller = new AbortController()
          const onAbort = () => controller.abort()
          req.once('aborted', onAbort)
          // `res` 'close' also fires on a normal completed response in Node >= 16;
          // only forward a genuine mid-flight disconnect.
          const onResClose = () => { if (!res.writableEnded) onAbort() }
          res.once('close', onResClose)
          try { return send(200, await run(controller.signal)) }
          finally { req.removeListener('aborted', onAbort); res.removeListener('close', onResClose) }
        }
        if (path === '/select' && method === 'POST') {
          const raw = await readBody(req)
          let body = {}
          try { body = raw ? JSON.parse(raw) : {} } catch { return send(400, { error: 'invalid JSON body' }) }
          const provider = String(body.provider || '')
          const model = String(body.model || '')
          if (!provider || !model) return send(400, { error: 'provider and model are required' })
          return send(200, await selectOne(provider, model))
        }
        return send(404, { error: 'not found' })
      } catch (err) {
        return send(500, { error: String(err?.message || err), stack: String(err?.stack || '') })
      }
    }
    scoped.effect(() => server.register({ kind: 'prefix', path: API_PREFIX, auth: 'required', handler }), 'free-model-finder: api')
  })
}
