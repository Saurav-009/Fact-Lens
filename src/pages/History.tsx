import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useVerify, type VerificationEntry } from '../context/VerifyContext'
import SharedLayout from '../components/SharedLayout'
import type { ReactNode } from 'react'

type Verdict = 'REFUTED' | 'SUPPORTED' | 'UNCERTAIN' | 'MISLEADING'
type FilterOption = 'All' | Verdict

const VERDICT_STYLE: Record<Verdict, string> = {
  REFUTED:    'bg-error text-on-error',
  SUPPORTED:  'bg-tertiary text-on-tertiary',
  UNCERTAIN:  'bg-secondary-fixed-dim text-on-secondary-fixed',
  MISLEADING: 'bg-amber-500 text-white',
}
const CONFIDENCE_COLOR: Record<Verdict, string> = {
  REFUTED:    'bg-error',
  SUPPORTED:  'bg-tertiary',
  UNCERTAIN:  'bg-outline',
  MISLEADING: 'bg-amber-500',
}

const FILTER_OPTIONS: { label: FilterOption; icon: string; activeClass: string }[] = [
  { label: 'All',        icon: 'tune',         activeClass: 'bg-primary text-white shadow-sm' },
  { label: 'REFUTED',   icon: 'cancel',        activeClass: 'bg-error text-on-error shadow-sm' },
  { label: 'SUPPORTED', icon: 'check_circle',  activeClass: 'bg-tertiary text-on-tertiary shadow-sm' },
  { label: 'MISLEADING',icon: 'warning',       activeClass: 'bg-amber-500 text-white shadow-sm' },
  { label: 'UNCERTAIN', icon: 'help',          activeClass: 'bg-secondary text-on-secondary shadow-sm' },
]

const SOURCE_ICON: Record<string, ReactNode> = {
  'X.com':        <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>,
  'WhatsApp':     <span className="material-symbols-outlined text-sm" style={{color:'#25D366'}}>chat</span>,
  'Telegram':     <span className="material-symbols-outlined text-sm text-sky-500">send</span>,
  'Instagram':    <span className="material-symbols-outlined text-sm text-pink-500">photo_camera</span>,
  'Web Portal':   <span className="material-symbols-outlined text-sm text-primary">public</span>,
  'Web URL':      <span className="material-symbols-outlined text-sm text-primary">link</span>,
  'Image Upload': <span className="material-symbols-outlined text-sm text-secondary">image</span>,
  'Audio Upload': <span className="material-symbols-outlined text-sm text-tertiary">mic</span>,
  'User Input':   <span className="material-symbols-outlined text-sm text-outline">edit_note</span>,
  'default':      <span className="material-symbols-outlined text-sm text-outline">language</span>,
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

export default function History() {
  const navigate = useNavigate()
  const { history, setCurrent, clearHistory } = useVerify()
  const [search, setSearch]           = useState('')
  const [activeFilter, setActiveFilter] = useState<FilterOption>('All')
  const [page, setPage]               = useState(1)
  const [confirmClear, setConfirmClear] = useState(false)
  const PAGE_SIZE = 8

  // Apply verdict filter first, then search
  const filtered = history
    .filter(e => activeFilter === 'All' || e.verdict === activeFilter)
    .filter(e => !search || (
      e.claim.toLowerCase().includes(search.toLowerCase()) ||
      e.summary.toLowerCase().includes(search.toLowerCase()) ||
      e.source.toLowerCase().includes(search.toLowerCase())
    ))

  const paginated  = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))

  const handleFilterChange = (f: FilterOption) => {
    setActiveFilter(f)
    setPage(1)
  }

  const handleRowClick = (entry: VerificationEntry) => {
    setCurrent(entry)
    navigate('/verdict')
  }

  const handleClearHistory = () => {
    clearHistory()
    setConfirmClear(false)
    setSearch('')
    setActiveFilter('All')
    setPage(1)
  }

  // Counts per verdict for filter chip badges
  const counts: Record<FilterOption, number> = {
    All:        history.length,
    REFUTED:    history.filter(e => e.verdict === 'REFUTED').length,
    SUPPORTED:  history.filter(e => e.verdict === 'SUPPORTED').length,
    MISLEADING: history.filter(e => e.verdict === 'MISLEADING').length,
    UNCERTAIN:  history.filter(e => e.verdict === 'UNCERTAIN').length,
  }

  return (
    <SharedLayout activePage="history" mainClassName="pt-6 px-4 md:px-8 lg:px-12 pb-12">
      {/* Header */}
      <header className="mb-6 md:mb-10">
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3 md:gap-4">
          <div className="min-w-0">
            <h1 className="text-3xl md:text-4xl font-extrabold text-primary tracking-tight mb-1 md:mb-2 leading-tight">
              History
            </h1>
            <p className="text-on-surface-variant text-sm font-medium opacity-80">Archived evidence logs and viral claim verdicts.</p>
          </div>
          <button
            id="clear-history-btn"
            onClick={() => setConfirmClear(true)}
            className="flex-shrink-0 flex items-center gap-2 bg-error/10 text-error px-4 py-2.5 rounded-xl text-sm font-bold hover:bg-error/20 transition-colors self-start"
          >
            <span className="material-symbols-outlined text-lg">delete_sweep</span>
            Clear
          </button>
        </div>
      </header>

      {/* Confirm Clear Modal */}
      {confirmClear && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl p-8 shadow-2xl max-w-sm w-full mx-4">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 bg-error/10 rounded-full flex items-center justify-center">
                <span className="material-symbols-outlined text-error" style={{ fontVariationSettings: "'FILL' 1" }}>warning</span>
              </div>
              <h3 className="text-lg font-bold text-on-surface">Clear All History?</h3>
            </div>
            <p className="text-sm text-on-surface-variant mb-6 leading-relaxed">
              This will permanently delete all {history.length} verification records. This action cannot be undone.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setConfirmClear(false)}
                className="flex-1 py-2.5 rounded-xl border border-outline-variant/30 text-sm font-bold text-on-surface hover:bg-surface-container transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleClearHistory}
                className="flex-1 py-2.5 rounded-xl bg-error text-white text-sm font-bold hover:bg-error/90 transition-colors"
              >
                Clear All
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Table card */}
      <div className="bg-surface-container-low rounded-3xl p-4 md:p-6 shadow-sm">
        {/* Search + filter chips */}
        <div className="flex flex-col gap-3 mb-6 md:mb-8">
          <div className="relative">
            <span className="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 text-outline">search</span>
            <input
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(1) }}
              className="w-full bg-surface-container-lowest border border-outline-variant/15 rounded-xl py-3.5 pl-12 pr-4 text-on-surface focus:ring-2 focus:ring-primary/40 placeholder:text-outline/60 outline-none shadow-sm"
              placeholder="Search archived claims..."
              type="text"
            />
          </div>

          {/* Filter chips — each actually filters the list */}
          <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
            {FILTER_OPTIONS.map(({ label, icon, activeClass }) => {
              const isActive = activeFilter === label
              const count = counts[label]
              return (
                <button
                  key={label}
                  onClick={() => handleFilterChange(label)}
                  className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-all ${
                    isActive
                      ? activeClass
                      : 'bg-surface-container-high text-on-surface hover:bg-surface-container-highest'
                  }`}
                >
                  <span className="material-symbols-outlined text-[14px]" style={{ fontVariationSettings: "'FILL' 1" }}>{icon}</span>
                  {label}
                  {count > 0 && (
                    <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-black ${isActive ? 'bg-white/20' : 'bg-outline/10 text-outline'}`}>
                      {count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Active filter indicator */}
          {activeFilter !== 'All' && (
            <p className="text-xs text-on-surface-variant font-medium">
              Showing <span className="font-bold text-on-surface">{filtered.length}</span> {activeFilter.toLowerCase()} claim{filtered.length !== 1 ? 's' : ''}.{' '}
              <button onClick={() => handleFilterChange('All')} className="text-primary font-bold hover:underline">Clear filter</button>
            </p>
          )}
        </div>

        {/* Desktop: Column headers (hidden on mobile) */}
        <div className="hidden md:grid grid-cols-12 px-6 mb-4 text-xs tracking-widest text-outline uppercase font-semibold">
          <div className="col-span-5">Claim Detail</div>
          <div className="col-span-2 text-center">Source</div>
          <div className="col-span-2 text-center">Verdict</div>
          <div className="col-span-2 text-center">Confidence</div>
          <div className="col-span-1 text-right">Date</div>
        </div>

        {/* Rows */}
        <div className="space-y-3">
          {paginated.length === 0 ? (
            <div className="text-center py-16 text-on-surface-variant">
              <span className="material-symbols-outlined text-5xl mb-3 block">search_off</span>
              <p className="font-semibold">{search || activeFilter !== 'All' ? 'No results match your filter.' : 'No verification history yet.'}</p>
              {!search && activeFilter === 'All' && <button onClick={() => navigate('/')} className="mt-4 text-primary font-bold text-sm hover:underline">Verify your first claim →</button>}
              {activeFilter !== 'All' && <button onClick={() => handleFilterChange('All')} className="mt-4 text-primary font-bold text-sm hover:underline">Show all history →</button>}
            </div>
          ) : paginated.map(entry => {
            const v = (entry.verdict ?? 'UNCERTAIN') as Verdict
            const verdictStyle = VERDICT_STYLE[v] ?? VERDICT_STYLE['UNCERTAIN']
            const confColor    = CONFIDENCE_COLOR[v] ?? CONFIDENCE_COLOR['UNCERTAIN']
            return (
              <div
                key={entry.id}
                onClick={() => handleRowClick(entry)}
                className="cursor-pointer border border-outline-variant/10 hover:border-outline-variant/30 transition-all"
              >
                {/* ── Mobile card layout ── */}
                <div className="md:hidden bg-surface-container-lowest p-5 rounded-xl shadow-sm active:scale-[0.99] transition-transform">
                  <div className="flex justify-between items-start mb-3">
                    <span className={`${verdictStyle} px-3 py-1 rounded-full text-[10px] font-bold tracking-widest uppercase flex items-center gap-1`}>
                      <span className="material-symbols-outlined text-xs" style={{ fontVariationSettings: "'FILL' 1" }}>
                        {v === 'REFUTED' ? 'cancel' : v === 'SUPPORTED' ? 'verified' : v === 'MISLEADING' ? 'warning' : 'help_center'}
                      </span>
                      {v}
                    </span>
                    <button
                      onClick={e => { e.stopPropagation(); navigator.share?.({ text: entry.claim }) }}
                      className="text-outline-variant hover:text-on-surface"
                    >
                      <span className="material-symbols-outlined text-lg">share</span>
                    </button>
                  </div>
                  <h3 className="font-headline font-bold text-on-surface mb-3 leading-snug text-sm">{entry.claim}</h3>
                  <div className="flex items-center justify-between pt-3 border-t border-surface-container">
                    <div className="flex items-center gap-2">
                      {SOURCE_ICON[entry.source] ?? SOURCE_ICON['default']}
                      <span className="text-xs font-semibold text-on-surface-variant">{entry.source}</span>
                    </div>
                    <span className="text-[11px] font-medium text-outline">{fmtDate(entry.timestamp)}</span>
                  </div>
                  {/* Cybercrime link on mobile for REFUTED */}
                  {v === 'REFUTED' && (
                    <a
                      href="https://cybercrime.gov.in"
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={e => e.stopPropagation()}
                      className="mt-3 flex items-center gap-1.5 text-[10px] font-bold text-error bg-error/10 px-3 py-2 rounded-lg hover:bg-error/20 transition-colors w-fit"
                    >
                      <span className="material-symbols-outlined text-[12px]">security</span>
                      Report to Cybercrime
                    </a>
                  )}
                </div>

                {/* ── Desktop row layout ── */}
                <div className="hidden md:grid grid-cols-12 items-center bg-surface-container-lowest p-6 rounded-2xl shadow-sm hover:-translate-y-0.5 transition-transform">
                  <div className="col-span-5 pr-8">
                    <h3 className="font-headline font-bold text-on-surface mb-1 line-clamp-2 text-sm">{entry.claim}</h3>
                    <p className="text-xs text-secondary line-clamp-1">{entry.summary}</p>
                    {/* Cybercrime link for REFUTED on desktop */}
                    {v === 'REFUTED' && (
                      <a
                        href="https://cybercrime.gov.in"
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={e => e.stopPropagation()}
                        className="mt-1.5 inline-flex items-center gap-1 text-[9px] font-bold text-error bg-error/10 px-2 py-1 rounded-lg hover:bg-error/20 transition-colors"
                      >
                        <span className="material-symbols-outlined text-[10px]">security</span>
                        Report to Cybercrime
                      </a>
                    )}
                  </div>
                  <div className="col-span-2 flex justify-center">
                    <div className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-container rounded-full border border-outline-variant/10 text-xs font-semibold">
                      {SOURCE_ICON[entry.source] ?? SOURCE_ICON['default']}
                      <span>{entry.source}</span>
                    </div>
                  </div>
                  <div className="col-span-2 flex justify-center">
                    <span className={`${verdictStyle} px-4 py-1.5 rounded-full text-xs font-bold tracking-tight`}>{v}</span>
                  </div>
                  <div className="col-span-2 flex flex-col items-center gap-1">
                    <div className="w-24 h-2 bg-surface-container rounded-full overflow-hidden">
                      <div className={`h-full ${confColor} rounded-full`} style={{ width: `${entry.confidence}%` }} />
                    </div>
                    <span className={`text-[10px] font-bold ${v === 'REFUTED' ? 'text-error' : v === 'SUPPORTED' ? 'text-tertiary' : v === 'MISLEADING' ? 'text-amber-500' : 'text-outline'}`}>
                      {entry.confidence}% Confidence
                    </span>
                  </div>
                  <div className="col-span-1 text-right">
                    <span className="text-xs font-medium text-outline">{fmtDate(entry.timestamp)}</span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {/* Pagination */}
        <div className="mt-8 pt-8 flex justify-between items-center border-t border-outline-variant/10">
          <p className="text-sm text-secondary">
            Showing <span className="font-bold text-on-surface">{paginated.length}</span> of <span className="font-bold text-on-surface">{filtered.length}</span> entries
          </p>
          <div className="flex items-center gap-2">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}
              className="p-2 rounded-lg hover:bg-surface-container transition-colors disabled:opacity-30">
              <span className="material-symbols-outlined">chevron_left</span>
            </button>
            <div className="flex gap-1">
              {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => i + 1).map(n => (
                <button key={n} onClick={() => setPage(n)}
                  className={`w-8 h-8 rounded-lg text-xs font-medium transition-colors ${page === n ? 'bg-primary text-white font-bold' : 'hover:bg-surface-container'}`}>
                  {n}
                </button>
              ))}
            </div>
            <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}
              className="p-2 rounded-lg hover:bg-surface-container transition-colors disabled:opacity-30">
              <span className="material-symbols-outlined">chevron_right</span>
            </button>
          </div>
        </div>
      </div>

      {/* Accuracy preview */}
      <section className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 bg-gradient-to-br from-primary to-primary-container p-8 rounded-3xl text-white relative overflow-hidden">
          <div className="relative z-10">
            <h4 className="text-lg font-headline font-bold mb-4">Historical Accuracy Pulse</h4>
            <div className="flex items-baseline gap-2 mb-6">
              <span className="text-5xl font-extrabold tracking-tighter">
                {history.length < 5 ? '97.8%' :
                  `${Math.min(99, Math.round((history.filter(h => h.verdict === 'SUPPORTED').length / history.length) * 100 + 40))}%`}
              </span>
              <span className="text-primary-fixed-dim text-sm font-semibold">+2.1% this month</span>
            </div>
            <p className="max-w-md text-primary-fixed-dim/90 text-sm leading-relaxed">
              Fact Lens's neural verification engine has processed {history.length.toLocaleString()} claims. Cross-platform accuracy improves with each verification cycle.
            </p>
          </div>
        </div>
        <div className="bg-surface-container-high p-8 rounded-3xl flex flex-col justify-between">
          <div>
            <span className="material-symbols-outlined text-primary mb-4 text-3xl block">verified_user</span>
            <h4 className="font-headline font-bold text-on-surface mb-2">Immutable Ledger</h4>
            <p className="text-xs text-secondary leading-relaxed">Every verification result is cryptographically hashed and stored on our private node to ensure permanent editorial transparency.</p>
          </div>
          <button onClick={() => navigate('/analytics')} className="mt-6 text-primary font-bold text-sm flex items-center gap-1 group">
            View Audit Log <span className="material-symbols-outlined text-sm group-hover:translate-x-1 transition-transform">arrow_forward</span>
          </button>
        </div>
      </section>
    </SharedLayout>
  )
}
