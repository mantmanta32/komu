import type { FeedSource, OrderBook, OrderBookLevel } from '../types/trading';

export interface DepthDiffEvent {
  firstUpdateId: number; // U
  finalUpdateId: number; // u
  prevFinalUpdateId?: number; // pu (Futures only)
  bids: [string, string][];
  asks: [string, string][];
  timestamp: number;
}

export interface DepthSnapshot {
  lastUpdateId: number;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
}

export type DepthSyncState = 'idle' | 'buffering' | 'synced';

/**
 * Maintains a synchronized local Binance order book (up to 500 levels per side)
 * using REST initial snapshots paired with `@depth@100ms` incremental diff updates.
 * Follows Binance Futures (`pu === prevU`) and Spot (`U <= prevU + 1`) sync rules.
 */
export class OrderBookManager {
  private bids = new Map<number, number>();
  private asks = new Map<number, number>();
  private lastUpdateId: number | null = null;
  private syncState: DepthSyncState = 'idle';
  private awaitingBridge = false;
  private feed: FeedSource = 'FUTURES';
  private buffer: DepthDiffEvent[] = [];
  private snapshotInFlight = false;
  private lastResyncAttemptTs = 0;
  private crossedTickCount = 0;
  private lastTimestamp = 0;

  private readonly maxLevels: number;
  private readonly maxMapSize: number;
  private readonly maxBufferSize = 250;
  private readonly resyncCooldownMs = 3000;

  constructor(maxLevels = 500) {
    this.maxLevels = maxLevels;
    this.maxMapSize = Math.ceil(maxLevels * 1.35);
  }

  public reset(feed: FeedSource): void {
    this.bids.clear();
    this.asks.clear();
    this.lastUpdateId = null;
    this.syncState = 'idle';
    this.awaitingBridge = false;
    this.feed = feed;
    this.buffer = [];
    this.snapshotInFlight = false;
    this.lastResyncAttemptTs = 0;
    this.crossedTickCount = 0;
    this.lastTimestamp = 0;
  }

  public setFeed(feed: FeedSource): void {
    if (this.feed !== feed) {
      this.reset(feed);
    }
  }

  public getSyncState(): DepthSyncState {
    return this.syncState;
  }

  public needsSnapshot(): boolean {
    if (this.snapshotInFlight) return false;
    if (this.syncState === 'synced') return false;
    return Date.now() - this.lastResyncAttemptTs >= this.resyncCooldownMs;
  }

  public beginSnapshot(): void {
    this.snapshotInFlight = true;
    this.lastResyncAttemptTs = Date.now();
    if (this.syncState === 'idle') {
      this.syncState = 'buffering';
    }
  }

  public failSnapshot(): void {
    this.snapshotInFlight = false;
    if (this.syncState !== 'synced') {
      this.syncState = 'idle';
    }
  }

  /**
   * Apply a REST depth snapshot and replay buffered diff events according to Binance rules.
   */
  public applySnapshot(snapshot: DepthSnapshot): OrderBook | null {
    this.snapshotInFlight = false;
    this.bids.clear();
    this.asks.clear();

    for (const [price, qty] of snapshot.bids) {
      if (price > 0 && qty > 0) this.bids.set(price, qty);
    }
    for (const [price, qty] of snapshot.asks) {
      if (price > 0 && qty > 0) this.asks.set(price, qty);
    }

    this.lastUpdateId = snapshot.lastUpdateId;
    this.lastTimestamp = Date.now();
    this.crossedTickCount = 0;
    this.syncState = 'synced';
    this.awaitingBridge = true;

    const pending = this.buffer;
    this.buffer = [];

    for (const ev of pending) {
      const result = this.applySyncedDiff(ev);
      if (result.needsResync) {
        this.syncState = 'buffering';
        this.buffer = [];
        return null;
      }
    }

    return this.buildOrderBook();
  }

  /**
   * Process an incoming `@depth@100ms` diff frame.
   * Returns updated OrderBook when synced and changed, plus `needsResync` if a sequence gap occurred.
   */
  public processDiff(event: DepthDiffEvent): {
    book: OrderBook | null;
    needsResync: boolean;
  } {
    if (this.syncState !== 'synced' || this.lastUpdateId === null) {
      this.buffer.push(event);
      if (this.buffer.length > this.maxBufferSize) {
        this.buffer.shift();
      }
      return { book: null, needsResync: this.needsSnapshot() };
    }

    const res = this.applySyncedDiff(event);
    if (res.needsResync) {
      this.syncState = 'buffering';
      this.buffer = [event];
      return { book: null, needsResync: this.needsSnapshot() };
    }
    if (!res.applied) {
      return { book: null, needsResync: false };
    }

    const book = this.buildOrderBook();
    // Guard against crossed book corruption caused by dropped frames
    if (
      book.bids.length > 0 &&
      book.asks.length > 0 &&
      book.bids[0][0] >= book.asks[0][0]
    ) {
      this.crossedTickCount++;
      if (this.crossedTickCount >= 3 && this.needsSnapshot()) {
        this.crossedTickCount = 0;
        this.syncState = 'buffering';
        this.buffer = [];
        return { book: null, needsResync: true };
      }
      return { book: null, needsResync: false };
    }
    this.crossedTickCount = 0;

    return { book, needsResync: false };
  }

  private applySyncedDiff(event: DepthDiffEvent): {
    applied: boolean;
    needsResync: boolean;
  } {
    if (this.lastUpdateId === null) return { applied: false, needsResync: true };

    if (this.feed === 'FUTURES') {
      if (event.finalUpdateId < this.lastUpdateId) {
        return { applied: false, needsResync: false };
      }
      if (this.awaitingBridge) {
        if (
          event.firstUpdateId <= this.lastUpdateId &&
          event.finalUpdateId >= this.lastUpdateId
        ) {
          this.awaitingBridge = false;
        } else if (event.firstUpdateId > this.lastUpdateId) {
          // Snapshot fell behind the stream; continue cleanly if close or resync
          return { applied: false, needsResync: true };
        } else {
          return { applied: false, needsResync: false };
        }
      } else if (
        event.prevFinalUpdateId !== undefined &&
        event.prevFinalUpdateId !== this.lastUpdateId
      ) {
        return { applied: false, needsResync: true };
      }
    } else {
      // SPOT sync rules
      if (event.finalUpdateId <= this.lastUpdateId) {
        return { applied: false, needsResync: false };
      }
      if (this.awaitingBridge) {
        if (
          event.firstUpdateId <= this.lastUpdateId + 1 &&
          event.finalUpdateId >= this.lastUpdateId + 1
        ) {
          this.awaitingBridge = false;
        } else if (event.firstUpdateId > this.lastUpdateId + 1) {
          return { applied: false, needsResync: true };
        } else {
          return { applied: false, needsResync: false };
        }
      } else if (event.firstUpdateId > this.lastUpdateId + 1) {
        return { applied: false, needsResync: true };
      }
    }

    for (let i = 0; i < event.bids.length; i++) {
      const p = parseFloat(event.bids[i][0]);
      const q = parseFloat(event.bids[i][1]);
      if (!Number.isFinite(p) || p <= 0) continue;
      if (!Number.isFinite(q) || q <= 0) this.bids.delete(p);
      else this.bids.set(p, q);
    }

    for (let i = 0; i < event.asks.length; i++) {
      const p = parseFloat(event.asks[i][0]);
      const q = parseFloat(event.asks[i][1]);
      if (!Number.isFinite(p) || p <= 0) continue;
      if (!Number.isFinite(q) || q <= 0) this.asks.delete(p);
      else this.asks.set(p, q);
    }

    this.lastUpdateId = event.finalUpdateId;
    this.lastTimestamp = event.timestamp || Date.now();
    return { applied: true, needsResync: false };
  }

  private buildOrderBook(): OrderBook {
    const sortedBids: OrderBookLevel[] = Array.from(this.bids.entries());
    sortedBids.sort((a, b) => b[0] - a[0]);

    const sortedAsks: OrderBookLevel[] = Array.from(this.asks.entries());
    sortedAsks.sort((a, b) => a[0] - b[0]);

    // Trim excess far-tail levels from backing Maps to bound memory & sort cost
    if (this.bids.size > this.maxMapSize) {
      for (let i = this.maxLevels; i < sortedBids.length; i++) {
        this.bids.delete(sortedBids[i][0]);
      }
    }
    if (this.asks.size > this.maxMapSize) {
      for (let i = this.maxLevels; i < sortedAsks.length; i++) {
        this.asks.delete(sortedAsks[i][0]);
      }
    }

    return {
      bids: sortedBids.length > this.maxLevels ? sortedBids.slice(0, this.maxLevels) : sortedBids,
      asks: sortedAsks.length > this.maxLevels ? sortedAsks.slice(0, this.maxLevels) : sortedAsks,
      lastUpdateId: this.lastUpdateId,
      timestamp: this.lastTimestamp,
    };
  }
}
