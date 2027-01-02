import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Square,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Sun,
  Moon,
  Flame,
  Trash2,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import {
  COMMON_SYMBOLS,
  TIMEFRAMES,
  type ChartOverlayConfig,
  type EngineSnapshot,
  type ThemeMode,
  type Timeframe,
  type ToastNotification,
} from './types/trading';
import { TradingEngine } from './lib/tradingEngine';
import { triggerHaptic } from './lib/audioEngine';
import type { StorageStats } from './lib/storageDb';
import { ALL_STRATEGY_KEYS } from './lib/strategyMeta';
import { formatCompactNumber, formatPercent, formatPrice } from './lib/formatters';
import { LiveChart, type LiveChartHandle } from './components/LiveChart';
import { OrderBookHeatmap, type OrderBookHeatmapHandle } from './components/OrderBookHeatmap';
import { SettingsModal } from './components/SettingsModal';
import { SignalsDrawer } from './components/SignalsDrawer';
import { NotificationStack } from './components/NotificationStack';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { CommandBottomSheet } from './components/CommandBottomSheet';
import { MobileBottomNav, type MobilePanel } from './components/MobileBottomNav';

const THEME_STORAGE_KEY = 'utc_theme';
const THEME_META_COLORS: Record<ThemeMode, string> = {
  dark: '#090c10',
  light: '#f1f5f9',
  war: '#0f0305',
};

export default function App() {
  const chartRef = useRef<LiveChartHandle | null>(null);
  const heatmapRef = useRef<OrderBookHeatmapHandle | null>(null);
  const engineRef = useRef<TradingEngine | null>(null);
  const tickerPriceRef = useRef<HTMLSpanElement | null>(null);
  const headerPriceRef = useRef<HTMLSpanElement | null>(null);
  const headerPriceIntRef = useRef<HTMLSpanElement | null>(null);
  const headerPriceDecRef = useRef<HTMLSpanElement | null>(null);
  const desktopHeaderPriceRef = useRef<HTMLSpanElement | null>(null);
  const headerPriceWrapRef = useRef<HTMLDivElement | null>(null);
  const commandPriceRef = useRef<HTMLDivElement | null>(null);
  const heatmapAnchorRef = useRef<HTMLDivElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const splitDraggingRef = useRef(false);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const [snapshot, setSnapshot] = useState<EngineSnapshot | null>(null);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);
  const [baseTheme, setBaseTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [headerExpanded, setHeaderExpanded] = useState(false);
  const [mobileCommandOpen, setMobileCommandOpen] = useState(false);
  const [mobileActivePanel, setMobileActivePanel] = useState<MobilePanel>('chart');
  const [showChart, setShowChart] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [splitRatioPct, setSplitRatioPct] = useState(54);
  const showHeatmapRef = useRef(showHeatmap);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [signalsOpen, setSignalsOpen] = useState(false);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [focusedSignalId, setFocusedSignalId] = useState<string | null>(null);
  const [hiddenMarkerIds, setHiddenMarkerIds] = useState<Set<string>>(() => new Set());
  const [customSymbolInput, setCustomSymbolInput] = useState('');

  const [overlays, setOverlays] = useState<ChartOverlayConfig>({
    ema20: true,
    ema50: true,
    vwap: true,
    superTrend: false,
    volumeProfile: true,
    activeLevels: true,
  });

  useEffect(() => {
    showHeatmapRef.current = showHeatmap;
  }, [showHeatmap]);

  const dismissToast = (id: string) => {
    setToasts((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        const key = `${target.type}|${target.message}|${target.detail ?? ''}`;
        const existingTimer = toastTimersRef.current.get(key);
        if (existingTimer) {
          clearTimeout(existingTimer);
          toastTimersRef.current.delete(key);
        }
      }
      return prev.filter((item) => item.id !== id);
    });
  };

  const pushToast = (toast: ToastNotification) => {
    const key = `${toast.type}|${toast.message}|${toast.detail ?? ''}`;
    const existingTimer = toastTimersRef.current.get(key);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    setToasts((prev) => {
      const filtered = prev.filter(
        (item) => `${item.type}|${item.message}|${item.detail ?? ''}` !== key
      );
      return [toast, ...filtered].slice(0, 6);
    });

    const isCritical = toast.type === 'warning' || toast.type === 'danger';
    const ttlMs = isCritical && showHeatmapRef.current ? 2600 : 4800;

    const timer = setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== toast.id));
      toastTimersRef.current.delete(key);
    }, ttlMs);
    toastTimersRef.current.set(key, timer);
  };

  // Initialize TradingEngine once
  useEffect(() => {
    const engine = new TradingEngine(
      (snap) => setSnapshot(snap),
      (toast) => pushToast(toast)
    );
    engineRef.current = engine;
    setSnapshot(engine.getSnapshot());

    return () => {
      toastTimersRef.current.forEach((timer) => clearTimeout(timer));
      toastTimersRef.current.clear();
      engine.stop();
      engineRef.current = null;
    };
  }, []);

  // Dismiss stale connection-error toasts once live stream recovers
  useEffect(() => {
    if (snapshot?.connectionStatus !== 'online') return;
    setToasts((prev) =>
      prev.filter((item) => item.message !== 'BAĞLANTI HATASI')
    );
    toastTimersRef.current.forEach((timer, key) => {
      if (key.startsWith('danger|BAĞLANTI HATASI|')) {
        clearTimeout(timer);
        toastTimersRef.current.delete(key);
      }
    });
  }, [snapshot?.connectionStatus]);

  // Handle background -> foreground resume and Screen Wake Lock while running
  useEffect(() => {
    let wakeLock: WakeLockSentinel | null = null;
    const isRunning = Boolean(snapshot?.isRunning);

    const acquireWakeLock = async () => {
      if (!isRunning || document.visibilityState !== 'visible') return;
      try {
        if ('wakeLock' in navigator && navigator.wakeLock) {
          wakeLock = await navigator.wakeLock.request('screen');
        }
      } catch {
        // Ignore unsupported or battery-saver wakeLock rejections
      }
    };

    const releaseWakeLock = async () => {
      if (wakeLock) {
        try {
          await wakeLock.release();
        } catch {
          // ignore
        }
        wakeLock = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        engineRef.current?.handleVisibilityResume();
        void acquireWakeLock();
      } else {
        void releaseWakeLock();
      }
    };

    const handleOnline = () => {
      engineRef.current?.handleVisibilityResume();
    };

    if (isRunning) {
      void acquireWakeLock();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      void releaseWakeLock();
    };
  }, [snapshot?.isRunning]);

  // Android back button closes open panels/drawers before exiting app
  useEffect(() => {
    const anyOpen = settingsOpen || signalsOpen || mobileCommandOpen;
    if (!anyOpen) return;

    window.history.pushState({ komutaPanel: true }, '');
    const handlePopState = () => {
      if (settingsOpen) setSettingsOpen(false);
      else if (signalsOpen) setSignalsOpen(false);
      else if (mobileCommandOpen) setMobileCommandOpen(false);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [settingsOpen, signalsOpen, mobileCommandOpen]);

  // Bind imperative high-frequency chart & heatmap callbacks
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.bindChartCallbacks(
      (candles, indicators) => chartRef.current?.setFullData(candles, indicators),
      (candle, indicators) => chartRef.current?.updateRealtime(candle, indicators)
    );
    engine.bindHeatmapCallback((book, ms, history) => {
      heatmapRef.current?.render(book, ms, history);
    });
    engine.bindTickCallback((price, prevPrice, isBuyerMaker) => {
      const formatted = formatPrice(price);
      const color =
        price > prevPrice
          ? 'var(--positive)'
          : price < prevPrice
            ? 'var(--negative)'
            : isBuyerMaker
              ? 'var(--negative)'
              : 'var(--positive)';
      if (tickerPriceRef.current) {
        tickerPriceRef.current.textContent = formatted;
        tickerPriceRef.current.style.color = color;
      }
      if (headerPriceRef.current) {
        headerPriceRef.current.style.color = color;
      }
      if (headerPriceIntRef.current && headerPriceDecRef.current) {
        const dotIdx = formatted.lastIndexOf('.');
        if (dotIdx !== -1) {
          headerPriceIntRef.current.textContent = formatted.slice(0, dotIdx);
          headerPriceDecRef.current.textContent = formatted.slice(dotIdx);
        } else {
          headerPriceIntRef.current.textContent = formatted;
          headerPriceDecRef.current.textContent = '';
        }
      }
      if (desktopHeaderPriceRef.current) {
        desktopHeaderPriceRef.current.textContent = formatted;
        desktopHeaderPriceRef.current.style.color = color;
      }
      if (headerPriceWrapRef.current && price !== prevPrice && prevPrice > 0) {
        const el = headerPriceWrapRef.current;
        el.classList.remove('anim-tick-up', 'anim-tick-down');
        void el.offsetWidth;
        el.classList.add(price > prevPrice ? 'anim-tick-up' : 'anim-tick-down');
      }
      if (commandPriceRef.current) {
        commandPriceRef.current.textContent = formatted;
        commandPriceRef.current.style.color = color;
      }
    });
  }, []);

  const effectiveTheme: ThemeMode = snapshot?.combatModeActive ? 'war' : baseTheme;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', effectiveTheme);
    const color = THEME_META_COLORS[effectiveTheme];
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    meta.content = color;
  }, [effectiveTheme]);

  const handleToggleTheme = () => {
    if (snapshot?.combatModeActive) {
      engineRef.current?.deactivateCombatMode();
      return;
    }
    const next = baseTheme === 'dark' ? 'light' : 'dark';
    setBaseTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  const handleStart = () => {
    triggerHaptic(10);
    setHeaderExpanded(true);
    void engineRef.current?.start();
  };

  const handleStop = () => {
    triggerHaptic(8);
    engineRef.current?.stop();
  };

  const handleClearChartMarkers = () => {
    if (!snapshot) return;
    setHiddenMarkerIds(new Set(snapshot.signals.map((s) => s.id)));
    pushToast({
      id: `clear_m_${Date.now()}`,
      message: 'Grafik sinyal işaretçileri temizlendi',
      detail: 'Sinyal geçmişi korundu',
      type: 'info',
      timestamp: Date.now(),
    });
  };

  const refreshStorageStats = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const next = await engine.getStorageStats();
      setStorageStats(next);
    } catch {
      // ignore storage stats read errors
    }
  };

  useEffect(() => {
    if (settingsOpen) {
      void refreshStorageStats();
    }
  }, [settingsOpen, snapshot?.signals.length]);

  const handleExportBackup = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const json = await engine.exportBackupJson();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const dateStr = new Date().toISOString().slice(0, 10);
      const a = document.createElement('a');
      a.href = url;
      a.download = `utc_backup_${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      pushToast({
        id: `exp_${Date.now()}`,
        message: 'IndexedDB yedeği indirildi',
        detail: `utc_backup_${dateStr}.json`,
        type: 'success',
        timestamp: Date.now(),
      });
    } catch {
      pushToast({
        id: `exp_err_${Date.now()}`,
        message: 'Yedek dışa aktarılamadı',
        type: 'danger',
        timestamp: Date.now(),
      });
    }
  };

  const handleCustomSymbolSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = customSymbolInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!raw) return;
    const normalized = raw.endsWith('USDT') ? raw : `${raw}USDT`;
    setCustomSymbolInput('');
    void engineRef.current?.changeSymbol(normalized);
  };

  const symbolList = useMemo(() => {
    const base = [...COMMON_SYMBOLS] as string[];
    if (snapshot && !base.includes(snapshot.currentSymbol)) {
      base.unshift(snapshot.currentSymbol);
    }
    return base;
  }, [snapshot?.currentSymbol]);

  if (!snapshot) return null;

  const { marketData, indicators, microstructure, orderFlow, confluence, stats } = snapshot;
  const tickColor =
    marketData.price > 0 && marketData.prevPrice > 0
      ? marketData.price > marketData.prevPrice
        ? 'var(--positive)'
        : marketData.price < marketData.prevPrice
          ? 'var(--negative)'
          : 'var(--text-main)'
      : 'var(--text-main)';

  const buyChargeRatio = Math.min(1, confluence.buyScore / Math.max(1, confluence.buyThreshold));
  const sellChargeRatio = Math.min(1, confluence.sellScore / Math.max(1, confluence.sellThreshold));

  const heatmapOnly = !showChart && showHeatmap;
  const bothHidden = !showChart && !showHeatmap;
  const mobileViewMode: 'chart' | 'split' | 'heatmap' =
    showChart && !showHeatmap ? 'chart' : !showChart && showHeatmap ? 'heatmap' : 'split';

  const setMobileViewMode = (mode: 'chart' | 'split' | 'heatmap') => {
    triggerHaptic(6);
    if (mode === 'chart') {
      setShowChart(true);
      setShowHeatmap(false);
      setMobileActivePanel('chart');
    } else if (mode === 'heatmap') {
      setShowChart(false);
      setShowHeatmap(true);
      setMobileActivePanel('heatmap');
    } else {
      setShowChart(true);
      setShowHeatmap(true);
      setMobileActivePanel('chart');
    }
  };

  return (
    <div className="flex flex-col h-dvh w-full overflow-hidden overscroll-contain bg-[var(--bg)] text-[var(--text-main)]">
      {/* War Mode Ambient Screen Vignette */}
      {snapshot.combatModeActive && (
        <div
          className="pointer-events-none fixed inset-0 z-[1040] anim-war-vignette"
          style={{ boxShadow: 'inset 0 0 48px rgba(244, 63, 94, 0.22)' }}
          aria-hidden="true"
        />
      )}

      {/* 1. SUPER TOP TICKER BAR (hidden on mobile where the single header already shows symbol & price) */}
      <div className="hidden md:flex fixed top-0 left-0 right-0 z-[1100] pt-[env(safe-area-inset-top)] h-[calc(var(--ticker-height)+env(safe-area-inset-top))] items-center justify-center gap-2.5 sm:gap-4 px-3 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] border-b border-[var(--border)] bg-[var(--panel-bg)] text-[12px] font-mono-tabular font-semibold">
        {snapshot.connectionStatus === 'online' ? (
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <span className="text-[var(--primary)] shrink-0 whitespace-nowrap">
              {snapshot.currentSymbol}
            </span>
            <span className="hidden sm:inline text-[11px] text-[var(--text-secondary)] truncate">
              · {snapshot.feedSource}
            </span>
          </span>
        ) : (
          <span className="text-[var(--primary)] text-[11px] truncate min-w-0">
            {snapshot.connectionMessage}
          </span>
        )}
        <span
          ref={tickerPriceRef}
          className={`text-[12px] font-bold shrink-0 whitespace-nowrap ${marketData.price > 0 ? '' : 'hidden'}`}
          style={{ color: tickColor }}
        >
          {marketData.price > 0 ? formatPrice(marketData.price) : ''}
        </span>
        {marketData.fundingRate !== undefined && (
          <span
            className="hidden sm:inline text-[10px] text-[var(--text-secondary)]"
            title={
              marketData.basisPct !== undefined
                ? `Basis: ${marketData.basisPct >= 0 ? '+' : ''}${marketData.basisPct.toFixed(3)}%${
                    marketData.fundingRateHistory?.length
                      ? ` · ${marketData.fundingRateHistory.length} geçmiş fonlama`
                      : ''
                  }`
                : 'Canlı Binance Futures Funding Rate'
            }
          >
            FR:{' '}
            <strong
              style={{
                color: marketData.fundingRate >= 0 ? 'var(--positive)' : 'var(--negative)',
              }}
            >
              {marketData.fundingRate >= 0 ? '+' : ''}
              {marketData.fundingRate.toFixed(4)}%
            </strong>
          </span>
        )}
      </div>

      {/* Main Content Container below fixed ticker (desktop) / safe-area top (mobile) */}
      <div className="mobile-scroll-shell flex flex-col flex-1 min-h-0 mt-0 pt-[max(0.375rem,env(safe-area-inset-top))] md:mt-[calc(var(--ticker-height)+env(safe-area-inset-top))] md:pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] max-md:pb-[calc(66px+env(safe-area-inset-bottom))] pl-[max(0.375rem,env(safe-area-inset-left))] pr-[max(0.375rem,env(safe-area-inset-right))] gap-1.5 max-md:overflow-y-auto max-md:overscroll-contain">
        {/* 2. HEADER & COLLAPSIBLE COMMAND BAR */}
        <header className="sticky top-0 z-[1050] shrink-0 rounded-2xl border border-[var(--border)]/90 obsidian-glass overflow-hidden">
          <div
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('.header-actions')) return;
              triggerHaptic(6);
              if (
                window.matchMedia('(max-width: 767px), (orientation: landscape) and (max-height: 520px)').matches
              ) {
                setMobileCommandOpen(true);
              } else {
                setHeaderExpanded((v) => !v);
              }
            }}
            title="KOMUTA panelini aç / kapat"
            className="landscape-header-row flex items-center justify-between gap-2 sm:gap-3 px-2.5 sm:px-3 py-1 min-h-[48px] md:min-h-[var(--header-min-height)] cursor-pointer select-none"
          >
            {/* Mobile Unified Command Pill Left + Price Right */}
            <div className="flex md:hidden items-center justify-between gap-2 w-full min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerHaptic(6);
                    setMobileCommandOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[36px] rounded-xl border border-[var(--border-strong)]/80 bg-[var(--panel-elevated)]/90 active:scale-[0.98] transition-transform cursor-pointer touch-manipulation min-w-0"
                  aria-label="Komuta panelini aç"
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      snapshot.connectionStatus === 'online' ? 'anim-live-dot' : ''
                    }`}
                    style={{
                      backgroundColor:
                        snapshot.connectionStatus === 'online'
                          ? 'var(--positive)'
                          : snapshot.connectionStatus === 'connecting' ||
                              snapshot.connectionStatus === 'reconnecting'
                            ? 'var(--neutral)'
                            : 'var(--negative)',
                    }}
                  />
                  <span className="font-display text-[15px] font-bold tracking-wider text-[var(--primary)] whitespace-nowrap">
                    {snapshot.currentSymbol}
                  </span>
                  <span className="text-[10px] font-mono-tabular font-semibold text-[var(--text-secondary)] shrink-0">
                    {snapshot.currentTimeframe}
                  </span>
                </button>

                {snapshot.combatModeActive && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHaptic(8);
                      engineRef.current?.deactivateCombatMode();
                    }}
                    className="header-actions inline-flex items-center gap-1 px-2 py-1 min-h-[32px] rounded-lg border border-[var(--negative)]/60 bg-[var(--negative-soft)] text-[10px] font-mono-tabular font-bold text-[var(--primary)] anim-war-pulse shrink-0 cursor-pointer"
                    aria-label="Savaş modundan çık"
                  >
                    <Flame size={11} />
                    <span>≥8 ×</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <div
                  ref={headerPriceWrapRef}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg"
                >
                  <span
                    ref={headerPriceRef}
                    className={`font-mono-tabular whitespace-nowrap leading-none inline-flex items-baseline ${
                      marketData.price > 0 ? '' : 'hidden'
                    }`}
                    style={{ color: tickColor }}
                  >
                    {(() => {
                      const f = marketData.price > 0 ? formatPrice(marketData.price) : '';
                      const d = f.lastIndexOf('.');
                      const intPart = d !== -1 ? f.slice(0, d) : f;
                      const decPart = d !== -1 ? f.slice(d) : '';
                      return (
                        <>
                          <span ref={headerPriceIntRef} className="text-[20px] font-bold tracking-tight">
                            {intPart}
                          </span>
                          <span ref={headerPriceDecRef} className="text-[14px] font-semibold opacity-75">
                            {decPart}
                          </span>
                        </>
                      );
                    })()}
                  </span>
                  {marketData.price <= 0 && (
                    <span
                      className="skeleton-shimmer inline-block h-[16px] w-[74px] rounded-[4px] shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  {marketData.price > 0 ? (
                    <span
                      className="font-mono-tabular text-[11px] font-bold whitespace-nowrap px-1.5 py-0.5 rounded-full leading-none inline-flex items-center gap-0.5"
                      style={{
                        color:
                          marketData.change24h > 0
                            ? 'var(--positive)'
                            : marketData.change24h < 0
                              ? 'var(--negative)'
                              : 'var(--text-secondary)',
                        backgroundColor:
                          marketData.change24h > 0
                            ? 'var(--positive-soft)'
                            : marketData.change24h < 0
                              ? 'var(--negative-soft)'
                              : 'transparent',
                      }}
                    >
                      <span aria-hidden="true" className="text-[8px]">
                        {marketData.change24h > 0 ? '▲' : marketData.change24h < 0 ? '▼' : ''}
                      </span>
                      {formatPercent(marketData.change24h)}
                    </span>
                  ) : (
                    <span
                      className="skeleton-shimmer inline-block h-[14px] w-[42px] rounded-[4px] shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div className="header-actions shrink-0">
                  <PWAInstallButton />
                </div>
              </div>
            </div>

            {/* Desktop Left: Fixed live symbol price readout */}
            <div className="hidden md:flex items-center gap-2.5 min-w-0 overflow-hidden">
              <span className="font-display text-[15px] font-bold tracking-wider text-[var(--primary)] whitespace-nowrap shrink-0">
                {snapshot.currentSymbol}
              </span>
              <span
                ref={desktopHeaderPriceRef}
                className={`font-mono-tabular text-[17px] font-bold whitespace-nowrap ${
                  marketData.price > 0 ? '' : 'hidden'
                }`}
                style={{ color: tickColor }}
              >
                {marketData.price > 0 ? formatPrice(marketData.price) : ''}
              </span>
              {marketData.price <= 0 && (
                <span
                  className="skeleton-shimmer inline-block h-[16px] w-[78px] rounded-[3px] shrink-0"
                  aria-hidden="true"
                />
              )}
              {marketData.price > 0 ? (
                <span
                  className="font-mono-tabular text-[11px] font-bold whitespace-nowrap"
                  style={{
                    color:
                      marketData.change24h > 0
                        ? 'var(--positive)'
                        : marketData.change24h < 0
                          ? 'var(--negative)'
                          : 'var(--text-secondary)',
                  }}
                >
                  {formatPercent(marketData.change24h)}
                </span>
              ) : (
                <span
                  className="skeleton-shimmer inline-block h-[12px] w-[42px] rounded-[3px] shrink-0"
                  aria-hidden="true"
                />
              )}
              <span className="hidden lg:inline text-[10px] font-mono-tabular text-[var(--text-muted)] whitespace-nowrap">
                {snapshot.currentTimeframe} · {snapshot.candleCount} mum
              </span>
            </div>

            {/* Right: Desktop full controls */}
            <div className="header-actions header-desktop-actions hidden md:flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="term-btn term-btn-lg px-2.5 text-[10px]"
              >
                <SlidersHorizontal size={12} />
                AYARLAR
              </button>
              <button
                type="button"
                onClick={() => setSignalsOpen(true)}
                className={`term-btn term-btn-lg px-2.5 text-[10px] ${
                  stats.active > 0 || snapshot.pendingSignals.length > 0 ? 'term-btn-active' : ''
                }`}
              >
                SİNYALLER ({stats.active > 0 ? stats.active : stats.total}
                {snapshot.pendingSignals.length > 0 ? ` +${snapshot.pendingSignals.length}` : ''})
              </button>
              <button
                type="button"
                onClick={() => setHeaderExpanded((v) => !v)}
                className={`term-btn term-btn-lg px-2.5 text-[10px] ${
                  headerExpanded ? 'term-btn-active' : ''
                }`}
              >
                KOMUTA
              </button>
              <button
                type="button"
                onClick={() => setShowChart((v) => !v)}
                aria-pressed={showChart}
                title="Grafik katmanını göster / gizle"
                className={`term-btn term-btn-lg px-2.5 text-[10px] ${
                  showChart ? 'term-btn-active' : ''
                }`}
              >
                GRAFİK
                {showChart ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
              </button>
              <button
                type="button"
                onClick={() => setShowHeatmap((v) => !v)}
                aria-pressed={showHeatmap}
                title="Isı haritası katmanını göster / gizle"
                className={`term-btn term-btn-lg px-2.5 text-[10px] ${
                  showHeatmap ? 'term-btn-active' : ''
                }`}
              >
                ISI HARİTASI
                {showHeatmap ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
              </button>
              <PWAInstallButton />
            </div>

            {/* Right: Mobile actions hidden (unified pill above handles Komuta + Install) */}
            <div className="header-actions header-mobile-actions hidden items-center gap-1.5 shrink-0" aria-hidden="true" />
          </div>

          {/* War Mode Tactical Banner (Desktop only — mobile uses ambient vignette + header badge) */}
          {snapshot.combatModeActive && (
            <div className="hidden md:flex items-center justify-between gap-2 px-3 py-1.5 border-t border-[var(--border-strong)] bg-[var(--negative-soft)]">
              <div className="flex items-center gap-2 anim-war-pulse text-[11px] font-bold text-[var(--primary)]">
                <Flame size={13} />
                <span>SAVAŞ MODU AKTİF — Yüksek uyum sinyali (≥8) tespit edildi</span>
              </div>
              <button
                type="button"
                onClick={() => engineRef.current?.deactivateCombatMode()}
                className="term-btn py-0.5 px-2 text-[10px]"
              >
                Normal Moda Dön
              </button>
            </div>
          )}

          {/* Short-landscape pinned horizontal KPI strip (844x390 etc.) */}
          <div className="landscape-kpi-bar hidden items-center gap-1.5 px-2.5 py-1 border-t border-[var(--border)] bg-[var(--input-bg)]/70 overflow-x-auto no-scrollbar font-mono-tabular text-[10px]">
            <span className="shrink-0 inline-flex items-center gap-1 whitespace-nowrap text-[var(--text-muted)]">
              Hacim:{' '}
              {marketData.volume24h > 0 ? (
                <strong className="text-[var(--text-main)]">
                  ${formatCompactNumber(marketData.volume24h)}
                </strong>
              ) : (
                <span className="skeleton-shimmer inline-block h-[10px] w-[38px] rounded-[2px]" aria-hidden="true" />
              )}
            </span>
            <span className="text-[var(--border-strong)] shrink-0" aria-hidden="true">|</span>
            <span className="shrink-0 inline-flex items-center gap-1 whitespace-nowrap text-[var(--text-muted)]">
              ATR:{' '}
              {indicators.atrLast !== null ? (
                <strong className="text-[var(--text-main)]">
                  {formatPrice(indicators.atrLast)}
                </strong>
              ) : (
                <span className="skeleton-shimmer inline-block h-[10px] w-[36px] rounded-[2px]" aria-hidden="true" />
              )}
            </span>
            <span className="text-[var(--border-strong)] shrink-0" aria-hidden="true">|</span>
            <span className="shrink-0 inline-flex items-center gap-1 whitespace-nowrap text-[var(--text-muted)]">
              RSI:{' '}
              {indicators.rsiLast !== null ? (
                <strong
                  style={{
                    color:
                      indicators.rsiLast >= 70
                        ? 'var(--negative)'
                        : indicators.rsiLast <= 30
                          ? 'var(--positive)'
                          : 'var(--text-main)',
                  }}
                >
                  {indicators.rsiLast.toFixed(1)}
                </strong>
              ) : (
                <span className="skeleton-shimmer inline-block h-[10px] w-[28px] rounded-[2px]" aria-hidden="true" />
              )}
            </span>
            <span className="text-[var(--border-strong)] shrink-0" aria-hidden="true">|</span>
            <span className="shrink-0 inline-flex items-center gap-1 whitespace-nowrap text-[var(--text-muted)]">
              VWAP Z:{' '}
              {indicators.vwapZScore !== null ? (
                <strong
                  style={{
                    color:
                      Math.abs(indicators.vwapZScore) >= 2
                        ? 'var(--neutral)'
                        : 'var(--text-main)',
                  }}
                >
                  {indicators.vwapZScore >= 0 ? '+' : ''}
                  {indicators.vwapZScore.toFixed(2)}σ
                </strong>
              ) : (
                <span className="skeleton-shimmer inline-block h-[10px] w-[34px] rounded-[2px]" aria-hidden="true" />
              )}
            </span>
            <span className="text-[var(--border-strong)] shrink-0" aria-hidden="true">|</span>
            <span className="shrink-0 inline-flex items-center gap-1 whitespace-nowrap text-[var(--text-muted)]">
              ADX:{' '}
              {indicators.adx.adxLast !== null ? (
                <strong
                  style={{
                    color:
                      indicators.superTrendLast?.direction === 1
                        ? 'var(--positive)'
                        : indicators.superTrendLast?.direction === -1
                          ? 'var(--negative)'
                          : 'var(--text-main)',
                  }}
                >
                  {indicators.adx.adxLast.toFixed(1)}
                  {indicators.superTrendLast?.direction === 1 ? '▲' : '▼'}
                </strong>
              ) : (
                <span className="skeleton-shimmer inline-block h-[10px] w-[30px] rounded-[2px]" aria-hidden="true" />
              )}
            </span>
            <span className="text-[var(--border-strong)] shrink-0" aria-hidden="true">|</span>
            <span className="shrink-0 inline-flex items-center gap-1 whitespace-nowrap text-[var(--text-muted)]">
              Δ5s:{' '}
              {marketData.price > 0 ? (
                <strong
                  style={{
                    color: orderFlow.delta5s >= 0 ? 'var(--positive)' : 'var(--negative)',
                  }}
                >
                  {orderFlow.delta5s >= 0 ? '+' : ''}
                  {formatCompactNumber(orderFlow.delta5s)}
                </strong>
              ) : (
                <span className="skeleton-shimmer inline-block h-[10px] w-[32px] rounded-[2px]" aria-hidden="true" />
              )}
            </span>
            <span className="text-[var(--border-strong)] shrink-0" aria-hidden="true">|</span>
            <span className="shrink-0 whitespace-nowrap text-[var(--text-muted)]">
              Uyum:{' '}
              <strong className="text-[var(--positive)]">{confluence.buyScore}A</strong>
              <span className="text-[var(--text-muted)]">/</span>
              <strong className="text-[var(--negative)]">{confluence.sellScore}S</strong>
            </span>
            {microstructure && (
              <>
                <span className="text-[var(--border-strong)] shrink-0" aria-hidden="true">|</span>
                <span className="shrink-0 whitespace-nowrap text-[var(--text-muted)]">
                  Spread:{' '}
                  <strong className="text-[var(--text-main)]">
                    {microstructure.spreadBps.toFixed(1)}bps
                  </strong>
                </span>
              </>
            )}
          </div>

          {/* Collapsible Command Drawer (Desktop only; mobile/short-landscape uses CommandBottomSheet) */}
          {headerExpanded && (
            <div className="header-desktop-drawer hidden md:block px-3 pb-3 pt-2 border-t border-[var(--border)] space-y-2.5">
              {/* Row 1: Symbol, Timeframe, Connection, Theme, Sound, Start/Stop, Clear Markers */}
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={snapshot.currentSymbol}
                  onChange={(e) => void engineRef.current?.changeSymbol(e.target.value)}
                  className="term-input cursor-pointer"
                  aria-label="Sembol seçimi"
                >
                  {symbolList.map((s) => (
                    <option key={s} value={s}>
                      {s.replace('USDT', '/USDT')}
                    </option>
                  ))}
                </select>

                <form onSubmit={handleCustomSymbolSubmit} className="flex items-center gap-1">
                  <input
                    type="text"
                    value={customSymbolInput}
                    onChange={(e) => setCustomSymbolInput(e.target.value)}
                    placeholder="Özel coin (ör. XRP)"
                    className="term-input w-[168px]"
                  />
                  <button type="submit" className="term-btn px-3 text-[10px]">
                    Git
                  </button>
                </form>

                <select
                  value={snapshot.currentTimeframe}
                  onChange={(e) => void engineRef.current?.changeTimeframe(e.target.value as Timeframe)}
                  className="term-input cursor-pointer"
                  aria-label="Zaman aralığı"
                >
                  {TIMEFRAMES.map((tf) => (
                    <option key={tf} value={tf}>
                      {tf}
                    </option>
                  ))}
                </select>

                {/* Real WebSocket connection telemetry dot */}
                <div
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--border)] bg-[var(--input-bg)] text-[10px] font-mono-tabular max-w-[260px]"
                  title={snapshot.connectionErrorReason ?? snapshot.connectionMessage}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      snapshot.connectionStatus === 'online' ? 'anim-live-dot' : ''
                    }`}
                    style={{
                      backgroundColor:
                        snapshot.connectionStatus === 'online'
                          ? 'var(--positive)'
                          : snapshot.connectionStatus === 'connecting' ||
                              snapshot.connectionStatus === 'reconnecting'
                            ? 'var(--neutral)'
                            : 'var(--negative)',
                    }}
                  />
                  <span className="min-w-0 whitespace-normal break-words leading-tight">
                    {snapshot.connectionMessage}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleToggleTheme}
                  className="term-btn py-1 px-2.5 text-[10px]"
                  title="Tema değiştir"
                >
                  {effectiveTheme === 'dark' ? <Sun size={12} /> : <Moon size={12} />}
                  {effectiveTheme === 'war' ? 'Savaştan Çık' : effectiveTheme === 'dark' ? 'Açık' : 'Koyu'}
                </button>

                <button
                  type="button"
                  onClick={() => engineRef.current?.setSoundEnabled(!snapshot.settings.soundEnabled)}
                  className="term-btn p-2 min-w-[40px] max-md:min-w-[44px] text-[10px]"
                  title={snapshot.settings.soundEnabled ? 'Sesi kapat' : 'Sesi aç'}
                  aria-label={snapshot.settings.soundEnabled ? 'Sesi kapat' : 'Sesi aç'}
                >
                  {snapshot.settings.soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                </button>

                <button
                  type="button"
                  disabled={snapshot.isRunning}
                  onClick={handleStart}
                  className="term-btn term-btn-lg term-btn-success px-3.5 text-[10px]"
                >
                  <Play size={12} />
                  SİSTEMİ BAŞLAT
                </button>

                <button
                  type="button"
                  disabled={!snapshot.isRunning}
                  onClick={handleStop}
                  className="term-btn term-btn-lg term-btn-danger px-3.5 text-[10px]"
                >
                  <Square size={11} />
                  DURDUR
                </button>

                <button
                  type="button"
                  onClick={handleClearChartMarkers}
                  className="term-btn px-2.5 text-[10px]"
                >
                  <Trash2 size={11} />
                  Grafik Sinyallerini Sil
                </button>
              </div>

              {/* Row 2: Live Market & Quant Telemetry Strip (overflow-x-auto on compact/landscape, grid on sm+) */}
              <div className="kpi-strip flex overflow-x-auto no-scrollbar gap-1.5 sm:grid sm:grid-cols-4 lg:grid-cols-8 sm:gap-2 pt-2 border-t border-[var(--border)] font-mono-tabular">
                <div className="shrink-0 min-w-[104px] sm:min-w-0 px-2 py-1 rounded border border-[var(--border)] bg-[var(--input-bg)]">
                  <div className="text-[9px] text-[var(--text-muted)] tracking-wider truncate">
                    FİYAT
                  </div>
                  <div
                    ref={commandPriceRef}
                    className={`text-[12px] font-bold truncate ${
                      marketData.price > 0 ? '' : 'hidden'
                    }`}
                    style={{ color: tickColor }}
                  >
                    {marketData.price > 0 ? formatPrice(marketData.price) : ''}
                  </div>
                  {marketData.price <= 0 && (
                    <div className="skeleton-shimmer h-[13px] w-[66%] rounded-[2px] mt-1" aria-hidden="true" />
                  )}
                </div>
                <MetricCell
                  label="24s DEĞİŞİM"
                  value={marketData.price > 0 ? formatPercent(marketData.change24h) : '-'}
                  color={marketData.change24h >= 0 ? 'var(--positive)' : 'var(--negative)'}
                  loading={marketData.price <= 0}
                />
                <MetricCell
                  label="24s HACİM"
                  value={marketData.volume24h > 0 ? `$${formatCompactNumber(marketData.volume24h)}` : '-'}
                  loading={marketData.volume24h <= 0}
                />
                <MetricCell
                  label="VOLATİLİTE (ATR)"
                  value={indicators.atrLast !== null ? formatPrice(indicators.atrLast) : '-'}
                  loading={indicators.atrLast === null}
                />
                <MetricCell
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
                  loading={indicators.rsiLast === null}
                />
                <MetricCell
                  label="VWAP Z-Skor"
                  value={
                    indicators.vwapZScore !== null
                      ? `${indicators.vwapZScore >= 0 ? '+' : ''}${indicators.vwapZScore.toFixed(2)}σ`
                      : '-'
                  }
                  color={
                    indicators.vwapZScore !== null
                      ? Math.abs(indicators.vwapZScore) >= 2
                        ? 'var(--neutral)'
                        : 'var(--text-main)'
                      : undefined
                  }
                  loading={indicators.vwapZScore === null}
                />
                <MetricCell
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
                  loading={indicators.adx.adxLast === null}
                />
                <MetricCell
                  label="CVD / Delta 5s"
                  value={`${orderFlow.delta5s >= 0 ? '+' : ''}${formatCompactNumber(orderFlow.delta5s)}`}
                  color={orderFlow.delta5s >= 0 ? 'var(--positive)' : 'var(--negative)'}
                  loading={marketData.price <= 0}
                />
              </div>

              {/* Row 3: Live Confluence Charge Meter */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-[var(--border)]">
                <div className="flex-1 grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] font-mono-tabular gap-2">
                      <span className="text-[var(--positive)] font-bold whitespace-nowrap">
                        ALIM UYUMU ({confluence.buyScore}/{confluence.buyThreshold}
                        {confluence.buyThreshold > confluence.threshold ? ` +${confluence.reverseHysteresisPoints}H` : ''})
                      </span>
                      <span className="text-[var(--text-muted)] whitespace-nowrap">
                        {confluence.buyCooldownRemainingMs > 0
                          ? `Alım CD ${(confluence.buyCooldownRemainingMs / 1000).toFixed(1)}s`
                          : confluence.buyOppositeCooldownRemainingMs > 0
                            ? `Ters CD ${(confluence.buyOppositeCooldownRemainingMs / 1000).toFixed(1)}s`
                            : confluence.globalCooldownRemainingMs > 0
                              ? `Genel CD ${(confluence.globalCooldownRemainingMs / 1000).toFixed(1)}s`
                              : ''}
                      </span>
                    </div>
                    <div className="h-1.5 rounded bg-[var(--border)] overflow-hidden">
                      <div
                        className="h-full origin-left transition-transform duration-150 bg-[var(--positive)]"
                        style={{ transform: `scaleX(${buyChargeRatio})` }}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] font-mono-tabular gap-2">
                      <span className="text-[var(--negative)] font-bold whitespace-nowrap">
                        SATIM UYUMU ({confluence.sellScore}/{confluence.sellThreshold}
                        {confluence.sellThreshold > confluence.threshold ? ` +${confluence.reverseHysteresisPoints}H` : ''})
                      </span>
                      <span className="text-[var(--text-muted)] whitespace-nowrap">
                        {confluence.sellCooldownRemainingMs > 0
                          ? `Satım CD ${(confluence.sellCooldownRemainingMs / 1000).toFixed(1)}s`
                          : confluence.sellOppositeCooldownRemainingMs > 0
                            ? `Ters CD ${(confluence.sellOppositeCooldownRemainingMs / 1000).toFixed(1)}s`
                            : confluence.globalCooldownRemainingMs > 0
                              ? `Genel CD ${(confluence.globalCooldownRemainingMs / 1000).toFixed(1)}s`
                              : ''}
                      </span>
                    </div>
                    <div className="h-1.5 rounded bg-[var(--border)] overflow-hidden">
                      <div
                        className="h-full origin-left transition-transform duration-150 bg-[var(--negative)]"
                        style={{ transform: `scaleX(${sellChargeRatio})` }}
                      />
                    </div>
                  </div>
                </div>

                {confluence.proposals.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono-tabular text-[var(--text-secondary)] sm:max-w-[460px] sm:justify-end">
                    {confluence.proposals.map((p, idx) => (
                      <span
                        key={`${p.strategy}_${idx}`}
                        title={`${p.displayName} (${p.direction === 'buy' ? 'AL' : 'SAT'} +${p.score}): ${p.reason}`}
                        className="whitespace-nowrap"
                      >
                        <span className="text-[var(--text-main)]">{p.displayName}</span>{' '}
                        <strong
                          style={{
                            color: p.direction === 'buy' ? 'var(--positive)' : 'var(--negative)',
                          }}
                        >
                          +{p.score}
                        </strong>
                        {idx < confluence.proposals.length - 1 && (
                          <span className="text-[var(--text-muted)] ml-1.5">·</span>
                        )}
                      </span>
                    ))}
                    <span className="text-[var(--text-muted)] whitespace-nowrap">
                      ({(confluence.proposalExpiresInMs / 1000).toFixed(1)}s)
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </header>

        {/* 3. MAIN WORKSPACE — Chart + Order Book Heatmap */}
        <main
          className={`workspace-main-landscape flex-1 min-h-0 flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--panel-bg)] surface-bevel overflow-hidden transition-opacity duration-300 ${
            snapshot.isStaleData ? 'opacity-70' : ''
          } ${
            bothHidden ? '' : 'max-md:min-h-0'
          }`}
        >
          {snapshot.isStaleData && (
            <div className="flex items-center justify-center gap-2 px-3 py-1 bg-[var(--negative-soft)] border-b border-[var(--negative)]/40 text-[11px] font-mono-tabular font-bold text-[var(--negative)] shrink-0">
              <span>VERİ BAYAT — YENİDEN BAĞLANILIYOR</span>
            </div>
          )}
          {!snapshot.isRunning && snapshot.candleCount === 0 && !bothHidden && (
            <div className="hidden md:flex items-center justify-between gap-3 px-3 py-2 border-b border-[var(--border)] bg-[var(--panel-elevated)] shrink-0">
              <div className="text-[11px] text-[var(--text-secondary)]">
                Canlı Binance piyasasına bağlanmak için başlatın — {ALL_STRATEGY_KEYS.length} kantitatif strateji ve emir defteri ısı haritası hazır.
              </div>
              <button
                type="button"
                onClick={handleStart}
                className="term-btn term-btn-lg term-btn-success px-3.5 text-[11px]"
              >
                <Play size={12} />
                SİSTEMİ BAŞLAT
              </button>
            </div>
          )}

          {!bothHidden && (
            <div
              ref={splitContainerRef}
              className="workspace-split flex-1 min-h-0 flex flex-col overflow-hidden"
            >
              <LiveChart
                ref={chartRef}
                theme={effectiveTheme}
                symbol={snapshot.currentSymbol}
                currentPrice={marketData.price}
                signals={snapshot.signals}
                focusedSignalId={focusedSignalId}
                hiddenMarkerIds={hiddenMarkerIds}
                indicators={indicators}
                overlays={overlays}
                onToggleOverlay={(key) =>
                  setOverlays((prev) => ({ ...prev, [key]: !prev[key] }))
                }
                lastFlash={snapshot.lastFlash}
                delta5s={orderFlow.delta5s}
                fullHeight={!showHeatmap}
                splitRatioPct={showChart && showHeatmap ? splitRatioPct : undefined}
                visible={showChart}
              />

              {/* Draggable Split-View Handle (visible in vertical split mode) */}
              {showChart && showHeatmap && (
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Grafik ve ısı haritası boyut ayırıcısı (çift dokun: sıfırla)"
                  aria-valuemin={28}
                  aria-valuemax={74}
                  aria-valuenow={Math.round(splitRatioPct)}
                  onPointerDown={(e) => {
                    splitDraggingRef.current = true;
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (!splitDraggingRef.current || !splitContainerRef.current) return;
                    const rect = splitContainerRef.current.getBoundingClientRect();
                    if (rect.height <= 0) return;
                    const pct = ((e.clientY - rect.top) / rect.height) * 100;
                    setSplitRatioPct(Math.max(28, Math.min(74, pct)));
                  }}
                  onPointerUp={() => {
                    if (splitDraggingRef.current) {
                      splitDraggingRef.current = false;
                      triggerHaptic(6);
                    }
                  }}
                  onPointerCancel={() => {
                    splitDraggingRef.current = false;
                  }}
                  onDoubleClick={() => {
                    triggerHaptic(8);
                    setSplitRatioPct(54);
                  }}
                  className="md:hidden shrink-0 h-[18px] flex items-center justify-center bg-[var(--panel-bg)] border-y border-[var(--border)]/80 cursor-row-resize touch-none select-none active:bg-[var(--primary-soft)]/40 transition-colors"
                >
                  <span className="w-8 h-1 rounded-full bg-[var(--border-strong)]" aria-hidden="true" />
                </div>
              )}

              <div
                ref={heatmapAnchorRef}
                className={showHeatmap ? 'contents' : 'hidden'}
              >
                <OrderBookHeatmap
                  ref={heatmapRef}
                  theme={effectiveTheme}
                  microstructure={microstructure}
                  recentSpoofs={snapshot.recentSpoofs}
                  anomalyReport={snapshot.anomalyReport}
                  visible={showHeatmap}
                  fullHeight={heatmapOnly}
                  splitRatioPct={showChart && showHeatmap ? splitRatioPct : undefined}
                  currentPrice={marketData.price}
                  connectionStatus={snapshot.connectionStatus}
                  connectionMessage={snapshot.connectionMessage}
                  connectionErrorReason={snapshot.connectionErrorReason}
                  onRetry={handleStart}
                />
              </div>
            </div>
          )}

          {bothHidden && (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center text-[var(--text-secondary)]">
              <p className="text-[13px] font-medium">
                <span className="hidden md:inline">
                  GRAFİK VE ISI HARİTASI KAPALI — üst çubuktaki butonlarla tekrar açabilirsiniz.
                </span>
                <span className="md:hidden">
                  Grafik ve ısı haritası kapalı — aşağıdaki butonlarla veya alt görünüm seçiciyle açabilirsiniz.
                </span>
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(6);
                    setShowChart(true);
                  }}
                  className="term-btn term-btn-lg term-btn-active"
                >
                  GRAFİK AÇ
                </button>
                <button
                  type="button"
                  onClick={() => setShowHeatmap(true)}
                  className="term-btn term-btn-lg term-btn-active"
                >
                  ISI HARİTASI AÇ
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Modals & Drawers */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={snapshot.settings}
        signals={snapshot.signals}
        stats={stats}
        onSaveSettings={(next) => {
          engineRef.current?.updateSettings(next, true);
          pushToast({
            id: `save_${Date.now()}`,
            message: 'Ayarlar kaydedildi',
            type: 'success',
            timestamp: Date.now(),
          });
        }}
        onToggleStrategyLive={(key, enabled) => engineRef.current?.toggleStrategy(key, enabled)}
        onClearSignals={() => {
          engineRef.current?.clearAllSignals();
          setHiddenMarkerIds(new Set());
          setTimeout(() => void refreshStorageStats(), 120);
        }}
        onResetAll={() => {
          engineRef.current?.resetAllSettingsAndData();
          setHiddenMarkerIds(new Set());
          setTimeout(() => void refreshStorageStats(), 120);
        }}
        onManualMarkSignal={(id, status) => engineRef.current?.manualMarkSignal(id, status)}
        storageStats={storageStats}
        confirmationStats={snapshot.confirmationStats}
        onExportBackup={handleExportBackup}
      />

      <SignalsDrawer
        open={signalsOpen}
        onClose={() => setSignalsOpen(false)}
        signals={snapshot.signals}
        pendingSignals={snapshot.pendingSignals}
        confirmationStats={snapshot.confirmationStats}
        stats={stats}
        currentSymbol={snapshot.currentSymbol}
        currentPrice={marketData.price}
        symbolPrices={snapshot.symbolPrices}
        focusedSignalId={focusedSignalId}
        onFocusSignal={(id) => setFocusedSignalId((prev) => (prev === id ? null : id))}
        onManualMark={(id, status) => engineRef.current?.manualMarkSignal(id, status)}
        onCancelPendingSignal={(id) => engineRef.current?.cancelPendingSignal(id)}
        onUpdateAnnotation={(id, note, tags) =>
          engineRef.current?.updateSignalAnnotation(id, note, tags)
        }
      />

      <NotificationStack
        toasts={toasts}
        onDismiss={dismissToast}
      />

      <OfflineIndicator />

      {/* Mobile Command Bottom Sheet (snap half/full, 4 tabs) */}
      <CommandBottomSheet
        open={mobileCommandOpen}
        onClose={() => setMobileCommandOpen(false)}
        snapshot={snapshot}
        effectiveTheme={effectiveTheme}
        symbolList={symbolList}
        customSymbolInput={customSymbolInput}
        onCustomSymbolInputChange={setCustomSymbolInput}
        onCustomSymbolSubmit={handleCustomSymbolSubmit}
        onChangeSymbol={(s) => void engineRef.current?.changeSymbol(s)}
        onChangeTimeframe={(tf) => void engineRef.current?.changeTimeframe(tf)}
        onToggleTheme={handleToggleTheme}
        onToggleSound={() => engineRef.current?.setSoundEnabled(!snapshot.settings.soundEnabled)}
        onStart={handleStart}
        onStop={handleStop}
        onClearChartMarkers={handleClearChartMarkers}
        tickColor={tickColor}
      />

      {/* Mobile Fixed Bottom Navigation (segmented single active tab + layer indicators) */}
      <MobileBottomNav
        activePanel={mobileActivePanel}
        showChart={showChart}
        showHeatmap={showHeatmap}
        commandOpen={mobileCommandOpen}
        signalsOpen={signalsOpen}
        settingsOpen={settingsOpen}
        signalBadgeCount={stats.active + snapshot.pendingSignals.length}
        isRunning={snapshot.isRunning}
        onSelectChart={() => {
          const hadOverlay = mobileCommandOpen || signalsOpen || settingsOpen;
          setMobileCommandOpen(false);
          setSignalsOpen(false);
          setSettingsOpen(false);
          if (hadOverlay || mobileActivePanel !== 'chart') {
            setMobileActivePanel('chart');
            setShowChart(true);
          } else {
            // Second tap on active Grafik tab toggles the companion layer (split vs focused view)
            setShowHeatmap((v) => !v);
          }
        }}
        onSelectHeatmap={() => {
          const hadOverlay = mobileCommandOpen || signalsOpen || settingsOpen;
          setMobileCommandOpen(false);
          setSignalsOpen(false);
          setSettingsOpen(false);
          if (hadOverlay || mobileActivePanel !== 'heatmap') {
            setMobileActivePanel('heatmap');
            setShowHeatmap(true);
            setTimeout(() => {
              const target = heatmapAnchorRef.current?.firstElementChild as HTMLElement | null;
              target?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }, 60);
          } else {
            // Second tap on active Isı tab toggles the companion layer (split vs focused view)
            setShowChart((v) => !v);
          }
        }}
        onSelectCommand={() => {
          setSignalsOpen(false);
          setSettingsOpen(false);
          setMobileCommandOpen((v) => !v);
        }}
        onSelectSignals={() => {
          setMobileCommandOpen(false);
          setSettingsOpen(false);
          setSignalsOpen(true);
        }}
        onSelectSettings={() => {
          setMobileCommandOpen(false);
          setSignalsOpen(false);
          setSettingsOpen(true);
        }}
      />
    </div>
  );
}

function MetricCell({
  label,
  value,
  color,
  loading = false,
}: {
  label: string;
  value: string;
  color?: string;
  loading?: boolean;
}) {
  return (
    <div className="shrink-0 min-w-[104px] sm:min-w-0 px-2 py-1 rounded border border-[var(--border)] bg-[var(--input-bg)]">
      <div className="text-[9px] text-[var(--text-muted)] tracking-wider truncate">{label}</div>
      {loading ? (
        <div className="skeleton-shimmer h-[13px] w-[66%] rounded-[2px] mt-1" aria-hidden="true" />
      ) : (
        <div
          className="text-[12px] font-bold truncate"
          style={{ color: color ?? 'var(--text-main)' }}
        >
          {value}
        </div>
      )}
    </div>
  );
}
