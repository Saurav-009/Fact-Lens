/**
 * Netlify Function: /.netlify/functions/getNews
 *
 * Calls GNews API server-side so the frontend never touches gnews.io directly.
 * This eliminates:
 *   - CORS errors (gnews.io blocks browser Origin headers)
 *   - 429 rate limit spam (only 1 function instance runs the real call)
 *
 * Server-side cache: holds articles for 24 hours across warm Lambda invocations.
 * Note: Lambda containers are recycled by AWS after inactivity, so the cache
 * is best-effort. The frontend also caches in localStorage for 24h as a second
 * layer — so a cold Lambda just fetches once and warms up again.
 *
 * Environment variable (Netlify Dashboard → Site Settings → Env Vars):
 *   GNEWS_API_KEY = <your gnews.io key>   ← NO VITE_ prefix, server-only
 *
 * Frontend usage:
 *   const res  = await fetch('/.netlify/functions/getNews')
 *   const data = await res.json()   // { articles: [...] }
 */

// Server-side cache (lives for the duration of the Lambda container lifetime)
let cache     = null   // { articles: [...] }
let lastFetch = 0      // epoch ms of last successful fetch
let isFetching = false // re-entrant guard

// GNews search query — broad India news across topics
const QUERY = 'india OR politics OR economy OR health OR technology OR breaking'
const MAX_ARTICLES = 20

const CORS_HEADERS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Content-Type':                 'application/json',
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000  // 24 hours

exports.handler = async (event) => {
  // ── Handle CORS preflight ─────────────────────────────────────────────────
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' }
  }

  const API_KEY = process.env.GNEWS_API_KEY   // ← process.env ONLY, never VITE_

  if (!API_KEY) {
    console.error('[getNews] GNEWS_API_KEY not set in Netlify environment variables')
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({
        articles: [],
        error: 'GNEWS_API_KEY not configured on server. Add it in Netlify → Site Settings → Env Vars.',
      }),
    }
  }

  const now = Date.now()

  // ── Return server-side cache if still fresh ────────────────────────────────
  if (cache && (now - lastFetch) < CACHE_TTL_MS) {
    console.log(`[getNews] Returning server cache (${cache.articles.length} articles, ${Math.round((now - lastFetch) / 60000)}min old)`)
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify(cache),
    }
  }

  // ── Re-entrant guard (concurrent Lambda invocations) ──────────────────────
  if (isFetching) {
    console.log('[getNews] Already fetching, returning empty (client will retry from localStorage)')
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify(cache || { articles: [] }),
    }
  }

  isFetching = true
  console.log('[getNews] Cache stale/empty — fetching from GNews API')

  try {
    const url = `https://gnews.io/api/v4/search?q=${encodeURIComponent(QUERY)}&lang=en&country=in&max=${MAX_ARTICLES}&sortby=publishedAt&apikey=${API_KEY}`

    const res = await fetch(url, {
      headers: { 'Accept': 'application/json' },
      // Node 18 (Netlify default) has built-in fetch
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      console.error(`[getNews] GNews returned HTTP ${res.status}:`, errText.slice(0, 200))
      // Return stale cache if available, otherwise empty
      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify(cache || { articles: [], error: `GNews HTTP ${res.status}` }),
      }
    }

    const data = await res.json()
    const raw  = Array.isArray(data.articles) ? data.articles : []

    console.log(`[getNews] GNews returned ${raw.length} raw articles`)

    // Normalize to a consistent shape consumed by the frontend
    const normalized = raw
      .filter(a => a.title && a.url && a.title !== '[Removed]')
      .map(a => ({
        title:       (a.title  || '').trim().slice(0, 300),
        description: a.description ? String(a.description).slice(0, 400) : null,
        url:         a.url,
        urlToImage:  a.image || null,
        publishedAt: a.publishedAt || new Date().toISOString(),
        source:      { name: (a.source && a.source.name) ? a.source.name : 'GNews' },
      }))

    // Deduplicate by title
    const unique = Array.from(
      new Map(normalized.map(a => [a.title.toLowerCase().trim(), a])).values()
    )

    console.log(`[getNews] Stored ${unique.length} deduplicated articles in server cache`)

    cache     = { articles: unique }
    lastFetch = now

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify(cache),
    }

  } catch (err) {
    console.error('[getNews] Unexpected error:', err.message)
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify(cache || { articles: [], error: 'Fetch failed: ' + err.message }),
    }
  } finally {
    isFetching = false
  }
}
