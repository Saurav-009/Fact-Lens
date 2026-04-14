import { useNavigate } from 'react-router-dom';

export default function Home() {
    const navigate = useNavigate();

    return (
        <div className="bg-surface text-on-surface min-h-screen pb-32">
            <header className="fixed top-0 w-full z-50 bg-slate-50/80 dark:bg-slate-900/80 backdrop-blur-xl shadow-sm shadow-cyan-900/5 flex justify-between items-center px-6 h-16">
                <div className="flex items-center gap-2">
                    <div className="w-8 h-8 bg-primary rounded-lg flex items-center justify-center text-on-primary">
                        <span className="material-symbols-outlined text-sm">search_check</span>
                    </div>
                    <span className="font-headline font-bold text-lg tracking-tight text-cyan-900 dark:text-cyan-100">Fact Lens</span>
                </div>
                <div className="w-10 h-10 rounded-full bg-surface-container-high overflow-hidden border-2 border-surface-container-lowest shadow-sm">
                    <img 
                        alt="User profile avatar" 
                        className="w-full h-full object-cover" 
                        src="https://lh3.googleusercontent.com/aida-public/AB6AXuB-pPZONlzsqWbs6IBqKXcE7nFN-iUwNxMvpD8Ztvxg3z_Mip4NZZVAtj_3jnOqhgKgn2w-NjP7iooAZJHP_gUIC8CUKaxaOyjIgcrJlhghpRLsc6Hrya_tsLWu0enV6mGdbsMdJ0TH8GAsIxQTjEAM6D7CD_mxrQGmdbruqzqWgMh43BrYW3Dh_2Wz8qXwPTlkbQYeQLXY3hvgxVGSVv5bv2lLrkh_ly8jG2-wbBIvXcI88muHJECjpqFurkA2cEOtYFpklQ1jVG8" 
                    />
                </div>
            </header>

            <main className="pt-24 px-6 space-y-10 max-w-2xl mx-auto">
                <section className="space-y-6">
                    <div className="space-y-2">
                        <h1 className="text-3xl font-extrabold tracking-tight text-on-surface leading-tight font-headline">
                            Verify the <span className="text-primary bg-primary-fixed/30 px-1">Internet's Noise</span>
                        </h1>
                        <p className="text-on-surface-variant font-medium text-sm leading-relaxed max-w-[85%]">
                            Paste a link, text, or upload a screenshot to reveal the truth behind viral narratives.
                        </p>
                    </div>
                    <div className="relative group">
                        <div className="absolute -inset-1 bg-gradient-to-tr from-primary to-primary-container rounded-[2rem] opacity-5 blur group-focus-within:opacity-10 transition-opacity"></div>
                        <div className="relative bg-surface-container-lowest border border-outline-variant/15 rounded-[1.75rem] p-4 shadow-sm">
                            <textarea 
                                className="w-full bg-transparent border-none focus:ring-0 text-on-surface placeholder:text-outline font-body text-base min-h-[120px] resize-none outline-none" 
                                placeholder="Paste a link, text, or upload screenshot..."
                            ></textarea>
                            <div className="flex items-center justify-between mt-4">
                                <div className="flex gap-2">
                                    <button className="p-2.5 rounded-xl bg-surface-container-low text-on-surface-variant hover:bg-surface-container-high transition-colors">
                                        <span className="material-symbols-outlined">attachment</span>
                                    </button>
                                    <button className="p-2.5 rounded-xl bg-surface-container-low text-on-surface-variant hover:bg-surface-container-high transition-colors">
                                        <span className="material-symbols-outlined">add_photo_alternate</span>
                                    </button>
                                </div>
                                <button 
                                    onClick={() => navigate('/verdict')}
                                    className="bg-gradient-to-br from-primary to-primary-container text-on-primary px-6 py-3 rounded-xl font-bold tracking-wide shadow-lg shadow-primary/20 active:scale-95 transition-transform"
                                >
                                    Run Radar
                                </button>
                            </div>
                        </div>
                    </div>
                </section>

                <section className="space-y-6">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                            <div className="relative flex h-3 w-3">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                                <span className="relative inline-flex rounded-full h-3 w-3 bg-primary"></span>
                            </div>
                            <h2 className="text-xl font-bold tracking-tight text-on-surface font-headline">Live Viral Radar</h2>
                        </div>
                        <button className="text-primary font-bold text-sm hover:underline">View All</button>
                    </div>

                    <div className="grid grid-cols-1 gap-4">
                        <article className="bg-surface-container-low rounded-3xl p-6 relative overflow-hidden group">
                            <div className="absolute top-0 right-0 p-4">
                                <span className="bg-error text-on-error px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-widest shadow-sm">False</span>
                            </div>
                            <div className="space-y-4">
                                <div className="flex items-center gap-3">
                                    <img 
                                        alt="Source" 
                                        className="w-8 h-8 rounded-lg shadow-sm" 
                                        src="https://lh3.googleusercontent.com/aida-public/AB6AXuAT-ENYKJvgPXDGBlJixxTkuNzuWrG3AjWbuQobAsKPEnUZeeyA-jwdEp_dd1_lxXtizx_IXpz11yJPKiwRg-8--rfYdyOrvKnZOyBCPZv3wRwclC5TuzhRJBWZHEpUQ-4lM6xDknRKoxO7eiA2M2bShaD7MtDKkxpWDSewWY7NYbXl9qTi_21HWGhUiOqIJPdGdt7be45gZDSvbcrYXdG-SV-pdbriP31q7c1Pp51MBDOWo0gdr3wXjsLjif5MOXGQMnTvU8kBd0E"
                                    />
                                    <span className="text-xs font-bold text-on-surface-variant tracking-wider uppercase font-label">Trending on X</span>
                                </div>
                                <h3 className="text-lg font-bold leading-snug text-on-surface font-headline">"New digital currency law effectively bans physical cash by 2025."</h3>
                                <div className="flex items-center gap-4 pt-2">
                                    <div className="flex -space-x-2">
                                        <div className="w-6 h-6 rounded-full border-2 border-surface-container-low bg-slate-300"></div>
                                        <div className="w-6 h-6 rounded-full border-2 border-surface-container-low bg-slate-400"></div>
                                        <div className="w-6 h-6 rounded-full border-2 border-surface-container-low bg-slate-500"></div>
                                    </div>
                                    <span className="text-xs font-medium text-outline">12.4k users checking</span>
                                </div>
                            </div>
                        </article>

                        <div className="grid grid-cols-2 gap-4">
                            <article className="bg-surface-container-lowest border border-outline-variant/10 rounded-3xl p-5 space-y-3 shadow-sm">
                                <span className="bg-tertiary text-on-tertiary px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-widest">Verified</span>
                                <h3 className="text-sm font-bold text-on-surface line-clamp-3 font-headline">Antarctic ice shelves showing unprecedented growth in 2024.</h3>
                                <p className="text-[10px] text-outline font-semibold uppercase font-label">Source: Reuters Intelligence</p>
                            </article>
                            
                            <article className="bg-surface-container-lowest border border-outline-variant/10 rounded-3xl p-5 space-y-3 shadow-sm">
                                <span className="bg-secondary-fixed-dim text-on-secondary-fixed px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-widest">Unclear</span>
                                <h3 className="text-sm font-bold text-on-surface line-clamp-3 font-headline">Major coffee chain to implement AI-only baristas by next month.</h3>
                                <p className="text-[10px] text-outline font-semibold uppercase font-label">Source: TechCrunch</p>
                            </article>
                        </div>

                        <article className="bg-surface-container-low rounded-3xl p-5 flex items-center gap-4">
                            <div className="w-16 h-16 rounded-2xl overflow-hidden flex-shrink-0">
                                <img 
                                    alt="Article Visual" 
                                    className="w-full h-full object-cover" 
                                    src="https://lh3.googleusercontent.com/aida-public/AB6AXuAamgfPCPj-0mIIrQORSsOLbVHckXHAjeQgYPWu3nkeMvkNNITmJAOmPe09EFHv5gCz3MiQ4Qfc3Sf5fR6YpyCwufBE6FsgTwz5gDHtjO_vACPUF0UqRW7ouax6tHiY3u2YUo6ZD8N4wsZt1SaGjjTInR0wFg7rb2TX92VKUSbcxwjJZo4EEgkkJhRbhov8lqszou1U_xk4dedpZBjhOukzh1SgWVX89BhdwwYCLeZj3AsxAGhKWS4j-B0R5Sv4w-QVeNwFKrOE5ak"
                                />
                            </div>
                            <div className="space-y-1">
                                <h3 className="text-sm font-bold text-on-surface leading-tight line-clamp-2 font-headline">"Universal Basic Income trials in 12 US cities show 40% reduction in crime."</h3>
                                <div className="flex items-center gap-2">
                                    <span className="text-[10px] font-bold text-primary font-label">SCANNING...</span>
                                    <div className="w-12 h-1 bg-surface-container-high rounded-full overflow-hidden">
                                        <div className="w-2/3 h-full bg-primary animate-pulse"></div>
                                    </div>
                                </div>
                            </div>
                        </article>
                    </div>
                </section>
            </main>

            <nav className="fixed bottom-0 left-0 w-full z-50 bg-slate-50/80 dark:bg-slate-900/80 backdrop-blur-2xl rounded-t-3xl shadow-[0_-8px_24px_rgba(24,28,30,0.06)] flex justify-around items-center px-4 pt-3 pb-6 border-t border-outline-variant/10">
                <button onClick={() => navigate('/')} className="flex flex-col items-center justify-center bg-cyan-100/50 dark:bg-cyan-900/30 text-cyan-900 dark:text-cyan-100 rounded-2xl px-5 py-2 scale-90 transition-transform">
                    <span className="material-symbols-outlined" style={{fontVariationSettings: "'FILL' 1"}}>home</span>
                    <span className="font-label text-[11px] font-semibold tracking-wide uppercase mt-1">Home</span>
                </button>
                <button onClick={() => navigate('/dashboard')} className="flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 px-5 py-2 hover:text-cyan-700 dark:hover:text-cyan-300">
                    <span className="material-symbols-outlined">radar</span>
                    <span className="font-label text-[11px] font-semibold tracking-wide uppercase mt-1">Radar</span>
                </button>
                <button onClick={() => navigate('/live-feed')} className="flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 px-5 py-2 hover:text-cyan-700 dark:hover:text-cyan-300">
                    <span className="material-symbols-outlined">history</span>
                    <span className="font-label text-[11px] font-semibold tracking-wide uppercase mt-1">Live</span>
                </button>
                <button onClick={() => navigate('/settings')} className="flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 px-5 py-2 hover:text-cyan-700 dark:hover:text-cyan-300">
                    <span className="material-symbols-outlined">settings</span>
                    <span className="font-label text-[11px] font-semibold tracking-wide uppercase mt-1">Settings</span>
                </button>
            </nav>
        </div>
    );
}
