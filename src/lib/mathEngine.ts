import type {
  Candle,
  CUSUMDriftState,
  IndicatorSnapshot,
  LiquidityGap,
  OrderBook,
  OrderBookMicrostructure,
  PerformanceStats,
  StrategyAttribution,
  StrategyKey,
  SuperTrendPoint,
  TagAttribution,
  TradingSignal,
  VolumeProfileBin,
  VolumeProfileResult,
  WallInfo,
} from '../types/trading';
import { STRATEGY_METADATA_MAP } from './strategyMeta';

/**
 * Simple Moving Average over the trailing window
 */
export function calculateSMA(values: number[], period: number): number | null {
  if (period <= 0 || values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) return null;
    sum += v;
  }
  return sum / period;
}

/**
 * Standard Deviation over an array of finite numbers (population or sample)
 */
export function calculateStdDev(values: number[], sample = false): number {
  const valid = values.filter(Number.isFinite);
  if (valid.length < (sample ? 2 : 1)) return 0;
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const variance =
    valid.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) /
    (sample ? valid.length - 1 : valid.length);
  return Math.sqrt(variance);
}

/**
 * Statistical Z-Score of value relative to window
 */
export function calculateZScore(value: number, windowValues: number[]): number {
  const valid = windowValues.filter(Number.isFinite);
  if (valid.length < 3) return 0;
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const std = calculateStdDev(valid, true);
  if (std <= 1e-12) return 0;
  return (value - mean) / std;
}

/**
 * Ordinary Least Squares (OLS) linear regression slope
 */
export function calculateLinearSlope(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    const y = values[i];
    if (!Number.isFinite(y)) return 0;
    sumX += i;
    sumY += y;
    sumXY += i * y;
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-12) return 0;
  return (n * sumXY - sumX * sumY) / denom;
}

/**
 * Exponential Moving Average (EMA) full series aligned with input array
 */
export function calculateEMA(values: number[], period: number): number[] {
  const result = new Array<number>(values.length).fill(NaN);
  if (period <= 0 || values.length < period) return result;
  const k = 2 / (period + 1);

  let firstValid = -1;
  for (let i = 0; i < values.length; i++) {
    if (Number.isFinite(values[i])) {
      firstValid = i;
      break;
    }
  }
  if (firstValid === -1 || firstValid + period > values.length) return result;

  let sum = 0;
  for (let i = firstValid; i < firstValid + period; i++) {
    if (!Number.isFinite(values[i])) return result;
    sum += values[i];
  }
  let ema = sum / period;
  result[firstValid + period - 1] = ema;

  for (let i = firstValid + period; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      result[i] = ema;
      continue;
    }
    ema = (v - ema) * k + ema;
    result[i] = ema;
  }
  return result;
}

/**
 * Wilder's Relative Strength Index (RSI) full series
 */
export function calculateWilderRSI(closes: number[], period = 14): number[] {
  const rsi = new Array<number>(closes.length).fill(NaN);
  if (period <= 1 || closes.length <= period) return rsi;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gainSum += diff;
    else lossSum -= diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  rsi[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;

    if (avgLoss === 0) {
      rsi[i] = avgGain === 0 ? 50 : 100;
    } else {
      const rs = avgGain / avgLoss;
      rsi[i] = 100 - 100 / (1 + rs);
    }
  }
  return rsi;
}

/**
 * Wilder's Average True Range (ATR) full time series
 */
export function calculateATRSeries(candles: Candle[], period = 14): number[] {
  const atr = new Array<number>(candles.length).fill(NaN);
  if (period <= 0 || candles.length <= period) return atr;

  const tr = new Array<number>(candles.length).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    tr[i] = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) {
    sum += tr[i];
  }
  let prevAtr = sum / period;
  atr[period] = prevAtr;

  for (let i = period + 1; i < candles.length; i++) {
    prevAtr = (prevAtr * (period - 1) + tr[i]) / period;
    atr[i] = prevAtr;
  }
  return atr;
}

/**
 * MACD (12, 26, 9) full series
 */
export function calculateMACD(
  closes: number[],
  fast = 12,
  slow = 26,
  signalPeriod = 9
): { line: number[]; signal: number[]; histogram: number[] } {
  const fastEma = calculateEMA(closes, fast);
  const slowEma = calculateEMA(closes, slow);
  const line = closes.map((_, i) =>
    Number.isFinite(fastEma[i]) && Number.isFinite(slowEma[i]) ? fastEma[i] - slowEma[i] : NaN
  );
  const signal = calculateEMA(line, signalPeriod);
  const histogram = line.map((v, i) =>
    Number.isFinite(v) && Number.isFinite(signal[i]) ? v - signal[i] : NaN
  );
  return { line, signal, histogram };
}

/**
 * Bollinger Bands (20, 2.0)
 */
export function calculateBollingerBands(
  closes: number[],
  period = 20,
  mult = 2.0
): { upper: number[]; middle: number[]; lower: number[]; widthPct: number | null } {
  const upper = new Array<number>(closes.length).fill(NaN);
  const middle = new Array<number>(closes.length).fill(NaN);
  const lower = new Array<number>(closes.length).fill(NaN);

  for (let i = period - 1; i < closes.length; i++) {
    const slice = closes.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const std = calculateStdDev(slice, false);
    middle[i] = mean;
    upper[i] = mean + mult * std;
    lower[i] = mean - mult * std;
  }

  const last = closes.length - 1;
  const widthPct =
    last >= 0 && Number.isFinite(upper[last]) && Number.isFinite(lower[last]) && middle[last] > 0
      ? ((upper[last] - lower[last]) / middle[last]) * 100
      : null;

  return { upper, middle, lower, widthPct };
}

/**
 * Keltner Channels (EMA20, 1.5 * Wilder ATR)
 */
export function calculateKeltnerChannels(
  candles: Candle[],
  atrSeries: number[],
  period = 20,
  mult = 1.5
): { upper: number[]; middle: number[]; lower: number[] } {
  const closes = candles.map((c) => c.close);
  const middle = calculateEMA(closes, period);
  const upper = new Array<number>(candles.length).fill(NaN);
  const lower = new Array<number>(candles.length).fill(NaN);

  for (let i = 0; i < candles.length; i++) {
    if (Number.isFinite(middle[i]) && Number.isFinite(atrSeries[i])) {
      upper[i] = middle[i] + mult * atrSeries[i];
      lower[i] = middle[i] - mult * atrSeries[i];
    }
  }
  return { upper, middle, lower };
}

/**
 * Average Directional Index (ADX, +DI, -DI) via Wilder smoothing
 */
export function calculateADX(
  candles: Candle[],
  period = 14
): {
  adx: number[];
  plusDI: number[];
  minusDI: number[];
  adxLast: number | null;
  plusDILast: number | null;
  minusDILast: number | null;
} {
  const len = candles.length;
  const adx = new Array<number>(len).fill(NaN);
  const plusDI = new Array<number>(len).fill(NaN);
  const minusDI = new Array<number>(len).fill(NaN);

  if (len <= period * 2) {
    return { adx, plusDI, minusDI, adxLast: null, plusDILast: null, minusDILast: null };
  }

  const tr = new Array<number>(len).fill(0);
  const plusDM = new Array<number>(len).fill(0);
  const minusDM = new Array<number>(len).fill(0);

  for (let i = 1; i < len; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    tr[i] = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
    const upMove = curr.high - prev.high;
    const downMove = prev.low - curr.low;
    plusDM[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDM[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  let smoothTR = 0;
  let smoothPlusDM = 0;
  let smoothMinusDM = 0;
  for (let i = 1; i <= period; i++) {
    smoothTR += tr[i];
    smoothPlusDM += plusDM[i];
    smoothMinusDM += minusDM[i];
  }

  const dx = new Array<number>(len).fill(NaN);
  for (let i = period; i < len; i++) {
    if (i > period) {
      smoothTR = smoothTR - smoothTR / period + tr[i];
      smoothPlusDM = smoothPlusDM - smoothPlusDM / period + plusDM[i];
      smoothMinusDM = smoothMinusDM - smoothMinusDM / period + minusDM[i];
    }
    const pDI = smoothTR > 0 ? (100 * smoothPlusDM) / smoothTR : 0;
    const mDI = smoothTR > 0 ? (100 * smoothMinusDM) / smoothTR : 0;
    plusDI[i] = pDI;
    minusDI[i] = mDI;
    const sumDI = pDI + mDI;
    dx[i] = sumDI > 0 ? (100 * Math.abs(pDI - mDI)) / sumDI : 0;
  }

  const firstAdxIdx = period * 2 - 1;
  let dxSum = 0;
  for (let i = period; i <= firstAdxIdx; i++) {
    dxSum += dx[i];
  }
  let smoothAdx = dxSum / period;
  adx[firstAdxIdx] = smoothAdx;

  for (let i = firstAdxIdx + 1; i < len; i++) {
    smoothAdx = (smoothAdx * (period - 1) + dx[i]) / period;
    adx[i] = smoothAdx;
  }

  const last = len - 1;
  return {
    adx,
    plusDI,
    minusDI,
    adxLast: Number.isFinite(adx[last]) ? adx[last] : null,
    plusDILast: Number.isFinite(plusDI[last]) ? plusDI[last] : null,
    minusDILast: Number.isFinite(minusDI[last]) ? minusDI[last] : null,
  };
}

/**
 * True recursive SuperTrend indicator with trailing stop bands and trend flips
 */
export function calculateSuperTrend(
  candles: Candle[],
  atrSeries: number[],
  multiplier = 3.0
): SuperTrendPoint[] {
  const points: SuperTrendPoint[] = [];
  if (candles.length === 0) return points;

  let prevFinalUpper = NaN;
  let prevFinalLower = NaN;
  let prevDirection: 1 | -1 = 1;
  let prevClose = NaN;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const atr = atrSeries[i];
    if (!Number.isFinite(atr)) {
      prevClose = c.close;
      continue;
    }

    const hl2 = (c.high + c.low) / 2;
    const basicUpper = hl2 + multiplier * atr;
    const basicLower = hl2 - multiplier * atr;

    const finalUpper =
      !Number.isFinite(prevFinalUpper) || basicUpper < prevFinalUpper || prevClose > prevFinalUpper
        ? basicUpper
        : prevFinalUpper;

    const finalLower =
      !Number.isFinite(prevFinalLower) || basicLower > prevFinalLower || prevClose < prevFinalLower
        ? basicLower
        : prevFinalLower;

    let direction: 1 | -1 = prevDirection;
    if (!Number.isFinite(prevFinalUpper) || !Number.isFinite(prevFinalLower)) {
      direction = c.close >= hl2 ? 1 : -1;
    } else if (prevDirection === -1 && c.close > prevFinalUpper) {
      direction = 1;
    } else if (prevDirection === 1 && c.close < prevFinalLower) {
      direction = -1;
    }

    const value = direction === 1 ? finalLower : finalUpper;
    points.push({ time: c.time, value, direction });

    prevFinalUpper = finalUpper;
    prevFinalLower = finalLower;
    prevDirection = direction;
    prevClose = c.close;
  }

  return points;
}

/**
 * Rolling Session VWAP with exact volume-weighted variance & ±1σ / ±2σ bands
 */
export function calculateVWAPBands(candles: Candle[]): {
  series: { time: number; value: number; upper1: number; lower1: number; upper2: number; lower2: number }[];
  vwap: number | null;
  std: number | null;
  zScore: number | null;
} {
  if (candles.length === 0) {
    return { series: [], vwap: null, std: null, zScore: null };
  }

  let cumPV = 0;
  let cumPV2 = 0;
  let cumV = 0;
  let lastResetDay = -1;
  const series: { time: number; value: number; upper1: number; lower1: number; upper2: number; lower2: number }[] = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const utcDay = Math.floor(c.time / 86_400_000);
    // Reset at UTC midnight only when we have enough intraday bars in current session
    if (lastResetDay !== -1 && utcDay !== lastResetDay && candles.length - i >= 12) {
      cumPV = 0;
      cumPV2 = 0;
      cumV = 0;
    }
    lastResetDay = utcDay;

    const tp = (c.high + c.low + c.close) / 3;
    const vol = Math.max(0, c.volume);
    cumPV += tp * vol;
    cumPV2 += tp * tp * vol;
    cumV += vol;

    if (cumV <= 0) continue;
    const vwap = cumPV / cumV;
    const variance = Math.max(0, cumPV2 / cumV - vwap * vwap);
    const std = Math.sqrt(variance);
    series.push({
      time: c.time,
      value: vwap,
      upper1: vwap + std,
      lower1: vwap - std,
      upper2: vwap + 2 * std,
      lower2: vwap - 2 * std,
    });
  }

  const last = series[series.length - 1];
  const lastPrice = candles[candles.length - 1].close;
  if (!last) {
    return { series, vwap: null, std: null, zScore: null };
  }
  const std = last.upper1 - last.value;
  const zScore = std > 1e-12 ? (lastPrice - last.value) / std : 0;

  return {
    series,
    vwap: last.value,
    std,
    zScore,
  };
}

/**
 * Real Volume Profile Visible Range (VPVR) with POC, VAH, VAL (70% Value Area)
 */
export function calculateVolumeProfile(
  candles: Candle[],
  lookback = 120,
  numBins = 24
): VolumeProfileResult | null {
  const slice = candles.slice(-lookback);
  if (slice.length < 10) return null;

  let minLow = Infinity;
  let maxHigh = -Infinity;
  for (const c of slice) {
    if (c.low < minLow) minLow = c.low;
    if (c.high > maxHigh) maxHigh = c.high;
  }
  if (!Number.isFinite(minLow) || !Number.isFinite(maxHigh) || maxHigh <= minLow) return null;

  const step = (maxHigh - minLow) / numBins;
  const bins: VolumeProfileBin[] = Array.from({ length: numBins }, (_, i) => ({
    priceLow: minLow + i * step,
    priceHigh: minLow + (i + 1) * step,
    priceMid: minLow + (i + 0.5) * step,
    volume: 0,
    buyVolume: 0,
    sellVolume: 0,
  }));

  let totalVolume = 0;
  for (const c of slice) {
    const range = Math.max(step * 0.1, c.high - c.low);
    const takerBuyRatio =
      c.takerBuyBaseVolume !== undefined && c.volume > 0
        ? Math.min(1, Math.max(0, c.takerBuyBaseVolume / c.volume))
        : c.close >= c.open
          ? 0.6
          : 0.4;

    const startIdx = Math.max(0, Math.min(numBins - 1, Math.floor((c.low - minLow) / step)));
    const endIdx = Math.max(0, Math.min(numBins - 1, Math.floor((c.high - minLow) / step)));

    for (let b = startIdx; b <= endIdx; b++) {
      const overlapLow = Math.max(c.low, bins[b].priceLow);
      const overlapHigh = Math.min(c.high, bins[b].priceHigh);
      const frac = Math.max(0, (overlapHigh - overlapLow) / range);
      const volShare = endIdx === startIdx ? c.volume : c.volume * frac;
      bins[b].volume += volShare;
      bins[b].buyVolume += volShare * takerBuyRatio;
      bins[b].sellVolume += volShare * (1 - takerBuyRatio);
      totalVolume += volShare;
    }
  }

  if (totalVolume <= 0) return null;

  let pocIdx = 0;
  for (let i = 1; i < bins.length; i++) {
    if (bins[i].volume > bins[pocIdx].volume) pocIdx = i;
  }

  // Expand outwards from POC until 70% of total volume is captured
  const targetVol = totalVolume * 0.7;
  let capturedVol = bins[pocIdx].volume;
  let lowIdx = pocIdx;
  let highIdx = pocIdx;

  while (capturedVol < targetVol && (lowIdx > 0 || highIdx < numBins - 1)) {
    const nextLowVol = lowIdx > 0 ? bins[lowIdx - 1].volume : -1;
    const nextHighVol = highIdx < numBins - 1 ? bins[highIdx + 1].volume : -1;
    if (nextHighVol >= nextLowVol && highIdx < numBins - 1) {
      highIdx++;
      capturedVol += bins[highIdx].volume;
    } else if (lowIdx > 0) {
      lowIdx--;
      capturedVol += bins[lowIdx].volume;
    } else {
      break;
    }
  }

  return {
    bins,
    poc: bins[pocIdx].priceMid,
    vah: bins[highIdx].priceHigh,
    val: bins[lowIdx].priceLow,
    totalVolume,
  };
}

/**
 * Fractal swing pivot detection
 */
export function detectSwingPivots(
  candles: Candle[],
  leftBars = 3,
  rightBars = 3
): { highs: number[]; lows: number[] } {
  const highs: number[] = [];
  const lows: number[] = [];
  if (candles.length < leftBars + rightBars + 1) return { highs, lows };

  for (let i = leftBars; i < candles.length - rightBars; i++) {
    const currH = candles[i].high;
    const currL = candles[i].low;
    let isHigh = true;
    let isLow = true;

    for (let j = i - leftBars; j <= i + rightBars; j++) {
      if (j === i) continue;
      if (candles[j].high >= currH) isHigh = false;
      if (candles[j].low <= currL) isLow = false;
      if (!isHigh && !isLow) break;
    }

    if (isHigh) highs.push(i);
    if (isLow) lows.push(i);
  }
  return { highs, lows };
}

/**
 * Full indicator bundle computation over candles
 */
export function computeAllIndicators(
  candles: Candle[],
  rsiPeriod: number,
  atrPeriod: number
): IndicatorSnapshot {
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const lastIdx = candles.length - 1;

  const rsi = calculateWilderRSI(closes, rsiPeriod);
  const atr = calculateATRSeries(candles, atrPeriod);
  const ema9 = calculateEMA(closes, 9);
  const ema20 = calculateEMA(closes, 20);
  const ema21 = calculateEMA(closes, 21);
  const ema50 = calculateEMA(closes, 50);
  const ema200 = calculateEMA(closes, 200);
  const sma20 = calculateSMA(closes, 20);
  const sma50 = calculateSMA(closes, 50);
  const volSma20 = calculateSMA(volumes, 20);
  const volZScore =
    volumes.length >= 21 ? calculateZScore(volumes[lastIdx], volumes.slice(-21, -1)) : null;

  const macd = calculateMACD(closes, 12, 26, 9);
  const bollinger = calculateBollingerBands(closes, 20, 2.0);
  const keltner = calculateKeltnerChannels(candles, atr, 20, 1.5);
  const adx = calculateADX(candles, 14);
  const superTrend = calculateSuperTrend(candles, atr, 3.0);
  const vwapData = calculateVWAPBands(candles);
  const volumeProfile = calculateVolumeProfile(candles, Math.min(120, candles.length), 24);

  // TTM Squeeze detection
  let squeezeActive = false;
  let squeezeFired: 'bull' | 'bear' | null = null;
  if (
    lastIdx >= 2 &&
    Number.isFinite(bollinger.upper[lastIdx]) &&
    Number.isFinite(keltner.upper[lastIdx])
  ) {
    const currInside =
      bollinger.upper[lastIdx] < keltner.upper[lastIdx] &&
      bollinger.lower[lastIdx] > keltner.lower[lastIdx];
    const prevInside =
      Number.isFinite(bollinger.upper[lastIdx - 1]) &&
      Number.isFinite(keltner.upper[lastIdx - 1]) &&
      bollinger.upper[lastIdx - 1] < keltner.upper[lastIdx - 1] &&
      bollinger.lower[lastIdx - 1] > keltner.lower[lastIdx - 1];

    squeezeActive = currInside;
    if (prevInside && !currInside && Number.isFinite(macd.histogram[lastIdx])) {
      squeezeFired = macd.histogram[lastIdx] >= 0 ? 'bull' : 'bear';
    }
  }

  return {
    rsi,
    rsiLast: lastIdx >= 0 && Number.isFinite(rsi[lastIdx]) ? rsi[lastIdx] : null,
    atr,
    atrLast: lastIdx >= 0 && Number.isFinite(atr[lastIdx]) ? atr[lastIdx] : null,
    ema9,
    ema20,
    ema21,
    ema50,
    ema200,
    sma20,
    sma50,
    volSma20,
    volZScore,
    macd,
    bollinger,
    keltner,
    squeezeActive,
    squeezeFired,
    adx,
    superTrend,
    superTrendLast: superTrend.length > 0 ? superTrend[superTrend.length - 1] : null,
    vwap: vwapData.vwap,
    vwapSeries: vwapData.series,
    vwapStd: vwapData.std,
    vwapZScore: vwapData.zScore,
    volumeProfile,
  };
}

/**
 * Institutional Order Book Microstructure:
 * - Exponentially distance-weighted Bid/Ask Imbalance
 * - Cont-Kukanov-Stoikov Order Flow Imbalance (OFI)
 * - Volume-weighted Micro-Price & Skew
 * - Spread (bps) + Rolling Z-Score
 * - Dynamic BTC-notional Whale Wall detection
 * - Liquidity Vacuum / Gap detection
 */
export function computeOrderBookMicrostructure(
  orderBook: OrderBook,
  prevOrderBook: OrderBook | null,
  spreadHistoryBps: number[],
  wallBtc: number,
  btcPrice: number,
  currentPrice: number
): OrderBookMicrostructure | null {
  if (orderBook.bids.length === 0 || orderBook.asks.length === 0) return null;

  const bestBid = orderBook.bids[0][0];
  const bestBidQty = orderBook.bids[0][1];
  const bestAsk = orderBook.asks[0][0];
  const bestAskQty = orderBook.asks[0][1];

  const midPrice = (bestBid + bestAsk) / 2;
  if (midPrice <= 0) return null;

  const denomQty = bestBidQty + bestAskQty;
  const microPrice =
    denomQty > 0 ? (bestBid * bestAskQty + bestAsk * bestBidQty) / denomQty : midPrice;
  const microPriceSkewPct = ((microPrice - midPrice) / midPrice) * 100;

  const spreadAbs = Math.max(0, bestAsk - bestBid);
  const spreadBps = (spreadAbs / midPrice) * 10_000;
  const spreadZScore =
    spreadHistoryBps.length >= 10 ? calculateZScore(spreadBps, spreadHistoryBps) : 0;

  let bidVolTotal = 0;
  let askVolTotal = 0;
  let weightedBid = 0;
  let weightedAsk = 0;

  for (let i = 0; i < orderBook.bids.length; i++) {
    const [p, q] = orderBook.bids[i];
    bidVolTotal += q;
    const distPct = Math.abs(midPrice - p) / midPrice;
    const w = Math.exp(-distPct * 800); // decay sharply with distance
    weightedBid += q * w;
  }
  for (let i = 0; i < orderBook.asks.length; i++) {
    const [p, q] = orderBook.asks[i];
    askVolTotal += q;
    const distPct = Math.abs(p - midPrice) / midPrice;
    const w = Math.exp(-distPct * 800);
    weightedAsk += q * w;
  }

  const totalWeighted = weightedBid + weightedAsk;
  const weightedImbalance = totalWeighted > 0 ? (weightedBid - weightedAsk) / totalWeighted : 0;

  const top5Bids = orderBook.bids.slice(0, 5).reduce((s, [, q]) => s + q, 0);
  const top5Asks = orderBook.asks.slice(0, 5).reduce((s, [, q]) => s + q, 0);
  const top5Ratio = top5Bids / Math.max(1e-9, top5Asks);

  // Cont-Kukanov-Stoikov OFI (multi-level top 5 contribution)
  let ofi = 0;
  if (prevOrderBook && prevOrderBook.bids.length > 0 && prevOrderBook.asks.length > 0) {
    const levels = Math.min(5, orderBook.bids.length, prevOrderBook.bids.length, orderBook.asks.length, prevOrderBook.asks.length);
    for (let i = 0; i < levels; i++) {
      const weight = 1 / (i + 1);
      const [pb, qb] = orderBook.bids[i];
      const [pbPrev, qbPrev] = prevOrderBook.bids[i];
      const [pa, qa] = orderBook.asks[i];
      const [paPrev, qaPrev] = prevOrderBook.asks[i];

      let eB = 0;
      if (pb > pbPrev) eB = qb;
      else if (pb === pbPrev) eB = qb - qbPrev;
      else eB = -qbPrev;

      let eA = 0;
      if (pa < paPrev) eA = qa;
      else if (pa === paPrev) eA = qa - qaPrev;
      else eA = -qaPrev;

      ofi += weight * (eB - eA);
    }
  }
  // Normalize top-5 OFI against top-20 average depth so deep 500-level books don't flatten OFI to ~0
  const top20Bids = orderBook.bids.slice(0, 20).reduce((s, [, q]) => s + q, 0);
  const top20Asks = orderBook.asks.slice(0, 20).reduce((s, [, q]) => s + q, 0);
  const top20AvgDepth = (top20Bids + top20Asks) / 2;
  const ofiScale = Math.max(top20AvgDepth * 0.45, 1e-6);
  const ofiNormalized = Math.tanh(ofi / ofiScale);

  // Dynamic Whale Walls across FULL synchronized depth based on real BTC notional price
  const refPrice = currentPrice > 0 ? currentPrice : midPrice;
  const effectiveBtcPrice = btcPrice > 0 ? btcPrice : refPrice;
  const wallNotionalUsd = Math.max(10_000, wallBtc * effectiveBtcPrice);

  const walls: WallInfo[] = [];
  for (const [price, qty] of orderBook.asks) {
    const notional = price * qty;
    if (notional >= wallNotionalUsd) {
      walls.push({
        side: 'ask',
        price,
        quantity: qty,
        notionalUsd: notional,
        distancePct: ((price - refPrice) / refPrice) * 100,
      });
    }
  }
  for (const [price, qty] of orderBook.bids) {
    const notional = price * qty;
    if (notional >= wallNotionalUsd) {
      walls.push({
        side: 'bid',
        price,
        quantity: qty,
        notionalUsd: notional,
        distancePct: ((refPrice - price) / refPrice) * 100,
      });
    }
  }
  walls.sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct));

  // Liquidity gaps across nearest 100 levels per side (5x deeper than top-20 without tail noise)
  const gaps: LiquidityGap[] = [];
  const gapThresholdPct = 0.08;
  const askGapLimit = Math.min(100, orderBook.asks.length - 1);
  for (let i = 0; i < askGapLimit; i++) {
    const p1 = orderBook.asks[i][0];
    const p2 = orderBook.asks[i + 1][0];
    const gPct = ((p2 - p1) / p1) * 100;
    if (gPct >= gapThresholdPct) {
      gaps.push({ side: 'ask', fromPrice: p1, toPrice: p2, gapPct: gPct });
    }
  }
  const bidGapLimit = Math.min(100, orderBook.bids.length - 1);
  for (let i = 0; i < bidGapLimit; i++) {
    const p1 = orderBook.bids[i][0];
    const p2 = orderBook.bids[i + 1][0];
    const gPct = ((p1 - p2) / p1) * 100;
    if (gPct >= gapThresholdPct) {
      gaps.push({ side: 'bid', fromPrice: p1, toPrice: p2, gapPct: gPct });
    }
  }

  return {
    bestBid,
    bestAsk,
    midPrice,
    microPrice,
    microPriceSkewPct,
    spreadAbs,
    spreadBps,
    spreadZScore,
    bidVolTotal,
    askVolTotal,
    weightedImbalance,
    top5Ratio,
    ofi,
    ofiNormalized,
    depthLevels: Math.min(orderBook.bids.length, orderBook.asks.length),
    walls,
    gaps,
  };
}

/**
 * Real quantitative performance analytics & per-strategy attribution
 */
export function computePerformanceStats(signals: TradingSignal[]): PerformanceStats {
  const closedSignals = signals
    .filter((s) => s.status === 'tp' || s.status === 'sl' || s.status === 'closed')
    .sort((a, b) => (a.closedAt ?? a.timestamp) - (b.closedAt ?? b.timestamp));

  const tpSignals = signals.filter((s) => s.status === 'tp');
  const slSignals = signals.filter((s) => s.status === 'sl');
  const activeSignals = signals.filter((s) => s.status === 'active');

  const returnsPct: number[] = [];
  const returnsR: number[] = [];
  let grossWinPct = 0;
  let grossLossPct = 0;
  let winRSum = 0;
  let winRCount = 0;
  let lossRSum = 0;
  let lossRCount = 0;
  let flatRCount = 0;

  let equity = 0;
  let peakEquity = 0;
  let maxDrawdownPct = 0;
  let currentStreak = 0;
  let bestWinStreak = 0;

  const attrMap = new Map<
    StrategyKey,
    { total: number; tp: number; sl: number; closed: number; wins: number; losses: number; rSum: number }
  >();
  const tagMap = new Map<
    string,
    { total: number; closed: number; wins: number; losses: number; rSum: number }
  >();

  for (const sig of signals) {
    const isClosed = sig.status === 'tp' || sig.status === 'sl' || sig.status === 'closed';
    const r =
      sig.realizedR ?? (sig.status === 'tp' ? sig.rrRatio : sig.status === 'sl' ? -1 : 0);
    for (const key of sig.contributingStrategies || []) {
      const entry = attrMap.get(key) ?? {
        total: 0,
        tp: 0,
        sl: 0,
        closed: 0,
        wins: 0,
        losses: 0,
        rSum: 0,
      };
      entry.total++;
      if (sig.status === 'tp') entry.tp++;
      if (sig.status === 'sl') entry.sl++;
      if (isClosed) {
        entry.closed++;
        entry.rSum += r;
        if (r > 0) entry.wins++;
        else if (r < 0) entry.losses++;
      }
      attrMap.set(key, entry);
    }

    if (sig.tags && sig.tags.length > 0) {
      const seenTags = new Set<string>();
      for (const raw of sig.tags) {
        const tag = raw.trim().toLowerCase();
        if (!tag || seenTags.has(tag)) continue;
        seenTags.add(tag);
        const tEntry = tagMap.get(tag) ?? {
          total: 0,
          closed: 0,
          wins: 0,
          losses: 0,
          rSum: 0,
        };
        tEntry.total++;
        if (isClosed) {
          tEntry.closed++;
          tEntry.rSum += r;
          if (r > 0) tEntry.wins++;
          else if (r < 0) tEntry.losses++;
        }
        tagMap.set(tag, tEntry);
      }
    }
  }

  for (const sig of closedSignals) {
    const r = sig.realizedR ?? (sig.status === 'tp' ? sig.rrRatio : sig.status === 'sl' ? -1 : 0);
    const pct = sig.realizedPct ?? 0;
    returnsR.push(r);
    returnsPct.push(pct);

    if (pct > 0) grossWinPct += pct;
    else grossLossPct += Math.abs(pct);

    if (r > 0) {
      winRSum += r;
      winRCount++;
      currentStreak = currentStreak >= 0 ? currentStreak + 1 : 1;
      if (currentStreak > bestWinStreak) bestWinStreak = currentStreak;
    } else if (r < 0) {
      lossRSum += Math.abs(r);
      lossRCount++;
      currentStreak = currentStreak <= 0 ? currentStreak - 1 : -1;
    } else {
      flatRCount++;
    }

    equity += pct;
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity - equity;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;
  }

  const closedCount = closedSignals.length;
  const decidedRCount = winRCount + lossRCount;
  const winRate = decidedRCount > 0 ? (winRCount / decidedRCount) * 100 : 0;
  const tpSlTotal = tpSignals.length + slSignals.length;
  const tpSlWinRate = tpSlTotal > 0 ? (tpSignals.length / tpSlTotal) * 100 : 0;
  const profitFactor =
    grossLossPct > 0 ? grossWinPct / grossLossPct : grossWinPct > 0 ? Infinity : null;
  const cumulativeR = returnsR.reduce((a, b) => a + b, 0);
  const expectancyR = closedCount > 0 ? cumulativeR / closedCount : 0;
  const avgWinR = winRCount > 0 ? winRSum / winRCount : 0;
  const avgLossR = lossRCount > 0 ? -(lossRSum / lossRCount) : 0;

  let sharpeLike: number | null = null;
  if (returnsPct.length >= 3) {
    const mean = returnsPct.reduce((a, b) => a + b, 0) / returnsPct.length;
    const std = calculateStdDev(returnsPct, true);
    if (std > 1e-9) {
      sharpeLike = mean / std;
    }
  }

  const attributions: StrategyAttribution[] = Array.from(attrMap.entries())
    .map(([key, v]) => ({
      key,
      displayName: STRATEGY_METADATA_MAP[key]?.displayName ?? key,
      total: v.total,
      tp: v.tp,
      sl: v.sl,
      closed: v.closed,
      wins: v.wins,
      losses: v.losses,
      winRate: v.wins + v.losses > 0 ? (v.wins / (v.wins + v.losses)) * 100 : 0,
      avgR: v.closed > 0 ? v.rSum / v.closed : 0,
    }))
    .sort((a, b) => b.total - a.total || b.winRate - a.winRate);

  const tagAttributions: TagAttribution[] = Array.from(tagMap.entries())
    .map(([tag, v]) => ({
      tag,
      total: v.total,
      closed: v.closed,
      wins: v.wins,
      losses: v.losses,
      winRate: v.wins + v.losses > 0 ? (v.wins / (v.wins + v.losses)) * 100 : 0,
      avgR: v.closed > 0 ? v.rSum / v.closed : 0,
      cumulativeR: v.rSum,
    }))
    .sort((a, b) => b.total - a.total || b.avgR - a.avgR);

  const closedTimestamps = closedSignals.map((s) => s.closedAt ?? s.timestamp);
  const cusum = computeCUSUMDrift(returnsR, closedTimestamps);

  return {
    total: signals.length,
    active: activeSignals.length,
    closed: closedCount,
    tp: tpSignals.length,
    sl: slSignals.length,
    winCount: winRCount,
    lossCount: lossRCount,
    flatCount: flatRCount,
    winRate,
    tpSlWinRate,
    profitFactor,
    expectancyR,
    avgWinR,
    avgLossR,
    cumulativePnlPct: equity,
    cumulativeR,
    maxDrawdownPct,
    sharpeLike,
    currentStreak,
    bestWinStreak,
    attributions,
    tagAttributions,
    cusum,
  };
}

/**
 * Two-sided Page's CUSUM Drift Detector over chronological closed trade R-multiples.
 * Uses empirical baseline mean/std (with floor σ >= 0.25R), slack k = 0.5σ, and decision threshold h = 4.0σ.
 * Detects statistically significant negative performance decay (C⁻ > h) or positive regime shift (C⁺ > h).
 */
export function computeCUSUMDrift(
  returnsR: number[],
  timestamps: number[] = []
): CUSUMDriftState {
  const minSamples = 10;
  const n = returnsR.length;
  if (n < minSamples) {
    const partialMean = n > 0 ? returnsR.reduce((a, b) => a + b, 0) / n : 0;
    return {
      status: 'insufficient',
      sampleSize: n,
      minSamples,
      baselineMeanR: partialMean,
      recentMeanR: partialMean,
      cPlus: 0,
      cMinus: 0,
      thresholdH: 1,
      driftEvents: 0,
      lastDriftAt: null,
    };
  }

  const baselineCount = Math.min(20, Math.max(6, Math.floor(n * 0.5)));
  const baseline = returnsR.slice(0, baselineCount);
  const baselineMeanR = baseline.reduce((a, b) => a + b, 0) / baseline.length;
  const baselineStd = Math.max(0.25, calculateStdDev(baseline, true));

  const k = 0.5 * baselineStd;
  const thresholdH = 4.0 * baselineStd;

  let cPlus = 0;
  let cMinus = 0;
  let driftEvents = 0;
  let lastDriftAt: number | null = null;
  let lastDriftType: 'negative_drift' | 'positive_drift' | null = null;

  for (let i = baselineCount; i < n; i++) {
    const r = returnsR[i];
    if (!Number.isFinite(r)) continue;
    cPlus = Math.max(0, cPlus + (r - baselineMeanR) - k);
    cMinus = Math.max(0, cMinus + (baselineMeanR - r) - k);

    if (cMinus > thresholdH) {
      driftEvents++;
      lastDriftAt = timestamps[i] ?? null;
      lastDriftType = 'negative_drift';
      cMinus = 0;
      cPlus = 0;
    } else if (cPlus > thresholdH) {
      driftEvents++;
      lastDriftAt = timestamps[i] ?? null;
      lastDriftType = 'positive_drift';
      cPlus = 0;
      cMinus = 0;
    }
  }

  const recentSlice = returnsR.slice(-Math.min(10, n));
  const recentMeanR = recentSlice.reduce((a, b) => a + b, 0) / recentSlice.length;

  // Report active drift when current statistic is elevated (>=0.85h) or last trade crossed threshold
  const status: CUSUMDriftState['status'] =
    cMinus >= thresholdH * 0.85 || (lastDriftType === 'negative_drift' && lastDriftAt === timestamps[n - 1])
      ? 'negative_drift'
      : cPlus >= thresholdH * 0.85 || (lastDriftType === 'positive_drift' && lastDriftAt === timestamps[n - 1])
        ? 'positive_drift'
        : 'stable';

  return {
    status,
    sampleSize: n,
    minSamples,
    baselineMeanR,
    recentMeanR,
    cPlus,
    cMinus,
    thresholdH,
    driftEvents,
    lastDriftAt,
  };
}
