import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useVerify } from '../context/VerifyContext'
import {
  factCheckQuery, analyzeSentiment, fetchRelatedNews,
  detectCategory, fetchTrendingIndiaTopics,
  ratingToVerdict, extractClaimFromUrl, detectInputType,
  getLastNewsTimeRange,
} from '../services/api'
import { runFactEngine, performRealityCheck, computeCredibilityScore } from '../services/factEngine'
import { computeViralityScore } from '../services/viralityEngine'
import { geminiReason, countEvidence, applyFinalVerdictRules, geminiToSentimentScores, applyGeminiArticleStances } from '../services/geminiEngine'
import type { VerificationEntry } from '../context/VerifyContext'
import type { FactCheckClaim } from '../services/api'
import SharedLayout from '../components/SharedLayout'

// ─── In-memory result cache (DNR — Do Not Repeat, 30-min TTL) ─────────────────
const CLAIM_CACHE_TTL_MS = 30 * 60 * 1000
const claimCache = new Map<string, { entry: VerificationEntry; ts: number }>()

// Simple in-memory cache for OCR to avoid re-processing same file
const ocrCache = new Map<string, string>()

const VERDICT_STYLE = {
  REFUTED:   'bg-error text-on-error',
  SUPPORTED: 'bg-tertiary text-on-tertiary',
  UNCERTAIN: 'bg-secondary-fixed-dim text-on-secondary-fixed',
  MISLEADING:'bg-amber-500 text-white',
}
const VERDICT_ICON = {
  REFUTED: 'cancel', SUPPORTED: 'check_circle', UNCERTAIN: 'help', MISLEADING: 'warning',
}

const SCAN_STEPS = ['Fact Check', 'Sentiment', 'News', 'Gemini'] as const
type ScanStep = typeof SCAN_STEPS[number]

function stableViralScore(text: string): number {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0
  return 40 + Math.abs(h % 55)
}

// ── Canvas-preprocessed OCR for much better accuracy ─────────────────────────
// Steps: draw to canvas at 2.5x → grayscale → contrast boost → PNG blob → Tesseract
async function preprocessImageForOCR(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      try {
        const SCALE = 2.5  // upsample for better OCR resolution
        const canvas = document.createElement('canvas')
        canvas.width  = img.naturalWidth  * SCALE
        canvas.height = img.naturalHeight * SCALE
        const ctx = canvas.getContext('2d')!

        // Disable anti-aliasing for sharper edges
        ctx.imageSmoothingEnabled = false
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        URL.revokeObjectURL(url)

        // Grayscale + contrast boost
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const d = imageData.data
        for (let i = 0; i < d.length; i += 4) {
          // Luminance-weighted grayscale
          const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
          // Contrast stretch: push toward extremes (threshold-like)
          const contrasted = Math.min(255, Math.max(0, (gray - 128) * 1.6 + 128))
          d[i] = d[i + 1] = d[i + 2] = contrasted
        }
        ctx.putImageData(imageData, 0, 0)

        canvas.toBlob(blob => {
          if (blob) resolve(blob)
          else reject(new Error('Canvas toBlob failed'))
        }, 'image/png')
      } catch (e) {
        URL.revokeObjectURL(url)
        reject(e)
      }
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image load failed')) }
    img.src = url
  })
}

// Clean OCR noise: strip lone characters, normalise whitespace, join broken lines
function cleanOCRText(raw: string): string {
  return raw
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 2)           // drop very short lines (OCR noise)
    .join(' ')                            // flatten to single line
    .replace(/\s{2,}/g, ' ')             // collapse multiple spaces
    .replace(/[|\[\]{}<>]/g, '')         // strip common OCR artifacts
    .replace(/^[^a-zA-Z0-9₹$@#]+/, '')  // strip leading junk
    .trim()
    .slice(0, 600)                        // max 600 chars for pipeline
}

// OCR using Tesseract.js with canvas preprocessing
async function runOCR(file: File): Promise<string> {
  const cacheKey = `${file.name}-${file.size}`
  if (ocrCache.has(cacheKey)) return ocrCache.get(cacheKey)!

  // Preprocess → to PNG blob for better accuracy
  let target: Blob = file
  try { target = await preprocessImageForOCR(file) } catch { /* use original */ }

  // Dynamic import so it doesn't bloat initial bundle
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  try {
    // Tesseract config: uniform text block, preserve spaces
    await worker.setParameters({
      tessedit_pageseg_mode: '6' as unknown as number,  // SINGLE_BLOCK
      preserve_interword_spaces: '1' as unknown as number,
    })
    const { data: { text } } = await worker.recognize(target)
    const result = cleanOCRText(text)
    ocrCache.set(cacheKey, result)
    return result
  } finally {
    await worker.terminate()
  }
}

// ── Remove consecutive duplicate words (mobile STT artifact fix) ───────────────
// Mobile WebKit re-fires old transcripts in continuous mode, causing word duplication.
// This function removes adjacent repeated words/phrases.
function deduplicateSpeech(text: string): string {
  if (!text) return text

  // Step 1: Split into words and remove CONSECUTIVE duplicates (case-insensitive)
  const words = text.trim().split(/\s+/)
  const deduped: string[] = []
  for (let i = 0; i < words.length; i++) {
    const curr = words[i].toLowerCase().replace(/[^a-z0-9]/g, '')
    const prev = deduped.length > 0
      ? deduped[deduped.length - 1].toLowerCase().replace(/[^a-z0-9]/g, '')
      : ''
    if (curr !== prev) {
      deduped.push(words[i])
    }
  }

  // Step 2: Also remove duplicate 2-word phrases (bigrams) — e.g. "is this is this"
  const result: string[] = []
  for (let i = 0; i < deduped.length; i++) {
    if (i >= 2) {
      const curr2 = `${deduped[i - 1]} ${deduped[i]}`.toLowerCase()
      const prev2 = `${result[result.length - 2] ?? ''} ${result[result.length - 1] ?? ''}`.toLowerCase()
      if (curr2 === prev2) continue
    }
    result.push(deduped[i])
  }

  return result.join(' ').trim()
}

// ── Speech Recognition — Robust Mobile Fix ────────────────────────────────────
//
// Problem on mobile (Android Chrome / iOS Safari):
//   "continuous: true" causes the browser to automatically stop/restart
//   recognition. On restart, some browsers re-send all previous finalized
//   results, causing words to appear 10-15 times.
//
// Solution:
//   - Detect mobile user-agent
//   - Use continuous=false on mobile (single-utterance mode)
//   - On utterance end, if user is still "listening", restart automatically
//   - This avoids the replay-on-restart issue entirely
//   - On desktop, use continuous=true with resultIndex tracking

const IS_MOBILE = /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(
  typeof navigator !== 'undefined' ? navigator.userAgent : ''
)

function useSpeechRecognition(onFinalResult: (text: string) => void) {
  const recognitionRef  = useRef<SpeechRecognition | null>(null)
  const lastIndexRef    = useRef<number>(0)   // desktop: tracks highest processed index
  const accumulatedRef  = useRef<string>('')  // running final transcript across utterances
  const listeningRef    = useRef<boolean>(false) // authoritative listening state for closures
  const seenTextsRef    = useRef<Set<string>>(new Set()) // deduplicate exact phrases
  const [listening, setListening] = useState(false)
  const [supported, setSupported] = useState(true)
  const [interimText, setInterimText] = useState('')

  useEffect(() => {
    const SpeechRecognitionApi =
      (window as typeof window & { SpeechRecognition?: typeof SpeechRecognition; webkitSpeechRecognition?: typeof SpeechRecognition })
        .SpeechRecognition ||
      (window as typeof window & { webkitSpeechRecognition?: typeof SpeechRecognition })
        .webkitSpeechRecognition
    if (!SpeechRecognitionApi) {
      setSupported(false)
      return
    }
    const rec = new SpeechRecognitionApi()

    // Mobile: single-utterance mode prevents replay-on-restart bug
    // Desktop: continuous mode for seamless recording
    rec.continuous      = !IS_MOBILE
    rec.interimResults  = true
    rec.lang            = 'en-IN'
    rec.maxAlternatives = 1

    rec.onresult = (e: SpeechRecognitionEvent) => {
      let newFinalText = ''
      let interimBuf   = ''

      // Only process results from lastIndexRef onward.
      // Prevents re-processing results that mobile sends again on restart.
      // Safety: if e.results.length < lastIndexRef (session reset), reset pointer.
      if (e.results.length < lastIndexRef.current) {
        lastIndexRef.current = 0  // session was reset, start fresh
      }

      for (let i = lastIndexRef.current; i < e.results.length; i++) {
        const transcript = e.results[i][0].transcript
        if (e.results[i].isFinal) {
          newFinalText += transcript + ' '
          lastIndexRef.current = i + 1
        } else {
          interimBuf += transcript
        }
      }

      if (newFinalText) {
        const cleaned = newFinalText.trim()

        // De-duplicate exact phrases (prevents 10-15x repeats)
        // Normalise: lowercase, strip punctuation for comparison key
        const key = cleaned.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim()
        if (key && !seenTextsRef.current.has(key)) {
          seenTextsRef.current.add(key)
          // Also apply word-level dedup
          const deduped = deduplicateSpeech(cleaned)
          accumulatedRef.current = deduplicateSpeech(
            (accumulatedRef.current + ' ' + deduped).trim()
          )
          onFinalResult(accumulatedRef.current)
        }
        // On mobile: clear interim since utterance is done
        if (IS_MOBILE) setInterimText('')
      }

      if (!IS_MOBILE) setInterimText(interimBuf.trim())
      else if (interimBuf) setInterimText(interimBuf.trim())
    }

    rec.onerror = (e) => {
      const err = (e as SpeechRecognitionErrorEvent).error
      if (err === 'no-speech' || err === 'aborted') return  // normal on mobile
      console.warn('[STT]', err)
      if (err !== 'not-allowed') {
        // Non-critical error: try to restart on mobile
        if (IS_MOBILE && listeningRef.current) {
          setTimeout(() => { try { rec.start() } catch { /* already started */ } }, 200)
        }
      } else {
        setListening(false)
        listeningRef.current = false
      }
    }

    rec.onend = () => {
      setInterimText('')
      if (IS_MOBILE && listeningRef.current) {
        // Mobile: auto-restart after each utterance ends
        // Reset resultIndex tracking since each start is a fresh session
        lastIndexRef.current = 0
        setTimeout(() => {
          if (listeningRef.current) {
            try { rec.start() } catch { /* already starting */ }
          }
        }, 150)  // small delay to let the API settle
      } else {
        setListening(false)
        listeningRef.current = false
      }
    }

    recognitionRef.current = rec
  }, [onFinalResult])

  const startListening = useCallback(() => {
    if (!recognitionRef.current || listening) return
    // Reset state for new recording session
    lastIndexRef.current   = 0
    accumulatedRef.current = ''
    seenTextsRef.current   = new Set()
    setInterimText('')
    setListening(true)
    listeningRef.current = true
    try {
      recognitionRef.current.start()
    } catch { /* already started */ }
  }, [listening])

  const stopListening = useCallback(() => {
    listeningRef.current = false
    recognitionRef.current?.stop()
    setListening(false)
    setInterimText('')
  }, [])

  return { listening, supported, startListening, stopListening, interimText }
}

export default function Dashboard() {
  const navigate = useNavigate()
  const { setCurrent, setLoading, isLoading, history } = useVerify()
  const [claimText, setClaimText]       = useState('')
  const [trending, setTrending]         = useState<FactCheckClaim[]>([])
  const [trendLoad, setTrendLoad]       = useState(true)
  const [activeTab, setActiveTab]       = useState<'text' | 'url' | 'image' | 'audio'>('text')
  const [mediaFile, setMediaFile]       = useState<File | null>(null)
  const [mediaPreview, setMediaPreview] = useState<string | null>(null)
  const [ocrStatus, setOcrStatus]       = useState<'idle' | 'reading' | 'done' | 'error'>('idle')
  const [completedSteps, setCompletedSteps] = useState<ScanStep[]>([])
  const [realityWarning, setRealityWarning] = useState<{ show: boolean; flag: string; reason: string; isBlock: boolean }>({ show: false, flag: '', reason: '', isBlock: false })
  const fileInputRef    = useRef<HTMLInputElement>(null)
  const abortCtrlRef    = useRef<AbortController | null>(null)

  useEffect(() => {
    setTrendLoad(true)
    fetchTrendingIndiaTopics()
      .then(tc => {
        // Filter to last 30 days and deduplicate (never fall back to stale >30d claims)
        const now = new Date()
        const seen = new Set<string>()
        const filtered = tc
          .filter(c => {
            const reviewDate = c.claimReview[0]?.reviewDate
            if (!reviewDate) return true // undated claims allowed, sorted to bottom
            const parsed = new Date(reviewDate).getTime()
            if (isNaN(parsed)) return false
            const diffDays = (now.getTime() - parsed) / (1000 * 60 * 60 * 24)
            return diffDays <= 30
          })
          .filter(c => {
            const key = c.text.slice(0, 80).toLowerCase()
            if (seen.has(key)) return false
            seen.add(key)
            return true
          })
          .sort((a, b) => {
            const da = a.claimReview[0]?.reviewDate
            const db = b.claimReview[0]?.reviewDate
            const ta = da ? new Date(da).getTime() || 0 : 0
            const tb = db ? new Date(db).getTime() || 0 : 0
            return tb - ta
          })
        setTrending(filtered)
      })
      .finally(() => setTrendLoad(false))
  }, [])

  const refuted   = history.filter(e => e.verdict === 'REFUTED').length
  const supported = history.filter(e => e.verdict === 'SUPPORTED').length
  const uncertain = history.filter(e => e.verdict === 'UNCERTAIN').length
  const total     = history.length
  const avgViral  = stableViralScore(trending.map(t => t.text).join(''))

  const handleSpeechResult = useCallback((finalText: string) => {
    setClaimText(finalText)
  }, [])

  const { listening, supported: sttSupported, startListening, stopListening, interimText } =
    useSpeechRecognition(handleSpeechResult)

  const handleStop = () => {
    abortCtrlRef.current?.abort()
    setLoading(false)
    setCompletedSteps([])
  }

  const handleFileSelect = async (file: File) => {
    setMediaFile(file)
    if (file.type.startsWith('image/')) {
      setMediaPreview(URL.createObjectURL(file))
      setClaimText('')
      setOcrStatus('reading')
      try {
        const extracted = await runOCR(file)
        if (extracted && extracted.length > 5) {
          setClaimText(extracted)
          setOcrStatus('done')
        } else {
          setClaimText(`[Image: ${file.name}]`)
          setOcrStatus('error')
        }
      } catch {
        setClaimText(`[Image: ${file.name}]`)
        setOcrStatus('error')
      }
    } else if (file.type.startsWith('audio/')) {
      setMediaPreview(null)
      setClaimText(`[Audio: ${file.name} — use microphone for live transcription]`)
      setOcrStatus('idle')
    }
  }

  const handleVerify = async () => {
    let text = claimText.trim().replace(/\[…[^\]]*\]$/, '').trim()
    if (!text && !mediaFile) return

    // ── Reality Check (pre-filter before any API calls) ──────────────────────
    if (text && !text.startsWith('[')) {
      const reality = performRealityCheck(text)
      if (!reality.passed) {
        // Hard block: scam or impossible — do NOT run pipeline
        setRealityWarning({ show: true, flag: reality.flag, reason: reality.reason, isBlock: true })
        return
      }
      if (reality.flag === 'CONSPIRACY') {
        // Soft warning: process but show banner
        setRealityWarning({ show: true, flag: reality.flag, reason: reality.reason, isBlock: false })
      } else {
        setRealityWarning({ show: false, flag: '', reason: '', isBlock: false })
      }
    }

    // ── Check claim cache first (DNR, 30-min TTL) ──────────────────
    const cacheKey = text.toLowerCase().slice(0, 200)
    const cachedItem = claimCache.get(cacheKey)
    if (cachedItem) {
      if (Date.now() - cachedItem.ts <= CLAIM_CACHE_TTL_MS) {
        const refreshed = { ...cachedItem.entry, id: `vcr-${Date.now()}`, timestamp: new Date().toISOString() }
        setCurrent(refreshed)
        navigate('/verdict')
        return
      }
      claimCache.delete(cacheKey)
    }

    // ── Create abort controller for this scan ────────────────────
    const ctrl = new AbortController()
    abortCtrlRef.current = ctrl
    setCompletedSteps([])
    setLoading(true)

    try {
      // URL mode: extract readable claim from the URL
      if (activeTab === 'url' && text && !text.startsWith('[')) {
        const extracted = await extractClaimFromUrl(text, ctrl.signal)
        if (extracted && extracted !== text) text = extracted
      }
      if ((activeTab === 'image' || activeTab === 'audio') && mediaFile && !text) {
        text = `Media file verification: ${mediaFile.name}`
      }

      // ── Step 1+2+3: collect all evidence in parallel ──────────────
      const [fcRes, sentRes, newsRes] = await Promise.all([
        factCheckQuery(text, ctrl.signal)
          .catch(() => ({ claims: [] }))
          .then(r => { setCompletedSteps(p => [...p, 'Fact Check']); return r }),
        analyzeSentiment(text, ctrl.signal)
          .catch(() => [])
          .then(r => { setCompletedSteps(p => [...p, 'Sentiment']); return r }),
        fetchRelatedNews(text, ctrl.signal)
          .catch(() => [])
          .then(r => { setCompletedSteps(p => [...p, 'News']); return r }),
      ])

      // Check if scan was aborted
      if (ctrl.signal.aborted) return

      const claims = fcRes.claims ?? []

      // ── Step 2: Run local fact engine ─────────────────────────────
      const structured = runFactEngine(text, claims, newsRes, sentRes, getLastNewsTimeRange())

      // ── Step 3: Compute virality ──────────────────────────────────
      const negativity = (sentRes as { label: string; score: number }[])?.find?.(s => s.label === 'NEGATIVE')?.score ?? 0
      const virality = computeViralityScore(text, newsRes.length, claims.length, negativity)

      // ── Step 4: Gemini final reasoning (async, best-effort) ───────
      const geminiResult = await geminiReason(text, claims, newsRes, virality, sentRes, ctrl.signal, structured.evidence_log).catch(() => null)
      if (!ctrl.signal.aborted) {
        setCompletedSteps(p => [...p, 'Gemini'])
      } else {
        return
      }

      // ── Apply final verdict rules (is_common_fact, evidence counts) ─────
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

      // Debug log
      console.log(`[Dashboard] source=${decisionSource} support=${evidenceCounts.support_count} contradict=${evidenceCounts.contradict_count} is_common_fact=${geminiResult?.is_common_fact ?? false} finalVerdict=${finalVerdict} confidence=${finalConfidence} credibility=${finalCredibility}`)

      const finalSentiment = geminiResult && (geminiResult.sensationalism_score !== undefined || geminiResult.sentiment_label)
        ? geminiToSentimentScores(geminiResult.sensationalism_score, geminiResult.sentiment_label)
        : sentRes

      const entry: VerificationEntry = {
        id: `vcr-${Date.now()}`,
        claim: text.length > 200 ? text.slice(0, 200) + '\u2026' : text,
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
        claims,
        sentiment: finalSentiment,
        news: newsRes,
        category: detectCategory(text),
        source: detectInputType(text, mediaFile ?? undefined) === 'url' ? 'Web URL'
              : mediaFile?.type.startsWith('image/') ? 'Image Upload'
              : mediaFile?.type.startsWith('audio/') ? 'Audio Upload'
              : 'User Input',
        timestamp: new Date().toISOString(),
        virality_score: virality.score,
        virality_label: virality.label,
        reality_check:  structured.reality_check,
        evidence_count: structured.evidence_count,
        news_count:     structured.news_count,
        news_time_range: structured.news_time_range,
      }

      // ── Cache result ─────────────────────────────────────────────
      claimCache.set(cacheKey, { entry, ts: Date.now() })

      setCurrent(entry)
      navigate('/verdict')
    } finally {
      setLoading(false)
      setCompletedSteps([])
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
    <SharedLayout activePage="dashboard" mainClassName="pb-4 px-4 md:px-6">
      <div className="max-w-7xl mx-auto space-y-6 pt-6">

        {/* ── Hero / Input ─────────────────────────────────────────── */}
        <section className="relative overflow-hidden rounded-[1.5rem] md:rounded-[2rem] bg-surface-container-low p-5 md:p-10">
          <div
            className="absolute top-0 right-0 w-1/2 h-full opacity-10 pointer-events-none"
            style={{ backgroundImage: 'radial-gradient(circle at 80% 50%, #004d64 0%, transparent 70%)' }}
          />
          <div className="relative z-10 max-w-3xl">
            <div className="flex items-center gap-2 mb-3 md:mb-4">
              <div className="flex items-center gap-2 px-3 py-1 bg-error/10 rounded-full">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-error opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-error" />
                </span>
                <span className="text-[10px] font-bold text-error uppercase tracking-widest">India Radar Live</span>
              </div>
            </div>

            {/* Mobile-friendly headline */}
            <h1 className="text-3xl md:text-5xl font-extrabold font-headline tracking-tighter text-on-surface mb-2 md:mb-3 leading-tight">
              Verify the{' '}
              <span className="bg-gradient-to-r from-primary to-tertiary bg-clip-text text-transparent">Internet's Noise.</span>
            </h1>
            <p className="text-on-surface-variant text-sm md:text-base mb-5 md:mb-6 font-body max-w-lg leading-relaxed">
              Paste a link, text, or upload a screenshot to reveal the truth behind viral narratives.
            </p>

            {/* Reality Check Warning Banner */}
            {realityWarning.show && (
              <div className={`flex items-start gap-3 p-4 rounded-2xl mb-4 border ${
                realityWarning.isBlock
                  ? 'bg-error/10 border-error/30 text-error'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400'
              }`}>
                <span className="material-symbols-outlined text-xl flex-shrink-0 mt-0.5" style={{ fontVariationSettings: "'FILL' 1" }}>
                  {realityWarning.flag === 'SCAM' ? 'gpp_bad' : realityWarning.flag === 'IMPOSSIBLE' ? 'block' : 'warning'}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-black uppercase tracking-widest mb-1">
                    {realityWarning.flag === 'SCAM' ? '🚫 Scam / Fraud Detected — Verification Stopped'
                      : realityWarning.flag === 'IMPOSSIBLE' ? '🚫 Impossible Claim — Verification Stopped'
                      : '⚠ Conspiracy Theory Markers Detected'}
                  </p>
                  <p className="text-xs leading-relaxed">{realityWarning.reason}</p>
                  {!realityWarning.isBlock && (
                    <p className="text-[10px] font-bold mt-1 opacity-70">Processing continued with extra scrutiny applied.</p>
                  )}
                </div>
                <button
                  onClick={() => setRealityWarning({ show: false, flag: '', reason: '', isBlock: false })}
                  className="flex-shrink-0 text-current opacity-60 hover:opacity-100"
                >
                  <span className="material-symbols-outlined text-sm">close</span>
                </button>
              </div>
            )}

            {/* Input type tabs — scrollable on mobile */}
            <div className="flex gap-1 mb-4 bg-surface-container-lowest rounded-xl p-1 w-fit overflow-x-auto max-w-full">
              {TABS.map(t => (
                <button
                  key={t.id}
                  onClick={() => { setActiveTab(t.id); setClaimText(''); setMediaFile(null); setMediaPreview(null); setOcrStatus('idle') }}
                  className={`flex items-center gap-1 md:gap-1.5 px-2 md:px-3 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap flex-shrink-0 ${
                    activeTab === t.id
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-on-surface-variant hover:bg-surface-container'
                  }`}
                >
                  <span className="material-symbols-outlined text-sm">{t.icon}</span>
                  <span className="hidden sm:inline">{t.label}</span>
                </button>
              ))}
            </div>

            {/* Input area */}
            <div className="bg-surface-container-lowest rounded-[1.5rem] shadow-sm border border-outline-variant/10">
              {(activeTab === 'image' || activeTab === 'audio') ? (
                <div className="p-3 space-y-3">
                  {/* Image preview */}
                  {mediaPreview && (
                    <img src={mediaPreview} alt="Preview" className="max-h-40 w-full rounded-xl object-cover border border-outline-variant/10" />
                  )}
                  {/* OCR status badge */}
                  {activeTab === 'image' && ocrStatus !== 'idle' && (
                    <div className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold ${
                      ocrStatus === 'reading' ? 'bg-primary/10 text-primary' :
                      ocrStatus === 'done' ? 'bg-tertiary/10 text-tertiary' :
                      'bg-error/10 text-error'
                    }`}>
                      {ocrStatus === 'reading' && <span className="material-symbols-outlined text-sm animate-spin">sync</span>}
                      {ocrStatus === 'done' && <span className="material-symbols-outlined text-sm">check_circle</span>}
                      {ocrStatus === 'error' && <span className="material-symbols-outlined text-sm">warning</span>}
                      {ocrStatus === 'reading' ? 'Extracting text from image...' :
                       ocrStatus === 'done' ? 'Text extracted successfully' :
                       'Could not extract text — using filename'}
                    </div>
                  )}
                  {/* Drop zone */}
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    className="border-2 border-dashed border-outline-variant/40 rounded-xl p-6 text-center cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-all"
                  >
                    <span className="material-symbols-outlined text-3xl text-primary mb-2 block">
                      {activeTab === 'image' ? 'add_photo_alternate' : 'audio_file'}
                    </span>
                    <p className="text-sm font-semibold text-on-surface-variant">
                      {mediaFile ? mediaFile.name : `Tap to upload ${activeTab === 'image' ? 'image (JPG, PNG, WebP)' : 'audio (MP3, WAV, M4A)'}`}
                    </p>
                    <p className="text-xs text-outline mt-1">
                      {activeTab === 'image' ? 'Text will be extracted automatically' : 'Or use microphone below'}
                    </p>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={activeTab === 'image' ? 'image/*' : 'audio/*'}
                      className="hidden"
                      onChange={e => e.target.files?.[0] && handleFileSelect(e.target.files[0])}
                    />
                  </div>
                  {/* Audio: Live microphone */}
                  {activeTab === 'audio' && (
                    <div className="space-y-2">
                      {sttSupported ? (
                        <button
                          onClick={listening ? stopListening : startListening}
                          className={`w-full flex items-center justify-center gap-2 py-3 rounded-xl font-bold text-sm transition-all ${
                            listening
                              ? 'bg-error text-white animate-pulse'
                              : 'bg-primary/10 text-primary hover:bg-primary/20'
                          }`}
                        >
                          <span className="material-symbols-outlined text-lg">{listening ? 'stop' : 'mic'}</span>
                          {listening ? 'Listening… tap to stop' : 'Tap to speak your claim'}
                        </button>
                      ) : (
                        <p className="text-xs text-center text-outline">Live speech not supported in this browser. Use Chrome or Edge.</p>
                      )}

                      {/* Live interim preview */}
                      {listening && interimText && (
                        <div className="bg-primary/5 border border-primary/20 rounded-xl px-3 py-2">
                          <p className="text-[10px] text-primary font-bold uppercase mb-0.5">Listening…</p>
                          <p className="text-xs text-on-surface-variant italic">{interimText}</p>
                        </div>
                      )}

                      {/* Final transcript */}
                      {claimText && !claimText.startsWith('[') && (
                        <div>
                          <p className="text-xs text-outline uppercase font-bold mb-1 px-1">Transcription (edit if needed)</p>
                          <textarea
                            value={claimText}
                            onChange={e => setClaimText(e.target.value)}
                            rows={3}
                            className="w-full bg-surface-container border-none focus:ring-2 focus:ring-primary/30 rounded-xl px-3 py-2 text-sm text-on-surface resize-none outline-none"
                          />
                        </div>
                      )}
                    </div>
                  )}
                  {/* Extracted text edit field (image) */}
                  {claimText && activeTab === 'image' && (
                    <div>
                      <p className="text-xs text-outline uppercase font-bold mb-1 px-1">Extracted text (edit if needed)</p>
                      <textarea
                        value={claimText}
                        onChange={e => setClaimText(e.target.value)}
                        rows={3}
                        className="w-full bg-surface-container border-none focus:ring-2 focus:ring-primary/30 rounded-xl px-3 py-2 text-sm text-on-surface resize-none outline-none"
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-2 p-4">
                  <div className="flex items-start gap-3">
                    <span className="material-symbols-outlined text-primary mt-1 flex-shrink-0">
                      {activeTab === 'url' ? 'link' : 'edit_note'}
                    </span>
                    <textarea
                      className="w-full border-none bg-transparent focus:ring-0 outline-none text-on-surface placeholder:text-outline/60 font-body text-sm resize-none min-h-[80px] md:min-h-[100px]"
                      placeholder={activeTab === 'url'
                        ? 'Paste URL to verify (news article, social post, etc.)...'
                        : 'Paste claim, headline or viral text to verify...'}
                      value={claimText}
                      onChange={e => setClaimText(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && e.ctrlKey && handleVerify()}
                    />
                  </div>
                </div>
              )}

              {/* Actions row */}
              <div className="flex items-center justify-between p-3 pt-1 border-t border-outline-variant/10">
                <div className="flex gap-2">
                  {/* Attachment button */}
                  <button
                    onClick={() => { setActiveTab('image'); setClaimText(''); setMediaFile(null); setMediaPreview(null); setOcrStatus('idle') }}
                    className="p-2 rounded-xl bg-surface-container-low text-on-surface-variant hover:bg-surface-container-high transition-colors"
                    title="Upload image"
                  >
                    <span className="material-symbols-outlined text-[18px]">add_photo_alternate</span>
                  </button>
                  {/* Mic button */}
                  <button
                    onClick={() => { setActiveTab('audio'); setClaimText(''); setMediaFile(null) }}
                    className="p-2 rounded-xl bg-surface-container-low text-on-surface-variant hover:bg-surface-container-high transition-colors"
                    title="Audio / speech"
                  >
                    <span className="material-symbols-outlined text-[18px]">mic</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {/* Stop button — visible during scan */}
                  {isLoading && (
                    <button
                      id="stop-scan-btn"
                      onClick={handleStop}
                      className="flex items-center gap-1.5 px-4 py-2.5 bg-error/10 text-error rounded-xl text-sm font-bold hover:bg-error/20 transition-colors border border-error/20"
                    >
                      <span className="material-symbols-outlined text-[16px]">stop_circle</span>
                      Stop
                    </button>
                  )}

                  {/* Run Radar button */}
                  <button
                    id="verify-radar-btn"
                    onClick={handleVerify}
                    disabled={isLoading || (!claimText.trim() && !mediaFile) || ocrStatus === 'reading'}
                    className="flex items-center gap-2 px-5 py-3 bg-gradient-to-br from-primary to-primary-container text-white rounded-xl shadow-lg hover:shadow-primary/20 transition-all active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {isLoading
                      ? <><span className="material-symbols-outlined text-sm animate-spin">sync</span><span className="text-sm font-bold uppercase tracking-widest">Scanning…</span></>
                      : <><span className="text-sm font-bold uppercase tracking-widest">Run Radar</span><span className="material-symbols-outlined text-sm">arrow_forward</span></>}
                  </button>
                </div>
              </div>

              {/* Step progress bar — visible while scanning */}
              {isLoading && (
                <div className="px-3 pb-3">
                  <div className="flex items-center gap-1 flex-wrap">
                    {SCAN_STEPS.map(step => {
                      const done = completedSteps.includes(step)
                      return (
                        <span
                          key={step}
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all ${
                            done
                              ? 'bg-tertiary/20 text-tertiary'
                              : 'bg-surface-container animate-pulse text-outline'
                          }`}
                        >
                          {done && <span className="mr-0.5">✓</span>}
                          {step}
                        </span>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ── Live Stats Bar ─────────────────────────────────────────── */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
          {[
            { label: 'Misinformation Detected', val: refuted,   icon: 'cancel',        cls: 'border-error   text-error',    sub: 'Refuted claims' },
            { label: 'Claims Supported',         val: supported, icon: 'check_circle',  cls: 'border-tertiary text-tertiary', sub: 'Verified accurate' },
            { label: 'Under Investigation',      val: uncertain, icon: 'help',          cls: 'border-secondary text-secondary', sub: 'Awaiting consensus' },
            { label: 'Avg Viral Probability',    val: `${avgViral}%`, icon: 'trending_up', cls: 'border-primary text-primary', sub: 'Based on live feed' },
          ].map(s => (
            <div key={s.label} className={`bg-surface-container-lowest p-4 md:p-5 rounded-2xl border-l-4 ${s.cls.split(' ')[0]} shadow-sm`}>
              <div className="flex items-center gap-1.5 mb-1.5">
                <span className={`material-symbols-outlined text-xs ${s.cls.split(' ')[1]}`} style={{ fontVariationSettings: "'FILL' 1" }}>{s.icon}</span>
                <p className="text-[9px] md:text-[10px] font-bold text-outline uppercase tracking-widest leading-tight">{s.label}</p>
              </div>
              <h3 className={`text-2xl md:text-3xl font-black font-headline ${s.cls.split(' ')[1]}`}>{s.val}</h3>
              <p className="text-[10px] text-on-surface-variant mt-0.5 font-medium">{s.sub}</p>
            </div>
          ))}
        </div>

        {/* ── Main Bento Grid ──────────────────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 md:gap-6">

          {/* LEFT: Live Viral Radar */}
          <div className="lg:col-span-8">
            <div className="bg-surface-container-lowest rounded-2xl p-4 md:p-6 shadow-sm">
              <div className="flex justify-between items-center mb-4 md:mb-6">
                <div className="flex items-center gap-3">
                  {/* Live pulsing dot */}
                  <div className="relative flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75" />
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-primary" />
                  </div>
                  <div>
                    <h2 className="text-base md:text-xl font-bold font-headline text-on-surface">Live Viral Radar</h2>
                    <p className="text-[10px] text-on-surface-variant">Real-time fact-checks via Google Fact Check API</p>
                  </div>
                </div>
                <button onClick={() => navigate('/history')} className="text-xs font-bold text-primary hover:underline flex items-center gap-1">
                  View All <span className="material-symbols-outlined text-xs">arrow_forward</span>
                </button>
              </div>

              {trendLoad ? (
                <div className="space-y-3">{[1,2,3].map(i => <div key={i} className="h-16 md:h-20 bg-surface-container-low rounded-xl animate-pulse" />)}</div>
              ) : trending.length > 0 ? (
                <>
                  {/* Mobile: Bento-card style */}
                  <div className="md:hidden">
                    {trending.slice(0, 1).map((claim, i) => {
                      const firstReview = claim.claimReview[0]
                      const verdict = firstReview ? ratingToVerdict(firstReview.textualRating) : 'UNCERTAIN'
                      const vp = stableViralScore(claim.text)
                      return (
                        <div
                          key={i}
                          onClick={() => { setClaimText(claim.text); setActiveTab('text') }}
                          className="bg-surface-container-low rounded-3xl p-5 mb-3 relative overflow-hidden cursor-pointer"
                        >
                          <div className="absolute top-4 right-4">
                            <span className={`${VERDICT_STYLE[verdict]} px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-widest shadow-sm`}>
                              {verdict}
                            </span>
                          </div>
                          <div className="space-y-3 pr-16">
                            <div className="flex items-center gap-2">
                              <span className="material-symbols-outlined text-sm text-primary">trending_up</span>
                              <span className="text-[10px] font-bold text-on-surface-variant tracking-wider uppercase">
                                {firstReview?.publisher.name ?? 'Trending'}
                              </span>
                            </div>
                            <h3 className="text-base font-bold leading-snug text-on-surface line-clamp-3">{claim.text}</h3>
                            <div className="flex items-center gap-3">
                              <span className="text-xs text-outline">Viral prob: <span className="font-bold text-primary">{vp}%</span></span>
                              {verdict === 'REFUTED' && (
                                <a href="https://cybercrime.gov.in" target="_blank" rel="noopener noreferrer"
                                  onClick={e => e.stopPropagation()}
                                  className="text-[10px] font-bold text-error flex items-center gap-1">
                                  <span className="material-symbols-outlined text-[12px]">security</span>Report
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      )
                    })}

                    {/* 2-col small cards */}
                    {trending.length > 1 && (
                      <div className="grid grid-cols-2 gap-3 mb-3">
                        {trending.slice(1, 3).map((claim, i) => {
                          const firstReview = claim.claimReview[0]
                          const verdict = firstReview ? ratingToVerdict(firstReview.textualRating) : 'UNCERTAIN'
                          return (
                            <div
                              key={i}
                              onClick={() => { setClaimText(claim.text); setActiveTab('text') }}
                              className="bg-surface-container-lowest border border-outline-variant/10 rounded-3xl p-4 space-y-2 shadow-sm cursor-pointer"
                            >
                              <span className={`${VERDICT_STYLE[verdict]} px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase tracking-widest`}>
                                {verdict}
                              </span>
                              <h3 className="text-xs font-bold text-on-surface line-clamp-3">{claim.text}</h3>
                              <p className="text-[10px] text-outline font-semibold uppercase">{firstReview?.publisher.name ?? 'Source'}</p>
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {/* Remaining claims as list rows */}
                    <div className="space-y-2">
                      {trending.slice(3, 6).map((claim, i) => {
                        const firstReview = claim.claimReview[0]
                        const verdict = firstReview ? ratingToVerdict(firstReview.textualRating) : 'UNCERTAIN'
                        const vp = stableViralScore(claim.text)
                        return (
                          <div
                            key={i}
                            onClick={() => { setClaimText(claim.text); setActiveTab('text') }}
                            className="flex items-center gap-3 p-3 bg-surface-container-low rounded-2xl cursor-pointer"
                          >
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-bold text-on-surface line-clamp-2">{claim.text}</p>
                              <div className="flex items-center gap-2 mt-1">
                                <span className="text-[10px] text-outline">Viral prob: <span className="font-bold text-primary">{vp}%</span></span>
                                {firstReview && <span className="text-[9px] text-on-surface-variant">• {firstReview.publisher.name}</span>}
                              </div>
                            </div>
                            <span className={`${VERDICT_STYLE[verdict]} px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest flex-shrink-0`}>
                              {verdict}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  {/* Desktop: standard list rows */}
                  <div className="hidden md:block space-y-3">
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
                            <span className={`${VERDICT_STYLE[verdict]} px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest`}>{verdict}</span>
                            {verdict === 'REFUTED' && (
                              <a href="https://cybercrime.gov.in" target="_blank" rel="noopener noreferrer"
                                onClick={e => e.stopPropagation()}
                                className="flex items-center gap-1 text-[9px] font-bold text-error bg-error/10 px-2 py-1 rounded-lg hover:bg-error/20 transition-colors">
                                <span className="material-symbols-outlined text-[10px]">security</span>Report to Cybercrime
                              </a>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </>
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
                      <span className={`px-2 py-0.5 ${VERDICT_STYLE[entry.verdict]} rounded-full text-[9px] font-black uppercase tracking-widest flex-shrink-0 ml-3`}>{entry.verdict}</span>
                    </div>
                  ))}
                  {history.length === 0 && (
                    <div className="text-center py-12 text-on-surface-variant">
                      <span className="material-symbols-outlined text-4xl mb-2 block text-outline">radar</span>
                      <p className="text-sm font-semibold">No trending claims loaded.</p>
                      <p className="text-xs mt-1">Verify your first claim above ↑</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: India Mis-info Pulse */}
          <div className="lg:col-span-4">
            <div className="bg-surface-container-high rounded-[2rem] p-5 md:p-6 shadow-sm space-y-5 md:space-y-6">
              <div className="flex items-center justify-between">
                <h2 className="text-base md:text-lg font-bold font-headline text-on-surface">India Mis-info Pulse</h2>
                <div className="flex items-center gap-1.5 px-2 py-1 bg-error/10 rounded-full">
                  <span className="animate-ping inline-flex h-1.5 w-1.5 rounded-full bg-error opacity-75" />
                  <span className="text-[9px] font-bold text-error uppercase">Live</span>
                </div>
              </div>

              <div className="space-y-3 md:space-y-4">
                {[
                  { label: 'Refuted / False',  count: refuted,   color: 'bg-error',    pct: total ? Math.round((refuted/Math.max(total,1))*100) : 63 },
                  { label: 'Supported / True', count: supported, color: 'bg-tertiary',  pct: total ? Math.round((supported/Math.max(total,1))*100) : 26 },
                  { label: 'Uncertain',         count: uncertain, color: 'bg-secondary', pct: total ? Math.round((uncertain/Math.max(total,1))*100) : 11 },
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
