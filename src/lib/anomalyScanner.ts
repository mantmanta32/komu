import type {
  AnomalyType,
  Candle,
  IndicatorSnapshot,
  MarketAnomaly,
  MarketAnomalyReport,
  OrderBookMicrostructure,
  SpoofEvent,
} from '../types/trading';
import { calculateZScore } from './mathEngine';

/**
 * Real-data Market Manipulation & Anomaly Scanner
 * Monitors live Binance candles, volume/taker distributions, and order book microstructure
 * for: Volume Spikes, ATR-normalized Price Shocks, Wash Trading footprints, Stop-Hunt sweeps,
 * and extreme Spread/Order-Book Imbalance anomalies.
 */
export class AnomalyScanner {
  private history: MarketAnomaly[] = [];
  private lastAlertTsByType: Partial<Record<AnomalyType, number>> = {};

  private readonly alertCooldownMs = 45_000;
  private readonly activeWindowMs = 90_000;
  private readonly maxHistory = 30;

  public reset(): void {
    this.history = [];
    this.lastAlertTsByType = {};
  }

  public getReport(recentSpoofs: SpoofEvent[] = []): MarketAnomalyReport {
    const now = Date.now();
    const cutoff = now - this.activeWindowMs;
    const active = this.history.filter((a) => a.timestamp >= cutoff);

    let riskScore = 0;
    for (const ev of active) {
      riskScore += ev.severity === 'high' ? 45 : ev.severity === 'medium' ? 25 : 12;
    }
    riskScore += Math.min(30, recentSpoofs.length * 15);
    riskScore = Math.min(100, Math.round(riskScore));

    const level: MarketAnomalyReport['level'] =
      riskScore >= 55 ? 'critical' : riskScore >= 25 ? 'elevated' : 'normal';

    return {
      riskScore,
      level,
      activeCount: active.length,
      recent: active.slice(0, 6),
    };
  }

  private canEmit(type: AnomalyType, now: number): boolean {
    const last = this.lastAlertTsByType[type] ?? 0;
    return now - last >= this.alertCooldownMs;
  }

  private pushEvent(ev: MarketAnomaly): void {
    this.lastAlertTsByType[ev.type] = ev.timestamp;
    this.history.unshift(ev);
    if (this.history.length > this.maxHistory) {
      this.history = this.history.slice(0, this.maxHistory);
    }
  }

  /**
   * Scan live market state for manipulation/anomalies.
   * Returns any newly triggered MarketAnomaly alerts (cooldown-deduplicated per type).
   */
  public scan(
    symbol: string,
    candles: Candle[],
    indicators: IndicatorSnapshot,
    microstructure: OrderBookMicrostructure | null,
    livePrice: number
  ): MarketAnomaly[] {
    const now = Date.now();
    const emitted: MarketAnomaly[] = [];
    if (candles.length < 32) return emitted;

    const last = candles[candles.length - 1];
    const prior30 = candles.slice(-31, -1);
    const prior15 = candles.slice(-16, -1);
    const atr = indicators.atrLast && indicators.atrLast > 0 ? indicators.atrLast : null;
    const refPrice = livePrice > 0 ? livePrice : last.close;
    const range = Math.max(1e-12, last.high - last.low);
    const body = Math.abs(last.close - last.open);
    const bodyMovePct = last.open > 0 ? (body / last.open) * 100 : 0;

    // 1. Volume Spike (out-of-sample Z-score vs prior 30 real candles)
    const volWindow = prior30.map((c) => c.volume);
    const volZ = calculateZScore(last.volume, volWindow);
    const volMean = volWindow.reduce((a, b) => a + b, 0) / Math.max(1, volWindow.length);
    const volRatio = volMean > 0 ? last.volume / volMean : 1;

    if (volZ >= 3.2 && volRatio >= 2.2 && this.canEmit('volume_spike', now)) {
      const ev: MarketAnomaly = {
        id: `anom_vol_${now}_${Math.random().toString(36).slice(2, 5)}`,
        timestamp: now,
        symbol,
        type: 'volume_spike',
        severity: volZ >= 4.5 ? 'high' : 'medium',
        title: 'Hacim Patlaması',
        detail: `${volRatio.toFixed(1)}× ort. hacim (Z:+${volZ.toFixed(1)}σ)`,
        metricValue: volZ,
      };
      this.pushEvent(ev);
      emitted.push(ev);
    }

    // 2. Price Shock / Flash Pump or Dump (ATR-normalized or >=2.5% single candle move)
    const isAtrShock = atr !== null && body >= atr * 3.2;
    const isPctShock = bodyMovePct >= 2.5;
    if ((isAtrShock || isPctShock) && this.canEmit('price_shock', now)) {
      const dir = last.close >= last.open ? 'Pump' : 'Dump';
      const atrLabel = atr ? `${(body / atr).toFixed(1)}× ATR` : `%${bodyMovePct.toFixed(2)}`;
      const ev: MarketAnomaly = {
        id: `anom_px_${now}_${Math.random().toString(36).slice(2, 5)}`,
        timestamp: now,
        symbol,
        type: 'price_shock',
        severity: bodyMovePct >= 3.5 || (atr !== null && body >= atr * 4.5) ? 'high' : 'medium',
        title: `Ani Fiyat Şoku (${dir})`,
        detail: `${last.close >= last.open ? '+' : '-'}${bodyMovePct.toFixed(2)}% (${atrLabel})`,
        metricValue: bodyMovePct,
      };
      this.pushEvent(ev);
      emitted.push(ev);
    }

    // 3. Wash Trading / Artificial Churn (high volume, flat price, ~50/50 taker balance)
    const hasTakerVol =
      last.takerBuyBaseVolume !== undefined &&
      Number.isFinite(last.takerBuyBaseVolume) &&
      last.volume > 0;
    const takerBuyRatio = hasTakerVol
      ? Math.max(0, Math.min(1, last.takerBuyBaseVolume! / last.volume))
      : null;
    const isFlatPrice =
      (atr !== null && range <= atr * 0.4) || bodyMovePct <= 0.08;
    const isBalancedFlow = takerBuyRatio !== null && takerBuyRatio >= 0.45 && takerBuyRatio <= 0.55;

    if (
      volRatio >= 2.2 &&
      isFlatPrice &&
      isBalancedFlow &&
      this.canEmit('wash_trading', now)
    ) {
      const ev: MarketAnomaly = {
        id: `anom_wash_${now}_${Math.random().toString(36).slice(2, 5)}`,
        timestamp: now,
        symbol,
        type: 'wash_trading',
        severity: volRatio >= 3.5 ? 'high' : 'medium',
        title: 'Olası Wash Trading',
        detail: `${volRatio.toFixed(1)}× hacim, yatay fiyat, Taker %${Math.round((takerBuyRatio ?? 0.5) * 100)}`,
        metricValue: volRatio,
      };
      this.pushEvent(ev);
      emitted.push(ev);
    }

    // 4. Stop-Hunt / Liquidity Sweep Wick (sweeps 15-bar extreme then snaps back inside)
    if (atr !== null && prior15.length >= 10 && range >= atr * 1.5 && this.canEmit('stop_hunt', now)) {
      const prevHigh = Math.max(...prior15.map((c) => c.high));
      const prevLow = Math.min(...prior15.map((c) => c.low));
      const upperWickRatio = (last.high - Math.max(last.open, last.close)) / range;
      const lowerWickRatio = (Math.min(last.open, last.close) - last.low) / range;

      const sweptHigh = last.high > prevHigh + atr * 0.35 && last.close < prevHigh && upperWickRatio >= 0.62;
      const sweptLow = last.low < prevLow - atr * 0.35 && last.close > prevLow && lowerWickRatio >= 0.62;

      if (sweptHigh || sweptLow) {
        const wickPct = Math.round((sweptHigh ? upperWickRatio : lowerWickRatio) * 100);
        const ev: MarketAnomaly = {
          id: `anom_sh_${now}_${Math.random().toString(36).slice(2, 5)}`,
          timestamp: now,
          symbol,
          type: 'stop_hunt',
          severity: 'high',
          title: sweptHigh ? 'Stop-Hunt (Üst Likidite)' : 'Stop-Hunt (Alt Likidite)',
          detail: `%${wickPct} ret fitili @ ${refPrice.toPrecision(6)}`,
          metricValue: wickPct,
        };
        this.pushEvent(ev);
        emitted.push(ev);
      }
    }

    // 5. Order Book Manipulation (Spread shock OR extreme book layering/imbalance)
    if (microstructure && this.canEmit('book_manipulation', now)) {
      const spreadShock = microstructure.spreadZScore >= 3.0 && microstructure.spreadBps >= 5;
      const extremeImbalance =
        Math.abs(microstructure.weightedImbalance) >= 0.78 &&
        Math.abs(microstructure.ofiNormalized) >= 0.65;

      if (spreadShock || extremeImbalance) {
        const title = spreadShock
          ? 'Spread Şoku'
          : microstructure.weightedImbalance > 0
            ? 'Aşırı Bid Baskısı'
            : 'Aşırı Ask Baskısı';
        const detail = spreadShock
          ? `${microstructure.spreadBps.toFixed(1)} bps (Z:+${microstructure.spreadZScore.toFixed(1)}σ)`
          : `Imb ${Math.round(microstructure.weightedImbalance * 100)}% · OFI ${microstructure.ofiNormalized.toFixed(2)}`;
        const ev: MarketAnomaly = {
          id: `anom_ob_${now}_${Math.random().toString(36).slice(2, 5)}`,
          timestamp: now,
          symbol,
          type: 'book_manipulation',
          severity: spreadShock && microstructure.spreadZScore >= 4.0 ? 'high' : 'medium',
          title,
          detail,
          metricValue: spreadShock
            ? microstructure.spreadZScore
            : Math.abs(microstructure.weightedImbalance) * 100,
        };
        this.pushEvent(ev);
        emitted.push(ev);
      }
    }

    return emitted;
  }
}
