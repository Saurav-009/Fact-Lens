/**
 * ── Gemini Engine ─────────────────────────────────────────────────────────────
 * MANDATORY final reasoning layer — always called after all other APIs complete.
 * Uses Gemini 2.0 Flash to synthesize evidence into a structured verdict.
 *
 * CRITICAL RULES:
 *  - Receives structured JSON input with recency metadata on every item
 *  - Instructed to weight MOST RECENT + MOST CONSISTENT evidence
 *  - Returns null only if: no API key, API fails, or response can't be parsed
 *  - Caller MUST still use factEngine as fallback when null is returned
 */

import type { FactCheckClaim, NewsArticle, SentimentScore, VerdictLabel } from './api'
import { classifyClaimIntent, extractClaimedYear } from './factEngine'
import type { ViralityResult } from './viralityEngine'

const GEMINI_KEY = import.meta.env.VITE_GEMINI_API_KEY as string | undefined
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent'

export interface GeminiVerdict {
  verdict: VerdictLabel
  confidence: number        // 0–100
  explanation: string       // 2–3 sentence human-readable explanation
  key_fact: string          // Corrected or confirmed key fact
  risk_flag: boolean        // true if content is dangerous/sensational
  source: 'gemini'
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

// ── Build structured JSON input for Gemini ──────────────────────────────────
function buildStructuredInput(
  claim: string,
  claims: FactCheckClaim[],
  news: NewsArticle[]
): string {
  // Build recent_news array with recency metadata
  const recentNews = news.slice(0, 8).map(a => ({
    source:      a.source.name,
    title:       a.title.slice(0, 120),
    date:        a.publishedAt?.slice(0, 10) ?? 'unknown',
    age_label:   ageLabel(ageDays(a.publishedAt)),
    description: (a.description ?? '').slice(0, 200),
  }))

  // Build fact_checks array with recency metadata
  const factChecks = claims.slice(0, 6).flatMap(c =>
    c.claimReview.slice(0, 2).map(r => ({
      claim:     c.text.slice(0, 120),
      rating:    r.textualRating,
      publisher: r.publisher.name,
      date:      r.reviewDate?.slice(0, 10) ?? 'unknown',
      age_label: ageLabel(ageDays(r.reviewDate)),
    }))
  )

  // Claim intelligence metadata
  const intent     = classifyClaimIntent(claim)
  const claimedYear = intent === 'time-specific' ? extractClaimedYear(claim) : null

  return JSON.stringify({
    claim,
    claim_intent:  intent,          // 'general' | 'time-specific' | 'recent'
    claimed_year:  claimedYear,     // e.g. "2026" or null
    recent_news:   recentNews,
    fact_checks:   factChecks,
  }, null, 2)
}

// ── Build the mandatory Gemini prompt ─────────────────────────────────────────
function buildPrompt(
  claim: string,
  claims: FactCheckClaim[],
  news: NewsArticle[],
  virality: ViralityResult,
  sentiment: SentimentScore[]
): string {
  const hasEvidence = claims.length > 0 || news.length > 0
  const sentText = sentiment.length
    ? `${sentiment.sort((a, b) => b.score - a.score)[0].label} (${Math.round(sentiment[0].score * 100)}%)`
    : 'Not available'

  const structuredInput = buildStructuredInput(claim, claims, news)

  return `You are FactLens — a professional AI fact-checker specializing in Indian and global misinformation detection.

INPUT (structured JSON):
${structuredInput}

ADDITIONAL SIGNALS:
- Virality score: ${virality.score}/100 (${virality.label})
- Sentiment: ${sentText}
- Total evidence: ${claims.length} fact-check(s) + ${news.length} news article(s)

INSTRUCTION:
Give your verdict based on the MOST RECENT and MOST CONSISTENT evidence.
Give HIGHER PRIORITY to:
  1. News articles labeled BREAKING or RECENT (≤7 days)
  2. Fact-checks labeled BREAKING or RECENT (≤7 days)
  3. Multiple sources agreeing on the same conclusion
Give LOWER PRIORITY to:
  - OLD fact-checks (>30 days) when fresh news contradicts them
  - Single-source claims with no corroboration

🧠 CLAIM INTENT RULES (most important — follow strictly):

If claim_intent = "general" (e.g. "Asha Bhosle passed away"):
  - The question is: HAS this event ever happened?
  - If ≥3 fresh news articles exist but NONE mention this event → REFUTED
  - If news articles DO confirm the event → SUPPORTED
  - Do NOT return SUPPORTED just because the person/topic exists in news

If claim_intent = "time-specific" (e.g. "Asha Bhosle passed away in 2026"):
  - The question is: Did this happen IN the specific year (claimed_year)?
  - If no death/event news exists → REFUTED
  - If event news exists but does NOT match claimed_year → REFUTED (year mismatch)
  - If event news explicitly confirms claimed_year → SUPPORTED

If claim_intent = "recent" (e.g. "Asha Bhosle just passed away"):
  - Prioritise BREAKING / TODAY labeled news only
  - Older news = low confidence

GENERAL RULES (apply after claim intent check):
1. Base verdict ONLY on the evidence above — NOT your pre-trained knowledge
2. REFUTED if: fact-checks or ≥2 fresh news articles clearly debunk the claim
3. SUPPORTED if: multiple credible sources confirm the claim exactly
4. MISLEADING if: claim is partially true but framed deceptively
5. UNCERTAIN if: evidence is insufficient, absent, or completely contradictory
6. Do NOT return UNCERTAIN if there is clear recent evidence one way or another
7. risk_flag = true if claim is about health, elections, violence, or deepfakes
8. Confidence scoring (0–100):
   - Clear recent proof (BREAKING/RECENT): 75–95
   - Moderate/older evidence: 50–74
   - Weak or absent evidence: 20–49
9. In explanation, cite publisher names AND the age_label of the evidence used

Respond with ONLY valid JSON — no markdown, no text outside the JSON:
{
  "verdict": "SUPPORTED" | "REFUTED" | "MISLEADING" | "UNCERTAIN",
  "confidence": <integer 0-100>,
  "explanation": "<2-3 sentences citing specific evidence with publisher names and age labels>",
  "key_fact": "<The single most important corrected or confirmed fact>",
  "risk_flag": <true | false>
}`
}

// ── Parse Gemini JSON response safely ────────────────────────────────────────
function parseGeminiResponse(text: string): GeminiVerdict | null {
  try {
    const cleaned = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim()
    const parsed  = JSON.parse(cleaned) as Record<string, unknown>

    const verdict = (parsed.verdict as string)?.toUpperCase()
    const validVerdicts: VerdictLabel[] = ['SUPPORTED', 'REFUTED', 'MISLEADING', 'UNCERTAIN']

    return {
      verdict: validVerdicts.includes(verdict as VerdictLabel)
        ? (verdict as VerdictLabel)
        : 'UNCERTAIN',
      confidence:  Math.min(100, Math.max(0, Number(parsed.confidence) || 50)),
      explanation: String(parsed.explanation || 'Analysis completed.').slice(0, 600),
      key_fact:    String(parsed.key_fact    || 'No key fact identified.').slice(0, 400),
      risk_flag:   Boolean(parsed.risk_flag),
      source:      'gemini',
    }
  } catch {
    return null
  }
}

// ── Main export ───────────────────────────────────────────────────────────────
/**
 * MANDATORY final reasoning layer — runs after factEngine + news fetch complete.
 *
 * Returns null ONLY if:
 *  - VITE_GEMINI_API_KEY is not set
 *  - Network / API error occurs
 *  - Response JSON cannot be parsed
 *
 * Caller MUST fall back to factEngine verdict when null is returned.
 *
 * @param signal  Optional AbortSignal to cancel the request
 */
export async function geminiReason(
  claim:     string,
  claims:    FactCheckClaim[],
  news:      NewsArticle[],
  virality:  ViralityResult,
  sentiment: SentimentScore[],
  signal?:   AbortSignal
): Promise<GeminiVerdict | null> {

  if (!GEMINI_KEY) {
    console.warn('[Gemini] ⚠ VITE_GEMINI_API_KEY not set — Gemini layer SKIPPED. Falling back to factEngine.')
    return null
  }

  const prompt = buildPrompt(claim, claims, news, virality, sentiment)

  const controller = new AbortController()
  const timeout    = setTimeout(() => controller.abort(), 12_000)  // 12s timeout
  signal?.addEventListener('abort', () => controller.abort(), { once: true })

  try {
    const res = await fetch(`${GEMINI_URL}?key=${GEMINI_KEY}`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      signal:  controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature:     0.1,   // deterministic — critical for fact-checking
          topP:            0.8,
          maxOutputTokens: 768,   // slightly higher for richer explanations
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
      console.warn('[Gemini] Could not parse JSON from response:', text.slice(0, 200))
      return null
    }

    console.info(`[Gemini] ✅ Verdict: ${parsed.verdict} (${parsed.confidence}% confidence) | risk=${parsed.risk_flag}`)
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
