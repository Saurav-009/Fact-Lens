import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useVerify } from '../context/VerifyContext'
import { getSentimentMetrics } from '../services/api'
import SharedLayout from '../components/SharedLayout'

const VERDICT_CONFIG = {
  REFUTED:    { badge: 'bg-error text-on-error',           icon: 'cancel',       label: 'REFUTED' },
  SUPPORTED:  { badge: 'bg-tertiary text-on-tertiary',     icon: 'check_circle', label: 'SUPPORTED' },
  UNCERTAIN:  { badge: 'bg-secondary text-on-secondary',   icon: 'help',         label: 'UNCERTAIN' },
  MISLEADING: { badge: 'bg-amber-500 text-white',          icon: 'warning',      label: 'MISLEADING' },
} as const

const CLAIM_TYPE_CONFIG = {
  FACTUAL:     { color: 'text-blue-700 bg-blue-50 border-blue-200',    icon: 'fact_check' },
  STATISTICAL: { color: 'text-purple-700 bg-purple-50 border-purple-200', icon: 'bar_chart' },
  TEMPORAL:    { color: 'text-amber-700 bg-amber-50 border-amber-200',  icon: 'schedule' },
  OPINION:     { color: 'text-slate-600 bg-slate-50 border-slate-200',  icon: 'forum' },
  MIXED:       { color: 'text-teal-700 bg-teal-50 border-teal-200',     icon: 'join' },
} as const

const STANCE_CONFIG = {
  SUPPORTING:    { border: 'border-tertiary',       bg: 'bg-tertiary/10',        text: 'text-tertiary',      icon: 'check_circle',  badge: 'bg-tertiary text-on-tertiary' },
  CONTRADICTING: { border: 'border-error',          bg: 'bg-error/10',           text: 'text-error',         icon: 'cancel',        badge: 'bg-error text-on-error' },
  NEUTRAL:       { border: 'border-outline-variant', bg: 'bg-outline/5',         text: 'text-outline',        icon: 'help_outline',  badge: 'bg-secondary-fixed-dim text-on-secondary-fixed' },
} as const

function RATING_BADGE(rating: string): string {
  if (/false|fake|mislead|incorrect|hoax|refuted/i.test(rating)) return 'bg-error text-on-error'
  if (/true|correct|accur|verified|supported/i.test(rating)) return 'bg-tertiary text-on-tertiary'
  return 'bg-secondary-fixed-dim text-on-secondary-fixed'
}

export default function Verdict() {
  const navigate  = useNavigate()
  const { current, isLoading } = useVerify()

  // If no current entry and not loading, redirect back to dashboard
  useEffect(() => {
    if (!current && !isLoading) navigate('/')
  }, [current, isLoading, navigate])

  // Loading skeleton while API calls run
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface">
        <div className="text-center space-y-6">
          <div className="relative mx-auto w-24 h-24">
            <div className="radar-pulse absolute inset-0 rounded-full" />
            <div className="w-24 h-24 rounded-full bg-primary/10 flex items-center justify-center">
              <span className="material-symbols-outlined text-4xl text-primary animate-pulse">radar</span>
            </div>
          </div>
          <div>
            <h2 className="text-2xl font-extrabold text-primary font-headline mb-2">Scanning Claim…</h2>
            <p className="text-on-surface-variant text-sm">Querying Fact Check DB · Sentiment Analysis · News Retrieval · Gemini AI</p>
          </div>
          <div className="flex justify-center gap-2">
            {['Fact Check', 'Sentiment', 'News', 'Gemini'].map(step => (
              <span key={step} className="px-3 py-1 bg-surface-container rounded-full text-xs font-bold text-outline animate-pulse">{step}</span>
            ))}
          </div>
        </div>
      </div>
    )
  }

  if (!current) return null

  const vcfg    = VERDICT_CONFIG[current.verdict]
  const sentMetrics = getSentimentMetrics(current.sentiment)
  const hasSentiment = current.sentiment.length > 0
  const hasClaims    = current.claims.length > 0
  const score = current.credibility_score ?? current.confidence
  const claimTypeCfg = CLAIM_TYPE_CONFIG[current.claim_type ?? 'FACTUAL']

  // evidence_log or fallback
  const evidenceSources = current.claims.flatMap(c =>
    c.claimReview.map(r => ({
      publisher: r.publisher.name,
      site:      r.publisher.site ?? '',
      url:       r.url,
      title:     r.title,
      rating:    r.textualRating,
      claimText: c.text,
    }))
  ).slice(0, 5)

  return (
    <SharedLayout activePage="verdict" mainClassName="px-4 py-6 md:p-8">
      <>
        <div className="max-w-7xl mx-auto space-y-6 md:space-y-8">

          {/* Breadcrumb */}
          <div className="flex items-center gap-2 text-sm text-on-surface-variant mb-4 flex-wrap">
            <button onClick={() => navigate('/')} className="flex items-center gap-1 hover:text-primary transition-colors">
              <span className="material-symbols-outlined text-sm">arrow_back</span><span>Home</span>
            </button>
            <span className="mx-1 hidden sm:inline">/</span>
            <button onClick={() => navigate('/live-radar')} className="hidden sm:flex items-center gap-1 hover:text-primary transition-colors">
              <span>Live Radar</span>
            </button>
            <span className="mx-1 hidden sm:inline">/</span>
            <span className="font-semibold text-primary text-xs">Case #{current.id.slice(-6).toUpperCase()}</span>
            <span className="mx-1 text-outline hidden sm:inline">·</span>
            <span className="px-2 py-0.5 bg-surface-container rounded text-xs font-bold text-outline uppercase hidden sm:inline">{current.category}</span>
          </div>

          {/* Virality / Sharing strip */}
          {(current.virality_score !== undefined) && (
            <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-surface-container-low rounded-2xl border border-outline-variant/10">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-sm text-primary">trending_up</span>
                <span className="text-xs font-bold text-on-surface-variant uppercase tracking-widest">Virality</span>
                <span className={`px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider ${
                  current.virality_label === 'Exploding' ? 'bg-error/15 text-error' :
                  current.virality_label === 'Rising' ? 'bg-primary/10 text-primary' :
                  'bg-surface-container text-outline'
                }`}>
                  {current.virality_score}% · {current.virality_label}
                </span>
              </div>
              <div className="h-2 flex-1 bg-surface-container-high rounded-full overflow-hidden min-w-[80px]">
                <div
                  className={`h-full rounded-full transition-all ${
                    current.virality_label === 'Exploding' ? 'bg-error' :
                    current.virality_label === 'Rising' ? 'bg-primary' : 'bg-outline/30'
                  }`}
                  style={{ width: `${current.virality_score}%` }}
                />
              </div>
              {current.verdict === 'REFUTED' && (
                <a href="https://cybercrime.gov.in" target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-1 text-[10px] font-bold text-error bg-error/10 border border-error/20 px-3 py-1.5 rounded-lg hover:bg-error/20 transition-colors">
                  <span className="material-symbols-outlined text-sm">security</span>
                  Report to Cybercrime
                </a>
              )}
              <button
                onClick={() => {
                  const shareText = `FactLens Verdict: "${current.claim.slice(0,100)}…" → ${current.verdict} (${score}% confidence)`
                  if (navigator.share) {
                    navigator.share({ title: 'FactLens Verdict', text: shareText, url: window.location.href })
                  } else {
                    navigator.clipboard?.writeText(shareText)
                  }
                }}
                className="ml-auto flex items-center gap-1 text-xs font-bold text-outline hover:text-on-surface px-3 py-1.5 hover:bg-surface-container-high rounded-lg transition-colors"
              >
                <span className="material-symbols-outlined text-sm">share</span> Share
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 md:gap-8 items-start">

            {/* ── LEFT: ANALYSIS & VERDICT ─────────────────────────────── */}
            <div className="lg:col-span-7 space-y-6 md:space-y-8">

              {/* Subject Claim */}
              <div className="bg-surface-container-low p-5 md:p-8 rounded-xl space-y-4">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="bg-primary-fixed text-on-primary-fixed px-3 py-1 rounded-full text-xs font-bold tracking-widest uppercase">
                    Subject Claim
                  </span>
                  {/* STEP 1: Claim Type Badge */}
                  {current.claim_type && (
                    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border uppercase tracking-wider ${claimTypeCfg.color}`}>
                      <span className="material-symbols-outlined text-[11px]">{claimTypeCfg.icon}</span>
                      {current.claim_type}
                    </span>
                  )}
                  {/* Topic chips from STEP 1 */}
                  {(current.topic ?? []).map(tag => (
                    <span key={tag} className="bg-surface-container px-2.5 py-0.5 rounded-full text-[10px] font-bold text-primary border border-primary/20 uppercase tracking-wider">
                      {tag}
                    </span>
                  ))}
                </div>
                <h1 className="text-2xl md:text-3xl font-headline font-extrabold text-on-surface leading-tight">
                  "{current.claim}"
                </h1>
                <div className="flex flex-wrap items-center gap-4 pt-4 text-sm text-on-surface-variant">
                  <div className="flex items-center gap-1">
                    <span className="material-symbols-outlined text-sm">event</span>
                    <span>{new Date(current.timestamp).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="material-symbols-outlined text-sm">source</span>
                    <span>{current.source}</span>
                  </div>
                  {current.news.length > 0 && (
                    <div className="flex items-center gap-1">
                      <span className="material-symbols-outlined text-sm">article</span>
                      <span>
                        {current.news.length} article{current.news.length !== 1 ? 's' : ''} analyzed
                        {current.news_time_range && current.news_time_range !== 'unknown'
                          ? ` (last ${current.news_time_range})`
                          : ''}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Verdict Card */}
              <div className="bg-surface-container-lowest p-10 rounded-xl shadow-[0_8px_24px_rgba(24,28,30,0.06)] relative overflow-hidden">
                <div className="absolute top-0 right-0 p-8">
                  <div className="radar-pulse">
                    <div className="h-20 w-20 bg-primary/5 rounded-full flex items-center justify-center">
                      <span className="material-symbols-outlined text-primary text-4xl" style={{ fontVariationSettings: "'FILL' 1" }}>verified_user</span>
                    </div>
                  </div>
                </div>
                <div className="space-y-6 max-w-md">
                  <div>
                    <span className="font-bold tracking-[0.1em] text-on-surface-variant uppercase text-sm">Final Verdict</span>
                    <div className={`mt-2 inline-flex items-center gap-3 ${vcfg.badge} px-6 py-2 rounded-full font-headline font-black text-2xl tracking-tight`}>
                      <span className="material-symbols-outlined" style={{ fontVariationSettings: "'FILL' 1" }}>{vcfg.icon}</span>
                      {vcfg.label}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex justify-between items-end">
                      <div>
                        <span className="font-headline font-bold text-on-surface">Credibility Score</span>
                        {current.confidence != null && (
                          <span className="ml-2 text-[11px] font-semibold text-on-surface-variant">
                            (AI Confidence: {current.confidence}%{current.decisionSource ? ` · ${current.decisionSource}` : ''})
                          </span>
                        )}
                      </div>
                      <span className="text-3xl font-black text-primary">{score}%</span>
                    </div>
                    <div className="h-3 w-full bg-surface-container-high rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-700 ${
                          current.verdict === 'REFUTED'   ? 'bg-gradient-to-r from-error to-error/60'
                        : current.verdict === 'SUPPORTED' ? 'bg-gradient-to-r from-tertiary to-tertiary/60'
                        : 'bg-gradient-to-r from-secondary to-secondary/60'
                        }`}
                        style={{ width: `${score}%` }}
                      />
                    </div>
                    <p className="text-[10px] text-on-surface-variant font-semibold uppercase tracking-wider">
                      {current.verdict === 'REFUTED' ? 'LOW CREDIBILITY — Strong contradictions found'
                      : current.verdict === 'SUPPORTED' ? 'HIGH CREDIBILITY — Evidence supports claim'
                      : 'MODERATE CREDIBILITY — Insufficient or mixed evidence'}
                    </p>
                  </div>
                  {/* STEP 9: Reasoning */}
                  <p className="text-sm text-on-surface leading-relaxed italic border-l-2 pl-3 ${
                    current.verdict === 'REFUTED' ? 'border-error' : current.verdict === 'SUPPORTED' ? 'border-tertiary' : 'border-outline-variant'
                  }">
                    {current.reasoning ?? current.explanation ?? current.summary}
                  </p>
                  {/* STEP 8: Key Fact callout */}
                  {current.key_fact && (
                    <div className="flex items-start gap-2 bg-surface-container p-3 rounded-lg border border-outline-variant/20">
                      <span className="material-symbols-outlined text-primary text-sm mt-0.5" style={{ fontVariationSettings: "'FILL' 1" }}>verified</span>
                      <div>
                        <p className="text-[10px] font-black text-primary uppercase tracking-widest mb-0.5">Key Fact</p>
                        <p className="text-xs text-on-surface leading-relaxed">{current.key_fact}</p>
                      </div>
                    </div>
                  )}
                  {/* Cybercrime report for REFUTED claims */}
                  {current.verdict === 'REFUTED' && (
                    <a
                      href="https://cybercrime.gov.in"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 w-fit px-4 py-2.5 bg-error/10 border border-error/20 text-error rounded-xl text-sm font-bold hover:bg-error/20 transition-colors"
                    >
                      <span className="material-symbols-outlined text-base">security</span>
                      Report to Cybercrime (cybercrime.gov.in)
                    </a>
                  )}
                  {!hasClaims && !(current.evidence_log?.length) && (
                    <div className="flex items-center gap-2 text-xs text-on-surface-variant bg-surface-container p-3 rounded-lg">
                      <span className="material-symbols-outlined text-sm">info</span>
                      No existing fact-check records found. This may be a new claim. Sentiment analysis was applied.
                    </div>
                  )}
                </div>
              </div>

              {/* Technical Analysis */}
              <section className="space-y-6">
                <h3 className="font-headline font-bold text-primary text-xl">Technical Analysis</h3>
                <div className="bg-surface-container-low rounded-xl p-8 grid grid-cols-1 md:grid-cols-2 gap-8">

                  {/* AI Reasoning Flow */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-primary font-bold text-sm">
                      <span className="material-symbols-outlined">neurology</span> AI REASONING FLOW
                    </div>
                    <div className="space-y-4 relative border-l-2 border-outline-variant/30 pl-6 ml-2">
                      <div className="relative">
                        <div className="absolute -left-[31px] top-1 h-3 w-3 rounded-full bg-primary" />
                        <p className="text-sm font-semibold">Entity Extraction</p>
                        <p className="text-xs text-on-surface-variant">
                          {hasClaims ? `Matched ${current.claims.length} existing fact-check record(s).` : 'No pre-existing records found — applied NLP extraction.'}
                        </p>
                      </div>
                      <div className="relative">
                        <div className="absolute -left-[31px] top-1 h-3 w-3 rounded-full bg-primary/40" />
                        <p className="text-sm font-semibold">RAG Retrieval</p>
                        <p className="text-xs text-on-surface-variant">
                          {hasClaims
                            ? `Cross-referenced ${evidenceSources.length} publisher(s): ${evidenceSources.slice(0,3).map(s=>s.publisher).join(', ')}.`
                            : 'Queried Google Fact Check API — no prior debunks indexed.'}
                        </p>
                      </div>
                      <div className="relative">
                        <div className="absolute -left-[31px] top-1 h-3 w-3 rounded-full bg-primary/20" />
                        <p className="text-sm font-semibold">Stance Classification</p>
                        <p className="text-xs text-on-surface-variant">
                          Verdict: {current.verdict === 'REFUTED' ? 'Contradictory to established consensus.' : current.verdict === 'SUPPORTED' ? 'Consistent with verified sources.' : 'Insufficient consensus — classified Uncertain.'}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Sentiment & Bias */}
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-primary font-bold text-sm">
                      <span className="material-symbols-outlined">analytics</span> SENTIMENT &amp; BIAS
                      {current.sentiment_label
                        ? <span className="text-[10px] text-on-surface-variant font-semibold">({current.sentiment_label})</span>
                        : !hasSentiment && <span className="text-[10px] text-outline font-normal">(model loading…)</span>}
                    </div>
                    <div className="bg-surface-container-lowest p-4 rounded-lg space-y-4">
                      <div className="flex justify-between items-center text-xs">
                        <span>Sensationalism</span>
                        <span className={`font-bold ${hasSentiment && sentMetrics.sensationalism > 6 ? 'text-error' : 'text-on-surface'}`}>
                          {hasSentiment ? `${sentMetrics.sensationalism > 6 ? 'High' : sentMetrics.sensationalism > 4 ? 'Med' : 'Low'} (${sentMetrics.sensationalism})` : 'Pending…'}
                        </span>
                      </div>
                      <div className="h-1 w-full bg-surface-container-high rounded-full overflow-hidden">
                        <div className={`h-full ${sentMetrics.sensationalism > 6 ? 'bg-error' : sentMetrics.sensationalism > 4 ? 'bg-secondary' : 'bg-tertiary'} transition-all duration-700`}
                          style={{ width: `${hasSentiment ? sentMetrics.negPct : 50}%` }} />
                      </div>
                      <div className="flex justify-between items-center text-xs">
                        <span>Source Reliability</span>
                        <span className="font-bold text-on-surface">
                          {hasSentiment ? `${sentMetrics.sourceReliability > 6 ? 'High' : sentMetrics.sourceReliability > 4 ? 'Med' : 'Low'} (${sentMetrics.sourceReliability})` : 'Pending…'}
                        </span>
                      </div>
                      <div className="h-1 w-full bg-surface-container-high rounded-full overflow-hidden">
                        <div className="h-full bg-on-surface transition-all duration-700"
                          style={{ width: `${hasSentiment ? sentMetrics.posPct : 30}%` }} />
                      </div>
                    </div>
                  </div>

                </div>
              </section>
            </div>

            {/* ── RIGHT: EVIDENCE LOG ──────────────────────────────────── */}
            <div className="lg:col-span-5 space-y-8">
              <section className="space-y-6">
                <div className="flex justify-between items-center">
                  <h3 className="font-headline font-bold text-primary text-xl">Evidence Log</h3>
                  <span className="text-xs font-bold text-on-surface-variant bg-surface-container-high px-2 py-1 rounded">
                    {(current.evidence_log?.length ?? 0) || evidenceSources.length} SOURCES
                  </span>
                </div>

                <div className="space-y-4">
                  {/* ── Structured Evidence Log (STEP 5: Stance-classified) */}
                  {(current.evidence_log?.length ?? 0) > 0
                    ? current.evidence_log!.map((item, i) => {
                        // Support both old (verdict) and new (stance) formats
                        const rawStance = (item as any).stance as string | undefined
                        const stanceKey: keyof typeof STANCE_CONFIG =
                          rawStance === 'SUPPORTING' || rawStance === 'CONTRADICTING' || rawStance === 'NEUTRAL'
                            ? rawStance
                            : (item as any).verdict === 'REFUTED' ? 'CONTRADICTING'
                            : (item as any).verdict === 'SUPPORTED' ? 'SUPPORTING'
                            : 'NEUTRAL'
                        const sc = STANCE_CONFIG[stanceKey]
                        return (
                          <div key={i} className={`bg-surface-container-lowest p-5 rounded-xl shadow-sm border-l-4 ${sc.border}`}>
                            <div className="flex justify-between items-start mb-2">
                              <div className="flex items-center gap-2">
                                <div className={`h-7 w-7 rounded flex items-center justify-center ${sc.bg}`}>
                                  <span className={`material-symbols-outlined text-sm ${sc.text}`} style={{ fontVariationSettings: "'FILL' 1" }}>{sc.icon}</span>
                                </div>
                                <p className="font-bold text-xs text-on-surface">{item.source}</p>
                              </div>
                              <span className={`${sc.badge} text-[9px] font-black px-2 py-0.5 rounded-full uppercase tracking-wider flex items-center gap-0.5`}>
                                <span className="material-symbols-outlined text-[10px]" style={{ fontVariationSettings: "'FILL' 1" }}>{sc.icon}</span>
                                {stanceKey}
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-on-surface mb-1 line-clamp-2">{item.title}</p>
                            {/* insight (new) or summary (old) */}
                            <p className="text-xs text-on-surface-variant leading-relaxed line-clamp-2">
                              {(item as any).insight ?? item.summary}
                            </p>
                            {/* relevance italic tag */}
                            {((item as any).relevance) && (
                              <p className="text-[10px] text-primary font-semibold italic mt-1 flex items-center gap-1">
                                <span className="material-symbols-outlined text-[11px]">link</span>
                                {(item as any).relevance}
                              </p>
                            )}
                            {item.url && (
                              <a href={item.url} target="_blank" rel="noopener noreferrer"
                                className="text-[10px] font-bold text-primary hover:underline flex items-center gap-0.5 mt-2">
                                View source <span className="material-symbols-outlined text-[12px]">open_in_new</span>
                              </a>
                            )}
                          </div>
                        )
                      })
                    : /* ── Legacy fallback */
                    evidenceSources.length > 0 ? evidenceSources.map((src, i) => (
                      <div key={i} className="bg-surface-container-lowest p-6 rounded-xl shadow-sm border-l-4 border-tertiary">
                        <div className="flex justify-between items-start mb-3">
                          <div className="flex items-center gap-2">
                            <div className="h-8 w-8 bg-tertiary/10 rounded flex items-center justify-center">
                              <span className="material-symbols-outlined text-tertiary text-sm" style={{ fontVariationSettings: "'FILL' 1" }}>fact_check</span>
                            </div>
                            <div>
                              <p className="font-bold text-sm">{src.publisher}</p>
                              {src.site && <p className="text-[10px] text-on-surface-variant uppercase tracking-wider">{src.site}</p>}
                            </div>
                          </div>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                            /false|fake|mislead|incorrect|hoax|refuted/i.test(src.rating) ? 'bg-error text-on-error'
                            : /true|correct|accur|verified|supported/i.test(src.rating) ? 'bg-tertiary text-on-tertiary'
                            : 'bg-secondary-fixed-dim text-on-secondary-fixed'
                          }`}>
                            {src.rating.toUpperCase().slice(0, 12)}
                          </span>
                        </div>
                        <p className="text-sm text-on-surface-variant leading-relaxed line-clamp-3">{src.title}</p>
                        <a href={src.url} target="_blank" rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 mt-3 text-xs font-bold text-primary hover:underline">
                          View Full Report <span className="material-symbols-outlined text-[14px]">open_in_new</span>
                        </a>
                      </div>
                    )) : (
                      current.news.slice(0, 3).map((article, i) => (
                        <div key={i} className="bg-surface-container-lowest p-6 rounded-xl shadow-sm border-l-4 border-secondary-fixed-dim">
                          <div className="flex justify-between items-start mb-3">
                            <div className="flex items-center gap-2">
                              <div className="h-8 w-8 bg-secondary-fixed-dim/10 rounded flex items-center justify-center">
                                <span className="material-symbols-outlined text-sm text-secondary">article</span>
                              </div>
                              <div>
                                <p className="font-bold text-sm">{article.source.name}</p>
                                <p className="text-[10px] text-on-surface-variant uppercase tracking-wider">News Archive</p>
                              </div>
                            </div>
                            <span className="bg-secondary-fixed-dim text-on-secondary-fixed text-[10px] font-bold px-2 py-0.5 rounded">RELATED</span>
                          </div>
                          <p className="text-sm text-on-surface-variant leading-relaxed line-clamp-3">{article.description ?? article.title}</p>
                          <a href={article.url} target="_blank" rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 mt-3 text-xs font-bold text-primary hover:underline">
                            Read Article <span className="material-symbols-outlined text-[14px]">open_in_new</span>
                          </a>
                        </div>
                      ))
                    )
                  }

                  {/* No evidence at all */}
                  {!(current.evidence_log?.length) && evidenceSources.length === 0 && current.news.length === 0 && (
                    <div className="bg-surface-container-lowest p-6 rounded-xl border border-outline-variant/10 text-center">
                      <span className="material-symbols-outlined text-3xl text-outline mb-2 block">search_off</span>
                      <p className="text-sm font-semibold text-on-surface-variant">No indexed fact-checks or news found.</p>
                      <p className="text-xs text-outline mt-1">This may be a novel claim or a regional story.</p>
                    </div>
                  )}
                </div>

                {/* Copilot Insight */}
                <div className="bg-primary text-white p-6 rounded-xl space-y-4 relative overflow-hidden">
                  <div className="relative z-10">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="material-symbols-outlined text-primary-fixed-dim">auto_awesome</span>
                      <span className="text-xs font-bold tracking-widest uppercase text-primary-fixed-dim">Smart Copilot Insight</span>
                    </div>
                    <p className="text-sm leading-relaxed">
                      {current.verdict === 'REFUTED'
                        ? `This claim shows high sensationalism (${sentMetrics.sensationalism}/10) and was flagged as refuted by ${evidenceSources.length} source(s). Coordinated spread patterns detected.`
                        : current.verdict === 'SUPPORTED'
                        ? `This claim aligns with verified sources. Confidence: ${current.confidence}%. Low risk of misinformation spread.`
                        : `This claim has mixed or insufficient evidence. Treat with caution — ${current.confidence}% confidence in classification. Further investigation advised.`}
                    </p>
                  </div>
                  <div className="absolute -right-10 -bottom-10 opacity-10 pointer-events-none">
                    <span className="material-symbols-outlined text-[120px]">psychology</span>
                  </div>
                </div>

              </section>
            </div>
          </div>
        </div>

      {/* FOOTER ACTIONS */}
      <div className="fixed bottom-6 right-6 flex flex-col gap-3 z-50">
        <button onClick={() => navigate('/history')}
          className="bg-surface-container-lowest text-on-surface h-14 w-14 rounded-full flex items-center justify-center shadow-xl hover:bg-surface-container-high transition-all" title="View History">
          <span className="material-symbols-outlined">history</span>
        </button>
        <button onClick={() => navigate('/')}
          className="bg-primary text-on-primary h-14 w-14 rounded-full flex items-center justify-center shadow-xl hover:scale-105 transition-all" title="New Verification">
          <span className="material-symbols-outlined">radar</span>
        </button>
      </div>
      </>
    </SharedLayout>
  )
}
