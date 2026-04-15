/**
 * ── Virality Score Engine ────────────────────────────────────────────────────
 * Computes a 0-100 virality score entirely on the frontend using available signals:
 *  - Sensational keywords in the claim text
 *  - Sentiment negativity level
 *  - Number of news articles found (NewsAPI results)
 *  - Number of fact-check records found (Google Fact Check API results)
 */

export type ViralityLabel = 'Normal' | 'Rising' | 'Exploding'

export interface ViralityResult {
  score: number           // 0-100
  label: ViralityLabel    // Normal (<40) | Rising (40-70) | Exploding (>70)
  factors: string[]       // human-readable reasons
}

// Keywords that indicate sensational / viral content
const SENSATIONAL_KEYWORDS = [
  'ban', 'banned', 'bans', 'urgent', 'breaking', 'exclusive', 'leaked',
  'dead', 'dies', 'killed', 'murder', 'arrest', 'arrested', 'emergency',
  'virus', 'cancer', 'cure', 'miracle', 'exposed', 'caught', 'shocking',
  'blast', 'attack', 'terror', 'riot', 'fake', 'scam', 'fraud',
  'conspiracy', 'cover-up', 'coverup', 'secret', 'classified',
  'end of', 'collapse', 'crisis', 'catastrophe', 'war', 'bomb',
  'लीक', 'प्रतिबंध', 'मौत', 'गिरफ्तार', 'वायरल',  // Hindi sensational words
]

// Temporal urgency words boost virality
const URGENCY_WORDS = [
  'today', 'now', 'alert', 'warning', 'immediately', 'just in',
  'breaking news', 'latest', 'confirmed', 'official',
]

// Uses deterministic hash so same claim always gets same base score (no randomness)
function deterministicBase(text: string): number {
  let h = 5381
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h) ^ text.charCodeAt(i)
    h = h & h  // Convert to 32-bit int
  }
  return 20 + (Math.abs(h) % 25) // base range: 20-45
}

export function computeViralityScore(
  claim: string,
  newsCount: number,
  factCheckCount: number,
  sentimentNegativity: number = 0,  // 0-1, from HuggingFace NEGATIVE score
): ViralityResult {
  const lower = claim.toLowerCase()
  const factors: string[] = []
  let score = deterministicBase(claim)

  // ── Factor 1: Sensational keywords ──────────────────────────────────────
  const sensationalMatches = SENSATIONAL_KEYWORDS.filter(kw => lower.includes(kw))
  if (sensationalMatches.length > 0) {
    const boost = Math.min(sensationalMatches.length * 8, 24)
    score += boost
    factors.push(`Sensational language detected (${sensationalMatches.slice(0, 3).join(', ')})`)
  }

  // ── Factor 2: Urgency words ──────────────────────────────────────────────
  const urgencyMatches = URGENCY_WORDS.filter(kw => lower.includes(kw))
  if (urgencyMatches.length > 0) {
    const boost = Math.min(urgencyMatches.length * 5, 15)
    score += boost
    factors.push(`Urgency signals present`)
  }

  // ── Factor 3: Negative sentiment ────────────────────────────────────────
  if (sentimentNegativity > 0.6) {
    score += Math.round(sentimentNegativity * 20)
    factors.push(`High negativity sentiment (${Math.round(sentimentNegativity * 100)}%)`)
  }

  // ── Factor 4: News coverage ──────────────────────────────────────────────
  if (newsCount >= 5) {
    score += 15
    factors.push(`High news coverage (${newsCount} articles)`)
  } else if (newsCount >= 2) {
    score += 8
    factors.push(`Moderate news coverage (${newsCount} articles)`)
  }

  // ── Factor 5: Fact-check attention ──────────────────────────────────────
  if (factCheckCount >= 3) {
    score += 12
    factors.push(`Multiple fact-checkers flagged (${factCheckCount})`)
  } else if (factCheckCount >= 1) {
    score += 6
    factors.push(`Fact-checkers engaged (${factCheckCount})`)
  }

  // ── Factor 6: Claim length (short viral claims spread faster) ───────────
  if (claim.length < 80 && claim.length > 10) {
    score += 5
    factors.push('Short, shareable claim format')
  }

  // ── Clamp to 0-100 ──────────────────────────────────────────────────────
  score = Math.min(100, Math.max(0, score))

  let label: ViralityLabel = 'Normal'
  if (score > 70) label = 'Exploding'
  else if (score > 40) label = 'Rising'

  if (factors.length === 0) factors.push('No viral indicators detected')

  return { score, label, factors }
}
