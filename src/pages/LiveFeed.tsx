import { useNavigate } from 'react-router-dom';

export default function LiveFeed() {
    const navigate = useNavigate();

    return (
        <div className="bg-surface text-on-surface">
            {/* TopNavBar */}
            <header className="fixed top-0 w-full z-50 bg-slate-50/80 dark:bg-slate-950/80 backdrop-blur-xl shadow-sm dark:shadow-none flex justify-between items-center px-6 py-3 border-b border-slate-200/10">
                <div className="flex items-center gap-8">
                    <span className="text-xl font-bold tracking-tighter text-cyan-950 dark:text-cyan-50 font-headline">Viral Claim Radar</span>
                    <nav className="hidden md:flex gap-6">
                        <button onClick={() => navigate('/live-feed')} className="text-cyan-700 dark:text-cyan-400 font-bold border-b-2 border-cyan-700 py-1 transition-all">Live Radar</button>
                        <button className="text-slate-500 dark:text-slate-400 font-medium hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors duration-200 px-3 py-1 rounded-lg">Reports</button>
                        <button className="text-slate-500 dark:text-slate-400 font-medium hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors duration-200 px-3 py-1 rounded-lg">Sources</button>
                    </nav>
                </div>
                <div className="flex items-center gap-4">
                    <div className="relative hidden md:block">
                        <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant">search</span>
                        <input className="bg-surface-container-lowest border border-outline-variant/15 rounded-full py-2 pl-10 pr-4 text-sm w-64 focus:ring-2 focus:ring-primary/40 focus:border-primary outline-none transition-all font-body" placeholder="Scan URL or claim text..." type="text" />
                    </div>
                    <button className="p-2 hover:bg-slate-100 rounded-full transition-colors hidden sm:block">
                        <span className="material-symbols-outlined text-cyan-900">notifications</span>
                    </button>
                    <div className="w-8 h-8 rounded-full bg-primary-fixed overflow-hidden ring-2 ring-primary/10">
                        <img 
                            className="w-full h-full object-cover" 
                            alt="Editor Profile" 
                            src="https://lh3.googleusercontent.com/aida-public/AB6AXuBwPS151936CM0Pb5VTBqLj72SA-womgo7h_E4h_H0lFSjl61pDGk1VxGOTE_CryK4Qat_BwMD3HfuSfC-vpkx5_UXMamD1Vl6vWjCpqV9d50KKsBxZb8v40R5LCmGxWI3ytIwbkvu_ysAqxLthGc5wLdDpvyW_xMy9vwGRR7q7nE9zMJAADx9FWBfRteZaBotwE5SF7U8D6BQkwRAygEDhIKDzvFSDgbj_uePJB_FUNMlqeRvlAzP9e-uOTf2PkhOiSiiTiSUSEKQ" 
                        />
                    </div>
                </div>
            </header>

            {/* SideNavBar */}
            <aside className="hidden lg:flex h-screen w-64 fixed left-0 top-0 pt-16 bg-slate-100 dark:bg-slate-900 flex-col p-4 gap-2 border-r border-slate-200 dark:border-slate-800">
                <div className="px-4 py-6 mb-4">
                    <div className="flex items-center gap-3 mb-2">
                        <span className="text-lg font-black text-cyan-900 dark:text-white uppercase font-headline">Truth Intelligence</span>
                    </div>
                    <p className="text-xs font-medium tracking-wide text-slate-500 font-label">Verification Node 04</p>
                </div>
                <nav className="flex flex-col gap-1">
                    <button onClick={() => navigate('/dashboard')} className="flex items-center gap-3 text-slate-600 dark:text-slate-400 px-4 py-2 hover:bg-slate-200 dark:hover:bg-slate-800/50 transition-all text-left">
                        <span className="material-symbols-outlined">dashboard</span>
                        <span className="font-inter text-sm font-medium tracking-wide">Dashboard</span>
                    </button>
                    <button onClick={() => navigate('/live-feed')} className="flex items-center gap-3 bg-white dark:bg-slate-800 text-cyan-900 dark:text-cyan-100 rounded-lg px-4 py-2 shadow-sm translate-x-1 duration-150 text-left">
                        <span className="material-symbols-outlined">radar</span>
                        <span className="font-inter text-sm font-medium tracking-wide">Live Radar</span>
                    </button>
                    <button className="flex items-center gap-3 text-slate-600 dark:text-slate-400 px-4 py-2 hover:bg-slate-200 dark:hover:bg-slate-800/50 transition-all text-left">
                        <span className="material-symbols-outlined">history</span>
                        <span className="font-inter text-sm font-medium tracking-wide">History</span>
                    </button>
                    <button className="flex items-center gap-3 text-slate-600 dark:text-slate-400 px-4 py-2 hover:bg-slate-200 dark:hover:bg-slate-800/50 transition-all text-left">
                        <span className="material-symbols-outlined">leaderboard</span>
                        <span className="font-inter text-sm font-medium tracking-wide">Analytics</span>
                    </button>
                    <button onClick={() => navigate('/settings')} className="flex items-center gap-3 text-slate-600 dark:text-slate-400 px-4 py-2 hover:bg-slate-200 dark:hover:bg-slate-800/50 transition-all text-left">
                        <span className="material-symbols-outlined">settings</span>
                        <span className="font-inter text-sm font-medium tracking-wide">Settings</span>
                    </button>
                </nav>
                <div className="mt-auto p-4">
                    <button onClick={() => navigate('/')} className="w-full bg-gradient-to-br from-primary to-primary-container text-white py-3 rounded-xl font-semibold shadow-lg hover:opacity-90 active:scale-95 transition-all text-sm flex items-center justify-center gap-2">
                        <span className="material-symbols-outlined text-sm">verified_user</span>
                        Verify New Link
                    </button>
                </div>
            </aside>

            {/* Main Content Canvas */}
            <main className="lg:ml-64 pt-16 h-screen flex flex-col bg-surface pb-24 lg:pb-0">
                {/* Filters Row */}
                <div className="px-6 lg:px-8 py-6 bg-surface-container-low flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                        <h1 className="text-xl sm:text-2xl font-extrabold text-primary tracking-tight font-headline">Active Scan Environment</h1>
                        <div className="hidden sm:flex items-center gap-2 px-3 py-1 bg-tertiary-fixed rounded-full text-[10px] font-bold text-on-tertiary-fixed-variant">
                            <span className="relative flex h-2 w-2">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-tertiary opacity-75"></span>
                                <span className="relative inline-flex rounded-full h-2 w-2 bg-tertiary"></span>
                            </span>
                            LIVE FEED ACTIVE
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                        <div className="hidden xl:flex bg-surface-container-highest rounded-xl p-1 font-body">
                            <button className="px-4 py-1.5 text-xs font-bold bg-white rounded-lg shadow-sm">All Platforms</button>
                            <button className="px-4 py-1.5 text-xs font-medium text-on-surface-variant hover:bg-white/50 rounded-lg transition-all">X (Twitter)</button>
                            <button className="px-4 py-1.5 text-xs font-medium text-on-surface-variant hover:bg-white/50 rounded-lg transition-all">WhatsApp</button>
                            <button className="px-4 py-1.5 text-xs font-medium text-on-surface-variant hover:bg-white/50 rounded-lg transition-all">Instagram</button>
                        </div>
                        <select className="bg-surface-container-lowest border border-outline-variant/15 text-xs font-medium rounded-xl py-1.5 px-4 focus:ring-primary/20 transition-all appearance-none outline-none font-body">
                            <option>All Categories</option>
                            <option>Politics</option>
                            <option>Health</option>
                            <option>Finance</option>
                        </select>
                        <button className="flex items-center gap-2 bg-surface-container-highest hover:bg-surface-variant px-4 py-1.5 rounded-xl text-xs font-bold transition-all font-body">
                            <span className="material-symbols-outlined text-sm">tune</span>
                            Advanced
                        </button>
                    </div>
                </div>

                {/* Radar & Content Area */}
                <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
                    {/* Left Side: Live Map/Radar Visualization */}
                    <div className="w-full lg:w-[58%] relative bg-surface-container-low p-4 lg:p-8 border-b lg:border-b-0 lg:border-r border-slate-200/50 h-[50vh] lg:h-auto">
                        <div className="absolute inset-0 opacity-10 pointer-events-none" style={{backgroundImage: 'radial-gradient(circle at 50% 50%, #004d64 1px, transparent 1px)', backgroundSize: '40px 40px'}}></div>
                        <div className="w-full h-full rounded-3xl overflow-hidden relative shadow-2xl bg-slate-900 border border-slate-200/10">
                            {/* Map Mockup */}
                            <img 
                                className="w-full h-full object-cover opacity-40 grayscale" 
                                alt="World Map" 
                                src="https://lh3.googleusercontent.com/aida-public/AB6AXuDD09zdPqF7fCPGfyzkCNd50Tc1S4guKlOSXA1xDUSybDA7UX4MR0YR5tQ2jQ_qLzGE6WCxE5ErmrU5mDfAK-ATny1Eyz70BEMec9uC4zGSFaRD4ibQ_Nxpkd0Zp6IwDzdyHFOLunB9qhNovd9zUOC806LO5wq51is6Baf4L2AwJmf9uNqwAtwX28mT0_8MS5vjQB5dI8ECnOAnh3wX1_gnCQFfOHzWEc7nM1gMoxGEkuGYA93OqzzpW7Svh5YGkl3-GeI70DP4vkM" 
                            />
                            
                            {/* Radar Overlay */}
                            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                <div className="radar-ring w-[150px] h-[150px] sm:w-[300px] sm:h-[300px] absolute"></div>
                                <div className="radar-ring w-[250px] h-[250px] sm:w-[500px] sm:h-[500px] absolute"></div>
                                <div className="radar-ring w-[350px] h-[350px] sm:w-[700px] sm:h-[700px] absolute"></div>
                                
                                <div className="absolute top-1/3 left-1/4 group cursor-pointer pointer-events-auto">
                                    <div className="relative">
                                        <span className="animate-ping absolute inline-flex h-4 w-4 sm:h-6 sm:w-6 rounded-full bg-error opacity-75"></span>
                                        <span className="relative inline-flex rounded-full h-4 w-4 sm:h-6 sm:w-6 bg-error border-2 border-white"></span>
                                    </div>
                                    <div className="absolute top-8 left-0 bg-white p-3 rounded-xl shadow-xl w-48 opacity-0 group-hover:opacity-100 transition-opacity z-10 pointer-events-none">
                                        <p className="text-[10px] font-bold text-error uppercase mb-1 font-label">High Velocity</p>
                                        <p className="text-xs font-bold leading-tight font-body text-slate-900">Elections rigging claim surfacing in Ohio region.</p>
                                    </div>
                                </div>
                                <div className="absolute bottom-1/4 right-1/3 group cursor-pointer pointer-events-auto">
                                    <div className="relative">
                                        <span className="animate-ping absolute inline-flex h-3 w-3 sm:h-4 sm:w-4 rounded-full bg-primary opacity-75"></span>
                                        <span className="relative inline-flex rounded-full h-3 w-3 sm:h-4 sm:w-4 bg-primary border-2 border-white"></span>
                                    </div>
                                </div>
                                <div className="absolute top-1/2 right-1/4 group cursor-pointer pointer-events-auto">
                                    <div className="relative">
                                        <span className="animate-ping absolute inline-flex h-3 w-3 sm:h-4 sm:w-4 rounded-full bg-tertiary opacity-75"></span>
                                        <span className="relative inline-flex rounded-full h-3 w-3 sm:h-4 sm:w-4 bg-tertiary border-2 border-white"></span>
                                    </div>
                                </div>
                            </div>

                            {/* Scan HUD */}
                            <div className="absolute bottom-4 left-4 right-4 sm:bottom-6 sm:left-6 sm:right-6 flex justify-between items-end">
                                <div className="bg-black/40 backdrop-blur-md p-3 sm:p-4 rounded-2xl border border-white/10 text-white">
                                    <div className="flex items-center gap-3 mb-2">
                                        <div className="w-2 h-2 sm:w-3 sm:h-3 bg-tertiary rounded-full"></div>
                                        <span className="font-label text-[8px] sm:text-[10px] font-bold uppercase tracking-widest opacity-80">Radar Status</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2 sm:gap-4 font-body">
                                        <div>
                                            <p className="font-label text-[8px] sm:text-[10px] opacity-60">Scanning Nodes</p>
                                            <p className="text-base sm:text-xl font-bold font-headline">1,248</p>
                                        </div>
                                        <div>
                                            <p className="font-label text-[8px] sm:text-[10px] opacity-60">Claims/Min</p>
                                            <p className="text-base sm:text-xl font-bold font-headline">42.5</p>
                                        </div>
                                    </div>
                                </div>
                                <div className="text-white text-right hidden sm:block">
                                    <p className="font-label text-[10px] font-bold tracking-widest uppercase opacity-60">System Clock</p>
                                    <p className="text-2xl font-black font-headline">14:22:08 GMT</p>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Right Side: Emerging Claims List */}
                    <div className="w-full lg:w-[42%] bg-surface flex-1 overflow-y-auto px-4 lg:px-8 py-6">
                        <div className="flex items-center justify-between mb-6">
                            <h2 className="text-lg font-bold text-on-surface font-headline">Emerging Viral Events</h2>
                            <span className="font-label text-xs font-semibold text-primary hover:underline cursor-pointer">Refresh Feed</span>
                        </div>
                        
                        <div className="space-y-4">
                            {/* Claim Card 1 */}
                            <div className="bg-surface-container-lowest p-6 rounded-2xl shadow-[0_8px_24px_rgba(24,28,30,0.04)] border border-outline-variant/10 group hover:-translate-y-1 transition-all duration-300">
                                <div className="flex justify-between items-start mb-4">
                                    <div className="flex items-center gap-2">
                                        <div className="w-8 h-8 rounded-lg bg-secondary-container flex items-center justify-center">
                                            <span className="material-symbols-outlined text-secondary text-sm">chat</span>
                                        </div>
                                        <span className="font-label text-[10px] font-bold text-on-surface-variant tracking-wider uppercase">WhatsApp • Health</span>
                                    </div>
                                    <div className="bg-error-container text-on-error-container px-3 py-1 rounded-full font-label text-[10px] font-black uppercase tracking-tighter">
                                        Viral Score: 98
                                    </div>
                                </div>
                                <h3 className="text-base font-bold leading-snug mb-3 font-headline">New clinical study claims common fruit cures advanced stage diabetes in 48 hours.</h3>
                                <div className="flex items-center justify-between pt-4 border-t border-slate-100 font-body">
                                    <div className="flex gap-4">
                                        <div>
                                            <p className="font-label text-[10px] font-semibold text-on-surface-variant uppercase">Impressions</p>
                                            <p className="text-sm font-bold">1.2M</p>
                                        </div>
                                        <div>
                                            <p className="font-label text-[10px] font-semibold text-on-surface-variant uppercase">Reach</p>
                                            <p className="text-sm font-bold text-tertiary">+240%</p>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2 bg-error text-white px-4 py-1.5 rounded-full text-[10px] font-bold shadow-lg shadow-error/20">
                                        <span className="material-symbols-outlined text-xs" style={{fontVariationSettings: "'FILL' 1"}}>warning</span>
                                        FLAG ALERT
                                    </div>
                                </div>
                            </div>

                            {/* Claim Card 2 */}
                            <div className="bg-surface-container-lowest p-6 rounded-2xl shadow-[0_8px_24px_rgba(24,28,30,0.04)] border border-outline-variant/10 group hover:-translate-y-1 transition-all duration-300">
                                <div className="flex justify-between items-start mb-4">
                                    <div className="flex items-center gap-2">
                                        <div className="w-8 h-8 rounded-lg bg-primary-fixed flex items-center justify-center">
                                            <span className="material-symbols-outlined text-primary text-sm">alternate_email</span>
                                        </div>
                                        <span className="font-label text-[10px] font-bold text-on-surface-variant tracking-wider uppercase">X (Twitter) • Politics</span>
                                    </div>
                                    <div className="bg-secondary-container text-on-secondary-container px-3 py-1 rounded-full font-label text-[10px] font-black uppercase tracking-tighter">
                                        Viral Score: 64
                                    </div>
                                </div>
                                <h3 className="text-base font-bold leading-snug mb-3 font-headline">Leaked internal memo suggests policy shift in upcoming trade agreements.</h3>
                                <div className="flex items-center justify-between pt-4 border-t border-slate-100 font-body">
                                    <div className="flex gap-4">
                                        <div>
                                            <p className="font-label text-[10px] font-semibold text-on-surface-variant uppercase">Impressions</p>
                                            <p className="text-sm font-bold">450K</p>
                                        </div>
                                        <div>
                                            <p className="font-label text-[10px] font-semibold text-on-surface-variant uppercase">Reach</p>
                                            <p className="text-sm font-bold">+12%</p>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2 bg-primary-container text-on-primary-container px-4 py-1.5 rounded-full text-[10px] font-bold">
                                        <span className="material-symbols-outlined text-xs animate-spin" style={{fontVariationSettings: "'wght' 700"}}>sync</span>
                                        ANALYZING
                                    </div>
                                </div>
                            </div>

                            {/* Claim Card 3 */}
                            <div className="bg-surface-container-lowest p-6 rounded-2xl shadow-[0_8px_24px_rgba(24,28,30,0.04)] border border-outline-variant/10 group hover:-translate-y-1 transition-all duration-300">
                                <div className="flex justify-between items-start mb-4">
                                    <div className="flex items-center gap-2">
                                        <div className="w-8 h-8 rounded-lg bg-tertiary-fixed flex items-center justify-center">
                                            <span className="material-symbols-outlined text-tertiary text-sm">photo_camera</span>
                                        </div>
                                        <span className="font-label text-[10px] font-bold text-on-surface-variant tracking-wider uppercase">Instagram • Finance</span>
                                    </div>
                                    <div className="bg-secondary-container text-on-secondary-container px-3 py-1 rounded-full font-label text-[10px] font-black uppercase tracking-tighter">
                                        Viral Score: 41
                                    </div>
                                </div>
                                <h3 className="text-base font-bold leading-snug mb-3 font-headline">Alleged crash of major decentralized crypto exchange causing panic withdrawals.</h3>
                                <div className="flex items-center justify-between pt-4 border-t border-slate-100 font-body">
                                    <div className="flex gap-4">
                                        <div>
                                            <p className="font-label text-[10px] font-semibold text-on-surface-variant uppercase">Impressions</p>
                                            <p className="text-sm font-bold">89K</p>
                                        </div>
                                        <div>
                                            <p className="font-label text-[10px] font-semibold text-on-surface-variant uppercase">Reach</p>
                                            <p className="text-sm font-bold text-error">-5%</p>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2 bg-tertiary text-on-tertiary px-4 py-1.5 rounded-full text-[10px] font-bold">
                                        <span className="material-symbols-outlined text-xs" style={{fontVariationSettings: "'FILL' 1"}}>verified</span>
                                        VERIFIED
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </main>

            {/* Floating Action Intelligence Insight - Hidden on mobile, visible on lg */}
            <div className="hidden lg:block fixed bottom-8 right-8 z-50">
                <div className="bg-primary text-white p-6 rounded-3xl shadow-2xl w-80 border border-white/20 backdrop-glass">
                    <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-3">
                            <span className="material-symbols-outlined text-primary-fixed">auto_awesome</span>
                            <span className="font-label text-xs font-bold tracking-widest uppercase">Copilot Insight</span>
                        </div>
                        <button className="text-white/60 hover:text-white">
                            <span className="material-symbols-outlined text-sm">close</span>
                        </button>
                    </div>
                    <p className="text-sm leading-relaxed font-medium font-body">I've detected a significant spike in <span className="text-primary-fixed">Health-related misinformation</span> clusters originating from regional Telegram groups. Estimated spread to main platforms: <span className="text-primary-fixed">14 mins.</span></p>
                    <button className="mt-4 w-full bg-white/10 hover:bg-white/20 text-white py-2 rounded-xl text-xs font-bold transition-all border border-white/10 font-label">
                        Deploy Counter-Verification
                    </button>
                </div>
            </div>

            {/* BottomNavBar (Mobile Only) */}
            <nav className="lg:hidden fixed bottom-0 left-0 right-0 bg-slate-50/80 backdrop-blur-xl border-t border-slate-200/10 px-6 py-3 flex justify-between items-center z-50">
                <button onClick={() => navigate('/dashboard')} className="flex flex-col items-center gap-1 text-slate-500">
                    <span className="material-symbols-outlined">dashboard</span>
                    <span className="font-label text-[10px] font-bold">Dash</span>
                </button>
                <button onClick={() => navigate('/live-feed')} className="flex flex-col items-center gap-1 text-primary">
                    <span className="material-symbols-outlined" style={{fontVariationSettings: "'FILL' 1"}}>radar</span>
                    <span className="font-label text-[10px] font-bold text-primary">Live</span>
                </button>
                <button className="flex flex-col items-center gap-1 text-slate-500">
                    <span className="material-symbols-outlined">history</span>
                    <span className="font-label text-[10px] font-bold">History</span>
                </button>
                <button onClick={() => navigate('/settings')} className="flex flex-col items-center gap-1 text-slate-500">
                    <span className="material-symbols-outlined">settings</span>
                    <span className="font-label text-[10px] font-bold">Set</span>
                </button>
            </nav>

        </div>
    );
}
