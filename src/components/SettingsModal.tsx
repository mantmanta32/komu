import { useEffect, useRef, useState } from 'react';
import { X, Volume2, VolumeX, Trash2, RotateCcw, Save, Database, Download } from 'lucide-react';
import type {
  ConfirmationStats,
  PerformanceStats,
  SignalStatus,
  StrategyKey,
  TradingSettings,
  TradingSignal,
} from '../types/trading';
import type { StorageStats } from '../lib/storageDb';
import { ALL_STRATEGY_KEYS, STRATEGY_METADATA } from '../lib/strategyMeta';
import { formatPercent, formatPrice, formatTime } from '../lib/formatters';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: TradingSettings;
  signals: TradingSignal[];
  stats: PerformanceStats;
  onSaveSettings: (next: TradingSettings) => void;
  onToggleStrategyLive: (key: StrategyKey, enabled: boolean) => void;
  onClearSignals: () => void;
  onResetAll: () => void;
  onManualMarkSignal: (id: string, status: SignalStatus) => void;
  storageStats?: StorageStats | null;
  confirmationStats?: ConfirmationStats;
  onExportBackup?: () => Promise<void> | void;
}

const CATEGORIES: Array<'Order Flow' | 'Market Structure' | 'Mean Reversion' | 'Momentum'> = [
  'Order Flow',
  'Market Structure',
  'Mean Reversion',
  'Momentum',
];

export function SettingsModal({
  open,
  onClose,
  settings,
  signals,
  stats,
  onSaveSettings,
  onToggleStrategyLive,
  onClearSignals,
  onResetAll,
  onManualMarkSignal,
  storageStats,
  confirmationStats,
  onExportBackup,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<TradingSettings>(settings);
  const [confirmClearSignals, setConfirmClearSignals] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [footerVisible, setFooterVisible] = useState(true);
  const [footerHeightPx, setFooterHeightPx] = useState(124);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const topSentinelRef = useRef<HTMLDivElement | null>(null);
  const bottomSentinelRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setDraft({
        ...settings,
        params: { ...settings.params },
        cooldowns: { ...settings.cooldowns },
        breakevenTrailing: { ...settings.breakevenTrailing },
        activeStrategies: { ...settings.activeStrategies },
      });
      setConfirmClearSignals(false);
      setConfirmResetAll(false);
      setFooterVisible(true);
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const footerEl = footerRef.current;
    if (!footerEl) return;
    const updateHeight = () => {
      const h = Math.ceil(footerEl.getBoundingClientRect().height);
      if (h > 0) setFooterHeightPx(h);
    };
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(footerEl);
    return () => ro.disconnect();
  }, [open, confirmResetAll]);

  useEffect(() => {
    if (!open) return;
    const root = scrollRef.current;
    const topEl = topSentinelRef.current;
    const bottomEl = bottomSentinelRef.current;
    if (!root || !topEl || !bottomEl || typeof IntersectionObserver === 'undefined') {
      setFooterVisible(true);
      return;
    }

    let topInView = true;
    let bottomInView = false;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === topEl) topInView = entry.isIntersecting;
          if (entry.target === bottomEl) bottomInView = entry.isIntersecting;
        }
        const fitsWithoutScroll = root.scrollHeight <= root.clientHeight + 24;
        setFooterVisible(fitsWithoutScroll || topInView || bottomInView);
      },
      { root, threshold: 0.05 }
    );

    io.observe(topEl);
    io.observe(bottomEl);
    return () => io.disconnect();
  }, [open]);

  if (!open) return null;

  const activeCount = ALL_STRATEGY_KEYS.filter((k) => draft.activeStrategies[k]).length;
  const attrMap = new Map(stats.attributions.map((a) => [a.key, a]));

  const handleBulkStrategies = (mode: 'all' | 'none' | 'defaults') => {
    const next = { ...draft.activeStrategies };
    for (const meta of STRATEGY_METADATA) {
      const enabled = mode === 'all' ? true : mode === 'none' ? false : meta.defaultActive;
      next[meta.key] = enabled;
      onToggleStrategyLive(meta.key, enabled);
    }
    setDraft((prev) => ({ ...prev, activeStrategies: next }));
  };

  const effectiveFooterVisible = footerVisible || confirmResetAll;

  return (
    <div
      className="fixed inset-0 z-[2500] flex items-center max-md:items-end justify-center p-3 max-md:p-0 sm:p-5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] max-md:pb-0 pl-[max(0.75rem,env(safe-area-inset-left))] max-md:pl-0 pr-[max(0.75rem,env(safe-area-inset-right))] max-md:pr-0"
      style={{ background: 'var(--overlay-scrim)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Ayarlar ve Optimizasyon"
        className="sheet-spring relative flex flex-col w-full max-w-[940px] max-h-[90dvh] max-md:max-h-[92dvh] max-md:h-[92dvh] rounded-lg max-md:rounded-t-3xl max-md:rounded-b-none border border-[var(--border-strong)] max-md:border-x-0 max-md:border-b-0 bg-[var(--panel-bg)] shadow-2xl overflow-hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="md:hidden flex justify-center pt-2 pb-0.5 shrink-0">
          <span className="w-10 h-1 rounded-full bg-[var(--border-strong)]" aria-hidden="true" />
        </div>
        {/* Single-row Header */}
        <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2 border-b border-[var(--border)] shrink-0">
          <h2 className="min-w-0 flex-1 font-display text-[15px] sm:text-[17px] font-bold tracking-wide text-[var(--primary)] whitespace-nowrap truncate">
            AYARLAR &amp; OPTİMİZASYON
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 min-w-[40px] min-h-[40px] max-md:min-w-[44px] max-md:min-h-[44px] flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--negative)] cursor-pointer transition-colors shrink-0 touch-manipulation"
            aria-label="Kapat"
          >
            <X size={18} />
          </button>
        </div>

        {/* Dedicated block scroll container with dynamic bottom footer clearance */}
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-4 pt-4"
          style={{ paddingBottom: `${footerHeightPx + 20}px` }}
        >
          <div ref={topSentinelRef} className="h-px w-full" aria-hidden="true" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Core Params */}
          <section className="space-y-3">
            <div className="flex items-center justify-between pb-1.5 border-b border-[var(--border)]">
              <h3 className="text-[12px] font-bold text-[var(--text-main)]">Temel Parametreler</h3>
              <button
                type="button"
                onClick={() => setDraft((p) => ({ ...p, soundEnabled: !p.soundEnabled }))}
                className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--primary)] cursor-pointer"
              >
                {draft.soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
                <span>{draft.soundEnabled ? 'Ses Açık' : 'Ses Kapalı'}</span>
              </button>
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <label htmlFor="modal-confluence" className="text-[var(--text-secondary)]">
                  Min. Uyum Skoru (1-10)
                </label>
                <span className="font-mono-tabular font-bold text-[var(--primary)]">
                  {draft.confluenceThreshold}
                </span>
              </div>
              <input
                id="modal-confluence"
                type="range"
                min={1}
                max={10}
                step={1}
                value={draft.confluenceThreshold}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, confluenceThreshold: parseInt(e.target.value, 10) || 3 }))
                }
                className="term-range w-full"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="modal-rsi" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  RSI Periyodu
                </label>
                <input
                  id="modal-rsi"
                  type="number"
                  min={2}
                  max={100}
                  value={draft.params.rsiPeriod}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      params: { ...p.params, rsiPeriod: Math.max(2, parseInt(e.target.value, 10) || 14) },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>

              <div>
                <label htmlFor="modal-atr" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  ATR Periyodu
                </label>
                <input
                  id="modal-atr"
                  type="number"
                  min={2}
                  max={100}
                  value={draft.params.atrPeriod}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      params: { ...p.params, atrPeriod: Math.max(2, parseInt(e.target.value, 10) || 14) },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>

              <div>
                <label htmlFor="modal-wall" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Duvar Tespiti (BTC Miktarı)
                </label>
                <input
                  id="modal-wall"
                  type="number"
                  min={1}
                  step={1}
                  value={draft.params.wallBtc}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      params: { ...p.params, wallBtc: Math.max(1, parseFloat(e.target.value) || 20) },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>

              <div>
                <label htmlFor="modal-rr" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Risk/Ödül Oranı (R/R)
                </label>
                <input
                  id="modal-rr"
                  type="number"
                  min={0.5}
                  max={10}
                  step={0.1}
                  value={draft.params.rrRatio}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      params: { ...p.params, rrRatio: Math.max(0.5, parseFloat(e.target.value) || 1.5) },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>

              <div>
                <label htmlFor="modal-max-active" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Maks. Aktif (Aynı Yön)
                </label>
                <input
                  id="modal-max-active"
                  type="number"
                  min={1}
                  max={10}
                  step={1}
                  value={draft.params.maxActivePerDirection}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      params: {
                        ...p.params,
                        maxActivePerDirection: Math.max(1, parseInt(e.target.value, 10) || 1),
                      },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>

              <div>
                <label htmlFor="modal-min-dist" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Min. Mesafe (ATR)
                </label>
                <input
                  id="modal-min-dist"
                  type="number"
                  min={0}
                  max={10}
                  step={0.1}
                  value={draft.params.minSignalDistanceAtr}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      params: {
                        ...p.params,
                        minSignalDistanceAtr: Math.max(0, parseFloat(e.target.value) || 0),
                      },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 pt-1 text-[11px] text-[var(--text-main)] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.trendRegimeFilter}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, trendRegimeFilter: e.target.checked }))
                }
                className="accent-[var(--primary)] cursor-pointer"
              />
              <span>Trend Rejim Filtresi (ADX ≥ 28 karşı-trend +2 puan ister)</span>
            </label>

            <label className="flex items-center gap-2 text-[11px] text-[var(--text-main)] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.candleCloseConfirm}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, candleCloseConfirm: e.target.checked }))
                }
                className="accent-[var(--primary)] cursor-pointer"
              />
              <span className="flex-1">
                Mum Kapanışı Teyit Sistemi (Sinyali mum kapanışında doğrula)
                {confirmationStats &&
                  confirmationStats.confirmed + confirmationStats.rejected > 0 && (
                    <span className="ml-1.5 font-mono-tabular text-[10px] text-[var(--text-secondary)]">
                      ({confirmationStats.confirmed} onay / {confirmationStats.rejected} ret)
                    </span>
                  )}
              </span>
            </label>

            <label className="flex items-center gap-2 text-[11px] text-[var(--text-main)] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.spoofDetectorEnabled}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, spoofDetectorEnabled: e.target.checked }))
                }
                className="accent-[var(--primary)] cursor-pointer"
              />
              <span>Spoof Detector (Gerçek trade/duvar karşılaştırmalı sahte emir tespiti)</span>
            </label>

            <label className="flex items-center gap-2 text-[11px] text-[var(--text-main)] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.cusumDriftEnabled}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, cusumDriftEnabled: e.target.checked }))
                }
                className="accent-[var(--primary)] cursor-pointer"
              />
              <span>CUSUM Drift Detector (R-çarpanı istatistiksel sapma alarmı)</span>
            </label>

            <label className="flex items-center gap-2 text-[11px] text-[var(--text-main)] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.anomalyScannerEnabled}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, anomalyScannerEnabled: e.target.checked }))
                }
                className="accent-[var(--primary)] cursor-pointer"
              />
              <span>Piyasa Manipülasyon / Anomali Tarayıcı (Hacim, Şok, Wash, Stop-Hunt)</span>
            </label>
          </section>

          {/* Cooldowns */}
          <section className="space-y-3">
            <div className="pb-1.5 border-b border-[var(--border)]">
              <h3 className="text-[12px] font-bold text-[var(--text-main)]">Cooldown Ayarları</h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="cd-signal" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Genel Sinyal Cooldown (ms)
                </label>
                <input
                  id="cd-signal"
                  type="number"
                  min={0}
                  step={100}
                  value={draft.cooldowns.signalMs}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      cooldowns: { ...p.cooldowns, signalMs: Math.max(0, parseInt(e.target.value, 10) || 0) },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>

              <div>
                <label htmlFor="cd-dir" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Aynı Yön Cooldown (ms)
                </label>
                <input
                  id="cd-dir"
                  type="number"
                  min={0}
                  step={100}
                  value={draft.cooldowns.sameDirectionMs}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      cooldowns: {
                        ...p.cooldowns,
                        sameDirectionMs: Math.max(0, parseInt(e.target.value, 10) || 0),
                      },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>

              <div>
                <label htmlFor="cd-opp" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Ters Yön Cooldown (ms)
                </label>
                <input
                  id="cd-opp"
                  type="number"
                  min={0}
                  step={500}
                  value={draft.cooldowns.oppositeDirectionMs}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      cooldowns: {
                        ...p.cooldowns,
                        oppositeDirectionMs: Math.max(0, parseInt(e.target.value, 10) || 0),
                      },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>

              <div>
                <label htmlFor="cd-hys" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Ters Yön Histerezis (+Puan)
                </label>
                <input
                  id="cd-hys"
                  type="number"
                  min={0}
                  max={8}
                  step={1}
                  value={draft.cooldowns.reverseHysteresisPoints}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      cooldowns: {
                        ...p.cooldowns,
                        reverseHysteresisPoints: Math.max(
                          0,
                          Math.min(8, parseInt(e.target.value, 10) || 0)
                        ),
                      },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>

              <div>
                <label htmlFor="cd-proposal" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Proposal Timeout (ms)
                </label>
                <input
                  id="cd-proposal"
                  type="number"
                  min={500}
                  step={100}
                  value={draft.cooldowns.proposalTimeoutMs}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      cooldowns: {
                        ...p.cooldowns,
                        proposalTimeoutMs: Math.max(500, parseInt(e.target.value, 10) || 4000),
                      },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>

              <div>
                <label htmlFor="cd-strat" className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Strateji Teklif Cooldown (ms)
                </label>
                <input
                  id="cd-strat"
                  type="number"
                  min={0}
                  step={100}
                  value={draft.cooldowns.strategyProposalMs}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      cooldowns: {
                        ...p.cooldowns,
                        strategyProposalMs: Math.max(0, parseInt(e.target.value, 10) || 0),
                      },
                    }))
                  }
                  className="term-input w-full"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border)] space-y-2">
              <label className="flex items-center gap-2 text-[11px] font-semibold text-[var(--text-main)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.breakevenTrailing.enabled}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      breakevenTrailing: { ...p.breakevenTrailing, enabled: e.target.checked },
                    }))
                  }
                  className="accent-[var(--primary)] cursor-pointer"
                />
                <span>Otomatik Breakeven &amp; Trailing Stop</span>
              </label>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="bt-be-r" className="block text-[10px] text-[var(--text-secondary)] mb-1">
                    BE Eşik (R)
                  </label>
                  <input
                    id="bt-be-r"
                    type="number"
                    min={0.2}
                    max={5}
                    step={0.1}
                    disabled={!draft.breakevenTrailing.enabled}
                    value={draft.breakevenTrailing.beAtR}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        breakevenTrailing: {
                          ...p.breakevenTrailing,
                          beAtR: Math.max(0.2, parseFloat(e.target.value) || 0.8),
                        },
                      }))
                    }
                    className="term-input w-full"
                  />
                </div>
                <div>
                  <label htmlFor="bt-trail-after" className="block text-[10px] text-[var(--text-secondary)] mb-1">
                    Trail Başlangıç (R)
                  </label>
                  <input
                    id="bt-trail-after"
                    type="number"
                    min={0.5}
                    max={10}
                    step={0.1}
                    disabled={!draft.breakevenTrailing.enabled}
                    value={draft.breakevenTrailing.trailAfterR}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        breakevenTrailing: {
                          ...p.breakevenTrailing,
                          trailAfterR: Math.max(0.5, parseFloat(e.target.value) || 1.5),
                        },
                      }))
                    }
                    className="term-input w-full"
                  />
                </div>
                <div>
                  <label htmlFor="bt-trail-to" className="block text-[10px] text-[var(--text-secondary)] mb-1">
                    Trail Kilit (R)
                  </label>
                  <input
                    id="bt-trail-to"
                    type="number"
                    min={0.1}
                    max={8}
                    step={0.1}
                    disabled={!draft.breakevenTrailing.enabled}
                    value={draft.breakevenTrailing.trailToR}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        breakevenTrailing: {
                          ...p.breakevenTrailing,
                          trailToR: Math.max(0.1, parseFloat(e.target.value) || 0.5),
                        },
                      }))
                    }
                    className="term-input w-full"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Active Strategies — full width */}
          <section className="md:col-span-2 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[var(--border)]">
              <h3 className="text-[12px] font-bold text-[var(--text-main)]">
                Aktif Stratejiler ({ALL_STRATEGY_KEYS.length} Kantitatif Motor)
              </h3>
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => handleBulkStrategies('all')} className="term-btn py-0.5 px-2 text-[10px]">
                  Tümünü Aç
                </button>
                <button type="button" onClick={() => handleBulkStrategies('defaults')} className="term-btn py-0.5 px-2 text-[10px]">
                  Varsayılan
                </button>
                <button type="button" onClick={() => handleBulkStrategies('none')} className="term-btn py-0.5 px-2 text-[10px]">
                  Kapat
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-3">
              {CATEGORIES.map((cat) => (
                <div key={cat} className="space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    {cat}
                  </div>
                  {STRATEGY_METADATA.filter((s) => s.category === cat).map((strat) => {
                    const checked = Boolean(draft.activeStrategies[strat.key]);
                    const attr = attrMap.get(strat.key);
                    return (
                      <label
                        key={strat.key}
                        className="flex items-start gap-2 p-1.5 rounded border border-transparent hover:border-[var(--border)] hover:bg-[var(--hover-bg)] cursor-pointer transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const val = e.target.checked;
                            setDraft((p) => ({
                              ...p,
                              activeStrategies: { ...p.activeStrategies, [strat.key]: val },
                            }));
                            onToggleStrategyLive(strat.key, val);
                          }}
                          className="mt-0.5 accent-[var(--primary)] cursor-pointer shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-[var(--text-main)] truncate">
                              {strat.displayName}
                            </span>
                            <span
                              className="text-[10px] font-mono-tabular text-[var(--text-muted)] shrink-0"
                              title={
                                attr && attr.closed > 0
                                  ? `R-bazlı: ${attr.wins}W / ${attr.losses}L · Ort. ${attr.avgR >= 0 ? '+' : ''}${attr.avgR.toFixed(2)}R`
                                  : undefined
                              }
                            >
                              +{strat.defaultWeight}p
                              {attr && attr.wins + attr.losses > 0 && ` · %${attr.winRate.toFixed(0)}`}
                            </span>
                          </div>
                          <p className="text-[10px] text-[var(--text-secondary)] leading-snug">
                            {strat.shortDesc}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              ))}
            </div>
          </section>

          {/* Signal History & Quantitative Performance */}
          <section className="md:col-span-2 space-y-3 pt-2 border-t border-[var(--border)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[12px] font-bold text-[var(--text-main)]">
                Sinyal Geçmişi ve Kantitatif Analiz
              </h3>
              <div className="flex items-center gap-2">
                {confirmClearSignals ? (
                  <>
                    <span className="text-[11px] text-[var(--negative)]">Emin misiniz?</span>
                    <button
                      type="button"
                      onClick={() => {
                        onClearSignals();
                        setConfirmClearSignals(false);
                      }}
                      className="term-btn term-btn-danger py-0.5 px-2 text-[10px]"
                    >
                      Evet, Sil
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearSignals(false)}
                      className="term-btn py-0.5 px-2 text-[10px]"
                    >
                      İptal
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={signals.length === 0}
                    onClick={() => setConfirmClearSignals(true)}
                    className="term-btn term-btn-danger py-0.5 px-2 text-[10px]"
                  >
                    <Trash2 size={11} />
                    Tüm Sinyalleri Sil
                  </button>
                )}
              </div>
            </div>

            {/* IndexedDB Persistent Storage Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)] font-mono-tabular text-[11px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-main)]">
                  <Database
                    size={12}
                    style={{
                      color: storageStats?.available ? 'var(--positive)' : 'var(--text-muted)',
                    }}
                  />
                  {storageStats
                    ? storageStats.available
                      ? `IndexedDB · ${storageStats.dbName}`
                      : 'Devre dışı (RAM)'
                    : 'Depolama okunuyor...'}
                </span>
                {storageStats?.available && (
                  <>
                    <span className="text-[var(--text-secondary)]">
                      Sinyal:{' '}
                      <strong className="text-[var(--text-main)]">{storageStats.signalCount}</strong>
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      Bildirim:{' '}
                      <strong className="text-[var(--text-main)]">
                        {storageStats.notificationCount}
                      </strong>
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      Log:{' '}
                      <strong className="text-[var(--text-main)]">{storageStats.logCount}</strong>
                    </span>
                    {storageStats.estimatedUsageBytes !== null && (
                      <span className="text-[var(--text-muted)]">
                        {(storageStats.estimatedUsageBytes / (1024 * 1024)).toFixed(2)} MB
                      </span>
                    )}
                  </>
                )}
              </div>
              <button
                type="button"
                disabled={exporting || !onExportBackup || !storageStats?.available}
                onClick={() => {
                  if (!onExportBackup) return;
                  setExporting(true);
                  Promise.resolve(onExportBackup()).finally(() => setExporting(false));
                }}
                className="term-btn py-0.5 px-2 text-[10px] shrink-0"
              >
                <Download size={11} />
                {exporting ? 'Aktarılıyor...' : 'JSON Yedek'}
              </button>
            </div>

            {/* Quant Stats Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-x-4 gap-y-2 py-2.5 px-3 rounded border border-[var(--border)] bg-[var(--panel-elevated)] font-mono-tabular">
              <div>
                <div className="text-[10px] text-[var(--text-secondary)]">Toplam / Aktif</div>
                <div className="text-[13px] font-bold text-[var(--text-main)]">
                  {stats.total} <span className="text-[var(--primary)]">({stats.active})</span>
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  Sonuç (TP / SL / Kap.)
                </div>
                <div className="text-[13px] font-bold">
                  <span style={{ color: 'var(--positive)' }}>{stats.tp}</span>
                  <span className="text-[var(--text-muted)]"> / </span>
                  <span style={{ color: 'var(--negative)' }}>{stats.sl}</span>
                  <span className="text-[var(--text-muted)]"> / </span>
                  <span className="text-[var(--text-secondary)]">
                    {Math.max(0, stats.closed - stats.tp - stats.sl)}
                  </span>
                </div>
              </div>
              <div
                title={`R-bazlı: ${stats.winCount} kazanç (R>0) / ${stats.lossCount} kayıp (R<0)${stats.flatCount > 0 ? ` / ${stats.flatCount} sıfır (0R)` : ''} · Yalnız TP/(TP+SL): %${stats.tpSlWinRate.toFixed(1)}`}
              >
                <div className="text-[10px] text-[var(--text-secondary)]">Kazanma (R Bazlı)</div>
                <div className="text-[13px] font-bold text-[var(--primary)]">
                  {stats.winCount + stats.lossCount > 0 ? `%${stats.winRate.toFixed(1)}` : 'N/A'}
                  {stats.tp + stats.sl > 0 && stats.closed > stats.tp + stats.sl && (
                    <span className="text-[10px] font-normal text-[var(--text-muted)] ml-1">
                      (TP %{stats.tpSlWinRate.toFixed(0)})
                    </span>
                  )}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-secondary)]">Profit Factor</div>
                <div className="text-[13px] font-bold text-[var(--text-main)]">
                  {stats.profitFactor === null
                    ? 'N/A'
                    : stats.profitFactor === Infinity
                      ? '∞'
                      : stats.profitFactor.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-secondary)]">Expectancy (R)</div>
                <div
                  className="text-[13px] font-bold"
                  style={{
                    color:
                      stats.expectancyR > 0
                        ? 'var(--positive)'
                        : stats.expectancyR < 0
                          ? 'var(--negative)'
                          : 'var(--text-main)',
                  }}
                >
                  {stats.closed > 0 ? `${stats.expectancyR >= 0 ? '+' : ''}${stats.expectancyR.toFixed(2)}R` : 'N/A'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-secondary)]">Küm. PnL / Max DD</div>
                <div className="text-[13px] font-bold">
                  <span
                    style={{
                      color: stats.cumulativePnlPct >= 0 ? 'var(--positive)' : 'var(--negative)',
                    }}
                  >
                    {formatPercent(stats.cumulativePnlPct)}
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)] ml-1">
                    (-{stats.maxDrawdownPct.toFixed(2)}%)
                  </span>
                </div>
              </div>
            </div>

            {/* Live CUSUM Drift Readout */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded border border-[var(--border)] bg-[var(--input-bg)] font-mono-tabular text-[11px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-[var(--text-secondary)]">
                  CUSUM Drift:{' '}
                  <strong
                    style={{
                      color:
                        stats.cusum.status === 'negative_drift'
                          ? 'var(--negative)'
                          : stats.cusum.status === 'positive_drift'
                            ? 'var(--positive)'
                            : stats.cusum.status === 'stable'
                              ? 'var(--primary)'
                              : 'var(--text-muted)',
                    }}
                  >
                    {stats.cusum.status === 'negative_drift'
                      ? 'Negatif Sapma'
                      : stats.cusum.status === 'positive_drift'
                        ? 'Pozitif Rejim'
                        : stats.cusum.status === 'stable'
                          ? 'Stabil'
                          : `Yetersiz Veri (${stats.cusum.sampleSize}/${stats.cusum.minSamples})`}
                  </strong>
                </span>
                {stats.cusum.status !== 'insufficient' && (
                  <>
                    <span className="text-[var(--text-secondary)]">
                      C⁺/C⁻:{' '}
                      <strong className="text-[var(--text-main)]">
                        {stats.cusum.cPlus.toFixed(2)} / {stats.cusum.cMinus.toFixed(2)}
                      </strong>{' '}
                      <span className="text-[var(--text-muted)]">
                        (H:{stats.cusum.thresholdH.toFixed(2)}R)
                      </span>
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      Taban→Son:{' '}
                      <strong className="text-[var(--text-main)]">
                        {stats.cusum.baselineMeanR >= 0 ? '+' : ''}
                        {stats.cusum.baselineMeanR.toFixed(2)}R →{' '}
                        {stats.cusum.recentMeanR >= 0 ? '+' : ''}
                        {stats.cusum.recentMeanR.toFixed(2)}R
                      </strong>
                    </span>
                  </>
                )}
              </div>
              {stats.cusum.driftEvents > 0 && (
                <span className="text-[10px] text-[var(--neutral)]">
                  {stats.cusum.driftEvents} sapma olayı
                </span>
              )}
            </div>

            {stats.tagAttributions.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 rounded border border-[var(--border)] bg-[var(--panel-elevated)] font-mono-tabular text-[10px]">
                <span className="text-[var(--text-secondary)] font-semibold">Etiket Atıfı (R):</span>
                {stats.tagAttributions.map((ta) => (
                  <span key={ta.tag} className="whitespace-nowrap">
                    <span className="text-[var(--primary)]">#{ta.tag}</span>{' '}
                    <span className="text-[var(--text-muted)]">
                      {ta.total}
                      {ta.wins + ta.losses > 0 ? ` · %${ta.winRate.toFixed(0)}` : ''}
                    </span>
                    {ta.closed > 0 && (
                      <strong
                        className="ml-1"
                        style={{
                          color:
                            ta.avgR > 0
                              ? 'var(--positive)'
                              : ta.avgR < 0
                                ? 'var(--negative)'
                                : 'var(--text-secondary)',
                        }}
                      >
                        {ta.avgR >= 0 ? '+' : ''}
                        {ta.avgR.toFixed(2)}R
                      </strong>
                    )}
                  </span>
                ))}
              </div>
            )}

            {/* Table */}
            <div className="max-h-[260px] overflow-auto rounded border border-[var(--border)]">
              <table className="w-full border-collapse text-[11px] font-mono-tabular">
                <thead className="sticky top-0 bg-[var(--panel-elevated)] border-b border-[var(--border)] text-[var(--text-secondary)]">
                  <tr>
                    <th className="py-2 px-2.5 text-left font-semibold">Zaman</th>
                    <th className="py-2 px-2.5 text-left font-semibold">Sembol</th>
                    <th className="py-2 px-2.5 text-left font-semibold">Tip</th>
                    <th className="py-2 px-2.5 text-right font-semibold">Fiyat</th>
                    <th className="py-2 px-2.5 text-right font-semibold">TP</th>
                    <th className="py-2 px-2.5 text-right font-semibold">SL</th>
                    <th className="py-2 px-2.5 text-right font-semibold">Skor</th>
                    <th className="py-2 px-2.5 text-left font-semibold">Durum</th>
                    <th className="py-2 px-2.5 text-right font-semibold">PnL / İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {signals.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-6 text-center text-[var(--text-secondary)] font-sans">
                        Henüz kayıtlı sinyal yok. Sistemi başlatın ve strateji uyumunu izleyin.
                      </td>
                    </tr>
                  ) : (
                    signals.map((s) => {
                      const rowBg =
                        s.status === 'tp'
                          ? 'bg-[var(--positive-soft)]'
                          : s.status === 'sl'
                            ? 'bg-[var(--negative-soft)]'
                            : s.direction === 'buy'
                              ? 'bg-[var(--positive-soft)]/40'
                              : 'bg-[var(--negative-soft)]/40';
                      return (
                        <tr key={s.id} className={`border-b border-[var(--border)] ${rowBg}`}>
                          <td className="py-1.5 px-2.5 whitespace-nowrap">{formatTime(s.timestamp)}</td>
                          <td className="py-1.5 px-2.5 font-semibold whitespace-nowrap">
                            <div>{s.symbol}</div>
                            {((s.tags && s.tags.length > 0) || s.note) && (
                              <div
                                className="text-[9px] font-normal text-[var(--primary)] truncate max-w-[110px]"
                                title={[
                                  s.tags?.map((t) => `#${t}`).join(' '),
                                  s.note,
                                ]
                                  .filter(Boolean)
                                  .join(' — ')}
                              >
                                {s.tags && s.tags.length > 0
                                  ? s.tags.map((t) => `#${t}`).join(' ')
                                  : s.note}
                              </div>
                            )}
                          </td>
                          <td
                            className="py-1.5 px-2.5 font-bold whitespace-nowrap"
                            style={{ color: s.direction === 'buy' ? 'var(--positive)' : 'var(--negative)' }}
                          >
                            {s.direction === 'buy' ? 'AL' : 'SAT'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right whitespace-nowrap">{formatPrice(s.price)}</td>
                          <td className="py-1.5 px-2.5 text-right whitespace-nowrap text-[var(--positive)]">
                            {formatPrice(s.tp)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right whitespace-nowrap text-[var(--negative)]">
                            {formatPrice(s.sl)}
                          </td>
                          <td
                            className="py-1.5 px-2.5 text-right whitespace-nowrap font-bold"
                            title={
                              s.reasonsDetail && s.reasonsDetail.length > 0
                                ? s.reasonsDetail.map((r) => `${r.displayName} +${r.score}`).join(' · ')
                                : s.reason
                            }
                          >
                            {s.score}
                          </td>
                          <td className="py-1.5 px-2.5 whitespace-nowrap font-semibold uppercase">
                            {s.status}
                          </td>
                          <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                            {s.status === 'active' ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => onManualMarkSignal(s.id, 'tp')}
                                  className="px-1.5 py-0.5 text-[9px] rounded border border-[var(--positive)] text-[var(--positive)] hover:bg-[var(--positive)] hover:text-white cursor-pointer"
                                >
                                  TP
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onManualMarkSignal(s.id, 'sl')}
                                  className="px-1.5 py-0.5 text-[9px] rounded border border-[var(--negative)] text-[var(--negative)] hover:bg-[var(--negative)] hover:text-white cursor-pointer"
                                >
                                  SL
                                </button>
                              </div>
                            ) : (
                              <span
                                style={{
                                  color:
                                    (s.realizedPct ?? 0) >= 0 ? 'var(--positive)' : 'var(--negative)',
                                }}
                              >
                                {formatPercent(s.realizedPct)} ({(s.realizedR ?? 0).toFixed(2)}R)
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
          </div>
          <div ref={bottomSentinelRef} className="h-4 w-full" aria-hidden="true" />
        </div>

        {/* Auto-hiding Footer + Stats bar (observed via IntersectionObserver) */}
        <div
          ref={footerRef}
          aria-hidden={!effectiveFooterVisible}
          className={`absolute inset-x-0 bottom-0 z-10 border-t border-[var(--border-strong)] bg-[var(--panel-elevated)]/95 backdrop-blur-md transition-all duration-200 ease-out ${
            effectiveFooterVisible
              ? 'translate-y-0 opacity-100 pointer-events-auto'
              : 'translate-y-full opacity-0 pointer-events-none'
          }`}
        >
          {/* Stats strip moved above footer actions */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 sm:px-4 py-1.5 border-b border-[var(--border)] bg-[var(--input-bg)]/70 text-[10px] sm:text-[11px] font-mono-tabular text-[var(--text-secondary)]">
            <span className="whitespace-nowrap">
              <strong className="text-[var(--primary)]">
                {activeCount}/{ALL_STRATEGY_KEYS.length}
              </strong>{' '}
              strateji aktif
            </span>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <span className="whitespace-nowrap">
                Sinyal:{' '}
                <strong className="text-[var(--text-main)]">{stats.total}</strong>{' '}
                <span className="text-[var(--primary)]">({stats.active})</span>
              </span>
              <span className="whitespace-nowrap">
                WR:{' '}
                <strong className="text-[var(--primary)]">
                  {stats.winCount + stats.lossCount > 0 ? `%${stats.winRate.toFixed(1)}` : 'N/A'}
                </strong>
              </span>
              <span className="whitespace-nowrap">
                Exp:{' '}
                <strong
                  style={{
                    color:
                      stats.expectancyR > 0
                        ? 'var(--positive)'
                        : stats.expectancyR < 0
                          ? 'var(--negative)'
                          : 'var(--text-main)',
                  }}
                >
                  {stats.closed > 0
                    ? `${stats.expectancyR >= 0 ? '+' : ''}${stats.expectancyR.toFixed(2)}R`
                    : 'N/A'}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 pt-2.5 pb-[max(0.65rem,env(safe-area-inset-bottom))]">
            <div>
              {confirmResetAll ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-[var(--negative)]">
                    Tüm ayar ve sinyaller silinecek!
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onResetAll();
                      setConfirmResetAll(false);
                      onClose();
                    }}
                    className="term-btn term-btn-danger"
                  >
                    Sıfırla
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetAll(false)}
                    className="term-btn"
                  >
                    Vazgeç
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmResetAll(true)}
                  className="term-btn term-btn-danger"
                >
                  <RotateCcw size={12} />
                  AYARLARI SIFIRLA
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button type="button" onClick={onClose} className="term-btn">
                Kapat
              </button>
              <button
                type="button"
                onClick={() => {
                  onSaveSettings(draft);
                  onClose();
                }}
                className="term-btn term-btn-success"
              >
                <Save size={12} />
                AYARLARI KAYDET
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
