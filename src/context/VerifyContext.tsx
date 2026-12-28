import React, { createContext, useContext, useState } from 'react'
import type { FactCheckClaim, NewsArticle, SentimentScore, VerdictLabel } from '../services/api'
import type { EvidenceItem, ClaimType } from '../services/factEngine'

// ─── Types ────────────────────────────────────────────────────────────────────
export interface VerificationEntry {
  id: string
  claim: string
  verdict: VerdictLabel
  confidence: number           // legacy display alias for credibility_score
  credibility_score?: number   // 9-step engine score (0–100)
  summary: string              // short one-liner (legacy)
  reasoning?: string           // STEP 9 explanation
  explanation?: string         // alias kept for backward compat
  key_fact?: string            // STEP 8 verified fact
  claim_type?: ClaimType       // STEP 1 classification
  topic?: string[]             // extracted topic tags
  evidence_log?: EvidenceItem[] // structured evidence with relevance + per-item verdict
  claims: FactCheckClaim[]
  sentiment: SentimentScore[]
  news: NewsArticle[]
  category: string
  source: string
  timestamp: string
  virality_score?: number       // 0-100 virality score
  virality_label?: 'Normal' | 'Rising' | 'Exploding'
  // Reality check result
  reality_check?: { passed: boolean; flag: string; reason: string }
  evidence_count?: number       // total evidence pieces used
  news_count?: number           // news articles found
  news_time_range?: string      // cascading time bucket used: '24h', '24h + 7d', etc.
  decisionSource?: 'gemini' | 'fallback' // whether Gemini or local factEngine produced the verdict
  sentiment_label?: string      // Gemini sentiment classification
  sensationalism_score?: number // Gemini 0-10 sensationalism score
}


interface VerifyContextType {
  current: VerificationEntry | null
  history: VerificationEntry[]
  isLoading: boolean
  setLoading: (v: boolean) => void
  setCurrent: (entry: VerificationEntry) => void
  claimInput: string
  setClaimInput: (v: string) => void
  clearHistory: () => void
}

// ─── Seed history (real-looking India-centric misinformation data) ─────────────
const SEED: VerificationEntry[] = [
  {
    id: 'seed-1',
    claim: 'Viral video shows voting machines being tampered with during Indian state elections.',
    verdict: 'REFUTED', confidence: 97,
    summary: 'ECI confirmed the footage is from a 2017 demonstration setup, not an active polling booth.',
    claims: [], sentiment: [], news: [],
    category: 'Geopolitics', source: 'WhatsApp',
    timestamp: new Date(Date.now() - 1 * 24 * 3600_000).toISOString(),
  },
  {
    id: 'seed-2',
    claim: 'India\'s GDP grew at 8.4% in Q3 FY2024 — fastest in G20.',
    verdict: 'SUPPORTED', confidence: 91,
    summary: 'Confirmed by Ministry of Statistics press note and IMF World Economic Outlook.',
    claims: [], sentiment: [], news: [],
    category: 'Finance', source: 'Web Portal',
    timestamp: new Date(Date.now() - 2 * 24 * 3600_000).toISOString(),
  },
  {
    id: 'seed-3',
    claim: 'New strain of bird flu spreading through poultry farms in Maharashtra and Gujarat.',
    verdict: 'UNCERTAIN', confidence: 48,
    summary: 'ICAR reports isolated cases only; no confirmed cross-state spread yet.',
    claims: [], sentiment: [], news: [],
    category: 'Public Health', source: 'Telegram',
    timestamp: new Date(Date.now() - 3 * 24 * 3600_000).toISOString(),
  },
  {
    id: 'seed-4',
    claim: 'AI-generated deepfake video of PM Modi announcing emergency tax relief goes viral.',
    verdict: 'REFUTED', confidence: 100,
    summary: 'PIB Fact Check confirmed synthetic origin; no such announcement was made.',
    claims: [], sentiment: [], news: [],
    category: 'AI Synthetic Media', source: 'X.com',
    timestamp: new Date(Date.now() - 4 * 24 * 3600_000).toISOString(),
  },
  {
    id: 'seed-5',
    claim: 'Cyclone Remal caused over ₹4,000 crore in agricultural damage across Odisha and West Bengal.',
    verdict: 'SUPPORTED', confidence: 88,
    summary: 'Damage figures corroborated by NDMA report and Chief Ministers\' relief estimates.',
    claims: [], sentiment: [], news: [],
    category: 'Climate Policy', source: 'Web Portal',
    timestamp: new Date(Date.now() - 6 * 24 * 3600_000).toISOString(),
  },
  {
    id: 'seed-6',
    claim: 'Drinking hot water with turmeric cures dengue fever within 24 hours.',
    verdict: 'REFUTED', confidence: 99,
    summary: 'No clinical evidence supports this claim. AIIMS advises platelet monitoring and hospitalisation.',
    claims: [], sentiment: [], news: [],
    category: 'Public Health', source: 'WhatsApp',
    timestamp: new Date(Date.now() - 7 * 24 * 3600_000).toISOString(),
  },
]

function loadHistory(): VerificationEntry[] {
  try {
    const raw = localStorage.getItem('vcr_history')
    const stored: VerificationEntry[] = raw ? JSON.parse(raw) : []
    const ids = new Set(stored.map(e => e.id))
    return [...stored, ...SEED.filter(s => !ids.has(s.id))]
  } catch {
    return SEED
  }
}

const VerifyContext = createContext<VerifyContextType>({
  current: null, history: SEED, isLoading: false,
  setLoading: () => {}, setCurrent: () => {}, clearHistory: () => {},
  claimInput: '', setClaimInput: () => {},
})

export function VerifyProvider({ children }: { children: React.ReactNode }) {
  const [current, setCurrentState] = useState<VerificationEntry | null>(null)
  const [history, setHistory] = useState<VerificationEntry[]>(loadHistory)
  const [isLoading, setLoading] = useState(false)
  const [claimInput, setClaimInput] = useState('')

  const setCurrent = (entry: VerificationEntry) => {
    setCurrentState(entry)
    setHistory(prev => {
      const updated = [entry, ...prev.filter(h => h.id !== entry.id)].slice(0, 100)
      try { localStorage.setItem('vcr_history', JSON.stringify(updated)) } catch { /* quota */ }
      return updated
    })
  }

  const clearHistory = () => {
    try { localStorage.removeItem('vcr_history') } catch { /* quota */ }
    setHistory([])
    setCurrentState(null)
  }

  return (
    <VerifyContext.Provider value={{ current, history, isLoading, setLoading, setCurrent, claimInput, setClaimInput, clearHistory }}>
      {children}
    </VerifyContext.Provider>
  )
}

export const useVerify = () => useContext(VerifyContext)
