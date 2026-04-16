/**
 * ── Gemini Engine ─────────────────────────────────────────────────────────────
 * Acts as the FINAL reasoning layer — only called AFTER all other APIs complete.
 * Uses Gemini 2.0 Flash to synthesize evidence into a structured verdict.
 *
 * SAFETY RULES (enforced via prompt):
 *  - Must base verdict ONLY on provided evidence, not internal knowledge
 *  - If < 2 pieces of evidence → returns UNCERTAIN with low confidence
 *  - Never confidently refutes/supports without API evidence
 */

import type { FactCheckClaim, NewsArticle, SentimentScore, VerdictLabel } from './api'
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

// ── Format fact-check evidence for the prompt ─────────────────────────────────
function formatFactChecks(claims: FactCheckClaim[]): string {
  if (!claims.length) return 'None available.'
  return claims
    .slice(0, 6)
    .flatMap(c =>
      c.claimReview.slice(0, 2).map(r =>
        `• "${c.text.slice(0, 100)}" — Rated "${r.textualRating}" by ${r.publisher.name}`
      )
    )
    .join('\n')
}

// ── Format news evidence for the prompt ──────────────────────────────────────
function formatNews(articles: NewsArticle[]): string {
  if (!articles.length) return 'None available.'
  return articles
    .slice(0, 5)
    .map(a => `• ${a.source.name}: "${a.title.slice(0, 100)}" [${a.publishedAt?.slice(0, 10) ?? 'n/a'}]`)
    .join('\n')
}

// ── Format sentiment for the prompt ──────────────────────────────────────────
function formatSentiment(sentiment: SentimentScore[]): string {
  if (!sentiment.length) return 'Not available.'
  const top = sentiment.sort((a, b) => b.score - a.score)[0]
  return `${top.label} (${Math.round(top.score * 100)}% confidence)`
}

// ── Parse Gemini JSON response safely ────────────────────────────────────────
function parseGeminiResponse(text: string): GeminiVerdict | null {
  try {
    // Strip markdown code fences if present
    const cleaned = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim()
    const parsed = JSON.parse(cleaned) as Record<string, unknown>

    const verdict = (parsed.verdict as string)?.toUpperCase()
    const validVerdicts: VerdictLabel[] = ['SUPPORTED', 'REFUTED', 'MISLEADING', 'UNCERTAIN']

    return {
      verdict: validVerdicts.includes(verdict as VerdictLabel)
        ? (verdict as VerdictLabel)
        : 'UNCERTAIN',
      confidence: Math.min(100, Math.max(0, Number(parsed.confidence) || 50)),
      explanation: String(parsed.explanation || 'Analysis completed.').slice(0, 500),
      key_fact: String(parsed.key_fact || 'No key fact identified.').slice(0, 300),
      risk_flag: Boolean(parsed.risk_flag),
      source: 'gemini',
    }
  } catch {
    return null
  }
}

// ── Build the prompt ──────────────────────────────────────────────────────────
function buildPrompt(
  claim: string,
  claims: FactCheckClaim[],
  news: NewsArticle[],
  virality: ViralityResult,
  sentiment: SentimentScore[]
): string {
  const fcText   = formatFactChecks(claims)
  const newsText = formatNews(news)
  const sentText = formatSentiment(sentiment)
  const hasEvidence = claims.length > 0 || news.length > 0

  return `You are a professional fact-checking AI for the FactLens platform, specializing in Indian misinformation detection.

CLAIM TO VERIFY:
"${claim}"

EVIDENCE COLLECTED:
━━━━━━━━━━━
Fact-check results (${claims.length} results from Google Fact Check API):
${fcText}

News coverage (${news.length} articles from NewsAPI, prioritized by recency):
${newsText}

Virality signal: ${virality.score}/100 — ${virality.label}
Sentiment: ${sentText}
Evidence available: ${hasEvidence ? 'YES' : 'NO — insufficient data'}
━━━━━━━━━━━

RULES (strictly follow):
1. Base your verdict ONLY on the evidence above — NOT your internal knowledge
2. If fact-check results CLEARLY refute → verdict: "REFUTED"
3. If fact-check results CLEARLY support → verdict: "SUPPORTED"
4. If the claim is misleading/cherry-picked but not fully false → verdict: "MISLEADING"
5. If evidence is insufficient (${!hasEvidence ? 'NO data available' : 'mixed signals'}) → verdict: "UNCERTAIN"
6. Do NOT return UNCERTAIN if there is clear fact-check evidence
7. risk_flag = true if the claim is dangerous (health, election, violence, deepfake)
8. Confidence must reflect evidence strength (0-100):
   - Clear refutation/support: 75-95
   - Partial evidence: 50-74
   - No evidence: 25-49
9. Prioritize RECENT news evidence over older articles

Respond with ONLY valid JSON (no markdown, no explanation outside JSON):
{
  "verdict": "SUPPORTED" | "REFUTED" | "MISLEADING" | "UNCERTAIN",
  "confidence": <integer 0-100>,
  "explanation": "<2-3 sentences citing specific evidence, mention publisher names and dates>",
  "key_fact": "<The single most important corrected or confirmed fact>",
  "risk_flag": <true | false>
}`
}

// ── Main export ───────────────────────────────────────────────────────────────
/**
 * Run Gemini as the final reasoning layer.
 * Returns null if: no API key, API fails, or response can't be parsed.
 * The caller must gracefully fall back to factEngine result on null.
 * @param signal Optional AbortSignal to cancel the request
 */
export async function geminiReason(
  claim: string,
  claims: FactCheckClaim[],
  news: NewsArticle[],
  virality: ViralityResult,
  sentiment: SentimentScore[],
  signal?: AbortSignal
): Promise<GeminiVerdict | null> {
  if (!GEMINI_KEY) {
    console.warn('[Gemini] VITE_GEMINI_API_KEY not set — skipping Gemini reasoning')
    return null
  }

  const prompt = buildPrompt(claim, claims, news, virality, sentiment)

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10000) // 10s timeout (was 15s)
  // Link to parent abort signal
  signal?.addEventListener('abort', () => controller.abort())

  try {
    const res = await fetch(`${GEMINI_URL}?key=${GEMINI_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,        // deterministic
          topP: 0.8,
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
      console.warn('[Gemini] Empty response')
      return null
    }

    const parsed = parseGeminiResponse(text)
    if (!parsed) {
      console.warn('[Gemini] Could not parse JSON from:', text)
      return null
    }

    console.info(`[Gemini] Verdict: ${parsed.verdict} (${parsed.confidence}% confidence)`)
    return parsed

  } catch (err) {
    clearTimeout(timeout)
    if ((err as Error).name === 'AbortError') {
      console.warn('[Gemini] Timed out or aborted')
    } else {
      console.warn('[Gemini] Network error:', err)
    }
    return null
  }
}
