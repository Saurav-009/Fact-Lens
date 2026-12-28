// ─── API Credentials (from Vite env — never hardcoded) ────────────────────────
const FACT_CHECK_KEY = import.meta.env.VITE_FACT_CHECK_KEY as string
// NEWS_API_KEY is used SERVER-SIDE ONLY (netlify/functions/news.js) — no VITE_ prefix
const HF_API_TOKEN   = import.meta.env.VITE_HF_API_TOKEN   as string


// ─── Types ────────────────────────────────────────────────────────────────────
export interface ClaimReview {
  publisher: { name: string; site?: string }
  url: string
  title: string
  textualRating: string
  reviewDate?: string
}
export interface FactCheckClaim {
  text: string
  claimant?: string
  claimDate?: string
  claimReview: ClaimReview[]
}
export interface FactCheckResponse { claims?: FactCheckClaim[] }

export interface NewsArticle {
  title: string
  description: string | null
  url: string
  source: { name: string }
  publishedAt: string
  urlToImage?: string | null
}

export interface SentimentScore { label: string; score: number }

export type VerdictLabel = 'REFUTED' | 'SUPPORTED' | 'UNCERTAIN' | 'MISLEADING'

// ─── Input type detection ─────────────────────────────────────────────────────
export type InputType = 'url' | 'image' | 'audio' | 'text'

export function detectInputType(input: string, file?: File): InputType {
  if (file) {
    if (file.type.startsWith('image/')) return 'image'
    if (file.type.startsWith('audio/')) return 'audio'
  }
  try {
    const u = new URL(input)
    if (u.protocol === 'http:' || u.protocol === 'https:') return 'url'
  } catch { /* not a URL */ }
  return 'text'
}

// ─── URL claim extraction: fetch page title + description via proxy ───────────
export async function extractClaimFromUrl(url: string, signal?: AbortSignal): Promise<string> {
  try {
    const proxy = `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`
    const res = await fetch(proxy, { signal })
    if (!res.ok) return url
    const data = await res.json()
    const html: string = data.contents ?? ''
    // Extract OG title > twitter:title > <title>
    const ogTitle  = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1]
    const twTitle  = html.match(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i)?.[1]
    const tagTitle = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]
    const desc     = html.match(/<meta[^>]+(?:name=["']description["']|property=["']og:description["'])[^>]+content=["']([^"']+)["']/i)?.[1]
    const title    = ogTitle ?? twTitle ?? tagTitle ?? ''
    return (title && desc) ? `${title.trim()} — ${desc.trim()}`.slice(0, 400)
      : title ? title.trim()
      : url
  } catch {
    return url
  }
}

// ─── Context-aware query helpers ─────────────────────────────────────────────
const STOP_WORDS = new Set([
  'a','an','the','is','are','was','were','be','been','being','have','has','had',
  'do','does','did','will','would','could','should','may','might','shall','can',
  'not','no','nor','so','yet','both','either','neither','in','on','at','by','for',
  'with','about','against','between','into','through','during','before','after',
  'above','below','to','from','up','down','out','off','over','under','again',
  'then','once','here','there','when','where','why','how','all','each','both',
  'few','more','most','other','some','such','this','that','these','those','it',
  'its','as','if','or','and','but','of','than','too','very','just',
])

/**
 * Extract the semantic core of a claim:
 * - proper-noun-like words (capitalised / numbers / words > 3 chars not in stop-words)
 * - Preserves important numbers and percentages
 */
function extractCoreTerms(text: string, maxWords = 8): string {
  return text
    .split(/\s+/)
    .filter(w => {
      const clean = w.replace(/[^a-zA-Z0-9%₹$]/g, '').toLowerCase()
      return clean.length > 3 && !STOP_WORDS.has(clean)
    })
    .slice(0, maxWords)
    .join(' ')
}

/**
 * Detect the topic category prefix to help the API match fact-checker tags.
 */
function getTopicPrefix(text: string): string {
  const t = text.toLowerCase()
  if (/health|medical|disease|vaccine|hospital|covid|dengue|virus|cancer|cure/.test(t)) return 'health misinformation'
  if (/election|vote|bjp|congress|modi|government|minister|parliament|lok sabha/.test(t)) return 'India politics'
  if (/deepfake|ai generated|synthetic|fake video|manipulated|morphed/.test(t)) return 'deepfake misinformation'
  if (/climate|flood|earthquake|cyclone|drought|environment|pollution/.test(t)) return 'climate India'
  if (/finance|gdp|economy|sensex|rupee|rbi|bank|upi|crypto|bitcoin/.test(t)) return 'financial misinformation India'
  if (/communal|religion|riot|temple|mosque|hindu|muslim/.test(t)) return 'communal misinformation India'
  return 'India misinformation'
}

// ─── Google Fact Check API — Context-aware multi-pass historical search ────────
// Fires 6 parallel requests with different context-enriched strategies
export async function factCheckQuery(query: string, signal?: AbortSignal): Promise<FactCheckResponse> {
  const BASE = 'https://factchecktools.googleapis.com/v1alpha1/claims:search'

  const words = query.trim().split(/\s+/)
  const short = words.slice(0, 5).join(' ')
  const mid   = words.slice(0, 10).join(' ')
  // Semantic core: key entities without stop words
  const core    = extractCoreTerms(query, 8)
  // Topic-enriched: category + core terms helps match fact-checker article tags
  const topicQ  = `${getTopicPrefix(query)} ${core}`.trim().slice(0, 120)
  // Content words only (>4 chars)
  const keywords = words.filter(w => w.length > 4).slice(0, 6).join(' ')

  const buildUrl = (q: string, lang = 'en') =>
    `${BASE}?query=${encodeURIComponent(q)}&languageCode=${lang}&pageSize=25&key=${FACT_CHECK_KEY}`

  // Helper: fetch with 8s timeout, respects global abort signal
  const safeFetch = (url: string) => {
    const ctrl = new AbortController()
    const tid = setTimeout(() => ctrl.abort(), 8000)
    // Link to parent signal
    signal?.addEventListener('abort', () => ctrl.abort())
    return fetch(url, { signal: ctrl.signal })
      .then(r => { clearTimeout(tid); return r.ok ? r.json() as Promise<FactCheckResponse> : Promise.reject() })
      .catch(() => { clearTimeout(tid); return Promise.reject() })
  }

  try {
    const results = await Promise.allSettled([
      // Pass 1: full original query
      safeFetch(buildUrl(query)),
      // Pass 2: short (5 words)
      safeFetch(buildUrl(short)),
      // Pass 3: mid (10 words)
      safeFetch(buildUrl(mid)),
      // Pass 4: semantic core — named entities / numbers only
      core ? safeFetch(buildUrl(core)) : Promise.reject('no core'),
      // Pass 5: topic-enriched query — best for India topic clusters
      topicQ ? safeFetch(buildUrl(topicQ)) : Promise.reject('no topic'),
      // Pass 6: Hindi language pass for India-specific claims
      safeFetch(buildUrl(keywords || short, 'hi')),
    ])

    const allClaims: FactCheckClaim[] = []
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value.claims) allClaims.push(...r.value.claims)
    }

    // Deduplicate by first 60 chars of claim text
    const seen = new Set<string>()
    const unique = allClaims.filter(c => {
      const k = c.text.slice(0, 60).toLowerCase()
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })

    return { claims: unique }
  } catch (e) {
    console.warn('Fact Check API:', e)
    return {}
  }
}

// ─── News Cache (5-min TTL for claim-specific search queries) ─────────────────
interface NewsCacheEntry { articles: NewsArticle[]; ts: number }
const newsCache      = new Map<string, NewsCacheEntry>()
const NEWS_CACHE_TTL = 5 * 60 * 1000 // 5 minutes

// ─── Shared helpers ───────────────────────────────────────────────────────────

function dedupArticles(articles: NewsArticle[]): NewsArticle[] {
  const seenTitles = new Set<string>()
  const seenUrls   = new Set<string>()
  return articles.filter(a => {
    if (!a.title || a.title === '[Removed]') return false
    const titleKey = a.title.toLowerCase().trim().slice(0, 80)
    const urlKey   = a.url.toLowerCase().split('?')[0]
    if (seenTitles.has(titleKey) || seenUrls.has(urlKey)) return false
    seenTitles.add(titleKey); seenUrls.add(urlKey)
    return true
  })
}

function sortByDate(articles: NewsArticle[]): NewsArticle[] {
  return [...articles].sort(
    (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
  )
}

function olderThanHours(publishedAt: string, hours: number): boolean {
  return (Date.now() - new Date(publishedAt).getTime()) > hours * 3_600_000
}

function safeFetchJson<T>(url: string, timeoutMs: number, signal?: AbortSignal): Promise<T> {
  const ctrl = new AbortController()
  const tid  = setTimeout(() => ctrl.abort(), timeoutMs)
  signal?.addEventListener('abort', () => ctrl.abort(), { once: true })
  return fetch(url, { signal: ctrl.signal })
    .then(r => { clearTimeout(tid); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<T> })
    .catch(e => { clearTimeout(tid); throw e })
}

// ─── NEWS DATA — via Netlify function ONLY ────────────────────────────────────
//
// ALL GNews + NewsAPI calls are server-side only via /.netlify/functions/getNews.
// The function uses cascading time ranges (24h → 7d → 30d → 6m) and stops as
// soon as ≥5 articles are found, preventing wasteful API calls.
//
// NEVER call https://gnews.io/* or https://newsapi.org/* from the browser.

// Module-level: readable after fetchNewsData() resolves
let _lastNewsTimeRange  = 'unknown'
let _lastNewsFreshCount = 0
export function getLastNewsTimeRange():   string { return _lastNewsTimeRange }
export function getLastNewsFreshCount():  number { return _lastNewsFreshCount }

/**
 * Fetch news via Netlify function for claim verification.
 * Uses cascading time ranges (24h → 7d → 30d → 6m) on the server.
 * Returns articles and stores timeRangeUsed in _lastNewsTimeRange.
 */
async function fetchNewsViaNetlify(
  query:  string,
  signal?: AbortSignal
): Promise<NewsArticle[]> {
  interface GetNewsResponse {
    articles?:      NewsArticle[]
    timeRangeUsed?: string
    freshCount?:    number
    cached?:        boolean
    error?:         string
  }

  const q   = encodeURIComponent(query.slice(0, 200))
  const url = `/.netlify/functions/getNews?q=${q}`

  try {
    const data = await safeFetchJson<GetNewsResponse>(url, 12_000, signal)

    if (data.error) console.warn('[fetchNewsViaNetlify] Server error:', data.error)

    const articles      = data.articles ?? []
    const timeRangeUsed = data.timeRangeUsed ?? 'unknown'
    const freshCount    = data.freshCount    ?? 0

    // Store for caller to read
    _lastNewsTimeRange  = timeRangeUsed
    _lastNewsFreshCount = freshCount

    console.log(`TIME RANGE USED: ${timeRangeUsed}`)
    console.log(`ARTICLES FOUND: ${articles.length} (fresh ≤7d: ${freshCount}, cached: ${data.cached ?? false})`)

    return articles

  } catch (e) {
    const msg = (e as Error).message
    if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('HTTP 404')) {
      console.info('[fetchNewsViaNetlify] Netlify function not available (local dev) — RSS fallback will run')
    } else {
      console.warn('[fetchNewsViaNetlify] fetch failed:', msg)
    }
    return []
  }
}

// ─── RSS Feed Fallback ────────────────────────────────────────────────────────
interface RSSFeed { name: string; url: string; tier: number }

const RSS_FEEDS: RSSFeed[] = [
  { name: 'PIB Fact Check',  tier: 3, url: 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3' },
  { name: 'The Hindu',       tier: 2, url: 'https://www.thehindu.com/news/national/feeder/default.rss' },
  { name: 'NDTV',            tier: 2, url: 'https://feeds.feedburner.com/ndtvnews-india-news' },
  { name: 'India Today',     tier: 2, url: 'https://www.indiatoday.in/rss/1206514' },
  { name: 'Reuters India',   tier: 1, url: 'https://feeds.reuters.com/reuters/INtopNews' },
  { name: 'BBC South Asia',  tier: 1, url: 'http://feeds.bbci.co.uk/news/world/south_asia/rss.xml' },
]

function parseRSSXML(xml: string, sourceName: string): NewsArticle[] {
  const items: NewsArticle[] = []
  const itemMatches = xml.match(/<item[\s\S]*?<\/item>/g) ?? []
  for (const item of itemMatches.slice(0, 8)) {
    const title       = (item.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/)?.[1] ?? '').replace(/<[^>]+>/g, '').trim()
    const link        = item.match(/<link>([\s\S]*?)<\/link>|<guid[^>]*>(https?:\/\/[^<]+)<\/guid>/)?.[1]?.trim() ?? ''
    const description = (item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>|<description>([\s\S]*?)<\/description>/)?.[1] ?? '').replace(/<[^>]+>/g, '').trim() || null
    const pubDate     = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? new Date().toISOString()
    if (!title || !link) continue
    try {
      items.push({ title, description: description?.slice(0, 200) ?? null, url: link, source: { name: sourceName }, publishedAt: new Date(pubDate).toISOString() })
    } catch { /* invalid date */ }
  }
  return items
}

async function fetchRSSFallback(query: string, signal?: AbortSignal): Promise<NewsArticle[]> {
  const queryWords = query.toLowerCase().split(/\s+/).filter(w => w.length > 3)
  if (queryWords.length === 0) return []

  const results = await Promise.allSettled(
    RSS_FEEDS.map(async (feed) => {
      const ctrl = new AbortController()
      const tid  = setTimeout(() => ctrl.abort(), 5000)
      signal?.addEventListener('abort', () => ctrl.abort(), { once: true })
      try {
        const proxyUrl = `https://api.allorigins.win/get?url=${encodeURIComponent(feed.url)}`
        const res   = await fetch(proxyUrl, { signal: ctrl.signal })
        clearTimeout(tid)
        if (!res.ok) return []
        const data     = await res.json()
        const articles = parseRSSXML(data.contents ?? '', feed.name)
        return articles.filter(a => queryWords.some(w => `${a.title} ${a.description ?? ''}`.toLowerCase().includes(w)))
      } catch { clearTimeout(tid); return [] }
    })
  )

  const all: NewsArticle[] = []
  for (const r of results) { if (r.status === 'fulfilled') all.push(...r.value) }
  const rssArticles = dedupArticles(sortByDate(all)).slice(0, 8)
  if (rssArticles.length > 0) console.log(`[RSS Fallback] +${rssArticles.length} articles`)
  return rssArticles
}

// ─── CENTRAL fetchNewsData ────────────────────────────────────────────────────
// Entry point for Dashboard + LiveRadar verification pipeline.
// Pipeline:
//   1. /.netlify/functions/getNews?q= (GNews primary, NewsAPI fallback) — server-side
//   2. RSS feeds via allorigins proxy — tertiary fallback
//
// Results are cached 5 minutes in memory to avoid redundant calls.

const SEARCH_STOP_WORDS = new Set([
  'the', 'is', 'in', 'for', 'a', 'an', 'near', 'occurred', 'after', 'you', 'need',
  'to', 'of', 'on', 'at', 'by', 'with', 'from', 'that', 'this', 'was', 'were',
  'are', 'be', 'been', 'being', 'has', 'have', 'had', 'will', 'would', 'could',
  'should', 'everything', 'know', 'what', 'when', 'where', 'which', 'who', 'why',
  'how', 'about', 'into', 'over', 'under', 'all', 'its', 'their', 'our', 'your',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december', '2024', '2025', '2026',
])

function extractNewsSearchKeywords(claim: string): string {
  const words = claim.trim().split(/\s+/)
  if (words.length <= 6) return claim.trim()
  const keywords = words
    .map(w => w.replace(/[^a-zA-Z0-9-]/g, ''))
    .filter(w => w.length > 2 && !SEARCH_STOP_WORDS.has(w.toLowerCase()))
  const unique = [...new Set(keywords)]
  return (unique.length >= 2 ? unique.slice(0, 6) : words.slice(0, 6)).join(' ')
}

export async function fetchNewsData(
  query:  string,
  signal?: AbortSignal
): Promise<NewsArticle[]> {
  const searchQuery = extractNewsSearchKeywords(query)
  const cacheKey = searchQuery.slice(0, 100).toLowerCase().trim()
  const cached   = newsCache.get(cacheKey)
  if (cached && Date.now() - cached.ts < NEWS_CACHE_TTL) {
    console.log(`[fetchNewsData] Memory cache hit for "${cacheKey.slice(0,40)}" (${cached.articles.length} articles)`)
    return cached.articles
  }

  console.log(`[fetchNewsData] Search query: "${searchQuery}" (from: "${query.slice(0, 60)}")`)
  const netlifyArticles = await fetchNewsViaNetlify(searchQuery, signal)
  console.log(`GNEWS+NEWSAPI articles: ${netlifyArticles.length}  timeRange: ${_lastNewsTimeRange}`)

  // ── STRICT CLIENT-SIDE 30-DAY FILTER ────────────────────────────────────────
  // Only accept articles ≤ 30 days unless NO articles pass (then use all)
  const thirtyDaysCutoff = Date.now() - 30 * 86_400_000
  const within30 = netlifyArticles.filter(a => new Date(a.publishedAt).getTime() >= thirtyDaysCutoff)
  const baseArticles = within30.length > 0 ? within30 : netlifyArticles
  console.log(`CLIENT FILTER (≤30d): ${netlifyArticles.length} → ${baseArticles.length} articles`)

  // Prefer articles from last 48h for top of list
  const recent48 = baseArticles.filter(a => !olderThanHours(a.publishedAt, 48))
  let merged = (recent48.length >= 2 ? recent48 : baseArticles).slice(0, 10)

  // Step 2: RSS fallback if still < 3 results
  if (merged.length < 3) {
    try {
      const rss = await fetchRSSFallback(searchQuery, signal)
      merged = dedupArticles(sortByDate([...merged, ...rss])).slice(0, 10)
    } catch (e) { console.warn('[RSS Fallback error]', e) }
  }

  console.log(`TOTAL ARTICLES for "${query.slice(0,40)}": ${merged.length}`)

  newsCache.set(cacheKey, { articles: merged, ts: Date.now() })
  return merged
}

// Backward-compatible alias
export const fetchRelatedNews = fetchNewsData

// No-op stubs — all GNews calls are now server-side via getNews.js
export async function fetchGNewsHeadlines(): Promise<NewsArticle[]> { return [] }
export async function fetchGNewsSearch():    Promise<NewsArticle[]> { return [] }











// ─── Trending India fact-check topics ────────────────────────────────────────
export async function fetchTrendingIndiaTopics(): Promise<FactCheckClaim[]> {
  try {
    const queries = ['India misinformation', 'India fake news', 'Modi BJP India', 'health India fake', 'deepfake India']
    const results = await Promise.allSettled(
      queries.map(q =>
        fetch(
          `https://factchecktools.googleapis.com/v1alpha1/claims:search?query=${encodeURIComponent(q)}&languageCode=en&pageSize=5&key=${FACT_CHECK_KEY}`
        ).then(r => r.ok ? r.json() as Promise<FactCheckResponse> : Promise.reject())
      )
    )
    const all: FactCheckClaim[] = []
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value.claims) all.push(...r.value.claims)
    }
    const seen = new Set<string>()
    return all.filter(c => {
      const key = c.text.slice(0, 60)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }).slice(0, 10)
  } catch (e) {
    console.warn('Trending topics API:', e)
    return []
  }
}

// ─── HuggingFace Sentiment ────────────────────────────────────────────────────
export async function analyzeSentiment(text: string, signal?: AbortSignal): Promise<SentimentScore[]> {
  const ctrl = new AbortController()
  const tid = setTimeout(() => ctrl.abort(), 6000) // 6s timeout
  signal?.addEventListener('abort', () => ctrl.abort())

  try {
    const res = await fetch(
      'https://api-inference.huggingface.co/models/cardiffnlp/twitter-roberta-base-sentiment-latest',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${HF_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ inputs: text.slice(0, 512) }),
        signal: ctrl.signal,
      }
    )
    clearTimeout(tid)
    if (!res.ok) throw new Error(`HF API ${res.status}`)
    const data = await res.json()
    return Array.isArray(data[0]) ? (data[0] as SentimentScore[]) : (data as SentimentScore[])
  } catch (e) {
    clearTimeout(tid)
    console.warn('HuggingFace Sentiment API:', e)
    return []
  }
}

// ─── Improved verdict derivation ──────────────────────────────────────────────
// Handles large multi-pass result sets (up to 125 claims) from the 5-pass historical search
export function deriveVerdict(
  claims: FactCheckClaim[],
  sentiment: SentimentScore[] = []
): { verdict: VerdictLabel; confidence: number; summary: string } {
  let refutedCount = 0, supportedCount = 0, total = 0

  for (const claim of claims ?? []) {
    for (const r of claim.claimReview) {
      total++
      const rating = r.textualRating.toLowerCase().trim()
      if (/false|fake|mislead|incorrect|pants.on.fire|wrong|hoax|fabricat|refuted|not true|no,|inaccurat|distort|manipulat|altered|misleading|misinformation|unverified claim|disputed/i.test(rating)) {
        refutedCount++
      } else if (/true|correct|accur|verified|legit|real|supported|mostly true|partly true|half true|factual|accurate|confirmed|yes,/i.test(rating)) {
        supportedCount++
      }
    }
  }

  // No fact-check data at all — fall back to sentiment
  if (!claims?.length || total === 0) {
    const neg = sentiment.find(s => /neg/i.test(s.label))?.score ?? 0
    const pos = sentiment.find(s => /pos/i.test(s.label))?.score ?? 0
    if (neg > 0.65) return { verdict: 'REFUTED',   confidence: Math.round(42 + neg * 35), summary: 'No indexed fact-checks found. High negative/alarming sentiment detected — treat with caution.' }
    if (pos > 0.55) return { verdict: 'SUPPORTED', confidence: Math.round(38 + pos * 25), summary: 'No indexed fact-checks found. Positive sentiment detected — appears credible but verify independently.' }
    return { verdict: 'UNCERTAIN', confidence: 32, summary: 'No existing fact-checks found for this claim. Could not determine verdict — please verify from primary sources.' }
  }

  const fr = refutedCount / total
  const sr = supportedCount / total

  // Lowered thresholds for more decisive verdicts on larger datasets:
  // >25% refuted → REFUTED (was 30%)
  if (fr >= 0.25) return {
    verdict: 'REFUTED',
    confidence: Math.min(99, Math.round(52 + fr * 47)),
    summary: `${refutedCount} of ${total} fact-checker review(s) across 3 years rated this claim as false or misleading.`,
  }
  // >30% supported → SUPPORTED (was 35%)
  if (sr >= 0.30) return {
    verdict: 'SUPPORTED',
    confidence: Math.min(99, Math.round(52 + sr * 47)),
    summary: `${supportedCount} of ${total} fact-checker review(s) across 3 years confirm this claim as accurate.`,
  }
  // Even 1 refuted from reviewers with many sources — lean refuted
  if (refutedCount > 0 && total >= 3) return {
    verdict: 'REFUTED',
    confidence: Math.min(72, 45 + refutedCount * 8),
    summary: `${refutedCount} of ${total} source(s) flagged issues with this claim. Mixed signals — treat with caution.`,
  }
  // Mixed signals
  return {
    verdict: 'UNCERTAIN',
    confidence: Math.min(65, 38 + total * 3),
    summary: `${total} source(s) reviewed across up to 3 years. Mixed or inconclusive ratings — independent verification recommended.`,
  }
}

// ─── Map rating string → VerdictLabel ────────────────────────────────────────
export function ratingToVerdict(rating: string): VerdictLabel {
  const r = rating.toLowerCase()
  if (/false|fake|mislead|incorrect|pants.on.fire|wrong|hoax|fabricat|refuted|not true|inaccurat|distort|manipulat/i.test(r)) return 'REFUTED'
  if (/true|correct|accur|verified|legit|real|supported|mostly true|partly true|factual/i.test(r)) return 'SUPPORTED'
  return 'UNCERTAIN'
}

// ─── Sentiment helpers ────────────────────────────────────────────────────────
export function getSentimentMetrics(scores: SentimentScore[]) {
  const get = (lbl: string) => scores.find(s => s.label.toLowerCase() === lbl)?.score ?? 0
  const neg = get('negative'), pos = get('positive')
  return {
    sensationalism: Math.round(neg * 10 * 10) / 10,
    sourceReliability: Math.round((1 - neg) * 10 * 10) / 10,
    negPct: Math.round(neg * 100),
    posPct: Math.round(pos * 100),
  }
}

// ─── Keyword-based category detection ────────────────────────────────────────
export function detectCategory(text: string): string {
  const t = text.toLowerCase()
  if (/health|medical|disease|vaccine|hospital|drug|virus|covid|cancer|dengue|malaria/.test(t)) return 'Public Health'
  if (/election|president|government|border|military|war|attack|politic|lok sabha|bjp|congress|modi/.test(t)) return 'Geopolitics'
  if (/climate|arctic|temperature|carbon|environment|flood|drought|cyclone|weather/.test(t)) return 'Climate Policy'
  if (/deepfake|ai|artificial|generated|synthetic|bot|chatgpt|llm|midjourney|dall-e/.test(t)) return 'AI Synthetic Media'
  if (/finance|stock|crypto|bitcoin|bank|economy|market|invest|rupee|gdp|sensex/.test(t)) return 'Finance'
  if (/communal|riot|religion|temple|mosque|hindu|muslim|mandir|masjid/.test(t)) return 'Communal Affairs'
  if (/crime|rape|murder|arrested|police|court|judgment|bail/.test(t)) return 'Crime & Law'
  return 'General'
}
