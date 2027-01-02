import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Square,
  Sun,
  Moon,
  Volume2,
  VolumeX,
  Trash2,
  X,
  Activity,
  Clock,
  BarChart3,
  ShieldAlert,
} from 'lucide-react';
import {
  TIMEFRAMES,
  type EngineSnapshot,
  type ThemeMode,
  type Timeframe,
} from '../types/trading';
import { formatCompactNumber, formatPercent, formatPrice } from '../lib/formatters';

export type CommandSheetTab = 'symbol' | 'time' | 'market' | 'risk';

interface CommandBottomSheetProps {
  open: boolean;
  onClose: () => void;
  snapshot: EngineSnapshot;
  effectiveTheme: ThemeMode;
  symbolList: string[];
  customSymbolInput: string;
  onCustomSymbolInputChange: (value: string) => void;
  onCustomSymbolSubmit: (e: React.FormEvent) => void;
  onChangeSymbol: (symbol: string) => void;
  onChangeTimeframe: (tf: Timeframe) => void;
  onToggleTheme: () => void;
  onToggleSound: () => void;
  onStart: () => void;
  onStop: () => void;
  onClearChartMarkers: () => void;
  tickColor: string;
}

type SnapPoint = 'half' | 'full';

const TABS: { key: CommandSheetTab; label: string; Icon: typeof Activity }[] = [
  { key: 'symbol', label: 'Sembol', Icon: Activity },
  { key: 'time', label: 'Zaman', Icon: Clock },
  { key: 'market', label: 'Piyasa', Icon: BarChart3 },
  { key: 'risk', label: 'Risk', Icon: ShieldAlert },
];

export function CommandBottomSheet({
  open,
  onClose,
  snapshot,
  effectiveTheme,
  symbolList,
  customSymbolInput,
  onCustomSymbolInputChange,
  onCustomSymbolSubmit,
  onChangeSymbol,
  onChangeTimeframe,
  onToggleTheme,
  onToggleSound,
  onStart,
  onStop,
  onClearChartMarkers,
  tickColor,
}: CommandBottomSheetProps) {
  const [activeTab, setActiveTab] = useState<CommandSheetTab>('symbol');
  const [snap, setSnap] = useState<SnapPoint>('half');
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const dragStartYRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setDragOffsetPx(0);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const { marketData, indicators, orderFlow, confluence, stats, anomalyReport, recentSpoofs } = snapshot;
  const buyChargeRatio = Math.min(1, confluence.buyScore / Math.max(1, confluence.buyThreshold));
  const sellChargeRatio = Math.min(1, confluence.sellScore / Math.max(1, confluence.sellThreshold));

  const connectionColor =
    snapshot.connectionStatus === 'online'
      ? 'var(--positive)'
      : snapshot.connectionStatus === 'connecting' || snapshot.connectionStatus === 'reconnecting'
        ? 'var(--neutral)'
        : 'var(--negative)';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const dy = e.clientY - dragStartYRef.current;
    // Allow slight upward pull resistance even when full; full downward pull
    setDragOffsetPx(dy < 0 && snap === 'full' ? dy * 0.2 : dy);
  };

  const handlePointerUp = () => {
    if (dragStartYRef.current === null) return;
    const dy = dragOffsetPx;
    dragStartYRef.current = null;
    setDragOffsetPx(0);

    if (Math.abs(dy) < 8) {
      // Tap on drag handle toggles snap point
      setSnap((prev) => (prev === 'half' ? 'full' : 'half'));
      return;
    }

    if (dy < -65) {
      setSnap('full');
    } else if (dy > 95) {
      if (snap === 'full') {
        setSnap('half');
      } else {
        onClose();
      }
    }
  };

  const baseHeightVh = snap === 'full' ? 88 : 54;
  const translateStyle =
    dragOffsetPx !== 0 ? `translateY(${Math.max(-30, dragOffsetPx)}px)` : undefined;

  const quickMetrics = [
    {
      label: 'Fiyat',
      value: marketData.price > 0 ? formatPrice(marketData.price) : '-',
      color: tickColor,
    },
    {
      label: '24s',
      value: marketData.price > 0 ? formatPercent(marketData.change24h) : '-',
      color: marketData.change24h >= 0 ? 'var(--positive)' : 'var(--negative)',
    },
    {
      label: 'RSI',
      value: indicators.rsiLast !== null ? indicators.rsiLast.toFixed(1) : '-',
      color:
        indicators.rsiLast !== null
          ? indicators.rsiLast >= 70
            ? 'var(--negative)'
            : indicators.rsiLast <= 30
              ? 'var(--positive)'
              : 'var(--text-main)'
          : undefined,
    },
    {
      label: 'Delta 5s',
      value: `${orderFlow.delta5s >= 0 ? '+' : ''}${formatCompactNumber(orderFlow.delta5s)}`,
      color: orderFlow.delta5s >= 0 ? 'var(--positive)' : 'var(--negative)',
    },
    {
      label: 'ADX',
      value:
        indicators.adx.adxLast !== null
          ? `${indicators.adx.adxLast.toFixed(1)} ${
              indicators.superTrendLast?.direction === 1 ? '▲' : '▼'
            }`
          : '-',
      color:
        indicators.superTrendLast?.direction === 1
          ? 'var(--positive)'
          : indicators.superTrendLast?.direction === -1
            ? 'var(--negative)'
            : undefined,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[2100] md:hidden flex items-end"
      role="dialog"
      aria-modal="true"
      aria-label="Komuta paneli"
    >
      {/* Semi-transparent scrim */}
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"
        onClick={onClose}
      />

      {/* Bottom Sheet */}
      <section
        className="relative w-full flex flex-col rounded-t-2xl border-t border-x border-[var(--border-strong)] bg-[var(--panel-bg)] shadow-2xl overflow-hidden transition-[height] duration-200 ease-out"
        style={{
          height: `${baseHeightVh}dvh`,
          transform: translateStyle,
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        {/* Drag handle header */}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="flex flex-col items-center pt-2 pb-1.5 px-3 shrink-0 cursor-grab active:cursor-grabbing select-none touch-none"
        >
          <span
            className="w-10 h-1 rounded-full bg-[var(--border-strong)]"
            aria-hidden="true"
          />
          <div className="w-full flex items-center justify-between gap-2 mt-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  snapshot.connectionStatus === 'online' ? 'anim-live-dot' : ''
                }`}
                style={{ backgroundColor: connectionColor }}
              />
              <span className="font-display text-[15px] font-bold tracking-wider text-[var(--primary)] truncate">
                KOMUTA · {snapshot.currentSymbol}
              </span>
              <span className="text-[10px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                {snapshot.currentTimeframe}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setSnap((prev) => (prev === 'half' ? 'full' : 'half'))}
                className="px-2 py-1 min-h-[36px] text-[10px] font-mono-tabular rounded border border-[var(--border)] bg-[var(--panel-elevated)] text-[var(--text-secondary)] cursor-pointer touch-manipulation"
                aria-label={snap === 'full' ? 'Yarı ekrana küçült' : 'Tam yüksekliğe genişlet'}
              >
                {snap === 'full' ? 'Küçült' : 'Genişlet'}
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={onClose}
                className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer touch-manipulation"
                aria-label="Komuta panelini kapat"
              >
                <X size={18} />
              </button>
            </div>
          </div>
        </div>

        {/* Horizontal quick-glance metric chips */}
        <div className="flex items-center gap-1.5 px-3 pb-2 overflow-x-auto no-scrollbar shrink-0">
          {quickMetrics.map((m) => (
            <div
              key={m.label}
              className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--input-bg)] font-mono-tabular text-[10px]"
            >
              <span className="text-[var(--text-muted)]">{m.label}</span>
              <strong style={{ color: m.color ?? 'var(--text-main)' }}>{m.value}</strong>
            </div>
          ))}
        </div>

        {/* Segmented tabs: Sembol · Zaman · Piyasa · Risk */}
        <div
          className="grid grid-cols-4 gap-1 px-3 py-1.5 border-y border-[var(--border)] bg-[var(--panel-elevated)] shrink-0"
          role="tablist"
          aria-label="Komuta sekmeleri"
        >
          {TABS.map(({ key, label, Icon }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(key)}
                className={`inline-flex items-center justify-center gap-1.5 min-h-[42px] px-2 rounded text-[11px] font-semibold border transition-colors cursor-pointer touch-manipulation ${
                  active
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-main)]'
                }`}
              >
                <Icon size={13} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab content */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 space-y-3">
          {activeTab === 'symbol' && (
            <>
              <div className="space-y-2">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Parite Seçimi
                </label>
                <select
                  value={snapshot.currentSymbol}
                  onChange={(e) => onChangeSymbol(e.target.value)}
                  className="term-input w-full cursor-pointer"
                  aria-label="Sembol seçimi"
                >
                  {symbolList.map((s) => (
                    <option key={s} value={s}>
                      {s.replace('USDT', '/USDT')}
                    </option>
                  ))}
                </select>

                <form onSubmit={onCustomSymbolSubmit} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={customSymbolInput}
                    onChange={(e) => onCustomSymbolInputChange(e.target.value)}
                    placeholder="Özel coin (ör. XRP)"
                    className="term-input flex-1 min-w-0"
                  />
                  <button type="submit" className="term-btn px-4 text-[11px]">
                    Git
                  </button>
                </form>

                {/* Quick tap chips */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {symbolList.slice(0, 8).map((s) => {
                    const selected = s === snapshot.currentSymbol;
                    return (
                      <button
                        key={s}
                        type="button"
                        onClick={() => onChangeSymbol(s)}
                        className={`px-3 min-h-[38px] text-[11px] font-mono-tabular font-semibold rounded border cursor-pointer touch-manipulation transition-colors ${
                          selected
                            ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                            : 'border-[var(--border)] bg-[var(--input-bg)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {s.replace('USDT', '')}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* System controls */}
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  disabled={snapshot.isRunning}
                  onClick={onStart}
                  className="term-btn term-btn-lg term-btn-success w-full text-[11px]"
                >
                  <Play size={13} />
                  SİSTEMİ BAŞLAT
                </button>
                <button
                  type="button"
                  disabled={!snapshot.isRunning}
                  onClick={onStop}
                  className="term-btn term-btn-lg term-btn-danger w-full text-[11px]"
                >
                  <Square size={12} />
                  DURDUR
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="term-btn w-full text-[10px]"
                >
                  {effectiveTheme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
                  {effectiveTheme === 'war' ? 'Çık' : effectiveTheme === 'dark' ? 'Açık' : 'Koyu'}
                </button>
                <button
                  type="button"
                  onClick={onToggleSound}
                  className="term-btn w-full text-[10px]"
                  aria-label={snapshot.settings.soundEnabled ? 'Sesi kapat' : 'Sesi aç'}
                >
                  {snapshot.settings.soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
                  {snapshot.settings.soundEnabled ? 'Ses Açık' : 'Sessiz'}
                </button>
                <button
                  type="button"
                  onClick={onClearChartMarkers}
                  className="term-btn w-full text-[10px]"
                >
                  <Trash2 size={13} />
                  Sil
                </button>
              </div>
            </>
          )}

          {activeTab === 'time' && (
            <div className="space-y-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                  Zaman Aralığı
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {TIMEFRAMES.map((tf) => {
                    const active = tf === snapshot.currentTimeframe;
                    return (
                      <button
                        key={tf}
                        type="button"
                        onClick={() => onChangeTimeframe(tf)}
                        className={`min-h-[48px] rounded border font-mono-tabular text-[13px] font-bold cursor-pointer touch-manipulation transition-colors ${
                          active
                            ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                            : 'border-[var(--border)] bg-[var(--input-bg)] text-[var(--text-main)]'
                        }`}
                      >
                        {tf}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[var(--border)] font-mono-tabular">
                <div className="px-2.5 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)]">
                  <div className="text-[9px] text-[var(--text-muted)] uppercase">Bağlantı</div>
                  <div className="flex items-center gap-1.5 mt-0.5 text-[11px] font-bold">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        snapshot.connectionStatus === 'online' ? 'anim-live-dot' : ''
                      }`}
                      style={{ backgroundColor: connectionColor }}
                    />
                    <span className="truncate">{snapshot.connectionMessage}</span>
                  </div>
                </div>
                <div className="px-2.5 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)]">
                  <div className="text-[9px] text-[var(--text-muted)] uppercase">Kaynak / Mum</div>
                  <div className="mt-0.5 text-[11px] font-bold truncate">
                    {snapshot.feedSource} · {snapshot.candleCount}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'market' && (
            <div className="space-y-3 font-mono-tabular">
              {/* 2-column mobile metric grid */}
              <div className="grid grid-cols-2 gap-2">
                <SheetMetric
                  label="FİYAT"
                  value={marketData.price > 0 ? formatPrice(marketData.price) : '-'}
                  color={tickColor}
                />
                <SheetMetric
                  label="24s DEĞİŞİM"
                  value={marketData.price > 0 ? formatPercent(marketData.change24h) : '-'}
                  color={marketData.change24h >= 0 ? 'var(--positive)' : 'var(--negative)'}
                />
                <SheetMetric
                  label="24s HACİM"
                  value={marketData.volume24h > 0 ? `$${formatCompactNumber(marketData.volume24h)}` : '-'}
                />
                <SheetMetric
                  label="VOLATİLİTE (ATR)"
                  value={indicators.atrLast !== null ? formatPrice(indicators.atrLast) : '-'}
                />
                <SheetMetric
                  label="RSI (Wilder)"
                  value={indicators.rsiLast !== null ? indicators.rsiLast.toFixed(1) : '-'}
                  color={
                    indicators.rsiLast !== null
                      ? indicators.rsiLast >= 70
                        ? 'var(--negative)'
                        : indicators.rsiLast <= 30
                          ? 'var(--positive)'
                          : 'var(--text-main)'
                      : undefined
                  }
                />
                <SheetMetric
                  label="VWAP Z-Skor"
                  value={
                    indicators.vwapZScore !== null
                      ? `${indicators.vwapZScore >= 0 ? '+' : ''}${indicators.vwapZScore.toFixed(2)}σ`
                      : '-'
                  }
                  color={
                    indicators.vwapZScore !== null && Math.abs(indicators.vwapZScore) >= 2
                      ? 'var(--neutral)'
                      : undefined
                  }
                />
                <SheetMetric
                  label="ADX / Trend"
                  value={
                    indicators.adx.adxLast !== null
                      ? `${indicators.adx.adxLast.toFixed(1)} ${
                          indicators.superTrendLast?.direction === 1 ? '▲' : '▼'
                        }`
                      : '-'
                  }
                  color={
                    indicators.superTrendLast?.direction === 1
                      ? 'var(--positive)'
                      : indicators.superTrendLast?.direction === -1
                        ? 'var(--negative)'
                        : undefined
                  }
                />
                <SheetMetric
                  label="CVD / Delta 5s"
                  value={`${orderFlow.delta5s >= 0 ? '+' : ''}${formatCompactNumber(orderFlow.delta5s)}`}
                  color={orderFlow.delta5s >= 0 ? 'var(--positive)' : 'var(--negative)'}
                />
              </div>

              {(anomalyReport || recentSpoofs.length > 0) && (
                <div className="px-2.5 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)] space-y-1 text-[10px]">
                  {anomalyReport && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)]">Anomali Risk Skoru</span>
                      <strong
                        style={{
                          color:
                            anomalyReport.riskScore >= 70
                              ? 'var(--negative)'
                              : anomalyReport.riskScore >= 40
                                ? 'var(--neutral)'
                                : 'var(--positive)',
                        }}
                      >
                        {anomalyReport.riskScore}/100 (
                        {anomalyReport.level === 'critical'
                          ? 'KRİTİK'
                          : anomalyReport.level === 'elevated'
                            ? 'YÜKSEK'
                            : 'NORMAL'}
                        )
                      </strong>
                    </div>
                  )}
                  {recentSpoofs.length > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)]">Son Spoof</span>
                      <strong
                        style={{
                          color:
                            recentSpoofs[0].side === 'bid'
                              ? 'var(--negative)'
                              : 'var(--positive)',
                        }}
                      >
                        {recentSpoofs[0].side === 'bid' ? 'Alış' : 'Satış'} -$
                        {formatCompactNumber(recentSpoofs[0].pulledNotionalUsd)}
                      </strong>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'risk' && (
            <div className="space-y-3 font-mono-tabular">
              {/* Confluence charge meters */}
              <div className="space-y-2.5">
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] gap-2">
                    <span className="text-[var(--positive)] font-bold">
                      ALIM UYUMU ({confluence.buyScore}/{confluence.buyThreshold}
                      {confluence.buyThreshold > confluence.threshold
                        ? ` +${confluence.reverseHysteresisPoints}H`
                        : ''}
                      )
                    </span>
                    <span className="text-[var(--text-muted)] text-[10px]">
                      {confluence.buyCooldownRemainingMs > 0
                        ? `CD ${(confluence.buyCooldownRemainingMs / 1000).toFixed(1)}s`
                        : confluence.buyOppositeCooldownRemainingMs > 0
                          ? `Ters ${(confluence.buyOppositeCooldownRemainingMs / 1000).toFixed(1)}s`
                          : confluence.globalCooldownRemainingMs > 0
                            ? `Genel ${(confluence.globalCooldownRemainingMs / 1000).toFixed(1)}s`
                            : 'Hazır'}
                    </span>
                  </div>
                  <div className="h-2 rounded bg-[var(--border)] overflow-hidden">
                    <div
                      className="h-full origin-left transition-transform duration-150 bg-[var(--positive)]"
                      style={{ transform: `scaleX(${buyChargeRatio})` }}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] gap-2">
                    <span className="text-[var(--negative)] font-bold">
                      SATIM UYUMU ({confluence.sellScore}/{confluence.sellThreshold}
                      {confluence.sellThreshold > confluence.threshold
                        ? ` +${confluence.reverseHysteresisPoints}H`
                        : ''}
                      )
                    </span>
                    <span className="text-[var(--text-muted)] text-[10px]">
                      {confluence.sellCooldownRemainingMs > 0
                        ? `CD ${(confluence.sellCooldownRemainingMs / 1000).toFixed(1)}s`
                        : confluence.sellOppositeCooldownRemainingMs > 0
                          ? `Ters ${(confluence.sellOppositeCooldownRemainingMs / 1000).toFixed(1)}s`
                          : confluence.globalCooldownRemainingMs > 0
                            ? `Genel ${(confluence.globalCooldownRemainingMs / 1000).toFixed(1)}s`
                            : 'Hazır'}
                    </span>
                  </div>
                  <div className="h-2 rounded bg-[var(--border)] overflow-hidden">
                    <div
                      className="h-full origin-left transition-transform duration-150 bg-[var(--negative)]"
                      style={{ transform: `scaleX(${sellChargeRatio})` }}
                    />
                  </div>
                </div>
              </div>

              {/* Active strategy proposals */}
              {confluence.proposals.length > 0 && (
                <div className="px-2.5 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)] space-y-1.5">
                  <div className="flex justify-between text-[10px] text-[var(--text-muted)]">
                    <span className="font-bold uppercase tracking-wider">Aktif Strateji Puanları</span>
                    <span>{(confluence.proposalExpiresInMs / 1000).toFixed(1)}s</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px]">
                    {confluence.proposals.map((p, idx) => (
                      <span
                        key={`${p.strategy}_${idx}`}
                        title={p.reason}
                        className="px-2 py-0.5 rounded border border-[var(--border)] bg-[var(--panel-bg)]"
                      >
                        {p.displayName}{' '}
                        <strong
                          style={{
                            color: p.direction === 'buy' ? 'var(--positive)' : 'var(--negative)',
                          }}
                        >
                          +{p.score}
                        </strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick risk/performance snapshot */}
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[var(--border)]">
                <SheetMetric
                  label="WIN RATE (R)"
                  value={
                    stats.winCount + stats.lossCount > 0 ? `%${stats.winRate.toFixed(1)}` : '%0.0'
                  }
                  color={stats.winRate >= 50 ? 'var(--positive)' : 'var(--text-main)'}
                />
                <SheetMetric
                  label="EXPECTANCY"
                  value={`${stats.expectancyR >= 0 ? '+' : ''}${stats.expectancyR.toFixed(2)}R`}
                  color={stats.expectancyR >= 0 ? 'var(--positive)' : 'var(--negative)'}
                />
                <SheetMetric
                  label="AKTİF / BEKLEYEN"
                  value={`${stats.active} / ${snapshot.pendingSignals.length}`}
                />
                <SheetMetric
                  label="CUSUM DRIFT"
                  value={stats.cusum.status === 'negative_drift' ? 'ALARM' : 'NORMAL'}
                  color={
                    stats.cusum.status === 'negative_drift'
                      ? 'var(--negative)'
                      : 'var(--positive)'
                  }
                />
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function SheetMetric({
  label,
  value,
  color,
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <div className="min-w-0 px-2.5 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)]">
      <div className="text-[9px] text-[var(--text-muted)] tracking-wider truncate">{label}</div>
      <div
        className="text-[13px] font-bold truncate mt-0.5"
        style={{ color: color ?? 'var(--text-main)' }}
      >
        {value}
      </div>
    </div>
  );
}
