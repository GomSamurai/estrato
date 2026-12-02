import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { soundEngine } from './engine/audio';
import './index.css';

const DesktopApp = lazy(() => import('./App.tsx'));
const MobileAppShell = lazy(() =>
  import('../mobile/src/MobileApp').then((m) => ({ default: m.MobileApp }))
);

function shouldUseMobileShell(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    const modeParam = params.get('mode')?.toLowerCase();
    if (params.get('mobile') === '1' || modeParam === 'mobile') return true;
    if (params.get('desktop') === '1' || modeParam === 'desktop') return false;
  } catch {
    // Ignore URL search parsing errors
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Android|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return true;
  }

  const navWithStandalone = navigator as Navigator & { standalone?: boolean };
  if (navWithStandalone?.standalone && window.innerWidth <= 1024) {
    return true;
  }

  const isCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const shortestEdge = Math.min(window.innerWidth || 0, window.innerHeight || 0);
  return isCoarsePointer && shortestEdge > 0 && shortestEdge <= 900;
}

const useMobileShell = shouldUseMobileShell();

if (typeof document !== 'undefined' && useMobileShell) {
  document.documentElement.classList.add('is-mobile-shell');
  document.body.classList.add('is-mobile-shell');
}

// Unlock Web Audio cleanly on first touch/pointer gesture (especially required on iOS Safari)
if (typeof window !== 'undefined') {
  const unlockAudio = () => {
    soundEngine.init();
  };
  window.addEventListener('touchstart', unlockAudio, { once: true, passive: true });
  window.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    });
  }
}

const ShellLoader = (
  <div className="h-dvh w-full bg-[#0E0F14] text-[#FACC15] flex items-center justify-center font-pixel text-xs tracking-widest">
    CARGANDO ESTRATO...
  </div>
);

createRoot(document.getElementById('root')!).render(
  <Suspense fallback={ShellLoader}>
    {useMobileShell ? <MobileAppShell /> : <DesktopApp />}
  </Suspense>
);
