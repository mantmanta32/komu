import { X } from 'lucide-react';
import type { ToastNotification } from '../types/trading';

interface NotificationStackProps {
  toasts: ToastNotification[];
  onDismiss: (id: string) => void;
}

const TYPE_ACCENT: Record<ToastNotification['type'], { label: string; color: string; bg: string }> = {
  success: { label: 'ONAY', color: 'var(--positive)', bg: 'var(--positive-soft)' },
  danger: { label: 'UYARI', color: 'var(--negative)', bg: 'var(--negative-soft)' },
  warning: { label: 'KRİTİK', color: 'var(--neutral)', bg: 'var(--neutral-soft)' },
  info: { label: 'BİLGİ', color: 'var(--primary)', bg: 'var(--primary-soft)' },
};

export function NotificationStack({ toasts, onDismiss }: NotificationStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] max-md:bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-[calc(0.75rem+env(safe-area-inset-left))] z-[2600] flex flex-col gap-2 w-[285px] max-w-[calc(100vw-24px-env(safe-area-inset-left)-env(safe-area-inset-right))] pointer-events-none"
      aria-live="polite"
    >
      {toasts.slice(0, 3).map((t) => {
        const meta = TYPE_ACCENT[t.type];
        return (
          <div
            key={t.id}
            className="pointer-events-auto anim-toast-in rounded border border-[var(--border-strong)] bg-[var(--panel-elevated)] px-3 py-2.5 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className="text-[10px] font-mono-tabular font-bold tracking-wider"
                    style={{ color: meta.color }}
                  >
                    {meta.label}
                  </span>
                  <span className="text-[12px] font-semibold text-[var(--text-main)] truncate">
                    {t.message}
                  </span>
                </div>
                {t.detail && (
                  <p className="mt-1 text-[11px] font-mono-tabular text-[var(--text-secondary)] leading-snug">
                    {t.detail}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(t.id)}
                className="p-2 -mr-1 -mt-1 min-w-[36px] min-h-[36px] max-md:min-w-[44px] max-md:min-h-[44px] flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer shrink-0 touch-manipulation"
                aria-label="Bildirimi kapat"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
