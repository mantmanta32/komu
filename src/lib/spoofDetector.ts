import type { AggTrade, OrderBook, SpoofEvent } from '../types/trading';

interface TrackedWall {
  side: 'bid' | 'ask';
  price: number;
  initialQty: number;
  peakQty: number;
  notionalUsd: number;
  firstSeenTs: number;
  lastSeenTs: number;
  executedQty: number;
  minDistPct: number;
}

/**
 * Real-data Order Book Spoof Detector
 * Tracks large BTC-notional walls across synchronized @depth@100ms order book snapshots (top 80 levels) and reconciles
 * sudden disappearances against actual executed @trade volume at the same price level.
 * If >=65% of a wall vanishes within 15s while <=25% was actually filled by trades,
 * it is flagged as a pulled/cancelled spoof wall.
 */
export class SpoofDetector {
  private trackedBids = new Map<string, TrackedWall>();
  private trackedAsks = new Map<string, TrackedWall>();
  private recentEvents: SpoofEvent[] = [];
  private lastAlertTsBySide: Record<'bid' | 'ask', number> = { bid: 0, ask: 0 };

  private readonly maxLifetimeMs = 15_000;
  private readonly minLifetimeMs = 200;
  private readonly pullRatioThreshold = 0.65; // >=65% removed
  private readonly maxFillRatio = 0.25; // <=25% filled by real trades
  private readonly sideCooldownMs = 12_000;
  private readonly maxHistory = 20;

  public reset(): void {
    this.trackedBids.clear();
    this.trackedAsks.clear();
    this.recentEvents = [];
    this.lastAlertTsBySide = { bid: 0, ask: 0 };
  }

  public getRecentEvents(maxAgeMs = 45_000): SpoofEvent[] {
    const cutoff = Date.now() - maxAgeMs;
    return this.recentEvents.filter((e) => e.timestamp >= cutoff);
  }

  private priceKey(price: number): string {
    return price.toPrecision(8);
  }

  /**
   * Accumulate actual executed trade quantity against tracked walls near trade.price
   * so genuinely filled walls are NOT misclassified as spoofs.
   */
  public recordTrade(trade: AggTrade): void {
    if (trade.quantity <= 0 || trade.price <= 0) return;
    const tol = trade.price * 0.00025;

    // Aggressive sell (isBuyerMaker = true) consumes bid walls; aggressive buy consumes ask walls
    const bookMap = trade.isBuyerMaker ? this.trackedBids : this.trackedAsks;
    for (const wall of bookMap.values()) {
      if (Math.abs(wall.price - trade.price) <= tol) {
        wall.executedQty += trade.quantity;
      }
    }
  }

  /**
   * Compare incoming @depth20@100ms order book against tracked large walls.
   * Returns any newly detected SpoofEvent(s).
   */
  public processOrderBook(
    symbol: string,
    orderBook: OrderBook,
    wallBtc: number,
    btcPrice: number,
    livePrice: number
  ): SpoofEvent[] {
    const now = orderBook.timestamp || Date.now();
    const bids = orderBook.bids.length > 80 ? orderBook.bids.slice(0, 80) : orderBook.bids;
    const asks = orderBook.asks.length > 80 ? orderBook.asks.slice(0, 80) : orderBook.asks;
    if (bids.length === 0 || asks.length === 0) return [];

    const bestBid = bids[0][0];
    const bestAsk = asks[0][0];
    const lowestBid = bids[bids.length - 1][0];
    const highestAsk = asks[asks.length - 1][0];
    const refPrice = livePrice > 0 ? livePrice : (bestBid + bestAsk) / 2;
    if (refPrice <= 0) return [];

    const effectiveBtc = btcPrice > 0 ? btcPrice : refPrice;
    // Scale threshold dynamically: 50% of configured wallBtc in USD (floor $100k for real institutional size)
    const minWallNotionalUsd = Math.max(100_000, effectiveBtc * Math.max(1, wallBtc) * 0.5);

    const currentBids = new Map<string, { price: number; qty: number }>();
    for (const [price, qty] of bids) {
      if (price > 0 && qty > 0) currentBids.set(this.priceKey(price), { price, qty });
    }

    const currentAsks = new Map<string, { price: number; qty: number }>();
    for (const [price, qty] of asks) {
      if (price > 0 && qty > 0) currentAsks.set(this.priceKey(price), { price, qty });
    }

    const detected: SpoofEvent[] = [];

    this.evaluateSide(
      'bid',
      symbol,
      this.trackedBids,
      currentBids,
      lowestBid,
      bestAsk,
      refPrice,
      now,
      detected
    );
    this.evaluateSide(
      'ask',
      symbol,
      this.trackedAsks,
      currentAsks,
      bestBid,
      highestAsk,
      refPrice,
      now,
      detected
    );

    // Register / refresh large walls in nearest 80 levels
    this.trackSideWalls('bid', bids, this.trackedBids, minWallNotionalUsd, refPrice, now);
    this.trackSideWalls('ask', asks, this.trackedAsks, minWallNotionalUsd, refPrice, now);

    if (detected.length > 0) {
      for (const ev of detected) {
        this.recentEvents.unshift(ev);
      }
      if (this.recentEvents.length > this.maxHistory) {
        this.recentEvents = this.recentEvents.slice(0, this.maxHistory);
      }
    }

    return detected;
  }

  private trackSideWalls(
    side: 'bid' | 'ask',
    levels: [number, number][],
    tracked: Map<string, TrackedWall>,
    minNotionalUsd: number,
    refPrice: number,
    now: number
  ): void {
    for (const [price, qty] of levels) {
      if (price <= 0 || qty <= 0) continue;
      const notionalUsd = price * qty;
      if (notionalUsd < minNotionalUsd) continue;

      const key = this.priceKey(price);
      const distPct = (Math.abs(price - refPrice) / refPrice) * 100;
      const existing = tracked.get(key);
      if (existing) {
        existing.lastSeenTs = now;
        if (qty > existing.peakQty) {
          existing.peakQty = qty;
          existing.notionalUsd = price * qty;
        }
        if (distPct < existing.minDistPct) existing.minDistPct = distPct;
      } else {
        tracked.set(key, {
          side,
          price,
          initialQty: qty,
          peakQty: qty,
          notionalUsd,
          firstSeenTs: now,
          lastSeenTs: now,
          executedQty: 0,
          minDistPct: distPct,
        });
      }
    }
  }

  private evaluateSide(
    side: 'bid' | 'ask',
    symbol: string,
    tracked: Map<string, TrackedWall>,
    current: Map<string, { price: number; qty: number }>,
    bandLow: number,
    bandHigh: number,
    refPrice: number,
    now: number,
    detected: SpoofEvent[]
  ): void {
    const toDelete: string[] = [];

    for (const [key, wall] of tracked.entries()) {
      const lifetimeMs = now - wall.firstSeenTs;
      if (lifetimeMs > this.maxLifetimeMs) {
        toDelete.push(key);
        continue;
      }

      // Only evaluate disappearance if price level is still within visible top-20 depth window
      const insideBand =
        side === 'bid'
          ? wall.price >= bandLow && wall.price <= refPrice * 1.002
          : wall.price <= bandHigh && wall.price >= refPrice * 0.998;
      if (!insideBand) {
        toDelete.push(key);
        continue;
      }

      const curr = current.get(key);
      const currQty = curr ? curr.qty : 0;
      const removedQty = wall.peakQty - currQty;
      const pullRatio = wall.peakQty > 0 ? removedQty / wall.peakQty : 0;

      if (pullRatio >= this.pullRatioThreshold) {
        const fillRatio = removedQty > 0 ? Math.min(1, wall.executedQty / removedQty) : 0;
        const closeEnough = wall.minDistPct <= 0.85;
        const cooldownOk = now - this.lastAlertTsBySide[side] >= this.sideCooldownMs;

        if (
          lifetimeMs >= this.minLifetimeMs &&
          fillRatio <= this.maxFillRatio &&
          closeEnough &&
          cooldownOk
        ) {
          this.lastAlertTsBySide[side] = now;
          const pulledNotionalUsd = removedQty * wall.price;
          detected.push({
            id: `spoof_${now}_${side}_${Math.random().toString(36).slice(2, 6)}`,
            timestamp: now,
            symbol,
            side,
            expectedDirection: side === 'bid' ? 'down' : 'up',
            price: wall.price,
            pulledQty: removedQty,
            pulledNotionalUsd,
            fillRatio,
            lifetimeMs,
            distancePct: (Math.abs(wall.price - refPrice) / refPrice) * 100,
          });
        }
        toDelete.push(key);
      }
    }

    for (const key of toDelete) {
      tracked.delete(key);
    }
  }
}
