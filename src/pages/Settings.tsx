import { useState, useEffect } from 'react'
import SharedLayout from '../components/SharedLayout'
import { useVerify } from '../context/VerifyContext'

type Platform = 'twitter' | 'instagram' | 'whatsapp'
type PlanType = 'free' | 'pro'

// ── localStorage helpers ───────────────────────────────────────────────────────
function lsGet<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v !== null ? (JSON.parse(v) as T) : fallback
  } catch { return fallback }
}
function lsSet<T>(key: string, value: T): void {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* ignore quota errors */ }
}

// ── One-time migration: clear old hardcoded defaults left by earlier builds ────
function migrateProfile() {
  const migKey = 'vcr_profile_migrated_v2'
  if (localStorage.getItem(migKey)) return
  // If name is still the old hardcoded value from previous builds, reset it
  const storedName = localStorage.getItem('vcr_profile_name')
  if (storedName === '"Alex Rivera"' || storedName === 'Alex Rivera') {
    localStorage.removeItem('vcr_profile_name')
  }
  const storedRole = localStorage.getItem('vcr_profile_role')
  if (storedRole === '"Senior Fact-Checker & Editor"' || storedRole === 'Senior Fact-Checker & Editor') {
    localStorage.removeItem('vcr_profile_role')
  }
  const storedEmail = localStorage.getItem('vcr_profile_email')
  if (storedEmail === '"alex.rivera@viralclaimradar.in"' || storedEmail === 'alex.rivera@viralclaimradar.in') {
    localStorage.removeItem('vcr_profile_email')
  }
  localStorage.setItem(migKey, '1')
}

export default function Settings() {
  const { history } = useVerify()

  // Run migration before reading state
  migrateProfile()

  // Profile state — initialised from localStorage, persisted on save
  const [name,  setName]  = useState<string>(() => lsGet('vcr_profile_name',  'Your Name'))
  const [role,  setRole]  = useState<string>(() => lsGet('vcr_profile_role',  'Fact-Checker'))
  const [email, setEmail] = useState<string>(() => lsGet('vcr_profile_email', 'you@viralclaimradar.in'))
  const [editingProfile, setEditingProfile] = useState(false)
  const [saveSuccess, setSaveSuccess] = useState(false)

  // Re-sync state if localStorage was just migrated
  useEffect(() => {
    const n = lsGet('vcr_profile_name',  'Your Name')
    const r = lsGet('vcr_profile_role',  'Fact-Checker')
    const e = lsGet('vcr_profile_email', 'you@viralclaimradar.in')
    setName(n); setRole(r); setEmail(e)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Membership — persisted
  const [plan, setPlan] = useState<PlanType>(() => lsGet<PlanType>('vcr_plan', 'free'))

  // Social connections — persisted
  const [connected, setConnected] = useState<Record<Platform, boolean>>(
    () => lsGet('vcr_social', { twitter: false, instagram: false, whatsapp: false })
  )
  const [connecting, setConnecting] = useState<Platform | null>(null)

  // Save profile to localStorage
  const handleSaveProfile = () => {
    lsSet('vcr_profile_name',  name)
    lsSet('vcr_profile_role',  role)
    lsSet('vcr_profile_email', email)
    setEditingProfile(false)
    setSaveSuccess(true)
    setTimeout(() => setSaveSuccess(false), 2500)
  }

  // Persist plan change immediately
  const handlePlanChange = (p: PlanType) => {
    setPlan(p)
    lsSet('vcr_plan', p)
  }

  const togglePlatform = (p: Platform) => {
    setConnecting(p)
    setTimeout(() => {
      setConnected(prev => {
        const next = { ...prev, [p]: !prev[p] }
        lsSet('vcr_social', next)
        return next
      })
      setConnecting(null)
    }, 1200)
  }

  return (
    <SharedLayout activePage="settings" mainClassName="pb-12 px-6">
      <div className="max-w-6xl mx-auto space-y-8 pt-8">

        <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 py-6">
          <div>
            <h1 className="text-4xl font-extrabold tracking-tighter text-primary font-headline">Account Intelligence</h1>
            <p className="text-on-surface-variant font-medium mt-1">Configure your editorial environment and automated monitoring.</p>
          </div>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">

          {/* ── LEFT COLUMN ───────────────────────────────────────── */}
          <div className="lg:col-span-4 space-y-8">

            {/* User Profile Card */}
            <section className="bg-surface-container-lowest p-8 rounded-xl shadow-sm border border-outline-variant/10">
              <div className="flex flex-col items-center text-center">
                <div className="relative group cursor-pointer mb-4">
                  <div className="w-24 h-24 rounded-full overflow-hidden ring-4 ring-primary-fixed">
                    <img
                      alt="Editor Profile"
                      className="w-full h-full object-cover"
                      src="https://lh3.googleusercontent.com/aida-public/AB6AXuDfl0JPA_R6z38-XwIG_MKZSHAxFRpAvvGW7FpJwMDNLJ-3Pjjd3LJeXcpITYpdqrqVyzV1gA7Oncym_QoNGL6pu0NS5ssWIRAoYa0h3wK3hNrVBFvcZC007oAOjwGAdFzTA6bJW25dOIY3S30sYPdWg7dIsUWCpLnTjFQ75D9Ga6sYYuQ3YnYJyWl8yOIVjBn4afnqyg0Cd0XuOX9BB-6l4Nxe_NTCZkEvyHnbUT8Ih8jglac97DZX_xp_gRY_hmJNqjHj47GBk04"
                    />
                  </div>
                  <div className="absolute inset-0 flex items-center justify-center bg-primary/20 opacity-0 group-hover:opacity-100 rounded-full transition-opacity">
                    <span className="material-symbols-outlined text-white">photo_camera</span>
                  </div>
                </div>

                {editingProfile ? (
                  <div className="w-full space-y-3 text-left">
                    <div>
                      <label className="text-[10px] font-bold text-outline uppercase tracking-widest">Full Name</label>
                      <input
                        value={name} onChange={e => setName(e.target.value)}
                        className="w-full mt-1 bg-surface-container-low border border-outline-variant/20 rounded-lg px-3 py-2 text-sm font-semibold text-on-surface focus:ring-2 focus:ring-primary/30 outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-outline uppercase tracking-widest">Role / Title</label>
                      <input
                        value={role} onChange={e => setRole(e.target.value)}
                        className="w-full mt-1 bg-surface-container-low border border-outline-variant/20 rounded-lg px-3 py-2 text-sm text-on-surface focus:ring-2 focus:ring-primary/30 outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-outline uppercase tracking-widest">Email</label>
                      <input
                        value={email} onChange={e => setEmail(e.target.value)} type="email"
                        className="w-full mt-1 bg-surface-container-low border border-outline-variant/20 rounded-lg px-3 py-2 text-sm text-on-surface focus:ring-2 focus:ring-primary/30 outline-none"
                      />
                    </div>
                    <button
                      onClick={handleSaveProfile}
                      className={`w-full py-2 rounded-lg text-sm font-bold transition-all ${
                        saveSuccess
                          ? 'bg-tertiary text-white'
                          : 'bg-primary text-white hover:bg-primary/90'
                      }`}
                    >
                      {saveSuccess ? '✓ Saved!' : 'Save Profile'}
                    </button>
                  </div>
                ) : (
                  <>
                    <h3 className="text-xl font-bold text-on-surface font-headline">{name}</h3>
                    <p className="text-on-surface-variant text-sm mb-1">{role}</p>
                    <p className="text-on-surface-variant text-xs mb-3">{email}</p>
                    <span className="bg-tertiary/10 text-tertiary px-4 py-1 rounded-full text-xs font-bold tracking-widest uppercase mb-4 block">
                      Verified Node
                    </span>
                    <button
                      onClick={() => setEditingProfile(true)}
                      className="w-full flex items-center justify-center gap-2 border border-outline-variant/30 text-sm font-bold text-on-surface py-2 rounded-lg hover:bg-surface-container transition-colors"
                    >
                      <span className="material-symbols-outlined text-sm">edit</span>
                      Edit Profile
                    </button>
                  </>
                )}
              </div>

              {/* Stats */}
              <div className="mt-6 space-y-3 pt-6 border-t border-surface-container">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-on-surface-variant">Claims Verified</span>
                  <span className="font-bold text-on-surface">{history.length.toLocaleString()}</span>
                </div>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-on-surface-variant">Membership</span>
                  <span className={`font-bold ${plan === 'pro' ? 'text-primary' : 'text-outline'}`}>
                    {plan === 'pro' ? 'Pro Editorial' : 'Free'}
                  </span>
                </div>
              </div>
            </section>

            {/* Membership Plan */}
            <section className="bg-surface-container-low p-6 rounded-xl">
              <h4 className="text-sm font-bold text-primary uppercase tracking-widest font-label mb-5">Membership Plan</h4>
              <div className="space-y-3">
                {([
                  { id: 'free', label: 'Free', desc: '10 verifications/day · Basic radar', icon: 'person' },
                  { id: 'pro',  label: 'Go Pro', desc: 'Unlimited · Live radar · Full analytics · Priority support', icon: 'workspace_premium' },
                ] as { id: PlanType; label: string; desc: string; icon: string }[]).map(p => (
                  <button
                    key={p.id}
                    onClick={() => handlePlanChange(p.id)}
                    className={`w-full flex items-center gap-4 p-4 rounded-xl border-2 transition-all text-left ${
                      plan === p.id
                        ? 'border-primary bg-primary/5'
                        : 'border-outline-variant/20 bg-surface-container-lowest hover:border-primary/30'
                    }`}
                  >
                    <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${
                      plan === p.id ? 'bg-primary text-white' : 'bg-surface-container text-outline'
                    }`}>
                      <span className="material-symbols-outlined text-sm">{p.icon}</span>
                    </div>
                    <div className="flex-1">
                      <p className={`font-bold text-sm ${plan === p.id ? 'text-primary' : 'text-on-surface'}`}>{p.label}</p>
                      <p className="text-[10px] text-on-surface-variant">{p.desc}</p>
                    </div>
                    {plan === p.id && (
                      <span className="material-symbols-outlined text-primary text-sm" style={{ fontVariationSettings: "'FILL' 1" }}>check_circle</span>
                    )}
                  </button>
                ))}
              </div>
            </section>

            {/* Account Preferences */}
            <section className="bg-surface-container-low p-6 rounded-xl space-y-4">
              <h4 className="text-sm font-bold text-primary uppercase tracking-widest font-label">Account Preferences</h4>
              <div className="flex items-center justify-between p-3 bg-surface-container-lowest rounded-lg border border-outline-variant/5">
                <div className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-secondary">notifications</span>
                  <div>
                    <p className="text-sm font-semibold">Push Alerts</p>
                    <p className="text-xs text-on-surface-variant">Instant radar hits</p>
                  </div>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input defaultChecked className="sr-only peer" type="checkbox" readOnly />
                  <div className="w-11 h-6 bg-surface-variant peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary" />
                </label>
              </div>
              <div className="flex items-center justify-between p-3 bg-surface-container-lowest rounded-lg border border-outline-variant/5">
                <div className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-secondary">security</span>
                  <div>
                    <p className="text-sm font-semibold">Two-Factor Auth</p>
                    <p className="text-xs text-on-surface-variant">Secured by Biometrics</p>
                  </div>
                </div>
                <button className="text-xs font-bold text-primary px-3 py-1 bg-primary/5 rounded">Setup</button>
              </div>
            </section>
          </div>

          {/* ── RIGHT COLUMN ──────────────────────────────────────── */}
          <div className="lg:col-span-8 space-y-8">

            {/* Social Media Copilot */}
            <section className="bg-surface-container-low p-8 rounded-xl">
              <div className="flex items-center justify-between mb-8">
                <div>
                  <h2 className="text-2xl font-bold text-on-surface font-headline">Social Media Copilot</h2>
                  <p className="text-on-surface-variant text-sm mt-1">Sync your streams for automated real-time verification.</p>
                </div>
                <span className="material-symbols-outlined text-primary scale-150">smart_toy</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* X (Twitter) */}
                <div className="bg-surface-container-lowest p-5 rounded-xl border border-outline-variant/10 shadow-sm flex flex-col items-center text-center relative">
                  {connected.twitter && (
                    <span className="absolute top-2 right-2 material-symbols-outlined text-tertiary text-lg" style={{ fontVariationSettings: "'FILL' 1" }}>check_circle</span>
                  )}
                  <div className="w-12 h-12 flex items-center justify-center bg-on-surface text-white rounded-lg mb-4">
                    <svg className="w-6 h-6 fill-current" viewBox="0 0 24 24"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
                  </div>
                  <h4 className="font-bold mb-1 font-headline">X (Twitter)</h4>
                  <p className="text-xs text-on-surface-variant mb-4">Monitor global trends</p>
                  <button
                    onClick={() => togglePlatform('twitter')}
                    disabled={connecting === 'twitter'}
                    className={`w-full text-sm font-bold py-2 rounded-lg transition-all disabled:opacity-70 ${
                      connected.twitter
                        ? 'bg-surface-container-highest text-on-surface hover:bg-surface-variant'
                        : 'bg-primary-container text-white hover:opacity-90'
                    }`}
                  >
                    {connecting === 'twitter' ? (
                      <span className="flex items-center justify-center gap-2"><span className="material-symbols-outlined text-sm animate-spin">sync</span>Connecting…</span>
                    ) : connected.twitter ? 'Disconnect' : 'Connect'}
                  </button>
                </div>

                {/* Instagram */}
                <div className="bg-surface-container-lowest p-5 rounded-xl border border-outline-variant/10 shadow-sm flex flex-col items-center text-center relative">
                  {connected.instagram && (
                    <span className="absolute top-2 right-2 material-symbols-outlined text-tertiary text-lg" style={{ fontVariationSettings: "'FILL' 1" }}>check_circle</span>
                  )}
                  <div className="w-12 h-12 flex items-center justify-center bg-gradient-to-tr from-yellow-400 via-pink-500 to-purple-600 text-white rounded-lg mb-4">
                    <svg className="w-6 h-6 fill-current" viewBox="0 0 24 24"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.162 6.162 6.162 6.162-2.759 6.162-6.162-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4s1.791-4 4-4 4 1.791 4 4-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/></svg>
                  </div>
                  <h4 className="font-bold mb-1 font-headline">Instagram</h4>
                  <p className="text-xs text-on-surface-variant mb-4">Scan visual stories</p>
                  <button
                    onClick={() => togglePlatform('instagram')}
                    disabled={connecting === 'instagram'}
                    className={`w-full text-sm font-bold py-2 rounded-lg transition-all disabled:opacity-70 ${
                      connected.instagram
                        ? 'bg-surface-container-highest text-on-surface hover:bg-surface-variant'
                        : 'bg-primary-container text-white hover:opacity-90'
                    }`}
                  >
                    {connecting === 'instagram' ? (
                      <span className="flex items-center justify-center gap-2"><span className="material-symbols-outlined text-sm animate-spin">sync</span>Connecting…</span>
                    ) : connected.instagram ? 'Disconnect' : 'Connect'}
                  </button>
                </div>

                {/* WhatsApp */}
                <div className="bg-surface-container-lowest p-5 rounded-xl border border-outline-variant/10 shadow-sm flex flex-col items-center text-center relative">
                  {connected.whatsapp && (
                    <span className="absolute top-2 right-2 material-symbols-outlined text-tertiary text-lg" style={{ fontVariationSettings: "'FILL' 1" }}>check_circle</span>
                  )}
                  <div className="w-12 h-12 flex items-center justify-center text-white rounded-lg mb-4" style={{ backgroundColor: '#25D366' }}>
                    <svg className="w-6 h-6 fill-current" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.417-.003 6.557-5.338 11.892-11.893 11.892-1.997-.001-3.951-.5-5.688-1.448l-6.305 1.652zm6.599-3.835c1.544.917 3.41 1.4 5.334 1.401 5.409 0 9.814-4.405 9.816-9.813.001-2.623-1.022-5.087-2.879-6.945-1.856-1.858-4.322-2.88-6.946-2.88-5.41 0-9.814 4.406-9.817 9.814-.001 1.838.514 3.626 1.491 5.187l-1.007 3.673 3.76-.987zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/></svg>
                  </div>
                  <h4 className="font-bold mb-1 font-headline">WhatsApp</h4>
                  <p className="text-xs text-on-surface-variant mb-4">Direct verification bot</p>
                  <button
                    onClick={() => togglePlatform('whatsapp')}
                    disabled={connecting === 'whatsapp'}
                    className={`w-full text-sm font-bold py-2 rounded-lg transition-all disabled:opacity-70 ${
                      connected.whatsapp
                        ? 'bg-surface-container-highest text-on-surface hover:bg-surface-variant'
                        : 'bg-primary-container text-white hover:opacity-90'
                    }`}
                  >
                    {connecting === 'whatsapp' ? (
                      <span className="flex items-center justify-center gap-2"><span className="material-symbols-outlined text-sm animate-spin">sync</span>Connecting…</span>
                    ) : connected.whatsapp ? 'Disconnect' : 'Connect'}
                  </button>
                </div>
              </div>
            </section>

            {/* Developer Intelligence API */}
            <section className="bg-surface-container-lowest border border-outline-variant/15 p-8 rounded-xl relative overflow-hidden">
              <div className="absolute -right-16 -top-16 w-64 h-64 bg-primary/5 rounded-full blur-3xl pointer-events-none" />
              <div className="relative z-10">
                <div className="flex items-center gap-3 mb-6">
                  <div className="bg-primary-fixed p-2 rounded-lg">
                    <span className="material-symbols-outlined text-primary">terminal</span>
                  </div>
                  <h2 className="text-2xl font-bold text-on-surface font-headline">Developer Intelligence API</h2>
                </div>
                <p className="text-on-surface-variant mb-8 max-w-2xl text-sm leading-relaxed">
                  Integrate Viral Claim Radar directly into your editorial CMS or monitoring tools. Access live veracity scores and metadata via our high-speed endpoint.
                </p>
                <div className="space-y-4">
                  <div className="bg-surface p-4 rounded-lg border border-outline-variant/10">
                    <label className="block text-xs font-bold text-primary uppercase mb-2">Production API Key</label>
                    <div className="flex items-center gap-3">
                      <code className="flex-grow font-mono text-sm text-secondary bg-surface-container-low px-3 py-2 rounded border border-outline-variant/5">
                        vcr_live_xxxxxxxxxxxxxxxxxx4b2z
                      </code>
                      <button
                        onClick={() => navigator.clipboard?.writeText('vcr_live_xxxxxxxxxxxxxxxxxx4b2z')}
                        className="flex items-center gap-2 text-primary font-bold text-sm px-4 py-2 hover:bg-primary/5 rounded-lg transition-all"
                      >
                        <span className="material-symbols-outlined text-sm">content_copy</span>Copy
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-4">
                    <button className="flex items-center gap-2 text-sm font-bold text-on-surface bg-surface-container-high px-5 py-3 rounded-xl hover:bg-surface-container-highest transition-all">
                      <span className="material-symbols-outlined text-lg">description</span>API Documentation
                    </button>
                    <button className="flex items-center gap-2 text-sm font-bold text-tertiary bg-tertiary-fixed/30 px-5 py-3 rounded-xl hover:bg-tertiary-fixed/50 transition-all">
                      <span className="material-symbols-outlined text-lg">code</span>View SDKs
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Security Logs + Danger Zone */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              <section className="bg-surface-container-high/50 p-6 rounded-xl border border-outline-variant/5">
                <h4 className="font-bold text-on-surface mb-4 font-headline">Security Logs</h4>
                <div className="space-y-3">
                  <div className="flex justify-between items-center text-xs p-3 bg-surface-container-lowest rounded-lg">
                    <span className="text-on-surface font-semibold">New Login: Chrome / MacOS</span>
                    <span className="text-on-surface-variant">2h ago</span>
                  </div>
                  <div className="flex justify-between items-center text-xs p-3 bg-surface-container-lowest rounded-lg opacity-60">
                    <span className="text-on-surface font-semibold">API Key Refreshed</span>
                    <span className="text-on-surface-variant">3 days ago</span>
                  </div>
                </div>
              </section>
              <section className="bg-error-container/20 p-6 rounded-xl border border-error/10 flex flex-col justify-between">
                <div>
                  <h4 className="font-bold text-on-error-container mb-2 font-headline">Danger Zone</h4>
                  <p className="text-xs text-on-error-container/70 mb-4 leading-relaxed">
                    Permanently delete your account and all claim history. This action cannot be undone.
                  </p>
                </div>
                <button className="text-error font-bold text-sm w-fit hover:bg-error/5 px-4 py-2 rounded-lg transition-all">
                  Deactivate Account
                </button>
              </section>
            </div>

          </div>
        </div>
      </div>
    </SharedLayout>
  )
}
