/**
 * ── Gemini Engine v3 ─────────────────────────────────────────────────────────
 * SINGLE Gemini call — synthesizes all evidence into a structured verdict.
 *
 * KEY FIXES (v3):
 *  1. Detects is_common_fact → prevents "Delhi is capital" from being REFUTED
 *  2. Allows Gemini to use pre-trained knowledge for well-known facts
 *  3. "No evidence" → UNCERTAIN (never REFUTED just from absence of news)
 *  4. Final verdict override rules applied AFTER Gemini response
 *  5. Exports countEvidence + applyFinalVerdictRules for use in Dashboard
 */

import type { FactCheckClaim, NewsArticle, SentimentScore, VerdictLabel } from './api'
import { classifyClaimIntent, extractClaimedYear } from './factEngine'
import type { ViralityResult } from './viralityEngine'

const GEMINI_KEY = import.meta.env.VITE_GEMINI_API_KEY as string | undefined
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent'

// ── Public types ──────────────────────────────────────────────────────────────

export interface GeminiVerdict {
  verdict:        VerdictLabel
  confidence:     number        // 0–100
  explanation:    string
  key_fact:       string
  risk_flag:      boolean
  is_common_fact: boolean       // true = widely known stable fact
  type:           'fact' | 'news' | 'unknown'
  source:         'gemini'
}

export interface EvidenceCounts {
  support_count:    number
  contradict_count: number
  neutral_count:    number
}

// ── Age helpers ───────────────────────────────────────────────────────────────
function ageDays(dateStr: string | undefined): number {
  if (!dateStr) return 999
  return (Date.now() - new Date(dateStr).getTime()) / 86_400_000
}

function ageLabel(days: number): string {
  if (days <= 1)  return 'TODAY'
  if (days <= 3)  return 'BREAKING (≤3d)'
  if (days <= 7)  return 'RECENT (≤7d)'
  if (days <= 30) return 'MODERATE (≤30d)'
  return `OLD (${Math.round(days)}d ago)`
}

// ── Evidence counting ─────────────────────────────────────────────────────────
// Only counts DIRECT contradictions (strong signal), not tangential mentions.

export function countEvidence(
  claims: FactCheckClaim[],
  news:   NewsArticle[]
): EvidenceCounts {
  let support_count = 0, contradict_count = 0, neutral_count = 0

  // Fact-check ratings
  for (const c of claims) {
    for (const r of c.claimReview) {
      const rating = r.textualRating.toLowerCase()
      if (/false|fake|mislead|incorrect|wrong|hoax|fabricat|refuted|not true|inaccurat|baseless|debunked/i.test(rating)) {
        contradict_count++
      } else if (/true|correct|accur|verified|legit|real|supported|mostly true|partly true|half true|factual|confirmed/i.test(rating)) {
        support_count++
      } else {
        neutral_count++
      }
    }
  }

  // News titles only (descriptions are too noisy for stance detection)
  const CONTRA_KW = ['fake', 'hoax', 'false', 'debunked', 'not true', 'fabricated', 'misinformation', 'misleading', 'baseless', 'refuted']
  for (const a of news) {
    const title = (a.title ?? '').toLowerCase()
    if (CONTRA_KW.some(kw => title.includes(kw))) {
      contradict_count++
    } else {
      neutral_count++
    }
  }

  console.log(`[Evidence] support=${support_count} contradict=${contradict_count} neutral=${neutral_count}`)
  return { support_count, contradict_count, neutral_count }
}

// ── Final verdict override logic ──────────────────────────────────────────────
// Applied AFTER Gemini responds. This is the authoritative decision layer.
//
// Priority rules (in order):
//  1. is_common_fact + confidence > 70 → SUPPORTED (e.g. "Modi is PM")
//  2. contradict_count >= 2 AND support = 0 → REFUTED
//  3. support_count >= 2 AND contradict = 0 → SUPPORTED
//  4. REFUTED with no strong evidence → downgrade to UNCERTAIN
//
// 🚨 MOST IMPORTANT: "No strong evidence" ≠ false → UNCERTAIN

export function applyFinalVerdictRules(
  gemini: GeminiVerdict | null,
  counts: EvidenceCounts
): { verdict: VerdictLabel; confidence: number; key_fact: string; explanation: string } | null {
  if (!gemini) return null

  const { support_count, contradict_count } = counts
  let verdict    = gemini.verdict
  let confidence = gemini.confidence

  console.log(`[Gemini] is_common_fact=${gemini.is_common_fact} type=${gemini.type} verdict=${verdict} confidence=${confidence}`)
  console.log(`[Final]  support=${support_count} contradict=${contradict_count}`)

  // Rule 1: Common fact + confident → SUPPORTED regardless of news absence
  if (gemini.is_common_fact && confidence > 70) {
    verdict    = 'SUPPORTED'
    confidence = Math.max(confidence, 82)
    console.log('[Final] Rule 1: is_common_fact + confidence > 70 → SUPPORTED')
  }
  // Rule 2: Multiple direct contradictions, zero support → REFUTED
  else if (contradict_count >= 2 && support_count === 0) {
    verdict = 'REFUTED'
    console.log('[Final] Rule 2: contradict>=2, support=0 → REFUTED')
  }
  // Rule 3: Multiple supporting sources, zero contradiction → SUPPORTED
  else if (support_count >= 2 && contradict_count === 0) {
    verdict    = 'SUPPORTED'
    confidence = Math.max(confidence, 72)
    console.log('[Final] Rule 3: support>=2, contradict=0 → SUPPORTED')
  }
  // Rule 4: Gemini returned REFUTED but there's no strong evidence → UNCERTAIN
  else if (verdict === 'REFUTED' && contradict_count === 0 && !gemini.is_common_fact) {
    verdict    = 'UNCERTAIN'
    confidence = Math.min(confidence, 48)
    console.log('[Final] Rule 4: was REFUTED with no contradictions → UNCERTAIN')
  }

  console.log(`[Final] FINAL verdict=${verdict} confidence=${confidence}`)

  return {
    verdict,
    confidence,
    key_fact:    gemini.key_fact,
    explanation: gemini.explanation,
  }
}

// ── Build structured JSON input for Gemini ────────────────────────────────────
function buildStructuredInput(
  claim:  string,
  claims: FactCheckClaim[],
  news:   NewsArticle[]
): string {
  const recentNews = news.slice(0, 8).map(a => ({
    source:      a.source.name,
    title:       a.title.slice(0, 120),
    date:        a.publishedAt?.slice(0, 10) ?? 'unknown',
    age_label:   ageLabel(ageDays(a.publishedAt)),
    description: (a.description ?? '').slice(0, 180),
  }))

  const factChecks = claims.slice(0, 6).flatMap(c =>
    c.claimReview.slice(0, 2).map(r => ({
      claim:     c.text.slice(0, 120),
      rating:    r.textualRating,
      publisher: r.publisher.name,
      date:      r.reviewDate?.slice(0, 10) ?? 'unknown',
      age_label: ageLabel(ageDays(r.reviewDate)),
    }))
  )

  const intent      = classifyClaimIntent(claim)
  const claimedYear = intent === 'time-specific' ? extractClaimedYear(claim) : null

  return JSON.stringify({
    claim,
    claim_intent: intent,
    claimed_year: claimedYear,
    news_data:    recentNews,
    factcheck_data: factChecks,
  }, null, 2)
}

// ── Build the Gemini prompt ───────────────────────────────────────────────────
function buildPrompt(
  claim:     string,
  claims:    FactCheckClaim[],
  news:      NewsArticle[],
  virality:  ViralityResult,
  sentiment: SentimentScore[]
): string {
  const sentText = sentiment.length
    ? `${sentiment.sort((a, b) => b.score - a.score)[0].label} (${Math.round(sentiment[0].score * 100)}%)`
    : 'Not available'

  const structuredInput = buildStructuredInput(claim, claims, news)

  return `You are FactLens — a professional AI fact-checker for Indian and global claims.

INPUT (structured JSON):
${structuredInput}

SIGNALS: Virality=${virality.score}/100, Sentiment=${sentText}, Evidence=${claims.length} fact-checks + ${news.length} news

YOUR TASK: Analyze the claim. Return a structured JSON verdict.

STEP 1 — IDENTIFY CLAIM TYPE:
Classify as:
  - "fact": Stable factual claim (capitals, leaders, geography, historical events, scientific facts)
  - "news": Recent event or time-specific news claim
  - "unknown": Cannot be determined

STEP 2 — DETECT is_common_fact:
Set is_common_fact=true if:
  - Widely known, stable truth (e.g., "Delhi is capital of India", "Modi is PM since 2014")
  - Established scientific or historical fact
  - Something most educated adults would recognize as true

Set is_common_fact=false for:
  - Recent news events, statistical claims, or obscure/niche facts

STEP 3 — ANALYZE EVIDENCE:
From news_data and factcheck_data:
  - ONLY count DIRECT contradictions (article/rating explicitly disproves claim)
  - Ignore: unrelated news, opinion pieces, tangential mentions
  - A "false" or "fake" rating from a fact-checker = strong contradiction

STEP 4 — VERDICT RULES (follow strictly):
🚨 CRITICAL:
  1. is_common_fact=true + you know it's true → verdict="Supported", confidence≥80
  2. REFUTED only when STRONG direct evidence contradicts the claim
  3. Weak/missing evidence ≠ false → use "Uncertain"
  4. "No news found" is NOT proof of falsity → "Uncertain", never "Refuted"
  5. For stable facts (capitals, PM, geography): USE your pre-trained knowledge

For "general" intent claims about ongoing states (e.g., "Modi is PM"):
  - These are about current/permanent facts, NOT one-time events
  - Do NOT apply event-based logic (do not require news confirmation)
  - If you know it to be true → is_common_fact=true, Supported

EXAMPLES:
  ✅ "Narendra Modi is PM of India" → type="fact", is_common_fact=true, verdict="Supported", confidence=95
  ✅ "Delhi is capital of India" → type="fact", is_common_fact=true, verdict="Supported", confidence=98
  ❌ Claim with 2+ fact-checkers rating false → verdict="Refuted"
  ⚠ Obscure claim, no evidence found → verdict="Uncertain"

Respond with ONLY valid JSON (no markdown, no text outside):
{
  "type": "fact" | "news" | "unknown",
  "is_common_fact": true | false,
  "verdict": "Supported" | "Refuted" | "Uncertain" | "Misleading",
  "confidence": <integer 0-100>,
  "reason": "<2-3 sentences. If is_common_fact, state the well-known fact. If news, cite publisher + age_label>",
  "key_fact": "<Single most important confirmed or corrected fact>"
}`
}

// ── Parse Gemini JSON response safely ────────────────────────────────────────
function parseGeminiResponse(text: string): GeminiVerdict | null {
  try {
    const cleaned = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim()
    const parsed  = JSON.parse(cleaned) as Record<string, unknown>

    // Accept both "Supported" and "SUPPORTED"
    const rawVerdict   = (parsed.verdict as string ?? '').toUpperCase()
    const validVerdicts: VerdictLabel[] = ['SUPPORTED', 'REFUTED', 'MISLEADING', 'UNCERTAIN']
    const verdict: VerdictLabel = validVerdicts.includes(rawVerdict as VerdictLabel)
      ? (rawVerdict as VerdictLabel)
      : 'UNCERTAIN'

    const validTypes = ['fact', 'news', 'unknown']
    const type = validTypes.includes(parsed.type as string)
      ? (parsed.type as GeminiVerdict['type'])
      : 'unknown'

    return {
      verdict,
      confidence:     Math.min(100, Math.max(0, Number(parsed.confidence) || 50)),
      explanation:    String(parsed.reason || parsed.explanation || 'Analysis completed.').slice(0, 600),
      key_fact:       String(parsed.key_fact || 'No key fact identified.').slice(0, 400),
      risk_flag:      Boolean(parsed.risk_flag),
      is_common_fact: Boolean(parsed.is_common_fact),
      type,
      source:         'gemini',
    }
  } catch {
    return null
  }
}

// ── Main export ───────────────────────────────────────────────────────────────
export async function geminiReason(
  claim:     string,
  claims:    FactCheckClaim[],
  news:      NewsArticle[],
  virality:  ViralityResult,
  sentiment: SentimentScore[],
  signal?:   AbortSignal
): Promise<GeminiVerdict | null> {

  if (!GEMINI_KEY) {
    console.warn('[Gemini] ⚠ VITE_GEMINI_API_KEY not set — skipping Gemini layer.')
    return null
  }

  const prompt     = buildPrompt(claim, claims, news, virality, sentiment)
  const controller = new AbortController()
  const timeout    = setTimeout(() => controller.abort(), 12_000)
  signal?.addEventListener('abort', () => controller.abort(), { once: true })

  try {
    const res = await fetch(`${GEMINI_URL}?key=${GEMINI_KEY}`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      signal:  controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature:     0.1,   // deterministic
          topP:            0.8,
          maxOutputTokens: 512,
        },
      }),
    })

    clearTimeout(timeout)

    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText)
      console.warn(`[Gemini] API error ${res.status}:`, err)
      return null
    }

    const data = await res.json() as {
      candidates?: { content?: { parts?: { text?: string }[] } }[]
    }

    const text = data.candidates?.[0]?.content?.parts?.[0]?.text
    if (!text) {
      console.warn('[Gemini] Empty response from API')
      return null
    }

    const parsed = parseGeminiResponse(text)
    if (!parsed) {
      console.warn('[Gemini] Could not parse JSON:', text.slice(0, 200))
      return null
    }

    console.info(`[Gemini] ✅ type=${parsed.type} is_common_fact=${parsed.is_common_fact} verdict=${parsed.verdict} (${parsed.confidence}%)`)
    return parsed

  } catch (err) {
    clearTimeout(timeout)
    if ((err as Error).name === 'AbortError') {
      console.warn('[Gemini] ⏱ Timed out or aborted after 12s')
    } else {
      console.warn('[Gemini] Network error:', (err as Error).message)
    }
    return null
  }
}
