import { useEffect, useRef, useState } from 'react';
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
  const [swipeState, setSwipeState] = useState<{ id: string; dx: number } | null>(null);
  const swipeStartRef = useRef<{ id: string; x: number } | null>(null);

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

  const handlePointerDown = (id: string, e: React.PointerEvent<HTMLDivElement>) => {
    if (!window.matchMedia('(max-width: 767px)').matches) return;
    if ((e.target as HTMLElement).closest('button')) return;
    swipeStartRef.current = { id, x: e.clientX };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (id: string, e: React.PointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    if (!start || start.id !== id) return;
    const dx = e.clientX - start.x;
    if (Math.abs(dx) > 6) {
      setSwipeState({ id, dx });
    }
  };

  const handlePointerUp = (id: string) => {
    const start = swipeStartRef.current;
    if (!start || start.id !== id) return;
    const dx = swipeState?.id === id ? swipeState.dx : 0;
    swipeStartRef.current = null;
    setSwipeState(null);
    if (Math.abs(dx) > 72) {
      onDismiss(id);
    }
  };

  return (
    <div
      className="notification-stack-root fixed bottom-[calc(68px+env(safe-area-inset-bottom))] md:bottom-auto md:top-[calc(var(--ticker-height)+var(--header-min-height)+16px)] left-[max(0.5rem,env(safe-area-inset-left))] right-[max(0.5rem,env(safe-area-inset-right))] md:left-3 md:right-auto md:w-[300px] z-[2000] flex flex-col gap-1.5 pointer-events-none"
      aria-live="polite"
    >
      {visibleToasts.map((t) => {
        const meta = TYPE_ACCENT[t.type];
        const isRowExpanded = expandedToastId === t.id;
        const dx = swipeState?.id === t.id ? swipeState.dx : 0;
        const opacity = dx !== 0 ? Math.max(0.25, 1 - Math.abs(dx) / 160) : 1;
        return (
          <div
            key={t.id}
            onPointerDown={(e) => handlePointerDown(t.id, e)}
            onPointerMove={(e) => handlePointerMove(t.id, e)}
            onPointerUp={() => handlePointerUp(t.id)}
            onPointerCancel={() => {
              swipeStartRef.current = null;
              setSwipeState(null);
            }}
            onClick={() => {
              if (!window.matchMedia('(max-width: 767px)').matches) return;
              if (Math.abs(dx) > 8) return;
              setExpandedToastId((prev) => (prev === t.id ? null : t.id));
            }}
            style={
              dx !== 0
                ? { transform: `translateX(${dx}px)`, opacity }
                : undefined
            }
            className="pointer-events-auto anim-toast-in rounded-xl border border-[var(--border-strong)]/80 bg-[var(--panel-elevated)]/88 md:bg-[var(--panel-elevated)]/92 backdrop-blur-xl surface-bevel px-2.5 py-0.5 md:px-3 md:py-2 shadow-lg max-md:cursor-pointer max-md:touch-pan-y transition-transform duration-150"
          >
            {/* Mobile: slim translucent pill above bottom dock (tap to expand, swipe to dismiss) */}
            <div className="flex md:hidden items-center justify-between gap-1 min-h-[44px]">
              <div
                className={`min-w-0 flex-1 flex ${
                  isRowExpanded ? 'flex-col items-start gap-0.5 py-1.5' : 'items-center gap-1.5'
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
                className="-mr-1.5 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer shrink-0 touch-manipulation"
                aria-label="Bildirimi kapat"
              >
                <X size={15} />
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
                className="p-1.5 -mr-1 -mt-0.5 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer shrink-0 touch-manipulation"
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
            className="pointer-events-auto px-3 py-1 min-h-[44px] md:min-h-[28px] rounded-lg border border-[var(--border-strong)]/80 bg-[var(--panel-elevated)]/88 backdrop-blur-md text-[10px] font-mono-tabular font-semibold text-[var(--text-secondary)] hover:text-[var(--text-main)] shadow-sm cursor-pointer touch-manipulation"
          >
            {expanded ? 'Daralt' : `diğer ${overflowCount}`}
          </button>
        </div>
      )}
    </div>
  );
}
