/**
 * LiveRadar.tsx — Real-time India Mis-info Radar
 *
 * Data strategy:
 *  - Load from localStorage cache if < 24h old (zero API calls)
 *  - Fetch from GNews only when cache is stale/empty
 *  - Manual "Update News" button gated by 2-min cooldown
 *  - NO auto-refresh interval
 *  - Load More: paginate cached array (10 per page)
 *  - India Map: dynamic hotspots from article location extraction
 */

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useVerify } from '../context/VerifyContext'
import {
  fetchTrendingIndiaTopics, factCheckQuery, analyzeSentiment,
  fetchNewsData, detectCategory, ratingToVerdict, getLastNewsTimeRange,
} from '../services/api'
import {
  loadOrFetchHeadlines, forceRefresh, getCooldownRemaining,
  getLastFetchedAt, DAILY_TTL_MS,
} from '../services/newsCache'
import { runFactEngine, computeCredibilityScore } from '../services/factEngine'
import { computeViralityScore } from '../services/viralityEngine'
import { geminiReason, countEvidence, applyFinalVerdictRules, geminiToSentimentScores, applyGeminiArticleStances } from '../services/geminiEngine'
import type { NewsArticle, FactCheckClaim } from '../services/api'
import type { VerificationEntry } from '../context/VerifyContext'
import SharedLayout from '../components/SharedLayout'
import IndiaMap from '../components/IndiaMap'
import type { MapHotspot } from '../components/IndiaMap'

const PAGE_SIZE = 10   // articles shown per "Load More"

// ─── India Location Extractor ─────────────────────────────────────────────────
const INDIA_LOCATIONS: { patterns: string[]; label: string; lng: number; lat: number }[] = [
  { patterns: ['delhi', 'new delhi', 'ncr', 'gurgaon', 'noida', 'faridabad'],        label: 'Delhi NCR',        lng: 77.1,  lat: 28.6 },
  { patterns: ['mumbai', 'bombay', 'thane', 'navi mumbai', 'pune', 'maharashtra'],    label: 'Maharashtra',      lng: 75.7,  lat: 19.7 },
  { patterns: ['bengaluru', 'bangalore', 'karnataka', 'mysuru', 'mangaluru'],          label: 'Karnataka',        lng: 75.7,  lat: 15.3 },
  { patterns: ['chennai', 'tamil nadu', 'coimbatore', 'madurai', 'trichy'],            label: 'Tamil Nadu',       lng: 78.7,  lat: 11.1 },
  { patterns: ['hyderabad', 'telangana', 'andhra', 'vijayawada', 'vizag'],             label: 'Andhra/Telangana', lng: 79.7,  lat: 17.4 },
  { patterns: ['kolkata', 'west bengal', 'howrah', 'asansol'],                         label: 'West Bengal',      lng: 87.8,  lat: 23.0 },
  { patterns: ['ahmedabad', 'gujarat', 'surat', 'vadodara', 'rajkot'],                 label: 'Gujarat',          lng: 71.8,  lat: 22.3 },
  { patterns: ['jaipur', 'rajasthan', 'jodhpur', 'udaipur', 'ajmer'],                  label: 'Rajasthan',        lng: 74.0,  lat: 26.5 },
  { patterns: ['lucknow', 'uttar pradesh', 'kanpur', 'agra', 'varanasi', 'prayagraj'], label: 'Uttar Pradesh',   lng: 80.9,  lat: 26.8 },
  { patterns: ['patna', 'bihar', 'gaya', 'muzaffarpur'],                                label: 'Bihar',            lng: 85.3,  lat: 25.6 },
  { patterns: ['bhopal', 'madhya pradesh', 'indore', 'jabalpur', 'gwalior'],            label: 'Madhya Pradesh',   lng: 78.6,  lat: 22.9 },
  { patterns: ['chandigarh', 'punjab', 'amritsar', 'ludhiana', 'haryana'],              label: 'Punjab/Haryana',   lng: 75.9,  lat: 30.7 },
  { patterns: ['bhubaneswar', 'odisha', 'cuttack', 'rourkela'],                         label: 'Odisha',           lng: 85.8,  lat: 20.4 },
  { patterns: ['guwahati', 'assam', 'northeast', 'manipur', 'nagaland', 'arunachal'],  label: 'North-East',       lng: 93.0,  lat: 26.2 },
  { patterns: ['thiruvananthapuram', 'kerala', 'kochi', 'kozhikode'],                   label: 'Kerala',           lng: 76.3,  lat:  9.9 },
  { patterns: ['jammu', 'kashmir', 'ladakh', 'srinagar', 'j&k'],                        label: 'J&K / Ladakh',     lng: 76.5,  lat: 34.0 },
  { patterns: ['raipur', 'chhattisgarh'],                                                label: 'Chhattisgarh',     lng: 81.6,  lat: 21.3 },
  { patterns: ['ranchi', 'jharkhand'],                                                    label: 'Jharkhand',        lng: 85.3,  lat: 23.4 },
  { patterns: ['dehradun', 'uttarakhand', 'haridwar', 'rishikesh'],                     label: 'Uttarakhand',      lng: 78.1,  lat: 30.3 },
]

function extractHotspotsFromArticles(articles: NewsArticle[]): MapHotspot[] {
  const hotspots: MapHotspot[] = []
  const usedCoords = new Set<string>()
  for (const article of articles) {
    const text = `${article.title} ${article.description ?? ''}`.toLowerCase()
    for (const loc of INDIA_LOCATIONS) {
      if (loc.patterns.some(p => text.includes(p))) {
        const coordKey = `${loc.lng.toFixed(1)},${loc.lat.toFixed(1)}`
        if (!usedCoords.has(coordKey)) {
          usedCoords.add(coordKey)
          hotspots.push({
            label: loc.label,
            colorHex: '#004d64',
            pingClass: 'bg-primary',
            claim: article.title.slice(0, 120),
            lng: loc.lng,
            lat: loc.lat,
            url: article.url,
          })
        }
        break
      }
    }
    if (hotspots.length >= 12) break
  }
  return hotspots
}

// ─── Virality score ───────────────────────────────────────────────────────────
const TIER1_SOURCES = ['reuters', 'bbc', 'bloomberg', 'ap news', 'al jazeera', 'afp']
const TIER2_SOURCES = ['ndtv', 'the hindu', 'india today', 'times of india', 'hindustan times', 'indian express']
const TIER3_SOURCES = ['pib', 'boom', 'altnews', 'factly', 'snopes', 'newschecker']

function computeViralScore(article: NewsArticle): number {
  const ageHours = (Date.now() - new Date(article.publishedAt).getTime()) / 3_600_000
  const recency  = ageHours < 1 ? 40 : ageHours < 3 ? 30 : ageHours < 6 ? 20 : ageHours < 12 ? 12 : 5
  const name     = article.source.name.toLowerCase()
  const tier     = TIER3_SOURCES.some(s => name.includes(s)) ? 18
    : TIER1_SOURCES.some(s => name.includes(s)) ? 14
    : TIER2_SOURCES.some(s => name.includes(s)) ? 10 : 4
  // deterministic 0-25 noise from title
  let h = 0
  for (let i = 0; i < Math.min(article.title.length, 32); i++) h = (h * 31 + article.title.charCodeAt(i)) | 0
  const noise = 8 + Math.abs(h % 20)
  return Math.min(99, recency + tier + noise)
}

function formatImpressions(score: number): string {
  const base = 100 + score * 80
  return base >= 1000 ? `${(base / 1000).toFixed(1)}M` : `${base}K`
}

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000)
  if (mins < 1)  return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24)  return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

function formatCooldown(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return m > 0 ? `${m}m ${s}s` : `${s}s`
}

// ─── Verdict styles ───────────────────────────────────────────────────────────
const VERDICT_STYLE = {
  REFUTED:   { cls: 'bg-error text-on-error',                        icon: 'cancel' },
  SUPPORTED: { cls: 'bg-tertiary text-on-tertiary',                   icon: 'check_circle' },
  UNCERTAIN: { cls: 'bg-secondary-fixed-dim text-on-secondary-fixed', icon: 'help' },
  MISLEADING:{ cls: 'bg-amber-500 text-white',                        icon: 'warning' },
} as const

// PLATFORM_FILTERS is now data-driven — computed from actual articles (see dynamicSources below)

// ─── Component ────────────────────────────────────────────────────────────────

export default function LiveRadar() {
  const navigate = useNavigate()
  const { setLoading, setCurrent, isLoading } = useVerify()

  // Full cached dataset
  const [allArticles,   setAllArticles]   = useState<NewsArticle[]>([])
  const [loadingFeed,   setLoadingFeed]   = useState(true)
  const [dataSource,    setDataSource]    = useState<'cache' | 'api' | 'empty'>('empty')
  const [cacheAgeMs,    setCacheAgeMs]    = useState<number>(0)
  const [lastFetchedAt, setLastFetchedAt] = useState<string | null>(null)

  // Pagination (local batch cycling)
  const [batchIndex, setBatchIndex] = useState(0)

  // Filter
  const [sourceFilter, setSourceFilter] = useState('All Sources')

  // Manual refresh cooldown
  const [cooldownSecs,   setCooldownSecs]   = useState(0)
  const [refreshMsg,     setRefreshMsg]     = useState<{ ok: boolean; text: string } | null>(null)
  const [isRefreshing,   setIsRefreshing]   = useState(false)
  const cooldownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Guard: prevent double-fetch even in React StrictMode double-invocation
  const isFetchingRef = useRef(false)

  // Verify state
  const [verifyingUrl, setVerifyingUrl] = useState<string | null>(null)

  // IST clock
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  // Stable cooldown timer starter (ref-based so it doesn't affect dep arrays)
  const cooldownTimerFn = useCallback(() => {
    if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current)
    cooldownTimerRef.current = setInterval(() => {
      const rem = getCooldownRemaining()
      setCooldownSecs(rem)
      if (rem <= 0 && cooldownTimerRef.current) {
        clearInterval(cooldownTimerRef.current)
        cooldownTimerRef.current = null
      }
    }, 1000)
  }, []) // stable — no deps

  // Trending fact-check fallback (when API returns empty)
  const [trending, setTrending] = useState<FactCheckClaim[]>([])

  // ── On mount: load cache or fetch — runs EXACTLY ONCE ─────────────────────
  useEffect(() => {
    // StrictMode guard: if this effect fires a second time before first finishes
    if (isFetchingRef.current) return
    isFetchingRef.current = true

    setLoadingFeed(true)

    loadOrFetchHeadlines()
      .then(({ articles, source, cacheAge }) => {
        if (articles.length > 0) {
          setAllArticles(articles)
          setBatchIndex(0)
          setDataSource(source)
          setCacheAgeMs(cacheAge ?? 0)
          setLastFetchedAt(getLastFetchedAt())
        } else {
          // Fallback to fact-check trending claims if no news available
          fetchTrendingIndiaTopics()
            .then(fc => setTrending(fc))
            .catch(() => {})
        }
      })
      .catch(e => console.warn('[LiveRadar] load failed:', e))
      .finally(() => {
        isFetchingRef.current = false
        setLoadingFeed(false)
        const rem = getCooldownRemaining()
        setCooldownSecs(rem)
        if (rem > 0) cooldownTimerFn()
      })

    return () => {
      if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []) // ← EMPTY [] — load ONCE on mount, never re-run

  // ── Derived data via useMemo ───────────────────────────────────────────────

  const filteredArticles = useMemo(
    () => sourceFilter === 'All Sources'
      ? allArticles
      : allArticles.filter(a => a.source.name.toLowerCase().includes(sourceFilter.toLowerCase())),
    [allArticles, sourceFilter]
  )

  const visibleArticles = useMemo(
    () => filteredArticles.slice(batchIndex, batchIndex + PAGE_SIZE),
    [filteredArticles, batchIndex]
  )

  // Map hotspots derived from active 10-article slice — matches feed pins
  const hotspots = useMemo(() => extractHotspotsFromArticles(visibleArticles), [visibleArticles])

  // ── Force network refresh (respects 2-min cooldown) ────────────────────────
  const handleForceFetch = useCallback(async () => {
    if (isRefreshing) return
    setIsRefreshing(true)
    setRefreshMsg(null)
    const result = await forceRefresh()
    if (result.ok && result.articles.length > 0) {
      setBatchIndex(0)
      setAllArticles(result.articles)
      setDataSource('api')
      setCacheAgeMs(0)
      setLastFetchedAt(getLastFetchedAt())
    }
    setRefreshMsg({ ok: result.ok, text: result.message })
    const rem = getCooldownRemaining()
    setCooldownSecs(rem)
    if (rem > 0) cooldownTimerFn()
    setIsRefreshing(false)
    setTimeout(() => setRefreshMsg(null), 5_000)
  }, [isRefreshing, cooldownTimerFn])

  // ── Manual refresh ─ cycles local batchIndex, fetches only when ≤ PAGE_SIZE ─
  const handleUpdateNews = useCallback(async () => {
    if (isRefreshing) return

    if (filteredArticles.length > PAGE_SIZE) {
      const nextIndex = batchIndex + PAGE_SIZE >= filteredArticles.length ? 0 : batchIndex + PAGE_SIZE
      setBatchIndex(nextIndex)
      const wrapped = nextIndex === 0
      const msg = wrapped
        ? `↺ Cycled back to start. ${filteredArticles.length} articles total.`
        : `➡ Showing articles ${nextIndex + 1}–${Math.min(nextIndex + PAGE_SIZE, filteredArticles.length)} of ${filteredArticles.length}.`
      setRefreshMsg({ ok: true, text: msg })
      setTimeout(() => setRefreshMsg(null), 4_000)
      return
    }

    await handleForceFetch()
  }, [isRefreshing, filteredArticles.length, batchIndex, handleForceFetch])

  // Dynamic source filter list — only shows sources that actually exist in current data
  const dynamicSources = useMemo(() => {
    if (allArticles.length === 0) return ['All Sources']
    const names = [...new Set(allArticles.map(a => a.source.name))].slice(0, 8)
    return ['All Sources', ...names]
  }, [allArticles])

  // Debug logs (visible in browser console)
  useEffect(() => {
    if (allArticles.length > 0) {
      console.log('[LiveRadar] Articles loaded:', allArticles.length)
      console.log('[LiveRadar] Sources detected:', [...new Set(allArticles.map(a => a.source.name))])
      console.log('[LiveRadar] Device:', navigator.userAgent.slice(0, 80))
      console.log('[LiveRadar] Data source:', dataSource)
    }
  }, [allArticles, dataSource])

  const cards = useMemo(() => visibleArticles.map(a => ({
    headline:    a.title,
    source:      a.source.name,
    url:         a.url,
    publishedAt: a.publishedAt,
    viralScore:  computeViralScore(a),
    impressions: formatImpressions(computeViralScore(a)),
    ago:         timeAgo(a.publishedAt),
    verdict:     'UNCERTAIN' as keyof typeof VERDICT_STYLE,
  })), [visibleArticles])

  const fallbackCards = useMemo(() => trending.map((c, i) => {
    const review     = c.claimReview[0]
    const rawVerdict = review ? ratingToVerdict(review.textualRating) : 'UNCERTAIN'
    return {
      headline:    c.text.slice(0, 140),
      source:      review?.publisher.name ?? 'Fact Checker',
      url:         review?.url ?? '#',
      publishedAt: review?.reviewDate ?? new Date().toISOString(),
      viralScore:  60 + (i % 35),
      impressions: `${2 + i}M`,
      ago:         'recent',
      verdict:     rawVerdict as keyof typeof VERDICT_STYLE,
    }
  }), [trending])

  const displayCards = cards.length > 0 ? cards : fallbackCards



  // ── Verify article ─────────────────────────────────────────────────────────
  const handleVerify = useCallback(async (url: string, headline: string, sourceName: string) => {
    setVerifyingUrl(url)
    setLoading(true)
    try {
      const text = headline
      const [fcRes, sentRes, newsRes] = await Promise.all([
        factCheckQuery(text),
        analyzeSentiment(text),
        fetchNewsData(text),
      ])
      const claims     = fcRes.claims ?? []
      const structured = runFactEngine(text, claims, newsRes, sentRes, getLastNewsTimeRange())
      const negativity = (sentRes as { label: string; score: number }[])?.find?.(s => s.label === 'NEGATIVE')?.score ?? 0
      const virality   = computeViralityScore(text, newsRes.length, claims.length, negativity)
      const geminiResult   = await geminiReason(text, claims, newsRes, virality, sentRes, undefined, structured.evidence_log).catch(() => null)
      const evidenceCounts = countEvidence(claims, newsRes)
      const finalResult    = applyFinalVerdictRules(geminiResult, evidenceCounts)

      const finalVerdict     = finalResult?.verdict     ?? structured.verdict
      const finalConfidence  = finalResult?.confidence  ?? structured.confidence
      const finalCredibility = computeCredibilityScore(finalVerdict, finalConfidence)
      const decisionSource: 'gemini' | 'fallback' = finalResult ? 'gemini' : 'fallback'
      const finalReasoning   = finalResult?.explanation ?? structured.reasoning
      const finalKeyFact     = finalResult?.key_fact    ?? structured.key_fact
      const finalEvidenceLog = structured.evidence_log.length > 0
        ? applyGeminiArticleStances(structured.evidence_log, geminiResult?.article_stances, finalVerdict)
        : (geminiResult?.grounding_sources ?? []).map(gs => ({
            source:  'Google Search Grounding',
            title:   gs.title || gs.url,
            insight: gs.title || 'Live web grounding source',
            stance:  'NEUTRAL' as const,
            url:     gs.url,
          }))

      console.log(`[LiveRadar] source=${decisionSource} finalVerdict=${finalVerdict} confidence=${finalConfidence} credibility=${finalCredibility}`)

      const finalSentiment = geminiResult && (geminiResult.sensationalism_score !== undefined || geminiResult.sentiment_label)
        ? geminiToSentimentScores(geminiResult.sensationalism_score, geminiResult.sentiment_label)
        : sentRes

      const entry: VerificationEntry = {
        id:                `vcr-${Date.now()}`,
        claim:             text.length > 200 ? text.slice(0, 200) + '…' : text,
        verdict:           finalVerdict,
        confidence:        finalConfidence,
        credibility_score: finalCredibility,
        decisionSource,
        sentiment_label:   geminiResult?.sentiment_label,
        sensationalism_score: geminiResult?.sensationalism_score,
        summary:           finalReasoning,
        reasoning:         finalReasoning,
        explanation:       finalReasoning,
        key_fact:          finalKeyFact,
        claim_type:        structured.claim_type,
        topic:             structured.topic,
        evidence_log:      finalEvidenceLog,
        claims, sentiment: finalSentiment, news: newsRes,
        category:          detectCategory(text),
        source:            sourceName,
        timestamp:         new Date().toISOString(),
        virality_score:    virality.score,
        virality_label:    virality.label,
        reality_check:     structured.reality_check,
        evidence_count:    structured.evidence_count,
        news_count:        structured.news_count,
        news_time_range:   structured.news_time_range,
      }
      setCurrent(entry)
      navigate('/verdict')
    } finally {
      setLoading(false)
      setVerifyingUrl(null)
    }
  }, [navigate, setLoading, setCurrent])

  // ── Cache age display ──────────────────────────────────────────────────────
  const cacheAgeLabel = (() => {
    if (!lastFetchedAt) return null
    const ms  = Date.now() - new Date(lastFetchedAt).getTime()
    const hrs = Math.floor(ms / 3_600_000)
    const min = Math.floor((ms % 3_600_000) / 60_000)
    if (hrs > 0) return `${hrs}h ${min}m ago`
    return `${min}m ago`
  })()

  // ─── Render ────────────────────────────────────────────────────────────────

  // Shared card (used in both mobile and desktop)
  const renderCard = (
    card: typeof displayCards[0],
    idx: number,
    compact = false
  ) => {
    const vs          = VERDICT_STYLE[card.verdict ?? 'UNCERTAIN'] ?? VERDICT_STYLE.UNCERTAIN
    const isBusy      = isLoading && verifyingUrl === card.url
    const isFeatured  = idx === 0

    return (
      <div
        key={card.url + idx}
        className={`bg-surface-container-lowest rounded-2xl overflow-hidden border transition-all ${
          compact ? 'p-3' : 'p-4 md:p-5'
        } ${
          card.verdict === 'REFUTED' ? 'border-error/30'
          : isFeatured              ? 'border-primary/20 shadow-md'
          : 'border-outline-variant/10 shadow-sm'
        }`}
      >
        {/* Featured pulse on #1 */}
        {isFeatured && !compact && (
          <div className="flex items-center gap-2 mb-2">
            <span className="relative flex h-1.5 w-1.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75" />
              <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-primary" />
            </span>
            <span className="text-[9px] font-black text-primary uppercase tracking-widest">Top Story</span>
          </div>
        )}

        {/* Source + verdict */}
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[10px] font-black text-outline bg-surface-container rounded-full w-5 h-5 flex items-center justify-center flex-shrink-0">
              {idx + 1}
            </span>
            <span className="text-[10px] font-bold text-on-surface-variant truncate">
              {card.source} · {card.ago}
            </span>
          </div>
          <span className={`${vs.cls} px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest flex items-center gap-1 flex-shrink-0 ml-1`}>
            <span className="material-symbols-outlined text-[10px]" style={{ fontVariationSettings: "'FILL' 1" }}>{vs.icon}</span>
            {card.verdict ?? 'UNCERTAIN'}
          </span>
        </div>

        {/* Headline */}
        <a href={card.url} target="_blank" rel="noopener noreferrer" className="block hover:underline" onClick={e => e.stopPropagation()}>
          <h3 className={`font-bold leading-snug mb-2 font-headline text-on-surface ${compact ? 'text-xs line-clamp-2' : 'text-sm line-clamp-3'}`}>
            {card.headline}
          </h3>
        </a>

        {/* Stats + actions */}
        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <div className="flex gap-3">
            <div>
              <p className="text-[9px] text-on-surface-variant uppercase font-semibold">Impressions</p>
              <p className="text-sm font-bold text-primary">{card.impressions}</p>
            </div>
            <div>
              <p className="text-[9px] text-on-surface-variant uppercase font-semibold">Viral Score</p>
              <p className={`text-sm font-bold ${card.viralScore > 70 ? 'text-error' : 'text-primary'}`}>{card.viralScore}%</p>
            </div>
          </div>
          <button
            disabled={isBusy}
            onClick={() => handleVerify(card.url, card.headline, card.source)}
            className="text-[11px] font-bold text-primary border border-primary/30 px-3 py-1.5 rounded-xl hover:bg-primary/5 transition-colors flex items-center gap-1 disabled:opacity-60"
          >
            {isBusy
              ? <><span className="material-symbols-outlined text-xs animate-spin">sync</span>…</>
              : <>Verify <span className="material-symbols-outlined text-xs">arrow_forward</span></>}
          </button>
        </div>
      </div>
    )
  }

  // ── Status bar shared between mobile + desktop ─────────────────────────────
  const StatusBar = () => (
    <div className="flex items-center gap-3 flex-wrap">
      {dataSource === 'cache' && (
        <span className="text-[10px] font-semibold text-on-surface-variant bg-surface-container px-2 py-0.5 rounded-full">
          📦 Cached · {cacheAgeLabel ?? 'loaded'}
        </span>
      )}
      {dataSource === 'api' && (
        <span className="text-[10px] font-semibold text-on-surface-variant bg-primary/10 px-2 py-0.5 rounded-full text-primary">
          ✅ Fresh data loaded
        </span>
      )}
      {allArticles.length > 0 && (
        <span className="text-[10px] text-on-surface-variant">
          {allArticles.length} articles stored
        </span>
      )}
    </div>
  )

  // ── Update News & Force Fetch buttons ──────────────────────────────────────
  const canCycleLocally = filteredArticles.length > PAGE_SIZE

  const UpdateButton = ({ className = '' }: { className?: string }) => (
    <div className={`flex flex-col items-end gap-1 ${className}`}>
      <div className="flex items-center gap-1.5">
        <button
          onClick={handleUpdateNews}
          disabled={isRefreshing || (!canCycleLocally && cooldownSecs > 0)}
          className="flex items-center gap-1.5 text-xs font-bold text-primary border border-primary/30 px-3 py-2 rounded-xl hover:bg-primary/5 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          title={
            canCycleLocally
              ? 'Show next 10 cached articles'
              : cooldownSecs > 0
                ? `Cooldown: ${formatCooldown(cooldownSecs)}`
                : 'Fetch latest news'
          }
        >
          <span className={`material-symbols-outlined text-sm ${isRefreshing ? 'animate-spin' : ''}`}>
            {isRefreshing ? 'sync' : canCycleLocally ? 'autorenew' : 'cloud_download'}
          </span>
          {isRefreshing ? 'Updating…'
            : !canCycleLocally && cooldownSecs > 0 ? `Wait ${formatCooldown(cooldownSecs)}`
            : 'Update News'}
        </button>
        {canCycleLocally && (
          <button
            onClick={handleForceFetch}
            disabled={isRefreshing || cooldownSecs > 0}
            className="flex items-center gap-1 text-xs font-bold text-on-surface-variant border border-outline-variant/30 px-2.5 py-2 rounded-xl hover:bg-surface-container disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            title={cooldownSecs > 0 ? `Cooldown: ${formatCooldown(cooldownSecs)}` : 'Force Fetch fresh news from server'}
          >
            <span className="material-symbols-outlined text-sm">cloud_download</span>
            <span className="hidden sm:inline">{cooldownSecs > 0 ? formatCooldown(cooldownSecs) : 'Force Fetch'}</span>
          </button>
        )}
      </div>
      {cooldownSecs > 0 && (
        <span className="text-[9px] text-on-surface-variant">2-min cooldown active</span>
      )}
    </div>
  )

  // ── Refresh message banner ────────────────────────────────────────────────
  const RefreshBanner = () => refreshMsg ? (
    <div className={`mx-4 md:mx-6 my-2 p-3 rounded-2xl border flex items-start gap-2 text-xs ${
      refreshMsg.ok
        ? 'bg-primary/5 border-primary/20 text-primary'
        : 'bg-amber-50 border-amber-200 text-amber-800'
    }`}>
      <span className="material-symbols-outlined text-sm flex-shrink-0 mt-0.5" style={{ fontVariationSettings: "'FILL' 1" }}>
        {refreshMsg.ok ? 'check_circle' : 'warning'}
      </span>
      {refreshMsg.text}
    </div>
  ) : null

  // ── Stale cache warning ───────────────────────────────────────────────────
  const StaleCacheWarning = () => (cacheAgeMs > DAILY_TTL + 3_600_000)  // >25h stale
    ? (
      <div className="mx-4 md:mx-6 my-2 p-3 bg-surface-container border border-outline-variant/20 rounded-2xl">
        <p className="text-xs font-semibold text-on-surface-variant">
          📅 Showing last updated data — {cacheAgeLabel}
        </p>
      </div>
    ) : null

  return (
    <SharedLayout activePage="live-radar" mainClassName="p-0">
      <>
        {/* ══════════════════════════════════════════════════════════════════
            MOBILE LAYOUT
        ══════════════════════════════════════════════════════════════════ */}
        <div className="block md:hidden min-h-screen bg-surface">

          {/* Mobile header */}
          <div className="px-4 pt-4 pb-3 bg-surface-container-low border-b border-slate-200/50">
            <div className="flex items-start justify-between mb-3">
              <div>
                <h1 className="text-xl font-extrabold text-primary tracking-tight font-headline">India Mis-info Radar</h1>
                <div className="flex items-center gap-2 mt-1">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-error opacity-75" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-error" />
                  </span>
                  <span className="text-[10px] font-bold text-error uppercase tracking-widest">LIVE · India</span>
                </div>
              </div>
              <UpdateButton />
            </div>

            {/* Stats strip */}
            <div className="grid grid-cols-3 gap-2 mb-3">
              {[
                { label: 'Articles', value: String(allArticles.length || trending.length || '—'), icon: 'article' },
                { label: 'Map Pins', value: String(hotspots.length || '—'), icon: 'location_on', red: hotspots.length > 5 },
                { label: 'Cache',   value: dataSource === 'cache' ? '✓ Active' : dataSource === 'api' ? 'Fresh' : '—', icon: 'storage' },
              ].map(s => (
                <div key={s.label} className="bg-surface-container-lowest rounded-2xl px-3 py-2.5 text-center border border-outline-variant/10">
                  <span className={`material-symbols-outlined text-sm ${s.red ? 'text-error' : 'text-primary'}`}>{s.icon}</span>
                  <p className={`text-sm font-black font-headline mt-0.5 ${s.red ? 'text-error' : 'text-on-surface'}`}>{s.value}</p>
                  <p className="text-[9px] text-on-surface-variant uppercase font-semibold tracking-wide">{s.label}</p>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between px-1">
              <StatusBar />
              <span className="text-xs font-bold text-outline tabular-nums">
                {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })}
              </span>
            </div>
          </div>

          <StaleCacheWarning />
          <RefreshBanner />

          {/* Source filter chips — dynamically generated from actual article sources */}
          <div className="px-4 py-3 flex gap-2 overflow-x-auto no-scrollbar border-b border-slate-100">
            {dynamicSources.map(p => {
              const count = p === 'All Sources'
                ? allArticles.length
                : allArticles.filter(a => a.source.name.toLowerCase().includes(p.toLowerCase())).length
              return (
                <button key={p} onClick={() => { setSourceFilter(p); setBatchIndex(0) }}
                  className={`px-3 py-1.5 text-[11px] font-bold rounded-full whitespace-nowrap transition-all flex-shrink-0 flex items-center gap-1 ${
                    sourceFilter === p ? 'bg-primary text-white shadow-sm' : 'bg-surface-container-high text-on-surface-variant'
                  }`}
                >
                  {p}
                  {count > 0 && (
                    <span className={`text-[9px] font-black rounded-full px-1 ${
                      sourceFilter === p ? 'bg-white/20' : 'bg-outline/10'
                    }`}>{count}</span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Feed */}
          <div className="px-4 pb-28 pt-3">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold text-on-surface font-headline">
                News Feed
                {filteredArticles.length > 0 && (
                  <span className="ml-2 text-[10px] font-normal text-on-surface-variant">
                    {batchIndex + 1}–{Math.min(batchIndex + PAGE_SIZE, filteredArticles.length)}/{filteredArticles.length}
                  </span>
                )}
              </h2>
              <span className="text-[10px] text-on-surface-variant font-semibold uppercase tracking-widest">↓ Viral Score</span>
            </div>

            {loadingFeed ? (
              <div className="space-y-3">
                {[1,2,3,4].map(i => <div key={i} className="h-28 bg-surface-container-low rounded-2xl animate-pulse" />)}
              </div>
            ) : displayCards.length === 0 ? (
              <div className="text-center py-16 text-on-surface-variant">
                <span className="material-symbols-outlined text-4xl mb-2 block">wifi_off</span>
                <p className="text-sm font-semibold">No articles available.</p>
                <p className="text-xs mt-1">Try Force Fetch or check your internet connection.</p>
              </div>
            ) : (
              <>
                <div className="space-y-3">
                  {displayCards.map((card, i) => renderCard(card, i, true))}
                </div>

              </>
            )}
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════
            DESKTOP LAYOUT
        ══════════════════════════════════════════════════════════════════ */}
        <div className="hidden md:flex flex-col" style={{ height: 'calc(100vh - 64px)' }}>

          {/* Toolbar */}
          <div className="px-6 py-4 bg-surface-container-low flex items-center justify-between flex-shrink-0 border-b border-slate-200/50">
            <div className="flex items-center gap-4">
              <h1 className="text-xl font-extrabold text-primary tracking-tight font-headline">India Mis-info Radar</h1>
              <div className="flex items-center gap-2 px-3 py-1 bg-error/10 rounded-full text-[10px] font-bold text-error">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-error opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-error" />
                </span>
                LIVE · Smart Cache
              </div>
              <StatusBar />
            </div>

            <div className="flex items-center gap-3">
              {/* Source filter — dynamically generated from actual article sources */}
              <div className="flex bg-surface-container-highest rounded-xl p-1 gap-0.5 overflow-x-auto max-w-md">
                {dynamicSources.map(p => {
                  const count = p === 'All Sources'
                    ? allArticles.length
                    : allArticles.filter(a => a.source.name.toLowerCase().includes(p.toLowerCase())).length
                  return (
                    <button key={p} onClick={() => { setSourceFilter(p); setBatchIndex(0) }}
                      className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all whitespace-nowrap flex items-center gap-1 ${
                        sourceFilter === p ? 'bg-white shadow-sm text-primary' : 'text-on-surface-variant hover:bg-white/50'
                      }`}
                    >
                      {p}
                      {count > 0 && (
                        <span className={`text-[9px] font-black rounded-full px-1 ${
                          sourceFilter === p ? 'bg-primary/10' : 'bg-outline/10'
                        }`}>{count}</span>
                      )}
                    </button>
                  )
                })}
              </div>
              <UpdateButton />
            </div>
          </div>

          <StaleCacheWarning />
          <RefreshBanner />

          {/* Main canvas */}
          <div className="flex-1 grid grid-cols-12 overflow-hidden">

            {/* LEFT: India Map */}
            <div className="col-span-7 relative bg-[#0a1628] overflow-hidden">
              <div
                className="absolute inset-0 opacity-[0.05] pointer-events-none z-0"
                style={{ backgroundImage: 'radial-gradient(circle, #ffffff 1px, transparent 1px)', backgroundSize: '28px 28px' }}
              />
              <IndiaMap
                hotspots={hotspots.length > 0 ? hotspots : [
                  { label: 'India', colorHex: '#526167', pingClass: 'bg-secondary', claim: 'Loading live news…', lng: 78.9, lat: 22.5 }
                ]}
                onHotspotClick={h => {
                  const withUrl = h as MapHotspot & { url?: string }
                  const target  = withUrl.url
                    ? withUrl.url
                    : `https://www.google.com/search?q=${encodeURIComponent(h.claim)}`
                  window.open(target, '_blank', 'noopener,noreferrer')
                }}
              />
              <div className="absolute bottom-5 left-5 right-5 flex justify-between items-end pointer-events-none">
                <div className="bg-black/55 backdrop-blur-md p-4 rounded-2xl border border-white/10 text-white">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-2 h-2 bg-cyan-400 rounded-full animate-pulse" />
                    <span className="text-[10px] font-bold uppercase tracking-widest opacity-80">India Radar · Smart Cache</span>
                  </div>
                  <div className="grid grid-cols-3 gap-4">
                    <div><p className="text-[10px] opacity-60">Articles</p><p className="text-lg font-bold font-headline">{allArticles.length || '—'}</p></div>
                    <div><p className="text-[10px] opacity-60">Map Pins</p><p className="text-lg font-bold font-headline">{hotspots.length}</p></div>
                    <div><p className="text-[10px] opacity-60">Updated</p><p className="text-sm font-bold font-headline text-cyan-400">{cacheAgeLabel ?? 'Now'}</p></div>
                  </div>
                </div>
                <div className="text-right text-white">
                  <p className="text-[10px] font-bold tracking-widest uppercase opacity-60">IST</p>
                  <p className="text-2xl font-black font-headline tabular-nums">
                    {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
                  </p>
                </div>
              </div>
            </div>

            {/* RIGHT: Feed panel */}
            <div className="col-span-5 bg-surface overflow-y-auto px-5 py-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-lg font-bold text-on-surface font-headline">Live News Feed</h2>
                  <p className="text-[10px] text-on-surface-variant mt-0.5 uppercase tracking-widest font-semibold">
                    {filteredArticles.length > 0
                      ? `${batchIndex + 1}–${Math.min(batchIndex + PAGE_SIZE, filteredArticles.length)}/${filteredArticles.length} articles · ↓ Viral Score`
                      : '0/0 articles · ↓ Viral Score'}
                  </p>
                </div>
              </div>

              {loadingFeed ? (
                <div className="space-y-4">
                  {[1,2,3,4].map(i => <div key={i} className="h-36 bg-surface-container-low rounded-2xl animate-pulse" />)}
                </div>
              ) : displayCards.length === 0 ? (
                <div className="text-center py-16 text-on-surface-variant">
                  <span className="material-symbols-outlined text-5xl mb-3 block">wifi_off</span>
                  <p className="text-sm font-semibold">No articles available.</p>
                  <p className="text-xs mt-1">Try Force Fetch or check your internet connection.</p>
                </div>
              ) : (
                <>
                  <div className="space-y-4">
                    {displayCards.map((card, i) => renderCard(card, i, false))}
                  </div>

                </>
              )}
            </div>
          </div>
        </div>
      </>
    </SharedLayout>
  )
}

// Expose the 24h TTL constant for stale detection in the JSX above
const DAILY_TTL = DAILY_TTL_MS
