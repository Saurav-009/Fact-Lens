/**
 * LiveRadar.tsx — Real-time India Mis-info Radar
 *
 * Data sources:
 *  - Primary: GNews Top Headlines API (last 24h, via VITE_GNEWS_API_KEY)
 *  - Fallback: Google Fact Check API trending claims
 *  - Auto-refresh: every 45 seconds
 *
 * India Map: dynamic hotspots extracted from article text using location matcher
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useVerify } from '../context/VerifyContext'
import {
  fetchGNewsHeadlines, fetchTrendingIndiaTopics,
  factCheckQuery, analyzeSentiment, fetchNewsData,
  detectCategory, ratingToVerdict,
} from '../services/api'
import { runFactEngine } from '../services/factEngine'
import type { NewsArticle, FactCheckClaim } from '../services/api'
import type { VerificationEntry } from '../context/VerifyContext'
import SharedLayout from '../components/SharedLayout'
import IndiaMap from '../components/IndiaMap'
import type { MapHotspot } from '../components/IndiaMap'

// ─── India Location Matcher ────────────────────────────────────────────────────
// Maps state/city names in article text to WGS-84 coordinates.

const INDIA_LOCATIONS: { patterns: string[]; label: string; lng: number; lat: number }[] = [
  { patterns: ['delhi', 'new delhi', 'ncr', 'gurgaon', 'noida', 'faridabad'],  label: 'Delhi NCR',        lng: 77.1,  lat: 28.6 },
  { patterns: ['mumbai', 'bombay', 'thane', 'navi mumbai', 'pune'],             label: 'Maharashtra',      lng: 75.7,  lat: 19.7 },
  { patterns: ['bengaluru', 'bangalore', 'karnataka', 'mysuru', 'mangaluru'],   label: 'Karnataka',        lng: 75.7,  lat: 15.3 },
  { patterns: ['chennai', 'tamil nadu', 'coimbatore', 'madurai', 'trichy'],     label: 'Tamil Nadu',       lng: 78.7,  lat: 11.1 },
  { patterns: ['hyderabad', 'telangana', 'andhra', 'vijayawada', 'vizag'],      label: 'Andhra/Telangana', lng: 79.7,  lat: 17.4 },
  { patterns: ['kolkata', 'west bengal', 'howrah', 'asansol'],                  label: 'West Bengal',      lng: 87.8,  lat: 23.0 },
  { patterns: ['ahmedabad', 'gujarat', 'surat', 'vadodara', 'rajkot'],          label: 'Gujarat',          lng: 71.8,  lat: 22.3 },
  { patterns: ['jaipur', 'rajasthan', 'jodhpur', 'udaipur', 'ajmer'],           label: 'Rajasthan',        lng: 74.0,  lat: 26.5 },
  { patterns: ['lucknow', 'uttar pradesh', 'kanpur', 'agra', 'varanasi', 'prayagraj'], label: 'Uttar Pradesh', lng: 80.9,  lat: 26.8 },
  { patterns: ['patna', 'bihar', 'gaya', 'muzaffarpur'],                        label: 'Bihar',            lng: 85.3,  lat: 25.6 },
  { patterns: ['bhopal', 'madhya pradesh', 'indore', 'jabalpur', 'gwalior'],    label: 'Madhya Pradesh',   lng: 78.6,  lat: 22.9 },
  { patterns: ['chandigarh', 'punjab', 'amritsar', 'ludhiana'],                 label: 'Punjab',           lng: 75.9,  lat: 30.7 },
  { patterns: ['bhubaneswar', 'odisha', 'cuttack', 'rourkela'],                 label: 'Odisha',           lng: 85.8,  lat: 20.4 },
  { patterns: ['guwahati', 'assam', 'northeast', 'manipur', 'nagaland', 'arunachal'], label: 'North-East', lng: 93.0,  lat: 26.2 },
  { patterns: ['thiruvananthapuram', 'kerala', 'kochi', 'kozhikode'],           label: 'Kerala',           lng: 76.3,  lat:  9.9 },
  { patterns: ['jammu', 'kashmir', 'ladakh', 'srinagar', 'j&k'],               label: 'J&K / Ladakh',     lng: 76.5,  lat: 34.0 },
  { patterns: ['raipur', 'chhattisgarh'],                                        label: 'Chhattisgarh',     lng: 81.6,  lat: 21.3 },
  { patterns: ['ranchi', 'jharkhand'],                                            label: 'Jharkhand',        lng: 85.3,  lat: 23.4 },
  { patterns: ['dehradun', 'uttarakhand', 'haridwar', 'rishikesh'],             label: 'Uttarakhand',      lng: 78.1,  lat: 30.3 },
]

const VERDICT_COLORS: Record<string, string> = {
  REFUTED:   '#ba1a1a',
  SUPPORTED: '#1a7a1a',
  UNCERTAIN: '#526167',
  MISLEADING:'#b45309',
}

function extractLocationsFromArticle(article: NewsArticle): typeof INDIA_LOCATIONS[0][] {
  const text = `${article.title} ${article.description ?? ''}`.toLowerCase()
  return INDIA_LOCATIONS.filter(loc =>
    loc.patterns.some(p => text.includes(p))
  )
}

function articlesToHotspots(articles: NewsArticle[]): MapHotspot[] {
  const hotspots: MapHotspot[] = []
  const usedCoords = new Set<string>()

  for (const article of articles) {
    const locs = extractLocationsFromArticle(article)
    for (const loc of locs.slice(0, 1)) { // 1 hotspot per article
      const coordKey = `${loc.lng.toFixed(1)},${loc.lat.toFixed(1)}`
      if (usedCoords.has(coordKey)) continue
      usedCoords.add(coordKey)

      hotspots.push({
        label:     loc.label,
        colorHex:  VERDICT_COLORS.UNCERTAIN,
        pingClass: 'bg-secondary',
        claim:     article.title.slice(0, 120),
        lng:       loc.lng,
        lat:       loc.lat,
        url:       article.url,
      })
      if (hotspots.length >= 12) break
    }
    if (hotspots.length >= 12) break
  }

  return hotspots
}

// ─── Virality Score ───────────────────────────────────────────────────────────
// Computed from recency + source tier. Range 20–100.

function computeViralScore(article: NewsArticle): number {
  const ageHours = (Date.now() - new Date(article.publishedAt).getTime()) / 3_600_000
  const recencyScore = ageHours < 1 ? 40 : ageHours < 3 ? 30 : ageHours < 6 ? 20 : ageHours < 12 ? 12 : 5

  const sourceName = article.source.name.toLowerCase()
  const tier1 = ['reuters', 'bbc', 'associated press', 'bloomberg', 'al jazeera']
  const tier2 = ['ndtv', 'the hindu', 'india today', 'times of india', 'hindustan times']
  const tier3 = ['pib', 'boom', 'altnews', 'factly', 'vishvasnews', 'newschecker']
  const sourceScore = tier3.some(s => sourceName.includes(s)) ? 15
    : tier1.some(s => sourceName.includes(s)) ? 12
    : tier2.some(s => sourceName.includes(s)) ? 9 : 4

  // Deterministic noise from title (0–15)
  let h = 0
  for (let i = 0; i < article.title.length; i++) h = (h * 31 + article.title.charCodeAt(i)) | 0
  const noise = 20 + Math.abs(h % 20)

  return Math.min(99, recencyScore + sourceScore + noise)
}

function formatImpressions(score: number): string {
  // Simulated impressions derived from viral score
  const base = 100 + score * 80
  return base >= 1000 ? `${(base / 1000).toFixed(1)}M` : `${base}K`
}

function timeAgo(publishedAt: string): string {
  const mins = Math.floor((Date.now() - new Date(publishedAt).getTime()) / 60000)
  if (mins < 1)  return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24)  return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

// ─── Static fallback card shape (before GNews loads) ──────────────────────────

const PLATFORMS = ['GNews', 'The Hindu', 'NDTV', 'Reuters', 'PIB', 'India Today', 'BBC']

const VERDICT_STYLE = {
  REFUTED:   { cls: 'bg-error text-on-error',                        icon: 'cancel' },
  SUPPORTED: { cls: 'bg-tertiary text-on-tertiary',                   icon: 'check_circle' },
  UNCERTAIN: { cls: 'bg-secondary-fixed-dim text-on-secondary-fixed', icon: 'help' },
  MISLEADING:{ cls: 'bg-amber-500 text-white',                        icon: 'warning' },
} as const

const PLATFORM_FILTERS = ['All Sources', 'GNews', 'The Hindu', 'NDTV', 'Reuters', 'PIB']

export default function LiveRadar() {
  const navigate = useNavigate()
  const { setLoading, setCurrent, isLoading } = useVerify()

  const [headlines,   setHeadlines]   = useState<NewsArticle[]>([])
  const [hotspots,    setHotspots]    = useState<MapHotspot[]>([])
  const [loadingFeed, setLoadingFeed] = useState(true)
  const [platform,    setPlatform]    = useState('All Sources')
  const [verifyingUrl, setVerifyingUrl] = useState<string | null>(null)
  const [now, setNow] = useState(new Date())
  const [lastRefreshed, setLastRefreshed] = useState<Date>(new Date())
  const [gnewsAvailable, setGnewsAvailable] = useState(true)

  // Fallback trending fact-checks when GNews is unavailable
  const [trending, setTrending] = useState<FactCheckClaim[]>([])

  const abortRef = useRef<AbortController | null>(null)

  // IST clock
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  // Load headlines — GNews primary, trending fact-checks fallback
  const loadHeadlines = useCallback(async (silent = false) => {
    if (!silent) setLoadingFeed(true)
    abortRef.current?.abort()
    abortRef.current = new AbortController()
    const signal = abortRef.current.signal

    try {
      const gnews = await fetchGNewsHeadlines(
        ['general', 'nation', 'health', 'technology'],
        signal
      )

      if (gnews.length > 0) {
        setGnewsAvailable(true)
        setHeadlines(gnews)
        setHotspots(articlesToHotspots(gnews))
      } else {
        // GNews key not configured → try Netlify/NewsAPI or fallback to trending FC
        setGnewsAvailable(false)
        const fallback = await fetchNewsData('India misinformation news', signal).catch(() => [] as NewsArticle[])
        if (fallback.length > 0) {
          setHeadlines(fallback)
          setHotspots(articlesToHotspots(fallback))
        } else {
          // Last resort: fact-check trending claims
          const fc = await fetchTrendingIndiaTopics().catch(() => [] as FactCheckClaim[])
          setTrending(fc)
        }
      }
      setLastRefreshed(new Date())
    } catch (e) {
      if ((e as Error).name !== 'AbortError') console.warn('[LiveRadar] load failed:', e)
    } finally {
      if (!signal.aborted) setLoadingFeed(false)
    }
  }, [])

  // Initial load
  useEffect(() => { loadHeadlines() }, [loadHeadlines])

  // Auto-refresh every 45 seconds
  useEffect(() => {
    const interval = setInterval(() => loadHeadlines(true), 45_000)
    return () => clearInterval(interval)
  }, [loadHeadlines])

  const handleRefresh = () => loadHeadlines(false)

  // Build unified feed cards
  const feedCards = headlines
    .filter(a => platform === 'All Sources' || a.source.name === platform)
    .map(a => ({
      headline:    a.title,
      source:      a.source.name,
      url:         a.url,
      publishedAt: a.publishedAt,
      viralScore:  computeViralScore(a),
      impressions: formatImpressions(computeViralScore(a)),
      timeAgo:     timeAgo(a.publishedAt),
      verdict:     'UNCERTAIN' as keyof typeof VERDICT_STYLE,
      description: a.description,
    }))
    .sort((a, b) => b.viralScore - a.viralScore)

  // Fallback cards from trending fact-checks (when GNews unavailable)
  const fallbackCards = trending.map((c, i) => {
    const firstReview = c.claimReview[0]
    const rawVerdict  = firstReview ? ratingToVerdict(firstReview.textualRating) : 'UNCERTAIN'
    const verdict = rawVerdict as keyof typeof VERDICT_STYLE
    return {
      headline:    c.text.slice(0, 140),
      source:      firstReview?.publisher.name ?? 'Fact Checker',
      url:         firstReview?.url ?? '#',
      publishedAt: firstReview?.reviewDate ?? new Date().toISOString(),
      viralScore:  65 + (i % 30),
      impressions: `${2 + i}M`,
      timeAgo:     'recent',
      verdict,
      description: null as string | null,
    }
  })

  const displayCards = feedCards.length > 0 ? feedCards : fallbackCards
  const refutedCount = displayCards.filter(c => c.verdict === 'REFUTED').length

  // Verify a headline and navigate to Verdict page
  const handleVerifyArticle = async (card: typeof displayCards[0]) => {
    setVerifyingUrl(card.url)
    setLoading(true)
    try {
      const text = card.headline
      const [fcRes, sentRes, newsRes] = await Promise.all([
        factCheckQuery(text),
        analyzeSentiment(text),
        fetchNewsData(text),
      ])
      const claims = fcRes.claims ?? []
      const structured = runFactEngine(text, claims, newsRes, sentRes)

      const entry: VerificationEntry = {
        id:                `vcr-${Date.now()}`,
        claim:             text.length > 200 ? text.slice(0, 200) + '…' : text,
        verdict:           structured.verdict,
        confidence:        structured.credibility_score,
        credibility_score: structured.credibility_score,
        summary:           structured.reasoning,
        reasoning:         structured.reasoning,
        explanation:       structured.reasoning,
        key_fact:          structured.key_fact,
        claim_type:        structured.claim_type,
        topic:             structured.topic,
        evidence_log:      structured.evidence_log,
        claims,
        sentiment:         sentRes,
        news:              newsRes,
        category:          detectCategory(text),
        source:            card.source,
        timestamp:         new Date().toISOString(),
        reality_check:     structured.reality_check,
        evidence_count:    structured.evidence_count,
        news_count:        structured.news_count,
      }
      setCurrent(entry)
      navigate('/verdict')
    } finally {
      setLoading(false)
      setVerifyingUrl(null)
    }
  }

  // ─── Shared card renderer ────────────────────────────────────────────────────
  const renderCard = (card: typeof displayCards[0], i: number, compact = false) => {
    const vs           = VERDICT_STYLE[card.verdict] ?? VERDICT_STYLE.UNCERTAIN
    const showCybercrime = card.verdict === 'REFUTED'
    const isVerifying    = verifyingUrl === card.url

    return (
      <div
        key={card.url + i}
        className={`bg-surface-container-lowest rounded-2xl overflow-hidden border transition-all ${
          compact ? 'p-3' : 'p-4 md:p-5'
        } ${showCybercrime ? 'border-error/30' : i === 0 ? 'border-primary/20 shadow-md' : 'border-outline-variant/10 shadow-sm'}`}
      >
        {/* Source + verdict */}
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[10px] font-black text-outline bg-surface-container rounded-full w-5 h-5 flex items-center justify-center flex-shrink-0">
              {i + 1}
            </span>
            <span className="text-[10px] font-bold text-on-surface-variant truncate">
              {card.source} · {card.timeAgo}
            </span>
          </div>
          <span className={`${vs.cls} px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest flex items-center gap-1 flex-shrink-0 ml-1`}>
            <span className="material-symbols-outlined text-[10px]" style={{ fontVariationSettings: "'FILL' 1" }}>{vs.icon}</span>
            {card.verdict}
          </span>
        </div>

        {/* Headline — clicking opens source */}
        <a
          href={card.url}
          target="_blank"
          rel="noopener noreferrer"
          className="block hover:underline"
          onClick={e => e.stopPropagation()}
        >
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

          <div className="flex flex-col items-end gap-1.5">
            {showCybercrime && (
              <a
                href="https://cybercrime.gov.in"
                target="_blank"
                rel="noopener noreferrer"
                onClick={e => e.stopPropagation()}
                className="flex items-center gap-1 text-[9px] font-bold text-error bg-error/10 border border-error/20 px-2 py-1 rounded-lg"
              >
                <span className="material-symbols-outlined text-[10px]" style={{ fontVariationSettings: "'FILL' 1" }}>security</span>
                Report
              </a>
            )}
            <button
              disabled={isLoading && isVerifying}
              onClick={() => handleVerifyArticle(card)}
              className="text-[11px] font-bold text-primary border border-primary/30 px-3 py-1.5 rounded-xl hover:bg-primary/5 transition-colors flex items-center gap-1 disabled:opacity-60"
            >
              {isLoading && isVerifying
                ? <><span className="material-symbols-outlined text-xs animate-spin">sync</span>…</>
                : <>Verify <span className="material-symbols-outlined text-xs">arrow_forward</span></>}
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <SharedLayout activePage="live-radar" mainClassName="p-0">
      <>
        {/* ══════════ MOBILE ══════════ */}
        <div className="block md:hidden min-h-screen bg-surface">

          {/* Header */}
          <div className="px-4 pt-4 pb-3 bg-surface-container-low border-b border-slate-200/50">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h1 className="text-xl font-extrabold text-primary tracking-tight font-headline">India Mis-info Radar</h1>
                <div className="flex items-center gap-2 mt-1">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-error opacity-75" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-error" />
                  </span>
                  <span className="text-[10px] font-bold text-error uppercase tracking-widest">LIVE · India Only</span>
                </div>
              </div>
              <button
                onClick={handleRefresh}
                disabled={loadingFeed}
                className="flex items-center gap-1 text-xs font-bold text-primary border border-primary/30 px-3 py-2 rounded-xl hover:bg-primary/5 disabled:opacity-50"
              >
                <span className={`material-symbols-outlined text-sm ${loadingFeed ? 'animate-spin' : ''}`}>refresh</span>
                Refresh
              </button>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-3 gap-2 mb-3">
              {[
                { label: 'Live Articles', value: String(headlines.length || trending.length), icon: 'article' },
                { label: 'Auto-refresh', value: '45s',  icon: 'schedule' },
                { label: 'Hotspots', value: String(hotspots.length || refutedCount), icon: 'location_on', red: true },
              ].map(s => (
                <div key={s.label} className="bg-surface-container-lowest rounded-2xl px-3 py-2.5 text-center border border-outline-variant/10">
                  <span className={`material-symbols-outlined text-sm ${s.red ? 'text-error' : 'text-primary'}`}>{s.icon}</span>
                  <p className={`text-base font-black font-headline ${s.red ? 'text-error' : 'text-on-surface'}`}>{s.value}</p>
                  <p className="text-[9px] text-on-surface-variant uppercase font-semibold tracking-wide">{s.label}</p>
                </div>
              ))}
            </div>

            {/* IST clock + last refreshed */}
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-1">
                <span className="material-symbols-outlined text-xs text-outline">schedule</span>
                <span className="text-xs font-bold text-outline tabular-nums">
                  IST {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
                </span>
              </div>
              <span className="text-[10px] text-on-surface-variant">
                Updated {timeAgo(lastRefreshed.toISOString())}
              </span>
            </div>
          </div>

          {/* GNews unavailable warning */}
          {!gnewsAvailable && feedCards.length === 0 && (
            <div className="mx-4 my-3 p-3 bg-amber-50 border border-amber-200 rounded-2xl">
              <p className="text-xs font-bold text-amber-800">⚠ GNews API key not configured</p>
              <p className="text-[10px] text-amber-700 mt-1">
                Add <code className="bg-amber-100 px-1 rounded">VITE_GNEWS_API_KEY</code> to .env (free at gnews.io).
                Showing fact-check fallback data.
              </p>
            </div>
          )}

          {/* Source filter chips */}
          <div className="px-4 py-3 flex gap-2 overflow-x-auto no-scrollbar border-b border-slate-100">
            {PLATFORM_FILTERS.map(p => (
              <button
                key={p}
                onClick={() => setPlatform(p)}
                className={`px-3 py-1.5 text-[11px] font-bold rounded-full whitespace-nowrap transition-all flex-shrink-0 ${
                  platform === p ? 'bg-primary text-white shadow-sm' : 'bg-surface-container-high text-on-surface-variant'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          {/* Feed */}
          <div className="px-4 pb-32 pt-3">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold text-on-surface font-headline">Live News Feed ({displayCards.length} articles)</h2>
              <span className="text-[10px] text-on-surface-variant font-semibold uppercase tracking-widest">↓ By Viral Score</span>
            </div>

            {loadingFeed ? (
              <div className="space-y-3">
                {[1,2,3,4].map(i => <div key={i} className="h-28 bg-surface-container-low rounded-2xl animate-pulse" />)}
              </div>
            ) : displayCards.length === 0 ? (
              <div className="text-center py-16 text-on-surface-variant">
                <span className="material-symbols-outlined text-4xl mb-2 block">wifi_off</span>
                <p className="text-sm font-semibold">No articles loaded.</p>
                <p className="text-xs mt-1">Check your GNews API key or internet connection.</p>
                <button onClick={handleRefresh} className="mt-4 text-xs font-bold text-primary border border-primary/30 px-4 py-2 rounded-xl">
                  Retry
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {displayCards.slice(0, 12).map((card, i) => renderCard(card, i, true))}
              </div>
            )}
          </div>
        </div>

        {/* ══════════ DESKTOP ══════════ */}
        <div className="hidden md:flex flex-col" style={{ height: 'calc(100vh - 64px)' }}>

          {/* Filters Row */}
          <div className="px-6 py-4 bg-surface-container-low flex items-center justify-between flex-shrink-0 border-b border-slate-200/50">
            <div className="flex items-center gap-4">
              <h1 className="text-xl font-extrabold text-primary tracking-tight font-headline">India Mis-info Radar</h1>
              <div className="flex items-center gap-2 px-3 py-1 bg-error/10 rounded-full text-[10px] font-bold text-error">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-error opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-error" />
                </span>
                LIVE — Auto-refresh 45s
              </div>
              <span className="text-[10px] text-on-surface-variant">
                Updated {timeAgo(lastRefreshed.toISOString())}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex bg-surface-container-highest rounded-xl p-1 gap-0.5 overflow-x-auto">
                {PLATFORM_FILTERS.map(p => (
                  <button
                    key={p}
                    onClick={() => setPlatform(p)}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all whitespace-nowrap ${
                      platform === p ? 'bg-white shadow-sm text-primary' : 'text-on-surface-variant hover:bg-white/50'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <button
                onClick={handleRefresh}
                disabled={loadingFeed}
                className="text-xs font-semibold text-primary hover:underline flex items-center gap-1 disabled:opacity-50"
              >
                <span className={`material-symbols-outlined text-sm ${loadingFeed ? 'animate-spin' : ''}`}>refresh</span>
                Refresh
              </button>
            </div>
          </div>

          {/* GNews unavailable warning */}
          {!gnewsAvailable && feedCards.length === 0 && (
            <div className="mx-6 my-2 p-3 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-3">
              <span className="material-symbols-outlined text-amber-600">warning</span>
              <div>
                <p className="text-xs font-bold text-amber-800">GNews API key not configured — Add <code>VITE_GNEWS_API_KEY</code> to .env (free at gnews.io). Showing fact-check fallback.</p>
              </div>
            </div>
          )}

          {/* Main Canvas */}
          <div className="flex-1 grid grid-cols-12 overflow-hidden">

            {/* LEFT: D3 India Map */}
            <div className="col-span-7 relative bg-[#0a1628] overflow-hidden">
              <div
                className="absolute inset-0 opacity-[0.05] pointer-events-none z-0"
                style={{ backgroundImage: 'radial-gradient(circle, #ffffff 1px, transparent 1px)', backgroundSize: '28px 28px' }}
              />
              {hotspots.length > 0 ? (
                <IndiaMap
                  hotspots={hotspots}
                  onHotspotClick={(hotspot) => {
                    if ((hotspot as MapHotspot & { url?: string }).url) {
                      window.open((hotspot as MapHotspot & { url?: string }).url!, '_blank', 'noopener,noreferrer')
                    } else {
                      window.open(`https://www.google.com/search?q=${encodeURIComponent(hotspot.claim)}`, '_blank', 'noopener,noreferrer')
                    }
                  }}
                />
              ) : (
                <IndiaMap
                  hotspots={[
                    { label: 'India', colorHex: '#526167', pingClass: 'bg-secondary', claim: 'Loading live news from India...', lng: 78.9, lat: 22.5 }
                  ]}
                />
              )}
              <div className="absolute bottom-5 left-5 right-5 flex justify-between items-end pointer-events-none">
                <div className="bg-black/55 backdrop-blur-md p-4 rounded-2xl border border-white/10 text-white">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-2 h-2 bg-cyan-400 rounded-full animate-pulse" />
                    <span className="text-[10px] font-bold uppercase tracking-widest opacity-80">India Radar Status</span>
                  </div>
                  <div className="grid grid-cols-3 gap-4">
                    <div><p className="text-[10px] opacity-60">Live Articles</p><p className="text-lg font-bold font-headline">{headlines.length || trending.length}</p></div>
                    <div><p className="text-[10px] opacity-60">Map Hotspots</p><p className="text-lg font-bold font-headline">{hotspots.length}</p></div>
                    <div><p className="text-[10px] opacity-60">Refresh</p><p className="text-lg font-bold font-headline text-cyan-400">45s</p></div>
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

            {/* RIGHT: Live Feed Panel */}
            <div className="col-span-5 bg-surface overflow-y-auto px-5 py-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-lg font-bold text-on-surface font-headline">Live News Feed</h2>
                  <p className="text-[10px] text-on-surface-variant mt-0.5 uppercase tracking-widest font-semibold">
                    {displayCards.length} articles · ↓ By Viral Score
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
                  <p className="text-xs mt-1 text-on-surface-variant/70">Configure VITE_GNEWS_API_KEY in .env</p>
                  <button onClick={handleRefresh} className="mt-4 text-xs font-bold text-primary border border-primary/30 px-4 py-2 rounded-xl hover:bg-primary/5">
                    Retry
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {displayCards.slice(0, 10).map((card, i) => renderCard(card, i, false))}
                </div>
              )}
            </div>
          </div>
        </div>
      </>
    </SharedLayout>
  )
}
