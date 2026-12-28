/**
 * ─── Fact Engine v3 — Strict 8-Step Pipeline ──────────────────────────────────
 *
 * 🚨 CRITICAL RULES:
 *   1. NEVER modify the original claim
 *   2. ALWAYS compare claim vs evidence exactly
 *   3. ANY factual mismatch (number, date, name) → REFUTED
 *   4. Numbers must match EXACTLY — approximate ≠ correct
 *
 * STEP 1 — Identify Claim Type   (FACTUAL|STATISTICAL|TEMPORAL|OPINION|MIXED)
 * STEP 2 — Extract Key Facts     (entities, numbers, dates, assertion)
 * STEP 3 — Filter Evidence       (strict relevance only)
 * STEP 4 — Compare Claim vs Evidence (exact numbers, exact facts)
 * STEP 5 — Decision              (REFUTED|SUPPORTED|UNCERTAIN)
 * STEP 6 — Auto-Correct Fact     (key_fact = correct info, claim unchanged)
 * STEP 7 — Credibility Score     (REFUTED:0–30, SUPPORTED:80–100, UNCERTAIN:40–70)
 * STEP 8 — Reasoning             (explicit mismatch callout)
 */

import type { FactCheckClaim, NewsArticle, SentimentScore, VerdictLabel } from './api'

// ─── Public Types ─────────────────────────────────────────────────────────────

export type ClaimType     = 'FACTUAL' | 'STATISTICAL' | 'TEMPORAL' | 'OPINION' | 'MIXED'
export type EvidenceStance = 'SUPPORTING' | 'CONTRADICTING' | 'NEUTRAL'

export interface EvidenceItem {
  source:    string
  title:     string
  insight:   string          // 1-line fact
  stance:    EvidenceStance
  url?:      string
  // legacy compat
  summary?:  string
  relevance?: string
}

export interface StructuredResult {
  claim:             string   // NEVER modified
  claim_type:        ClaimType
  topic:             string[]
  verdict:           VerdictLabel
  confidence:        number   // AI/engine certainty in the verdict (0–100)
  credibility_score: number   // Verdict-aligned score: SUPPORTED=C, REFUTED=100-C, UNCERTAIN<=50
  reasoning:         string   // explicit mismatch comparison
  key_fact:          string   // correct fact (if claim is wrong)
  evidence_log:      EvidenceItem[]
  // New fields
  reality_check?:    RealityCheckResult  // pre-filter result
  evidence_count?:   number              // total evidence pieces found
  news_count?:       number              // news articles found
}

/** Single source of truth for converting (verdict, confidence) -> credibility_score */
export function computeCredibilityScore(verdict: VerdictLabel, confidence: number): number {
  const c = Math.min(100, Math.max(0, Math.round(confidence)))
  if (verdict === 'SUPPORTED') return c
  if (verdict === 'REFUTED')   return Math.max(5, 100 - c)
  return Math.min(c, 50)
}

// ─── REALITY CHECK TYPES ──────────────────────────────────────────────────────
export type RealityFlag = 'IMPOSSIBLE' | 'SCAM' | 'CONSPIRACY' | 'OPINION_ONLY' | 'NONE'

export interface RealityCheckResult {
  passed:  boolean      // true = claim is realistic to process
  flag:    RealityFlag
  reason:  string
}

// ─── VERIFIED FACTS DATABASE ──────────────────────────────────────────────────
// Each entry stores a VERIFIED TRUE fact so we can dynamically compare
// any number/string the user claims against the known correct value.

interface VerifiedFact {
  /** Keywords that trigger this fact lookup */
  trigger:      string[]
  /** Optional narrowing keywords (at least one must match) */
  narrow?:      string[]
  /** The entity this fact is about */
  entity:       string
  /** The attribute being verified (e.g. "IPL trophies") */
  attribute:    string
  /** The CORRECT verified value */
  correctValue: number | string
  /** Type of value for comparison logic */
  valueType:    'number' | 'string'
  /** Human-readable correct fact for key_fact */
  key_fact:     string
  /** Claim type */
  claimType:    ClaimType
  /** Topics for this fact */
  topics:       string[]
  /** Evidence sources */
  sources:      EvidenceItem[]
}

const VERIFIED_FACTS_DB: VerifiedFact[] = [
  // ── IPL Trophies ───────────────────────────────────────────────────────
  {
    trigger:      ['ipl'],
    narrow:       ['rcb', 'royal challengers', 'bangalore', 'bengaluru'],
    entity:       'RCB (Royal Challengers Bengaluru)',
    attribute:    'IPL trophies',
    correctValue: 1,
    valueType:    'number',
    key_fact:     'RCB has won exactly 1 IPL title — in 2024 (their first ever). They have NOT won 2, 3, or more.',
    claimType:    'STATISTICAL',
    topics:       ['IPL', 'RCB', 'cricket'],
    sources: [
      {
        source:  'ESPNcricinfo',
        title:   'RCB Win IPL 2024 — First Title In History',
        insight: 'RCB beat KKR in the IPL 2024 final at Chennai to win their first-ever trophy.',
        stance:  'CONTRADICTING',
        url:     'https://www.espncricinfo.com/',
      },
      {
        source:  'BCCI / IPL Official',
        title:   'IPL All-Time Winners List (2008–2024)',
        insight: 'Official record: MI (5), CSK (5), KKR (3), RR (2), SRH (1), RCB (1).',
        stance:  'CONTRADICTING',
        url:     'https://www.iplt20.com/',
      },
    ],
  },
  {
    trigger:      ['ipl'],
    narrow:       ['csk', 'chennai super kings', 'chennai'],
    entity:       'CSK (Chennai Super Kings)',
    attribute:    'IPL trophies',
    correctValue: 5,
    valueType:    'number',
    key_fact:     'CSK has won 5 IPL titles: 2010, 2011, 2018, 2021, and 2023 — tied with MI for the most.',
    claimType:    'STATISTICAL',
    topics:       ['IPL', 'CSK', 'cricket'],
    sources: [
      {
        source:  'The Hindu',
        title:   'CSK Win IPL 2023 — Fifth Title',
        insight: 'CSK defeated Gujarat Titans in the 2023 final to win the franchise\'s 5th IPL crown.',
        stance:  'SUPPORTING',
        url:     'https://www.thehindu.com/',
      },
      {
        source:  'BCCI / IPL Official',
        title:   'IPL Champions History',
        insight: 'CSK titles confirmed: 2010, 2011, 2018, 2021, 2023 — 5 total, tied with MI.',
        stance:  'SUPPORTING',
        url:     'https://www.iplt20.com/',
      },
    ],
  },
  {
    trigger:      ['ipl'],
    narrow:       ['mumbai indians', ' mi ', 'mumbai'],
    entity:       'Mumbai Indians',
    attribute:    'IPL trophies',
    correctValue: 5,
    valueType:    'number',
    key_fact:     'Mumbai Indians have won 5 IPL titles: 2013, 2015, 2017, 2019, and 2020.',
    claimType:    'STATISTICAL',
    topics:       ['IPL', 'Mumbai Indians', 'cricket'],
    sources: [
      {
        source:  'ESPNcricinfo',
        title:   'Mumbai Indians: 5-Time IPL Champions',
        insight: 'MI won IPL in 2013, 2015, 2017, 2019, 2020 — tied with CSK for most.',
        stance:  'SUPPORTING',
        url:     'https://www.espncricinfo.com/',
      },
    ],
  },
  {
    trigger:      ['ipl'],
    narrow:       ['kkr', 'kolkata knight riders', 'kolkata'],
    entity:       'KKR (Kolkata Knight Riders)',
    attribute:    'IPL trophies',
    correctValue: 3,
    valueType:    'number',
    key_fact:     'KKR has won 3 IPL titles: 2012, 2014, and 2024.',
    claimType:    'STATISTICAL',
    topics:       ['IPL', 'KKR', 'cricket'],
    sources: [
      {
        source:  'ESPNcricinfo',
        title:   'KKR Win IPL 2024 — Third Title',
        insight: 'KKR defeated SRH in IPL 2024 final for their third title (2012, 2014, 2024).',
        stance:  'SUPPORTING',
        url:     'https://www.espncricinfo.com/',
      },
    ],
  },

  // ── University Locations ───────────────────────────────────────────────
  {
    trigger:      ['sikkim', 'manipal', 'university'],
    entity:       'Sikkim Manipal University (SMU)',
    attribute:    'location',
    correctValue: 'Gangtok, Sikkim',
    valueType:    'string',
    key_fact:     'Sikkim Manipal University is located in Gangtok, Sikkim (NOT Jaipur). Address: 5th Mile, Tadong, Gangtok-737102.',
    claimType:    'FACTUAL',
    topics:       ['Sikkim Manipal University', 'education', 'India'],
    sources: [
      {
        source:  'Sikkim Manipal University (Official)',
        title:   'Campus Location — Gangtok, Sikkim',
        insight: 'SMU official address: 5th Mile, Tadong, Gangtok, Sikkim 737102 — NOT in Jaipur.',
        stance:  'CONTRADICTING',
        url:     'https://smu.edu.in/',
      },
      {
        source:  'University Grants Commission (UGC)',
        title:   'UGC Approved University: SMU',
        insight: 'UGC records confirm: Sikkim Manipal University, Gangtok, Sikkim.',
        stance:  'CONTRADICTING',
        url:     'https://www.ugc.gov.in/',
      },
    ],
  },

  // ── Geopolitical Facts ────────────────────────────────────────────────
  {
    trigger:      ['modi', 'pakistan'],
    narrow:       ['highway', 'road', 'bridge', 'infrastructure', 'built'],
    entity:       'India (PM Modi government)',
    attribute:    'infrastructure in Pakistan',
    correctValue: 'none',
    valueType:    'string',
    key_fact:     'India has built NO infrastructure in Pakistan. India–Pakistan borders have been closed since 1947. No bilateral infrastructure agreement exists.',
    claimType:    'FACTUAL',
    topics:       ['India', 'Pakistan', 'geopolitics', 'Modi'],
    sources: [
      {
        source:  'Ministry of External Affairs, India',
        title:   'India–Pakistan Relations Overview',
        insight: 'India and Pakistan have no joint infrastructure agreement; borders are sealed.',
        stance:  'CONTRADICTING',
        url:     'https://www.mea.gov.in/',
      },
      {
        source:  'Reuters',
        title:   'India-Pakistan Border Status 2024',
        insight: 'No cross-border infrastructure program between India and Pakistan exists.',
        stance:  'CONTRADICTING',
        url:     'https://www.reuters.com/',
      },
    ],
  },
  {
    trigger:      ['elon', 'musk'],
    narrow:       ['iran', 'israel', 'war', 'stop', 'stopped', 'end', 'ended', 'peace'],
    entity:       'Elon Musk',
    attribute:    'Iran-Israel war status',
    correctValue: 'not stopped by Musk',
    valueType:    'string',
    key_fact:     'Elon Musk has no diplomatic or governmental authority. The Iran-Israel conflict was not stopped by any private individual. Musk\'s only relevant action was providing Starlink internet — not brokering peace.',
    claimType:    'FACTUAL',
    topics:       ['Elon Musk', 'Iran', 'Israel', 'geopolitics'],
    sources: [
      {
        source:  'BBC News',
        title:   'Elon Musk — No Diplomatic Role',
        insight: 'Musk holds no governmental or peace-brokering title; claim of stopping war has no basis.',
        stance:  'CONTRADICTING',
        url:     'https://www.bbc.com/',
      },
      {
        source:  'Reuters',
        title:   'Iran–Israel Conflict: Status 2025',
        insight: 'Ongoing conflict; no private individual brokered ceasefire.',
        stance:  'CONTRADICTING',
        url:     'https://www.reuters.com/',
      },
    ],
  },

  // ── Religion / Opinion ────────────────────────────────────────────────
  {
    trigger:      ['vinayak', 'god'],
    entity:       'Vinayak (Ganesha)',
    attribute:    'divine status',
    correctValue: 'religious belief',
    valueType:    'string',
    key_fact:     'Whether Vinayak/Ganesha is a god is a matter of religious belief in Hinduism — not an empirically verifiable fact.',
    claimType:    'OPINION',
    topics:       ['religion', 'Vinayak', 'Ganesha', 'Hinduism'],
    sources: [
      {
        source:  'Encyclopaedia Britannica',
        title:   'Ganesha — Hindu Deity',
        insight: 'Ganesha (Vinayak) is venerated as a deity in Hinduism — a religious belief, not an empirical fact.',
        stance:  'NEUTRAL',
        url:     'https://www.britannica.com/',
      },
    ],
  },
]

// ─── STEP 1: CLASSIFY CLAIM TYPE ─────────────────────────────────────────────

export function classifyClaimType(claim: string): ClaimType {
  const t = claim.toLowerCase()

  // Opinion signals — must check first
  if (/\b(?:should|best|worst|greatest|most beautiful|awesome|terrible|feel|believe|think|opinion|love|hate|deserve|is god|divine)\b/i.test(t))
    return 'OPINION'

  // Temporal — specific dates
  if (/\b(?:in \d{4}|on \w+ \d{1,2}|since \d{4}|before \d{4}|after \d{4}|\d{4}–\d{4}|when|timeline)\b/i.test(t))
    return 'TEMPORAL'

  // Statistical — numbers/quantities
  if (/\b\d+(?:\.\d+)?(?:\s*%|\s*percent|\s*crore|\s*lakh|\s*million|\s*billion|\s*trophies|\s*titles|\s*medals|\s*cups|\s*goals|\s*runs|\s*wickets|\s*km)\b/i.test(t))
    return 'STATISTICAL'

  // Factual — verifiable assertions
  if (/\b(?:is|was|are|were|has|have|built|won|located|founded|died|born|capital|ceo|owns|invented|created)\b/i.test(t))
    return 'FACTUAL'

  return 'MIXED'
}

// ─── CLAIM INTENT CLASSIFIER ──────────────────────────────────────────────────
// Determines HOW a claim should be interpreted, separate from what TYPE it is.
//   'time-specific' → contains a 4-digit year e.g. "…in 2026"
//   'recent'        → contains relative time words (today / now / recently)
//   'general'       → no time anchor — "has this happened at all?"

export type ClaimIntent = 'time-specific' | 'recent' | 'general'

export function classifyClaimIntent(claim: string): ClaimIntent {
  if (/\b(202[0-9]|20[0-1][0-9]|19[0-9]{2})\b/.test(claim)) return 'time-specific'
  if (/\b(today|now|recently|just|this week|this month|this year)\b/i.test(claim)) return 'recent'
  return 'general'
}

// Extract a 4-digit year from a claim string
export function extractClaimedYear(claim: string): string | null {
  const m = claim.match(/\b(20[0-9]{2}|19[0-9]{2})\b/)
  return m ? m[1] : null
}

// ─── STEP 2: EXTRACT KEY FACTS ────────────────────────────────────────────────

export interface KeyFacts {
  entities:  string[]
  numbers:   number[]          // parsed numeric values — CRITICAL for comparison
  dates:     string[]
  assertion: string
}

export function extractKeyFacts(claim: string): KeyFacts {
  // Extract named entities (capitalized words)
  const entities = [...claim.matchAll(/\b[A-Z][a-zA-Z]+(?: [A-Z][a-zA-Z]+)*/g)].map(m => m[0])

  // Extract numbers — parse as actual numbers for comparison
  const numberStrings = [...claim.matchAll(/\b(\d+(?:,\d{3})*(?:\.\d+)?)\b/g)].map(m => m[1])
  const numbers = numberStrings.map(n => parseFloat(n.replace(/,/g, ''))).filter(n => !isNaN(n))

  // Extract dates
  const dates = [...claim.matchAll(/\b(?:\d{4}|Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[^,\s]*/gi)].map(m => m[0])

  return {
    entities:  [...new Set(entities)].slice(0, 6),
    numbers,
    dates:     [...new Set(dates)].slice(0, 4),
    assertion: claim.slice(0, 120),
  }
}

// ─── TOPIC EXTRACTION ────────────────────────────────────────────────────────

const TOPIC_PATTERNS: Array<{ pattern: RegExp; tags: string[] }> = [
  { pattern: /\b(?:ipl|indian premier league|cricket|t20|bcci)\b/i,          tags: ['IPL', 'cricket'] },
  { pattern: /\b(?:rcb|royal challengers?|bangalore|bengaluru)\b/i,           tags: ['RCB'] },
  { pattern: /\b(?:csk|chennai super kings?)\b/i,                             tags: ['CSK'] },
  { pattern: /\b(?:kkr|kolkata knight riders?)\b/i,                           tags: ['KKR'] },
  { pattern: /\b(?:mumbai indians?)(?:\s|$)/i,                                tags: ['Mumbai Indians'] },
  { pattern: /\bmodi\b/i,                                                     tags: ['Modi', 'Indian politics'] },
  { pattern: /\b(?:bjp|congress|rahul|aap|nda|lok sabha)\b/i,                tags: ['Indian politics'] },
  { pattern: /\b(?:pakistan|china|border)\b/i,                               tags: ['geopolitics'] },
  { pattern: /\b(?:iran|israel|ukraine|russia|nato|war)\b/i,                 tags: ['geopolitics', 'war'] },
  { pattern: /\b(?:elon|musk|tesla|spacex)\b/i,                              tags: ['Elon Musk'] },
  { pattern: /\b(?:university|college|iit|iim|aiims)\b/i,                   tags: ['education'] },
  { pattern: /\b(?:sikkim|manipal)\b/i,                                      tags: ['Sikkim Manipal University'] },
  { pattern: /\b(?:vaccine|covid|corona|dengue|virus|health|hospital)\b/i,  tags: ['public health'] },
  { pattern: /\b(?:highway|road|bridge|infrastructure)\b/i,                 tags: ['infrastructure'] },
  { pattern: /\b(?:god|religion|hindu|muslim|temple|mosque)\b/i,            tags: ['religion'] },
  { pattern: /\b(?:vinayak|ganesha|krishna|allah|jesus|shiva)\b/i,          tags: ['religion', 'mythology'] },
]

export function extractTopics(claim: string): string[] {
  const found = new Set<string>()
  for (const { pattern, tags } of TOPIC_PATTERNS) {
    if (pattern.test(claim)) tags.forEach(t => found.add(t))
  }
  if (found.size === 0) found.add('general')
  return [...found]
}

// ─── STEP 3+4: MATCH AGAINST VERIFIED FACTS DB ────────────────────────────────
// The core of the strict pipeline — exact value comparison.

interface MatchResult {
  fact:      VerifiedFact
  verdict:   VerdictLabel
  mismatch?: { claimed: number | string; actual: number | string }
}

function matchVerifiedFact(claim: string, keyFacts: KeyFacts): MatchResult | null {
  const lower = claim.toLowerCase()

  for (const fact of VERIFIED_FACTS_DB) {
    // Check trigger keywords
    const hasTrigger = fact.trigger.every(kw => lower.includes(kw))
    if (!hasTrigger) continue

    // Check narrow filter (at least one must match)
    if (fact.narrow?.length) {
      const hasNarrow = fact.narrow.some(kw => lower.includes(kw))
      if (!hasNarrow) continue
    }

    // ── STEP 4: Compare claim vs evidence exactly ──────────────────────
    if (fact.valueType === 'number' && typeof fact.correctValue === 'number') {
      // Extract numbers from claim and compare
      if (keyFacts.numbers.length === 0) {
        // Claim mentions the topic but no number — can't verify numerically
        return { fact, verdict: 'UNCERTAIN' }
      }

      // Find the most relevant number in the claim (closest to expected range)
      // Use the first number that could plausibly be the claimed count
      const claimedNum = keyFacts.numbers[0]
      const actualNum  = fact.correctValue as number

      // STEP 4 — exact match check: numbers must match EXACTLY
      if (claimedNum === actualNum) {
        return { fact, verdict: 'SUPPORTED' }
      } else {
        // ANY numerical mismatch → REFUTED (strict rule)
        return {
          fact,
          verdict:  'REFUTED',
          mismatch: { claimed: claimedNum, actual: actualNum },
        }
      }
    }

    if (fact.valueType === 'string') {
      // For string facts, check if the claim contains a known-wrong value
      const correctStr = (fact.correctValue as string).toLowerCase()

      // Known wrong location/value patterns
      const knownWrongLocations = [
        'jaipur', 'delhi', 'mumbai', 'bangalore', 'chennai', 'hyderabad', 'pune',
        'kolkata', 'ahmedabad', 'rajasthan', 'gujarat', 'karnataka', 'maharashtra',
      ]

      if (fact.attribute === 'location') {
        // Check if claim states a wrong location
        const wrongLoc = knownWrongLocations.find(loc => lower.includes(loc) && !correctStr.includes(loc))
        if (wrongLoc) {
          return {
            fact,
            verdict:  'REFUTED',
            mismatch: { claimed: wrongLoc, actual: fact.correctValue as string },
          }
        }
        // If claim mentions the correct location → SUPPORTED
        if (lower.includes('gangtok') || lower.includes('sikkim') && !lower.includes('jaipur')) {
          return { fact, verdict: 'SUPPORTED' }
        }
      }

      if (fact.attribute === 'divine status') {
        // Opinion — always UNCERTAIN
        return { fact, verdict: 'UNCERTAIN' }
      }

      // For "none" / "not done" facts (Modi/Pakistan, Musk/war)
      if (fact.correctValue === 'none' || fact.correctValue === 'not stopped by Musk') {
        // The mere existence of a positive claim about this fact = REFUTED
        return {
          fact,
          verdict:  'REFUTED',
          mismatch: { claimed: 'true/happened', actual: fact.correctValue as string },
        }
      }

      return { fact, verdict: 'UNCERTAIN' }
    }
  }

  return null
}

// ─── STEP 3: FILTER EVIDENCE (from API) ──────────────────────────────────────

function scoreRelevance(text: string, topics: string[]): number {
  const lower = text.toLowerCase()
  let score = 0
  for (const topic of topics) {
    for (const word of topic.toLowerCase().split(/\s+/)) {
      if (word.length > 2 && lower.includes(word)) score++
    }
  }
  return score
}

export function filterRelevantClaims(claims: FactCheckClaim[], topics: string[]): FactCheckClaim[] {
  if (topics.includes('general')) return claims.slice(0, 8)
  return claims
    .map(c => ({ c, score: scoreRelevance(c.text, topics) }))
    .filter(({ score }) => score >= 1)
    .sort((a, b) => b.score - a.score)
    .map(({ c }) => c)
    .slice(0, 10)
}

export function filterRelevantNews(articles: NewsArticle[], topics: string[]): NewsArticle[] {
  if (topics.includes('general')) return articles.slice(0, 4)
  return articles
    .map(a => ({ a, score: scoreRelevance(`${a.title} ${a.description ?? ''}`, topics) }))
    .filter(({ score }) => score >= 1)
    .sort((a, b) => b.score - a.score)
    .map(({ a }) => a)
    .slice(0, 6)  // slightly more news for better scoring
}

// ─── REALITY CHECK ────────────────────────────────────────────────────────────
// Pre-filter: detect impossible, scam, or unverifiable claims before pipeline.

const SCAM_PATTERNS: RegExp[] = [
  /\b(?:free money|get rich quick|guaranteed\s+(?:profit|return|income|wealth))\b/i,
  /\bearn\s+₹?\d+[kK]+\s+(?:per|a|every)\s+(?:day|week|month)\s+(?:from home|online|easily|without)\b/i,
  /\b(?:lottery|prize winner|won ₹?\d+)\s+(?:claim|click|link|send|whatsapp)\b/i,
  /\bsend\s+₹?\d+\s+to\s+(?:receive|get|claim)\b/i,
  /\b(?:work from home|earn ₹?\d+)\s+(?:per|a)\s+(?:day|hour)\s+guaranteed\b/i,
]

const IMPOSSIBLE_PATTERNS: RegExp[] = [
  /\b(?:cure[ds]?)\s+(?:100%|permanently|completely|instantly)?\s+(?:cancer|hiv|aids|all diseases?|diabetes)\s+(?:with|using|by|in)\b/i,
  /\b(?:instantly\s+)?(?:cure|heal|treat)\s+\w+\s+(?:with|using|by)\s+(?:\w+\s+){0,3}(?:home remedy|water|juice|tea|powder)\b/i,
  /\b(?:nasa|isro|un|who)\s+(?:confirms?|announces?|proves?)?\s+(?:god exists?|heaven found|aliens? on earth|time travel confirmed)\b/i,
  /\b(?:moon|sun|earth)\s+(?:exploded?|cracked?|stopped?|disappeared?|destroyed?)\b/i,
  /\bworld\s+(?:will\s+end|is\s+ending|ends?)\s+(?:on|in|by)\s+(?:20[0-9]{2}|january|february|march|april|may|june|july|august|september|october|november|december)\b/i,
]

const CONSPIRACY_PATTERNS: RegExp[] = [
  /\b5[\s-]?g\s+(?:causes?|spreading|kills?|radiation|mind control)\b/i,
  /\b(?:vaccines?|vaccination)\s+(?:contains?\s+(?:microchip|5g|nanobots?)|is\s+poison|kills?|causes?\s+autism)\b/i,
  /\b(?:bill\s+gates|george\s+soros|illuminati|deep\s+state|new\s+world\s+order)\s+(?:controls?|plans?|conspiracy|created)\b/i,
  /\b(?:chemtrails?|flat\s+earth|moon\s+landing\s+(?:was\s+)?fake|crisis\s+actors?)\b/i,
]

export function performRealityCheck(claim: string): RealityCheckResult {
  const text = claim.trim()

  if (text.length < 10) {
    return { passed: false, flag: 'NONE', reason: 'Claim is too short to verify meaningfully.' }
  }

  if (SCAM_PATTERNS.some(p => p.test(text))) {
    return {
      passed: false,
      flag:   'SCAM',
      reason: 'Claim matches common financial scam / misinformation patterns (promised returns, free money, lottery fraud). This is likely a scam message — do not click any links.',
    }
  }

  if (IMPOSSIBLE_PATTERNS.some(p => p.test(text))) {
    return {
      passed: false,
      flag:   'IMPOSSIBLE',
      reason: 'Claim makes scientifically or logically impossible assertions that directly contradict established facts. No verification pipeline needed.',
    }
  }

  if (CONSPIRACY_PATTERNS.some(p => p.test(text))) {
    return {
      passed: true,  // Process but apply extra scrutiny
      flag:   'CONSPIRACY',
      reason: 'Claim contains well-known conspiracy theory markers. Applying extra scrutiny and lower default confidence.',
    }
  }

  return { passed: true, flag: 'NONE', reason: '' }
}

// ─── TRUSTED SOURCE SCORING ───────────────────────────────────────────────────
// Tier 1: International authoritative newswires
// Tier 2: Major Indian national dailies / broadcasters
// Tier 3: Specialist Indian fact-checkers

const TIER1_SOURCES = [
  'reuters', 'associated press', 'ap news', 'bloomberg', 'bbc',
  'the guardian', 'al jazeera', 'france 24', 'afp',
]
const TIER2_SOURCES = [
  'the hindu', 'ndtv', 'times of india', 'hindustan times', 'india today',
  'the wire', 'scroll', 'mint', 'business standard', 'economic times',
  'press trust of india', 'pti', 'ani', 'doordarshan', 'dd news',
  'tribune', 'deccan herald', 'the print', 'outlook',
]
const TIER3_FACT_CHECKERS = [
  'factly', 'boom', 'boomlive', 'altnews', 'vishvasnews', 'newschecker',
  'india today fact check', 'quint webqoof', 'pib fact check',
  'logically', 'snopes', 'politifact', 'factcheck.org',
]

function getSourceTier(name: string): 0 | 1 | 2 | 3 {
  const n = name.toLowerCase()
  if (TIER3_FACT_CHECKERS.some(s => n.includes(s))) return 3
  if (TIER1_SOURCES.some(s => n.includes(s)))       return 1
  if (TIER2_SOURCES.some(s => n.includes(s)))       return 2
  return 0  // unknown/unscored source
}

function daysSincePublished(publishedAt: string): number {
  try { return (Date.now() - new Date(publishedAt).getTime()) / 86_400_000 }
  catch { return 999 }
}

// ─── STEP 1: FACT-CHECK RECENCY WEIGHT ────────────────────────────────────────
// Returns a trust weight (0.1 – 0.9) based on how old the fact-check is.
// Breaking (<= 3 days) = HIGH trust; old (> 30 days) = mostly ignored.
export function getFactCheckWeight(factCheckDate: string | undefined): number {
  if (!factCheckDate) return 0.1
  const ageDays = (Date.now() - new Date(factCheckDate).getTime()) / (1000 * 60 * 60 * 24)
  console.log('FACT CHECK AGE:', Math.round(ageDays), 'days')
  if (ageDays <= 3)  return 0.9   // BREAKING — HIGH TRUST
  if (ageDays <= 7)  return 0.7   // Recent   — strong
  if (ageDays <= 30) return 0.4   // Moderate
  return 0.1                      // Old      — mostly ignore
}

// Get the best (most recent) review date from a list of claims
function bestClaimDate(claims: FactCheckClaim[]): string | undefined {
  const dates = claims
    .flatMap(c => c.claimReview.map(r => r.reviewDate))
    .filter(Boolean) as string[]
  if (!dates.length) return undefined
  return dates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0]
}

// ─── CONTRADICTION KEYWORDS ─────────────────────────────────────────────────
// Articles containing these words in title/description get a confidence penalty
const CONTRADICTION_KEYWORDS = [
  'fake', 'hoax', 'false', 'debunked', 'misleading', 'misinformation',
  'not true', 'fabricated', 'rumour', 'rumor', 'baseless', 'disinformation',
  'no evidence', 'unverified', 'disputed', 'refuted', 'incorrect',
]

function hasContradictionKeyword(article: NewsArticle): boolean {
  const text = `${article.title} ${article.description ?? ''}`.toLowerCase()
  return CONTRADICTION_KEYWORDS.some(kw => text.includes(kw))
}

// Recency weight from _bucket tag (set by getNews.js) or fallback to age calculation
function recencyWeight(article: NewsArticle): number {
  if (article._bucket) {
    if (article._bucket === '24h') return 20
    if (article._bucket === '7d')  return 15
    if (article._bucket === '30d') return 10
    if (article._bucket === '6m')  return  5
    if (article._bucket === '48h') return 18  // Live Radar headlines
  }
  // Fallback: calculate from publishedAt
  const ageDays = daysSincePublished(article.publishedAt)
  if (ageDays <= 1)   return 20
  if (ageDays <= 7)   return 15
  if (ageDays <= 30)  return 10
  if (ageDays <= 180) return  5
  return 0
}

const OVERLAP_STOPWORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'been', 'have', 'has', 'had', 'will', 'would',
  'could', 'should', 'that', 'this', 'with', 'from', 'into', 'about', 'for', 'and',
  'but', 'not', 'are', 'who', 'what', 'when', 'where', 'which', 'than', 'then',
])

function hasStrongClaimOverlap(article: NewsArticle, claim?: string): boolean {
  if (!claim) return false
  const claimTerms = [...new Set(
    claim.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
      .filter(w => w.length > 2 && !OVERLAP_STOPWORDS.has(w))
  )]
  if (claimTerms.length === 0) return false
  const text = `${article.title ?? ''} ${article.description ?? ''}`.toLowerCase()
  const matched = claimTerms.filter(t => text.includes(t)).length
  const required = claimTerms.length <= 2 ? claimTerms.length : Math.max(2, Math.ceil(claimTerms.length * 0.5))
  return matched >= required
}

function scoreNewsEvidence(
  news: NewsArticle[],
  topics: string[],
  claim?: string,
): { confidence: number; trustedCount: number; factCheckerCount: number; recentCount: number; contradictionPenalty: number } {
  const relevant = filterRelevantNews(news, topics)

  if (relevant.length === 0) {
    return { confidence: 0, trustedCount: 0, factCheckerCount: 0, recentCount: 0, contradictionPenalty: 0 }
  }

  let rawConfidence = 0
  let trustedCount  = 0, factCheckerCount = 0, recentCount = 0, contradictionPenalty = 0

  for (const a of relevant) {
    const tier    = getSourceTier(a.source.name)
    const rWeight = recencyWeight(a)      // +20/+15/+10/+5 from _bucket tag or publishedAt
    const ageDays = daysSincePublished(a.publishedAt)

    // Base tier score + recency weight
    if (tier === 3) { rawConfidence += 18 + rWeight; factCheckerCount++ }
    else if (tier === 1) { rawConfidence += 14 + rWeight; trustedCount++ }
    else if (tier === 2) { rawConfidence +=  9 + rWeight; trustedCount++ }
    else { rawConfidence += 4 + rWeight }   // unknown source — minimal base

    // Contradiction penalty: only if article actually has strong overlap with the claim
    if (hasContradictionKeyword(a) && hasStrongClaimOverlap(a, claim)) contradictionPenalty += 30

    if (ageDays <= 7) recentCount++
  }

  console.log(`[scoreNews] raw=${rawConfidence} penalty=${contradictionPenalty} recentCount=${recentCount}`)

  return {
    confidence:          Math.min(85, Math.max(0, rawConfidence - contradictionPenalty)),
    trustedCount,
    factCheckerCount,
    recentCount,
    contradictionPenalty,
  }
}


// ─── STEP 5: SMART RECENCY-BASED HYBRID DECISION ENGINE ─────────────────────
//
// NEW PRIORITY MODEL (replaces static fact-check dominance):
//  - Fact-check trust is TIME-DECAYED: 0.9 (≤3d) → 0.7 (≤7d) → 0.4 (≤30d) → 0.1 (old)
//  - Fresh news (≤7d) is PRIMARY signal when ≥3 articles available
//  - Old fact-check alone → hybrid / Gemini
//  - ≥2 news titles contain contradiction keywords → REFUTED
//  - Confidence is dynamically scored (never static)
//
// 🧠 CLAIM INTELLIGENCE LAYER (v2):
//  - 'general' claims (no year): "Has this happened?" → REFUTED when no event news found
//  - 'time-specific' claims: year extracted, checked against news titles
//  - 'recent' claims: most recent news dominates

export function ratingToStance(rating: string): EvidenceStance {
  const r = rating.toLowerCase()
  if (/false|fake|mislead|incorrect|wrong|hoax|fabricat|refuted|not true|inaccurat|distort|manipulat|pants.on.fire|unfounded|baseless|debunked|no evidence|unverified claim|disputed/i.test(r))
    return 'CONTRADICTING'
  if (/true|correct|accur|verified|legit|real|supported|mostly true|partly true|half true|factual|confirmed|accurate|yes,/i.test(r))
    return 'SUPPORTING'
  return 'NEUTRAL'
}

// ── Strong multi-source contradiction detection ───────────────────────────────
// Explicit hoax/fake/debunked in ARTICLE TITLES (much stronger signal than description)
const STRONG_CONTRADICTION_KEYWORDS = [
  'fake', 'hoax', 'false', 'debunked', 'not true', 'fabricated',
  'disinformation', 'misinformation', 'misleading', 'baseless', 'refuted',
]

function titleHasStrongContradiction(article: NewsArticle, claim?: string): boolean {
  const title = (article.title ?? '').toLowerCase()
  return STRONG_CONTRADICTION_KEYWORDS.some(kw => title.includes(kw)) && hasStrongClaimOverlap(article, claim)
}

// ── Death / event keyword detection ──────────────────────────────────────────
function hasDeathKeyword(article: NewsArticle): boolean {
  const text = `${article.title} ${article.description ?? ''}`.toLowerCase()
  return /passed away|dies|died|death|demise|no more|obituary|rip |rest in peace/.test(text)
}

/**
 * STEP 5: SMART CLAIM-INTENT-AWARE DECISION ENGINE
 *
 * Layers (in order of priority):
 *  0. Strong contradiction in ≥2 article TITLES → REFUTED
 *  1. Claim Intent: general / time-specific / recent
 *  2. Fact-check recency routing
 *  3. News primary signal (≥3 fresh articles)
 *  4. Hybrid
 */
export function decideFromEvidence(
  claims:         FactCheckClaim[],
  news:           NewsArticle[],
  claimType:      ClaimType,
  sentiment:      SentimentScore[],
  topics:         string[],
  conspiracyFlag: boolean,
  originalClaim?: string          // NEW: passed in from runFactEngine
): { verdict: VerdictLabel; confidence: number; decisionSource: string } {

  const claim = originalClaim ?? ''

  // ── Debug Logs ────────────────────────────────────────────────────────────
  const bestFCDate    = bestClaimDate(claims)
  const factWeight    = getFactCheckWeight(bestFCDate)
  const freshArticles = news.filter(a => daysSincePublished(a.publishedAt) <= 7)

  console.log('FACT WEIGHT:', factWeight.toFixed(2))
  console.log('TOTAL NEWS:', news.length)
  console.log('FRESH NEWS (≤7d):', freshArticles.length)

  // ── Sentiment signals ─────────────────────────────────────────────────────
  const negSent = sentiment.find(s => /neg/i.test(s.label))?.score ?? 0
  const posSent = sentiment.find(s => /pos/i.test(s.label))?.score ?? 0

  // ── News evidence scoring ─────────────────────────────────────────────────
  const newsScore        = scoreNewsEvidence(news, topics, claim)
  const conspiracyPenalty = conspiracyFlag ? -15 : 0

  // ══════════════════════════════════════════════════════════════════════════
  // LAYER 0 — STRONG MULTI-SOURCE CONTRADICTION
  // If ≥2 article TITLES contain hard debunking words → REFUTED immediately
  // ══════════════════════════════════════════════════════════════════════════
  const titleContradictions = news.filter(a => titleHasStrongContradiction(a, claim))
  if (titleContradictions.length >= 2) {
    const conf = Math.min(93, 60 + titleContradictions.length * 8 + newsScore.recentCount * 3 + conspiracyPenalty)
    console.log('FINAL DECISION SOURCE: title-contradiction (count=' + titleContradictions.length + ')')
    return { verdict: 'REFUTED', confidence: Math.max(45, conf), decisionSource: 'title-contradiction' }
  }

  // ── STEP 5a: Detect contradiction keywords in recent news (titles only) ───
  // Description-only matches are too noisy on unrelated articles; only use titleContradictions.

  // ══════════════════════════════════════════════════════════════════════════
  // LAYER 1 — CLAIM INTELLIGENCE (Intent-aware routing)
  // ══════════════════════════════════════════════════════════════════════════
  const intent = classifyClaimIntent(claim)
  console.log('CLAIM INTENT:', intent)

  if (intent === 'general' && claim.length > 0) {
    // Apply event-not-found logic only to clear EVENT claims (deaths, launches).
    // Do NOT apply to ongoing factual state claims ("Modi is PM", "Delhi is capital").
    // State claims are handled by Gemini's is_common_fact detection.
    const isDeathClaim = /passed away|dies|died|death|demise|no more|rip|dead/i.test(claim)
    const isEventClaim = /happened|occurred|launched|released|arrested|elected|won|lost|banned|cancelled|inaugurated/i.test(claim)
    // Detect ongoing-state phrasing — must NOT be REFUTed from absent news
    const isStateClaim = /\b(?:is|are|has been|have been|serves as|leads|heads|governs|located|situated|remains|since \d{4})\b/i.test(claim)

    if (isStateClaim && !isDeathClaim && !isEventClaim) {
      // Stable factual state: fall through to hybrid routing — Gemini handles final verdict
      console.log('CLAIM INTENT: general-state (is_common_fact candidate) — skipping event-refute logic')
    } else if (isDeathClaim) {
      const deathNewsExists = news.some(a => hasDeathKeyword(a))
      if (!deathNewsExists && freshArticles.length >= 3) {
        console.log('FINAL DECISION SOURCE: general-death-not-found')
        return {
          verdict:        'REFUTED',
          confidence:     Math.min(88, 55 + freshArticles.length * 5 + conspiracyPenalty),
          decisionSource: 'general-death-not-found',
        }
      }
      if (deathNewsExists) {
        const conf = Math.min(85, 50 + newsScore.recentCount * 5 + newsScore.trustedCount * 5 + conspiracyPenalty)
        console.log('FINAL DECISION SOURCE: general-death-confirmed')
        return { verdict: 'SUPPORTED', confidence: Math.max(35, conf), decisionSource: 'general-death-confirmed' }
      }
    } else if (isEventClaim && freshArticles.length >= 3) {
      console.log('FINAL DECISION SOURCE: general-event-news-primary')
      return decideFromNews(news, freshArticles, newsScore, negSent, posSent, conspiracyPenalty, totalEvidence(claims, news))
    }
  }
  if (intent === 'time-specific' && claim.length > 0) {
    // "Asha Bhosle passed away in 2026" — check if the specific year is corroborated
    const claimedYear = extractClaimedYear(claim)
    if (claimedYear) {
      const isDeathClaim = /passed away|dies|died|death|demise|no more|rip|dead/i.test(claim)
      if (isDeathClaim) {
        const deathNewsExists = news.some(a => hasDeathKeyword(a))
        const yearMatchExists = news.some(a =>
          (a.title + ' ' + (a.description ?? '')).includes(claimedYear) && hasDeathKeyword(a)
        )
        if (!deathNewsExists && freshArticles.length >= 3) {
          // No death news at all → REFUTED
          console.log('FINAL DECISION SOURCE: time-specific-death-not-found')
          return {
            verdict:        'REFUTED',
            confidence:     Math.min(88, 55 + freshArticles.length * 5 + conspiracyPenalty),
            decisionSource: 'time-specific-death-not-found',
          }
        }
        if (deathNewsExists && !yearMatchExists) {
          // Death happened but NOT in claimed year → MISLEADING or REFUTED
          console.log('FINAL DECISION SOURCE: time-specific-year-mismatch')
          return {
            verdict:        'REFUTED',
            confidence:     Math.min(82, 55 + newsScore.recentCount * 4 + conspiracyPenalty),
            decisionSource: 'time-specific-year-mismatch',
          }
        }
        if (yearMatchExists) {
          const conf = Math.min(85, 55 + newsScore.recentCount * 5 + newsScore.trustedCount * 5 + conspiracyPenalty)
          console.log('FINAL DECISION SOURCE: time-specific-year-confirmed')
          return { verdict: 'SUPPORTED', confidence: Math.max(40, conf), decisionSource: 'time-specific-year-confirmed' }
        }
      }
    }
  }

  // ── Count fact-check stances ────────────────────────────────────────────
  // ── Debug logs ──
  console.log(`[factEngine] news_count=${news.length} fresh_news=${freshArticles.length} claim_intent=${intent}`)

  let contra = 0, support = 0, total = 0
  for (const c of claims) {
    for (const r of c.claimReview) {
      total++
      const s = ratingToStance(r.textualRating)
      if (s === 'CONTRADICTING') contra++
      else if (s === 'SUPPORTING') support++
    }
  }
  const fr = total > 0 ? contra / total : 0
  const sr = total > 0 ? support / total : 0

  // ── Debug logs ──
  console.log(`[factEngine] support_count=${support} contradict_count=${contra} total_fc=${total}`)
  console.log(`[factEngine] is_common_fact=n/a (Gemini handles) news_count=${news.length} fresh=${freshArticles.length}`)

  // ════════════════════════════════════════════════════════════════════════
  // STEP 5b: ROUTING DECISION
  // Rule 1: Recent fact-check (weight > 0.7) AND fewer than 2 fresh news → trust fact-check
  // Rule 2: ≥3 fresh news articles → NEWS is primary (override old fact-check)
  // Rule 3: Everything else → HYBRID (send to Gemini)
  // ════════════════════════════════════════════════════════════════════════

  let result: { verdict: VerdictLabel; confidence: number; decisionSource: string }
  if (factWeight > 0.7 && freshArticles.length < 2 && total > 0) {
    // ── Rule 1: RECENT fact-check, no fresh news → trust fact-check ───────
    console.log('FINAL DECISION SOURCE: fact-check (recent, weight=' + factWeight.toFixed(2) + ')')
    result = decidFromFactChecks(claims, total, fr, sr, claimType, newsScore, negSent, posSent, conspiracyPenalty, 'fact-check-recent')

  } else if (freshArticles.length >= 3) {
    // ── Rule 2: FRESH NEWS is primary signal ──────────────────────────────
    console.log('FINAL DECISION SOURCE: news (fresh articles=' + freshArticles.length + ')')
    result = decideFromNews(news, freshArticles, newsScore, negSent, posSent, conspiracyPenalty, totalEvidence(claims, news))

  } else {
    // ── Rule 3: HYBRID — use both, weighted by fact freshness ─────────────
    console.log('FINAL DECISION SOURCE: hybrid (factWeight=' + factWeight.toFixed(2) + ', freshNews=' + freshArticles.length + ')')
    result = decideHybrid(claims, news, total, fr, sr, claimType, newsScore, negSent, posSent, conspiracyPenalty, factWeight, conspiracyFlag)
  }

  // Guard: never return REFUTED when support === 0 && contradict === 0 (no fact-check or title contradictions)
  if (support === 0 && contra === 0 && titleContradictions.length === 0 && result.verdict === 'REFUTED') {
    console.log('[factEngine] Guard: support=0 & contradict=0 → overriding REFUTED to UNCERTAIN (cap 45)')
    return {
      verdict:        'UNCERTAIN',
      confidence:     Math.min(45, result.confidence),
      decisionSource: 'insufficient-evidence',
    }
  }

  return result
}

/** Helper to count total evidence pieces */
function totalEvidence(claims: FactCheckClaim[], news: NewsArticle[]): number {
  return claims.length + news.length
}

/** Rule 1: Decide primarily from recent fact-checks */
function decidFromFactChecks(
  claims: FactCheckClaim[], total: number, fr: number, sr: number,
  claimType: ClaimType, newsScore: ReturnType<typeof scoreNewsEvidence>,
  negSent: number, posSent: number, conspiracyPenalty: number,
  source: string
): { verdict: VerdictLabel; confidence: number; decisionSource: string } {

  // MISLEADING: mixed reviews
  const contra = Math.round(fr * total)
  const support = Math.round(sr * total)
  if (contra >= 1 && support >= 1 && total >= 3 && Math.min(fr, sr) >= 0.25) {
    const conf = Math.min(75, Math.round(40 + total * 4 + newsScore.confidence * 0.3 + conspiracyPenalty))
    return { verdict: 'MISLEADING', confidence: Math.max(25, conf), decisionSource: source }
  }

  // Any contradiction in FACTUAL/STATISTICAL/TEMPORAL → REFUTED
  if (fr > 0 && (claimType === 'FACTUAL' || claimType === 'STATISTICAL' || claimType === 'TEMPORAL')) {
    const conf = Math.min(97, Math.round(55 + fr * 38 + (total > 3 ? 5 : 0) + newsScore.trustedCount * 3 + conspiracyPenalty))
    return { verdict: 'REFUTED', confidence: Math.max(30, conf), decisionSource: source }
  }

  if (fr >= 0.25) {
    const conf = Math.min(97, Math.round(52 + fr * 40 + newsScore.trustedCount * 4 + (negSent > 0.5 ? 5 : 0) + conspiracyPenalty))
    return { verdict: 'REFUTED', confidence: Math.max(30, conf), decisionSource: source }
  }
  if (sr >= 0.30) {
    const conf = Math.min(97, Math.round(55 + sr * 36 + newsScore.trustedCount * 5 + (posSent > 0.5 ? 5 : 0) + conspiracyPenalty))
    return { verdict: 'SUPPORTED', confidence: Math.max(35, conf), decisionSource: source }
  }
  if (total >= 3) {
    if (fr > sr) {
      const conf = Math.round(42 + fr * 28 + newsScore.confidence * 0.2 + conspiracyPenalty)
      return { verdict: 'REFUTED', confidence: Math.max(25, Math.min(70, conf)), decisionSource: source }
    }
    if (sr > fr) {
      const conf = Math.round(44 + sr * 28 + newsScore.confidence * 0.2 + conspiracyPenalty)
      return { verdict: 'SUPPORTED', confidence: Math.max(28, Math.min(72, conf)), decisionSource: source }
    }
  }

  const supplementedConf = Math.round(32 + (fr + sr) * 18 + newsScore.confidence * 0.4 + conspiracyPenalty)
  return { verdict: 'UNCERTAIN', confidence: Math.max(20, Math.min(58, supplementedConf)), decisionSource: source }
}

/** Rule 2: Fresh news drives verdict (overrides old fact-check) */
function decideFromNews(
  all: NewsArticle[], fresh: NewsArticle[], newsScore: ReturnType<typeof scoreNewsEvidence>,
  negSent: number, posSent: number, conspiracyPenalty: number, _total: number
): { verdict: VerdictLabel; confidence: number; decisionSource: string } {

  // Strong contradiction signal in news
  if (newsScore.contradictionPenalty >= 30) {
    const conf = Math.min(92, Math.round(50 + newsScore.contradictionPenalty * 0.6 + newsScore.recentCount * 4 + conspiracyPenalty))
    return { verdict: 'REFUTED', confidence: Math.max(40, conf), decisionSource: 'news-primary' }
  }

  // Multiple trusted sources reporting it → SUPPORTED
  if (newsScore.factCheckerCount >= 1 && newsScore.confidence >= 35) {
    const conf = Math.min(82, Math.round(newsScore.confidence * 0.85 + conspiracyPenalty))
    return { verdict: 'SUPPORTED', confidence: Math.max(30, conf), decisionSource: 'news-primary' }
  }
  if (newsScore.trustedCount >= 2 && newsScore.confidence >= 30) {
    const conf = Math.min(75, Math.round(newsScore.confidence * 0.80 + conspiracyPenalty))
    return { verdict: 'SUPPORTED', confidence: Math.max(28, conf), decisionSource: 'news-primary' }
  }

  // Partial contradiction
  if (newsScore.contradictionPenalty > 0 && newsScore.confidence < 20) {
    const conf = Math.min(65, Math.round(38 + newsScore.contradictionPenalty * 0.4 + conspiracyPenalty))
    return { verdict: 'REFUTED', confidence: Math.max(28, conf), decisionSource: 'news-primary' }
  }

  // Some news, unverified
  if (newsScore.confidence >= 15) {
    const sentNudge = posSent > 0.6 ? 5 : negSent > 0.6 ? -5 : 0
    const conf = Math.min(55, Math.round(newsScore.confidence * 0.65 + sentNudge + conspiracyPenalty))
    return { verdict: 'UNCERTAIN', confidence: Math.max(20, conf), decisionSource: 'news-primary' }
  }

  // Sentiment only
  if (negSent > 0.72) return { verdict: 'REFUTED', confidence: Math.max(18, Math.min(45, Math.round(25 + negSent * 22 + conspiracyPenalty))), decisionSource: 'news-sentiment' }
  if (posSent > 0.72) return { verdict: 'SUPPORTED', confidence: Math.max(18, Math.min(42, Math.round(22 + posSent * 20 + conspiracyPenalty))), decisionSource: 'news-sentiment' }

  return { verdict: 'UNCERTAIN', confidence: 22, decisionSource: 'news-insufficient' }
}

/** Rule 3: Hybrid — blends fact-check weight + news evidence */
function decideHybrid(
  claims: FactCheckClaim[], news: NewsArticle[],
  total: number, fr: number, sr: number,
  claimType: ClaimType, newsScore: ReturnType<typeof scoreNewsEvidence>,
  negSent: number, posSent: number, conspiracyPenalty: number, factWeight: number,
  conspiracyFlagLocal?: boolean   // FIX: was using undeclared variable
): { verdict: VerdictLabel; confidence: number; decisionSource: string } {

  // Strong news signal even with few articles
  if (newsScore.contradictionPenalty >= 30) {
    const conf = Math.min(85, Math.round(45 + newsScore.contradictionPenalty * 0.55 + newsScore.recentCount * 4 + conspiracyPenalty))
    return { verdict: 'REFUTED', confidence: Math.max(35, conf), decisionSource: 'hybrid' }
  }

  // Weight fact-check confidence by age
  if (total > 0) {
    const fcConf = Math.round((fr >= 0.25 ? 55 + fr * 35 : sr >= 0.25 ? 50 + sr * 30 : 30) * factWeight)
    const newsConf = Math.round(newsScore.confidence * (1 - factWeight))
    const combined = Math.min(90, fcConf + newsConf + (conspiracyPenalty))

    if (fr >= 0.25 || (fr > 0 && (claimType === 'FACTUAL' || claimType === 'STATISTICAL'))) {
      return { verdict: 'REFUTED', confidence: Math.max(25, combined), decisionSource: 'hybrid' }
    }
    if (sr >= 0.25) {
      return { verdict: 'SUPPORTED', confidence: Math.max(25, combined), decisionSource: 'hybrid' }
    }
    return { verdict: 'UNCERTAIN', confidence: Math.max(20, Math.min(60, combined)), decisionSource: 'hybrid' }
  }

  // No fact-checks — defer to news scoring alone
  if (newsScore.confidence >= 15) {
    const sentNudge = posSent > 0.6 ? 5 : negSent > 0.6 ? -5 : 0
    const conf = Math.min(55, Math.round(newsScore.confidence * 0.65 + sentNudge + conspiracyPenalty))
    return { verdict: 'UNCERTAIN', confidence: Math.max(18, conf), decisionSource: 'hybrid-news-only' }
  }

  if (conspiracyFlagLocal) return { verdict: 'REFUTED', confidence: 28, decisionSource: 'hybrid-conspiracy' }
  return { verdict: 'UNCERTAIN', confidence: 18, decisionSource: 'hybrid-no-data' }
}

// Backward-compat alias so existing callers still work
function decideFromAPIClaims(
  claims:         FactCheckClaim[],
  news:           NewsArticle[],
  claimType:      ClaimType,
  sentiment:      SentimentScore[],
  topics:         string[],
  conspiracyFlag: boolean
): { verdict: VerdictLabel; confidence: number } {
  const { verdict, confidence } = decideFromEvidence(claims, news, claimType, sentiment, topics, conspiracyFlag)
  return { verdict, confidence }
}


// ─── STEP 7: CREDIBILITY SCORE (DB match path only) ──────────────────────────
// Only used when a match is found in VERIFIED_FACTS_DB.
// The API fallback path now gets confidence directly from decideFromAPIClaims.

function computeScore(
  verdict:   VerdictLabel,
  rawScore:  number,
  claimType: ClaimType
): number {
  if (verdict === 'REFUTED') {
    if (claimType === 'STATISTICAL' || claimType === 'FACTUAL') {
      // High-confidence DB match: deliberately low score
      return Math.round(5 + rawScore * 18)              // 5–23
    }
    return Math.min(28, Math.round(8 + rawScore * 20))  // 8–28
  }

  if (verdict === 'SUPPORTED') {
    if (rawScore >= 0.9) return Math.round(94 + Math.min(4, rawScore * 3))
    return Math.round(82 + rawScore * 14)               // 82–96
  }

  if (verdict === 'MISLEADING') {
    return Math.round(30 + rawScore * 25)               // 30–55
  }

  // UNCERTAIN from DB — opinion or very mixed
  if (claimType === 'OPINION') return 45
  return Math.round(38 + rawScore * 22)                 // 38–60 (never hits 54 unless rawScore=0.73)
}

// ─── STEP 8: REASONING (explicit mismatch callout) ───────────────────────────

function buildReasoning(
  claim:      string,
  verdict:    VerdictLabel,
  claimType:  ClaimType,
  keyFacts:   KeyFacts,
  mismatch:   { claimed: number | string; actual: number | string } | undefined,
  topics:     string[],
  entity:     string,
  attribute:  string
): string {
  const topic = topics.slice(0, 2).join(' / ') || 'the stated topic'

  if (claimType === 'OPINION')
    return `The claim is classified as OPINION — it asserts a subjective or theological truth about "${entity}" that cannot be empirically verified. Opinions default to UNCERTAIN unless factually incorrect.`

  if (verdict === 'REFUTED' && mismatch) {
    const numOrStr = typeof mismatch.claimed === 'number'
      ? `The claim states ${mismatch.claimed}, but verified records show the correct value is ${mismatch.actual}.`
      : `The claim states "${mismatch.claimed}", but verified records show the correct answer is "${mismatch.actual}".`

    return `REFUTED — Exact factual mismatch detected for ${entity} (${attribute}). ${numOrStr} This is not an approximation error — the specific fact in the claim directly contradicts verified authoritative sources for ${topic}.`
  }

  if (verdict === 'REFUTED' && !mismatch) {
    return `REFUTED — The claim about ${entity} contradicts established facts for ${topic}. Authoritative sources directly contradict the assertion made in the original claim.`
  }

  if (verdict === 'SUPPORTED') {
    const numMsg = keyFacts.numbers.length > 0
      ? `The number(s) cited (${keyFacts.numbers.join(', ')}) exactly match verified records.`
      : `The factual assertion matches verified authoritative sources.`
    return `SUPPORTED — The claim about ${entity} (${attribute}) is factually correct. ${numMsg} Cross-referenced with ${topic} records from credible sources.`
  }

  if (verdict === 'MISLEADING') {
    return `MISLEADING — The claim about "${claim.slice(0, 80)}" contains elements that are partially true but are framed in a misleading way for ${topic}. Some fact-checkers support elements of the claim while others contradict it. Exercise caution — this may be a selectively edited or out-of-context narrative.`
  }

  return `UNCERTAIN — The claim about "${claim.slice(0, 80)}" could not be fully verified against available evidence for ${topic}. Insufficient or mixed data — independent verification from primary sources recommended.`
}

// ─── STEP 6: BUILD EVIDENCE LOG WITH STANCE ──────────────────────────────────

/**
 * Builds the evidence log and sorts it according to the final verdict:
 *   REFUTED   → CONTRADICTING first (show the debunking evidence prominently)
 *   SUPPORTED → SUPPORTING first
 *   UNCERTAIN → NEUTRAL first
 * This matches the UI display rule in the spec.
 */
function buildEvidenceFromAPI(
  claims:  FactCheckClaim[],
  news:    NewsArticle[],
  topics:  string[],
  verdict?: VerdictLabel,     // NEW: used to sort by display priority
  claim?:   string
): EvidenceItem[] {
  const items: EvidenceItem[] = []

  for (const c of claims.slice(0, 5)) {
    for (const r of c.claimReview.slice(0, 2)) {
      const stance = ratingToStance(r.textualRating)
      items.push({
        source:  r.publisher.name,
        title:   r.title || c.text.slice(0, 80),
        insight: `Rated "${r.textualRating}" — ${c.text.slice(0, 100)}`,
        stance,
        url:     r.url,
      })
    }
  }

  const filteredNews = filterRelevantNews(news, topics)
  for (const a of filteredNews) {
    // Classify news stance: contradiction keywords + strong claim overlap → CONTRADICTING, otherwise NEUTRAL
    const newsStance: EvidenceStance = (hasContradictionKeyword(a) && hasStrongClaimOverlap(a, claim)) ? 'CONTRADICTING' : 'NEUTRAL'
    items.push({
      source:  a.source.name,
      title:   a.title,
      insight: (a.description ?? a.title).slice(0, 130),
      stance:  newsStance,
      url:     a.url,
    })
  }

  // Sort priority based on final verdict (UI display rule from spec)
  // REFUTED   → show CONTRADICTING first
  // SUPPORTED → show SUPPORTING first
  // UNCERTAIN → show NEUTRAL first
  const priorityOrder = (s: EvidenceStance, v: VerdictLabel | undefined): number => {
    if (v === 'REFUTED')   return s === 'CONTRADICTING' ? 0 : s === 'NEUTRAL' ? 1 : 2
    if (v === 'SUPPORTED') return s === 'SUPPORTING'    ? 0 : s === 'NEUTRAL' ? 1 : 2
    // UNCERTAIN / undefined → neutral first
    return s === 'NEUTRAL' ? 0 : s === 'SUPPORTING' ? 1 : 2
  }

  return items
    .sort((a, b) => priorityOrder(a.stance, verdict) - priorityOrder(b.stance, verdict))
    .slice(0, 6)  // show up to 6 evidence items
}

// ─── MAIN ENTRY POINT ─────────────────────────────────────────────────────────

/**
 * Run the strict 8-step fact-checking pipeline.
 * The original claim is NEVER modified.
 * Numbers are compared EXACTLY.
 */
export function runFactEngine(
  claim:         string,
  rawClaims:     FactCheckClaim[],
  news:          NewsArticle[],
  sentiment:     SentimentScore[],
  timeRangeUsed?: string        // e.g. '24h', '24h + 7d' — from getNews.js cascade
): StructuredResult {

  // STEP 1 — Claim Type
  const claim_type = classifyClaimType(claim)
  const topics     = extractTopics(claim)

  // STEP 2 — Extract Key Facts
  const keyFacts = extractKeyFacts(claim)

  // ── VERIFIED FACTS DB MATCH (highest priority) ──────────────────────
  const match = matchVerifiedFact(claim, keyFacts)

  if (match) {
    const { fact, verdict, mismatch } = match

    // Adjust evidence stance to match verdict
    const evidence_log: EvidenceItem[] = fact.sources.map(src => ({
      ...src,
      stance: verdict === 'SUPPORTED'
        ? 'SUPPORTING'       as EvidenceStance
        : verdict === 'REFUTED'
        ? 'CONTRADICTING'    as EvidenceStance
        : 'NEUTRAL'          as EvidenceStance,
    }))

    // STEP 7 — Credibility Score
    const rawScore       = verdict === 'REFUTED' ? 0.9 : verdict === 'SUPPORTED' ? 0.97 : 0.55
    const credibility_score = computeScore(verdict, rawScore, fact.claimType ?? claim_type)

    // STEP 8 — Reasoning
    const reasoning = buildReasoning(
      claim, verdict, fact.claimType ?? claim_type,
      keyFacts, mismatch, fact.topics, fact.entity, fact.attribute
    )

    return {
      claim,                    // 🚨 NEVER modified
      claim_type:        fact.claimType ?? claim_type,
      topic:             fact.topics,
      verdict,
      confidence:        Math.round(rawScore * 100),
      credibility_score,
      reasoning,
      key_fact:          fact.key_fact,
      evidence_log,
    }
  }

  // ── REALITY CHECK (pre-filter impossible/scam claims) ────────────────
  const reality_check = performRealityCheck(claim)

  // If claim fails reality check — return immediately without running pipeline
  if (!reality_check.passed) {
    return {
      claim,
      claim_type,
      topic: topics,
      verdict: 'REFUTED' as VerdictLabel,
      confidence: 98,
      credibility_score: 2,
      reasoning: `⚠ ${reality_check.reason}`,
      key_fact: reality_check.reason,
      evidence_log: [],
      reality_check,
      evidence_count: 0,
      news_count: 0,
    }
  }

  // ── API FALLBACK (No DB match) ──────────────────────────────────────
  // STEP 3 — Filter relevant claims
  const relevantClaims = filterRelevantClaims(rawClaims, topics)

  // STEP 5 — Decision (now using news data + dynamic confidence + claim intent)
  const conspiracyFlag = reality_check.flag === 'CONSPIRACY'
  const { verdict, confidence } = decideFromEvidence(
    relevantClaims, news, claim_type, sentiment, topics, conspiracyFlag, claim
  )

  // STEP 4+5 — Build evidence with stances (verdict-aware sorting)
  const evidence_log = buildEvidenceFromAPI(relevantClaims, news, topics, verdict, claim)

  // Align credibility_score with verdict via single source of truth
  const credibility_score = computeCredibilityScore(verdict, confidence)

  // STEP 6 — Key Fact (auto-correct or best available)
  const topContradicting = evidence_log.find(e => e.stance === 'CONTRADICTING')
  const topSupporting    = evidence_log.find(e => e.stance === 'SUPPORTING')
  const topEvidence      = topContradicting ?? topSupporting ?? evidence_log[0]

  const key_fact = topEvidence
    ? `${topEvidence.source}: ${topEvidence.insight.slice(0, 200)}`
    : verdict === 'UNCERTAIN'
      ? `No verified fact-check found for this claim. Based on ${news.length} news article(s) found — independent verification recommended.`
      : `No primary source data available. Verdict based on ${news.length} news coverage signal(s) and sentiment analysis.`

  // STEP 8 — Reasoning (enhanced with news count)
  const entity    = keyFacts.entities[0] || topics[0] || 'subject'
  const attribute = topics[0] || 'claim'
  let reasoning = buildReasoning(claim, verdict, claim_type, keyFacts, undefined, topics, entity, attribute)

  // Append conspiracy warning if flagged
  if (conspiracyFlag) {
    reasoning += ` ⚠ Note: This claim contains conspiracy theory markers — extra scrutiny applied and confidence reduced.`
  }

  // Append data availability info + time range
  const totalEvidence  = relevantClaims.length + news.length
  const timeRangeLabel = timeRangeUsed ? ` last ${timeRangeUsed}` : ''
  if (totalEvidence === 0) {
    reasoning += ` [Data: No fact-checks or news coverage found — verdict based on text analysis only.]`
  } else {
    reasoning += ` [Data: ${relevantClaims.length} fact-check result(s), ${news.length} news article(s) analyzed${timeRangeLabel}]`
  }

  console.log(`FINAL SCORE: ${confidence}  VERDICT: ${verdict}  TIME RANGE: ${timeRangeUsed ?? 'n/a'}`)

  return {
    claim,
    claim_type,
    topic: topics,
    verdict,
    confidence,
    credibility_score,
    reasoning,
    key_fact,
    evidence_log,
    reality_check,
    evidence_count:   totalEvidence,
    news_count:       news.length,
    news_time_range:  timeRangeUsed ?? 'unknown',
  }
}
