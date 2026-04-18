/**
 * Netlify Function: /.netlify/functions/getNews
 *
 * TWO modes:
 *   1. GET /getNews              → headlines for Live Radar (broad India query, cached 24h server-side)
 *   2. GET /getNews?q=<claim>   → claim-specific search for verification (cached 5min per query)
 *
 * Sources (in priority order):
 *   1. GNews API  (process.env.GNEWS_API_KEY)
 *   2. NewsAPI    (process.env.NEWS_API_KEY) — only called as fallback when GNews returns < 3
 *
 * Both sources are ONLY called server-side — never from the browser.
 * This eliminates all CORS errors and 429 rate limits.
 *
 * Netlify Dashboard → Site Settings → Environment Variables:
 *   GNEWS_API_KEY = your gnews.io key
 *   NEWS_API_KEY  = your newsapi.org key (optional, for fallback)
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Content-Type':                 'application/json',
}

// ─── Server-side caches ───────────────────────────────────────────────────────
// Headlines cache: broad India news, 24h TTL
let headlineCache     = null
let headlineLastFetch = 0
let headlineIsFetching = false
const HEADLINE_TTL_MS = 24 * 60 * 60 * 1000   // 24 hours

// Query cache: claim-specific searches, 5min TTL (keyed by query string)
const queryCache     = new Map()   // query → { articles, ts }
const QUERY_TTL_MS   = 5 * 60 * 1000   // 5 minutes

// ─── Debug log helper ─────────────────────────────────────────────────────────
function log(...args) { console.log('[getNews]', ...args) }

// ─── GNews fetch ──────────────────────────────────────────────────────────────

async function fetchGNews(query, maxArticles = 10) {
  const GNEWS_KEY = process.env.GNEWS_API_KEY
  if (!GNEWS_KEY) {
    log('GNEWS_API_KEY not set')
    return []
  }

  const q   = encodeURIComponent(query)
  const url = `https://gnews.io/api/v4/search?q=${q}&lang=en&country=in&max=${maxArticles}&sortby=publishedAt&apikey=${GNEWS_KEY}`

  log(`GNews fetch: q="${query}", max=${maxArticles}`)
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) {
      log(`GNews HTTP ${res.status}`)
      return []
    }
    const data = await res.json()
    const raw  = Array.isArray(data.articles) ? data.articles : []
    log(`GNews returned ${raw.length} articles`)
    return raw
      .filter(a => a.title && a.url && a.title !== '[Removed]')
      .map(a => ({
        title:       (a.title || '').trim().slice(0, 300),
        description: a.description ? String(a.description).slice(0, 400) : null,
        url:         a.url,
        urlToImage:  a.image || null,
        publishedAt: a.publishedAt || new Date().toISOString(),
        source:      { name: (a.source && a.source.name) ? a.source.name : 'GNews' },
      }))
  } catch (e) {
    log('GNews fetch error:', e.message)
    return []
  }
}

// ─── NewsAPI fetch (fallback only, server-side) ────────────────────────────────

async function fetchNewsAPI(query, maxArticles = 10) {
  const NEWS_KEY = process.env.NEWS_API_KEY
  if (!NEWS_KEY) {
    log('NEWS_API_KEY not set — skipping NewsAPI fallback')
    return []
  }

  const q    = encodeURIComponent(query)
  const from = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10)
  const url  = `https://newsapi.org/v2/everything?q=${q}&from=${from}&sortBy=publishedAt&pageSize=${maxArticles}&language=en&apiKey=${NEWS_KEY}`

  log(`NewsAPI fallback fetch: q="${query}"`)
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) {
      log(`NewsAPI HTTP ${res.status}`)
      return []
    }
    const data = await res.json()
    const raw  = Array.isArray(data.articles) ? data.articles : []
    log(`NewsAPI returned ${raw.length} articles`)
    return raw
      .filter(a => a.title && a.title !== '[Removed]' && a.url)
      .map(a => ({
        title:       (a.title || '').slice(0, 300),
        description: a.description ? String(a.description).slice(0, 400) : null,
        url:         a.url,
        urlToImage:  a.urlToImage || null,
        publishedAt: a.publishedAt || new Date().toISOString(),
        source:      { name: (a.source && a.source.name) ? a.source.name : 'NewsAPI' },
      }))
  } catch (e) {
    log('NewsAPI fetch error:', e.message)
    return []
  }
}

// ─── Dedup by title + url ─────────────────────────────────────────────────────

function dedup(articles) {
  const seenTitles = new Set()
  const seenUrls   = new Set()
  return articles.filter(a => {
    const tk = a.title.toLowerCase().trim().slice(0, 90)
    const uk = a.url.toLowerCase().split('?')[0]
    if (seenTitles.has(tk) || seenUrls.has(uk)) return false
    seenTitles.add(tk); seenUrls.add(uk)
    return true
  })
}

function sortByDate(articles) {
  return articles.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
}

// ─── Merge GNews + NewsAPI with fallback logic ─────────────────────────────────

async function fetchMerged(query, maxArticles = 20) {
  log(`fetchMerged: query="${query}", max=${maxArticles}`)

  // Primary: GNews
  const gnewsArticles = await fetchGNews(query, maxArticles)
  log(`GNEWS: ${gnewsArticles.length} articles`)

  // Fallback: NewsAPI if GNews returned < 3
  let newsApiArticles = []
  if (gnewsArticles.length < 3) {
    log('GNews < 3 → trying NewsAPI fallback')
    newsApiArticles = await fetchNewsAPI(query, maxArticles)
    log(`NEWSAPI: ${newsApiArticles.length} articles`)
  }

  const merged = dedup(sortByDate([...gnewsArticles, ...newsApiArticles]))
  log(`TOTAL ARTICLES after merge+dedup: ${merged.length}`)

  return merged.slice(0, maxArticles)
}

// ─── Handler ──────────────────────────────────────────────────────────────────

exports.handler = async (event) => {
  // CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' }
  }

  const query = (event.queryStringParameters && event.queryStringParameters.q)
    ? event.queryStringParameters.q.trim().slice(0, 200)
    : ''

  const now = Date.now()

  // ── MODE 1: Claim-specific search (q= provided) ───────────────────────────
  if (query) {
    const cacheKey = query.toLowerCase().slice(0, 100)
    const cached   = queryCache.get(cacheKey)

    if (cached && (now - cached.ts) < QUERY_TTL_MS) {
      log(`Query cache hit: "${cacheKey}" (${Math.round((now - cached.ts) / 1000)}s old)`)
      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({ articles: cached.articles, cached: true }),
      }
    }

    try {
      const articles = await fetchMerged(query, 10)
      queryCache.set(cacheKey, { articles, ts: now })
      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({ articles, cached: false }),
      }
    } catch (e) {
      log('Search error:', e.message)
      const stale = queryCache.get(query.toLowerCase())
      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({ articles: stale ? stale.articles : [], error: e.message }),
      }
    }
  }

  // ── MODE 2: Headlines (no q= — for Live Radar) ────────────────────────────
  if (headlineCache && (now - headlineLastFetch) < HEADLINE_TTL_MS) {
    log(`Headline cache hit (${Math.round((now - headlineLastFetch) / 3_600_000)}h old, ${headlineCache.articles.length} articles)`)
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify(headlineCache),
    }
  }

  if (headlineIsFetching) {
    log('Headline fetch already in progress — returning existing cache or empty')
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify(headlineCache || { articles: [] }),
    }
  }

  if (!process.env.GNEWS_API_KEY) {
    log('ERROR: GNEWS_API_KEY not set in Netlify env vars')
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({
        articles: [],
        error: 'GNEWS_API_KEY not configured. Add it in Netlify → Site Settings → Env Vars.',
      }),
    }
  }

  headlineIsFetching = true
  const HEADLINE_QUERY = 'india OR politics OR economy OR health OR technology OR breaking'

  try {
    const articles = await fetchMerged(HEADLINE_QUERY, 20)
    headlineCache     = { articles }
    headlineLastFetch = now
    log(`Headlines stored: ${articles.length} articles`)

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify(headlineCache),
    }
  } catch (e) {
    log('Headlines fetch error:', e.message)
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ articles: [], error: 'Fetch failed: ' + e.message }),
    }
  } finally {
    headlineIsFetching = false
  }
}
