import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {triggerHaptic} from './lib/audioEngine.ts';
import './index.css';

registerSW({immediate: true});

if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch') return;
      const target = e.target as HTMLElement | null;
      const btn = target?.closest('button, [role="button"]');
      if (!btn || btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true') return;
      triggerHaptic(8);
    },
    {passive: true}
  );
}

createRoot(document.getElementById('root')!).render(<App />);
