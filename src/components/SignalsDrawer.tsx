import { useState } from 'react';
import { X, CheckCircle2, XCircle, Square, Clock } from 'lucide-react';
import type {
  ConfirmationStats,
  PendingSignal,
  PerformanceStats,
  SignalStatus,
  TradingSignal,
} from '../types/trading';
import { formatPercent, formatPrice, formatTime } from '../lib/formatters';

interface SignalsDrawerProps {
  open: boolean;
  onClose: () => void;
  signals: TradingSignal[];
  pendingSignals?: PendingSignal[];
  confirmationStats?: ConfirmationStats;
  stats: PerformanceStats;
  currentSymbol: string;
  currentPrice: number;
  focusedSignalId?: string | null;
  onFocusSignal: (id: string) => void;
  onManualMark: (id: string, status: SignalStatus) => void;
  onCancelPendingSignal?: (id: string) => void;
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
  focusedSignalId,
  onFocusSignal,
  onManualMark,
  onCancelPendingSignal,
}: SignalsDrawerProps) {
  const [filter, setFilter] = useState<'all' | 'active' | 'tp' | 'sl'>('all');

  if (!open) return null;

  const filtered = signals.filter((s) => (filter === 'all' ? true : s.status === filter));

  return (
    <div className="fixed inset-0 z-[2200] flex justify-end" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="absolute inset-0 bg-black/45" onClick={onClose} />
      <aside className="relative flex flex-col w-full max-w-[390px] h-full border-l border-[var(--border-strong)] bg-[var(--panel-bg)] shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)] shrink-0">
          <div>
            <h2 className="font-display text-[16px] font-bold tracking-wide text-[var(--primary)]">
              SİNYALLER & PERFORMANS
            </h2>
            <p className="text-[10px] font-mono-tabular text-[var(--text-secondary)]">
              Win %{stats.closed > 0 ? stats.winRate.toFixed(1) : '0.0'} · Exp{' '}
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
            className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer"
            aria-label="Paneli kapat"
          >
            <X size={16} />
          </button>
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
              className={`px-2 py-1 text-[10px] font-semibold rounded border cursor-pointer transition-colors whitespace-nowrap ${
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
                    onClick={() => onCancelPendingSignal(p.id)}
                    className="p-0.5 text-[var(--text-muted)] hover:text-[var(--negative)] cursor-pointer shrink-0"
                    title="Bekleyen sinyali iptal et"
                    aria-label="Bekleyen sinyali iptal et"
                  >
                    <X size={12} />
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
              const isLiveSame = s.status === 'active' && s.symbol === currentSymbol && currentPrice > 0;
              const liveMovePct = isLiveSame
                ? s.direction === 'buy'
                  ? ((currentPrice - s.price) / s.price) * 100
                  : ((s.price - currentPrice) / s.price) * 100
                : null;
              const baseSl = s.initialSl ?? s.sl;
              const riskDist =
                s.initialRisk && s.initialRisk > 0 ? s.initialRisk : Math.abs(s.price - baseSl);
              const liveR =
                isLiveSame && riskDist > 0
                  ? (s.direction === 'buy' ? currentPrice - s.price : s.price - currentPrice) / riskDist
                  : null;
              // Normalize progress between initial SL (0%) and TP (100%)
              const progressPct =
                isLiveSame && s.tp !== baseSl
                  ? Math.max(0, Math.min(100, ((currentPrice - baseSl) / (s.tp - baseSl)) * 100))
                  : null;

              const isFocused = focusedSignalId === s.id;
              return (
                <div
                  key={s.id}
                  onClick={() => onFocusSignal(s.id)}
                  title="Grafikte TP/SL çizgilerini göster"
                  className={`rounded border p-2.5 space-y-2 cursor-pointer transition-colors ${
                    isFocused
                      ? 'border-[var(--primary)] bg-[var(--primary-soft)]'
                      : 'border-[var(--border)] bg-[var(--panel-elevated)] hover:border-[var(--border-strong)]'
                  }`}
                >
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
                    <span className="text-[10px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                      {formatTime(s.timestamp)}
                    </span>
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
                      <div className="flex justify-between text-[10px] font-mono-tabular">
                        <span className="text-[var(--text-muted)]">SL → TP Canlı</span>
                        <span
                          style={{
                            color: (liveMovePct ?? 0) >= 0 ? 'var(--positive)' : 'var(--negative)',
                          }}
                          className="font-bold"
                        >
                          {formatPercent(liveMovePct)} ({liveR !== null ? `${liveR >= 0 ? '+' : ''}${liveR.toFixed(2)}R` : '-'})
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded bg-[var(--border)] overflow-hidden">
                        <div
                          className="h-full origin-left transition-transform duration-150"
                          style={{
                            transform: `scaleX(${progressPct / 100})`,
                            backgroundColor:
                              (liveMovePct ?? 0) >= 0 ? 'var(--positive)' : 'var(--negative)',
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="text-[10px] text-[var(--text-secondary)] leading-snug">
                    {s.reason}
                  </div>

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
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[var(--positive)] text-[var(--positive)] hover:bg-[var(--positive)] hover:text-white cursor-pointer"
                          title="TP olarak kapat"
                        >
                          <CheckCircle2 size={10} /> TP
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onManualMark(s.id, 'sl');
                          }}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[var(--negative)] text-[var(--negative)] hover:bg-[var(--negative)] hover:text-white cursor-pointer"
                          title="SL olarak kapat"
                        >
                          <XCircle size={10} /> SL
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onManualMark(s.id, 'closed');
                          }}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer"
                          title="Anlık fiyattan kapat"
                        >
                          <Square size={9} /> Kapat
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
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
