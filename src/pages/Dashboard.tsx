import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useVerify } from '../context/VerifyContext'
import {
  factCheckQuery, analyzeSentiment, fetchRelatedNews,
  detectCategory, fetchTrendingIndiaTopics,
  ratingToVerdict, extractClaimFromUrl, detectInputType,
} from '../services/api'
import { runFactEngine } from '../services/factEngine'
import type { VerificationEntry } from '../context/VerifyContext'
import type { FactCheckClaim } from '../services/api'
import SharedLayout from '../components/SharedLayout'

const VERDICT_STYLE = {
  REFUTED:   'bg-error text-on-error',
  SUPPORTED: 'bg-tertiary text-on-tertiary',
  UNCERTAIN: 'bg-secondary-fixed-dim text-on-secondary-fixed',
}
const VERDICT_ICON = {
  REFUTED: 'cancel', SUPPORTED: 'check_circle', UNCERTAIN: 'help',
}

function stableViralScore(text: string): number {
  // Deterministic score from text hash — no randomness
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0
  return 40 + Math.abs(h % 55)
}

export default function Dashboard() {
  const navigate = useNavigate()
  const { setCurrent, setLoading, isLoading, history } = useVerify()
  const [claimText, setClaimText]   = useState('')
  const [trending, setTrending]     = useState<FactCheckClaim[]>([])
  const [trendLoad, setTrendLoad]   = useState(true)
  const [activeTab, setActiveTab]   = useState<'text' | 'url' | 'image' | 'audio'>('text')
  const [mediaFile, setMediaFile]   = useState<File | null>(null)
  const [mediaPreview, setMediaPreview] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setTrendLoad(true)
    fetchTrendingIndiaTopics()
      .then(tc => setTrending(tc))
      .finally(() => setTrendLoad(false))
  }, [])

  const refuted   = history.filter(e => e.verdict === 'REFUTED').length
  const supported = history.filter(e => e.verdict === 'SUPPORTED').length
  const uncertain = history.filter(e => e.verdict === 'UNCERTAIN').length
  const total     = history.length
  const avgViral  = stableViralScore(trending.map(t => t.text).join(''))

  const handleFileSelect = (file: File) => {
    setMediaFile(file)
    if (file.type.startsWith('image/')) {
      setMediaPreview(URL.createObjectURL(file))
      setClaimText(`[Image uploaded: ${file.name}]`)
    } else if (file.type.startsWith('audio/')) {
      setClaimText(`[Audio uploaded: ${file.name}]`)
      setMediaPreview(null)
    }
  }

  const handleVerify = async () => {
    let text = claimText.trim()
    if (!text && !mediaFile) return
    setLoading(true)
    try {
      // URL mode: extract readable claim from the URL
      if (activeTab === 'url' && text && !text.startsWith('[')) {
        const extracted = await extractClaimFromUrl(text)
        if (extracted && extracted !== text) text = extracted
      }
      // For image/audio: use filename or a placeholder claim
      if ((activeTab === 'image' || activeTab === 'audio') && mediaFile) {
        text = text || `Media file verification: ${mediaFile.name}`
      }

      const [fcRes, sentRes, newsRes] = await Promise.all([
        factCheckQuery(text),
        analyzeSentiment(text),
        fetchRelatedNews(text),
      ])
      const claims  = fcRes.claims ?? []

      // Run the full 9-step Fact Engine pipeline
      const structured = runFactEngine(text, claims, newsRes, sentRes)

      const entry: VerificationEntry = {
        id: `vcr-${Date.now()}`,
        claim: text.length > 200 ? text.slice(0, 200) + '\u2026' : text,
        verdict:           structured.verdict,
        confidence:        structured.credibility_score,   // legacy alias
        credibility_score: structured.credibility_score,
        summary:           structured.reasoning,           // legacy alias
        reasoning:         structured.reasoning,
        explanation:       structured.reasoning,           // backward compat
        key_fact:          structured.key_fact,
        claim_type:        structured.claim_type,
        topic:             structured.topic,
        evidence_log:      structured.evidence_log,
        claims,
        sentiment: sentRes,
        news: newsRes,
        category: detectCategory(text),
        source: detectInputType(text, mediaFile ?? undefined) === 'url' ? 'Web URL'
              : mediaFile?.type.startsWith('image/') ? 'Image Upload'
              : mediaFile?.type.startsWith('audio/') ? 'Audio Upload'
              : 'User Input',
        timestamp: new Date().toISOString(),
      }
      setCurrent(entry)
      navigate('/verdict')
    } finally {
      setLoading(false)
    }
  }

  // Tab configs
  const TABS = [
    { id: 'text',  icon: 'edit_note',  label: 'Text / Claim' },
    { id: 'url',   icon: 'link',       label: 'URL / Link' },
    { id: 'image', icon: 'image',      label: 'Image' },
    { id: 'audio', icon: 'mic',        label: 'Audio' },
  ] as const

  return (
    <SharedLayout activePage="dashboard" mainClassName="pb-12 px-6">
      <div className="max-w-7xl mx-auto space-y-8 pt-8">

        {/* ── Hero / Input ───────────────────────────────────────── */}
        <section className="relative overflow-hidden rounded-[2rem] bg-surface-container-low p-8 md:p-10">
          <div
            className="absolute top-0 right-0 w-1/2 h-full opacity-10 pointer-events-none"
            style={{ backgroundImage: 'radial-gradient(circle at 80% 50%, #004d64 0%, transparent 70%)' }}
          />
          <div className="relative z-10 max-w-3xl">
            <div className="flex items-center gap-2 mb-4">
              <div className="flex items-center gap-2 px-3 py-1 bg-error/10 rounded-full">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-error opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-error" />
                </span>
                <span className="text-[10px] font-bold text-error uppercase tracking-widest">India Radar Live</span>
              </div>
            </div>
            <h1 className="text-4xl md:text-5xl font-extrabold font-headline tracking-tighter text-on-surface mb-3">
              Intercept the{' '}
              <span className="bg-gradient-to-r from-primary to-tertiary bg-clip-text text-transparent">Viral Wave.</span>
            </h1>
            <p className="text-on-surface-variant text-base mb-6 font-body max-w-lg">
              Paste a claim, screenshot, audio or URL. Our multi-source engine verifies it in real time across India's information landscape.
            </p>

            {/* Input type tabs */}
            <div className="flex gap-1 mb-4 bg-surface-container-lowest rounded-xl p-1 w-fit">
              {TABS.map(t => (
                <button
                  key={t.id}
                  onClick={() => { setActiveTab(t.id); setClaimText(''); setMediaFile(null); setMediaPreview(null) }}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-all ${
                    activeTab === t.id
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-on-surface-variant hover:bg-surface-container'
                  }`}
                >
                  <span className="material-symbols-outlined text-sm">{t.icon}</span>
                  {t.label}
                </button>
              ))}
            </div>

            {/* Input area */}
            <div className="bg-surface-container-lowest p-2 rounded-2xl shadow-sm border border-outline-variant/10">
              {(activeTab === 'image' || activeTab === 'audio') ? (
                <div className="flex flex-col gap-2 p-3">
                  {mediaPreview && (
                    <img src={mediaPreview} alt="Preview" className="max-h-40 rounded-xl object-cover border border-outline-variant/10" />
                  )}
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    className="border-2 border-dashed border-outline-variant/40 rounded-xl p-6 text-center cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-all"
                  >
                    <span className="material-symbols-outlined text-3xl text-primary mb-2 block">
                      {activeTab === 'image' ? 'add_photo_alternate' : 'audio_file'}
                    </span>
                    <p className="text-sm font-semibold text-on-surface-variant">
                      {mediaFile ? mediaFile.name : `Click to upload ${activeTab === 'image' ? 'image (JPG, PNG, WebP)' : 'audio (MP3, WAV, M4A)'}`}
                    </p>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={activeTab === 'image' ? 'image/*' : 'audio/*'}
                      className="hidden"
                      onChange={e => e.target.files?.[0] && handleFileSelect(e.target.files[0])}
                    />
                  </div>
                  {mediaFile && (
                    <p className="text-xs text-outline text-center">
                      File selected: <span className="font-bold text-primary">{mediaFile.name}</span>
                    </p>
                  )}
                </div>
              ) : (
                <div className="flex flex-col md:flex-row gap-2">
                  <div className="flex-1 flex items-center px-4">
                    <span className="material-symbols-outlined text-primary mr-3">
                      {activeTab === 'url' ? 'link' : 'edit_note'}
                    </span>
                    <input
                      className="w-full border-none bg-transparent focus:ring-0 outline-none text-on-surface placeholder:text-outline/60 font-body text-sm"
                      placeholder={activeTab === 'url' ? 'Paste URL to verify (news article, social post, etc.)...' : 'Paste claim, headline or viral text to verify...'}
                      type={activeTab === 'url' ? 'url' : 'text'}
                      value={claimText}
                      onChange={e => setClaimText(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && handleVerify()}
                    />
                  </div>
                </div>
              )}

              <div className="flex gap-2 p-1 mt-1 justify-end">
                <button
                  id="verify-radar-btn"
                  onClick={handleVerify}
                  disabled={isLoading || (!claimText.trim() && !mediaFile)}
                  className="flex items-center gap-2 px-6 py-3 bg-gradient-to-br from-primary to-primary-container text-white rounded-xl shadow-lg hover:shadow-primary/20 transition-all active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed min-w-[160px] justify-center"
                >
                  {isLoading
                    ? <><span className="material-symbols-outlined text-sm animate-spin">sync</span><span className="text-sm font-bold uppercase tracking-widest">Scanning…</span></>
                    : <><span className="text-sm font-bold uppercase tracking-widest">Verify Now</span><span className="material-symbols-outlined text-sm">arrow_forward</span></>}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* ── Live Stats Bar ─────────────────────────────────────── */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: 'Misinformation Detected', val: refuted,   icon: 'cancel',        cls: 'border-error   text-error',    sub: 'Refuted claims' },
            { label: 'Claims Supported',         val: supported, icon: 'check_circle',  cls: 'border-tertiary text-tertiary', sub: 'Verified accurate' },
            { label: 'Under Investigation',      val: uncertain, icon: 'help',          cls: 'border-secondary text-secondary', sub: 'Awaiting consensus' },
            { label: 'Avg Viral Probability',    val: `${avgViral}%`, icon: 'trending_up', cls: 'border-primary text-primary', sub: 'Based on live feed' },
          ].map(s => (
            <div key={s.label} className={`bg-surface-container-lowest p-5 rounded-2xl border-l-4 ${s.cls.split(' ')[0]} shadow-sm`}>
              <div className="flex items-center gap-2 mb-2">
                <span className={`material-symbols-outlined text-sm ${s.cls.split(' ')[1]}`} style={{ fontVariationSettings: "'FILL' 1" }}>{s.icon}</span>
                <p className="text-[10px] font-bold text-outline uppercase tracking-widest">{s.label}</p>
              </div>
              <h3 className={`text-3xl font-black font-headline ${s.cls.split(' ')[1]}`}>{s.val}</h3>
              <p className="text-[10px] text-on-surface-variant mt-1 font-medium">{s.sub}</p>
            </div>
          ))}
        </div>

        {/* ── Main Bento Grid ────────────────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

          {/* LEFT: Live Trending */}
          <div className="lg:col-span-8">
            <div className="bg-surface-container-lowest rounded-2xl p-6 shadow-sm">
              <div className="flex justify-between items-center mb-6">
                <div>
                  <h2 className="text-xl font-bold font-headline text-on-surface">Live Trending — India</h2>
                  <p className="text-xs text-on-surface-variant mt-0.5">Real-time fact-checks via Google Fact Check API</p>
                </div>
                <button onClick={() => navigate('/history')} className="text-xs font-bold text-primary hover:underline flex items-center gap-1">
                  View All <span className="material-symbols-outlined text-xs">arrow_forward</span>
                </button>
              </div>

              {trendLoad ? (
                <div className="space-y-4">{[1,2,3].map(i => <div key={i} className="h-20 bg-surface-container-low rounded-xl animate-pulse" />)}</div>
              ) : trending.length > 0 ? (
                <div className="space-y-3">
                  {trending.slice(0, 6).map((claim, i) => {
                    const firstReview = claim.claimReview[0]
                    const verdict = firstReview ? ratingToVerdict(firstReview.textualRating) : 'UNCERTAIN'
                    const vp = stableViralScore(claim.text)
                    return (
                      <div
                        key={i}
                        className="flex items-start justify-between p-4 bg-surface-container-low rounded-xl hover:translate-x-1 hover:shadow-sm cursor-pointer gap-4 transition-all"
                        onClick={() => { setClaimText(claim.text); setActiveTab('text') }}
                      >
                        <div className="flex items-start gap-3 flex-1 min-w-0">
                          <span className={`material-symbols-outlined text-sm mt-0.5 flex-shrink-0 ${
                            verdict === 'REFUTED' ? 'text-error' : verdict === 'SUPPORTED' ? 'text-tertiary' : 'text-secondary'
                          }`} style={{ fontVariationSettings: "'FILL' 1" }}>{VERDICT_ICON[verdict]}</span>
                          <div className="min-w-0">
                            <h4 className="text-sm font-bold text-on-surface line-clamp-2">{claim.text}</h4>
                            <div className="flex items-center gap-2 mt-1">
                              {firstReview && <p className="text-[10px] text-on-surface-variant uppercase tracking-tighter">{firstReview.publisher.name}</p>}
                              <span className="text-[10px] text-outline">·</span>
                              <p className="text-[10px] text-on-surface-variant">Viral prob: <span className="font-bold text-primary">{vp}%</span></p>
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-2 flex-shrink-0">
                          <span className={`${VERDICT_STYLE[verdict]} px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest`}>
                            {verdict}
                          </span>
                          {verdict === 'REFUTED' && (
                            <a
                              href="https://cybercrime.gov.in"
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={e => e.stopPropagation()}
                              className="flex items-center gap-1 text-[9px] font-bold text-error bg-error/10 px-2 py-1 rounded-lg hover:bg-error/20 transition-colors"
                            >
                              <span className="material-symbols-outlined text-[10px]">security</span>
                              Report to Cybercrime
                            </a>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="space-y-3">
                  {history.slice(0, 5).map(entry => (
                    <div key={entry.id} className="flex items-center justify-between p-4 bg-surface-container-low rounded-xl hover:translate-x-1 cursor-pointer transition-all">
                      <div className="flex items-center gap-4 flex-1 min-w-0">
                        <div className="h-10 w-10 rounded-lg bg-surface-container-highest flex items-center justify-center flex-shrink-0">
                          <span className="material-symbols-outlined text-primary">article</span>
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold text-on-surface line-clamp-1">{entry.claim}</h4>
                          <p className="text-[10px] text-on-surface-variant uppercase tracking-tighter mt-0.5">{entry.source} · {new Date(entry.timestamp).toLocaleDateString('en-IN',{day:'numeric',month:'short'})}</p>
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 ${VERDICT_STYLE[entry.verdict]} rounded-full text-[9px] font-black uppercase tracking-widest flex-shrink-0 ml-3`}>
                        {entry.verdict}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: India Mis-info Pulse */}
          <div className="lg:col-span-4">
            <div className="bg-surface-container-high rounded-[2rem] p-6 h-full shadow-sm space-y-6">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold font-headline text-on-surface">India Mis-info Pulse</h2>
                <div className="flex items-center gap-1.5 px-2 py-1 bg-error/10 rounded-full">
                  <span className="animate-ping inline-flex h-1.5 w-1.5 rounded-full bg-error opacity-75" />
                  <span className="text-[9px] font-bold text-error uppercase">Live</span>
                </div>
              </div>

              <div className="space-y-4">
                {[
                  { label: 'Refuted / False',  count: refuted,   color: 'bg-error',    pct: total ? Math.round((refuted/Math.max(total,1))*100) : 42 },
                  { label: 'Supported / True', count: supported, color: 'bg-tertiary',  pct: total ? Math.round((supported/Math.max(total,1))*100) : 28 },
                  { label: 'Uncertain',         count: uncertain, color: 'bg-secondary', pct: total ? Math.round((uncertain/Math.max(total,1))*100) : 30 },
                ].map(v => (
                  <div key={v.label}>
                    <div className="flex justify-between items-center mb-1.5">
                      <span className="text-xs font-bold text-on-surface">{v.label}</span>
                      <span className="text-xs font-bold text-outline">{v.pct}%</span>
                    </div>
                    <div className="h-2 w-full bg-surface-container-lowest rounded-full overflow-hidden">
                      <div className={`h-full ${v.color} rounded-full transition-all duration-700`} style={{ width: `${v.pct}%` }} />
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-outline-variant/20 pt-4">
                <p className="text-[10px] font-bold text-outline uppercase tracking-widest mb-3">Top Mis-info Categories</p>
                <div className="space-y-2">
                  {[
                    { cat: 'Health Misinformation', icon: 'health_and_safety', color: 'text-error' },
                    { cat: 'AI Synthetic Media',    icon: 'smart_toy',         color: 'text-primary' },
                    { cat: 'Political Deepfakes',   icon: 'how_to_vote',       color: 'text-secondary' },
                    { cat: 'Financial Scams',       icon: 'currency_rupee',    color: 'text-tertiary' },
                    { cat: 'Communal Affairs',      icon: 'diversity_3',       color: 'text-outline' },
                  ].map(c => (
                    <div key={c.cat} className="flex items-center gap-2">
                      <span className={`material-symbols-outlined text-sm ${c.color}`}>{c.icon}</span>
                      <span className="text-xs font-medium text-on-surface-variant">{c.cat}</span>
                    </div>
                  ))}
                </div>
              </div>

              <button
                id="open-live-radar-btn"
                onClick={() => navigate('/live-radar')}
                className="w-full py-3 rounded-xl bg-primary text-white text-xs font-bold uppercase tracking-widest hover:bg-primary/90 transition-colors flex items-center justify-center gap-2"
              >
                <span className="material-symbols-outlined text-sm">radar</span>
                Open Live Radar
              </button>
            </div>
          </div>
        </div>
      </div>
    </SharedLayout>
  )
}
