import type { Timeframe } from '../types/trading';

export function getDecimalPlaces(price: number | undefined | null): number {
  if (price === undefined || price === null || !Number.isFinite(price)) return 2;
  const abs = Math.abs(price);
  if (abs === 0) return 2;
  if (abs >= 1000) return 2;
  if (abs >= 10) return 3;
  if (abs >= 1) return 3;
  if (abs >= 0.01) return 4;
  if (abs >= 0.0001) return 6;
  return 8;
}

export function formatPrice(price: number | undefined | null): string {
  if (price === undefined || price === null || !Number.isFinite(price)) return '-';
  const decimals = getDecimalPlaces(price);
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatCompactNumber(val: number | undefined | null): string {
  if (val === undefined || val === null || !Number.isFinite(val)) return '-';
  const sign = val < 0 ? '-' : '';
  const abs = Math.abs(val);
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  if (abs >= 1) return `${sign}${abs.toFixed(2)}`;
  return `${sign}${abs.toFixed(4)}`;
}

export function formatOrderQty(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  if (qty >= 100) return qty.toFixed(0);
  if (qty >= 10) return qty.toFixed(1);
  if (qty >= 1) return qty.toFixed(2);
  if (qty >= 0.01) return qty.toFixed(3);
  if (qty >= 0.0001) return qty.toFixed(4);
  return qty.toExponential(1);
}

export function formatPercent(val: number | undefined | null, decimals = 2, showPlus = true): string {
  if (val === undefined || val === null || !Number.isFinite(val)) return '-';
  const prefix = showPlus && val > 0 ? '+' : '';
  return `${prefix}${val.toFixed(decimals)}%`;
}

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function timeframeToMs(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 60_000;
    case '5m':
      return 300_000;
    case '15m':
      return 900_000;
    case '30m':
      return 1_800_000;
    case '1h':
      return 3_600_000;
    case '4h':
      return 14_400_000;
    case '1d':
      return 86_400_000;
    default:
      return 900_000;
  }
}

export function snapTimestampToCandle(timestampMs: number, tf: Timeframe): number {
  const interval = timeframeToMs(tf);
  return Math.floor(timestampMs / interval) * interval;
}
