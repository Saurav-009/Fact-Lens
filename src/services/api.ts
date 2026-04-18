// ─── API Credentials (from Vite env — never hardcoded) ────────────────────────
const FACT_CHECK_KEY = import.meta.env.VITE_FACT_CHECK_KEY as string
const NEWS_API_KEY   = import.meta.env.VITE_NEWS_API_KEY   as string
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

// ─── News Cache (5-min TTL) ───────────────────────────────────────────────────
interface NewsCacheEntry { articles: NewsArticle[]; ts: number }
const newsCache = new Map<string, NewsCacheEntry>()
const NEWS_CACHE_TTL = 5 * 60 * 1000 // 5 minutes

// ─── RSS Feed Fallback ────────────────────────────────────────────────────────
// Used when NewsAPI returns 0–1 articles. Scrapes RSS feeds from trusted sources
// via allorigins.win proxy to bypass CORS restrictions.
// These are India-first trusted sources that cover major Indian stories.

interface RSSFeed { name: string; url: string; tier: number }

const RSS_FEEDS: RSSFeed[] = [
  // Tier 3: Dedicated fact-checkers
  { name: 'PIB Fact Check',  tier: 3, url: 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3' },
  // Tier 2: Major Indian outlets
  { name: 'The Hindu',       tier: 2, url: 'https://www.thehindu.com/news/national/feeder/default.rss' },
  { name: 'NDTV',            tier: 2, url: 'https://feeds.feedburner.com/ndtvnews-india-news' },
  { name: 'India Today',     tier: 2, url: 'https://www.indiatoday.in/rss/1206514' },
  // Tier 1: International
  { name: 'Reuters India',   tier: 1, url: 'https://feeds.reuters.com/reuters/INtopNews' },
  { name: 'BBC South Asia',  tier: 1, url: 'http://feeds.bbci.co.uk/news/world/south_asia/rss.xml' },
]

function parseRSSXML(xml: string, sourceName: string): NewsArticle[] {
  const items: NewsArticle[] = []
  // Match <item> blocks
  const itemMatches = xml.match(/<item[\s\S]*?<\/item>/g) ?? []
  for (const item of itemMatches.slice(0, 8)) {
    const title       = item.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/)?.[1] || ''
    const link        = item.match(/<link>([\s\S]*?)<\/link>|<guid[^>]*>(https?:\/\/[^<]+)<\/guid>/)?.[1]?.trim() || ''
    const description = item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>|<description>([\s\S]*?)<\/description>/)?.[1]
              ?.replace(/<[^>]+>/g, '').trim() || null
    const pubDate     = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || new Date().toISOString()

    if (!title || !link) continue

    try {
      items.push({
        title:       title.replace(/<[^>]+>/g, '').trim(),
        description: description?.slice(0, 200) || null,
        url:         link,
        source:      { name: sourceName },
        publishedAt: new Date(pubDate).toISOString(),
      })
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
      const tid = setTimeout(() => ctrl.abort(), 5000)
      signal?.addEventListener('abort', () => ctrl.abort())
      try {
        const proxyUrl = `https://api.allorigins.win/get?url=${encodeURIComponent(feed.url)}`
        const res = await fetch(proxyUrl, { signal: ctrl.signal })
        clearTimeout(tid)
        if (!res.ok) return []
        const data = await res.json()
        const articles = parseRSSXML(data.contents ?? '', feed.name)
        // Filter to articles relevant to query (must contain at least 1 query word)
        return articles.filter(a => {
          const text = `${a.title} ${a.description ?? ''}`.toLowerCase()
          return queryWords.some(w => text.includes(w))
        })
      } catch {
        clearTimeout(tid)
        return []
      }
    })
  )

  const all: NewsArticle[] = []
  for (const r of results) {
    if (r.status === 'fulfilled') all.push(...r.value)
  }

  // Deduplicate and sort by date (most recent first)
  const seen = new Set<string>()
  return all
    .filter(a => a.title && !seen.has(a.title) && seen.add(a.title))
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 8)
}

// ─── News API — Prioritized date waterfall ────────────────────────────────────
// Strategy: try 24h first → 7 days → 30 days → all-time
// Each window that returns ≥ 2 articles wins immediately (fast-path)
// Falls back to allorigins CORS proxy if direct request fails (localhost dev)
export async function fetchRelatedNews(query: string, signal?: AbortSignal): Promise<NewsArticle[]> {
  const cacheKey = query.slice(0, 80).toLowerCase()
  const cached = newsCache.get(cacheKey)
  if (cached && Date.now() - cached.ts < NEWS_CACHE_TTL) {
    return cached.articles
  }

  const q   = encodeURIComponent(query.slice(0, 100))
  const key = NEWS_API_KEY
  const now = new Date()

  const dateStr = (daysBack: number) =>
    new Date(now.getTime() - daysBack * 86400000).toISOString().slice(0, 10)

  const todayStr = now.toISOString().slice(0, 10)

  const buildDirectUrl = (from: string, to: string, sortBy = 'publishedAt') =>
    `https://newsapi.org/v2/everything?q=${q}&from=${from}&to=${to}&sortBy=${sortBy}&pageSize=10&language=en&apiKey=${key}`

  const buildProxyUrl = (directUrl: string) =>
    `https://api.allorigins.win/get?url=${encodeURIComponent(directUrl)}`

  const fetchWindow = async (from: string, to: string, sortBy = 'publishedAt'): Promise<NewsArticle[]> => {
    const direct = buildDirectUrl(from, to, sortBy)
    const ctrl = new AbortController()
    const tid = setTimeout(() => ctrl.abort(), 8000)
    signal?.addEventListener('abort', () => ctrl.abort())

    try {
      const res = await fetch(direct, { signal: ctrl.signal })
      clearTimeout(tid)
      if (res.ok) {
        const data = await res.json()
        return (data.articles ?? []) as NewsArticle[]
      }
    } catch {
      clearTimeout(tid)
    }

    // Proxy fallback
    try {
      const ctrl2 = new AbortController()
      const tid2 = setTimeout(() => ctrl2.abort(), 8000)
      signal?.addEventListener('abort', () => ctrl2.abort())
      const res = await fetch(buildProxyUrl(direct), { signal: ctrl2.signal })
      clearTimeout(tid2)
      if (!res.ok) return []
      const wrapper = await res.json()
      const data = JSON.parse(wrapper.contents ?? '{}')
      return (data.articles ?? []) as NewsArticle[]
    } catch {
      return []
    }
  }

  const dedup = (articles: NewsArticle[]) => {
    const seen = new Set<string>()
    return articles.filter(a =>
      a.title && a.title !== '[Removed]' && !seen.has(a.title) && seen.add(a.title)
    )
  }

  let result: NewsArticle[] = []

  try {
    // ── Priority 1: Last 24–48 hours (most recent) ──────────────────────
    const h48 = await fetchWindow(dateStr(2), todayStr, 'publishedAt')
    const recent48 = dedup(h48)
    if (recent48.length >= 2) {
      result = recent48.slice(0, 8)
    } else {
      // ── Priority 2: Last 7 days ──────────────────────────────────────
      const [w7relevancy, w7recent] = await Promise.all([
        fetchWindow(dateStr(7), todayStr, 'relevancy'),
        fetchWindow(dateStr(7), todayStr, 'publishedAt'),
      ])
      const week7 = dedup([...w7relevancy, ...w7recent])
      if (week7.length >= 2) {
        result = week7.slice(0, 8)
      } else {
        // ── Priority 3: Last 30 days ─────────────────────────────────
        const [m1relevancy, m1recent] = await Promise.all([
          fetchWindow(dateStr(30), todayStr, 'relevancy'),
          fetchWindow(dateStr(30), todayStr, 'publishedAt'),
        ])
        const month1 = dedup([...m1relevancy, ...m1recent])
        if (month1.length >= 1) {
          result = month1.slice(0, 8)
        } else {
          // ── Priority 4: Older archive (up to 1 year) ─────────────
          const archive = await fetchWindow(dateStr(365), dateStr(30), 'relevancy')
          result = dedup(archive).slice(0, 8)
        }
      }
    }
  } catch (e) {
    console.warn('News API:', e)
    result = []
  }

  // ── Priority 5: RSS Feed Fallback ────────────────────────────────────────
  // Trigger when: NewsAPI returned 0–1 articles (key word: not enough signal)
  if (result.length <= 1) {
    try {
      const rssArticles = await fetchRSSFallback(query, signal)
      if (rssArticles.length > 0) {
        // Merge: NewsAPI + RSS, dedup, sort by date
        const merged = dedup([...result, ...rssArticles])
          .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
        result = merged.slice(0, 8)
        console.info(`[RSS Fallback] Supplemented ${rssArticles.length} article(s) from trusted RSS feeds`)
      }
    } catch (e) {
      console.warn('[RSS Fallback] failed:', e)
    }
  }

  // Cache result
  newsCache.set(cacheKey, { articles: result, ts: Date.now() })
  return result
}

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
