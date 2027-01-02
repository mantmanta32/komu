import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { ToastNotification } from '../types/trading';

interface NotificationStackProps {
  toasts: ToastNotification[];
  onDismiss: (id: string) => void;
}

const MAX_VISIBLE = 2;

const TYPE_ACCENT: Record<ToastNotification['type'], { label: string; color: string; bg: string }> = {
  success: { label: 'ONAY', color: 'var(--positive)', bg: 'var(--positive-soft)' },
  danger: { label: 'UYARI', color: 'var(--negative)', bg: 'var(--negative-soft)' },
  warning: { label: 'KRİTİK', color: 'var(--neutral)', bg: 'var(--neutral-soft)' },
  info: { label: 'BİLGİ', color: 'var(--primary)', bg: 'var(--primary-soft)' },
};

export function NotificationStack({ toasts, onDismiss }: NotificationStackProps) {
  const [expanded, setExpanded] = useState(false);
  const [expandedToastId, setExpandedToastId] = useState<string | null>(null);

  useEffect(() => {
    if (toasts.length <= MAX_VISIBLE && expanded) {
      setExpanded(false);
    }
    if (expandedToastId && !toasts.some((t) => t.id === expandedToastId)) {
      setExpandedToastId(null);
    }
  }, [toasts, expanded, expandedToastId]);

  if (toasts.length === 0) return null;

  const visibleToasts = expanded ? toasts : toasts.slice(0, MAX_VISIBLE);
  const overflowCount = Math.max(0, toasts.length - MAX_VISIBLE);

  return (
    <div
      className="fixed top-[calc(var(--ticker-height)+var(--header-min-height)+14px+env(safe-area-inset-top))] md:top-[calc(var(--ticker-height)+var(--header-min-height)+16px)] left-[max(0.5rem,env(safe-area-inset-left))] right-[max(0.5rem,env(safe-area-inset-right))] md:left-3 md:right-auto md:w-[300px] z-[2600] flex flex-col gap-1.5 pointer-events-none"
      aria-live="polite"
    >
      {visibleToasts.map((t) => {
        const meta = TYPE_ACCENT[t.type];
        const isRowExpanded = expandedToastId === t.id;
        return (
          <div
            key={t.id}
            onClick={() => {
              if (!window.matchMedia('(max-width: 767px)').matches) return;
              setExpandedToastId((prev) => (prev === t.id ? null : t.id));
            }}
            className="pointer-events-auto anim-toast-in rounded-md border border-[var(--border-strong)]/80 bg-[var(--panel-elevated)]/80 md:bg-[var(--panel-elevated)]/92 backdrop-blur-md px-2.5 py-1 md:px-3 md:py-2 shadow-lg max-md:cursor-pointer"
          >
            {/* Mobile: slim single-row translucent strip (tap to expand full text) */}
            <div className="flex md:hidden items-center justify-between gap-1.5 min-h-[28px]">
              <div
                className={`min-w-0 flex-1 flex ${
                  isRowExpanded ? 'flex-col items-start gap-0.5 py-0.5' : 'items-center gap-1.5'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0 w-full">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: meta.color }}
                    aria-hidden="true"
                  />
                  <span
                    className="text-[9px] font-mono-tabular font-bold tracking-wider shrink-0"
                    style={{ color: meta.color }}
                  >
                    {meta.label}
                  </span>
                  <span
                    className={`text-[11px] font-semibold text-[var(--text-main)] min-w-0 ${
                      isRowExpanded
                        ? 'whitespace-normal break-words leading-snug'
                        : 'truncate'
                    }`}
                  >
                    {t.message}
                    {!isRowExpanded && t.detail ? (
                      <span className="font-normal font-mono-tabular text-[var(--text-secondary)]">
                        {' '}· {t.detail}
                      </span>
                    ) : null}
                  </span>
                </div>
                {isRowExpanded && t.detail && (
                  <p className="pl-3 text-[10px] font-mono-tabular text-[var(--text-secondary)] whitespace-normal break-words leading-snug">
                    {t.detail}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismiss(t.id);
                }}
                className="p-1.5 -mr-1 min-w-[32px] min-h-[32px] flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer shrink-0 touch-manipulation"
                aria-label="Bildirimi kapat"
              >
                <X size={13} />
              </button>
            </div>

            {/* Desktop: compact wrapped top-left card */}
            <div className="hidden md:flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span
                    className="text-[10px] font-mono-tabular font-bold tracking-wider shrink-0"
                    style={{ color: meta.color }}
                  >
                    {meta.label}
                  </span>
                  <span className="text-[12px] font-semibold text-[var(--text-main)] whitespace-normal break-words leading-snug">
                    {t.message}
                  </span>
                </div>
                {t.detail && (
                  <p className="mt-1 text-[11px] font-mono-tabular text-[var(--text-secondary)] whitespace-normal break-words leading-snug">
                    {t.detail}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(t.id)}
                className="p-1.5 -mr-1 -mt-0.5 min-w-[32px] min-h-[32px] flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer shrink-0 touch-manipulation"
                aria-label="Bildirimi kapat"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        );
      })}

      {overflowCount > 0 && (
        <div className="flex justify-end md:justify-start">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="pointer-events-auto px-2.5 py-1 min-h-[28px] rounded-md border border-[var(--border-strong)]/80 bg-[var(--panel-elevated)]/80 backdrop-blur-md text-[10px] font-mono-tabular font-semibold text-[var(--text-secondary)] hover:text-[var(--text-main)] shadow-sm cursor-pointer touch-manipulation"
          >
            {expanded ? 'Daralt' : `diğer ${overflowCount}`}
          </button>
        </div>
      )}
    </div>
  );
}
