export type ThemeMode = 'dark' | 'light' | 'war';
export type FeedSource = 'FUTURES' | 'SPOT';
export type ConnectionStatus = 'offline' | 'connecting' | 'online' | 'reconnecting';
export type SignalDirection = 'buy' | 'sell';
export type SignalStatus = 'active' | 'tp' | 'sl' | 'closed';
export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d';

export interface Candle {
  time: number; // ms epoch
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume?: number;
  trades?: number;
  takerBuyBaseVolume?: number;
}

export interface AggTrade {
  price: number;
  quantity: number;
  isBuyerMaker: boolean; // true = aggressive sell, false = aggressive buy
  timestamp: number; // ms
  notional: number;
}

export type OrderBookLevel = [price: number, quantity: number];

export interface OrderBook {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  lastUpdateId: number | null;
  timestamp: number;
}

export interface WallInfo {
  side: 'bid' | 'ask';
  price: number;
  quantity: number;
  notionalUsd: number;
  distancePct: number;
}

export interface SpoofEvent {
  id: string;
  timestamp: number;
  symbol: string;
  side: 'bid' | 'ask';
  expectedDirection: 'up' | 'down'; // bid spoof pulled -> down, ask spoof pulled -> up
  price: number;
  pulledQty: number;
  pulledNotionalUsd: number;
  fillRatio: number; // 0..1 actual @trade fill ratio vs removed quantity
  lifetimeMs: number;
  distancePct: number;
}

export type AnomalyType =
  | 'volume_spike'
  | 'price_shock'
  | 'wash_trading'
  | 'stop_hunt'
  | 'book_manipulation';

export interface MarketAnomaly {
  id: string;
  timestamp: number;
  symbol: string;
  type: AnomalyType;
  severity: 'low' | 'medium' | 'high';
  title: string;
  detail: string;
  metricValue: number;
}

export interface MarketAnomalyReport {
  riskScore: number; // 0..100
  level: 'normal' | 'elevated' | 'critical';
  activeCount: number;
  recent: MarketAnomaly[];
}

export interface LiquidityGap {
  side: 'bid' | 'ask';
  fromPrice: number;
  toPrice: number;
  gapPct: number;
}

export interface OrderBookMicrostructure {
  bestBid: number;
  bestAsk: number;
  midPrice: number;
  microPrice: number;
  microPriceSkewPct: number;
  spreadAbs: number;
  spreadBps: number;
  spreadZScore: number;
  bidVolTotal: number;
  askVolTotal: number;
  weightedImbalance: number; // -1 (heavy ask) to +1 (heavy bid)
  top5Ratio: number; // bid / ask ratio
  ofi: number; // Cont-Kukanov-Stoikov Order Flow Imbalance
  ofiNormalized: number; // -1 to +1
  depthLevels: number; // Number of synchronized levels per side
  walls: WallInfo[];
  gaps: LiquidityGap[];
}

export interface HeatmapSnapshot {
  timestamp: number;
  midPrice: number;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  walls: WallInfo[];
}

export interface MarketData {
  symbol: string;
  price: number;
  prevPrice: number;
  change24h: number;
  volume24h: number;
  high24h?: number;
  low24h?: number;
  btcPrice: number;
  fundingRate?: number;
  fundingRatePrev?: number;
  fundingRateHistory?: number[];
  markPrice?: number;
  indexPrice?: number;
  basisPct?: number;
  nextFundingTime?: number;
  openInterest?: number;
  openInterestUsd?: number;
}

export interface VolumeProfileBin {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
}

export interface VolumeProfileResult {
  bins: VolumeProfileBin[];
  poc: number;
  vah: number;
  val: number;
  totalVolume: number;
}

export interface SuperTrendPoint {
  time: number;
  value: number;
  direction: 1 | -1; // 1 = bullish, -1 = bearish
}

export interface IndicatorSnapshot {
  rsi: number[];
  rsiLast: number | null;
  atr: number[];
  atrLast: number | null;
  ema9: number[];
  ema20: number[];
  ema21: number[];
  ema50: number[];
  ema200: number[];
  sma20: number | null;
  sma50: number | null;
  volSma20: number | null;
  volZScore: number | null;
  macd: {
    line: number[];
    signal: number[];
    histogram: number[];
  };
  bollinger: {
    upper: number[];
    middle: number[];
    lower: number[];
    widthPct: number | null;
  };
  keltner: {
    upper: number[];
    middle: number[];
    lower: number[];
  };
  squeezeActive: boolean;
  squeezeFired: 'bull' | 'bear' | null;
  adx: {
    adx: number[];
    plusDI: number[];
    minusDI: number[];
    adxLast: number | null;
    plusDILast: number | null;
    minusDILast: number | null;
  };
  superTrend: SuperTrendPoint[];
  superTrendLast: SuperTrendPoint | null;
  vwap: number | null;
  vwapSeries: { time: number; value: number; upper1: number; lower1: number; upper2: number; lower2: number }[];
  vwapStd: number | null;
  vwapZScore: number | null;
  volumeProfile: VolumeProfileResult | null;
}

export interface OrderFlowStats {
  cvdSession: number;
  delta5s: number;
  delta30s: number;
  buyRatio5s: number; // 0..1
  sellRatio5s: number; // 0..1
  tradeIntensity: number; // trades / sec in last 5s
  avgTradeSizeUsd: number;
  largePrintCount5s: number;
  velocityPct2s: number;
  velocityZScore: number;
}

export type StrategyKey =
  | 'wallBounce'
  | 'velocityScalping'
  | 'rsiDivergence'
  | 'orderFlowMomentum'
  | 'liquidityGaps'
  | 'fibonacciRetracement'
  | 'volumeProfile'
  | 'smartMoneyConcepts'
  | 'divergenceDetection'
  | 'breakoutPattern'
  | 'supportResistance'
  | 'marketStructure'
  | 'institutionalOrderFlow'
  | 'microSpreadArbitrage'
  | 'vwapReversion'
  | 'superTrend'
  | 'cvdAbsorption'
  | 'emaRibbonSqueeze'
  | 'fundingRateReversal'
  | 'candleCharacter'
  | 'volatilityBreakout';

export interface StrategyMeta {
  key: StrategyKey;
  displayName: string;
  category: 'Order Flow' | 'Market Structure' | 'Mean Reversion' | 'Momentum';
  shortDesc: string;
  defaultWeight: number;
  defaultActive: boolean;
}

export interface StrategyProposal {
  strategy: StrategyKey;
  displayName: string;
  direction: SignalDirection;
  reason: string;
  score: number;
  timestamp: number;
}

export interface TradingSignal {
  id: string;
  timestamp: number; // signal created ms
  candleTime: number; // snapped candle open time ms for chart markers
  symbol: string;
  timeframe: Timeframe;
  feed: FeedSource;
  direction: SignalDirection;
  price: number;
  tp: number;
  sl: number;
  rrRatio: number;
  score: number;
  reason: string;
  contributingStrategies: StrategyKey[];
  reasonsDetail: { strategy: StrategyKey; displayName: string; reason: string; score: number }[];
  status: SignalStatus;
  closedAt?: number;
  closePrice?: number;
  realizedPct?: number;
  realizedR?: number;
  mfePct: number; // Max favorable excursion %
  maePct: number; // Max adverse excursion %
  initialSl?: number;
  initialRisk?: number;
  beDone?: boolean;
  trailingStage?: number; // 0 = initial, 1 = breakeven, 2 = trailing lock
  note?: string;
  tags?: string[];
}

export const SIGNAL_PRESET_TAGS = [
  'haber',
  'likidite avı',
  'breakout',
  'stop hunt',
  'funding',
  'retest',
  'sahte kırılım',
] as const;

export interface PendingSignal {
  id: string;
  createdAt: number;
  candleTime: number;
  symbol: string;
  timeframe: Timeframe;
  feed: FeedSource;
  direction: SignalDirection;
  signalPrice: number;
  score: number;
  proposals: StrategyProposal[];
  reason: string;
}

export interface ConfirmationStats {
  confirmed: number;
  rejected: number;
}

export interface StrategyAttribution {
  key: StrategyKey;
  displayName: string;
  total: number;
  tp: number;
  sl: number;
  closed: number;
  wins: number;
  losses: number;
  winRate: number; // R-based: wins / (wins + losses) * 100
  avgR: number;
}

export interface TagAttribution {
  tag: string;
  total: number;
  closed: number;
  wins: number;
  losses: number;
  winRate: number;
  avgR: number;
  cumulativeR: number;
}

export interface CUSUMDriftState {
  status: 'insufficient' | 'stable' | 'negative_drift' | 'positive_drift';
  sampleSize: number;
  minSamples: number;
  baselineMeanR: number;
  recentMeanR: number;
  cPlus: number;
  cMinus: number;
  thresholdH: number;
  driftEvents: number;
  lastDriftAt: number | null;
}

export interface PerformanceStats {
  total: number;
  active: number;
  closed: number;
  tp: number;
  sl: number;
  winCount: number;
  lossCount: number;
  flatCount: number;
  winRate: number; // R-based: winCount / (winCount + lossCount) * 100 (includes trailing/breakeven/manual closes)
  tpSlWinRate: number; // Strict TP / (TP + SL) * 100
  profitFactor: number | null;
  expectancyR: number;
  avgWinR: number;
  avgLossR: number;
  cumulativePnlPct: number;
  cumulativeR: number;
  maxDrawdownPct: number;
  sharpeLike: number | null;
  currentStreak: number; // positive = win streak, negative = loss streak
  bestWinStreak: number;
  attributions: StrategyAttribution[];
  tagAttributions: TagAttribution[];
  cusum: CUSUMDriftState;
}

export interface TradingSettings {
  confluenceThreshold: number;
  params: {
    rsiPeriod: number;
    atrPeriod: number;
    wallBtc: number;
    rrRatio: number;
    maxActivePerDirection: number;
    minSignalDistanceAtr: number;
  };
  cooldowns: {
    signalMs: number;
    sameDirectionMs: number;
    oppositeDirectionMs: number;
    reverseHysteresisPoints: number;
    proposalTimeoutMs: number;
    strategyProposalMs: number;
  };
  trendRegimeFilter: boolean;
  candleCloseConfirm: boolean;
  spoofDetectorEnabled: boolean;
  cusumDriftEnabled: boolean;
  anomalyScannerEnabled: boolean;
  breakevenTrailing: {
    enabled: boolean;
    beAtR: number;
    trailAfterR: number;
    trailToR: number;
  };
  soundEnabled: boolean;
  activeStrategies: Record<StrategyKey, boolean>;
}

export interface ChartOverlayConfig {
  ema20: boolean;
  ema50: boolean;
  vwap: boolean;
  superTrend: boolean;
  volumeProfile: boolean;
  activeLevels: boolean;
}

export interface ToastNotification {
  id: string;
  message: string;
  detail?: string;
  type: 'success' | 'danger' | 'warning' | 'info';
  timestamp: number;
}

export interface ConfluenceState {
  buyScore: number;
  sellScore: number;
  threshold: number;
  buyThreshold: number;
  sellThreshold: number;
  lastSignalDirection: SignalDirection | null;
  reverseHysteresisPoints: number;
  proposals: StrategyProposal[];
  proposalExpiresInMs: number;
  globalCooldownRemainingMs: number;
  buyCooldownRemainingMs: number;
  sellCooldownRemainingMs: number;
  buyOppositeCooldownRemainingMs: number;
  sellOppositeCooldownRemainingMs: number;
}

export interface EngineSnapshot {
  isRunning: boolean;
  feedSource: FeedSource;
  connectionStatus: ConnectionStatus;
  connectionMessage: string;
  connectionErrorReason?: string | null;
  currentSymbol: string;
  currentTimeframe: Timeframe;
  marketData: MarketData;
  symbolPrices: Record<string, number>;
  orderBook: OrderBook;
  microstructure: OrderBookMicrostructure | null;
  recentSpoofs: SpoofEvent[];
  anomalyReport: MarketAnomalyReport;
  indicators: IndicatorSnapshot;
  orderFlow: OrderFlowStats;
  confluence: ConfluenceState;
  pendingSignals: PendingSignal[];
  confirmationStats: ConfirmationStats;
  signals: TradingSignal[];
  stats: PerformanceStats;
  settings: TradingSettings;
  combatModeActive: boolean;
  candleCount: number;
  lastUpdateTs: number;
  isStaleData: boolean;
  lastFlash: { type: 'buy' | 'sell' | 'tp' | 'sl' | 'war'; ts: number } | null;
}

export const COMMON_SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'ORDIUSDT',
  'FUNUSDT',
  'ENAUSDT',
  'ADAUSDT',
  'DOGEUSDT',
  'LTCUSDT',
  'AVAXUSDT',
] as const;

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];
