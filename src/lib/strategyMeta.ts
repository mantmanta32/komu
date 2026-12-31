import type { StrategyKey, StrategyMeta } from '../types/trading';

export const STRATEGY_METADATA: StrategyMeta[] = [
  {
    key: 'wallBounce',
    displayName: 'Wall Bounce',
    category: 'Order Flow',
    shortDesc: 'Gerçek BTC notional bazlı balina emir duvarı ve yakınlık tepkisi',
    defaultWeight: 3,
    defaultActive: true,
  },
  {
    key: 'velocityScalping',
    displayName: 'Velocity Scalping',
    category: 'Order Flow',
    shortDesc: 'Tick hızı, OLS ivme eğimi ve hacim Z-skoru onaylı scalping',
    defaultWeight: 4,
    defaultActive: true,
  },
  {
    key: 'rsiDivergence',
    displayName: 'RSI Divergence',
    category: 'Mean Reversion',
    shortDesc: 'Wilder RSI eğimi ile fiyat tepe/dip uyuşmazlık ve bölge filtresi',
    defaultWeight: 5,
    defaultActive: true,
  },
  {
    key: 'orderFlowMomentum',
    displayName: 'Order Flow Momentum',
    category: 'Order Flow',
    shortDesc: 'Gerçek taker alım/satım CVD deltası ve agresif akış baskısı',
    defaultWeight: 4,
    defaultActive: true,
  },
  {
    key: 'liquidityGaps',
    displayName: 'Liquidity Gaps',
    category: 'Order Flow',
    shortDesc: 'Emir defteri fiyat kademe boşluğu ve likidite vakum tespiti',
    defaultWeight: 3,
    defaultActive: true,
  },
  {
    key: 'breakoutPattern',
    displayName: 'Breakout Pattern',
    category: 'Momentum',
    shortDesc: 'Donchian kanal kırılımı + hacim Z-skoru ve gövde momentum onayı',
    defaultWeight: 4,
    defaultActive: false,
  },
  {
    key: 'supportResistance',
    displayName: 'Support Resistance',
    category: 'Market Structure',
    shortDesc: 'Çoklu temaslı kümelenmiş destek/direnç ve fitil ret geometrisi',
    defaultWeight: 3,
    defaultActive: false,
  },
  {
    key: 'fibonacciRetracement',
    displayName: 'Fibonacci Retracement',
    category: 'Market Structure',
    shortDesc: 'İmpuls dalgası 0.382 / 0.5 / 0.618 / 0.786 altın cep dönüş onayı',
    defaultWeight: 3,
    defaultActive: false,
  },
  {
    key: 'volumeProfile',
    displayName: 'Volume Profile',
    category: 'Market Structure',
    shortDesc: 'Gerçek VPVR (POC / VAH / VAL) bölge reddi ve hacim spike analizi',
    defaultWeight: 4,
    defaultActive: false,
  },
  {
    key: 'smartMoneyConcepts',
    displayName: 'Smart Money Concepts',
    category: 'Market Structure',
    shortDesc: 'Fair Value Gap (FVG) + Displacement gövde oranı ve likidite avı',
    defaultWeight: 4,
    defaultActive: false,
  },
  {
    key: 'divergenceDetection',
    displayName: 'Divergence Detection',
    category: 'Mean Reversion',
    shortDesc: 'Çoklu pivot fraktallarında RSI + MACD Histogram düzenli/gizli uyuşmazlık',
    defaultWeight: 5,
    defaultActive: false,
  },
  {
    key: 'marketStructure',
    displayName: 'Market Structure',
    category: 'Market Structure',
    shortDesc: 'HH/HL/LH/LL fraktal yapısı, BOS ve CHoCH kapanış kırılımları',
    defaultWeight: 4,
    defaultActive: false,
  },
  {
    key: 'institutionalOrderFlow',
    displayName: 'Institutional Order Flow',
    category: 'Order Flow',
    shortDesc: 'Cont-Kukanov-Stoikov çok kademeli OFI + mikro-fiyat eğilim skoru',
    defaultWeight: 4,
    defaultActive: false,
  },
  {
    key: 'microSpreadArbitrage',
    displayName: 'Micro Spread Arbitrage',
    category: 'Mean Reversion',
    shortDesc: 'Spread Z-skoru genişlemesi ve mikro-fiyat ortalama dönüşü',
    defaultWeight: 2,
    defaultActive: false,
  },
  {
    key: 'vwapReversion',
    displayName: 'VWAP Reversion',
    category: 'Mean Reversion',
    shortDesc: 'Gerçek seans VWAP ve hacim ağırlıklı ±2σ Z-skoru sapma dönüşü',
    defaultWeight: 4,
    defaultActive: false,
  },
  {
    key: 'superTrend',
    displayName: 'SuperTrend',
    category: 'Momentum',
    shortDesc: 'Gerçek rekürsif Wilder ATR iz süren bant trend dönüşü',
    defaultWeight: 4,
    defaultActive: false,
  },
  {
    key: 'cvdAbsorption',
    displayName: 'CVD Absorption',
    category: 'Order Flow',
    shortDesc: 'Yüksek agresif hacme rağmen fiyatın kırılmadığı balina emilimi',
    defaultWeight: 5,
    defaultActive: true,
  },
  {
    key: 'emaRibbonSqueeze',
    displayName: 'EMA Squeeze Momentum',
    category: 'Momentum',
    shortDesc: 'TTM Squeeze (BB/KC) patlaması + EMA 9/21/50 ve ADX trend onayı',
    defaultWeight: 4,
    defaultActive: true,
  },
];

export const STRATEGY_METADATA_MAP: Record<StrategyKey, StrategyMeta> = STRATEGY_METADATA.reduce(
  (acc, item) => {
    acc[item.key] = item;
    return acc;
  },
  {} as Record<StrategyKey, StrategyMeta>
);

export const ALL_STRATEGY_KEYS: StrategyKey[] = STRATEGY_METADATA.map((s) => s.key);
