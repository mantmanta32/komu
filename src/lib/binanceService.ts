import type { Candle, FeedSource, Timeframe } from '../types/trading';

const FUTURES_REST = 'https://fapi.binance.com';
const FUTURES_WS = 'wss://fstream.binance.com/stream';
const SPOT_REST = 'https://data-api.binance.vision';
const SPOT_WS = 'wss://stream.binance.com:9443/stream';

function mapRawKlines(data: (string | number)[][]): Candle[] {
  return data.map((d) => ({
    time: Number(d[0]),
    open: parseFloat(String(d[1])),
    high: parseFloat(String(d[2])),
    low: parseFloat(String(d[3])),
    close: parseFloat(String(d[4])),
    volume: parseFloat(String(d[5])),
    quoteVolume: parseFloat(String(d[7])),
    trades: Number(d[8]),
    takerBuyBaseVolume: parseFloat(String(d[9])),
  }));
}

async function fetchWithTimeout(url: string, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface InitialMarketFetchResult {
  candles: Candle[];
  feedSource: FeedSource;
  btcPrice: number;
  fundingRate?: number;
  fundingRateHistory?: number[];
  markPrice?: number;
  indexPrice?: number;
  nextFundingTime?: number;
  openInterest?: number;
  tickerPrice?: number;
  change24h?: number;
  volume24h?: number;
}

export async function fetchInitialMarketData(
  symbol: string,
  timeframe: Timeframe,
  preferredFeed: FeedSource = 'FUTURES'
): Promise<InitialMarketFetchResult> {
  const sym = symbol.toUpperCase();
  const order: FeedSource[] = preferredFeed === 'FUTURES' ? ['FUTURES', 'SPOT'] : ['SPOT', 'FUTURES'];
  let lastError: Error | null = null;

  for (const feed of order) {
    try {
      const restBase = feed === 'FUTURES' ? FUTURES_REST : SPOT_REST;
      const klinePath = feed === 'FUTURES' ? '/fapi/v1/klines' : '/api/v3/klines';
      const tickerPath = feed === 'FUTURES' ? '/fapi/v1/ticker/24hr' : '/api/v3/ticker/24hr';
      const pricePath = feed === 'FUTURES' ? '/fapi/v1/ticker/price' : '/api/v3/ticker/price';

      const klineUrl = `${restBase}${klinePath}?symbol=${sym}&interval=${timeframe}&limit=500`;
      const klineRes = await fetchWithTimeout(klineUrl, 9000);
      if (!klineRes.ok) {
        throw new Error(`${feed} klines HTTP ${klineRes.status}`);
      }
      const rawKlines = (await klineRes.json()) as (string | number)[][];
      if (!Array.isArray(rawKlines) || rawKlines.length === 0) {
        throw new Error(`${feed} boş mum verisi döndü`);
      }
      const candles = mapRawKlines(rawKlines);

      let btcPrice = sym === 'BTCUSDT' ? candles[candles.length - 1].close : 0;
      let fundingRate: number | undefined;
      let fundingRateHistory: number[] | undefined;
      let markPrice: number | undefined;
      let indexPrice: number | undefined;
      let nextFundingTime: number | undefined;
      let openInterest: number | undefined;
      let tickerPrice: number | undefined = candles[candles.length - 1].close;
      let change24h: number | undefined;
      let volume24h: number | undefined;

      const auxTasks: Promise<void>[] = [];

      // 24h ticker
      auxTasks.push(
        fetchWithTimeout(`${restBase}${tickerPath}?symbol=${sym}`, 6000)
          .then(async (r) => {
            if (!r.ok) return;
            const d = (await r.json()) as { lastPrice?: string; priceChangePercent?: string; quoteVolume?: string };
            if (d.lastPrice) tickerPrice = parseFloat(d.lastPrice);
            if (d.priceChangePercent) change24h = parseFloat(d.priceChangePercent);
            if (d.quoteVolume) volume24h = parseFloat(d.quoteVolume);
          })
          .catch(() => undefined)
      );

      // Live BTC reference price for whale wall notional calculation
      if (sym !== 'BTCUSDT') {
        auxTasks.push(
          fetchWithTimeout(`${restBase}${pricePath}?symbol=BTCUSDT`, 6000)
            .then(async (r) => {
              if (!r.ok) return;
              const d = (await r.json()) as { price?: string };
              if (d.price) btcPrice = parseFloat(d.price);
            })
            .catch(() => undefined)
        );
      }

      // Real Futures Funding Rate, History, Index/Mark Price & Open Interest
      if (feed === 'FUTURES') {
        auxTasks.push(
          fetchWithTimeout(`${FUTURES_REST}/fapi/v1/premiumIndex?symbol=${sym}`, 6000)
            .then(async (r) => {
              if (!r.ok) return;
              const d = (await r.json()) as {
                lastFundingRate?: string;
                markPrice?: string;
                indexPrice?: string;
                nextFundingTime?: number | string;
              };
              if (d.lastFundingRate !== undefined) fundingRate = parseFloat(d.lastFundingRate) * 100;
              if (d.markPrice !== undefined) markPrice = parseFloat(d.markPrice);
              if (d.indexPrice !== undefined) indexPrice = parseFloat(d.indexPrice);
              if (d.nextFundingTime !== undefined) nextFundingTime = Number(d.nextFundingTime);
            })
            .catch(() => undefined)
        );
        auxTasks.push(
          fetchWithTimeout(`${FUTURES_REST}/fapi/v1/fundingRate?symbol=${sym}&limit=30`, 6000)
            .then(async (r) => {
              if (!r.ok) return;
              const rows = (await r.json()) as Array<{ fundingRate?: string }>;
              if (Array.isArray(rows) && rows.length > 0) {
                const parsed = rows
                  .map((row) => parseFloat(String(row.fundingRate ?? '')) * 100)
                  .filter(Number.isFinite);
                if (parsed.length > 0) fundingRateHistory = parsed;
              }
            })
            .catch(() => undefined)
        );
        auxTasks.push(
          fetchWithTimeout(`${FUTURES_REST}/fapi/v1/openInterest?symbol=${sym}`, 6000)
            .then(async (r) => {
              if (!r.ok) return;
              const d = (await r.json()) as { openInterest?: string };
              if (d.openInterest !== undefined) openInterest = parseFloat(d.openInterest);
            })
            .catch(() => undefined)
        );
      }

      await Promise.all(auxTasks);

      if (btcPrice <= 0) {
        btcPrice = candles[candles.length - 1].close;
      }

      return {
        candles,
        feedSource: feed,
        btcPrice,
        fundingRate,
        fundingRateHistory,
        markPrice,
        indexPrice,
        nextFundingTime,
        openInterest,
        tickerPrice,
        change24h,
        volume24h,
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError ?? new Error('Binance API bağlantısı kurulamadı');
}

export async function fetchFuturesDerivatives(symbol: string): Promise<{
  fundingRate?: number;
  markPrice?: number;
  indexPrice?: number;
  nextFundingTime?: number;
  openInterest?: number;
}> {
  const sym = symbol.toUpperCase();
  const out: {
    fundingRate?: number;
    markPrice?: number;
    indexPrice?: number;
    nextFundingTime?: number;
    openInterest?: number;
  } = {};
  await Promise.all([
    fetchWithTimeout(`${FUTURES_REST}/fapi/v1/premiumIndex?symbol=${sym}`, 5000)
      .then(async (r) => {
        if (!r.ok) return;
        const d = (await r.json()) as {
          lastFundingRate?: string;
          markPrice?: string;
          indexPrice?: string;
          nextFundingTime?: number | string;
        };
        if (d.lastFundingRate !== undefined) out.fundingRate = parseFloat(d.lastFundingRate) * 100;
        if (d.markPrice !== undefined) out.markPrice = parseFloat(d.markPrice);
        if (d.indexPrice !== undefined) out.indexPrice = parseFloat(d.indexPrice);
        if (d.nextFundingTime !== undefined) out.nextFundingTime = Number(d.nextFundingTime);
      })
      .catch(() => undefined),
    fetchWithTimeout(`${FUTURES_REST}/fapi/v1/openInterest?symbol=${sym}`, 5000)
      .then(async (r) => {
        if (!r.ok) return;
        const d = (await r.json()) as { openInterest?: string };
        if (d.openInterest !== undefined) out.openInterest = parseFloat(d.openInterest);
      })
      .catch(() => undefined),
  ]);
  return out;
}

export async function fetchFundingRateHistory(
  symbol: string,
  limit = 30
): Promise<number[] | undefined> {
  const sym = symbol.toUpperCase();
  try {
    const r = await fetchWithTimeout(
      `${FUTURES_REST}/fapi/v1/fundingRate?symbol=${sym}&limit=${limit}`,
      6000
    );
    if (!r.ok) return undefined;
    const rows = (await r.json()) as Array<{ fundingRate?: string }>;
    if (!Array.isArray(rows) || rows.length === 0) return undefined;
    const parsed = rows
      .map((row) => parseFloat(String(row.fundingRate ?? '')) * 100)
      .filter(Number.isFinite);
    return parsed.length > 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export async function fetchDepthSnapshot(
  symbol: string,
  feed: FeedSource,
  limit: 100 | 500 | 1000 = 500
): Promise<{
  lastUpdateId: number;
  bids: [number, number][];
  asks: [number, number][];
}> {
  const sym = symbol.toUpperCase();
  const restBase = feed === 'FUTURES' ? FUTURES_REST : SPOT_REST;
  const path = feed === 'FUTURES' ? '/fapi/v1/depth' : '/api/v3/depth';
  const res = await fetchWithTimeout(`${restBase}${path}?symbol=${sym}&limit=${limit}`, 7000);
  if (!res.ok) {
    throw new Error(`${feed} depth HTTP ${res.status}`);
  }
  const d = (await res.json()) as {
    lastUpdateId?: number;
    bids?: [string, string][];
    asks?: [string, string][];
  };
  if (!Array.isArray(d.bids) || !Array.isArray(d.asks)) {
    throw new Error(`${feed} boş depth snapshot döndü`);
  }
  return {
    lastUpdateId: Number(d.lastUpdateId ?? 0),
    bids: d.bids.map(([p, q]) => [parseFloat(p), parseFloat(q)]),
    asks: d.asks.map(([p, q]) => [parseFloat(p), parseFloat(q)]),
  };
}

export function buildCombinedStreamUrl(
  symbol: string,
  timeframe: Timeframe,
  feed: FeedSource
): string {
  const lower = symbol.toLowerCase();
  const streams = [
    `${lower}@ticker`,
    `${lower}@depth@100ms`,
    `${lower}@trade`,
    `${lower}@kline_${timeframe}`,
  ];
  if (lower !== 'btcusdt') {
    streams.push('btcusdt@ticker');
  }
  const base = feed === 'FUTURES' ? FUTURES_WS : SPOT_WS;
  return `${base}?streams=${streams.join('/')}`;
}

export function buildMultiTickerStreamUrl(
  symbols: string[],
  feed: FeedSource
): string {
  const streams = symbols.map((s) => `${s.toLowerCase()}@ticker`);
  const base = feed === 'FUTURES' ? FUTURES_WS : SPOT_WS;
  return `${base}?streams=${streams.join('/')}`;
}
