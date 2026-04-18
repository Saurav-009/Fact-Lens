/**
 * newsCache.ts — Smart Singleton News Cache Service
 *
 * Design goals:
 *  - ONE API call per 24 hours (hard TTL stored in localStorage)
 *  - Module-level isFetching flag — prevents re-entrant calls even in React StrictMode
 *  - Single in-flight Promise — concurrent callers get the same result
 *  - Manual refresh gated by 10-min cooldown
 *  - Full article set stored in localStorage
 *
 * localStorage keys:
 *  - FACTLENS_HEADLINES_DATA   : JSON array of NewsArticle[]
 *  - FACTLENS_HEADLINES_TS     : epoch ms of last successful fetch (number as string)
 *  - FACTLENS_LAST_REFRESH_TS  : epoch ms of last manual refresh attempt
 */

import type { NewsArticle } from './api'

// ─── Constants ────────────────────────────────────────────────────────────────
const LS_DATA_KEY       = 'FACTLENS_HEADLINES_DATA'
const LS_TS_KEY         = 'FACTLENS_HEADLINES_TS'
const LS_REFRESH_TS_KEY = 'FACTLENS_LAST_REFRESH_TS'

export const DAILY_TTL_MS    = 24 * 60 * 60 * 1000  // 24 hours
const MANUAL_COOLDOWN_MS     =  10 * 60 * 1000       // 10 minutes
const GNEWS_CATEGORIES       = ['general', 'nation', 'health', 'technology', 'science']
const GNEWS_MAX_PER_REQ      = 10

// ─── Module-level guards (survive across React re-renders / StrictMode) ───────
let _isFetching      = false                              // hard lock
let _inFlightPromise: Promise<NewsArticle[]> | null = null // shared promise

// ─── Key access ───────────────────────────────────────────────────────────────
// ALWAYS log — not just in DEV — so Netlify production logs are visible too

function getKey(): string {
  // Vite requires VITE_ prefix. Never use process.env here.
  const key = (import.meta.env.VITE_GNEWS_API_KEY ?? '') as string

  // Log on every call in production AND dev to diagnose Netlify env issues
  console.log(
    '[newsCache] VITE_GNEWS_API_KEY check →',
    key ? `present (${key.length} chars, starts: ${key.slice(0, 4)}***)` : 'MISSING or EMPTY'
  )

  return key
}

export function isGNewsKeyConfigured(): boolean {
  const key = getKey()
  // Key must exist, not be the placeholder, and be non-trivially short
  return typeof key === 'string' && key.length >= 4 && key !== 'YOUR_GNEWS_KEY_HERE'
}

// ─── localStorage helpers ─────────────────────────────────────────────────────

function readCache(): { articles: NewsArticle[]; ts: number } | null {
  try {
    const raw = localStorage.getItem(LS_DATA_KEY)
    const ts  = localStorage.getItem(LS_TS_KEY)
    if (!raw || !ts) return null
    const articles = JSON.parse(raw) as NewsArticle[]
    if (!Array.isArray(articles) || articles.length === 0) return null
    return { articles, ts: Number(ts) }   // stored as epoch ms number
  } catch {
    return null
  }
}

function writeCache(articles: NewsArticle[]): void {
  try {
    localStorage.setItem(LS_DATA_KEY, JSON.stringify(articles))
    localStorage.setItem(LS_TS_KEY, String(Date.now()))  // epoch ms — unambiguous
    console.info(`[newsCache] Wrote ${articles.length} articles to localStorage`)
  } catch (e) {
    console.warn('[newsCache] localStorage write failed (quota?):', e)
  }
}

export function isCacheFresh(): boolean {
  const cached = readCache()
  if (!cached) return false
  const age = Date.now() - cached.ts
  console.info(`[newsCache] Cache age: ${Math.round(age / 60000)}min (TTL 24h)`)
  return age < DAILY_TTL_MS
}

/** Seconds left before next manual refresh is allowed (0 = ready now) */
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
    return new Date(Number(ts)).toISOString()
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

// ─── GNews fetch ──────────────────────────────────────────────────────────────

interface GNewsRawArticle {
  title: string; description: string | null; url: string
  source: { name: string }; publishedAt: string; image?: string | null
}
interface GNewsResponse { articles?: GNewsRawArticle[]; errors?: string[] }

async function fetchOneCategory(category: string, key: string): Promise<NewsArticle[]> {
  const url = `https://gnews.io/api/v4/top-headlines?category=${category}&lang=en&country=in&max=${GNEWS_MAX_PER_REQ}&apikey=${key}`
  const ctrl = new AbortController()
  const tid  = setTimeout(() => ctrl.abort(), 12_000)  // 12s per category

  try {
    const res = await fetch(url, { signal: ctrl.signal })
    clearTimeout(tid)
    if (!res.ok) {
      console.warn(`[GNews] category=${category} → HTTP ${res.status}`)
      return []
    }
    const data = await res.json() as GNewsResponse
    const raw  = data.articles ?? []
    console.info(`[GNews] category=${category} → ${raw.length} articles`)
    return raw
      .filter(a => a.title && a.url && !a.title.includes('[Removed]'))
      .map(a => ({
        title:       a.title.trim(),
        description: a.description ?? null,
        url:         a.url,
        source:      { name: a.source?.name ?? 'GNews' },
        publishedAt: a.publishedAt,
        urlToImage:  a.image ?? null,
      }))
  } catch (e) {
    clearTimeout(tid)
    const err = e as Error
    if (err.name !== 'AbortError') {
      console.warn(`[GNews] category=${category} failed:`, err.message)
    }
    return []
  }
}

function dedupArticles(articles: NewsArticle[]): NewsArticle[] {
  const seenUrls   = new Set<string>()
  const seenTitles = new Set<string>()
  return articles.filter(a => {
    const uk = a.url.toLowerCase().split('?')[0]
    const tk = a.title.toLowerCase().trim().slice(0, 90)
    if (seenUrls.has(uk) || seenTitles.has(tk)) return false
    seenUrls.add(uk); seenTitles.add(tk)
    return true
  })
}

/**
 * Core fetch — calls GNews for all categories in parallel.
 * Protected by _isFetching flag so it is never re-entered.
 */
async function fetchFromGNews(): Promise<NewsArticle[]> {
  const key = getKey()
  if (!isGNewsKeyConfigured()) {
    console.warn('[newsCache] fetchFromGNews: key not configured, aborting')
    return []
  }

  try {
    const results = await Promise.allSettled(
      GNEWS_CATEGORIES.map(cat => fetchOneCategory(cat, key))
    )
    const all: NewsArticle[] = []
    for (const r of results) {
      if (r.status === 'fulfilled') all.push(...r.value)
    }
    const deduped = dedupArticles(all)
      .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    console.info(`[newsCache] Total after dedup: ${deduped.length} articles from ${GNEWS_CATEGORIES.length} categories`)
    return deduped
  } catch (e) {
    console.warn('[newsCache] fetchFromGNews unexpected error:', e)
    return []
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

export interface LoadResult {
  articles:  NewsArticle[]
  source:    'cache' | 'api' | 'empty'
  cacheAge?: number   // ms since last write
}

/**
 * MAIN ENTRY: load headlines (cache-first, then GNews).
 *
 * Safety rules:
 *   - Returns cache immediately if fresh (< 24h) — zero network calls
 *   - Module-level `_isFetching` flag prevents any re-entrant fetch
 *   - If called concurrently, second caller awaits the same promise
 */
export async function loadOrFetchHeadlines(): Promise<LoadResult> {
  // ── STEP 1: Return fresh cache (no network at all) ──────────────────────────
  if (isCacheFresh()) {
    const cached = readCache()!
    const age    = Date.now() - cached.ts
    return { articles: cached.articles, source: 'cache', cacheAge: age }
  }

  // ── STEP 2: If a fetch is already running, wait for it ──────────────────────
  if (_inFlightPromise) {
    console.info('[newsCache] Reusing in-flight fetch promise')
    const articles = await _inFlightPromise
    const cached   = readCache()
    return { articles, source: articles.length > 0 ? 'api' : 'empty', cacheAge: cached ? Date.now() - cached.ts : 0 }
  }

  // ── STEP 3: Hard lock prevents re-entry (StrictMode double-invoke) ──────────
  if (_isFetching) {
    console.info('[newsCache] Already fetching (isFetching lock), serving stale cache or empty')
    const stale = readCache()
    return stale
      ? { articles: stale.articles, source: 'cache', cacheAge: Date.now() - stale.ts }
      : { articles: [], source: 'empty' }
  }

  // ── STEP 4: Key not configured → stale or empty ─────────────────────────────
  if (!isGNewsKeyConfigured()) {
    const stale = readCache()
    if (stale) {
      console.warn('[newsCache] Key missing — serving stale cache')
      return { articles: stale.articles, source: 'cache', cacheAge: Date.now() - stale.ts }
    }
    return { articles: [], source: 'empty' }
  }

  // ── STEP 5: Run fresh fetch ──────────────────────────────────────────────────
  _isFetching      = true
  _inFlightPromise = fetchFromGNews()

  try {
    const articles = await _inFlightPromise
    if (articles.length > 0) {
      writeCache(articles)
      return { articles, source: 'api', cacheAge: 0 }
    }
    // GNews returned empty (API error, quota exceeded, etc.)
    const stale = readCache()
    if (stale) {
      console.warn('[newsCache] Fresh fetch returned 0 — serving stale cache')
      return { articles: stale.articles, source: 'cache', cacheAge: Date.now() - stale.ts }
    }
    return { articles: [], source: 'empty' }
  } finally {
    _isFetching      = false
    _inFlightPromise = null
  }
}

/**
 * Force a fresh fetch, respecting the 10-min cooldown.
 */
export async function forceRefresh(): Promise<{ ok: boolean; message: string; articles: NewsArticle[] }> {
  const cooldown = getCooldownRemaining()
  if (cooldown > 0) {
    const m = Math.floor(cooldown / 60), s = cooldown % 60
    return {
      ok:       false,
      message:  `Please wait ${m > 0 ? `${m}m ` : ''}${s}s before refreshing to avoid excessive API usage.`,
      articles: readCache()?.articles ?? [],
    }
  }
  if (!isGNewsKeyConfigured()) {
    return { ok: false, message: 'GNews API key not configured. Add VITE_GNEWS_API_KEY to .env and redeploy.', articles: [] }
  }

  setRefreshTimestamp()
  // Invalidate cache TTL so loadOrFetchHeadlines does a real fetch
  try { localStorage.removeItem(LS_TS_KEY) } catch { /* ignore */ }

  const result = await loadOrFetchHeadlines()
  return {
    ok:       result.source === 'api',
    message:  result.source === 'api'
      ? `✅ Updated! ${result.articles.length} fresh articles loaded.`
      : '⚠ API unavailable — showing cached data.',
    articles: result.articles,
  }
}
