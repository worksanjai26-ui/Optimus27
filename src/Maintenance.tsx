import React, { useEffect } from 'react';

/* ------------------------------------------------------------------ *
 *  Shown to visitors instead of the site while an admin has maintenance
 *  mode on (admin panel → Site switches). The admin panel (/#admin) and
 *  the scanner (/#scan) keep working; admins still see the site itself.
 * ------------------------------------------------------------------ */
export default function Maintenance() {
  useEffect(() => {
    document.title = "Under maintenance · OPTIMUS '27";
    document.getElementById('splash')?.remove();
  }, []);
  return (
    <main className="mnt relative min-h-[100dvh] flex items-center justify-center px-5 py-16 text-center overflow-hidden">
      <style>{`
        .mnt { background: radial-gradient(ellipse 70% 55% at 50% 40%, #0f2348 0%, #071230 55%, #03050b 100%); color: #e2e8f0; }
        .mnt-grid { position: absolute; inset: 0; pointer-events: none; opacity: .5;
          background-image: linear-gradient(rgba(63,224,255,.06) 1px, transparent 1px), linear-gradient(90deg, rgba(63,224,255,.06) 1px, transparent 1px);
          background-size: 48px 48px; -webkit-mask-image: radial-gradient(ellipse 70% 60% at 50% 45%, #000 30%, transparent 80%); mask-image: radial-gradient(ellipse 70% 60% at 50% 45%, #000 30%, transparent 80%); }
        .mnt-logo { width: clamp(84px, 16vw, 120px); height: auto; filter: drop-shadow(0 0 24px rgba(103,232,249,.35)); animation: mntPulse 2.6s ease-in-out infinite; }
        @keyframes mntPulse { 0%, 100% { opacity: .75; transform: scale(1); } 50% { opacity: 1; transform: scale(1.04); } }
        .mnt-tape { display: inline-flex; align-items: center; gap: .9rem; padding: .45rem 1.1rem; color: #1a1200; font-family: 'Archivo', sans-serif; font-stretch: 115%;
          font-weight: 900; font-size: .75rem; letter-spacing: .3em; text-transform: uppercase;
          background: linear-gradient(180deg, rgba(255,255,255,.5) 0 1px, transparent 1px), linear-gradient(180deg, #fde047, #fbbf24 55%, #f59e0b);
          clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px); }
        .mnt-tape i { width: 34px; height: 10px; background: repeating-linear-gradient(115deg, #1a1200 0 3px, transparent 3px 7px); }
        .mnt-title { font-family: 'Archivo', sans-serif; font-stretch: 62%; font-weight: 900; text-transform: uppercase; line-height: .92; letter-spacing: .01em;
          font-size: clamp(2.6rem, 9vw, 5.5rem); background: linear-gradient(180deg, #fff7d6 0%, #fde047 35%, #f59e0b 75%, #b45309 100%);
          -webkit-background-clip: text; background-clip: text; color: transparent; filter: drop-shadow(0 0 22px rgba(245,158,11,.25)); }
        .mnt-bar { position: relative; width: 11rem; height: 3px; margin: 0 auto; overflow: hidden; background: rgba(148,163,184,.2); }
        .mnt-bar i { position: absolute; inset: 0; width: 40%; background: linear-gradient(90deg, transparent, #67e8f9, transparent); animation: mntRun 1.4s ease-in-out infinite; }
        @keyframes mntRun { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
        @media (prefers-reduced-motion: reduce) { .mnt-logo, .mnt-bar i { animation: none; } }
      `}</style>
      <div className="mnt-grid" aria-hidden="true" />
      <div className="relative max-w-2xl mx-auto flex flex-col items-center gap-6">
        <img src={import.meta.env.BASE_URL + 'assets/logo-hd.webp'} alt="" className="mnt-logo" />
        <span className="mnt-tape"><i aria-hidden="true" />Under maintenance<i aria-hidden="true" style={{ transform: 'scaleX(-1)' }} /></span>
        <h1 className="mnt-title">The arena is being upgraded</h1>
        <p className="text-base sm:text-lg text-slate-300 leading-relaxed">
          We are working on the OPTIMUS '27 website right now. Please come back tomorrow.
        </p>
        <div className="mnt-bar" aria-hidden="true"><i /></div>
        <p className="text-[11px] font-mono tracking-[0.3em] text-slate-400 uppercase">Feb 5 – 6, 2027 · KPR Institute of Engineering and Technology</p>
      </div>
    </main>
  );
}
