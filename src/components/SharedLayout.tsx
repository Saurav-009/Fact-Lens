import { type ReactNode, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'

export type ActivePage =
  | 'dashboard' | 'live-radar' | 'history' | 'analytics' | 'settings' | 'verdict'

const NAV_ITEMS = [
  { id: 'dashboard',  label: 'Home',     icon: 'home',    path: '/'          },
  { id: 'live-radar', label: 'Radar',    icon: 'radar',   path: '/live-radar'},
  { id: 'history',    label: 'History',  icon: 'history', path: '/history'   },
  { id: 'settings',   label: 'Settings', icon: 'settings',path: '/settings'  },
] as const

const SIDEBAR_ITEMS = [
  { id: 'dashboard',  label: 'Dashboard',  icon: 'dashboard',  path: '/'          },
  { id: 'live-radar', label: 'Live Radar', icon: 'radar',       path: '/live-radar'},
  { id: 'history',    label: 'History',    icon: 'history',     path: '/history'   },
  { id: 'analytics',  label: 'Analytics',  icon: 'leaderboard', path: '/analytics' },
  { id: 'settings',   label: 'Settings',   icon: 'settings',    path: '/settings'  },
] as const

interface SharedLayoutProps {
  activePage: ActivePage
  children: ReactNode
  mainClassName?: string
}

// ─── Notification popup ───────────────────────────────────────────────────────
const NOTIFS = [
  { icon: 'cancel',       cls: 'text-error',   msg: 'New REFUTED claim detected: PM deepfake alert',    time: '2m ago' },
  { icon: 'trending_up',  cls: 'text-primary', msg: 'Viral score spike on WhatsApp health claim',        time: '14m ago' },
  { icon: 'check_circle', cls: 'text-tertiary',msg: 'Fact-check SUPPORTED: India GDP growth Q3 FY2024', time: '1h ago' },
  { icon: 'warning',      cls: 'text-secondary',msg: 'Uncertain claim rising on Telegram channels',     time: '3h ago' },
]

export default function SharedLayout({ activePage, children, mainClassName = 'p-8' }: SharedLayoutProps) {
  const navigate  = useNavigate()
  const location  = useLocation()
  const [notifOpen, setNotifOpen] = useState(false)
  const [helpOpen,  setHelpOpen]  = useState(false)

  const active = (id: string) =>
    activePage === id || (activePage === 'verdict' && id === 'live-radar')

  const topItems = SIDEBAR_ITEMS.filter(i => i.id !== 'settings')

  // For mobile bottom nav: determine active based on current path
  const mobileActive = (path: string) => {
    if (path === '/') return location.pathname === '/'
    return location.pathname.startsWith(path)
  }

  return (
    <div className="bg-surface text-on-surface min-h-screen font-body">

      {/* ── FIXED TOP NAV ──────────────────────────────────────────── */}
      <nav className="fixed top-0 w-full z-50 bg-slate-50/90 backdrop-blur-xl h-16 flex items-center justify-between px-4 md:px-6 border-b border-slate-200/60 shadow-sm">
        <div className="flex items-center gap-4 md:gap-8">
          <button
            onClick={() => navigate('/')}
            className="flex items-center gap-2 text-lg md:text-xl font-extrabold tracking-tighter text-cyan-950 font-headline hover:opacity-80 transition-opacity"
          >
            <span className="material-symbols-outlined text-primary" style={{ fontVariationSettings: "'FILL' 1" }}>search_check</span>
            <span className="hidden sm:inline">FactLens</span>
            <span className="sm:hidden">FactLens</span>
          </button>
          <div className="hidden md:flex items-center gap-1">
            {topItems.map(item => (
              <button
                key={item.id}
                id={`topnav-${item.id}`}
                onClick={() => navigate(item.path)}
                className={`px-3 py-1 text-sm font-medium rounded-lg transition-all
                  ${active(item.id)
                    ? 'text-cyan-700 font-bold border-b-2 border-cyan-700 rounded-none'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-cyan-800'
                  }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Right icons */}
        <div className="flex items-center gap-2 md:gap-3 relative">
          {/* Notification Bell */}
          <div className="relative">
            <button
              id="topnav-notifications"
              onClick={() => { setNotifOpen(o => !o); setHelpOpen(false) }}
              className="p-2 rounded-full hover:bg-slate-100 transition-colors relative"
            >
              <span className="material-symbols-outlined text-slate-600 text-[20px]">notifications</span>
              <span className="absolute top-1 right-1 w-2 h-2 bg-error rounded-full border border-white" />
            </button>
            {notifOpen && (
              <div className="absolute right-0 top-12 w-72 md:w-80 bg-white rounded-2xl shadow-2xl border border-slate-200 z-50 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100 flex justify-between items-center">
                  <h3 className="font-bold text-sm text-on-surface">Notifications</h3>
                  <button onClick={() => setNotifOpen(false)} className="text-outline hover:text-on-surface">
                    <span className="material-symbols-outlined text-sm">close</span>
                  </button>
                </div>
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {NOTIFS.map((n, i) => (
                    <div key={i} className="flex items-start gap-3 px-5 py-3 hover:bg-slate-50 cursor-pointer">
                      <span className={`material-symbols-outlined text-sm mt-0.5 ${n.cls}`} style={{ fontVariationSettings: "'FILL' 1" }}>{n.icon}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-on-surface line-clamp-2">{n.msg}</p>
                        <p className="text-[10px] text-outline mt-0.5">{n.time}</p>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="px-5 py-3 border-t border-slate-100">
                  <button className="text-xs font-bold text-primary hover:underline">Mark all as read</button>
                </div>
              </div>
            )}
          </div>

          {/* Help / Info — desktop only */}
          <div className="relative hidden md:block">
            <button
              id="topnav-help"
              onClick={() => { setHelpOpen(o => !o); setNotifOpen(false) }}
              className="p-2 rounded-full hover:bg-slate-100 transition-colors"
            >
              <span className="material-symbols-outlined text-slate-600">help_outline</span>
            </button>
            {helpOpen && (
              <div className="absolute right-0 top-12 w-80 bg-white rounded-2xl shadow-2xl border border-slate-200 z-50 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-100 flex justify-between items-center">
                  <h3 className="font-bold text-sm text-on-surface">About FactLens</h3>
                  <button onClick={() => setHelpOpen(false)} className="text-outline hover:text-on-surface">
                    <span className="material-symbols-outlined text-sm">close</span>
                  </button>
                </div>
                <div className="px-5 py-4 space-y-3">
                  <div className="flex items-center gap-3">
                    <span className="material-symbols-outlined text-primary" style={{ fontVariationSettings: "'FILL' 1" }}>search_check</span>
                    <div>
                      <p className="text-sm font-bold text-on-surface">FactLens</p>
                      <p className="text-xs text-outline">Version 2.0 · India Intelligence Node</p>
                    </div>
                  </div>
                  <p className="text-xs text-on-surface-variant leading-relaxed">
                    An AI-powered real-time fact-checking platform monitoring misinformation across Indian social media platforms using Google Fact Check API, HuggingFace NLP, and News API.
                  </p>
                  <div className="space-y-1 text-xs text-on-surface-variant">
                    <div className="flex gap-2"><span className="font-bold">Engine:</span> Google Fact Check + HuggingFace</div>
                    <div className="flex gap-2"><span className="font-bold">Coverage:</span> India — 9 state nodes active</div>
                    <div className="flex gap-2"><span className="font-bold">Update:</span> Real-time, every 60s</div>
                  </div>
                </div>
                <div className="px-5 py-3 border-t border-slate-100">
                  <button
                    onClick={() => {
                      const subject = encodeURIComponent('Error Report — FactLens')
                      const body = encodeURIComponent('Page: \nError description: \nSteps to reproduce: ')
                      window.open(`mailto:support@factlens.in?subject=${subject}&body=${body}`)
                      setHelpOpen(false)
                    }}
                    className="w-full flex items-center justify-center gap-2 bg-error/10 text-error font-bold text-xs py-2.5 rounded-xl hover:bg-error/20 transition-colors"
                  >
                    <span className="material-symbols-outlined text-sm">bug_report</span>
                    Report an Error
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="h-8 w-8 rounded-full overflow-hidden border border-slate-200 cursor-pointer flex-shrink-0" onClick={() => navigate('/settings')}>
            <img
              alt="Profile"
              className="w-full h-full object-cover"
              src="https://lh3.googleusercontent.com/aida-public/AB6AXuBj3Zses75GK-JTPQSXc26_6s3kDHzLMJ7LvYvcfjUBNptPVwwxXnSTUIfkBE5JikPJci43aKNh7S7jbOzPgp9lGTvZratB79NSKqU8toZvRxfYgLi9S33aKggq05HdXVQkTrt0KlDwBVLI8qPobF65Ohx64n6IhCs9cVmu9fhXm7nSAqQV_hmKq8YXJ7mdbJubmx_AWqWCP69WisCEGRSGGmC8pKQk3yLJUJjcnCR6uHxiPNTEaVqkSIupL13fR5dfqM9bBpM12ss"
            />
          </div>
        </div>
      </nav>

      {/* ── FIXED SIDEBAR (desktop only) ────────────────────────────── */}
      <aside className="hidden md:flex flex-col h-screen w-64 fixed left-0 top-0 pt-16 bg-slate-100 border-r border-slate-200 z-40">
        <div className="px-6 pt-6 pb-4">
          <h2 className="text-sm font-black text-cyan-900 uppercase tracking-widest font-headline">
            Truth Intelligence
          </h2>
          <p className="text-[10px] text-slate-500 uppercase tracking-[0.2em] font-medium mt-0.5">
            Verification Node 04
          </p>
        </div>

        <nav className="flex-1 flex flex-col gap-1 px-3">
          {SIDEBAR_ITEMS.map(item => {
            const isActive = active(item.id)
            return (
              <button
                key={item.id}
                id={`sidebar-${item.id}`}
                onClick={() => navigate(item.path)}
                className={`flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm w-full text-left transition-all duration-150
                  ${isActive
                    ? 'bg-white text-cyan-900 shadow-sm font-bold translate-x-1'
                    : 'text-slate-600 font-medium hover:bg-white/60 hover:text-cyan-900'
                  }`}
              >
                <span
                  className="material-symbols-outlined text-[20px] flex-shrink-0"
                  style={isActive ? { fontVariationSettings: "'FILL' 1" } : undefined}
                >
                  {item.icon}
                </span>
                {item.label}
              </button>
            )
          })}
        </nav>

        <div className="px-4 pb-6 pt-4">
          <button
            id="sidebar-verify-btn"
            onClick={() => navigate('/')}
            className="w-full bg-gradient-to-br from-primary to-primary-container text-white py-3 rounded-xl font-semibold shadow-md hover:scale-[0.98] active:scale-95 transition-all flex items-center justify-center gap-2 text-sm"
          >
            <span className="material-symbols-outlined text-sm">verified_user</span>
            Verify New Link
          </button>
        </div>
      </aside>

      {/* ── MAIN CONTENT ────────────────────────────────────────────── */}
      <div className="md:ml-64 pt-16 min-h-screen pb-20 md:pb-0">
        <main className={mainClassName}>
          {children}
        </main>
      </div>

      {/* ── MOBILE BOTTOM NAV (hidden on desktop) ───────────────────── */}
      <nav className="md:hidden fixed bottom-0 left-0 w-full z-50 bg-white/90 backdrop-blur-2xl rounded-t-3xl shadow-[0_-4px_20px_rgba(0,0,0,0.08)] flex justify-around items-center px-2 pt-3 pb-6">
        {NAV_ITEMS.map(item => {
          const isActive = mobileActive(item.path) ||
            (item.id === 'live-radar' && activePage === 'verdict')
          return (
            <button
              key={item.id}
              onClick={() => navigate(item.path)}
              className={`flex flex-col items-center justify-center px-4 py-2 rounded-2xl transition-all duration-200 active:scale-90 ${
                isActive
                  ? 'bg-cyan-100/70 text-cyan-900'
                  : 'text-slate-400 hover:text-cyan-700'
              }`}
            >
              <span
                className="material-symbols-outlined text-[22px]"
                style={isActive ? { fontVariationSettings: "'FILL' 1" } : undefined}
              >
                {item.icon}
              </span>
              <span className="text-[10px] font-bold tracking-wide uppercase mt-0.5">{item.label}</span>
            </button>
          )
        })}
      </nav>

      {/* Backdrop to close popups */}
      {(notifOpen || helpOpen) && (
        <div className="fixed inset-0 z-40" onClick={() => { setNotifOpen(false); setHelpOpen(false) }} />
      )}
    </div>
  )
}
