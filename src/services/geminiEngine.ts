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
import { classifyClaimIntent, extractClaimedYear, type EvidenceItem, type EvidenceStance } from './factEngine'
import type { ViralityResult } from './viralityEngine'

const VERIFY_ENDPOINT = '/.netlify/functions/verify'

// ── Public types ──────────────────────────────────────────────────────────────

export type GeminiSentimentLabel = 'Neutral' | 'Alarmist' | 'Misleading' | 'Positive' | 'Negative'

export interface ArticleStanceItem {
  index:  number
  title?: string
  url?:   string
  stance: EvidenceStance
}

export interface GeminiVerdict {
  verdict:            VerdictLabel
  confidence:         number        // 0–100
  explanation:        string
  key_fact:           string
  risk_flag:          boolean
  is_common_fact:     boolean       // true = widely known stable fact
  type:               'fact' | 'news' | 'unknown'
  source:             'gemini'
  sensationalism_score?: number     // 0–10 (0 = neutral/factual, 10 = extreme clickbait)
  sentiment_label?:   GeminiSentimentLabel
  article_stances:    ArticleStanceItem[]
  grounding_sources?: Array<{ title: string; url: string }>
}

function normKey(str?: string): string {
  return (str ?? '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 80)
}

function normUrl(url?: string): string {
  return (url ?? '').toLowerCase().split('?')[0].replace(/\/+$/, '').trim()
}

/** Override heuristic evidence stances with Gemini's semantic stance classification (URL/title first, then index) */
export function applyGeminiArticleStances(
  evidenceLog:    EvidenceItem[],
  articleStances?: ArticleStanceItem[],
  verdict?:       VerdictLabel
): EvidenceItem[] {
  if (!evidenceLog.length || !articleStances?.length) return evidenceLog

  const stanceByUrl   = new Map<string, EvidenceStance>()
  const stanceByTitle = new Map<string, EvidenceStance>()
  const stanceByIndex = new Map<number, EvidenceStance>()

  for (const item of articleStances) {
    if (item.stance !== 'SUPPORTING' && item.stance !== 'CONTRADICTING' && item.stance !== 'NEUTRAL') continue
    const uk = normUrl(item.url)
    const tk = normKey(item.title)
    if (uk) stanceByUrl.set(uk, item.stance)
    if (tk) stanceByTitle.set(tk, item.stance)
    if (Number.isInteger(item.index) && item.index >= 0 && item.index < evidenceLog.length) {
      stanceByIndex.set(item.index, item.stance)
    }
  }

  if (stanceByUrl.size === 0 && stanceByTitle.size === 0 && stanceByIndex.size === 0) return evidenceLog

  const debugRows: Array<{ index: number; source: string; title: string; heuristicStance: EvidenceStance; geminiStance: EvidenceStance | 'none' }> = []

  const updated = evidenceLog.map((item, idx) => {
    const geminiStance =
      (item.url ? stanceByUrl.get(normUrl(item.url)) : undefined) ??
      stanceByTitle.get(normKey(item.title)) ??
      stanceByIndex.get(idx)

    debugRows.push({
      index:           idx,
      source:          item.source,
      title:           item.title.slice(0, 70),
      heuristicStance: item.stance,
      geminiStance:    geminiStance ?? 'none',
    })

    return geminiStance ? { ...item, stance: geminiStance } : item
  })

  console.info('[Stances]', debugRows)

  const priorityOrder = (s: EvidenceStance): number => {
    if (verdict === 'REFUTED')   return s === 'CONTRADICTING' ? 0 : s === 'NEUTRAL' ? 1 : 2
    if (verdict === 'SUPPORTED') return s === 'SUPPORTING'    ? 0 : s === 'NEUTRAL' ? 1 : 2
    return s === 'NEUTRAL' ? 0 : s === 'SUPPORTING' ? 1 : 2
  }

  return [...updated].sort((a, b) => priorityOrder(a.stance) - priorityOrder(b.stance))
}

/** Convert Gemini sensationalism_score (0–10) + sentiment_label into SentimentScore[] for UI */
export function geminiToSentimentScores(
  sensationalismScore?: number,
  sentimentLabel?: GeminiSentimentLabel
): SentimentScore[] {
  const sens = Math.min(10, Math.max(0, Number.isFinite(sensationalismScore) ? Number(sensationalismScore) : 1))
  const neg = Math.round((sens / 10) * 100) / 100
  const pos = sentimentLabel === 'Positive'
    ? Math.max(0.25, Math.round((1 - neg) * 100) / 100)
    : sentimentLabel === 'Neutral'
      ? Math.round(((1 - neg) * 0.5) * 100) / 100
      : Math.round(((1 - neg) * 0.2) * 100) / 100
  const neu = Math.max(0, Math.round((1 - neg - pos) * 100) / 100)
  return [
    { label: 'negative', score: neg },
    { label: 'positive', score: pos },
    { label: 'neutral',  score: neu },
  ]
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

  // Rule 1: Common fact + confident → respect Gemini's verdict (Supported OR Refuted)
  if (gemini.is_common_fact && confidence > 70) {
    confidence = Math.max(confidence, 82)
    console.log(`[Final] Rule 1: is_common_fact + confidence > 70 → keeping Gemini verdict=${verdict}`)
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
  claim:       string,
  claims:      FactCheckClaim[],
  news:        NewsArticle[],
  evidenceLog?: EvidenceItem[]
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

  const evidenceItems = (evidenceLog && evidenceLog.length > 0)
    ? evidenceLog.map((e, index) => ({
        index,
        source:  e.source,
        title:   e.title.slice(0, 140),
        snippet: (e.insight ?? e.summary ?? '').slice(0, 180),
        url:     e.url,
      }))
    : [
        ...factChecks.map(f => ({ source: f.publisher, title: f.claim, snippet: `Rated: ${f.rating}`, url: undefined as string | undefined })),
        ...recentNews.map(n => ({ source: n.source, title: n.title, snippet: n.description, url: undefined as string | undefined })),
      ].slice(0, 6).map((e, index) => ({ index, ...e }))

  const intent      = classifyClaimIntent(claim)
  const claimedYear = intent === 'time-specific' ? extractClaimedYear(claim) : null

  return JSON.stringify({
    claim,
    claim_intent:   intent,
    claimed_year:   claimedYear,
    evidence_items: evidenceItems,
    news_data:      recentNews,
    factcheck_data: factChecks,
  }, null, 2)
}

// ── Build the Gemini prompt ───────────────────────────────────────────────────
function buildPrompt(
  claim:       string,
  claims:      FactCheckClaim[],
  news:        NewsArticle[],
  virality:    ViralityResult,
  sentiment:   SentimentScore[],
  evidenceLog?: EvidenceItem[]
): string {
  const sentText = sentiment.length
    ? `${sentiment.sort((a, b) => b.score - a.score)[0].label} (${Math.round(sentiment[0].score * 100)}%)`
    : 'Not available'

  const structuredInput = buildStructuredInput(claim, claims, news, evidenceLog)

  const currentDate = new Date().toISOString().slice(0, 10)

  return `You are FactLens — a professional AI fact-checker for Indian and global claims.
Current Date: ${currentDate} (IST)
IMPORTANT DATE RULE: Events on or before ${currentDate} are NOT future events. Evaluate them using the provided news/fact-checks AND any live Google Search grounding results. Never dismiss a 2026 or earlier event as a "future event" if it is on or before ${currentDate}.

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
Set is_common_fact=true if the claim is about:
  - Established general knowledge or geography (e.g., "Delhi is capital of India")
  - Historical facts, dates, or past/current office holders (e.g., "Narendra Modi became PM in 2014", "Narendra Modi became PM in 2016")
  - Well-known legal or constitutional rules (e.g., citizenship requirements for elections)
Set is_common_fact=true REGARDLESS of whether the claim itself is Supported OR Refuted.

Set is_common_fact=false for:
  - Recent news events, statistical claims, or obscure/niche facts

STEP 3 — TEMPORAL, HISTORICAL & CONSTITUTIONAL CHECKS:
  - Always evaluate claimed_year and all specific dates, office holders, and legal/constitutional impossibilities.
  - If a claim states a wrong historical date or year (e.g. "Narendra Modi became PM in 2016" when he took office in May 2014), verdict MUST be "Refuted" with is_common_fact=true.
  - If a claim asserts a legal or constitutional impossibility (e.g. "Donald Trump is gonna run for Indian election" when non-citizens cannot contest Indian elections), verdict MUST be "Refuted" with is_common_fact=true.
  - Distinguish current office holders from past office holders.

STEP 4 — ANALYZE EVIDENCE & CLASSIFY ARTICLE STANCES:
From news_data, factcheck_data, and evidence_items (numbered 0, 1, 2, ...):
  - ONLY count DIRECT contradictions or confirmations (article/rating explicitly disproves or confirms the exact claim)
  - Ignore: unrelated news, opinion pieces, tangential mentions of the same person
  - A "false" or "fake" rating from a fact-checker = strong contradiction
  - For EACH item in evidence_items, classify its stance in "article_stances" (include "index", "title", and "url" if present):
    - "CONTRADICTING": ONLY if its OWN headline or snippet explicitly refutes, debunks, denies, says "False", reports the attempt was blocked/failed, or states the factual opposite of the claim.
    - "SUPPORTING": ONLY if its OWN headline or snippet explicitly confirms the claim.
    - "NEUTRAL": An article that merely covers the same event, quotes a statement of intent (e.g., "will return"), or gives background context MUST be marked "NEUTRAL" — even if the overall verdict is "REFUTED".

STEP 5 — VERDICT, CONFIDENCE & KEY FACT RULES (follow strictly):
🚨 CRITICAL:
  1. is_common_fact=true + you know it's true → verdict="Supported", confidence≥80
  2. is_common_fact=true + you know it's false (wrong date, wrong office holder, constitutional impossibility) → verdict="Refuted", confidence≥80
  3. For non-common-fact claims: REFUTED only when STRONG direct evidence contradicts the claim
  4. Weak/missing evidence ≠ false → use "Uncertain" ("No news found" is NOT proof of falsity)
  5. confidence (0–100) is how certain you are in your VERDICT (whether Supported, Refuted, or Uncertain) — NOT the claim's truthiness.
  6. key_fact MUST directly answer the exact claim submitted (e.g. stating the correct appointment year or constitutional rule). NEVER copy an unrelated snippet from a retrieved article.

For "general" intent claims about ongoing states (e.g., "Modi is PM"):
  - These are about current/permanent facts, NOT one-time events
  - Do NOT apply event-based logic (do not require news confirmation)
  - If you know it to be true → is_common_fact=true, Supported

EXAMPLES:
  ✅ "Narendra Modi is PM of India" → type="fact", is_common_fact=true, verdict="Supported", confidence=95
  ✅ "Delhi is capital of India" → type="fact", is_common_fact=true, verdict="Supported", confidence=98
  ❌ "Narendra Modi became PM in 2016" → type="fact", is_common_fact=true, verdict="Refuted", confidence=95, key_fact="Narendra Modi first became Prime Minister of India on 26 May 2014, not 2016."
  ❌ "Donald Trump is gonna run for Indian election" → type="fact", is_common_fact=true, verdict="Refuted", confidence=95, key_fact="Under the Constitution of India and Representation of the People Act, only Indian citizens can contest Indian elections."
  ❌ Claim with 2+ fact-checkers rating false → verdict="Refuted"
  ⚠ Obscure recent claim, no evidence found → verdict="Uncertain"

Respond with ONLY valid JSON (no markdown, no text outside):
{
  "type": "fact" | "news" | "unknown",
  "is_common_fact": true | false,
  "verdict": "Supported" | "Refuted" | "Uncertain" | "Misleading",
  "confidence": <integer 0-100 representing certainty in the verdict>,
  "sensationalism_score": <integer 0-10 where 0 is neutral/factual tone and 10 is extreme sensationalism/clickbait>,
  "sentiment_label": "Neutral" | "Alarmist" | "Misleading" | "Positive" | "Negative",
  "article_stances": [{ "index": 0, "title": "<exact item title>", "url": "<item url if present>", "stance": "SUPPORTING" | "CONTRADICTING" | "NEUTRAL" }],
  "reason": "<2-3 sentences. If is_common_fact, state the well-known fact. If news, cite publisher + age_label>",
  "key_fact": "<Single most important confirmed or corrected fact that DIRECTLY answers the submitted claim>"
}`
}

// ── Parse Gemini JSON response safely ────────────────────────────────────────
function parseGeminiResponse(text: string): GeminiVerdict | null {
  try {
    let cleaned = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim()
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(cleaned) as Record<string, unknown>
    } catch {
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/)
      if (!jsonMatch) return null
      parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>
    }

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

    const validSentiments: GeminiSentimentLabel[] = ['Neutral', 'Alarmist', 'Misleading', 'Positive', 'Negative']
    const rawSent = String(parsed.sentiment_label ?? '')
    const sentiment_label = validSentiments.includes(rawSent as GeminiSentimentLabel)
      ? (rawSent as GeminiSentimentLabel)
      : undefined
    const rawSens = Number(parsed.sensationalism_score)
    const sensationalism_score = Number.isFinite(rawSens)
      ? Math.min(10, Math.max(0, Math.round(rawSens)))
      : undefined

    const validStances: EvidenceStance[] = ['SUPPORTING', 'CONTRADICTING', 'NEUTRAL']
    const article_stances: ArticleStanceItem[] = Array.isArray(parsed.article_stances)
      ? (parsed.article_stances as unknown[])
          .filter((item): item is Record<string, unknown> =>
            Boolean(item && typeof item === 'object' && typeof (item as Record<string, unknown>).index === 'number' && typeof (item as Record<string, unknown>).stance === 'string')
          )
          .map(item => ({
            index:  item.index as number,
            title:  typeof item.title === 'string' ? item.title : undefined,
            url:    typeof item.url === 'string' ? item.url : undefined,
            stance: String(item.stance).toUpperCase() as EvidenceStance,
          }))
          .filter(item => validStances.includes(item.stance))
      : []

    return {
      verdict,
      confidence:     Math.min(100, Math.max(0, Number(parsed.confidence) || 50)),
      explanation:    String(parsed.reason || parsed.explanation || 'Analysis completed.').slice(0, 600),
      key_fact:       String(parsed.key_fact || 'No key fact identified.').slice(0, 400),
      risk_flag:      Boolean(parsed.risk_flag),
      is_common_fact: Boolean(parsed.is_common_fact),
      type,
      source:         'gemini',
      sensationalism_score,
      sentiment_label,
      article_stances,
    }
  } catch {
    return null
  }
}

// ── Main export ───────────────────────────────────────────────────────────────
export async function geminiReason(
  claim:       string,
  claims:      FactCheckClaim[],
  news:        NewsArticle[],
  virality:    ViralityResult,
  sentiment:   SentimentScore[],
  signal?:     AbortSignal,
  evidenceLog?: EvidenceItem[]
): Promise<GeminiVerdict | null> {

  const prompt     = buildPrompt(claim, claims, news, virality, sentiment, evidenceLog)
  const controller = new AbortController()
  const timeout    = setTimeout(() => controller.abort(), 12_000)
  signal?.addEventListener('abort', () => controller.abort(), { once: true })

  try {
    const res = await fetch(VERIFY_ENDPOINT, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      signal:  controller.signal,
      body: JSON.stringify({ prompt }),
    })

    clearTimeout(timeout)

    if (!res.ok) {
      const err = await res.text().catch(() => res.statusText)
      console.error(`[FactLens Gemini] Verify function error ${res.status}:`, err)
      return null
    }

    const data = await res.json() as {
      candidates?: {
        content?: { parts?: { text?: string }[] }
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>
        }
      }[]
    }

    const candidate = data.candidates?.[0]
    const text = candidate?.content?.parts?.[0]?.text
    if (!text) {
      console.error('[FactLens Gemini] Empty response from API:', JSON.stringify(data).slice(0, 300))
      return null
    }

    const parsed = parseGeminiResponse(text)
    if (!parsed) {
      console.error('[FactLens Gemini] Could not parse JSON:', text.slice(0, 300))
      return null
    }

    const groundingSources = (candidate?.groundingMetadata?.groundingChunks ?? [])
      .map(c => ({ title: c.web?.title?.trim() ?? '', url: c.web?.uri?.trim() ?? '' }))
      .filter(s => s.url)
      .slice(0, 6)

    if (groundingSources.length > 0) {
      parsed.grounding_sources = groundingSources
      console.info(`[FactLens Gemini] Grounding sources (${groundingSources.length}):`, groundingSources)
    }

    console.info(`[FactLens Gemini] ✅ type=${parsed.type} is_common_fact=${parsed.is_common_fact} verdict=${parsed.verdict} (${parsed.confidence}%)`)
    return parsed

  } catch (err) {
    clearTimeout(timeout)
    if ((err as Error).name === 'AbortError') {
      console.error('[FactLens Gemini] Timed out or aborted after 12s')
    } else {
      console.error('[FactLens Gemini] Network error:', (err as Error).message)
    }
    return null
  }
}
