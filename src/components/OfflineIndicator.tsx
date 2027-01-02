import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      className="offline-indicator-bar fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] max-md:bottom-[calc(4.25rem+env(safe-area-inset-bottom))] right-[calc(0.75rem+env(safe-area-inset-right))] z-[2650] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[var(--neutral)] bg-[var(--panel-elevated)] text-[10px] font-mono-tabular font-semibold text-[var(--neutral)] shadow-xl"
      role="status"
      aria-live="polite"
    >
      <WifiOff size={12} />
      <span>ÇEVRİMDIŞI · Önbellek kullanılıyor</span>
    </div>
  );
}
