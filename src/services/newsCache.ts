/**
 * newsCache.ts — Smart Singleton News Cache Service
 *
 * Design goals:
 *  - ONE API call per 24 hours (hard TTL stored in localStorage)
 *  - Single global fetch in-flight — duplicate requests reuse same Promise
 *  - Load More: pagination over cached article array (10 per page)
 *  - Manual refresh gated by 10-min cooldown
 *  - Full article set (up to 100) stored in localStorage for page re-uses
 *
 * Key exported functions:
 *  - loadOrFetchHeadlines()  — used by LiveRadar on mount
 *  - forceRefresh()          — "Update News" button (respects cooldown)
 *  - getCooldownRemaining()  — seconds left before next manual refresh allowed
 *  - isGNewsKeyConfigured()  — boolean for key diagnostics
 *
 * localStorage keys:
 *  - FACTLENS_HEADLINES_DATA   : JSON array of NewsArticle[]
 *  - FACTLENS_HEADLINES_TS     : ISO timestamp of last successful fetch
 *  - FACTLENS_LAST_REFRESH_TS  : ISO timestamp of last manual refresh attempt
 */

import type { NewsArticle } from './api'

// ─── Constants ────────────────────────────────────────────────────────────────
const LS_DATA_KEY       = 'FACTLENS_HEADLINES_DATA'
const LS_TS_KEY         = 'FACTLENS_HEADLINES_TS'
const LS_REFRESH_TS_KEY = 'FACTLENS_LAST_REFRESH_TS'

const DAILY_TTL_MS       = 24 * 60 * 60 * 1000   // 24 hours
const MANUAL_COOLDOWN_MS =  10 * 60 * 1000         // 10 minutes

// GNews free tier: max=10 per request.  Fetch 5 categories × 10 = 50 articles.
const GNEWS_CATEGORIES   = ['general', 'nation', 'health', 'technology', 'science']
const GNEWS_MAX_PER_REQ  = 10

// ─── Singleton in-flight guard ─────────────────────────────────────────────────
// Prevents duplicate concurrent fetch calls across component re-renders
let _inFlightPromise: Promise<NewsArticle[]> | null = null

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getKey(): string {
  const key = import.meta.env.VITE_GNEWS_API_KEY as string | undefined
  // Debug log to help diagnose Netlify env var issues
  if (import.meta.env.DEV) {
    console.log('[newsCache] VITE_GNEWS_API_KEY present:', !!key && key !== 'YOUR_GNEWS_KEY_HERE')
  }
  return key ?? ''
}

export function isGNewsKeyConfigured(): boolean {
  const key = getKey()
  return !!key && key !== 'YOUR_GNEWS_KEY_HERE' && key.length > 8
}

function readCache(): { articles: NewsArticle[]; ts: number } | null {
  try {
    const raw = localStorage.getItem(LS_DATA_KEY)
    const ts  = localStorage.getItem(LS_TS_KEY)
    if (!raw || !ts) return null
    const articles = JSON.parse(raw) as NewsArticle[]
    return { articles, ts: new Date(ts).getTime() }
  } catch {
    return null
  }
}

function writeCache(articles: NewsArticle[]): void {
  try {
    localStorage.setItem(LS_DATA_KEY, JSON.stringify(articles))
    localStorage.setItem(LS_TS_KEY, new Date().toISOString())
  } catch (e) {
    // Quota exceeded — silently continue (cache is optional)
    console.warn('[newsCache] localStorage write failed:', e)
  }
}

function isCacheFresh(): boolean {
  const cached = readCache()
  if (!cached || cached.articles.length === 0) return false
  return (Date.now() - cached.ts) < DAILY_TTL_MS
}

/** Returns seconds remaining on manual refresh cooldown (0 = ready) */
export function getCooldownRemaining(): number {
  try {
    const raw = localStorage.getItem(LS_REFRESH_TS_KEY)
    if (!raw) return 0
    const elapsed = Date.now() - new Date(raw).getTime()
    const remaining = MANUAL_COOLDOWN_MS - elapsed
    return remaining > 0 ? Math.ceil(remaining / 1000) : 0
  } catch {
    return 0
  }
}

function setRefreshTimestamp(): void {
  try {
    localStorage.setItem(LS_REFRESH_TS_KEY, new Date().toISOString())
  } catch { /* ignore */ }
}

// ─── Core fetch — hits GNews API ─────────────────────────────────────────────

interface GNewsRawArticle {
  title: string
  description: string | null
  url: string
  source: { name: string }
  publishedAt: string
  image?: string | null
}

interface GNewsResponse {
  articles?: GNewsRawArticle[]
  errors?: string[]
}

async function fetchOneCategory(
  category: string,
  key: string,
  signal: AbortSignal
): Promise<NewsArticle[]> {
  const url = `https://gnews.io/api/v4/top-headlines?category=${category}&lang=en&country=in&max=${GNEWS_MAX_PER_REQ}&apikey=${key}`
  const ctrl = new AbortController()
  const tid  = setTimeout(() => ctrl.abort(), 10_000)
  signal.addEventListener('abort', () => ctrl.abort(), { once: true })

  try {
    const res  = await fetch(url, { signal: ctrl.signal })
    clearTimeout(tid)
    if (!res.ok) {
      console.warn(`[GNews] category=${category} HTTP ${res.status}`)
      return []
    }
    const data = await res.json() as GNewsResponse
    return (data.articles ?? [])
      .filter(a => a.title && a.url)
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
    if ((e as Error).name !== 'AbortError') {
      console.warn(`[GNews] category=${category} failed:`, (e as Error).message)
    }
    return []
  }
}

function dedupByUrl(articles: NewsArticle[]): NewsArticle[] {
  const seenUrls   = new Set<string>()
  const seenTitles = new Set<string>()
  return articles.filter(a => {
    const urlKey   = a.url.toLowerCase().split('?')[0]
    const titleKey = a.title.toLowerCase().trim().slice(0, 80)
    if (seenUrls.has(urlKey) || seenTitles.has(titleKey)) return false
    seenUrls.add(urlKey)
    seenTitles.add(titleKey)
    return true
  })
}

/**
 * Fetch up to GNEWS_CATEGORIES.length × GNEWS_MAX_PER_REQ articles
 * across all categories in parallel.
 */
async function fetchFromGNews(): Promise<NewsArticle[]> {
  const key = getKey()
  if (!isGNewsKeyConfigured()) {
    console.warn('[newsCache] GNews API key not configured — skipping fetch')
    return []
  }

  const ctrl = new AbortController()
  const globalTimeout = setTimeout(() => ctrl.abort(), 20_000) // 20s global timeout

  try {
    const results = await Promise.allSettled(
      GNEWS_CATEGORIES.map(cat => fetchOneCategory(cat, key, ctrl.signal))
    )
    clearTimeout(globalTimeout)

    const all: NewsArticle[] = []
    for (const r of results) {
      if (r.status === 'fulfilled') all.push(...r.value)
    }

    const deduped = dedupByUrl(all)
      .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())

    console.info(`[newsCache] Fetched ${deduped.length} articles from GNews (${GNEWS_CATEGORIES.length} categories)`)
    return deduped
  } catch (e) {
    clearTimeout(globalTimeout)
    console.warn('[newsCache] GNews fetch failed:', e)
    return []
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Load headlines from cache if fresh (< 24h), otherwise fetch from GNews.
 * Concurrent calls share the same in-flight Promise — no duplicate requests.
 *
 * @returns { articles, source, cacheAge }
 */
export async function loadOrFetchHeadlines(): Promise<{
  articles:  NewsArticle[]
  source:    'cache' | 'api' | 'empty'
  cacheAge?: number   // ms since last fetch (useful for "Updated X ago" display)
}> {
  // ── 1. Return fresh cache immediately (no network call) ──────────────────────
  if (isCacheFresh()) {
    const cached = readCache()!
    const age    = Date.now() - cached.ts
    console.info(`[newsCache] Serving ${cached.articles.length} articles from cache (${Math.round(age / 3600000)}h old)`)
    return { articles: cached.articles, source: 'cache', cacheAge: age }
  }

  // ── 2. Reuse an already-running fetch (singleton guard) ──────────────────────
  if (_inFlightPromise) {
    const articles = await _inFlightPromise
    const cached   = readCache()
    return { articles, source: articles.length > 0 ? 'api' : 'empty', cacheAge: cached ? Date.now() - cached.ts : 0 }
  }

  // ── 3. GNews key not available → try stale cache then give up ────────────────
  if (!isGNewsKeyConfigured()) {
    const stale = readCache()
    if (stale && stale.articles.length > 0) {
      console.warn('[newsCache] GNews key missing — serving stale cache')
      return { articles: stale.articles, source: 'cache', cacheAge: Date.now() - stale.ts }
    }
    return { articles: [], source: 'empty' }
  }

  // ── 4. Fetch fresh data ───────────────────────────────────────────────────────
  _inFlightPromise = fetchFromGNews()

  try {
    const articles = await _inFlightPromise
    if (articles.length > 0) {
      writeCache(articles)
      return { articles, source: 'api', cacheAge: 0 }
    }
    // Fetch returned empty (API error) → serve stale cache if available
    const stale = readCache()
    if (stale && stale.articles.length > 0) {
      console.warn('[newsCache] Fresh fetch empty — serving stale cache')
      return { articles: stale.articles, source: 'cache', cacheAge: Date.now() - stale.ts }
    }
    return { articles: [], source: 'empty' }
  } finally {
    _inFlightPromise = null
  }
}

/**
 * Force a fresh fetch — respects the 10-minute cooldown.
 *
 * @returns { ok, message, articles }
 */
export async function forceRefresh(): Promise<{
  ok:       boolean
  message:  string
  articles: NewsArticle[]
}> {
  const cooldown = getCooldownRemaining()
  if (cooldown > 0) {
    const mins = Math.ceil(cooldown / 60)
    const secs = cooldown % 60
    const label = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
    return {
      ok:       false,
      message:  `Please wait ${label} before refreshing to avoid excessive API usage.`,
      articles: readCache()?.articles ?? [],
    }
  }

  if (!isGNewsKeyConfigured()) {
    return { ok: false, message: 'GNews API key not configured.', articles: [] }
  }

  setRefreshTimestamp()

  // Invalidate cache so next loadOrFetchHeadlines does a real fetch
  try { localStorage.removeItem(LS_TS_KEY) } catch { /* ignore */ }

  const { articles, source } = await loadOrFetchHeadlines()
  return {
    ok:       source === 'api',
    message:  source === 'api'
      ? `Updated! Loaded ${articles.length} fresh articles.`
      : 'API unavailable — showing cached data.',
    articles,
  }
}

/**
 * Returns the ISO timestamp (or null) of when headlines were last fetched.
 */
export function getLastFetchedAt(): string | null {
  try { return localStorage.getItem(LS_TS_KEY) } catch { return null }
}

/**
 * Clear all cached news data (useful for debugging).
 */
export function clearNewsCache(): void {
  try {
    localStorage.removeItem(LS_DATA_KEY)
    localStorage.removeItem(LS_TS_KEY)
    localStorage.removeItem(LS_REFRESH_TS_KEY)
    console.info('[newsCache] Cache cleared')
  } catch { /* ignore */ }
}
