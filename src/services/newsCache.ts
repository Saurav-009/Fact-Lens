/**
 * newsCache.ts — Frontend News Cache (localStorage + Netlify Function)
 *
 * Architecture:
 *   Frontend  →  /.netlify/functions/getNews  →  GNews API
 *
 * The frontend NEVER calls gnews.io directly.
 * All GNews calls go through the Netlify function (server-side, no CORS, no 429).
 *
 * Two-layer caching:
 *   1. Server cache   — inside the Netlify Lambda (24h, across invocations)
 *   2. Client cache   — localStorage (24h, survives page reloads)
 *
 * This means real GNews calls happen at most ONCE per 24 hours per Netlify container.
 *
 * API:
 *   loadOrFetchHeadlines()    — main entry, cache-first
 *   forceRefresh()            — "Update News" button with 2-min cooldown
 *   getCooldownRemaining()    — seconds left on cooldown
 *   getLastFetchedAt()        — ISO string of last fetch time
 *   isNewsAvailable()         — true if function endpoint is reachable
 *   DAILY_TTL_MS              — exported constant (24 * 3600 * 1000)
 */

import type { NewsArticle } from './api'

// ─── Constants ────────────────────────────────────────────────────────────────
export const DAILY_TTL_MS    = 24 * 60 * 60 * 1000  // 24 hours
const MANUAL_COOLDOWN_MS     = 2 * 60 * 1000        // 2 minutes

// The ONE and ONLY endpoint — never call gnews.io from the browser
const GETNEWS_ENDPOINT = '/.netlify/functions/getNews'

// localStorage keys
const LS_DATA_KEY       = 'FACTLENS_HEADLINES_DATA'
const LS_TS_KEY         = 'FACTLENS_HEADLINES_TS'
const LS_REFRESH_TS_KEY = 'FACTLENS_LAST_REFRESH_TS'

// ─── Module-level guards (survive React StrictMode double-invoke) ─────────────
let _isFetching       = false
let _inFlightPromise: Promise<NewsArticle[]> | null = null

/** Reset fetch guards — MUST be called before a forced refresh so the in-flight
 *  lock doesn't block the new request. */
export function resetFetchLocks(): void {
  _isFetching      = false
  _inFlightPromise = null
  console.info('[newsCache] Fetch locks reset — fresh fetch allowed')
}

// ─── News-index for local pagination (Update News button) ────────────────────
// Stores the current page position so repeated button presses show new articles.
let _newsIndex = 0
let _totalStored = 0
export const NEWS_PAGE_SIZE = 10

/** Returns the next page of articles from cache, cycling through all stored articles */
export function getNextBatch(allArticles: import('./api').NewsArticle[]): {
  batch: import('./api').NewsArticle[]
  index: number
  total: number
  wrapped: boolean
} {
  _totalStored = allArticles.length
  const batch   = allArticles.slice(_newsIndex, _newsIndex + NEWS_PAGE_SIZE)
  const wrapped = batch.length === 0  // reached end
  if (wrapped || _newsIndex + NEWS_PAGE_SIZE >= _totalStored) {
    _newsIndex = 0  // reset to top
  } else {
    _newsIndex += NEWS_PAGE_SIZE
  }
  return { batch: wrapped ? allArticles.slice(0, NEWS_PAGE_SIZE) : batch, index: _newsIndex, total: _totalStored, wrapped }
}

/** Reset the news index (call after a fresh fetch) */
export function resetNewsIndex(): void {
  _newsIndex = 0
}

// ─── Data quality helpers ─────────────────────────────────────────────────────

/** Remove articles with duplicate titles (keeps first occurrence) */
function deduplicateArticles(articles: import('./api').NewsArticle[]): import('./api').NewsArticle[] {
  const seen = new Set<string>()
  return articles.filter(a => {
    const key = a.title.slice(0, 80).toLowerCase().replace(/\s+/g, ' ').trim()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Filter to articles published within last 30 days, sorted newest first */
function filterRecentArticles(articles: import('./api').NewsArticle[]): import('./api').NewsArticle[] {
  const now      = Date.now()
  const MS_30D   = 30 * 24 * 60 * 60 * 1000
  const filtered = articles.filter(a => {
    try { return now - new Date(a.publishedAt).getTime() <= MS_30D } catch { return true }
  })
  filtered.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
  return filtered.length > 0 ? filtered : articles  // fallback to all if none pass
}

// ─── Response shape from the Netlify function ─────────────────────────────────
interface GetNewsResponse {
  articles: NewsArticle[]
  error?:   string
}

// ─── localStorage helpers ─────────────────────────────────────────────────────

function readCache(): { articles: NewsArticle[]; ts: number } | null {
  try {
    const raw = localStorage.getItem(LS_DATA_KEY)
    const ts  = localStorage.getItem(LS_TS_KEY)
    if (!raw || !ts) return null
    const articles = JSON.parse(raw) as NewsArticle[]
    if (!Array.isArray(articles) || articles.length === 0) return null
    const tsNum = Number(ts)
    if (!isFinite(tsNum) || tsNum <= 0) return null
    return { articles, ts: tsNum }
  } catch {
    return null
  }
}

function writeCache(articles: NewsArticle[]): void {
  try {
    // Deduplicate + filter to last 30 days before saving
    const clean = filterRecentArticles(deduplicateArticles(articles))
    localStorage.setItem(LS_DATA_KEY, JSON.stringify(clean))
    localStorage.setItem(LS_TS_KEY, String(Date.now()))
    resetNewsIndex()  // reset pagination after fresh data
    console.info(`[newsCache] Saved ${clean.length} articles (${articles.length} raw → ${clean.length} clean)`)
  } catch (e) {
    console.warn('[newsCache] localStorage write failed (quota?):', e)
  }
}

export function isCacheFresh(): boolean {
  const cached = readCache()
  if (!cached) return false
  const age = Date.now() - cached.ts
  console.info(`[newsCache] Cache age: ${Math.round(age / 60000)}min (TTL 24h, fresh: ${age < DAILY_TTL_MS})`)
  return age < DAILY_TTL_MS
}

export function getCooldownRemaining(): number {
  try {
    const raw = localStorage.getItem(LS_REFRESH_TS_KEY)
    if (!raw) return 0
    const elapsed   = Date.now() - Number(raw)
    const remaining = MANUAL_COOLDOWN_MS - elapsed
    return remaining > 0 ? Math.ceil(remaining / 1000) : 0
  } catch {
    return 0
  }
}

function setRefreshTimestamp(): void {
  try { localStorage.setItem(LS_REFRESH_TS_KEY, String(Date.now())) } catch { /* ignore */ }
}

export function getLastFetchedAt(): string | null {
  try {
    const ts = localStorage.getItem(LS_TS_KEY)
    if (!ts) return null
    const num = Number(ts)
    return isFinite(num) && num > 0 ? new Date(num).toISOString() : null
  } catch { return null }
}

export function clearNewsCache(): void {
  try {
    localStorage.removeItem(LS_DATA_KEY)
    localStorage.removeItem(LS_TS_KEY)
    localStorage.removeItem(LS_REFRESH_TS_KEY)
    console.info('[newsCache] Cache cleared')
  } catch { /* ignore */ }
}

// ─── Diagnostic: not about VITE_ keys — just whether endpoint returns data ────
export function isGNewsKeyConfigured(): boolean {
  // With the new architecture the key lives on the server.
  // We always attempt the call; the function itself tells us if the key is missing.
  // This returns true so the UI doesn't show a false "key not configured" warning.
  return true
}

// ─── Core: call the Netlify function ─────────────────────────────────────────

async function fetchFromFunction(): Promise<NewsArticle[]> {
  console.info('[newsCache] Calling /.netlify/functions/getNews …')

  const ctrl = new AbortController()
  const tid  = setTimeout(() => ctrl.abort(), 15_000)  // 15s timeout

  try {
    const res = await fetch(GETNEWS_ENDPOINT, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      signal: ctrl.signal,
    })
    clearTimeout(tid)

    if (!res.ok) {
      console.warn(`[newsCache] Function returned HTTP ${res.status}`)
      return []
    }

    const data = await res.json() as GetNewsResponse

    if (data.error) {
      console.warn('[newsCache] Function reported error:', data.error)
      // Still try to use articles if any are present
    }

    const articles = Array.isArray(data.articles) ? data.articles : []
    console.info(`[newsCache] Received ${articles.length} articles from Netlify function`)
    return articles

  } catch (e) {
    clearTimeout(tid)
    const err = e as Error
    if (err.name === 'AbortError') {
      console.warn('[newsCache] Function request timed out (15s)')
    } else {
      console.warn('[newsCache] Function fetch failed:', err.message)
    }
    return []
  }
}


// ─── Public API ───────────────────────────────────────────────────────────────

export interface LoadResult {
  articles:  NewsArticle[]
  source:    'cache' | 'api' | 'empty'
  cacheAge?: number   // ms since last fetch
}

/**
 * MAIN ENTRY POINT
 *
 * Call this from LiveRadar's useEffect([]).
 * Returns cached data immediately if < 24h old (zero network).
 * Otherwise calls /.netlify/functions/getNews once, saves to localStorage.
 *
 * Protected by three layers:
 *   1. isCacheFresh()     — don't fetch if cache is < 24h
 *   2. _inFlightPromise   — concurrent callers share the same fetch
 *   3. _isFetching        — hard lock, blocks StrictMode double-invoke
 */
export async function loadOrFetchHeadlines(): Promise<LoadResult> {
  // ── Layer 1: Fresh localStorage cache — no network call ────────────────────
  if (isCacheFresh()) {
    const cached = readCache()!
    const age    = Date.now() - cached.ts
    return { articles: cached.articles, source: 'cache', cacheAge: age }
  }

  // ── Layer 2: Reuse an in-flight fetch ───────────────────────────────────────
  if (_inFlightPromise) {
    console.info('[newsCache] Reusing in-flight request')
    const articles = await _inFlightPromise
    const cached   = readCache()
    return {
      articles,
      source:   articles.length > 0 ? 'api' : 'empty',
      cacheAge: cached ? Date.now() - cached.ts : 0,
    }
  }

  // ── Layer 3: Hard lock (StrictMode double-invoke guard) ─────────────────────
  if (_isFetching) {
    console.info('[newsCache] isFetching=true, serving stale or empty')
    const stale = readCache()
    return stale
      ? { articles: stale.articles, source: 'cache', cacheAge: Date.now() - stale.ts }
      : { articles: [], source: 'empty' }
  }

  // ── Fetch from Netlify function ─────────────────────────────────────────────
  _isFetching      = true
  _inFlightPromise = fetchFromFunction()

  try {
    const articles = await _inFlightPromise

    if (articles.length > 0) {
      writeCache(articles)
      return { articles, source: 'api', cacheAge: 0 }
    }

    // Function returned empty — serve stale cache if available
    const stale = readCache()
    if (stale && stale.articles.length > 0) {
      console.warn('[newsCache] Function returned 0 articles — serving stale cache')
      return { articles: stale.articles, source: 'cache', cacheAge: Date.now() - stale.ts }
    }

    return { articles: [], source: 'empty' }

  } finally {
    _isFetching      = false
    _inFlightPromise = null
  }
}

/**
 * Force refresh — respects 2-minute cooldown.
 * Used by the "Update News" button in LiveRadar.
 *
 * IMPORTANT: Resets module-level fetch locks first so the network call
 * is NEVER blocked by a previous isFetching guard.
 */
export async function forceRefresh(): Promise<{
  ok:       boolean
  message:  string
  articles: NewsArticle[]
}> {
  const cooldown = getCooldownRemaining()
  if (cooldown > 0) {
    const m = Math.floor(cooldown / 60)
    const s = cooldown % 60
    console.info(`[newsCache] forceRefresh blocked — cooldown ${m}m ${s}s remaining`)
    return {
      ok:       false,
      message:  `Please wait ${m > 0 ? `${m}m ` : ''}${s}s before refreshing.`,
      articles: readCache()?.articles ?? [],
    }
  }

  setRefreshTimestamp()

  // 🔑 KEY FIX: Reset module-level fetch locks so loadOrFetchHeadlines
  // doesn't get blocked by a stale _isFetching = true from a previous call
  resetFetchLocks()

  // Bust the client-side timestamp so isCacheFresh() returns false
  try { localStorage.removeItem(LS_TS_KEY) } catch { /* ignore */ }

  console.info('[newsCache] forceRefresh — fetching NEW data from API…')
  console.info('[newsCache] Device:', navigator.userAgent.slice(0, 80))

  const result = await loadOrFetchHeadlines()

  console.info(`[newsCache] forceRefresh result — source=${result.source}, articles=${result.articles.length}`)

  return {
    ok:       result.source === 'api',
    message:  result.source === 'api'
      ? `✅ Updated! ${result.articles.length} fresh articles loaded.`
      : '⚠ Could not reach news server — showing cached data.',
    articles: result.articles,
  }
}
