import type {
  AggTrade,
  Candle,
  ConfirmationStats,
  ConnectionStatus,
  EngineSnapshot,
  FeedSource,
  HeatmapSnapshot,
  IndicatorSnapshot,
  MarketData,
  OrderBook,
  OrderBookMicrostructure,
  OrderFlowStats,
  PendingSignal,
  PerformanceStats,
  SignalStatus,
  StrategyKey,
  StrategyProposal,
  Timeframe,
  ToastNotification,
  TradingSettings,
  TradingSignal,
} from '../types/trading';
import { audioEngine, triggerHaptic } from './audioEngine';
import {
  buildCombinedStreamUrl,
  buildMultiTickerStreamUrl,
  fetchDepthSnapshot,
  fetchFundingRateHistory,
  fetchFuturesDerivatives,
  fetchInitialMarketData,
} from './binanceService';
import { formatPercent, formatPrice, snapTimestampToCandle } from './formatters';
import {
  calculateZScore,
  computeAllIndicators,
  computeOrderBookMicrostructure,
  computePerformanceStats,
} from './mathEngine';
import {
  type BaseStrategy,
  ConfluenceEngine,
  createAllStrategies,
  type StrategyContext,
} from './strategies';
import { ALL_STRATEGY_KEYS, STRATEGY_METADATA } from './strategyMeta';
import { storageDb, type StorageStats } from './storageDb';
import { SpoofDetector } from './spoofDetector';
import { AnomalyScanner } from './anomalyScanner';
import { OrderBookManager } from './orderBookManager';

const STORAGE_SETTINGS = 'utc_settings';
const STORAGE_SIGNALS = 'utc_signals';
const MAX_SIGNALS = 5000;
const MAX_HEATMAP_SNAPSHOTS = 140;

function createDefaultSettings(): TradingSettings {
  const activeStrategies = {} as Record<StrategyKey, boolean>;
  for (const meta of STRATEGY_METADATA) {
    activeStrategies[meta.key] = meta.defaultActive;
  }
  return {
    confluenceThreshold: 5,
    params: {
      rsiPeriod: 14,
      atrPeriod: 14,
      wallBtc: 20,
      rrRatio: 1.5,
      maxActivePerDirection: 1,
      minSignalDistanceAtr: 0.8,
    },
    cooldowns: {
      signalMs: 15_000,
      sameDirectionMs: 30_000,
      oppositeDirectionMs: 20_000,
      reverseHysteresisPoints: 2,
      proposalTimeoutMs: 4_000,
      strategyProposalMs: 10_000,
    },
    trendRegimeFilter: true,
    candleCloseConfirm: true,
    spoofDetectorEnabled: true,
    cusumDriftEnabled: true,
    anomalyScannerEnabled: true,
    breakevenTrailing: {
      enabled: true,
      beAtR: 0.8,
      trailAfterR: 1.5,
      trailToR: 0.5,
    },
    soundEnabled: true,
    activeStrategies,
  };
}

function emptyIndicators(): IndicatorSnapshot {
  return {
    rsi: [],
    rsiLast: null,
    atr: [],
    atrLast: null,
    ema9: [],
    ema20: [],
    ema21: [],
    ema50: [],
    ema200: [],
    sma20: null,
    sma50: null,
    volSma20: null,
    volZScore: null,
    macd: { line: [], signal: [], histogram: [] },
    bollinger: { upper: [], middle: [], lower: [], widthPct: null },
    keltner: { upper: [], middle: [], lower: [] },
    squeezeActive: false,
    squeezeFired: null,
    adx: {
      adx: [],
      plusDI: [],
      minusDI: [],
      adxLast: null,
      plusDILast: null,
      minusDILast: null,
    },
    superTrend: [],
    superTrendLast: null,
    vwap: null,
    vwapSeries: [],
    vwapStd: null,
    vwapZScore: null,
    volumeProfile: null,
  };
}

function emptyOrderFlow(): OrderFlowStats {
  return {
    cvdSession: 0,
    delta5s: 0,
    delta30s: 0,
    buyRatio5s: 0.5,
    sellRatio5s: 0.5,
    tradeIntensity: 0,
    avgTradeSizeUsd: 0,
    largePrintCount5s: 0,
    velocityPct2s: 0,
    velocityZScore: 0,
  };
}

export class TradingEngine {
  private isRunning = false;
  private feedSource: FeedSource = 'FUTURES';
  private connectionStatus: ConnectionStatus = 'offline';
  private connectionMessage = 'BAĞLANTI YOK';
  private connectionErrorReason: string | null = null;
  private currentSymbol = 'BTCUSDT';
  private currentTimeframe: Timeframe = '15m';

  private marketData: MarketData = {
    symbol: 'BTCUSDT',
    price: 0,
    prevPrice: 0,
    change24h: 0,
    volume24h: 0,
    btcPrice: 0,
  };
  private orderBook: OrderBook = { bids: [], asks: [], lastUpdateId: null, timestamp: 0 };
  private orderBookManager = new OrderBookManager(500);
  private depthSyncGeneration = 0;
  private prevOrderBook: OrderBook | null = null;
  private spreadHistoryBps: number[] = [];
  private microstructure: OrderBookMicrostructure | null = null;
  private smoothedOfi = 0;
  private smoothedImb = 0;
  private heatmapHistory: HeatmapSnapshot[] = [];
  private lastHeatmapSampleTs = 0;

  private candles: Candle[] = [];
  private indicators: IndicatorSnapshot = emptyIndicators();
  private tradesWindow: AggTrade[] = [];
  private velocityWindow: { ts: number; price: number }[] = [];
  private velocityHistory: number[] = [];
  private cvdSession = 0;
  private orderFlow: OrderFlowStats = emptyOrderFlow();

  private signals: TradingSignal[] = [];
  private pendingSignals: PendingSignal[] = [];
  private confirmationStats: ConfirmationStats = { confirmed: 0, rejected: 0 };
  private stats: PerformanceStats;
  private settings: TradingSettings;
  private strategies: Record<StrategyKey, BaseStrategy>;
  private confluenceEngine = new ConfluenceEngine();
  private spoofDetector = new SpoofDetector();
  private anomalyScanner = new AnomalyScanner();

  private ws: WebSocket | null = null;
  private wsConnectedOnce = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private symbolPrices: Record<string, number> = {};
  private watcherWs: WebSocket | null = null;
  private watcherKey = '';
  private watcherFeed: FeedSource = 'FUTURES';
  private watcherConnectedOnce = false;
  private watcherReconnectAttempts = 0;
  private watcherReconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private uiEmitTimer: ReturnType<typeof setInterval> | null = null;
  private analysisTimer: ReturnType<typeof setInterval> | null = null;
  private derivativesTimer: ReturnType<typeof setInterval> | null = null;
  private staleWatchdogTimer: ReturnType<typeof setInterval> | null = null;

  private combatModeActive = false;
  private lastUpdateTs = 0;
  private lastMessageTs = 0;
  private isStaleData = false;
  private lastTradeTs = 0;
  private lastFlash: { type: 'buy' | 'sell' | 'tp' | 'sl' | 'war'; ts: number } | null = null;
  private dirty = true;

  // Subscriber callbacks
  private onSnapshot: (snapshot: EngineSnapshot) => void;
  private onToast: (toast: ToastNotification) => void;
  private onCandlesReplace: ((candles: Candle[], indicators: IndicatorSnapshot) => void) | null = null;
  private onCandleUpdate: ((candle: Candle, indicators: IndicatorSnapshot) => void) | null = null;
  private onDepthUpdate: ((book: OrderBook, ms: OrderBookMicrostructure | null, history: HeatmapSnapshot[]) => void) | null = null;
  private onTickUpdate: ((price: number, prevPrice: number, isBuyerMaker: boolean) => void) | null = null;

  constructor(
    onSnapshot: (snapshot: EngineSnapshot) => void,
    onToast: (toast: ToastNotification) => void
  ) {
    this.onSnapshot = onSnapshot;
    this.onToast = onToast;
    this.settings = this.loadSettings();
    audioEngine.setEnabled(this.settings.soundEnabled);
    this.signals = this.loadSignals();
    this.stats = computePerformanceStats(this.signals);
    this.strategies = createAllStrategies();
    void this.hydrateFromDb();
  }

  private async hydrateFromDb(): Promise<void> {
    if (!storageDb.isAvailable()) return;
    try {
      await storageDb.open();
      const migration = await storageDb.migrateFromLocalStorageIfNeeded();

      const [dbSettings, dbSignals] = await Promise.all([
        storageDb.getSettings(),
        storageDb.getAllSignals(),
      ]);

      let changed = false;

      if (dbSettings) {
        this.settings = this.mergeSettingsWithDefaults(dbSettings);
        audioEngine.setEnabled(this.settings.soundEnabled);
        changed = true;
      }

      if (dbSignals.length > 0) {
        // Merge safely so any signals created before hydration completes are preserved
        const byId = new Map<string, TradingSignal>();
        for (const s of dbSignals) byId.set(s.id, s);
        for (const s of this.signals) byId.set(s.id, s);
        this.signals = Array.from(byId.values())
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, MAX_SIGNALS);
        this.stats = computePerformanceStats(this.signals);
        changed = true;
      }

      if (migration.migratedSettings || migration.migratedSignals > 0) {
        void storageDb.addLog(
          'info',
          'Veriler IndexedDB veritabanına taşındı',
          `Ayar: ${migration.migratedSettings ? 'Evet' : 'Hayır'} · Sinyal: ${migration.migratedSignals}`
        );
      }

      if (changed) {
        if (this.candles.length > 0) {
          this.recalculateIndicators();
        }
        if (this.isRunning) {
          this.syncBackgroundTickerWatcher();
        }
        this.emitNow();
      }
    } catch {
      // Keep running with in-memory state if IndexedDB fails
    }
  }

  public async getStorageStats(): Promise<StorageStats> {
    return storageDb.getStats();
  }

  public async exportBackupJson(): Promise<string> {
    const backup = await storageDb.exportBackup();
    return JSON.stringify(
      {
        ...backup,
        settings: backup.settings ?? this.settings,
        signals: backup.signals.length > 0 ? backup.signals : this.signals,
      },
      null,
      2
    );
  }

  public bindChartCallbacks(
    onReplace: (candles: Candle[], indicators: IndicatorSnapshot) => void,
    onUpdate: (candle: Candle, indicators: IndicatorSnapshot) => void
  ): void {
    this.onCandlesReplace = onReplace;
    this.onCandleUpdate = onUpdate;
    if (this.candles.length > 0) {
      onReplace(this.candles, this.indicators);
    }
  }

  public bindHeatmapCallback(
    onDepth: (book: OrderBook, ms: OrderBookMicrostructure | null, history: HeatmapSnapshot[]) => void
  ): void {
    this.onDepthUpdate = onDepth;
    if (this.orderBook.bids.length > 0 || this.heatmapHistory.length > 0) {
      onDepth(this.orderBook, this.microstructure, this.heatmapHistory);
    }
  }

  public bindTickCallback(
    onTick: (price: number, prevPrice: number, isBuyerMaker: boolean) => void
  ): void {
    this.onTickUpdate = onTick;
  }

  public getCandles(): Candle[] {
    return this.candles;
  }

  public getIndicators(): IndicatorSnapshot {
    return this.indicators;
  }

  public getSnapshot(): EngineSnapshot {
    return {
      isRunning: this.isRunning,
      feedSource: this.feedSource,
      connectionStatus: this.connectionStatus,
      connectionMessage: this.connectionMessage,
      connectionErrorReason: this.connectionErrorReason,
      currentSymbol: this.currentSymbol,
      currentTimeframe: this.currentTimeframe,
      marketData: { ...this.marketData },
      symbolPrices: { ...this.symbolPrices },
      orderBook: this.orderBook,
      microstructure: this.microstructure,
      recentSpoofs: this.spoofDetector.getRecentEvents(45_000),
      anomalyReport: this.anomalyScanner.getReport(this.spoofDetector.getRecentEvents(45_000)),
      indicators: this.indicators,
      orderFlow: { ...this.orderFlow },
      confluence: this.confluenceEngine.getState(this.settings),
      pendingSignals: [...this.pendingSignals],
      confirmationStats: { ...this.confirmationStats },
      signals: [...this.signals],
      stats: this.stats,
      settings: this.settings,
      combatModeActive: this.combatModeActive,
      candleCount: this.candles.length,
      lastUpdateTs: this.lastUpdateTs,
      isStaleData: this.isStaleData,
      lastFlash: this.lastFlash,
    };
  }

  private emitNow(): void {
    this.dirty = false;
    this.onSnapshot(this.getSnapshot());
  }

  private notify(message: string, type: ToastNotification['type'] = 'info', detail?: string): void {
    const toast: ToastNotification = {
      id: `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      message,
      detail,
      type,
      timestamp: Date.now(),
    };
    this.onToast(toast);
    void storageDb.addNotification(toast);
    const level = type === 'danger' ? 'error' : type === 'warning' ? 'warn' : 'info';
    void storageDb.addLog(level, message, detail);
  }

  public async start(): Promise<void> {
    if (this.isRunning) return;
    audioEngine.unlock();
    this.isRunning = true;
    this.connectionStatus = 'connecting';
    this.connectionMessage = 'BAĞLANIYOR...';
    this.connectionErrorReason = null;
    this.emitNow();

    this.notify('Sistem başlatıldı', 'success', `${this.currentSymbol} ${this.currentTimeframe} canlı veri çekiliyor`);

    try {
      const initial = await fetchInitialMarketData(this.currentSymbol, this.currentTimeframe, this.feedSource);
      if (!this.isRunning) return;

      if (initial.feedSource !== this.feedSource) {
        this.feedSource = initial.feedSource;
        this.notify(
          `Veri kaynağı: Binance ${initial.feedSource}`,
          'warning',
          initial.feedSource === 'SPOT' ? 'Futures erişilemediği için Spot canlı akışına geçildi' : undefined
        );
      }

      this.candles = initial.candles;
      this.marketData = {
        symbol: this.currentSymbol,
        price: initial.tickerPrice ?? initial.candles[initial.candles.length - 1].close,
        prevPrice: initial.candles[initial.candles.length - 1].close,
        change24h: initial.change24h ?? 0,
        volume24h: initial.volume24h ?? 0,
        btcPrice: initial.btcPrice,
        fundingRate: initial.fundingRate,
        fundingRatePrev:
          initial.fundingRateHistory && initial.fundingRateHistory.length >= 1
            ? initial.fundingRateHistory[initial.fundingRateHistory.length - 1]
            : undefined,
        fundingRateHistory: initial.fundingRateHistory,
        markPrice: initial.markPrice,
        indexPrice: initial.indexPrice,
        basisPct:
          initial.markPrice && initial.indexPrice && initial.indexPrice > 0
            ? ((initial.markPrice - initial.indexPrice) / initial.indexPrice) * 100
            : undefined,
        nextFundingTime: initial.nextFundingTime,
        openInterest: initial.openInterest,
        openInterestUsd:
          initial.openInterest && (initial.tickerPrice ?? 0) > 0
            ? initial.openInterest * (initial.tickerPrice ?? 0)
            : undefined,
      };

      if (this.marketData.price > 0) {
        this.symbolPrices[this.currentSymbol.toUpperCase()] = this.marketData.price;
      }
      this.recalculateIndicators();
      if (this.onCandlesReplace) {
        this.onCandlesReplace(this.candles, this.indicators);
      }

      this.connectWebSocket();
      this.syncBackgroundTickerWatcher();

      if (this.uiEmitTimer) clearInterval(this.uiEmitTimer);
      this.uiEmitTimer = setInterval(() => {
        this.refreshOrderFlowMetrics();
        if (this.dirty || this.confluenceEngine.getState(this.settings).proposals.length > 0) {
          this.emitNow();
        }
      }, 120);

      if (this.analysisTimer) clearInterval(this.analysisTimer);
      this.analysisTimer = setInterval(() => {
        this.runPeriodicAnalysis();
      }, 3000);

      if (this.derivativesTimer) clearInterval(this.derivativesTimer);
      this.derivativesTimer = setInterval(() => {
        void this.refreshDerivatives();
      }, 15_000);

      if (this.staleWatchdogTimer) clearInterval(this.staleWatchdogTimer);
      this.staleWatchdogTimer = setInterval(() => {
        if (!this.isRunning || this.connectionStatus !== 'online' || this.lastMessageTs <= 0) return;
        const ageMs = Date.now() - this.lastMessageTs;
        if (ageMs >= 5000) {
          this.isStaleData = true;
          this.connectionStatus = 'reconnecting';
          this.connectionMessage = 'VERİ BAYAT — YENİDEN BAĞLANIYOR';
          this.connectionErrorReason = '5 saniyedir veri alınamadı, bağlantı yenileniyor.';
          this.notify('Veri akışı kesildi', 'warning', '5 sn veri gelmedi, yeniden bağlanılıyor');
          this.connectWebSocket();
          this.emitNow();
        } else if (ageMs >= 3000 && !this.isStaleData) {
          this.isStaleData = true;
          this.emitNow();
        }
      }, 1000);

      this.emitNow();
    } catch (err) {
      this.isRunning = false;
      this.connectionStatus = 'offline';
      this.connectionMessage = 'BAĞLANTI HATASI';
      const msg = err instanceof Error ? err.message : 'Bilinmeyen hata';
      this.connectionErrorReason = msg;
      this.notify('BAĞLANTI HATASI', 'danger', msg);
      this.emitNow();
    }
  }

  public stop(): void {
    if (!this.isRunning && this.connectionStatus === 'offline') return;
    this.isRunning = false;
    this.depthSyncGeneration++;
    this.orderBookManager.reset(this.feedSource);
    this.disconnectWebSocket();
    this.disconnectWatcherWebSocket();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.uiEmitTimer) {
      clearInterval(this.uiEmitTimer);
      this.uiEmitTimer = null;
    }
    if (this.analysisTimer) {
      clearInterval(this.analysisTimer);
      this.analysisTimer = null;
    }
    if (this.derivativesTimer) {
      clearInterval(this.derivativesTimer);
      this.derivativesTimer = null;
    }
    if (this.staleWatchdogTimer) {
      clearInterval(this.staleWatchdogTimer);
      this.staleWatchdogTimer = null;
    }
    this.isStaleData = false;
    this.connectionStatus = 'offline';
    this.connectionMessage = 'BAĞLANTI KESİLDİ';
    this.connectionErrorReason = null;
    if (this.combatModeActive) {
      this.combatModeActive = false;
    }
    this.notify('Sistem durduruldu', 'danger');
    this.emitNow();
  }

  public handleVisibilityResume(): void {
    if (!this.isRunning) return;
    const ageMs = this.lastMessageTs > 0 ? Date.now() - this.lastMessageTs : Infinity;
    if (ageMs > 4000 || this.connectionStatus !== 'online' || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.isStaleData = false;
      this.notify('Arka plandan dönüldü, veri yenileniyor', 'info');
      void this.syncDepthSnapshot();
      this.connectWebSocket();
    }
  }

  public async changeSymbol(newSymbol: string): Promise<void> {
    const clean = newSymbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean || clean === this.currentSymbol) return;
    const wasRunning = this.isRunning;
    if (wasRunning) this.stop();

    this.currentSymbol = clean;
    this.resetMarketState();
    this.notify(`${clean} sembolüne geçildi`, 'info');
    this.emitNow();

    if (wasRunning) {
      await this.start();
    }
  }

  public async changeTimeframe(tf: Timeframe): Promise<void> {
    if (tf === this.currentTimeframe) return;
    const wasRunning = this.isRunning;
    if (wasRunning) this.stop();

    this.currentTimeframe = tf;
    this.resetMarketState();
    this.notify(`Zaman aralığı: ${tf}`, 'info');
    this.emitNow();

    if (wasRunning) {
      await this.start();
    }
  }

  private resetMarketState(): void {
    this.candles = [];
    this.indicators = emptyIndicators();
    this.orderBook = { bids: [], asks: [], lastUpdateId: null, timestamp: 0 };
    this.depthSyncGeneration++;
    this.orderBookManager.reset(this.feedSource);
    this.prevOrderBook = null;
    this.microstructure = null;
    this.smoothedOfi = 0;
    this.smoothedImb = 0;
    this.spreadHistoryBps = [];
    this.heatmapHistory = [];
    this.tradesWindow = [];
    this.velocityWindow = [];
    this.velocityHistory = [];
    this.cvdSession = 0;
    this.lastTradeTs = 0;
    this.orderFlow = emptyOrderFlow();
    this.pendingSignals = [];
    this.confluenceEngine.reset();
    this.spoofDetector.reset();
    this.anomalyScanner.reset();
    for (const key of ALL_STRATEGY_KEYS) {
      this.strategies[key].reset();
    }
    this.marketData = {
      symbol: this.currentSymbol,
      price: 0,
      prevPrice: 0,
      change24h: 0,
      volume24h: 0,
      btcPrice: this.marketData.btcPrice,
    };
    if (this.onCandlesReplace) this.onCandlesReplace([], this.indicators);
    if (this.onDepthUpdate) this.onDepthUpdate(this.orderBook, null, []);
  }

  private connectWebSocket(): void {
    this.disconnectWebSocket();
    if (!this.isRunning) return;

    this.wsConnectedOnce = false;
    this.depthSyncGeneration++;
    this.orderBookManager.reset(this.feedSource);
    const url = buildCombinedStreamUrl(this.currentSymbol, this.currentTimeframe, this.feedSource);
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.wsConnectedOnce = true;
      this.reconnectAttempts = 0;
      this.lastMessageTs = Date.now();
      this.isStaleData = false;
      this.connectionStatus = 'online';
      this.connectionMessage = `BAĞLI (${this.currentSymbol} · ${this.feedSource})`;
      this.connectionErrorReason = null;
      void this.syncDepthSnapshot();
      this.emitNow();
    };

    ws.onmessage = (event) => {
      this.lastMessageTs = Date.now();
      if (this.isStaleData) {
        this.isStaleData = false;
      }
      try {
        const payload = JSON.parse(event.data as string) as { stream?: string; data?: Record<string, unknown> };
        if (payload.stream && payload.data) {
          this.handleStreamMessage(payload.stream, payload.data);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => {
      // Handled by onclose retry/failover
    };

    ws.onclose = () => {
      if (!this.isRunning) return;

      // Auto failover Futures WS -> Spot WS if Futures socket fails before connecting
      if (!this.wsConnectedOnce && this.feedSource === 'FUTURES' && this.reconnectAttempts === 0) {
        this.feedSource = 'SPOT';
        this.reconnectAttempts = 1;
        this.notify('WebSocket Spot akışına geçildi', 'warning', 'Futures stream yanıt vermedi');
        this.connectWebSocket();
        this.syncBackgroundTickerWatcher();
        return;
      }

      this.reconnectAttempts++;
      const delayMs = Math.min(30_000, 2500 * Math.pow(1.6, this.reconnectAttempts - 1));
      this.connectionStatus = 'reconnecting';
      this.connectionMessage = `YENİDEN BAĞLANIYOR (${Math.round(delayMs / 1000)}s)`;
      this.connectionErrorReason = 'WebSocket bağlantısı kapandı, otomatik yeniden deneniyor.';
      this.emitNow();

      this.reconnectTimer = setTimeout(() => {
        if (this.isRunning) this.connectWebSocket();
      }, delayMs);
    };
  }

  private disconnectWebSocket(): void {
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      try {
        this.ws.close(1000, 'client stop');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  private syncBackgroundTickerWatcher(): void {
    if (!this.isRunning) {
      this.disconnectWatcherWebSocket();
      return;
    }
    const activeSet = new Set<string>();
    const currentUpper = this.currentSymbol.toUpperCase();
    for (const s of this.signals) {
      if (s.status === 'active' && s.symbol) {
        const sym = s.symbol.toUpperCase();
        if (sym !== currentUpper) activeSet.add(sym);
      }
    }
    const bgSymbols = Array.from(activeSet).sort();
    if (bgSymbols.length === 0) {
      this.disconnectWatcherWebSocket();
      return;
    }
    const desiredKey = `${this.feedSource}:${bgSymbols.join(',')}`;
    if (
      this.watcherWs &&
      this.watcherKey === desiredKey &&
      (this.watcherWs.readyState === WebSocket.OPEN ||
        this.watcherWs.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    this.watcherFeed = this.feedSource;
    this.watcherReconnectAttempts = 0;
    this.connectWatcherWebSocket(bgSymbols, this.watcherFeed);
  }

  private connectWatcherWebSocket(symbols: string[], feed: FeedSource): void {
    this.disconnectWatcherWebSocket();
    if (!this.isRunning || symbols.length === 0) return;

    const key = `${feed}:${symbols.join(',')}`;
    this.watcherKey = key;
    this.watcherFeed = feed;
    this.watcherConnectedOnce = false;

    const url = buildMultiTickerStreamUrl(symbols, feed);
    const ws = new WebSocket(url);
    this.watcherWs = ws;

    ws.onopen = () => {
      if (this.watcherWs !== ws) return;
      this.watcherConnectedOnce = true;
      this.watcherReconnectAttempts = 0;
    };

    ws.onmessage = (event) => {
      if (this.watcherWs !== ws) return;
      try {
        const payload = JSON.parse(event.data as string) as {
          stream?: string;
          data?: Record<string, unknown>;
        };
        if (!payload.stream || !payload.data) return;
        const [symLower, type] = payload.stream.split('@');
        if (type !== 'ticker' || !symLower) return;
        const price = parseFloat(String(payload.data.c ?? '0'));
        if (!Number.isFinite(price) || price <= 0) return;

        const symUpper = symLower.toUpperCase();
        if (symUpper === this.currentSymbol.toUpperCase()) return;
        if (symUpper === 'BTCUSDT') {
          this.marketData.btcPrice = price;
        }
        this.checkAutoCloseSignals(price, symUpper);
        this.dirty = true;
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => {
      // Handled by onclose retry/failover
    };

    ws.onclose = () => {
      if (this.watcherWs !== ws || !this.isRunning) return;

      if (
        !this.watcherConnectedOnce &&
        this.watcherFeed === 'FUTURES' &&
        this.watcherReconnectAttempts === 0
      ) {
        this.watcherReconnectAttempts = 1;
        this.connectWatcherWebSocket(symbols, 'SPOT');
        return;
      }

      this.watcherReconnectAttempts++;
      const delayMs = Math.min(30_000, 2500 * Math.pow(1.6, this.watcherReconnectAttempts - 1));
      this.watcherReconnectTimer = setTimeout(() => {
        if (this.isRunning && this.watcherKey === key) {
          this.connectWatcherWebSocket(symbols, this.watcherFeed);
        }
      }, delayMs);
    };
  }

  private disconnectWatcherWebSocket(): void {
    if (this.watcherReconnectTimer) {
      clearTimeout(this.watcherReconnectTimer);
      this.watcherReconnectTimer = null;
    }
    this.watcherKey = '';
    if (this.watcherWs) {
      this.watcherWs.onopen = null;
      this.watcherWs.onmessage = null;
      this.watcherWs.onerror = null;
      this.watcherWs.onclose = null;
      try {
        this.watcherWs.close(1000, 'watcher stop');
      } catch {
        // ignore
      }
      this.watcherWs = null;
    }
  }

  private async syncDepthSnapshot(): Promise<void> {
    if (!this.isRunning) return;
    const gen = this.depthSyncGeneration;
    const sym = this.currentSymbol;
    const feed = this.feedSource;
    this.orderBookManager.beginSnapshot();
    try {
      const snap = await fetchDepthSnapshot(sym, feed, 500);
      if (!this.isRunning || gen !== this.depthSyncGeneration || feed !== this.feedSource) {
        return;
      }
      const book = this.orderBookManager.applySnapshot(snap);
      if (book) {
        this.applySynchronizedOrderBook(book);
      }
    } catch {
      if (gen === this.depthSyncGeneration) {
        this.orderBookManager.failSnapshot();
      }
    }
  }

  private applySynchronizedOrderBook(book: OrderBook): void {
    this.prevOrderBook = this.orderBook;
    this.orderBook = book;

    const ms = computeOrderBookMicrostructure(
      this.orderBook,
      this.prevOrderBook,
      this.spreadHistoryBps,
      this.settings.params.wallBtc,
      this.marketData.btcPrice,
      this.marketData.price
    );
    if (ms) {
      // EMA smooth noisy 100ms depth snapshots so OFI & Imbalance don't peg at ±1.00
      const alpha = 0.2;
      this.smoothedOfi = this.smoothedOfi * (1 - alpha) + ms.ofiNormalized * alpha;
      this.smoothedImb = this.smoothedImb * (1 - alpha) + ms.weightedImbalance * alpha;
      ms.ofiNormalized = this.smoothedOfi;
      ms.weightedImbalance = this.smoothedImb;
    }
    this.microstructure = ms;

    if (ms) {
      this.spreadHistoryBps.push(ms.spreadBps);
      if (this.spreadHistoryBps.length > 180) this.spreadHistoryBps.shift();

      // Sample time-series heatmap snapshot every ~400ms (nearest 60 levels + all detected deep walls)
      if (this.lastUpdateTs - this.lastHeatmapSampleTs >= 400) {
        this.lastHeatmapSampleTs = this.lastUpdateTs;
        const heatBids = book.bids.slice(0, 60);
        const heatAsks = book.asks.slice(0, 60);
        const bidLow = heatBids.length > 0 ? heatBids[heatBids.length - 1][0] : 0;
        const askHigh = heatAsks.length > 0 ? heatAsks[heatAsks.length - 1][0] : Infinity;
        for (const w of ms.walls) {
          if (w.side === 'bid' && w.price < bidLow) heatBids.push([w.price, w.quantity]);
          if (w.side === 'ask' && w.price > askHigh) heatAsks.push([w.price, w.quantity]);
        }

        this.heatmapHistory.push({
          timestamp: this.lastUpdateTs,
          midPrice: ms.midPrice,
          bids: heatBids,
          asks: heatAsks,
          walls: ms.walls,
        });
        if (this.heatmapHistory.length > MAX_HEATMAP_SNAPSHOTS) {
          this.heatmapHistory.shift();
        }
      }
    }

    // Real-data Spoof Detector (reconciles vanished walls against actual @trade fills)
    if (this.settings.spoofDetectorEnabled) {
      const spoofs = this.spoofDetector.processOrderBook(
        this.currentSymbol,
        this.orderBook,
        this.settings.params.wallBtc,
        this.marketData.btcPrice,
        this.marketData.price
      );
      for (const sp of spoofs) {
        const sideLabel = sp.side === 'bid' ? 'ALIŞ' : 'SATIŞ';
        const dirLabel = sp.expectedDirection === 'down' ? 'Baskı ↓' : 'Squeeze ↑';
        const notionalK = Math.round(sp.pulledNotionalUsd / 1000);
        const fillPct = Math.round(sp.fillRatio * 100);
        this.notify(
          `SPOOF · ${sideLabel} DUVARI ÇEKİLDİ · ${sp.symbol}`,
          'warning',
          `$${notionalK}K @ ${formatPrice(sp.price)} · %${fillPct} doldu (${(sp.lifetimeMs / 1000).toFixed(1)}s) · ${dirLabel}`
        );
        this.dirty = true;
      }
    }

    if (this.onDepthUpdate) {
      this.onDepthUpdate(this.orderBook, ms, this.heatmapHistory);
    }

    const ctx = this.buildStrategyContext();
    for (const key of ALL_STRATEGY_KEYS) {
      if (this.settings.activeStrategies[key]) {
        this.strategies[key].analyzeOrderBook(ctx);
      }
    }
    this.dirty = true;
  }

  private async refreshDerivatives(): Promise<void> {
    if (!this.isRunning || this.feedSource !== 'FUTURES') return;
    const prevFundingTime = this.marketData.nextFundingTime;
    const d = await fetchFuturesDerivatives(this.currentSymbol);
    if (d.fundingRate !== undefined) {
      if (this.marketData.fundingRate !== undefined && this.marketData.fundingRate !== d.fundingRate) {
        this.marketData.fundingRatePrev = this.marketData.fundingRate;
      }
      this.marketData.fundingRate = d.fundingRate;
    }
    if (d.markPrice !== undefined) this.marketData.markPrice = d.markPrice;
    if (d.indexPrice !== undefined) this.marketData.indexPrice = d.indexPrice;
    if (
      this.marketData.markPrice !== undefined &&
      this.marketData.indexPrice !== undefined &&
      this.marketData.indexPrice > 0
    ) {
      this.marketData.basisPct =
        ((this.marketData.markPrice - this.marketData.indexPrice) / this.marketData.indexPrice) * 100;
    }
    if (d.nextFundingTime !== undefined) {
      this.marketData.nextFundingTime = d.nextFundingTime;
      // Refresh historical settlements when a funding cycle rolls over or history is missing
      if (
        !this.marketData.fundingRateHistory ||
        (prevFundingTime !== undefined && d.nextFundingTime > prevFundingTime)
      ) {
        const hist = await fetchFundingRateHistory(this.currentSymbol, 30);
        if (hist && this.isRunning) {
          this.marketData.fundingRateHistory = hist;
        }
      }
    }
    if (d.openInterest !== undefined) {
      this.marketData.openInterest = d.openInterest;
      if (this.marketData.price > 0) {
        this.marketData.openInterestUsd = d.openInterest * this.marketData.price;
      }
    }
    this.dirty = true;
  }

  private handleStreamMessage(stream: string, data: Record<string, unknown>): void {
    const parts = stream.split('@');
    const symLower = parts[0];
    const type = parts[1];
    this.lastUpdateTs = Date.now();

    if (type === 'ticker') {
      const price = parseFloat(String(data.c ?? '0'));
      if (symLower === 'btcusdt' && price > 0) {
        this.marketData.btcPrice = price;
        this.symbolPrices['BTCUSDT'] = price;
      }
      if (symLower === this.currentSymbol.toLowerCase() && price > 0) {
        this.marketData.prevPrice = this.marketData.price || price;
        this.marketData.price = price;
        this.marketData.change24h = parseFloat(String(data.P ?? '0'));
        this.marketData.volume24h = parseFloat(String(data.q ?? '0'));
        this.marketData.high24h = parseFloat(String(data.h ?? '0'));
        this.marketData.low24h = parseFloat(String(data.l ?? '0'));
        if (this.marketData.openInterest) {
          this.marketData.openInterestUsd = this.marketData.openInterest * price;
        }
        this.checkAutoCloseSignals(price, this.currentSymbol);
        this.dirty = true;
      }
      return;
    }

    if (type.startsWith('depth')) {
      const rawBids = (data.b ?? data.bids) as [string, string][] | undefined;
      const rawAsks = (data.a ?? data.asks) as [string, string][] | undefined;
      if (!Array.isArray(rawBids) || !Array.isArray(rawAsks)) return;

      const hasDiffIds = data.U !== undefined && data.u !== undefined;
      if (hasDiffIds) {
        const res = this.orderBookManager.processDiff({
          firstUpdateId: Number(data.U),
          finalUpdateId: Number(data.u),
          prevFinalUpdateId: data.pu !== undefined ? Number(data.pu) : undefined,
          bids: rawBids,
          asks: rawAsks,
          timestamp: this.lastUpdateTs,
        });
        if (res.needsResync) {
          void this.syncDepthSnapshot();
        }
        if (res.book) {
          this.applySynchronizedOrderBook(res.book);
        }
        return;
      }

      // Fallback for partial snapshot frames
      const bids: [number, number][] = rawBids.map(([p, q]) => [parseFloat(p), parseFloat(q)]);
      const asks: [number, number][] = rawAsks.map(([p, q]) => [parseFloat(p), parseFloat(q)]);
      this.applySynchronizedOrderBook({
        bids,
        asks,
        lastUpdateId: Number(data.u ?? data.lastUpdateId ?? 0) || null,
        timestamp: this.lastUpdateTs,
      });
      return;
    }

    if (type.startsWith('kline')) {
      const k = data.k as Record<string, unknown> | undefined;
      if (!k) return;
      const eventTime = Number(data.E ?? 0);
      const candle: Candle = {
        time: Number(k.t),
        open: parseFloat(String(k.o)),
        high: parseFloat(String(k.h)),
        low: parseFloat(String(k.l)),
        close: parseFloat(String(k.c)),
        volume: parseFloat(String(k.v)),
        quoteVolume: parseFloat(String(k.q ?? '0')),
        trades: Number(k.n ?? 0),
        takerBuyBaseVolume: parseFloat(String(k.V ?? '0')),
      };
      const isClosed = Boolean(k.x);

      let closedCandleForConfirm: Candle | null = null;
      if (this.candles.length > 0) {
        const last = this.candles[this.candles.length - 1];
        if (last.time === candle.time) {
          // Keep fresher @trade tick close/high/low if kline snapshot is older than latest trade
          if (!isClosed && this.lastTradeTs > eventTime && eventTime > 0) {
            candle.high = Math.max(candle.high, last.high);
            candle.low = Math.min(candle.low, last.low);
            candle.close = last.close;
          }
          this.candles[this.candles.length - 1] = candle;
          if (isClosed) closedCandleForConfirm = candle;
        } else if (candle.time > last.time) {
          // Candle rolled over — if a k.x=true packet was missed, confirm against the finished candle
          closedCandleForConfirm = last;
          this.candles.push(candle);
          if (this.candles.length > 500) this.candles.shift();
        } else {
          // Out-of-order older kline packet; ignore so live chart never jumps backwards
          return;
        }
      } else {
        this.candles.push(candle);
        if (isClosed) closedCandleForConfirm = candle;
      }

      if (isClosed || closedCandleForConfirm) {
        this.recalculateIndicators();
      }
      if (closedCandleForConfirm && this.pendingSignals.length > 0) {
        this.evaluatePendingSignalsOnClose(closedCandleForConfirm);
      }
      if (this.onCandleUpdate) {
        this.onCandleUpdate(candle, this.indicators);
      }
      if (isClosed || this.lastTradeTs <= eventTime) {
        this.marketData.prevPrice = this.marketData.price || candle.close;
        this.marketData.price = candle.close;
        this.checkAutoCloseSignals(candle.close, this.currentSymbol);
      }
      this.dirty = true;
      return;
    }

    if (type === 'trade' || type === 'aggTrade') {
      const price = parseFloat(String(data.p));
      const qty = parseFloat(String(data.q));
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty)) return;
      const isBuyerMaker = Boolean(data.m);
      const ts = Number(data.T ?? data.E ?? this.lastUpdateTs);
      const trade: AggTrade = {
        price,
        quantity: qty,
        isBuyerMaker,
        timestamp: ts,
        notional: price * qty,
      };
      if (this.settings.spoofDetectorEnabled) {
        this.spoofDetector.recordTrade(trade);
      }

      // Update live market price on every single @trade tick
      const prevPrice = this.marketData.price || price;
      this.marketData.prevPrice = prevPrice;
      this.marketData.price = price;
      this.lastTradeTs = Math.max(this.lastTradeTs, ts);
      if (symLower === 'btcusdt') {
        this.marketData.btcPrice = price;
      }
      if (this.marketData.openInterest) {
        this.marketData.openInterestUsd = this.marketData.openInterest * price;
      }

      // Direct zero-latency DOM tick callback for ticker + header price
      if (this.onTickUpdate) {
        this.onTickUpdate(price, prevPrice, isBuyerMaker);
      }

      // Tick-by-tick chart candle update using @trade executions
      const bucketTime = snapTimestampToCandle(ts, this.currentTimeframe);
      if (this.candles.length > 0) {
        const last = this.candles[this.candles.length - 1];
        if (last.time === bucketTime) {
          const liveCandle: Candle = {
            ...last,
            high: Math.max(last.high, price),
            low: Math.min(last.low, price),
            close: price,
            volume: last.volume + qty,
          };
          this.candles[this.candles.length - 1] = liveCandle;
          if (this.onCandleUpdate) {
            this.onCandleUpdate(liveCandle, this.indicators);
          }
        } else if (bucketTime > last.time) {
          const nextCandle: Candle = {
            time: bucketTime,
            open: price,
            high: price,
            low: price,
            close: price,
            volume: qty,
          };
          this.candles.push(nextCandle);
          if (this.candles.length > 500) this.candles.shift();
          if (this.onCandleUpdate) {
            this.onCandleUpdate(nextCandle, this.indicators);
          }
        }
      }

      // Check TP/SL immediately on exact trade print
      this.checkAutoCloseSignals(price, this.currentSymbol);

      this.cvdSession += isBuyerMaker ? -qty : qty;
      this.tradesWindow.push(trade);
      const cutoff30 = ts - 30_000;
      while (this.tradesWindow.length > 0 && this.tradesWindow[0].timestamp < cutoff30) {
        this.tradesWindow.shift();
      }

      this.velocityWindow.push({ ts, price });
      const cutoff2 = ts - 2000;
      while (this.velocityWindow.length > 0 && this.velocityWindow[0].ts < cutoff2) {
        this.velocityWindow.shift();
      }

      const ctx = this.buildStrategyContext();
      for (const key of ALL_STRATEGY_KEYS) {
        if (this.settings.activeStrategies[key]) {
          this.strategies[key].processTrade(ctx, trade);
        }
      }
      this.dirty = true;
    }
  }

  private refreshOrderFlowMetrics(): void {
    const now = Date.now();
    const cutoff5 = now - 5000;
    const cutoff30 = now - 30_000;

    while (this.tradesWindow.length > 0 && this.tradesWindow[0].timestamp < cutoff30) {
      this.tradesWindow.shift();
    }

    let buyVol5 = 0;
    let sellVol5 = 0;
    let delta30 = 0;
    let count5 = 0;
    let notionalSum = 0;
    let largePrintCount5s = 0;

    for (const t of this.tradesWindow) {
      const signed = t.isBuyerMaker ? -t.quantity : t.quantity;
      delta30 += signed;
      if (t.timestamp >= cutoff5) {
        count5++;
        if (t.isBuyerMaker) sellVol5 += t.quantity;
        else buyVol5 += t.quantity;
        notionalSum += t.notional;
        if (t.notional >= 50_000) largePrintCount5s++;
      }
    }

    const totalVol5 = buyVol5 + sellVol5;
    const buyRatio5s = totalVol5 > 0 ? buyVol5 / totalVol5 : 0.5;
    const sellRatio5s = totalVol5 > 0 ? sellVol5 / totalVol5 : 0.5;

    let velocityPct2s = 0;
    if (this.velocityWindow.length >= 2) {
      const first = this.velocityWindow[0].price;
      const last = this.velocityWindow[this.velocityWindow.length - 1].price;
      if (first > 0) velocityPct2s = ((last - first) / first) * 100;
    }
    this.velocityHistory.push(velocityPct2s);
    if (this.velocityHistory.length > 120) this.velocityHistory.shift();
    const velocityZScore = calculateZScore(velocityPct2s, this.velocityHistory);

    this.orderFlow = {
      cvdSession: this.cvdSession,
      delta5s: buyVol5 - sellVol5,
      delta30s: delta30,
      buyRatio5s,
      sellRatio5s,
      tradeIntensity: count5 / 5,
      avgTradeSizeUsd: count5 > 0 ? notionalSum / count5 : 0,
      largePrintCount5s,
      velocityPct2s,
      velocityZScore,
    };
  }

  private runPeriodicAnalysis(): void {
    if (!this.isRunning || this.candles.length < 20) return;
    this.recalculateIndicators();
    const ctx = this.buildStrategyContext();
    for (const key of ALL_STRATEGY_KEYS) {
      if (this.settings.activeStrategies[key]) {
        this.strategies[key].periodicAnalyze(ctx);
      }
    }
    if (this.settings.anomalyScannerEnabled) {
      const anomalies = this.anomalyScanner.scan(
        this.currentSymbol,
        this.candles,
        this.indicators,
        this.microstructure,
        this.marketData.price
      );
      for (const a of anomalies) {
        this.notify(
          `ANOMALİ · ${a.title.toUpperCase()} · ${a.symbol}`,
          a.severity === 'high' ? 'danger' : 'warning',
          a.detail
        );
      }
    }
    this.dirty = true;
  }

  public recalculateIndicators(): void {
    if (this.candles.length === 0) return;
    this.indicators = computeAllIndicators(
      this.candles,
      this.settings.params.rsiPeriod,
      this.settings.params.atrPeriod
    );
    this.dirty = true;
  }

  private buildStrategyContext(): StrategyContext {
    return {
      symbol: this.currentSymbol,
      candles: this.candles,
      indicators: this.indicators,
      marketData: this.marketData,
      orderBook: this.orderBook,
      microstructure: this.microstructure,
      orderFlow: this.orderFlow,
      settings: this.settings,
      propose: (strategy, direction, reason, score) => {
        const res = this.confluenceEngine.propose(strategy, direction, reason, score, this.settings);
        if (res.triggered && res.direction && res.proposals) {
          this.fireSignal(res.direction, res.proposals);
        }
        this.dirty = true;
      },
    };
  }

  private fireSignal(direction: 'buy' | 'sell', proposals: StrategyProposal[]): boolean {
    const price = this.marketData.price;
    if (!price || price <= 0) return false;
    const totalScore = proposals.reduce((sum, p) => sum + p.score, 0);
    const atr = this.indicators.atrLast;

    // 1. Trend Regime Filter: require +2 confluence against strong ADX + SuperTrend trend
    if (this.settings.trendRegimeFilter) {
      const adx = this.indicators.adx.adxLast ?? 0;
      const stDir = this.indicators.superTrendLast?.direction;
      const isCounterTrend =
        (direction === 'buy' && stDir === -1) || (direction === 'sell' && stDir === 1);
      if (adx >= 28 && isCounterTrend && totalScore < this.settings.confluenceThreshold + 2) {
        return false;
      }
    }

    // 2. Active same-direction signal cap & minimum ATR spacing
    const sameDirActive = this.signals.filter(
      (s) => s.status === 'active' && s.symbol === this.currentSymbol && s.direction === direction
    );
    const maxActive = Math.max(1, this.settings.params.maxActivePerDirection || 1);
    if (sameDirActive.length >= maxActive) {
      return false;
    }
    const minDistAtr = this.settings.params.minSignalDistanceAtr ?? 0.8;
    if (minDistAtr > 0 && atr && atr > 0) {
      const tooClose = sameDirActive.some(
        (s) => Math.abs(price - s.price) < atr * minDistAtr
      );
      if (tooClose) return false;
    }

    const now = Date.now();
    const liveCandle = this.candles[this.candles.length - 1];
    const candleTime = liveCandle ? liveCandle.time : snapTimestampToCandle(now, this.currentTimeframe);

    // 3. Candle Close Confirmation System: hold signal until real candle close (k.x === true)
    if (this.settings.candleCloseConfirm) {
      const alreadyPending = this.pendingSignals.some(
        (p) => p.symbol === this.currentSymbol && p.direction === direction && p.candleTime === candleTime
      );
      if (alreadyPending) return false;

      // Signal accepted into confirmation queue — consume cooldown & clear proposals before emitting snapshot
      this.confluenceEngine.commit(direction, now);

      const pending: PendingSignal = {
        id: `pend_${now}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: now,
        candleTime,
        symbol: this.currentSymbol,
        timeframe: this.currentTimeframe,
        feed: this.feedSource,
        direction,
        signalPrice: price,
        score: totalScore,
        proposals: proposals.map((p) => ({ ...p })),
        reason: proposals.map((p) => p.displayName).join(', '),
      };
      this.pendingSignals.unshift(pending);
      if (this.pendingSignals.length > 10) this.pendingSignals.pop();
      this.notify(
        `ONAY BEKLİYOR · ${direction === 'buy' ? 'ALIM' : 'SATIM'} · ${pending.symbol}`,
        'info',
        `Skor: ${totalScore} · Mum kapanışı bekleniyor (${formatPrice(price)})`
      );
      this.emitNow();
      return true;
    }

    // Signal accepted immediately — consume cooldown & clear proposals before emitting snapshot
    this.confluenceEngine.commit(direction, now);
    this.commitSignal(direction, proposals, price, candleTime, totalScore);
    return true;
  }

  private evaluatePendingSignalsOnClose(closedCandle: Candle): void {
    const remaining: PendingSignal[] = [];
    const atr = this.indicators.atrLast;
    const range = Math.max(1e-12, closedCandle.high - closedCandle.low);
    const closePos = (closedCandle.close - closedCandle.low) / range;

    for (const p of this.pendingSignals) {
      if (p.symbol !== this.currentSymbol || closedCandle.time < p.candleTime) {
        remaining.push(p);
        continue;
      }

      const maxAdverseSlip =
        atr && atr > 0 ? atr * 0.35 : p.signalPrice * 0.0015;

      const confirmed =
        p.direction === 'buy'
          ? closedCandle.close >= p.signalPrice - maxAdverseSlip &&
            (closedCandle.close >= closedCandle.open || closePos >= 0.48)
          : closedCandle.close <= p.signalPrice + maxAdverseSlip &&
            (closedCandle.close <= closedCandle.open || closePos <= 0.52);

      if (confirmed) {
        this.confirmationStats.confirmed++;
        this.commitSignal(
          p.direction,
          p.proposals,
          closedCandle.close,
          closedCandle.time,
          p.score,
          `Mum kapanışı teyidi (${formatPrice(p.signalPrice)} → ${formatPrice(closedCandle.close)})`
        );
      } else {
        this.confirmationStats.rejected++;
        this.notify(
          `SAHTE SİNYAL ENGELLENDİ · ${p.symbol}`,
          'warning',
          `${p.direction === 'buy' ? 'ALIM' : 'SATIM'} mum kapanışında teyit alamadı (${formatPrice(closedCandle.close)})`
        );
      }
    }

    this.pendingSignals = remaining;
    this.dirty = true;
  }

  private commitSignal(
    direction: 'buy' | 'sell',
    proposals: StrategyProposal[],
    price: number,
    candleTime: number,
    totalScore: number,
    note?: string
  ): void {
    const now = Date.now();
    const atr = this.indicators.atrLast;
    const rrRatio = this.settings.params.rrRatio || 1.5;

    let slDist: number;
    if (atr && atr > 0) {
      // Confluence-weighted tighter stop when multiple strategies agree
      const atrMultiplier = Math.max(0.85, 1.5 - totalScore / 22);
      slDist = atr * atrMultiplier;
    } else {
      slDist = price * 0.006;
    }
    const tpDist = slDist * rrRatio;
    const tp = direction === 'buy' ? price + tpDist : price - tpDist;
    const sl = direction === 'buy' ? price - slDist : price + slDist;

    const signal: TradingSignal = {
      id: `sig_${now}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
      candleTime,
      symbol: this.currentSymbol,
      timeframe: this.currentTimeframe,
      feed: this.feedSource,
      direction,
      price,
      tp,
      sl,
      rrRatio,
      score: totalScore,
      reason: proposals.map((p) => p.displayName).join(', '),
      contributingStrategies: proposals.map((p) => p.strategy),
      reasonsDetail: proposals.map((p) => ({
        strategy: p.strategy,
        displayName: p.displayName,
        reason: p.reason,
        score: p.score,
      })),
      status: 'active',
      mfePct: 0,
      maePct: 0,
      initialSl: sl,
      initialRisk: Math.abs(price - sl),
      beDone: false,
      trailingStage: 0,
      note,
    };

    this.signals.unshift(signal);
    if (this.signals.length > MAX_SIGNALS) this.signals.pop();
    this.persistSignal(signal);
    this.stats = computePerformanceStats(this.signals);
    this.syncBackgroundTickerWatcher();

    const isWarTrigger = totalScore >= 8;
    this.lastFlash = { type: isWarTrigger ? 'war' : direction, ts: now };

    const prefix = note ? 'TEYİTLİ ' : '';
    this.notify(
      `${prefix}${direction === 'buy' ? 'ALIM' : 'SATIM'} SİNYALİ · ${signal.symbol}`,
      direction === 'buy' ? 'success' : 'danger',
      `Skor: ${totalScore} · Giriş: ${formatPrice(price)} · TP: ${formatPrice(tp)}`
    );

    if (isWarTrigger) {
      this.activateCombatMode();
    } else {
      audioEngine.play(direction);
    }
    this.emitNow();
  }

  public cancelPendingSignal(id: string): void {
    const before = this.pendingSignals.length;
    this.pendingSignals = this.pendingSignals.filter((p) => p.id !== id);
    if (this.pendingSignals.length !== before) {
      this.emitNow();
    }
  }

  private checkAutoCloseSignals(
    livePrice: number,
    targetSymbol: string = this.currentSymbol
  ): void {
    if (!livePrice || livePrice <= 0) return;
    const sym = targetSymbol.toUpperCase();
    this.symbolPrices[sym] = livePrice;
    if (this.signals.length === 0) return;
    const changedSignals: TradingSignal[] = [];
    const bt = this.settings.breakevenTrailing;
    let shouldEmitOnly = false;
    let anyClosed = false;

    for (const s of this.signals) {
      if (s.status !== 'active' || s.symbol.toUpperCase() !== sym) continue;

      const initialSl = s.initialSl ?? s.sl;
      const initialRisk =
        s.initialRisk && s.initialRisk > 0 ? s.initialRisk : Math.abs(s.price - initialSl);
      if (s.initialSl === undefined) s.initialSl = initialSl;
      if (s.initialRisk === undefined && initialRisk > 0) s.initialRisk = initialRisk;

      const rawMovePct =
        s.direction === 'buy'
          ? ((livePrice - s.price) / s.price) * 100
          : ((s.price - livePrice) / s.price) * 100;

      if (rawMovePct > s.mfePct) s.mfePct = rawMovePct;
      if (rawMovePct < s.maePct) s.maePct = rawMovePct;

      // Automatic Breakeven & Continuous Trailing Stop (ratchet-only, never loosens SL)
      if (bt?.enabled && initialRisk > 0 && s.price > 0) {
        const mfeR = ((s.mfePct / 100) * s.price) / initialRisk;
        const beAtR = Math.max(0.2, bt.beAtR || 0.8);
        const trailAfterR = Math.max(beAtR + 0.1, bt.trailAfterR || 1.5);
        const trailToR = Math.max(0.1, bt.trailToR || 0.5);

        // Stage 2: Trailing lock after trailAfterR reached
        if (mfeR >= trailAfterR) {
          const trailGapR = Math.max(0.35, trailAfterR - trailToR);
          const targetLockR = Math.max(trailToR, mfeR - trailGapR);
          const candidateSl =
            s.direction === 'buy'
              ? s.price + initialRisk * targetLockR
              : s.price - initialRisk * targetLockR;
          const minStep = initialRisk * 0.05;

          const improved =
            s.direction === 'buy'
              ? candidateSl > s.sl + minStep && candidateSl < livePrice
              : candidateSl < s.sl - minStep && candidateSl > livePrice;

          if (improved) {
            const firstTrail = (s.trailingStage ?? 0) < 2;
            s.sl = candidateSl;
            s.beDone = true;
            s.trailingStage = 2;
            changedSignals.push(s);
            shouldEmitOnly = true;
            if (firstTrail) {
              this.notify(
                `TRAILING STOP AKTİF · ${s.symbol}`,
                'info',
                `SL → ${formatPrice(s.sl)} (+${targetLockR.toFixed(2)}R kilitlendi)`
              );
            }
          }
        }
        // Stage 1: Breakeven move (+small fee buffer)
        else if (!s.beDone && mfeR >= beAtR) {
          const beBuffer = Math.max(s.price * 0.0004, initialRisk * 0.05);
          const candidateSl =
            s.direction === 'buy' ? s.price + beBuffer : s.price - beBuffer;

          const improved =
            s.direction === 'buy'
              ? candidateSl > s.sl && candidateSl < livePrice
              : candidateSl < s.sl && candidateSl > livePrice;

          if (improved) {
            s.sl = candidateSl;
            s.beDone = true;
            s.trailingStage = Math.max(s.trailingStage ?? 0, 1);
            changedSignals.push(s);
            shouldEmitOnly = true;
            this.notify(
              `BREAKEVEN AKTİF · ${s.symbol}`,
              'info',
              `SL maliyete çekildi: ${formatPrice(s.sl)} (+${beAtR.toFixed(1)}R görüldü)`
            );
          }
        }
      }

      if (s.direction === 'buy') {
        if (livePrice >= s.tp) {
          this.finalizeSignal(s, 'tp', livePrice);
          changedSignals.push(s);
          anyClosed = true;
        } else if (livePrice <= s.sl) {
          this.finalizeStopExit(s, livePrice);
          changedSignals.push(s);
          anyClosed = true;
        }
      } else {
        if (livePrice <= s.tp) {
          this.finalizeSignal(s, 'tp', livePrice);
          changedSignals.push(s);
          anyClosed = true;
        } else if (livePrice >= s.sl) {
          this.finalizeStopExit(s, livePrice);
          changedSignals.push(s);
          anyClosed = true;
        }
      }
    }

    if (changedSignals.length > 0) {
      if (storageDb.isAvailable()) {
        void storageDb.putSignalsBulk(changedSignals);
      } else {
        this.saveSignals();
      }
      const prevDriftEvents = this.stats.cusum.driftEvents;
      const prevClosed = this.stats.closed;
      this.stats = computePerformanceStats(this.signals);
      if (this.stats.closed > prevClosed) {
        this.checkCusumDriftAlert(prevDriftEvents);
      }
      if (anyClosed) {
        this.syncBackgroundTickerWatcher();
      }
      this.emitNow();
    } else if (shouldEmitOnly) {
      this.dirty = true;
    }
  }

  private checkCusumDriftAlert(prevDriftEvents: number): void {
    if (!this.settings.cusumDriftEnabled) return;
    const c = this.stats.cusum;
    if (c.driftEvents <= prevDriftEvents) return;

    const baseStr = `${c.baselineMeanR >= 0 ? '+' : ''}${c.baselineMeanR.toFixed(2)}R`;
    const recStr = `${c.recentMeanR >= 0 ? '+' : ''}${c.recentMeanR.toFixed(2)}R`;
    if (c.status === 'negative_drift') {
      this.notify(
        'CUSUM PERFORMANS SAPMASI · NEGATİF',
        'warning',
        `İstatistiksel düşüş tespit edildi (Taban: ${baseStr} → Son: ${recStr})`
      );
    } else if (c.status === 'positive_drift') {
      this.notify(
        'CUSUM REJİM ARTIŞI · POZİTİF',
        'success',
        `İstatistiksel performans artışı (Taban: ${baseStr} → Son: ${recStr})`
      );
    }
  }

  private finalizeStopExit(s: TradingSignal, exitPrice: number): void {
    const initialRisk =
      s.initialRisk && s.initialRisk > 0 ? s.initialRisk : Math.abs(s.price - (s.initialSl ?? s.sl));
    const moveR =
      initialRisk > 0
        ? (s.direction === 'buy' ? exitPrice - s.price : s.price - exitPrice) / initialRisk
        : 0;

    if ((s.trailingStage ?? 0) >= 2 && moveR > 0) {
      this.finalizeSignal(s, 'closed', exitPrice, 'trailing');
    } else if (s.beDone && moveR >= -0.15) {
      this.finalizeSignal(s, 'closed', exitPrice, 'breakeven');
    } else {
      this.finalizeSignal(s, 'sl', exitPrice);
    }
  }

  private finalizeSignal(
    s: TradingSignal,
    status: SignalStatus,
    exitPrice: number,
    exitTag?: 'breakeven' | 'trailing'
  ): void {
    s.status = status;
    s.closedAt = Date.now();
    s.closePrice = exitPrice;
    const rawPct =
      s.direction === 'buy'
        ? ((exitPrice - s.price) / s.price) * 100
        : ((s.price - exitPrice) / s.price) * 100;
    s.realizedPct = rawPct;
    const riskAbs =
      s.initialRisk && s.initialRisk > 0 ? s.initialRisk : Math.abs(s.price - (s.initialSl ?? s.sl));
    s.realizedR =
      riskAbs > 0
        ? (s.direction === 'buy' ? exitPrice - s.price : s.price - exitPrice) / riskAbs
        : status === 'tp'
          ? s.rrRatio
          : -1;

    if (status === 'tp') {
      audioEngine.play('tp');
      this.lastFlash = { type: 'tp', ts: Date.now() };
      this.notify(
        `TP VURULDU · ${s.symbol}`,
        'success',
        `${formatPercent(rawPct)} (${s.realizedR >= 0 ? '+' : ''}${s.realizedR.toFixed(2)}R)`
      );
    } else if (status === 'sl') {
      audioEngine.play('sl');
      this.lastFlash = { type: 'sl', ts: Date.now() };
      this.notify(
        `SL TETİKLENDİ · ${s.symbol}`,
        'danger',
        `${formatPercent(rawPct)} (${s.realizedR.toFixed(2)}R)`
      );
    } else if (exitTag === 'trailing') {
      audioEngine.play('tp');
      this.lastFlash = { type: 'tp', ts: Date.now() };
      this.notify(
        `TRAILING KÂR KİLİDİ · ${s.symbol}`,
        'success',
        `${formatPercent(rawPct)} (${s.realizedR >= 0 ? '+' : ''}${s.realizedR.toFixed(2)}R)`
      );
    } else if (exitTag === 'breakeven') {
      triggerHaptic(8);
      this.notify(
        `BREAKEVEN KAPANIŞ · ${s.symbol}`,
        'info',
        `${formatPercent(rawPct)} (${s.realizedR >= 0 ? '+' : ''}${s.realizedR.toFixed(2)}R)`
      );
    } else {
      this.notify(`Sinyal kapatıldı · ${s.symbol}`, 'info', `${formatPercent(rawPct)}`);
    }
  }

  public manualMarkSignal(signalId: string, status: SignalStatus): void {
    const sig = this.signals.find((s) => s.id === signalId);
    if (!sig || sig.status !== 'active') return;
    const liveForSym =
      sig.symbol.toUpperCase() === this.currentSymbol.toUpperCase() && this.marketData.price > 0
        ? this.marketData.price
        : this.symbolPrices[sig.symbol.toUpperCase()];
    const exitPrice =
      status === 'tp'
        ? sig.tp
        : status === 'sl'
          ? sig.sl
          : liveForSym && liveForSym > 0
            ? liveForSym
            : sig.price;
    this.finalizeSignal(sig, status, exitPrice);
    this.persistSignal(sig);
    const prevDriftEvents = this.stats.cusum.driftEvents;
    this.stats = computePerformanceStats(this.signals);
    this.checkCusumDriftAlert(prevDriftEvents);
    this.syncBackgroundTickerWatcher();
    this.emitNow();
  }

  public updateSignalAnnotation(signalId: string, note: string, tags: string[]): void {
    const sig = this.signals.find((s) => s.id === signalId);
    if (!sig) return;

    const cleanNote = note.trim().slice(0, 240);
    const seen = new Set<string>();
    const cleanTags: string[] = [];
    for (const raw of tags) {
      const t = raw.trim().toLowerCase().slice(0, 24);
      if (!t || seen.has(t)) continue;
      seen.add(t);
      cleanTags.push(t);
      if (cleanTags.length >= 6) break;
    }

    sig.note = cleanNote || undefined;
    sig.tags = cleanTags.length > 0 ? cleanTags : undefined;
    this.persistSignal(sig);
    this.stats = computePerformanceStats(this.signals);
    this.emitNow();
  }

  public clearAllSignals(): void {
    this.signals = [];
    localStorage.removeItem(STORAGE_SIGNALS);
    void storageDb.clearSignals();
    this.stats = computePerformanceStats([]);
    this.syncBackgroundTickerWatcher();
    this.notify('Tüm sinyal geçmişi silindi', 'info');
    this.emitNow();
  }

  public updateSettings(next: TradingSettings, persist = true): void {
    const wasConfirming = this.settings.candleCloseConfirm;
    this.settings = {
      ...next,
      params: { ...next.params },
      cooldowns: { ...next.cooldowns },
      breakevenTrailing: { ...next.breakevenTrailing },
      activeStrategies: { ...next.activeStrategies },
    };
    if (wasConfirming && !this.settings.candleCloseConfirm) {
      this.pendingSignals = [];
    }
    audioEngine.setEnabled(this.settings.soundEnabled);
    if (persist) {
      this.saveSettings();
    }
    this.recalculateIndicators();
    this.emitNow();
  }

  public toggleStrategy(key: StrategyKey, enabled: boolean): void {
    this.settings = {
      ...this.settings,
      activeStrategies: {
        ...this.settings.activeStrategies,
        [key]: enabled,
      },
    };
    const meta = STRATEGY_METADATA.find((m) => m.key === key);
    this.notify(`${meta?.displayName ?? key} ${enabled ? 'aktif' : 'pasif'}`, 'info');
    this.emitNow();
  }

  public setSoundEnabled(enabled: boolean): void {
    this.settings = { ...this.settings, soundEnabled: enabled };
    audioEngine.setEnabled(enabled);
    this.saveSettings();
    this.emitNow();
  }

  public resetAllSettingsAndData(): void {
    localStorage.removeItem(STORAGE_SETTINGS);
    localStorage.removeItem(STORAGE_SIGNALS);
    void storageDb.clearAll();
    this.settings = createDefaultSettings();
    audioEngine.setEnabled(this.settings.soundEnabled);
    this.signals = [];
    this.pendingSignals = [];
    this.symbolPrices = {};
    this.confirmationStats = { confirmed: 0, rejected: 0 };
    this.stats = computePerformanceStats([]);
    this.confluenceEngine.reset();
    for (const k of ALL_STRATEGY_KEYS) this.strategies[k].reset();
    this.stop();
    this.notify('Tüm ayarlar ve veriler sıfırlandı', 'info');
    this.emitNow();
  }

  public activateCombatMode(): void {
    if (!this.combatModeActive) {
      this.combatModeActive = true;
      audioEngine.play('combat');
      this.notify('SAVAŞ MODU AKTİF', 'warning', 'Yüksek uyum skoru (≥8) tespit edildi!');
      this.emitNow();
    }
  }

  public deactivateCombatMode(): void {
    if (this.combatModeActive) {
      this.combatModeActive = false;
      this.emitNow();
    }
  }

  private mergeSettingsWithDefaults(saved: Partial<TradingSettings>): TradingSettings {
    const defaults = createDefaultSettings();
    return {
      ...defaults,
      ...saved,
      params: { ...defaults.params, ...(saved.params ?? {}) },
      cooldowns: { ...defaults.cooldowns, ...(saved.cooldowns ?? {}) },
      breakevenTrailing: { ...defaults.breakevenTrailing, ...(saved.breakevenTrailing ?? {}) },
      activeStrategies: { ...defaults.activeStrategies, ...(saved.activeStrategies ?? {}) },
    };
  }

  private saveSettings(): void {
    if (storageDb.isAvailable()) {
      void storageDb.putSettings(this.settings);
      return;
    }
    try {
      localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(this.settings));
    } catch {
      // ignore storage quota
    }
  }

  private loadSettings(): TradingSettings {
    const defaults = createDefaultSettings();
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS);
      if (!raw) return defaults;
      const saved = JSON.parse(raw) as Partial<TradingSettings>;
      return this.mergeSettingsWithDefaults(saved);
    } catch {
      return defaults;
    }
  }

  private persistSignal(signal: TradingSignal): void {
    if (storageDb.isAvailable()) {
      void storageDb.putSignal(signal);
      return;
    }
    this.saveSignals();
  }

  private saveSignals(): void {
    try {
      localStorage.setItem(STORAGE_SIGNALS, JSON.stringify(this.signals));
    } catch {
      // ignore storage quota
    }
  }

  private loadSignals(): TradingSignal[] {
    try {
      const raw = localStorage.getItem(STORAGE_SIGNALS);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as TradingSignal[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
}
