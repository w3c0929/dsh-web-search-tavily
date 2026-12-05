// index.js — Tavily search provider for the DSH web capability seam.
/**
 * Registers search provider id `tavily` into `ctx.web`. The provider talks to
 * the Tavily Search API directly: one POST, no auxiliary model request, so a
 * search costs one Tavily credit and nothing from the chat model's balance.
 *
 * Credential resolution order (first non-empty wins):
 *   1. `config.apiKey` — a literal key in the row config
 *   2. the DSH credential store, via `ctx.credentials.resolve(apiKeyEnv)`  ← the
 *      place the settings page writes to
 *   3. the process environment (filled from `.env` layers at launch)
 *   4. `$DSH_HOME/.env`, read at call time so a key added after launch works
 *      without restarting the harness
 *
 * `available()` must answer the credential store too, even though it is
 * synchronous: the seam filters providers with it before it ever calls
 * `ready()`, so a key that only lives in the store would otherwise make the
 * provider look unusable (and, with a pinned `searchProvider`, fail every
 * search with `WEB_PROVIDER_CONFIGURED_UNAVAILABLE`). The store is therefore
 * probed once at activation and again whenever the credential changes.
 *
 * Nothing here is network-checked by `available()` / `ready()`: both answer
 * from configuration only, as the seam requires.
 */
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search-tavily'

/** The web seam this provider registers into. */
export const inject = ['web']

/** Config defaults; a row may override any field. */
const DEFAULTS = {
  providerId: 'tavily',
  title: 'Tavily',
  apiKey: '',
  apiKeyEnv: 'TAVILY_API_KEY',
  endpoint: 'https://api.tavily.com/search',
  maxResults: 8,
  searchDepth: 'basic',
  topic: 'general',
  includeAnswer: false,
  timeoutMs: 30_000,
}

/** Tavily's own ceiling on `max_results`. */
const TAVILY_MAX_RESULTS = 20

/** Snippet / summary bounds handed to the tool layer. */
const SNIPPET_CHARS = 400
const SUMMARY_CHARS = 1_600

/** Locale text shown under the provider picker. */
const DESCRIPTION = {
  en: 'Tavily web search: results come from api.tavily.com and cost Tavily credits, not model tokens. Needs a Tavily API key in TAVILY_API_KEY.',
  zh: 'Tavily 网页搜索：结果来自 api.tavily.com，消耗 Tavily 额度而不是模型 token。需要在 TAVILY_API_KEY 中提供 Tavily 密钥。',
}

/** A thrown value that carries a machine-routable `code`, like the seam's WebError. */
function webError(message, code) {
  const error = new Error(message)
  error.name = 'WebError'
  error.code = code
  return error
}

/** Trim to `limit` characters without cutting a surrogate pair in half. */
function clip(text, limit) {
  if (text.length <= limit) return text
  const cut = text.slice(0, limit)
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
}

/** Parse `KEY=VALUE` lines; quotes are stripped and trailing `# comments` dropped. */
function parseDotenv(text) {
  const values = {}
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (match === null) continue
    let value = match[2].trim()
    if (value.length > 1 && (value.startsWith('"') || value.startsWith("'"))) {
      value = value.slice(1, -1)
    } else {
      value = value.replace(/\s+#.*$/, '').trim()
    }
    values[match[1]] = value
  }
  return values
}

/** `$DSH_HOME/.env` reader, re-read only when the file's mtime changes. */
const dotenvCache = { path: '', mtimeMs: -1, values: {} }

function dotenvValue(ref) {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  const path = join(home, '.env')
  try {
    const mtimeMs = statSync(path).mtimeMs
    if (dotenvCache.path !== path || dotenvCache.mtimeMs !== mtimeMs) {
      dotenvCache.path = path
      dotenvCache.mtimeMs = mtimeMs
      dotenvCache.values = parseDotenv(readFileSync(path, 'utf8'))
    }
    return dotenvCache.values[ref]
  } catch {
    return undefined
  }
}

/** Normalize a Tavily `published_date` (RFC 1123) into ISO-8601 when parseable. */
function isoDate(value) {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

/**
 * Build the provider bound to one plugin instance.
 * @param {object} ctx - the plugin context; only `web` and optional `credentials` are used.
 * @param {object} rawConfig - row config, merged over DEFAULTS.
 */
export function createProvider(ctx, rawConfig = {}) {
  const cfg = { ...DEFAULTS, ...rawConfig }
  const ref = String(cfg.apiKeyEnv || DEFAULTS.apiKeyEnv)
  /**
   * What the credential store said about `ref`. `unknown` covers a service that
   * is not mounted yet, one this fiber cannot reach, and a failed query: in all
   * three cases the provider stays selectable and `ready()` decides the truth,
   * instead of a silent failure hiding the provider for the whole process.
   */
  let storeState = 'unknown'

  /**
   * Ask the credential store whether it holds this reference. `available()` is
   * synchronous and the seam consults it before `ready()`, so this runs at
   * activation and on every credential change instead of inside the predicate.
   */
  /** The credentials service, whether or not this fiber declared it in `inject`. */
  function credentialService() {
    try {
      return ctx.reflect?.get?.('credentials', false) ?? ctx.credentials
    } catch {
      return undefined
    }
  }

  async function refreshCredential() {
    const service = credentialService()
    if (typeof service?.describe !== 'function') {
      storeState = 'unknown'
      return storeState
    }
    try {
      const info = await service.describe(ref)
      storeState = info?.configured === true ? 'configured' : 'missing'
    } catch {
      storeState = 'unknown'
    }
    return storeState
  }

  async function resolveKey() {
    const literal = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : ''
    if (literal !== '') return literal

    try {
      const hit = await credentialService()?.resolve?.(ref)
      const stored = hit === undefined || hit === null ? '' : String(hit.value ?? '').trim()
      if (stored !== '') return stored
    } catch {
      // A missing or failing credential service falls through to the env layers.
    }

    const fromEnv = (process.env[ref] ?? '').trim()
    if (fromEnv !== '') return fromEnv

    return (dotenvValue(ref) ?? '').trim()
  }

  function hasKeySync() {
    const literal = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : ''
    return literal !== '' || storeState !== 'missing'
      || (process.env[ref] ?? '').trim() !== ''
      || (dotenvValue(ref) ?? '').trim() !== ''
  }

  function endpoint() {
    const value = typeof cfg.endpoint === 'string' && cfg.endpoint.trim() !== ''
      ? cfg.endpoint.trim()
      : DEFAULTS.endpoint
    return value
  }

  async function search(request, signal) {
    if (signal?.aborted === true) throw webError('Tavily search was cancelled', 'WEB_ABORTED')

    const key = await resolveKey()
    if (key === '') {
      throw webError(
        `Tavily is selected for web search but no API key was found. Set ${ref} in the `
        + `credential store, the environment, or $DSH_HOME/.env, or put apiKey in the `
        + 'web-search-tavily plugin config.',
        'WEB_PROVIDER_CREDENTIAL_MISSING',
      )
    }
    if (signal?.aborted === true) throw webError('Tavily search was cancelled', 'WEB_ABORTED')

    const requested = Number.isFinite(request.maxResults) ? request.maxResults : cfg.maxResults
    const maxResults = Math.min(Math.max(1, Math.trunc(requested)), TAVILY_MAX_RESULTS)

    const body = {
      api_key: key,
      query: request.query,
      max_results: maxResults,
      search_depth: cfg.searchDepth === 'advanced' ? 'advanced' : 'basic',
      topic: cfg.topic === 'news' || cfg.topic === 'finance' ? cfg.topic : 'general',
      include_answer: cfg.includeAnswer === true,
      include_raw_content: false,
    }

    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(new Error('tavily timeout')), Math.max(1_000, Number(cfg.timeoutMs) || DEFAULTS.timeoutMs))
    const composed = signal === undefined
      ? timeout.signal
      : AbortSignal.any([signal, timeout.signal])

    let response
    try {
      response = await fetch(endpoint(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify(body),
        signal: composed,
      })
    } catch (error) {
      if (signal?.aborted === true || timeout.signal.aborted === true) {
        throw webError('Tavily search was cancelled or timed out', 'WEB_ABORTED')
      }
      throw webError(`Tavily search failed to reach ${endpoint()}: ${error instanceof Error ? error.message : String(error)}`, 'WEB_PROVIDER_ERROR')
    } finally {
      clearTimeout(timer)
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      const hint = response.status === 401 || response.status === 403
        ? ` — the Tavily key in ${ref} was rejected`
        : ''
      throw webError(
        `Tavily search returned HTTP ${response.status}${hint}${detail === '' ? '' : `: ${clip(detail, 300)}`}`,
        'WEB_PROVIDER_ERROR',
      )
    }

    let payload
    try {
      payload = await response.json()
    } catch (error) {
      throw webError(`Tavily search returned unreadable JSON: ${error instanceof Error ? error.message : String(error)}`, 'WEB_PROVIDER_ERROR')
    }

    const rows = Array.isArray(payload?.results) ? payload.results : []
    const sources = []
    for (const row of rows) {
      if (row === null || typeof row !== 'object') continue
      const url = typeof row.url === 'string' ? row.url.trim() : ''
      if (url === '') continue
      const content = typeof row.content === 'string' ? row.content.trim() : ''
      const source = { url }
      const title = typeof row.title === 'string' ? row.title.trim() : ''
      if (title !== '') source.title = title
      if (content !== '') {
        source.snippet = clip(content, SNIPPET_CHARS)
        source.summary = clip(content, SUMMARY_CHARS)
      }
      const publishedAt = isoDate(row.published_date)
      if (publishedAt !== undefined) source.publishedAt = publishedAt
      sources.push(source)
      if (sources.length >= maxResults) break
    }

    const result = { sources, truncated: false }
    const answer = typeof payload?.answer === 'string' ? payload.answer.trim() : ''
    if (cfg.includeAnswer === true && answer !== '') result.content = answer
    return result
  }

  return {
    id: String(cfg.providerId || DEFAULTS.providerId),
    title: String(cfg.title || DEFAULTS.title),
    description: DESCRIPTION,
    available: () => hasKeySync(),
    ready: async () => {
      // The seam asks this before offering the tool, which is the first moment
      // worth retrying a store that was not mounted when the plugin started.
      if (storeState === 'unknown' || !hasKeySync()) await refreshCredential()
      return (await resolveKey()) !== ''
    },
    search,
    /** Not part of the seam's interface; `apply()` uses it to track store changes. */
    credentialRef: ref,
    refreshCredential,
  }
}

/** Register the provider; the returned disposer unregisters it on unload. */
export function apply(ctx, config = {}) {
  const provider = createProvider(ctx, config)
  ctx.effect(() => ctx.web.registerSearchProvider(provider))
  ctx.effect(() => {
    // `available()` is synchronous, so the store is sampled here: once now, and
    // again whenever the reference changes (the settings page writes through
    // `credentials.set`, which fans this event out).
    void provider.refreshCredential()
    const disposers = []
    const offReference = ctx.on?.('credentials/reference-updated', changed => {
      if (String(changed) === provider.credentialRef) void provider.refreshCredential()
    })
    if (typeof offReference === 'function') disposers.push(offReference)
    // A profile can mount credentials after this plugin starts; re-probe when
    // the service appears so `available()` stops answering from `unknown`.
    const offService = ctx.on?.('internal/service', name => {
      if (String(name) === 'credentials') void provider.refreshCredential()
    })
    if (typeof offService === 'function') disposers.push(offService)
    return () => {
      for (const dispose of disposers) dispose()
    }
  }, 'web-search-tavily: credential warm-up')
}
