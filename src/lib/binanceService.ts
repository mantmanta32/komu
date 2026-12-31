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
  markPrice?: number;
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
      let markPrice: number | undefined;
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

      // Real Futures Funding Rate & Open Interest
      if (feed === 'FUTURES') {
        auxTasks.push(
          fetchWithTimeout(`${FUTURES_REST}/fapi/v1/premiumIndex?symbol=${sym}`, 6000)
            .then(async (r) => {
              if (!r.ok) return;
              const d = (await r.json()) as { lastFundingRate?: string; markPrice?: string };
              if (d.lastFundingRate !== undefined) fundingRate = parseFloat(d.lastFundingRate) * 100;
              if (d.markPrice !== undefined) markPrice = parseFloat(d.markPrice);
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
        markPrice,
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
  openInterest?: number;
}> {
  const sym = symbol.toUpperCase();
  const out: { fundingRate?: number; markPrice?: number; openInterest?: number } = {};
  await Promise.all([
    fetchWithTimeout(`${FUTURES_REST}/fapi/v1/premiumIndex?symbol=${sym}`, 5000)
      .then(async (r) => {
        if (!r.ok) return;
        const d = (await r.json()) as { lastFundingRate?: string; markPrice?: string };
        if (d.lastFundingRate !== undefined) out.fundingRate = parseFloat(d.lastFundingRate) * 100;
        if (d.markPrice !== undefined) out.markPrice = parseFloat(d.markPrice);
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

export function buildCombinedStreamUrl(
  symbol: string,
  timeframe: Timeframe,
  feed: FeedSource
): string {
  const lower = symbol.toLowerCase();
  const streams = [
    `${lower}@ticker`,
    `${lower}@depth20@100ms`,
    `${lower}@trade`,
    `${lower}@kline_${timeframe}`,
  ];
  if (lower !== 'btcusdt') {
    streams.push('btcusdt@ticker');
  }
  const base = feed === 'FUTURES' ? FUTURES_WS : SPOT_WS;
  return `${base}?streams=${streams.join('/')}`;
}
