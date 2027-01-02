import { useRef, useState } from 'react';
import { X, CheckCircle2, XCircle, Square, Clock, StickyNote } from 'lucide-react';
import {
  SIGNAL_PRESET_TAGS,
  type ConfirmationStats,
  type PendingSignal,
  type PerformanceStats,
  type SignalStatus,
  type TradingSignal,
} from '../types/trading';
import { formatPercent, formatPrice, formatTime } from '../lib/formatters';
import { triggerHaptic } from '../lib/audioEngine';

interface SignalsDrawerProps {
  open: boolean;
  onClose: () => void;
  signals: TradingSignal[];
  pendingSignals?: PendingSignal[];
  confirmationStats?: ConfirmationStats;
  stats: PerformanceStats;
  currentSymbol: string;
  currentPrice: number;
  symbolPrices?: Record<string, number>;
  focusedSignalId?: string | null;
  onFocusSignal: (id: string) => void;
  onManualMark: (id: string, status: SignalStatus) => void;
  onCancelPendingSignal?: (id: string) => void;
  onUpdateAnnotation?: (id: string, note: string, tags: string[]) => void;
}

export function SignalsDrawer({
  open,
  onClose,
  signals,
  pendingSignals = [],
  confirmationStats,
  stats,
  currentSymbol,
  currentPrice,
  symbolPrices,
  focusedSignalId,
  onFocusSignal,
  onManualMark,
  onCancelPendingSignal,
  onUpdateAnnotation,
}: SignalsDrawerProps) {
  const [filter, setFilter] = useState<'all' | 'active' | 'tp' | 'sl'>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState('');
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [customTag, setCustomTag] = useState('');
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const dragStartYRef = useRef<number | null>(null);
  const [cardSwipe, setCardSwipe] = useState<{ id: string; dx: number } | null>(null);
  const cardSwipeStartRef = useRef<{ id: string; x: number; y: number; locked?: boolean } | null>(null);

  if (!open) return null;

  const handleSheetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!window.matchMedia('(max-width: 767px)').matches) return;
    if ((e.target as HTMLElement).closest('button')) return;
    dragStartYRef.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleSheetPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const dy = Math.max(0, e.clientY - dragStartYRef.current);
    setDragOffsetY(dy);
  };

  const handleSheetPointerUp = () => {
    if (dragStartYRef.current === null) return;
    const dy = dragOffsetY;
    dragStartYRef.current = null;
    setDragOffsetY(0);
    if (dy > 90) {
      triggerHaptic(6);
      onClose();
    }
  };

  const startEdit = (sig: TradingSignal) => {
    if (editingId === sig.id) {
      setEditingId(null);
      return;
    }
    setEditingId(sig.id);
    setDraftNote(sig.note ?? '');
    setDraftTags(sig.tags ? [...sig.tags] : []);
    setCustomTag('');
  };

  const toggleDraftTag = (tag: string) => {
    const clean = tag.trim().toLowerCase();
    setDraftTags((prev) =>
      prev.includes(clean) ? prev.filter((t) => t !== clean) : prev.length < 6 ? [...prev, clean] : prev
    );
  };

  const addCustomDraftTag = () => {
    const clean = customTag.trim().toLowerCase().slice(0, 24);
    if (!clean) return;
    setDraftTags((prev) => (prev.includes(clean) || prev.length >= 6 ? prev : [...prev, clean]));
    setCustomTag('');
  };

  const saveEdit = (sigId: string) => {
    if (onUpdateAnnotation) {
      const pending = customTag.trim().toLowerCase().slice(0, 24);
      const finalTags =
        pending && !draftTags.includes(pending) && draftTags.length < 6
          ? [...draftTags, pending]
          : draftTags;
      onUpdateAnnotation(sigId, draftNote, finalTags);
    }
    setEditingId(null);
    setCustomTag('');
  };

  const filtered = signals.filter((s) => (filter === 'all' ? true : s.status === filter));

  return (
    <div
      className="fixed inset-0 z-[2200] flex items-end md:items-stretch md:justify-end"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="absolute inset-0 bg-black/50 backdrop-blur-[1px]" onClick={onClose} />
      <aside
        className="relative flex flex-col w-full md:max-w-[390px] h-[85dvh] md:h-full rounded-t-2xl md:rounded-none border-t border-x md:border-y-0 md:border-r-0 md:border-l border-[var(--border-strong)] bg-[var(--panel-bg)] surface-bevel shadow-2xl md:pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:pr-[env(safe-area-inset-right)] transition-transform duration-150 overflow-hidden"
        style={dragOffsetY > 0 ? { transform: `translateY(${dragOffsetY}px)` } : undefined}
      >
        <div
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={handleSheetPointerUp}
          onPointerCancel={handleSheetPointerUp}
          className="flex flex-col px-4 pt-2 md:pt-3 pb-3 border-b border-[var(--border)] shrink-0 max-md:touch-none max-md:select-none"
        >
          <span
            className="md:hidden w-10 h-1 rounded-full bg-[var(--border-strong)] mx-auto mb-2"
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-[16px] font-bold tracking-wide text-[var(--primary)]">
              SİNYALLER & PERFORMANS
            </h2>
            <p
              className="text-[10px] font-mono-tabular text-[var(--text-secondary)]"
              title={`R-bazlı (tüm kapanışlar): ${stats.winCount}W / ${stats.lossCount}L${stats.flatCount > 0 ? ` / ${stats.flatCount} flat` : ''} · Yalnız TP/(TP+SL): %${stats.tpSlWinRate.toFixed(1)}`}
            >
              Win (R) %{stats.winCount + stats.lossCount > 0 ? stats.winRate.toFixed(1) : '0.0'} · Exp{' '}
              {stats.expectancyR >= 0 ? '+' : ''}
              {stats.expectancyR.toFixed(2)}R · Seri{' '}
              {stats.currentStreak > 0 ? `+${stats.currentStreak}W` : stats.currentStreak < 0 ? `${Math.abs(stats.currentStreak)}L` : '0'}
              {confirmationStats &&
                confirmationStats.confirmed + confirmationStats.rejected > 0 &&
                ` · Teyit ${confirmationStats.confirmed}/${confirmationStats.confirmed + confirmationStats.rejected}`}
              {stats.cusum.status === 'negative_drift' && (
                <span style={{ color: 'var(--negative)' }} className="ml-1 font-bold">
                  · DRIFT
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer touch-manipulation"
            aria-label="Paneli kapat"
          >
            <X size={18} />
          </button>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="flex items-center gap-1 px-4 py-2 border-b border-[var(--border)] bg-[var(--panel-elevated)] shrink-0">
          {([
            ['all', `Tümü (${signals.length})`],
            ['active', `Aktif (${stats.active})`],
            ['tp', `TP (${stats.tp})`],
            ['sl', `SL (${stats.sl})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-2.5 py-1.5 min-h-[36px] max-md:min-h-[44px] text-[10px] font-semibold rounded border cursor-pointer transition-colors whitespace-nowrap touch-manipulation ${
                filter === key
                  ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-main)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Pending Candle-Close Confirmations */}
        {pendingSignals.length > 0 && (
          <div className="px-3 pt-2.5 pb-1 space-y-1.5 border-b border-[var(--border)] bg-[var(--input-bg)] shrink-0">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[var(--neutral)]">
              <Clock size={11} />
              <span>Mum Kapanışı Bekleyen ({pendingSignals.length})</span>
            </div>
            {pendingSignals.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--panel-elevated)] text-[10px] font-mono-tabular"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="font-bold"
                      style={{ color: p.direction === 'buy' ? 'var(--positive)' : 'var(--negative)' }}
                    >
                      {p.direction === 'buy' ? 'AL' : 'SAT'}
                    </span>
                    <span className="font-semibold text-[var(--text-main)]">{p.symbol}</span>
                    <span className="text-[var(--text-muted)]">
                      {p.timeframe} · Skor {p.score}
                    </span>
                  </div>
                  <div className="text-[var(--text-secondary)] truncate">
                    Tetik: {formatPrice(p.signalPrice)} · {p.reason}
                  </div>
                </div>
                {onCancelPendingSignal && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(6);
                      onCancelPendingSignal(p.id);
                    }}
                    className="min-w-[44px] min-h-[44px] -my-1.5 -mr-2 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--negative)] cursor-pointer shrink-0 touch-manipulation"
                    title="Bekleyen sinyali iptal et"
                    aria-label="Bekleyen sinyali iptal et"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Signal Feed */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-[12px] text-[var(--text-secondary)]">
              Bu filtrede henüz sinyal yok.
            </div>
          ) : (
            filtered.map((s) => {
              const livePrice =
                s.symbol.toUpperCase() === currentSymbol.toUpperCase() && currentPrice > 0
                  ? currentPrice
                  : (symbolPrices?.[s.symbol.toUpperCase()] ?? 0);
              const isLiveSame = s.status === 'active' && livePrice > 0;
              const liveMovePct = isLiveSame
                ? s.direction === 'buy'
                  ? ((livePrice - s.price) / s.price) * 100
                  : ((s.price - livePrice) / s.price) * 100
                : null;
              const baseSl = s.initialSl ?? s.sl;
              const riskDist =
                s.initialRisk && s.initialRisk > 0 ? s.initialRisk : Math.abs(s.price - baseSl);
              const liveR =
                isLiveSame && riskDist > 0
                  ? (s.direction === 'buy' ? livePrice - s.price : s.price - livePrice) / riskDist
                  : null;
              // Normalize progress between initial SL (0%) and TP (100%)
              const progressPct =
                isLiveSame && s.tp !== baseSl
                  ? Math.max(0, Math.min(100, ((livePrice - baseSl) / (s.tp - baseSl)) * 100))
                  : null;

              const isFocused = focusedSignalId === s.id;
              const statusStripColor =
                s.status === 'tp'
                  ? 'var(--positive)'
                  : s.status === 'sl'
                    ? 'var(--negative)'
                    : s.direction === 'buy'
                      ? 'var(--positive)'
                      : 'var(--negative)';
              const isSwiping = cardSwipe?.id === s.id;
              const swipeDx = isSwiping ? cardSwipe.dx : 0;
              return (
                <div
                  key={s.id}
                  onPointerDown={(e) => {
                    if (!window.matchMedia('(max-width: 767px)').matches) return;
                    if ((e.target as HTMLElement).closest('button, input')) return;
                    cardSwipeStartRef.current = { id: s.id, x: e.clientX, y: e.clientY };
                  }}
                  onPointerMove={(e) => {
                    const st = cardSwipeStartRef.current;
                    if (!st || st.id !== s.id) return;
                    const dx = e.clientX - st.x;
                    const dy = e.clientY - st.y;
                    if (!st.locked) {
                      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
                        cardSwipeStartRef.current = null;
                        return;
                      }
                      if (Math.abs(dx) > 12) st.locked = true;
                      else return;
                    }
                    setCardSwipe({ id: s.id, dx: Math.max(-88, Math.min(88, dx)) });
                  }}
                  onPointerUp={() => {
                    const st = cardSwipeStartRef.current;
                    if (!st || st.id !== s.id) return;
                    const dx = isSwiping ? cardSwipe.dx : 0;
                    cardSwipeStartRef.current = null;
                    setCardSwipe(null);
                    if (dx > 58) {
                      triggerHaptic(8);
                      onFocusSignal(s.id);
                    } else if (dx < -58 && s.status === 'active') {
                      triggerHaptic(8);
                      onManualMark(s.id, 'tp');
                    }
                  }}
                  onPointerCancel={() => {
                    cardSwipeStartRef.current = null;
                    setCardSwipe(null);
                  }}
                  onClick={() => {
                    if (Math.abs(swipeDx) > 8) return;
                    onFocusSignal(s.id);
                  }}
                  title="Grafikte TP/SL çizgilerini göster (Sağa kaydır: odakla, sola: TP)"
                  style={
                    isSwiping && swipeDx !== 0
                      ? { transform: `translateX(${swipeDx}px)` }
                      : undefined
                  }
                  className={`relative rounded-xl border overflow-hidden cursor-pointer transition-all duration-150 ${
                    isFocused
                      ? 'border-[var(--primary)] bg-[var(--primary-soft)] shadow-[0_0_16px_rgba(56,189,248,0.18)]'
                      : 'border-[var(--border)] bg-[var(--panel-elevated)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <span
                    className="absolute left-0 top-0 bottom-0 w-[3px]"
                    style={{
                      backgroundColor: statusStripColor,
                      opacity: s.status === 'sl' ? 0.65 : 1,
                    }}
                    aria-hidden="true"
                  />
                  <div className="pl-3.5 pr-2.5 py-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="text-[11px] font-mono-tabular font-bold"
                        style={{ color: s.direction === 'buy' ? 'var(--positive)' : 'var(--negative)' }}
                      >
                        {s.direction === 'buy' ? 'AL' : 'SAT'}
                      </span>
                      <span className="text-[12px] font-bold text-[var(--text-main)]">{s.symbol}</span>
                      <span className="text-[10px] font-mono-tabular text-[var(--text-secondary)]">
                        {s.timeframe} · Skor {s.score}
                        {(s.trailingStage ?? 0) >= 2
                          ? ' · TRAIL'
                          : s.beDone
                            ? ' · BE'
                            : ''}
                        {isFocused ? ' · Grafikte' : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onUpdateAnnotation && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            startEdit(s);
                          }}
                          className={`p-2 min-w-[36px] min-h-[36px] max-md:min-w-[44px] max-md:min-h-[44px] flex items-center justify-center rounded cursor-pointer transition-colors touch-manipulation ${
                            editingId === s.id || s.note || (s.tags && s.tags.length > 0)
                              ? 'text-[var(--primary)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
                          }`}
                          title="Not ve etiket ekle/düzenle"
                          aria-label="Not ve etiket ekle"
                        >
                          <StickyNote size={14} />
                        </button>
                      )}
                      <span className="text-[10px] font-mono-tabular text-[var(--text-muted)]">
                        {formatTime(s.timestamp)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-[10px] font-mono-tabular">
                    <div>
                      <div className="text-[var(--text-muted)]">Giriş</div>
                      <div className="text-[var(--text-main)] font-semibold">{formatPrice(s.price)}</div>
                    </div>
                    <div>
                      <div className="text-[var(--text-muted)]">TP</div>
                      <div className="text-[var(--positive)] font-semibold">{formatPrice(s.tp)}</div>
                    </div>
                    <div>
                      <div className="text-[var(--text-muted)]">SL</div>
                      <div className="text-[var(--negative)] font-semibold">{formatPrice(s.sl)}</div>
                    </div>
                  </div>

                  {isLiveSame && progressPct !== null && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] font-mono-tabular gap-2">
                        <span className="text-[var(--text-muted)]">SL → Giriş → TP</span>
                        <span className="flex items-center gap-1.5">
                          <span
                            style={{
                              color: (liveMovePct ?? 0) >= 0 ? 'var(--positive)' : 'var(--negative)',
                            }}
                            className="font-bold"
                          >
                            {formatPercent(liveMovePct)}
                          </span>
                          {liveR !== null && (
                            <span
                              className="px-1.5 py-0.5 rounded-md text-[9.5px] font-bold leading-none"
                              style={{
                                color: liveR >= 0 ? 'var(--positive)' : 'var(--negative)',
                                backgroundColor:
                                  liveR >= 0 ? 'var(--positive-soft)' : 'var(--negative-soft)',
                              }}
                            >
                              {liveR >= 0 ? '+' : ''}
                              {liveR.toFixed(2)}R
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="relative h-2 w-full rounded-full bg-[var(--border)] flex items-center">
                        <div
                          className="h-1.5 w-full rounded-full opacity-85"
                          style={{
                            background:
                              'linear-gradient(90deg, var(--negative) 0%, var(--neutral) 40%, var(--positive) 100%)',
                          }}
                        />
                        <span
                          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[var(--text-main)] border-2 border-[var(--panel-bg)] shadow-sm transition-all duration-150"
                          style={{ left: `${Math.max(4, Math.min(96, progressPct))}%` }}
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                  )}

                  <div className="text-[10px] text-[var(--text-secondary)] leading-snug">
                    {s.reasonsDetail && s.reasonsDetail.length > 0 ? (
                      <div className="flex flex-wrap gap-x-2 gap-y-0.5 font-mono-tabular">
                        {s.reasonsDetail.map((rd, idx) => (
                          <span
                            key={`${rd.strategy}_${idx}`}
                            title={rd.reason}
                            className="whitespace-nowrap"
                          >
                            {rd.displayName}{' '}
                            <strong
                              style={{
                                color: s.direction === 'buy' ? 'var(--positive)' : 'var(--negative)',
                              }}
                            >
                              +{rd.score}
                            </strong>
                          </span>
                        ))}
                      </div>
                    ) : (
                      s.reason
                    )}
                  </div>

                  {((s.tags && s.tags.length > 0) || s.note) && editingId !== s.id && (
                    <div className="space-y-0.5 text-[10px] border-t border-[var(--border)]/60 pt-1.5">
                      {s.tags && s.tags.length > 0 && (
                        <div className="flex flex-wrap gap-x-2 gap-y-0.5 font-mono-tabular text-[var(--primary)]">
                          {s.tags.map((t) => (
                            <span key={t}>#{t}</span>
                          ))}
                        </div>
                      )}
                      {s.note && (
                        <div className="text-[var(--text-main)] italic leading-snug">
                          {s.note}
                        </div>
                      )}
                    </div>
                  )}

                  {editingId === s.id && onUpdateAnnotation && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="space-y-2 p-2 rounded border border-[var(--border-strong)] bg-[var(--input-bg)]"
                    >
                      <div className="flex flex-wrap gap-1">
                        {SIGNAL_PRESET_TAGS.map((tag) => {
                          const active = draftTags.includes(tag);
                          return (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => toggleDraftTag(tag)}
                              className={`px-2 py-1 min-h-[30px] max-md:min-h-[38px] text-[9px] max-md:text-[10px] font-mono-tabular rounded border cursor-pointer transition-colors touch-manipulation ${
                                active
                                  ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                                  : 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-main)]'
                              }`}
                            >
                              #{tag}
                            </button>
                          );
                        })}
                        {draftTags
                          .filter((t) => !(SIGNAL_PRESET_TAGS as readonly string[]).includes(t))
                          .map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => toggleDraftTag(tag)}
                              className="px-2 py-1 min-h-[30px] max-md:min-h-[38px] text-[9px] max-md:text-[10px] font-mono-tabular rounded border border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] cursor-pointer touch-manipulation"
                              title="Etiketi kaldır"
                            >
                              #{tag} ×
                            </button>
                          ))}
                      </div>
                      <div className="flex gap-1">
                        <input
                          type="text"
                          value={customTag}
                          onChange={(e) => setCustomTag(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addCustomDraftTag();
                            }
                          }}
                          placeholder="Özel etiket (Enter)"
                          className="flex-1 min-w-0 h-6 max-md:h-9 px-2 text-[10px] max-md:text-base font-mono-tabular rounded border border-[var(--border)] bg-[var(--panel-bg)] text-[var(--text-main)] focus:outline-none focus:border-[var(--primary)]"
                        />
                        <button
                          type="button"
                          onClick={addCustomDraftTag}
                          className="h-7 max-md:h-11 px-3 text-[10px] rounded border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer touch-manipulation"
                        >
                          Ekle
                        </button>
                      </div>
                      <input
                        type="text"
                        value={draftNote}
                        onChange={(e) => setDraftNote(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            saveEdit(s.id);
                          }
                        }}
                        placeholder="Not (ör: CPI haberi, likidite süpürmesi)"
                        maxLength={240}
                        className="w-full h-7 max-md:h-11 px-2 text-[10px] max-md:text-base rounded border border-[var(--border)] bg-[var(--panel-bg)] text-[var(--text-main)] focus:outline-none focus:border-[var(--primary)]"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-3 py-1.5 min-h-[34px] max-md:min-h-[44px] text-[10px] rounded border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer touch-manipulation"
                        >
                          İptal
                        </button>
                        <button
                          type="button"
                          onClick={() => saveEdit(s.id)}
                          className="px-3 py-1.5 min-h-[34px] max-md:min-h-[44px] text-[10px] font-semibold rounded border border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] hover:bg-[var(--primary)] hover:text-white cursor-pointer touch-manipulation"
                        >
                          Kaydet
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1 border-t border-[var(--border)] text-[10px] font-mono-tabular">
                    <span className="text-[var(--text-muted)]">
                      MFE +{s.mfePct.toFixed(2)}% / MAE {s.maePct.toFixed(2)}%
                    </span>
                    {s.status === 'active' ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onManualMark(s.id, 'tp');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[32px] max-md:min-h-[44px] rounded border border-[var(--positive)] text-[var(--positive)] hover:bg-[var(--positive)] hover:text-white cursor-pointer touch-manipulation"
                          title="TP olarak kapat"
                        >
                          <CheckCircle2 size={11} /> TP
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onManualMark(s.id, 'sl');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[32px] max-md:min-h-[44px] rounded border border-[var(--negative)] text-[var(--negative)] hover:bg-[var(--negative)] hover:text-white cursor-pointer touch-manipulation"
                          title="SL olarak kapat"
                        >
                          <XCircle size={11} /> SL
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onManualMark(s.id, 'closed');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[32px] max-md:min-h-[44px] rounded border border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer touch-manipulation"
                          title="Anlık fiyattan kapat"
                        >
                          <Square size={10} /> Kapat
                        </button>
                      </div>
                    ) : (
                      <span
                        className="font-bold uppercase"
                        style={{
                          color:
                            s.status === 'tp'
                              ? 'var(--positive)'
                              : s.status === 'sl'
                                ? 'var(--negative)'
                                : 'var(--text-secondary)',
                        }}
                      >
                        {s.status} {formatPercent(s.realizedPct)} ({(s.realizedR ?? 0).toFixed(2)}R)
                      </span>
                    )}
                  </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
