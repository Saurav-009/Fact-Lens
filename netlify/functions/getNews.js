/**
 * Netlify Function: /.netlify/functions/getNews
 *
 * TWO modes:
 *   1. GET /getNews              → headlines for Live Radar (broad India query, cached 24h)
 *   2. GET /getNews?q=<claim>   → claim-specific verification (cascading time ranges)
 *
 * Verification mode (q= present) — CASCADING TIME RANGES:
 *   1. Last 24h  → if ≥ 5 articles STOP
 *   2. Last 7d   → if ≥ 5 articles STOP
 *   3. Last 30d  → if ≥ 5 articles STOP
 *   4. Last 6m   → use whatever we have
 *
 * Sources per range (priority order):
 *   1. GNews API  (GNEWS_API_KEY)  — primary
 *   2. NewsAPI    (NEWS_API_KEY)   — fallback only if GNews < 3
 *
 * Server-side only — NEVER called from the browser.
 *
 * Netlify Env Vars required:
 *   GNEWS_API_KEY = your gnews.io key
 *   NEWS_API_KEY  = your newsapi.org key (optional but recommended)
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Content-Type':                 'application/json',
}

// ─── Server-side caches ───────────────────────────────────────────────────────
let headlineCache      = null
let headlineLastFetch  = 0
let headlineIsFetching = false
const HEADLINE_TTL_MS  = 24 * 60 * 60 * 1000   // 24h

const queryCache   = new Map()                   // query → { articles, ts, timeRangeUsed }
const QUERY_TTL_MS = 5 * 60 * 1000             // 5 min

// ─── Time ranges for cascading verification fetch ─────────────────────────────
const MS = { h: 3_600_000, d: 86_400_000 }
const TIME_RANGES = [
  { label: '24h', ms: 1  * MS.d },
  { label: '7d',  ms: 7  * MS.d },
  { label: '30d', ms: 30 * MS.d },
  { label: '6m',  ms: 180 * MS.d },
]

const STOP_THRESHOLD = 5   // stop expanding time if we already have ≥ this many articles
const STRICT_MAX_AGE_DAYS = 30  // only accept articles ≤ 30 days unless no data found

function log(...args) { console.log('[getNews]', ...args) }

// ─── ISO helpers ──────────────────────────────────────────────────────────────
function toISO(epochMs) { return new Date(epochMs).toISOString() }
function toDateStr(epochMs) { return new Date(epochMs).toISOString().slice(0, 10) }

// ─── normalise article from GNews ─────────────────────────────────────────────
function normaliseGNews(a, bucket) {
  return {
    title:       (a.title || '').trim().slice(0, 300),
    description: a.description ? String(a.description).slice(0, 400) : null,
    url:         a.url,
    urlToImage:  a.image || null,
    publishedAt: a.publishedAt || new Date().toISOString(),
    source:      { name: (a.source && a.source.name) ? a.source.name : 'GNews' },
    _bucket:     bucket,
  }
}

// ─── normalise article from NewsAPI ───────────────────────────────────────────
function normaliseNewsAPI(a, bucket) {
  return {
    title:       (a.title || '').slice(0, 300),
    description: a.description ? String(a.description).slice(0, 400) : null,
    url:         a.url,
    urlToImage:  a.urlToImage || null,
    publishedAt: a.publishedAt || new Date().toISOString(),
    source:      { name: (a.source && a.source.name) ? a.source.name : 'NewsAPI' },
    _bucket:     bucket,
  }
}

// ─── dedup + sort ─────────────────────────────────────────────────────────────
function dedup(articles) {
  const seenT = new Set(), seenU = new Set()
  return articles.filter(a => {
    const tk = (a.title || '').toLowerCase().trim().slice(0, 90)
    const uk = (a.url || '').toLowerCase().split('?')[0]
    if (!tk || !uk) return false
    if (seenT.has(tk) || seenU.has(uk)) return false
    seenT.add(tk); seenU.add(uk)
    return true
  })
}

function sortByDate(articles) {
  return articles.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
}

// ─── GNews for a specific time range ─────────────────────────────────────────

async function gnewsForRange(query, fromEpochMs, maxArticles) {
  const GNEWS_KEY = process.env.GNEWS_API_KEY
  if (!GNEWS_KEY) return []

  const from = toISO(fromEpochMs)
  const q    = encodeURIComponent(query)
  const url  = `https://gnews.io/api/v4/search?q=${q}&lang=en&country=in&max=${maxArticles}&from=${from}&sortby=publishedAt&apikey=${GNEWS_KEY}`

  try {
    const res  = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) { log(`GNews HTTP ${res.status}`); return [] }
    const data = await res.json()
    return Array.isArray(data.articles) ? data.articles.filter(a => a.title && a.url) : []
  } catch (e) {
    log('GNews error:', e.message)
    return []
  }
}

// ─── NewsAPI for a specific time range (fallback, backend only) ───────────────

async function newsApiForRange(query, fromEpochMs, maxArticles) {
  const NEWS_KEY = process.env.NEWS_API_KEY
  if (!NEWS_KEY) return []

  const from = toDateStr(fromEpochMs)
  const q    = encodeURIComponent(query)
  const url  = `https://newsapi.org/v2/everything?q=${q}&from=${from}&sortBy=publishedAt&pageSize=${maxArticles}&language=en&apiKey=${NEWS_KEY}`

  try {
    const res  = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) { log(`NewsAPI HTTP ${res.status}`); return [] }
    const data = await res.json()
    return Array.isArray(data.articles)
      ? data.articles.filter(a => a.title && a.title !== '[Removed]' && a.url)
      : []
  } catch (e) {
    log('NewsAPI error:', e.message)
    return []
  }
}

// ─── CASCADING SEARCH — core of the verification fetch ────────────────────────

async function cascadingSearch(query, maxPerRange = 10, maxTotal = 20) {
  const now = Date.now()
  let accumulatedArticles = []
  let timeRangeUsed       = '6m'   // fallback: widest range
  const rangeCounts       = {}

  log(`Cascading search: "${query.slice(0, 60)}"`)

  for (const range of TIME_RANGES) {
    const fromEpochMs  = now - range.ms
    const rangeLabel   = range.label

    log(`  Trying range ${rangeLabel} (from ${toDateStr(fromEpochMs)})`)

    // Primary: GNews
    const gnewsRaw = await gnewsForRange(query, fromEpochMs, maxPerRange)
    log(`  GNEWS ${rangeLabel}: ${gnewsRaw.length} articles`)

    const gnewsArticles = gnewsRaw.map(a => normaliseGNews(a, rangeLabel))

    // Fallback to NewsAPI only if GNews gave < 3
    let newsApiArticles = []
    if (gnewsRaw.length < 3) {
      log(`  GNews < 3 → NewsAPI fallback for ${rangeLabel}`)
      const newsApiRaw = await newsApiForRange(query, fromEpochMs, maxPerRange)
      log(`  NEWSAPI ${rangeLabel}: ${newsApiRaw.length} articles`)
      newsApiArticles = newsApiRaw.map(a => normaliseNewsAPI(a, rangeLabel))
    }

    // Merge this range into accumulator (avoid re-adding already-accumulated titles)
    const rangeMerged = dedup(sortByDate([...gnewsArticles, ...newsApiArticles]))

    // Only add genuinely new articles (dedup across ranges)
    const existingUrls = new Set(accumulatedArticles.map(a => a.url.toLowerCase().split('?')[0]))
    const newArticles  = rangeMerged.filter(a => !existingUrls.has(a.url.toLowerCase().split('?')[0]))

    accumulatedArticles = [...accumulatedArticles, ...newArticles]
    rangeCounts[rangeLabel] = newArticles.length

    log(`  Range ${rangeLabel}: +${newArticles.length} new articles, total: ${accumulatedArticles.length}`)

    // Determine which ranges have contributed articles for the label
    const activeBuckets = Object.entries(rangeCounts)
      .filter(([, count]) => count > 0)
      .map(([label]) => label)
    timeRangeUsed = activeBuckets.join(' + ') || rangeLabel

    // STOP if we have enough recent coverage
    if (accumulatedArticles.length >= STOP_THRESHOLD) {
      log(`  ✅ Hit threshold (${STOP_THRESHOLD}) at ${rangeLabel} — stopping cascade`)
      break
    }
  }

  // ── STRICT TIME FILTER: only keep articles ≤ 30 days old ───────────────────
  // Fall back to 6m range articles only if no articles pass the 30-day filter
  const cutoffMs = now - STRICT_MAX_AGE_DAYS * 24 * 60 * 60 * 1000
  const strictFiltered = accumulatedArticles.filter(a => new Date(a.publishedAt).getTime() >= cutoffMs)
  log(`  STRICT FILTER (≤${STRICT_MAX_AGE_DAYS}d): ${accumulatedArticles.length} → ${strictFiltered.length} articles`)

  const articlesToUse = strictFiltered.length > 0 ? strictFiltered : accumulatedArticles
  if (strictFiltered.length === 0 && accumulatedArticles.length > 0) {
    log(`  ⚠ No articles within ${STRICT_MAX_AGE_DAYS} days — using 6m fallback (${accumulatedArticles.length} articles)`)
  }

  const finalArticles = dedup(sortByDate(articlesToUse)).slice(0, maxTotal)

  // Compute fresh article count (≤7 days) for the decision engine
  const freshCutoffMs = now - 7 * 24 * 60 * 60 * 1000
  const freshCount = finalArticles.filter(a => new Date(a.publishedAt).getTime() >= freshCutoffMs).length

  log(`TIME RANGE USED: ${timeRangeUsed}`)
  log(`ARTICLES FOUND: ${finalArticles.length} (fresh ≤7d: ${freshCount})`)

  return { articles: finalArticles, timeRangeUsed, freshCount }
}

// ─── Broad headline fetch for Live Radar (5 parallel GNews queries, max 50) ───

const HEADLINE_QUERIES = [
  'india politics OR government OR parliament',
  'india economy OR market OR business OR RBI',
  'india technology OR AI OR science OR ISRO',
  'india health OR medicine OR climate',
  'india breaking OR crime OR viral OR election',
]

async function fetchHeadlines() {
  const now  = Date.now()
  const from = now - 7 * MS.d   // last 7 days for headlines

  log(`Fetching headlines across ${HEADLINE_QUERIES.length} parallel queries (last 7d)`)

  const gnewsResults = await Promise.all(
    HEADLINE_QUERIES.map(q => gnewsForRange(q, from, 10))
  )
  const gnewsArticles = gnewsResults.flatMap(raw => raw.map(a => normaliseGNews(a, '7d')))

  let newsApiArticles = []
  if (gnewsArticles.length < 10) {
    const newsApiRaw = await newsApiForRange(HEADLINE_QUERIES[0], from, 20)
    newsApiArticles  = newsApiRaw.map(a => normaliseNewsAPI(a, '7d'))
  }

  const merged = dedup(sortByDate([...gnewsArticles, ...newsApiArticles])).slice(0, 50)
  log(`Headlines: ${merged.length} unique articles (from ${gnewsArticles.length} GNews + ${newsApiArticles.length} NewsAPI)`)
  return merged
}

// ─── Handler ──────────────────────────────────────────────────────────────────

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' }
  }

  const query = (event.queryStringParameters && event.queryStringParameters.q)
    ? event.queryStringParameters.q.trim().slice(0, 200)
    : ''

  const now = Date.now()

  // ── MODE 1: Claim-specific verification search ────────────────────────────
  if (query) {
    const cacheKey = query.toLowerCase().slice(0, 100)
    const cached   = queryCache.get(cacheKey)

    if (cached && (now - cached.ts) < QUERY_TTL_MS) {
      log(`Query cache hit: "${cacheKey.slice(0,40)}" (${Math.round((now - cached.ts) / 1000)}s old, range: ${cached.timeRangeUsed})`)
      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({
          articles:      cached.articles,
          timeRangeUsed: cached.timeRangeUsed,
          freshCount:    cached.freshCount ?? 0,
          cached:        true,
        }),
      }
    }

    try {
      const { articles, timeRangeUsed, freshCount } = await cascadingSearch(query)
      queryCache.set(cacheKey, { articles, timeRangeUsed, freshCount, ts: now })

      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({ articles, timeRangeUsed, freshCount, cached: false }),
      }
    } catch (e) {
      log('Search error:', e.message)
      const stale = queryCache.get(query.toLowerCase())
      return {
        statusCode: 200,
        headers: CORS_HEADERS,
        body: JSON.stringify({
          articles:      stale ? stale.articles : [],
          timeRangeUsed: stale ? stale.timeRangeUsed : '?',
          freshCount:    stale ? (stale.freshCount ?? 0) : 0,
          error:         e.message,
        }),
      }
    }
  }

  // ── MODE 2: Live Radar headlines ──────────────────────────────────────────
  const forceBypass = event.queryStringParameters && event.queryStringParameters.force === '1'

  if (!forceBypass && headlineCache && (now - headlineLastFetch) < HEADLINE_TTL_MS) {
    log(`Headline cache hit (${Math.round((now - headlineLastFetch) / 3_600_000 * 10) / 10}h old)`)
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify(headlineCache),
    }
  }

  if (forceBypass) {
    log('force=1 received — bypassing server headlineCache')
  }

  if (headlineIsFetching) {
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify(headlineCache || { articles: [] }),
    }
  }

  if (!process.env.GNEWS_API_KEY) {
    log('ERROR: GNEWS_API_KEY not set')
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
  try {
    const articles    = await fetchHeadlines()
    headlineCache     = { articles, timeRangeUsed: '7d' }
    headlineLastFetch = now
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify(headlineCache),
    }
  } catch (e) {
    log('Headlines error:', e.message)
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ articles: [], error: 'Fetch failed: ' + e.message }),
    }
  } finally {
    headlineIsFetching = false
  }
}
