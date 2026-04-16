import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useVerify } from '../context/VerifyContext'
import {
  fetchTrendingIndiaTopics, ratingToVerdict,
  factCheckQuery, analyzeSentiment, fetchRelatedNews,
  detectCategory,
} from '../services/api'
import { runFactEngine } from '../services/factEngine'
import type { FactCheckClaim } from '../services/api'
import type { VerificationEntry } from '../context/VerifyContext'
import SharedLayout from '../components/SharedLayout'
import IndiaMap from '../components/IndiaMap'
import type { MapHotspot } from '../components/IndiaMap'

// Geographic hotspots — [lng, lat] WGS-84 coordinates for each Indian state.
const MAP_HOTSPOTS: MapHotspot[] = [
  { label: 'J&K / Ladakh',      colorHex: '#ba1a1a', pingClass: 'bg-error',     lng: 76.5,  lat: 34.0,  claim: 'Deepfake border skirmish video viral on WhatsApp' },
  { label: 'Delhi NCR',         colorHex: '#ba1a1a', pingClass: 'bg-error',     lng: 77.1,  lat: 28.6,  claim: 'AI-generated PM Modi announcement spreading on X' },
  { label: 'Rajasthan',         colorHex: '#004d64', pingClass: 'bg-primary',   lng: 74.0,  lat: 26.5,  claim: 'Fabricated water crisis report circulates on Telegram' },
  { label: 'Uttar Pradesh',     colorHex: '#ba1a1a', pingClass: 'bg-error',     lng: 80.9,  lat: 26.8,  claim: 'Manipulated election results graphic viral on Instagram' },
  { label: 'Bihar',             colorHex: '#526167', pingClass: 'bg-secondary', lng: 85.3,  lat: 25.6,  claim: 'Cyclone damage figures inflated 10× in viral posts' },
  { label: 'West Bengal',       colorHex: '#ba1a1a', pingClass: 'bg-error',     lng: 87.8,  lat: 23.0,  claim: 'Health mis-info storm hits Bengal channels on WhatsApp' },
  { label: 'North-East India',  colorHex: '#526167', pingClass: 'bg-secondary', lng: 93.0,  lat: 26.2,  claim: 'Ethnic tension rumours spreading in NE states via Telegram' },
  { label: 'Madhya Pradesh',    colorHex: '#526167', pingClass: 'bg-secondary', lng: 78.6,  lat: 22.9,  claim: 'Old political video misrepresented as current rally' },
  { label: 'Maharashtra',       colorHex: '#004d64', pingClass: 'bg-primary',   lng: 75.7,  lat: 19.7,  claim: 'Fake dengue cure spreading via WhatsApp across Maharashtra' },
  { label: 'Karnataka',         colorHex: '#ba1a1a', pingClass: 'bg-error',     lng: 75.7,  lat: 15.3,  claim: 'False tax relief claim deepfake video spreading on X' },
  { label: 'Andhra / Telangana',colorHex: '#004d64', pingClass: 'bg-primary',   lng: 79.7,  lat: 17.4,  claim: 'Fabricated GDP collapse story circulates on Telegram' },
  { label: 'Tamil Nadu',        colorHex: '#526167', pingClass: 'bg-secondary', lng: 78.7,  lat: 11.1,  claim: 'Old Delhi flood video relabelled as 2024 Chennai flooding' },
  { label: 'Kerala',            colorHex: '#004d64', pingClass: 'bg-primary',   lng: 76.3,  lat:  9.9,  claim: 'Fake govt health advisory circulating on WhatsApp' },
  { label: 'Gujarat',           colorHex: '#526167', pingClass: 'bg-secondary', lng: 71.8,  lat: 22.3,  claim: 'Financial scam rumours targeting UPI users in Gujarat' },
]

const PLATFORM_FILTERS = ['All Platforms', 'X (Twitter)', 'WhatsApp', 'Instagram', 'Telegram', 'Web Portal']

const VERDICT_STYLE = {
  REFUTED:   { cls: 'bg-error text-on-error',                       icon: 'cancel' },
  SUPPORTED: { cls: 'bg-tertiary text-on-tertiary',                  icon: 'check_circle' },
  UNCERTAIN: { cls: 'bg-secondary-fixed-dim text-on-secondary-fixed', icon: 'help' },
  MISLEADING:{ cls: 'bg-amber-500 text-white',                       icon: 'warning' },
}

// Returns a deterministic number 0–9999 from text (used as impressions value)
function rawImpressionsNum(text: string, seed = 0): number {
  let h = seed
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0
  return 500 + Math.abs(h % 9500) // range: 500 – 10000K
}

function formatImpressions(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}M`
  return `${n}K`
}

function stableScore(text: string, base = 40, range = 55) {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0
  return base + Math.abs(h % range)
}

// Build a card list, optionally with a seed offset so refresh changes order
function buildCards(
  trending: FactCheckClaim[],
  shuffleSeed: number
): {
  claim: FactCheckClaim
  headline: string
  platform: string
  publisher: string
  verdict: 'REFUTED' | 'SUPPORTED' | 'UNCERTAIN'
  viralScore: number
  impressionsNum: number
  impressions: string
  confidence: number
}[] {
  const platforms = ['WhatsApp', 'X (Twitter)', 'Instagram', 'Telegram', 'Web Portal']
  return trending.map((c, i) => {
    const firstReview = c.claimReview[0]
    const verdict = firstReview ? ratingToVerdict(firstReview.textualRating) : 'UNCERTAIN' as const
    const impressionsNum = rawImpressionsNum(c.text, shuffleSeed + i * 7)
    // confidence: derive a stable 0–100 number from impressions
    const confidence = 40 + Math.abs(rawImpressionsNum(c.text, shuffleSeed + 13) % 55)
    return {
      claim: c,
      headline: c.text,
      platform: platforms[(i + shuffleSeed) % platforms.length],
      publisher: firstReview?.publisher.name ?? 'Online',
      verdict,
      viralScore: stableScore(c.text),
      impressionsNum,
      impressions: formatImpressions(impressionsNum),
      confidence,
    }
  })
}

export default function LiveRadar() {
  const navigate  = useNavigate()
  const { setLoading, setCurrent, isLoading } = useVerify()
  const [trending, setTrending]     = useState<FactCheckClaim[]>([])
  const [loadingFeed, setLoadingFeed] = useState(true)
  const [copilotOpen, setCopilotOpen] = useState(true)
  const [platform, setPlatform]     = useState('All Platforms')
  const [verifyingIdx, setVerifyingIdx] = useState<number | null>(null)
  const [now, setNow]               = useState(new Date())
  // shuffleSeed changes on each refresh to produce different impression-based ordering
  const [shuffleSeed, setShuffleSeed] = useState(0)

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    setLoadingFeed(true)
    fetchTrendingIndiaTopics()
      .then(setTrending)
      .finally(() => setLoadingFeed(false))
  }, [])

  // Refresh: fetch new data AND give new seed so sort order changes
  const handleRefresh = useCallback(() => {
    setLoadingFeed(true)
    setShuffleSeed(s => s + Date.now() % 1000) // new seed each refresh
    fetchTrendingIndiaTopics()
      .then(setTrending)
      .finally(() => setLoadingFeed(false))
  }, [])

  // Build and sort cards by impressions (high → low) — changes on each refresh
  const allCards = buildCards(trending, shuffleSeed)
    .sort((a, b) => b.impressionsNum - a.impressionsNum)

  const filteredCards = platform === 'All Platforms'
    ? allCards
    : allCards.filter(c => c.platform === platform)

  const refutedCount = allCards.filter(c => c.verdict === 'REFUTED').length

  // Verify a trending claim and navigate to Verdict page
  const handleVerifyClaim = async (card: typeof allCards[0], idx: number) => {
    setVerifyingIdx(idx)
    setLoading(true)
    try {
      const text = card.headline
      const [fcRes, sentRes, newsRes] = await Promise.all([
        factCheckQuery(text),
        analyzeSentiment(text),
        fetchRelatedNews(text),
      ])
      const claims  = fcRes.claims ?? []
      const structured = runFactEngine(text, claims, newsRes, sentRes)
      const entry: VerificationEntry = {
        id: `vcr-${Date.now()}`,
        claim: text.length > 200 ? text.slice(0, 200) + '\u2026' : text,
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
        sentiment: sentRes,
        news: newsRes,
        category: detectCategory(text),
        source: card.platform,
        timestamp: new Date().toISOString(),
      }
      setCurrent(entry)
      navigate('/verdict')
    } finally {
      setLoading(false)
      setVerifyingIdx(null)
    }
  }

  return (
    <SharedLayout activePage="live-radar" mainClassName="p-0">
      <>
        {/* ══════════════════════════════════════════════════════
            MOBILE LAYOUT  (< md breakpoint)
            Full-screen vertical feed matching Stitch "Viral Radar Feed" design
        ══════════════════════════════════════════════════════ */}
        <div className="block md:hidden min-h-screen bg-surface">

          {/* Mobile hero header */}
          <div className="px-4 pt-4 pb-3 bg-surface-container-low border-b border-slate-200/50">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h1 className="text-xl font-extrabold text-primary tracking-tight font-headline">
                  India Mis-info Radar
                </h1>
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

            {/* Live stats strip */}
            <div className="grid grid-cols-3 gap-2 mb-3">
              {[
                { label: 'Active Nodes', value: '248', icon: 'hub' },
                { label: 'Claims/Min', value: '12.4', icon: 'speed' },
                { label: 'Hotspots', value: String(refutedCount + 3), icon: 'location_on', red: true },
              ].map(s => (
                <div key={s.label} className="bg-surface-container-lowest rounded-2xl px-3 py-2.5 text-center border border-outline-variant/10">
                  <span className={`material-symbols-outlined text-sm ${s.red ? 'text-error' : 'text-primary'}`}>{s.icon}</span>
                  <p className={`text-base font-black font-headline ${s.red ? 'text-error' : 'text-on-surface'}`}>{s.value}</p>
                  <p className="text-[9px] text-on-surface-variant uppercase font-semibold tracking-wide">{s.label}</p>
                </div>
              ))}
            </div>

            {/* IST clock */}
            <div className="flex items-center gap-2 px-1">
              <span className="material-symbols-outlined text-xs text-outline">schedule</span>
              <span className="text-xs font-bold text-outline tabular-nums">
                IST {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
              </span>
            </div>
          </div>

          {/* Platform filter chips */}
          <div className="px-4 py-3 flex gap-2 overflow-x-auto no-scrollbar border-b border-slate-100">
            {PLATFORM_FILTERS.map(p => (
              <button
                key={p}
                onClick={() => setPlatform(p)}
                className={`px-3 py-1.5 text-[11px] font-bold rounded-full whitespace-nowrap transition-all flex-shrink-0 ${
                  platform === p
                    ? 'bg-primary text-white shadow-sm'
                    : 'bg-surface-container-high text-on-surface-variant'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          {/* Quick verify search bar */}
          <div className="px-4 py-3">
            <div className="relative">
              <span className="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 text-outline text-sm">radar</span>
              <input
                className="w-full pl-11 pr-4 py-3 rounded-2xl bg-surface-container-lowest border border-outline-variant/15 text-on-surface text-sm placeholder:text-outline/60 focus:ring-2 focus:ring-primary/30 outline-none"
                placeholder="Scan a specific claim or URL…"
                type="text"
                onKeyDown={e => e.key === 'Enter' && navigate('/')}
              />
            </div>
          </div>

          {/* Feed */}
          <div className="px-4 pb-32">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold text-on-surface font-headline">Live Verification Feed</h2>
              <span className="text-[10px] text-on-surface-variant font-semibold uppercase tracking-widest">↓ By Impressions</span>
            </div>

            {loadingFeed ? (
              <div className="space-y-3">
                {[1,2,3,4].map(i => <div key={i} className="h-28 bg-surface-container-low rounded-2xl animate-pulse" />)}
              </div>
            ) : filteredCards.length === 0 ? (
              <div className="text-center py-16 text-on-surface-variant">
                <span className="material-symbols-outlined text-4xl mb-2 block">filter_list_off</span>
                <p className="text-sm font-semibold">No events for this platform.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredCards.slice(0, 10).map((card, i) => {
                  const vs = VERDICT_STYLE[card.verdict] ?? VERDICT_STYLE.UNCERTAIN
                  const showCybercrime = card.verdict === 'REFUTED'
                  const isFeatured = i === 0

                  return (
                    <div
                      key={i}
                      className={`bg-surface-container-lowest rounded-2xl overflow-hidden border transition-all active:scale-[0.99] ${
                        showCybercrime ? 'border-error/30' : isFeatured ? 'border-primary/20 shadow-md' : 'border-outline-variant/10 shadow-sm'
                      }`}
                    >
                      {/* Featured badge on #1 */}
                      {isFeatured && (
                        <div className="bg-gradient-to-r from-primary to-primary-container px-4 py-1.5 flex items-center gap-2">
                          <span className="relative flex h-2 w-2">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                            <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
                          </span>
                          <span className="text-[10px] font-black text-white uppercase tracking-widest">Critical Analysis In Progress</span>
                        </div>
                      )}

                      <div className="p-4">
                        {/* Top: rank + platform + verdict */}
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-black text-outline bg-surface-container rounded-full w-5 h-5 flex items-center justify-center flex-shrink-0">
                              {i + 1}
                            </span>
                            <span className="text-[10px] font-bold text-on-surface-variant truncate max-w-[120px]">
                              {card.platform} · {card.publisher}
                            </span>
                          </div>
                          <span className={`${vs.cls} px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest flex items-center gap-1 flex-shrink-0`}>
                            <span className="material-symbols-outlined text-[10px]" style={{ fontVariationSettings: "'FILL' 1" }}>{vs.icon}</span>
                            {card.verdict}
                          </span>
                        </div>

                        {/* Headline */}
                        <h3 className="text-sm font-bold leading-snug mb-3 font-headline line-clamp-3 text-on-surface">
                          {card.headline}
                        </h3>

                        {/* Stats row */}
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                          <div className="flex gap-4">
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
                              disabled={isLoading && verifyingIdx === i}
                              onClick={() => handleVerifyClaim(card, i)}
                              className="text-[11px] font-bold text-primary border border-primary/30 px-3 py-1.5 rounded-xl hover:bg-primary/5 transition-colors flex items-center gap-1 disabled:opacity-60"
                            >
                              {isLoading && verifyingIdx === i
                                ? <><span className="material-symbols-outlined text-xs animate-spin">sync</span>…</>
                                : <>Verify <span className="material-symbols-outlined text-xs">arrow_forward</span></>}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════
            DESKTOP LAYOUT  (≥ md breakpoint)
            Original map + right panel split
        ══════════════════════════════════════════════════════ */}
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
                LIVE — India Only
              </div>
            </div>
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
          </div>

          {/* Main Canvas */}
          <div className="flex-1 grid grid-cols-12 overflow-hidden">

            {/* LEFT: D3 India Map */}
            <div className="col-span-7 relative bg-[#0a1628] overflow-hidden">
              <div
                className="absolute inset-0 opacity-[0.05] pointer-events-none z-0"
                style={{ backgroundImage: 'radial-gradient(circle, #ffffff 1px, transparent 1px)', backgroundSize: '28px 28px' }}
              />
              <IndiaMap
                hotspots={MAP_HOTSPOTS}
                onHotspotClick={(hotspot) => {
                  // Navigate to verification page for this hotspot's claim
                  window.open(`https://www.google.com/search?q=${encodeURIComponent(hotspot.claim)}`, '_blank', 'noopener,noreferrer')
                }}
              />
              <div className="absolute bottom-5 left-5 right-5 flex justify-between items-end pointer-events-none">
                <div className="bg-black/55 backdrop-blur-md p-4 rounded-2xl border border-white/10 text-white">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-2 h-2 bg-cyan-400 rounded-full animate-pulse" />
                    <span className="text-[10px] font-bold uppercase tracking-widest opacity-80">India Radar Status</span>
                  </div>
                  <div className="grid grid-cols-3 gap-4">
                    <div><p className="text-[10px] opacity-60">Active Nodes</p><p className="text-lg font-bold font-headline">248</p></div>
                    <div><p className="text-[10px] opacity-60">Claims/Min</p><p className="text-lg font-bold font-headline">12.4</p></div>
                    <div><p className="text-[10px] opacity-60">Hotspots</p><p className="text-lg font-bold font-headline text-red-400">{refutedCount + 3}</p></div>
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
            <div className="col-span-5 bg-surface overflow-y-auto px-6 py-5">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h2 className="text-lg font-bold text-on-surface font-headline">Live Viral Events</h2>
                  <p className="text-[10px] text-on-surface-variant mt-0.5 uppercase tracking-widest font-semibold">↓ Sorted by Impressions</p>
                </div>
                <button
                  onClick={handleRefresh}
                  disabled={loadingFeed}
                  className="text-xs font-semibold text-primary hover:underline flex items-center gap-1 disabled:opacity-50"
                >
                  <span className={`material-symbols-outlined text-xs ${loadingFeed ? 'animate-spin' : ''}`}>refresh</span>
                  Refresh
                </button>
              </div>

              {loadingFeed ? (
                <div className="space-y-4 mt-5">
                  {[1,2,3,4].map(i => <div key={i} className="h-32 bg-surface-container-low rounded-2xl animate-pulse" />)}
                </div>
              ) : filteredCards.length === 0 ? (
                <div className="text-center py-12 text-on-surface-variant">
                  <span className="material-symbols-outlined text-4xl mb-2 block">filter_list_off</span>
                  <p className="text-sm font-semibold">No events for this platform filter.</p>
                </div>
              ) : (
                <div className="space-y-4 mt-3">
                  {filteredCards.slice(0, 8).map((card, i) => {
                    const vs = VERDICT_STYLE[card.verdict] ?? VERDICT_STYLE.UNCERTAIN
                    const showCybercrime = card.verdict === 'REFUTED'
                    return (
                      <div
                        key={i}
                        className={`bg-surface-container-lowest p-5 rounded-2xl shadow-sm border transition-all hover:-translate-y-0.5 ${
                          showCybercrime ? 'border-error/30' : 'border-outline-variant/10'
                        }`}
                      >
                        <div className="flex justify-between items-start mb-3">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-black text-outline bg-surface-container rounded-full w-5 h-5 flex items-center justify-center">{i + 1}</span>
                            <span className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider">{card.platform} · {card.publisher}</span>
                          </div>
                          <span className={`${vs.cls} px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest flex items-center gap-1`}>
                            <span className="material-symbols-outlined text-[10px]" style={{ fontVariationSettings: "'FILL' 1" }}>{vs.icon}</span>
                            {card.verdict}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold leading-snug mb-3 font-headline line-clamp-2">{card.headline}</h3>
                        <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                          <div className="flex gap-4">
                            <div>
                              <p className="text-[10px] text-on-surface-variant uppercase font-semibold">Impressions</p>
                              <p className="text-sm font-bold text-primary">{card.impressions}</p>
                            </div>
                            <div>
                              <p className="text-[10px] text-on-surface-variant uppercase font-semibold">Viral Score</p>
                              <p className={`text-sm font-bold ${card.viralScore > 70 ? 'text-error' : 'text-primary'}`}>{card.viralScore}%</p>
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1.5">
                            {showCybercrime && (
                              <a href="https://cybercrime.gov.in" target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
                                className="flex items-center gap-1 text-[9px] font-bold text-error bg-error/10 border border-error/20 px-2 py-1 rounded-lg hover:bg-error/20 transition-colors">
                                <span className="material-symbols-outlined text-[10px]" style={{ fontVariationSettings: "'FILL' 1" }}>security</span>
                                Report Cybercrime
                              </a>
                            )}
                            <button
                              disabled={isLoading && verifyingIdx === i}
                              onClick={() => handleVerifyClaim(card, i)}
                              className="text-[10px] font-bold text-primary border border-primary/30 px-3 py-1.5 rounded-lg hover:bg-primary/5 transition-colors flex items-center gap-1 disabled:opacity-60"
                            >
                              {isLoading && verifyingIdx === i
                                ? <><span className="material-symbols-outlined text-xs animate-spin">sync</span>…</>
                                : <>Verify <span className="material-symbols-outlined text-xs">arrow_forward</span></>}
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </>
    </SharedLayout>
  )
}

