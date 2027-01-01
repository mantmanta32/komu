import type {
  AggTrade,
  Candle,
  ConfluenceState,
  IndicatorSnapshot,
  MarketData,
  OrderBook,
  OrderBookMicrostructure,
  OrderFlowStats,
  SignalDirection,
  StrategyKey,
  StrategyProposal,
  TradingSettings,
} from '../types/trading';
import { getDecimalPlaces } from './formatters';
import { calculateLinearSlope, calculateZScore, detectSwingPivots } from './mathEngine';
import { STRATEGY_METADATA_MAP } from './strategyMeta';

export interface StrategyContext {
  symbol: string;
  candles: Candle[];
  indicators: IndicatorSnapshot;
  marketData: MarketData;
  orderBook: OrderBook;
  microstructure: OrderBookMicrostructure | null;
  orderFlow: OrderFlowStats;
  settings: TradingSettings;
  propose: (strategy: StrategyKey, direction: SignalDirection, reason: string, score: number) => void;
}

export abstract class BaseStrategy {
  public readonly key: StrategyKey;
  public readonly displayName: string;
  private lastProposalTime: Record<string, number> = {};

  constructor(key: StrategyKey) {
    this.key = key;
    this.displayName = STRATEGY_METADATA_MAP[key]?.displayName ?? key;
  }

  protected emit(
    ctx: StrategyContext,
    direction: SignalDirection,
    reason: string,
    score: number
  ): void {
    const now = Date.now();
    const lockKey = `${ctx.symbol}-${direction}`;
    const cooldown = ctx.settings.cooldowns.strategyProposalMs || 10_000;
    if (now - (this.lastProposalTime[lockKey] || 0) < cooldown) return;
    this.lastProposalTime[lockKey] = now;
    ctx.propose(this.key, direction, reason, score);
  }

  public analyzeOrderBook(_ctx: StrategyContext): void {
    // Optional override
  }

  public processTrade(_ctx: StrategyContext, _trade: AggTrade): void {
    // Optional override
  }

  public periodicAnalyze(_ctx: StrategyContext): void {
    // Optional override
  }

  public reset(): void {
    this.lastProposalTime = {};
  }
}

/**
 * 1. Wall Bounce — Real BTC-notional whale walls with proximity + micro-price skew
 */
export class WallBounceStrategy extends BaseStrategy {
  private readonly maxDistPct = 0.08;
  constructor() {
    super('wallBounce');
  }
  public override analyzeOrderBook(ctx: StrategyContext): void {
    const ms = ctx.microstructure;
    if (!ms || ms.walls.length === 0) return;
    const dec = getDecimalPlaces(ctx.marketData.price);

    for (const wall of ms.walls) {
      if (wall.distancePct > 0 && wall.distancePct <= this.maxDistPct) {
        const notionalK = Math.round(wall.notionalUsd / 1000);
        if (wall.side === 'ask' && ms.microPriceSkewPct <= 0.01) {
          this.emit(ctx, 'sell', `Satış Duvarı $${notionalK}K @ ${wall.price.toFixed(dec)}`, 3);
          return;
        }
        if (wall.side === 'bid' && ms.microPriceSkewPct >= -0.01) {
          this.emit(ctx, 'buy', `Alış Duvarı $${notionalK}K @ ${wall.price.toFixed(dec)}`, 3);
          return;
        }
      }
    }
  }
}

/**
 * 2. Velocity Scalping — Time-weighted tick velocity + OLS slope acceleration
 */
export class VelocityScalpingStrategy extends BaseStrategy {
  private points: { time: number; price: number; qty: number }[] = [];
  private readonly windowMs = 2500;
  private readonly minPoints = 18;
  private readonly velThresholdPct = 0.09;

  constructor() {
    super('velocityScalping');
  }

  public override reset(): void {
    super.reset();
    this.points = [];
  }

  public override processTrade(ctx: StrategyContext, trade: AggTrade): void {
    const now = trade.timestamp || Date.now();
    this.points.push({ time: now, price: trade.price, qty: trade.quantity });
    const cutoff = now - this.windowMs;
    while (this.points.length > 0 && this.points[0].time < cutoff) {
      this.points.shift();
    }
    if (this.points.length < this.minPoints) return;

    const first = this.points[0].price;
    const last = this.points[this.points.length - 1].price;
    if (first <= 0) return;
    const changePct = ((last - first) / first) * 100;

    if (Math.abs(changePct) < this.velThresholdPct) return;
    const slope = calculateLinearSlope(this.points.map((p) => p.price));

    if (changePct > this.velThresholdPct && slope > 0 && ctx.orderFlow.buyRatio5s >= 0.56) {
      this.emit(ctx, 'buy', `Fiyat Hızı: +${changePct.toFixed(2)}% (Alıcı %${Math.round(ctx.orderFlow.buyRatio5s * 100)})`, 4);
      this.points = [];
    } else if (changePct < -this.velThresholdPct && slope < 0 && ctx.orderFlow.sellRatio5s >= 0.56) {
      this.emit(ctx, 'sell', `Fiyat Hızı: ${changePct.toFixed(2)}% (Satıcı %${Math.round(ctx.orderFlow.sellRatio5s * 100)})`, 4);
      this.points = [];
    }
  }
}

/**
 * 3. RSI Divergence — Wilder RSI vs Price slope with overbought/oversold zone filter
 */
export class RsiDivergenceStrategy extends BaseStrategy {
  constructor() {
    super('rsiDivergence');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const { candles, indicators, settings } = ctx;
    const lookback = Math.max(8, Math.min(30, settings.params.rsiPeriod));
    if (candles.length < lookback + 4 || indicators.rsi.length < lookback + 4) return;

    const lastIdx = candles.length - 1;
    const prevSlice = candles.slice(lastIdx - lookback, lastIdx - 1);
    const prevRsiSlice = indicators.rsi.slice(lastIdx - lookback, lastIdx - 1);

    let prevMaxHigh = -Infinity;
    let prevMaxRsi = -Infinity;
    let prevMinLow = Infinity;
    let prevMinRsi = Infinity;

    for (let i = 0; i < prevSlice.length; i++) {
      const r = prevRsiSlice[i];
      if (!Number.isFinite(r)) continue;
      if (prevSlice[i].high > prevMaxHigh) {
        prevMaxHigh = prevSlice[i].high;
        prevMaxRsi = r;
      }
      if (prevSlice[i].low < prevMinLow) {
        prevMinLow = prevSlice[i].low;
        prevMinRsi = r;
      }
    }

    const curr = candles[lastIdx];
    const currRsi = indicators.rsi[lastIdx];
    if (!Number.isFinite(currRsi) || !Number.isFinite(prevMaxRsi) || !Number.isFinite(prevMinRsi)) return;

    if (curr.high > prevMaxHigh && currRsi < prevMaxRsi - 2.5 && prevMaxRsi >= 58) {
      this.emit(ctx, 'sell', `RSI Ayı Uyuşmazlığı (${prevMaxRsi.toFixed(1)} → ${currRsi.toFixed(1)})`, 5);
    } else if (curr.low < prevMinLow && currRsi > prevMinRsi + 2.5 && prevMinRsi <= 42) {
      this.emit(ctx, 'buy', `RSI Boğa Uyuşmazlığı (${prevMinRsi.toFixed(1)} → ${currRsi.toFixed(1)})`, 5);
    }
  }
}

/**
 * 4. Order Flow Momentum — Real rolling taker CVD delta + intensity confirmation
 */
export class OrderFlowMomentumStrategy extends BaseStrategy {
  private tradeCount = 0;
  constructor() {
    super('orderFlowMomentum');
  }
  public override reset(): void {
    super.reset();
    this.tradeCount = 0;
  }
  public override processTrade(ctx: StrategyContext, _trade: AggTrade): void {
    this.tradeCount++;
    if (this.tradeCount < 15) return;
    this.tradeCount = 0;

    const of = ctx.orderFlow;
    if (of.tradeIntensity < 2.5) return;

    if (of.buyRatio5s >= 0.72 && of.delta5s > 0 && of.delta30s >= 0) {
      this.emit(
        ctx,
        'buy',
        `Agresif Alıcı Akışı: %${Math.round(of.buyRatio5s * 100)} (${of.tradeIntensity.toFixed(1)} işl/sn)`,
        4
      );
    } else if (of.sellRatio5s >= 0.72 && of.delta5s < 0 && of.delta30s <= 0) {
      this.emit(
        ctx,
        'sell',
        `Agresif Satıcı Akışı: %${Math.round(of.sellRatio5s * 100)} (${of.tradeIntensity.toFixed(1)} işl/sn)`,
        4
      );
    }
  }
}

/**
 * 5. Liquidity Gaps — Real order book price step vacuum detection
 */
export class LiquidityGapsStrategy extends BaseStrategy {
  constructor() {
    super('liquidityGaps');
  }
  public override analyzeOrderBook(ctx: StrategyContext): void {
    const ms = ctx.microstructure;
    if (!ms || ms.gaps.length === 0) return;
    const dec = getDecimalPlaces(ctx.marketData.price);

    const askGap = ms.gaps.find((g) => g.side === 'ask' && g.gapPct >= 0.1);
    if (askGap && ms.weightedImbalance > 0.15) {
      this.emit(ctx, 'buy', `Ask Likidite Boşluğu %${askGap.gapPct.toFixed(2)} @ ${askGap.fromPrice.toFixed(dec)}`, 3);
      return;
    }
    const bidGap = ms.gaps.find((g) => g.side === 'bid' && g.gapPct >= 0.1);
    if (bidGap && ms.weightedImbalance < -0.15) {
      this.emit(ctx, 'sell', `Bid Likidite Boşluğu %${bidGap.gapPct.toFixed(2)} @ ${bidGap.fromPrice.toFixed(dec)}`, 3);
    }
  }
}

/**
 * 6. Breakout Pattern — Donchian range break + Volume Z-score + body ratio
 */
export class BreakoutPatternStrategy extends BaseStrategy {
  private readonly lookback = 25;
  constructor() {
    super('breakoutPattern');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const c = ctx.candles;
    if (c.length < this.lookback + 2) return;
    const recent = c.slice(-this.lookback - 1);
    const last = recent[recent.length - 1];
    const prior = recent.slice(0, -1);

    const maxH = Math.max(...prior.map((x) => x.high));
    const minL = Math.min(...prior.map((x) => x.low));
    const volZ = calculateZScore(last.volume, prior.map((x) => x.volume));
    const range = Math.max(1e-12, last.high - last.low);
    const bodyRatio = Math.abs(last.close - last.open) / range;

    if (last.close > maxH && volZ >= 1.2 && bodyRatio >= 0.5) {
      this.emit(ctx, 'buy', `Donchian Üst Kırılım (Hacim Z: +${volZ.toFixed(1)})`, 4);
    } else if (last.close < minL && volZ >= 1.2 && bodyRatio >= 0.5) {
      this.emit(ctx, 'sell', `Donchian Alt Kırılım (Hacim Z: +${volZ.toFixed(1)})`, 4);
    }
  }
}

/**
 * 7. Support & Resistance — Multi-touch clustered swing pivots + rejection wick geometry
 */
export class SupportResistanceStrategy extends BaseStrategy {
  constructor() {
    super('supportResistance');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const c = ctx.candles;
    if (c.length < 50) return;
    const slice = c.slice(-90);
    const pivots = detectSwingPivots(slice, 3, 2);
    const last = slice[slice.length - 1];
    const range = Math.max(1e-12, last.high - last.low);
    const upperWick = (last.high - Math.max(last.open, last.close)) / range;
    const lowerWick = (Math.min(last.open, last.close) - last.low) / range;
    const tol = 0.0022;

    const resistLevels = pivots.highs.map((i) => slice[i].high);
    const supportLevels = pivots.lows.map((i) => slice[i].low);

    const nearResist = resistLevels.filter((lvl) => Math.abs(last.high - lvl) / lvl <= tol);
    if (nearResist.length >= 2 && (upperWick >= 0.4 || last.close < last.open)) {
      this.emit(ctx, 'sell', `Çoklu Direnç Reddi (${nearResist.length} temas)`, 3);
      return;
    }

    const nearSupport = supportLevels.filter((lvl) => Math.abs(last.low - lvl) / lvl <= tol);
    if (nearSupport.length >= 2 && (lowerWick >= 0.4 || last.close > last.open)) {
      this.emit(ctx, 'buy', `Çoklu Destek Tepkisi (${nearSupport.length} temas)`, 3);
    }
  }
}

/**
 * 8. Fibonacci Retracement — Golden pocket (0.382 / 0.5 / 0.618 / 0.786) + reversal candle
 */
export class FibonacciRetracementStrategy extends BaseStrategy {
  private readonly levels = [0.382, 0.5, 0.618, 0.786];
  private readonly tol = 0.0025;
  constructor() {
    super('fibonacciRetracement');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const c = ctx.candles;
    if (c.length < 80) return;
    const slice = c.slice(-100);
    let high = -Infinity;
    let low = Infinity;
    let hIdx = 0;
    let lIdx = 0;
    for (let i = 0; i < slice.length - 2; i++) {
      if (slice[i].high > high) {
        high = slice[i].high;
        hIdx = i;
      }
      if (slice[i].low < low) {
        low = slice[i].low;
        lIdx = i;
      }
    }
    const span = high - low;
    if (!Number.isFinite(span) || span <= 0) return;
    const last = slice[slice.length - 1];

    if (hIdx > lIdx && last.close > last.open) {
      const retr = (high - last.close) / span;
      const hit = this.levels.find((L) => Math.abs(retr - L) <= this.tol);
      if (hit) {
        this.emit(ctx, 'buy', `Fibo %${(hit * 100).toFixed(1)} Altın Destek Tepkisi`, hit === 0.618 ? 4 : 3);
      }
    } else if (lIdx > hIdx && last.close < last.open) {
      const retr = (last.close - low) / span;
      const hit = this.levels.find((L) => Math.abs(retr - L) <= this.tol);
      if (hit) {
        this.emit(ctx, 'sell', `Fibo %${(hit * 100).toFixed(1)} Altın Direnç Reddi`, hit === 0.618 ? 4 : 3);
      }
    }
  }
}

/**
 * 9. Volume Profile (VPVR) — Real POC / VAH / VAL rejection & high-volume surge
 */
export class VolumeProfileStrategy extends BaseStrategy {
  constructor() {
    super('volumeProfile');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const vp = ctx.indicators.volumeProfile;
    const c = ctx.candles;
    if (!vp || c.length < 25) return;

    const last = c[c.length - 1];
    const range = Math.max(1e-12, last.high - last.low);
    const closePos = (last.close - last.low) / range;
    const volZ = ctx.indicators.volZScore ?? 0;

    // Bounce from VAL with strong upper close
    if (last.low <= vp.val * 1.0015 && last.close > vp.val && closePos >= 0.65) {
      this.emit(ctx, 'buy', `VPVR VAL Destek Reclaim (POC: ${vp.poc.toFixed(getDecimalPlaces(vp.poc))})`, 4);
      return;
    }
    // Rejection from VAH with weak lower close
    if (last.high >= vp.vah * 0.9985 && last.close < vp.vah && closePos <= 0.35) {
      this.emit(ctx, 'sell', `VPVR VAH Direnç Reddi (POC: ${vp.poc.toFixed(getDecimalPlaces(vp.poc))})`, 4);
      return;
    }
    // High-volume institutional spike near POC breakout
    if (volZ >= 1.8) {
      if (closePos >= 0.72 && last.close > vp.poc) {
        this.emit(ctx, 'buy', `Hacim Patlaması (Z:+${volZ.toFixed(1)}) POC Üzeri`, 3);
      } else if (closePos <= 0.28 && last.close < vp.poc) {
        this.emit(ctx, 'sell', `Hacim Patlaması (Z:+${volZ.toFixed(1)}) POC Altı`, 3);
      }
    }
  }
}

/**
 * 10. Smart Money Concepts — Fair Value Gap (FVG) + Displacement Body Ratio
 */
export class SmartMoneyConceptsStrategy extends BaseStrategy {
  private readonly minGapPct = 0.06;
  constructor() {
    super('smartMoneyConcepts');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const c = ctx.candles;
    if (c.length < 5) return;
    const c1 = c[c.length - 3];
    const mid = c[c.length - 2];
    const c3 = c[c.length - 1];

    const midRange = Math.max(1e-12, mid.high - mid.low);
    const displacement = Math.abs(mid.close - mid.open) / midRange;
    if (displacement < 0.6) return;

    const bullGapPct = ((c3.low - c1.high) / c3.low) * 100;
    if (mid.close > mid.open && bullGapPct >= this.minGapPct) {
      this.emit(ctx, 'buy', `Bullish FVG (%${bullGapPct.toFixed(2)}) + Displacement`, 4);
      return;
    }
    const bearGapPct = ((c1.low - c3.high) / c3.high) * 100;
    if (mid.close < mid.open && bearGapPct >= this.minGapPct) {
      this.emit(ctx, 'sell', `Bearish FVG (%${bearGapPct.toFixed(2)}) + Displacement`, 4);
    }
  }
}

/**
 * 11. Divergence Detection — Multi-pivot Regular & Hidden Divergences on RSI + MACD Histogram
 */
export class DivergenceDetectionStrategy extends BaseStrategy {
  constructor() {
    super('divergenceDetection');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const c = ctx.candles;
    const { rsi, macd } = ctx.indicators;
    if (c.length < 50 || rsi.length < 50 || macd.histogram.length < 50) return;

    const lookback = 45;
    const slice = c.slice(-lookback);
    const rsiSlice = rsi.slice(-lookback);
    const histSlice = macd.histogram.slice(-lookback);
    const pivots = detectSwingPivots(slice, 3, 2);

    if (pivots.lows.length >= 2) {
      const i1 = pivots.lows[pivots.lows.length - 2];
      const i2 = pivots.lows[pivots.lows.length - 1];
      const r1 = rsiSlice[i1];
      const r2 = rsiSlice[i2];
      const h1 = histSlice[i1];
      const h2 = histSlice[i2];
      if (slice[i2].low < slice[i1].low && Number.isFinite(r1) && Number.isFinite(r2) && r2 > r1 + 1.5) {
        const macdConfirm = Number.isFinite(h1) && Number.isFinite(h2) && h2 > h1;
        this.emit(
          ctx,
          'buy',
          macdConfirm ? 'Çift Boğa Uyuşmazlığı (RSI + MACD)' : 'Pivot Boğa RSI Uyuşmazlığı',
          macdConfirm ? 5 : 4
        );
        return;
      }
    }

    if (pivots.highs.length >= 2) {
      const i1 = pivots.highs[pivots.highs.length - 2];
      const i2 = pivots.highs[pivots.highs.length - 1];
      const r1 = rsiSlice[i1];
      const r2 = rsiSlice[i2];
      const h1 = histSlice[i1];
      const h2 = histSlice[i2];
      if (slice[i2].high > slice[i1].high && Number.isFinite(r1) && Number.isFinite(r2) && r2 < r1 - 1.5) {
        const macdConfirm = Number.isFinite(h1) && Number.isFinite(h2) && h2 < h1;
        this.emit(
          ctx,
          'sell',
          macdConfirm ? 'Çift Ayı Uyuşmazlığı (RSI + MACD)' : 'Pivot Ayı RSI Uyuşmazlığı',
          macdConfirm ? 5 : 4
        );
      }
    }
  }
}

/**
 * 12. Market Structure — BOS & CHoCH with candle body close confirmation
 */
export class MarketStructureStrategy extends BaseStrategy {
  constructor() {
    super('marketStructure');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const c = ctx.candles;
    if (c.length < 30) return;
    const slice = c.slice(-70);
    const pivots = detectSwingPivots(slice, 3, 2);
    if (pivots.highs.length < 2 || pivots.lows.length < 2) return;

    const last = slice[slice.length - 1];
    const prev = slice[slice.length - 2];
    const ph1 = slice[pivots.highs[pivots.highs.length - 2]].high;
    const ph2 = slice[pivots.highs[pivots.highs.length - 1]].high;
    const pl1 = slice[pivots.lows[pivots.lows.length - 2]].low;
    const pl2 = slice[pivots.lows[pivots.lows.length - 1]].low;

    if (prev.close <= ph2 && last.close > ph2) {
      const isChoch = ph2 < ph1; // Breaking lower-high signals trend reversal
      this.emit(ctx, 'buy', isChoch ? 'Yukarı CHoCH Yapı Dönüşü' : 'Yukarı BOS Yapı Kırılımı', isChoch ? 5 : 4);
    } else if (prev.close >= pl2 && last.close < pl2) {
      const isChoch = pl2 > pl1; // Breaking higher-low signals trend reversal
      this.emit(ctx, 'sell', isChoch ? 'Aşağı CHoCH Yapı Dönüşü' : 'Aşağı BOS Yapı Kırılımı', isChoch ? 5 : 4);
    }
  }
}

/**
 * 13. Institutional Order Flow — Cont-Kukanov-Stoikov OFI + Weighted Book Imbalance
 */
export class InstitutionalOrderFlowStrategy extends BaseStrategy {
  constructor() {
    super('institutionalOrderFlow');
  }
  public override analyzeOrderBook(ctx: StrategyContext): void {
    const ms = ctx.microstructure;
    if (!ms) return;

    if (ms.weightedImbalance >= 0.42 && ms.ofiNormalized >= 0.35 && ms.top5Ratio >= 1.8) {
      this.emit(
        ctx,
        'buy',
        `Kurumsal OFI +${ms.ofiNormalized.toFixed(2)} | Bid/Ask ${ms.top5Ratio.toFixed(1)}x`,
        4
      );
    } else if (ms.weightedImbalance <= -0.42 && ms.ofiNormalized <= -0.35 && ms.top5Ratio <= 0.56) {
      this.emit(
        ctx,
        'sell',
        `Kurumsal OFI ${ms.ofiNormalized.toFixed(2)} | Ask/Bid ${(1 / Math.max(0.05, ms.top5Ratio)).toFixed(1)}x`,
        4
      );
    }
  }
}

/**
 * 14. Micro Spread Arbitrage — Spread Z-score widening + micro-price skew mean reversion
 */
export class MicroSpreadArbitrageStrategy extends BaseStrategy {
  constructor() {
    super('microSpreadArbitrage');
  }
  public override analyzeOrderBook(ctx: StrategyContext): void {
    const ms = ctx.microstructure;
    if (!ms) return;

    if (ms.spreadBps >= 6 && ms.spreadZScore >= 2.0) {
      const cur = ctx.marketData.price || ms.midPrice;
      if (cur < ms.microPrice && ms.microPriceSkewPct > 0.005) {
        this.emit(ctx, 'buy', `Geniş Spread (${ms.spreadBps.toFixed(1)} bps, Z:+${ms.spreadZScore.toFixed(1)})`, 2);
      } else if (cur > ms.microPrice && ms.microPriceSkewPct < -0.005) {
        this.emit(ctx, 'sell', `Geniş Spread (${ms.spreadBps.toFixed(1)} bps, Z:+${ms.spreadZScore.toFixed(1)})`, 2);
      }
    }
  }
}

/**
 * 15. VWAP Reversion — True Session VWAP with ±2.0σ Z-Score band reversion
 */
export class VWAPReversionStrategy extends BaseStrategy {
  constructor() {
    super('vwapReversion');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const z = ctx.indicators.vwapZScore;
    const rsi = ctx.indicators.rsiLast;
    if (z === null || !Number.isFinite(z)) return;

    if (z >= 1.95 && (rsi === null || rsi >= 62)) {
      this.emit(ctx, 'sell', `VWAP Üstü Sapma (Z: +${z.toFixed(2)}σ)`, 4);
    } else if (z <= -1.95 && (rsi === null || rsi <= 38)) {
      this.emit(ctx, 'buy', `VWAP Altı Sapma (Z: ${z.toFixed(2)}σ)`, 4);
    }
  }
}

/**
 * 16. SuperTrend — True recursive Wilder ATR trailing band FLIP detection
 */
export class SuperTrendStrategy extends BaseStrategy {
  constructor() {
    super('superTrend');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const st = ctx.indicators.superTrend;
    if (st.length < 3) return;
    const last = st[st.length - 1];
    const prev = st[st.length - 2];

    if (prev.direction === -1 && last.direction === 1) {
      this.emit(ctx, 'buy', `SuperTrend AL Dönüşü @ ${last.value.toFixed(getDecimalPlaces(last.value))}`, 4);
    } else if (prev.direction === 1 && last.direction === -1) {
      this.emit(ctx, 'sell', `SuperTrend SAT Dönüşü @ ${last.value.toFixed(getDecimalPlaces(last.value))}`, 4);
    }
  }
}

/**
 * 17. CVD Absorption — Heavy aggressive volume failing to displace price (whale limit absorption)
 */
export class CVDAbsorptionStrategy extends BaseStrategy {
  constructor() {
    super('cvdAbsorption');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const of = ctx.orderFlow;
    const c = ctx.candles;
    if (c.length < 5 || of.tradeIntensity < 2) return;
    const last = c[c.length - 1];
    const pctBody = Math.abs(last.close - last.open) / Math.max(1e-12, last.open) * 100;

    // Sellers pounding aggressively (>68%) while price refuses to drop (<0.08% body or green close)
    if (of.sellRatio5s >= 0.68 && of.delta30s < 0 && last.close >= last.open && pctBody <= 0.12) {
      this.emit(ctx, 'buy', `Balina Alış Emilimi (Satıcı %${Math.round(of.sellRatio5s * 100)} emildi)`, 5);
    }
    // Buyers pounding aggressively (>68%) while price stalls or turns red
    else if (of.buyRatio5s >= 0.68 && of.delta30s > 0 && last.close <= last.open && pctBody <= 0.12) {
      this.emit(ctx, 'sell', `Balina Satış Emilimi (Alıcı %${Math.round(of.buyRatio5s * 100)} emildi)`, 5);
    }
  }
}

/**
 * 18. EMA Ribbon & TTM Squeeze — BB inside KC release + EMA 9/21/50 + ADX filter
 */
export class EMARibbonSqueezeStrategy extends BaseStrategy {
  constructor() {
    super('emaRibbonSqueeze');
  }
  public override periodicAnalyze(ctx: StrategyContext): void {
    const ind = ctx.indicators;
    const idx = ctx.candles.length - 1;
    if (idx < 55) return;

    const e9 = ind.ema9[idx];
    const e21 = ind.ema21[idx];
    const e50 = ind.ema50[idx];
    const adx = ind.adx.adxLast ?? 0;
    const hist = ind.macd.histogram[idx];
    if (!Number.isFinite(e9) || !Number.isFinite(e21) || !Number.isFinite(e50)) return;

    if (ind.squeezeFired === 'bull' && e9 > e21) {
      this.emit(ctx, 'buy', `TTM Squeeze Patlaması (Yukarı, ADX ${adx.toFixed(1)})`, 5);
    } else if (ind.squeezeFired === 'bear' && e9 < e21) {
      this.emit(ctx, 'sell', `TTM Squeeze Patlaması (Aşağı, ADX ${adx.toFixed(1)})`, 5);
    } else if (adx >= 24 && Number.isFinite(hist)) {
      if (e9 > e21 && e21 > e50 && hist > 0 && ctx.candles[idx].close > e9) {
        const prevHist = ind.macd.histogram[idx - 1];
        if (Number.isFinite(prevHist) && prevHist <= 0) {
          this.emit(ctx, 'buy', `EMA 9/21/50 Ribbon Momentum (ADX ${adx.toFixed(1)})`, 4);
        }
      } else if (e9 < e21 && e21 < e50 && hist < 0 && ctx.candles[idx].close < e9) {
        const prevHist = ind.macd.histogram[idx - 1];
        if (Number.isFinite(prevHist) && prevHist >= 0) {
          this.emit(ctx, 'sell', `EMA 9/21/50 Ribbon Momentum (ADX ${adx.toFixed(1)})`, 4);
        }
      }
    }
  }
}

/**
 * 19. Funding Rate Reversal — Extreme Futures funding crowding, historical Z-score,
 *     mark/index basis stretch, settlement proximity, and exhaustion/flow reversal confirmation
 */
export class FundingRateReversalStrategy extends BaseStrategy {
  constructor() {
    super('fundingRateReversal');
  }

  public override periodicAnalyze(ctx: StrategyContext): void {
    const md = ctx.marketData;
    const fr = md.fundingRate;
    if (fr === undefined || !Number.isFinite(fr)) return;

    const c = ctx.candles;
    if (c.length < 5) return;

    const history = md.fundingRateHistory;
    const hasHistory = Array.isArray(history) && history.length >= 5;
    const frZ = hasHistory ? calculateZScore(fr, history) : null;

    const prevFromHist =
      hasHistory && history.length >= 2 ? history[history.length - 1] : undefined;
    const frPrev = md.fundingRatePrev ?? prevFromHist;
    const frDelta = frPrev !== undefined && Number.isFinite(frPrev) ? fr - frPrev : 0;

    const basisPct =
      md.basisPct !== undefined && Number.isFinite(md.basisPct)
        ? md.basisPct
        : md.markPrice && md.indexPrice && md.indexPrice > 0
          ? ((md.markPrice - md.indexPrice) / md.indexPrice) * 100
          : 0;

    const minutesToFunding =
      md.nextFundingTime && md.nextFundingTime > Date.now()
        ? (md.nextFundingTime - Date.now()) / 60_000
        : null;
    const nearSettlement = minutesToFunding !== null && minutesToFunding <= 45;

    const last = c[c.length - 1];
    const prev = c[c.length - 2];
    const range = Math.max(1e-12, last.high - last.low);
    const upperWickRatio = (last.high - Math.max(last.open, last.close)) / range;
    const lowerWickRatio = (Math.min(last.open, last.close) - last.low) / range;

    const rsi = ctx.indicators.rsiLast;
    const vwapZ = ctx.indicators.vwapZScore;
    const of = ctx.orderFlow;

    // 1. Extreme positive funding (overcrowded longs) -> SHORT reversal
    const extremeLong = fr >= 0.05 || (fr >= 0.025 && frZ !== null && frZ >= 2.0);
    const rapidLongFlip = frPrev !== undefined && frPrev >= 0.03 && frDelta <= -0.01 && last.close < last.open;
    if (extremeLong || rapidLongFlip) {
      const priceExhausted =
        (rsi !== null && rsi >= 62) ||
        (vwapZ !== null && vwapZ >= 1.5) ||
        upperWickRatio >= 0.35 ||
        (last.close < last.open && last.high >= prev.high);

      const flowTurningBear = of.delta30s < 0 || of.sellRatio5s >= 0.54;
      const rateCooling = frDelta < 0;
      const basisStretched = basisPct >= 0.05;

      if (rapidLongFlip || (priceExhausted && (flowTurningBear || rateCooling || basisStretched))) {
        const isSevere = fr >= 0.08 || (frZ !== null && frZ >= 2.5) || (nearSettlement && flowTurningBear);
        const zTag = frZ !== null ? `, Z:${frZ >= 0 ? '+' : ''}${frZ.toFixed(1)}` : '';
        const basisTag = Math.abs(basisPct) >= 0.03 ? `, Basis:${basisPct >= 0 ? '+' : ''}${basisPct.toFixed(2)}%` : '';
        const flipTag = rapidLongFlip ? ' [Dönüş]' : nearSettlement ? ' [Settlement]' : '';
        this.emit(
          ctx,
          'sell',
          `Aşırı +FR (${fr >= 0 ? '+' : ''}${fr.toFixed(4)}%${zTag}${basisTag})${flipTag} Long Çözülme`,
          isSevere ? 5 : 4
        );
        return;
      }
    }

    // 2. Extreme negative funding (overcrowded shorts) -> LONG reversal
    const extremeShort = fr <= -0.04 || (fr <= -0.02 && frZ !== null && frZ <= -2.0);
    const rapidShortFlip = frPrev !== undefined && frPrev <= -0.03 && frDelta >= 0.01 && last.close > last.open;
    if (extremeShort || rapidShortFlip) {
      const priceExhausted =
        (rsi !== null && rsi <= 38) ||
        (vwapZ !== null && vwapZ <= -1.5) ||
        lowerWickRatio >= 0.35 ||
        (last.close > last.open && last.low <= prev.low);

      const flowTurningBull = of.delta30s > 0 || of.buyRatio5s >= 0.54;
      const rateRising = frDelta > 0;
      const basisDiscount = basisPct <= -0.05;

      if (rapidShortFlip || (priceExhausted && (flowTurningBull || rateRising || basisDiscount))) {
        const isSevere = fr <= -0.07 || (frZ !== null && frZ <= -2.5) || (nearSettlement && flowTurningBull);
        const zTag = frZ !== null ? `, Z:${frZ >= 0 ? '+' : ''}${frZ.toFixed(1)}` : '';
        const basisTag = Math.abs(basisPct) >= 0.03 ? `, Basis:${basisPct >= 0 ? '+' : ''}${basisPct.toFixed(2)}%` : '';
        const flipTag = rapidShortFlip ? ' [Dönüş]' : nearSettlement ? ' [Settlement]' : '';
        this.emit(
          ctx,
          'buy',
          `Aşırı -FR (${fr.toFixed(4)}%${zTag}${basisTag})${flipTag} Short Squeeze`,
          isSevere ? 5 : 4
        );
      }
    }
  }
}

/**
 * 20. Candle Character — Candlestick microstructure anatomy (Marubozu impulse,
 *     Pin-Bar liquidity rejection, Engulfing) with ATR significance, Volume Z-score
 *     and real Binance taker buy/sell delta confirmation
 */
export class CandleCharacterStrategy extends BaseStrategy {
  private lastEmittedCandleTime: Record<string, number> = {};
  private readonly minBodyRatio = 0.62;
  private readonly maxOpposingWickRatio = 0.18;
  private readonly analysisWindowFraction = 0.25; // final 25% of live candle

  constructor() {
    super('candleCharacter');
  }

  public override reset(): void {
    super.reset();
    this.lastEmittedCandleTime = {};
  }

  public override periodicAnalyze(ctx: StrategyContext): void {
    const c = ctx.candles;
    if (c.length < 4) return;

    const live = c[c.length - 1];
    const prev = c[c.length - 2];
    const tfMs = live.time - prev.time;
    if (!Number.isFinite(tfMs) || tfMs <= 0) return;

    const ageMs = Date.now() - live.time;
    const isClosingWindow = ageMs >= tfMs * (1 - this.analysisWindowFraction);

    // Evaluate live candle during its final 25%, otherwise check the just-closed candle
    const target = isClosingWindow ? live : prev;
    const prior = isClosingWindow ? prev : c[c.length - 3];
    if (!target || !prior) return;

    // Avoid firing multiple times for the exact same candle
    if (this.lastEmittedCandleTime[ctx.symbol] === target.time) return;

    const range = target.high - target.low;
    if (!Number.isFinite(range) || range <= 0 || target.open <= 0) return;

    // Significance filter: ignore dead micro-candles relative to real ATR
    const atr = ctx.indicators.atrLast;
    const minRange = atr && atr > 0 ? atr * 0.55 : target.open * 0.0004;
    if (range < minRange) return;

    const body = Math.abs(target.close - target.open);
    const bodyRatio = body / range;
    const upperWick = target.high - Math.max(target.open, target.close);
    const lowerWick = Math.min(target.open, target.close) - target.low;
    const upperWickRatio = upperWick / range;
    const lowerWickRatio = lowerWick / range;
    const closePos = (target.close - target.low) / range;

    const isBull = target.close > target.open;
    const isBear = target.close < target.open;
    const volZ = ctx.indicators.volZScore ?? 0;

    // Real Binance taker buy ratio for the candle when available
    const hasTakerVol =
      target.takerBuyBaseVolume !== undefined &&
      Number.isFinite(target.takerBuyBaseVolume) &&
      target.volume > 0;
    const takerBuyRatio = hasTakerVol
      ? Math.max(0, Math.min(1, target.takerBuyBaseVolume! / target.volume))
      : ctx.orderFlow.buyRatio5s;

    const ema21Idx = isClosingWindow ? c.length - 1 : c.length - 2;
    const ema21 = ctx.indicators.ema21[ema21Idx];

    // 1. Marubozu / Strong Directional Impulse Candle (core Candle Character)
    if (bodyRatio >= this.minBodyRatio) {
      if (isBull && upperWickRatio <= this.maxOpposingWickRatio && takerBuyRatio >= 0.52) {
        const strong = bodyRatio >= 0.78 && (volZ >= 1.1 || takerBuyRatio >= 0.62);
        this.lastEmittedCandleTime[ctx.symbol] = target.time;
        this.emit(
          ctx,
          'buy',
          `Güçlü Alıcı Mumu (Gövde %${Math.round(bodyRatio * 100)}, Taker %${Math.round(takerBuyRatio * 100)})`,
          strong ? 5 : 4
        );
        return;
      }
      if (isBear && lowerWickRatio <= this.maxOpposingWickRatio && takerBuyRatio <= 0.48) {
        const strong = bodyRatio >= 0.78 && (volZ >= 1.1 || takerBuyRatio <= 0.38);
        this.lastEmittedCandleTime[ctx.symbol] = target.time;
        this.emit(
          ctx,
          'sell',
          `Güçlü Satıcı Mumu (Gövde %${Math.round(bodyRatio * 100)}, Taker %${Math.round((1 - takerBuyRatio) * 100)})`,
          strong ? 5 : 4
        );
        return;
      }
    }

    // 2. Pin-Bar / Liquidity Rejection Wick (Hammer / Shooting Star)
    if (bodyRatio <= 0.34) {
      const sweptLow = target.low < prior.low || (Number.isFinite(ema21) && target.low < ema21);
      if (lowerWickRatio >= 0.58 && upperWickRatio <= 0.16 && closePos >= 0.62 && sweptLow) {
        const strong = volZ >= 1.2 || lowerWickRatio >= 0.68;
        this.lastEmittedCandleTime[ctx.symbol] = target.time;
        this.emit(
          ctx,
          'buy',
          `Alt Fitil Reddi / Pin-Bar (%${Math.round(lowerWickRatio * 100)} fitil)`,
          strong ? 5 : 4
        );
        return;
      }

      const sweptHigh = target.high > prior.high || (Number.isFinite(ema21) && target.high > ema21);
      if (upperWickRatio >= 0.58 && lowerWickRatio <= 0.16 && closePos <= 0.38 && sweptHigh) {
        const strong = volZ >= 1.2 || upperWickRatio >= 0.68;
        this.lastEmittedCandleTime[ctx.symbol] = target.time;
        this.emit(
          ctx,
          'sell',
          `Üst Fitil Reddi / Pin-Bar (%${Math.round(upperWickRatio * 100)} fitil)`,
          strong ? 5 : 4
        );
        return;
      }
    }

    // 3. Engulfing Character (body consumes opposing prior candle body)
    const priorRange = Math.max(1e-12, prior.high - prior.low);
    const priorBody = Math.abs(prior.close - prior.open);
    const priorMeaningful = priorBody / priorRange >= 0.25;
    if (priorMeaningful && bodyRatio >= 0.55 && body >= priorBody * 1.15) {
      const priorBear = prior.close < prior.open;
      const priorBull = prior.close > prior.open;
      if (isBull && priorBear && target.open <= prior.close && target.close >= prior.open && (volZ >= 0.5 || takerBuyRatio >= 0.54)) {
        this.lastEmittedCandleTime[ctx.symbol] = target.time;
        this.emit(
          ctx,
          'buy',
          `Boğa Yutan Mum (Engulfing ${(body / Math.max(1e-12, priorBody)).toFixed(1)}x)`,
          volZ >= 1.3 ? 5 : 4
        );
        return;
      }
      if (isBear && priorBull && target.open >= prior.close && target.close <= prior.open && (volZ >= 0.5 || takerBuyRatio <= 0.46)) {
        this.lastEmittedCandleTime[ctx.symbol] = target.time;
        this.emit(
          ctx,
          'sell',
          `Ayı Yutan Mum (Engulfing ${(body / Math.max(1e-12, priorBody)).toFixed(1)}x)`,
          volZ >= 1.3 ? 5 : 4
        );
      }
    }
  }
}

/**
 * 21. Volatility Breakout — Classic BB/ATR Squeeze (width vs ATR ratio & 50-bar 25th percentile)
 *     followed by volume-, body-, and real Binance taker-confirmed band breakout
 */
export class VolatilityBreakoutStrategy extends BaseStrategy {
  private lastEmittedCandleTime: Record<string, number> = {};
  private readonly squeezeLookback = 50;
  private readonly recentSqueezeWindow = 5;
  private readonly bbToAtrMult = 2.8; // total BB width (4σ) <= 2.8x ATR => tight compression
  private readonly breakoutVolMult = 1.45;

  constructor() {
    super('volatilityBreakout');
  }

  public override reset(): void {
    super.reset();
    this.lastEmittedCandleTime = {};
  }

  public override periodicAnalyze(ctx: StrategyContext): void {
    const c = ctx.candles;
    const { bollinger, atr, volSma20, volZScore } = ctx.indicators;
    const lastIdx = c.length - 1;
    if (lastIdx < 25 || !bollinger.upper.length || !atr.length || !volSma20 || volSma20 <= 0) {
      return;
    }

    const last = c[lastIdx];
    if (this.lastEmittedCandleTime[ctx.symbol] === last.time) return;

    const currUpper = bollinger.upper[lastIdx];
    const currMiddle = bollinger.middle[lastIdx];
    const currLower = bollinger.lower[lastIdx];
    const prevUpper = bollinger.upper[lastIdx - 1];
    const prevLower = bollinger.lower[lastIdx - 1];
    const currAtr = atr[lastIdx];

    if (
      !Number.isFinite(currUpper) ||
      !Number.isFinite(currMiddle) ||
      !Number.isFinite(currLower) ||
      !Number.isFinite(prevUpper) ||
      !Number.isFinite(prevLower) ||
      !Number.isFinite(currAtr) ||
      currMiddle <= 0 ||
      currAtr <= 0
    ) {
      return;
    }

    // Build historical BB width distribution for adaptive percentile squeeze check
    const startIdx = Math.max(0, lastIdx - this.squeezeLookback);
    const widthHistory: number[] = [];
    for (let i = startIdx; i < lastIdx; i++) {
      const u = bollinger.upper[i];
      const m = bollinger.middle[i];
      const l = bollinger.lower[i];
      if (Number.isFinite(u) && Number.isFinite(m) && Number.isFinite(l) && m > 0) {
        widthHistory.push((u - l) / m);
      }
    }
    if (widthHistory.length < 15) return;

    const sortedWidths = [...widthHistory].sort((a, b) => a - b);
    const p25Width = sortedWidths[Math.floor(sortedWidths.length * 0.25)];

    // Check if any bar in the recent window (including prior bar) was in BB/ATR squeeze
    let squeezed = false;
    let minWidthPct = Infinity;
    const squeezeStart = Math.max(0, lastIdx - this.recentSqueezeWindow);
    for (let i = squeezeStart; i < lastIdx; i++) {
      const u = bollinger.upper[i];
      const m = bollinger.middle[i];
      const l = bollinger.lower[i];
      const a = atr[i];
      if (
        !Number.isFinite(u) ||
        !Number.isFinite(m) ||
        !Number.isFinite(l) ||
        !Number.isFinite(a) ||
        m <= 0 ||
        a <= 0
      ) {
        continue;
      }
      const bw = (u - l) / m;
      const atrRatio = a / m;
      if (bw < minWidthPct) minWidthPct = bw;
      if (bw <= atrRatio * this.bbToAtrMult || bw <= p25Width) {
        squeezed = true;
      }
    }
    if (!squeezed) return;

    const range = Math.max(1e-12, last.high - last.low);
    const bodyRatio = Math.abs(last.close - last.open) / range;
    if (bodyRatio < 0.45) return;

    const volZ = volZScore ?? 0;
    const volRatio = last.volume / volSma20;
    const volConfirmed = volRatio >= this.breakoutVolMult || volZ >= 1.2;
    if (!volConfirmed) return;

    const hasTakerVol =
      last.takerBuyBaseVolume !== undefined &&
      Number.isFinite(last.takerBuyBaseVolume) &&
      last.volume > 0;
    const takerBuyRatio = hasTakerVol
      ? Math.max(0, Math.min(1, last.takerBuyBaseVolume! / last.volume))
      : ctx.orderFlow.buyRatio5s;

    const widthPctLabel = Number.isFinite(minWidthPct) ? (minWidthPct * 100).toFixed(2) : '0.00';
    const isStrongExpansion = volZ >= 1.8 || range >= currAtr * 1.25;

    // Bullish breakout above upper Bollinger Band
    const brokeUp = last.close > last.open && (last.close > currUpper || last.close > prevUpper);
    if (brokeUp && takerBuyRatio >= 0.51) {
      this.lastEmittedCandleTime[ctx.symbol] = last.time;
      this.emit(
        ctx,
        'buy',
        `BB/ATR Sıkışma Kırılımı ↑ (BW:%${widthPctLabel}, Hacim ${volRatio.toFixed(1)}x)`,
        isStrongExpansion ? 5 : 4
      );
      return;
    }

    // Bearish breakout below lower Bollinger Band
    const brokeDown = last.close < last.open && (last.close < currLower || last.close < prevLower);
    if (brokeDown && takerBuyRatio <= 0.49) {
      this.lastEmittedCandleTime[ctx.symbol] = last.time;
      this.emit(
        ctx,
        'sell',
        `BB/ATR Sıkışma Kırılımı ↓ (BW:%${widthPctLabel}, Hacim ${volRatio.toFixed(1)}x)`,
        isStrongExpansion ? 5 : 4
      );
    }
  }
}

export function createAllStrategies(): Record<StrategyKey, BaseStrategy> {
  return {
    wallBounce: new WallBounceStrategy(),
    velocityScalping: new VelocityScalpingStrategy(),
    rsiDivergence: new RsiDivergenceStrategy(),
    orderFlowMomentum: new OrderFlowMomentumStrategy(),
    liquidityGaps: new LiquidityGapsStrategy(),
    breakoutPattern: new BreakoutPatternStrategy(),
    supportResistance: new SupportResistanceStrategy(),
    fibonacciRetracement: new FibonacciRetracementStrategy(),
    volumeProfile: new VolumeProfileStrategy(),
    smartMoneyConcepts: new SmartMoneyConceptsStrategy(),
    divergenceDetection: new DivergenceDetectionStrategy(),
    marketStructure: new MarketStructureStrategy(),
    institutionalOrderFlow: new InstitutionalOrderFlowStrategy(),
    microSpreadArbitrage: new MicroSpreadArbitrageStrategy(),
    vwapReversion: new VWAPReversionStrategy(),
    superTrend: new SuperTrendStrategy(),
    cvdAbsorption: new CVDAbsorptionStrategy(),
    emaRibbonSqueeze: new EMARibbonSqueezeStrategy(),
    fundingRateReversal: new FundingRateReversalStrategy(),
    candleCharacter: new CandleCharacterStrategy(),
    volatilityBreakout: new VolatilityBreakoutStrategy(),
  };
}

/**
 * Multi-Strategy Confluence Engine with proposal timeout decay,
 * directional cooldowns, and opposite-direction hysteresis
 */
export class ConfluenceEngine {
  private proposals: StrategyProposal[] = [];
  private lastSignalTime = 0;
  private lastSignalDirection: SignalDirection | null = null;
  private lastSignalTimeByDirection: Record<SignalDirection, number> = { buy: 0, sell: 0 };

  public reset(): void {
    this.proposals = [];
    this.lastSignalTime = 0;
    this.lastSignalDirection = null;
    this.lastSignalTimeByDirection = { buy: 0, sell: 0 };
  }

  public prune(settings: TradingSettings): void {
    const now = Date.now();
    const timeout = Math.max(500, settings.cooldowns.proposalTimeoutMs || 3000);
    this.proposals = this.proposals.filter((p) => now - p.timestamp < timeout);
  }

  public propose(
    strategy: StrategyKey,
    direction: SignalDirection,
    reason: string,
    score: number,
    settings: TradingSettings
  ): { triggered: boolean; direction?: SignalDirection; proposals?: StrategyProposal[] } {
    const now = Date.now();
    const displayName = STRATEGY_METADATA_MAP[strategy]?.displayName ?? strategy;
    this.proposals = this.proposals.filter((p) => p.strategy !== strategy);
    this.proposals.push({
      strategy,
      displayName,
      direction,
      reason,
      score,
      timestamp: now,
    });

    this.prune(settings);

    const globalCd = settings.cooldowns.signalMs ?? 15_000;
    const sameDirCd = settings.cooldowns.sameDirectionMs ?? 30_000;
    const oppDirCd = settings.cooldowns.oppositeDirectionMs ?? 20_000;
    const reverseHys = Math.max(0, settings.cooldowns.reverseHysteresisPoints ?? 2);

    if (now - this.lastSignalTime < globalCd) {
      return { triggered: false };
    }

    const buyProposals = this.proposals.filter((p) => p.direction === 'buy');
    const sellProposals = this.proposals.filter((p) => p.direction === 'sell');
    const buyScore = buyProposals.reduce((s, p) => s + p.score, 0);
    const sellScore = sellProposals.reduce((s, p) => s + p.score, 0);
    const baseThreshold = settings.confluenceThreshold;

    const buyThreshold =
      this.lastSignalDirection === 'sell' ? baseThreshold + reverseHys : baseThreshold;
    const sellThreshold =
      this.lastSignalDirection === 'buy' ? baseThreshold + reverseHys : baseThreshold;

    if (buyScore >= buyThreshold && buyScore > sellScore) {
      if (now - this.lastSignalTimeByDirection.buy < sameDirCd) return { triggered: false };
      if (this.lastSignalDirection === 'sell' && now - this.lastSignalTimeByDirection.sell < oppDirCd) {
        return { triggered: false };
      }
      this.lastSignalTime = now;
      this.lastSignalDirection = 'buy';
      this.lastSignalTimeByDirection.buy = now;
      this.proposals = [];
      return { triggered: true, direction: 'buy', proposals: buyProposals };
    }

    if (sellScore >= sellThreshold && sellScore > buyScore) {
      if (now - this.lastSignalTimeByDirection.sell < sameDirCd) return { triggered: false };
      if (this.lastSignalDirection === 'buy' && now - this.lastSignalTimeByDirection.buy < oppDirCd) {
        return { triggered: false };
      }
      this.lastSignalTime = now;
      this.lastSignalDirection = 'sell';
      this.lastSignalTimeByDirection.sell = now;
      this.proposals = [];
      return { triggered: true, direction: 'sell', proposals: sellProposals };
    }

    return { triggered: false };
  }

  public getState(settings: TradingSettings): ConfluenceState {
    const now = Date.now();
    this.prune(settings);

    const timeout = Math.max(500, settings.cooldowns.proposalTimeoutMs || 3000);
    const oppDirCd = settings.cooldowns.oppositeDirectionMs ?? 20_000;
    const reverseHys = Math.max(0, settings.cooldowns.reverseHysteresisPoints ?? 2);
    const baseThreshold = settings.confluenceThreshold;

    const buyScore = this.proposals
      .filter((p) => p.direction === 'buy')
      .reduce((s, p) => s + p.score, 0);
    const sellScore = this.proposals
      .filter((p) => p.direction === 'sell')
      .reduce((s, p) => s + p.score, 0);

    const sorted = [...this.proposals].sort((a, b) => b.timestamp - a.timestamp);
    const proposalExpiresInMs =
      sorted.length > 0 ? Math.max(0, timeout - (now - sorted[0].timestamp)) : 0;

    return {
      buyScore,
      sellScore,
      threshold: baseThreshold,
      buyThreshold:
        this.lastSignalDirection === 'sell' ? baseThreshold + reverseHys : baseThreshold,
      sellThreshold:
        this.lastSignalDirection === 'buy' ? baseThreshold + reverseHys : baseThreshold,
      lastSignalDirection: this.lastSignalDirection,
      reverseHysteresisPoints: reverseHys,
      proposals: sorted,
      proposalExpiresInMs,
      globalCooldownRemainingMs: Math.max(
        0,
        (settings.cooldowns.signalMs ?? 0) - (now - this.lastSignalTime)
      ),
      buyCooldownRemainingMs: Math.max(
        0,
        (settings.cooldowns.sameDirectionMs ?? 0) - (now - this.lastSignalTimeByDirection.buy)
      ),
      sellCooldownRemainingMs: Math.max(
        0,
        (settings.cooldowns.sameDirectionMs ?? 0) - (now - this.lastSignalTimeByDirection.sell)
      ),
      buyOppositeCooldownRemainingMs:
        this.lastSignalDirection === 'sell'
          ? Math.max(0, oppDirCd - (now - this.lastSignalTimeByDirection.sell))
          : 0,
      sellOppositeCooldownRemainingMs:
        this.lastSignalDirection === 'buy'
          ? Math.max(0, oppDirCd - (now - this.lastSignalTimeByDirection.buy))
          : 0,
    };
  }
}
