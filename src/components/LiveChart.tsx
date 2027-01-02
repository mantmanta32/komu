import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import {
  createChart,
  CrosshairMode,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
  LineStyle,
} from 'lightweight-charts';
import { Plus, Minus, RotateCcw, Layers, X } from 'lucide-react';
import type {
  Candle,
  ChartOverlayConfig,
  IndicatorSnapshot,
  ThemeMode,
  TradingSignal,
} from '../types/trading';
import { formatCompactNumber, formatPrice, getDecimalPlaces } from '../lib/formatters';
import { triggerHaptic } from '../lib/audioEngine';

export interface LiveChartHandle {
  setFullData: (candles: Candle[], indicators: IndicatorSnapshot) => void;
  updateRealtime: (candle: Candle, indicators: IndicatorSnapshot) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
}

interface LiveChartProps {
  theme: ThemeMode;
  symbol: string;
  currentPrice: number;
  signals: TradingSignal[];
  focusedSignalId?: string | null;
  hiddenMarkerIds: Set<string>;
  indicators: IndicatorSnapshot;
  overlays: ChartOverlayConfig;
  onToggleOverlay: (key: keyof ChartOverlayConfig) => void;
  lastFlash: { type: 'buy' | 'sell' | 'tp' | 'sl' | 'war'; ts: number } | null;
  delta5s?: number;
  fullHeight?: boolean;
  splitRatioPct?: number;
  visible: boolean;
}

interface CrosshairInfo {
  timeLabel: string;
  price: number;
  changePct: number;
  rsi: number | null;
  isLiveCandle: boolean;
}

function getCssVar(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

// Deterministic stylized grey candlestick bars [wickTop%, wickBottom%, bodyTop%, bodyBottom%, vol%]
const SKELETON_CANDLES: ReadonlyArray<[number, number, number, number, number]> = [
  [54, 76, 58, 70, 26], [49, 71, 54, 65, 34], [46, 68, 52, 62, 22], [41, 64, 46, 56, 42],
  [44, 66, 48, 58, 30], [39, 61, 44, 54, 38], [35, 58, 40, 50, 48], [38, 60, 42, 52, 28],
  [43, 66, 48, 59, 36], [47, 70, 52, 64, 44], [45, 67, 50, 60, 24], [38, 62, 43, 55, 52],
  [33, 57, 38, 49, 60], [29, 51, 34, 43, 46], [32, 54, 37, 46, 32], [35, 58, 40, 50, 38],
  [30, 53, 35, 45, 44], [25, 48, 30, 40, 54], [28, 51, 33, 43, 30], [31, 55, 36, 48, 40],
  [26, 49, 31, 42, 50], [22, 45, 27, 37, 58], [24, 47, 29, 39, 34], [20, 44, 25, 35, 46],
  [18, 41, 22, 33, 42], [21, 43, 25, 36, 36],
];

export const LiveChart = forwardRef<LiveChartHandle, LiveChartProps>(function LiveChart(
  {
    theme,
    symbol,
    currentPrice,
    signals,
    focusedSignalId,
    hiddenMarkerIds,
    indicators,
    overlays,
    onToggleOverlay,
    lastFlash,
    delta5s = 0,
    fullHeight = false,
    splitRatioPct,
    visible,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapUpperRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapLowerRef = useRef<ISeriesApi<'Line'> | null>(null);
  const superTrendBullRef = useRef<ISeriesApi<'Line'> | null>(null);
  const superTrendBearRef = useRef<ISeriesApi<'Line'> | null>(null);
  const dynamicPriceLinesRef = useRef<IPriceLine[]>([]);
  const lastCandlesRef = useRef<Candle[]>([]);
  const lastIndicatorsRef = useRef<IndicatorSnapshot>(indicators);
  const overlaysRef = useRef<ChartOverlayConfig>(overlays);
  const pendingCandleRef = useRef<Candle | null>(null);
  const rafIdRef = useRef<number | null>(null);

  const [flashClass, setFlashClass] = useState<string>('');
  const [flashColor, setFlashColor] = useState<string>('transparent');
  const [flashKey, setFlashKey] = useState(0);
  const [layersOpen, setLayersOpen] = useState(false);
  const [hasCandleData, setHasCandleData] = useState(false);
  const [crosshairInfo, setCrosshairInfo] = useState<CrosshairInfo | null>(null);
  const lastTapRef = useRef<number>(0);

  overlaysRef.current = overlays;

  useEffect(() => {
    if (!layersOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLayersOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [layersOpen]);

  const applyOverlays = (candles: Candle[], ind: IndicatorSnapshot, cfg: ChartOverlayConfig) => {
    if (!chartRef.current || candles.length === 0) return;

    if (ema20SeriesRef.current) {
      if (cfg.ema20) {
        const data = candles
          .map((c, i) => ({ time: Math.floor(c.time / 1000) as UTCTimestamp, value: ind.ema20[i] }))
          .filter((p) => Number.isFinite(p.value));
        ema20SeriesRef.current.setData(data);
      } else {
        ema20SeriesRef.current.setData([]);
      }
    }

    if (ema50SeriesRef.current) {
      if (cfg.ema50) {
        const data = candles
          .map((c, i) => ({ time: Math.floor(c.time / 1000) as UTCTimestamp, value: ind.ema50[i] }))
          .filter((p) => Number.isFinite(p.value));
        ema50SeriesRef.current.setData(data);
      } else {
        ema50SeriesRef.current.setData([]);
      }
    }

    if (vwapSeriesRef.current && vwapUpperRef.current && vwapLowerRef.current) {
      if (cfg.vwap && ind.vwapSeries.length > 0) {
        vwapSeriesRef.current.setData(
          ind.vwapSeries.map((v) => ({ time: Math.floor(v.time / 1000) as UTCTimestamp, value: v.value }))
        );
        vwapUpperRef.current.setData(
          ind.vwapSeries.map((v) => ({ time: Math.floor(v.time / 1000) as UTCTimestamp, value: v.upper1 }))
        );
        vwapLowerRef.current.setData(
          ind.vwapSeries.map((v) => ({ time: Math.floor(v.time / 1000) as UTCTimestamp, value: v.lower1 }))
        );
      } else {
        vwapSeriesRef.current.setData([]);
        vwapUpperRef.current.setData([]);
        vwapLowerRef.current.setData([]);
      }
    }

    if (superTrendBullRef.current && superTrendBearRef.current) {
      if (cfg.superTrend && ind.superTrend.length > 0) {
        const bullPts: { time: UTCTimestamp; value?: number }[] = [];
        const bearPts: { time: UTCTimestamp; value?: number }[] = [];
        for (const p of ind.superTrend) {
          const t = Math.floor(p.time / 1000) as UTCTimestamp;
          if (p.direction === 1) {
            bullPts.push({ time: t, value: p.value });
            bearPts.push({ time: t });
          } else {
            bearPts.push({ time: t, value: p.value });
            bullPts.push({ time: t });
          }
        }
        superTrendBullRef.current.setData(bullPts);
        superTrendBearRef.current.setData(bearPts);
      } else {
        superTrendBullRef.current.setData([]);
        superTrendBearRef.current.setData([]);
      }
    }
  };

  // Init chart once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const textColor = getCssVar('--text-secondary', '#8b9bb0');
    const gridColor = getCssVar('--chart-grid', 'rgba(148,163,184,0.08)');
    const borderColor = getCssVar('--border', '#212a36');
    const pos = getCssVar('--positive', '#10b981');
    const neg = getCssVar('--negative', '#f43f5e');

    const chart = createChart(el, {
      width: el.clientWidth || 600,
      height: el.clientHeight || 400,
      layout: {
        background: { color: 'transparent' },
        textColor,
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { labelBackgroundColor: getCssVar('--panel-elevated', '#161d27') },
        horzLine: { labelBackgroundColor: getCssVar('--panel-elevated', '#161d27') },
      },
      rightPriceScale: {
        borderColor,
        minimumWidth: 70,
        scaleMargins: { top: 0.08, bottom: 0.2 },
      },
      localization: {
        locale: 'tr-TR',
        priceFormatter: (price: number) => formatPrice(price),
        timeFormatter: (time: Time) => {
          const ts = typeof time === 'number' ? time * 1000 : Date.now();
          return new Date(ts).toLocaleString('tr-TR', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          });
        },
      },
      handleScale: {
        pinch: true,
        mouseWheel: true,
        axisPressedMouseMove: true,
      },
      timeScale: {
        borderColor,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
        rightBarStaysOnScroll: false,
        tickMarkFormatter: (time: Time, tickMarkType: number) => {
          if (typeof time !== 'number') return '';
          const d = new Date(time * 1000);
          if (tickMarkType <= 2) {
            return d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' });
          }
          return d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
        },
      },
    });

    const candles = chart.addCandlestickSeries({
      upColor: pos,
      downColor: neg,
      borderVisible: false,
      wickUpColor: pos,
      wickDownColor: neg,
    });

    const volume = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volume.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const ema20 = chart.addLineSeries({
      color: '#38bdf8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const ema50 = chart.addLineSeries({
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const vwap = chart.addLineSeries({
      color: '#a78bfa',
      lineWidth: 2,
      lineStyle: LineStyle.Solid,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const vwapUpper = chart.addLineSeries({
      color: 'rgba(167, 139, 250, 0.45)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const vwapLower = chart.addLineSeries({
      color: 'rgba(167, 139, 250, 0.45)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const stBull = chart.addLineSeries({
      color: pos,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const stBear = chart.addLineSeries({
      color: neg,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candles;
    volumeSeriesRef.current = volume;
    ema20SeriesRef.current = ema20;
    ema50SeriesRef.current = ema50;
    vwapSeriesRef.current = vwap;
    vwapUpperRef.current = vwapUpper;
    vwapLowerRef.current = vwapLower;
    superTrendBullRef.current = stBull;
    superTrendBearRef.current = stBear;

    // Subscribe to crosshair moves for compact mobile/desktop info card (price, RSI, delta)
    chart.subscribeCrosshairMove((param) => {
      if (!param.point || param.time === undefined || typeof param.time !== 'number') {
        setCrosshairInfo(null);
        return;
      }
      const candlesList = lastCandlesRef.current;
      const targetMs = param.time * 1000;
      let idx = -1;
      for (let i = candlesList.length - 1; i >= 0; i--) {
        if (Math.floor(candlesList[i].time / 1000) === param.time) {
          idx = i;
          break;
        }
      }
      if (idx === -1) {
        setCrosshairInfo(null);
        return;
      }
      const c = candlesList[idx];
      const rsiArr = lastIndicatorsRef.current.rsi;
      const rawRsi = idx < rsiArr.length ? rsiArr[idx] : NaN;
      const changePct = c.open > 0 ? ((c.close - c.open) / c.open) * 100 : 0;
      const timeLabel = new Date(targetMs).toLocaleString('tr-TR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
      setCrosshairInfo({
        timeLabel,
        price: c.close,
        changePct,
        rsi: Number.isFinite(rawRsi) ? rawRsi : null,
        isLiveCandle: idx === candlesList.length - 1,
      });
    });

    // Double-tap on touch resets zoom to fitContent()
    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length > 0 || e.changedTouches.length !== 1) return;
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        chartRef.current?.timeScale().fitContent();
        lastTapRef.current = 0;
      } else {
        lastTapRef.current = now;
      }
    };
    el.addEventListener('touchend', handleTouchEnd, { passive: true });

    let resizeRafId: number | null = null;
    let pendingW = 0;
    let pendingH = 0;
    let lastAppliedW = 0;
    let lastAppliedH = 0;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w > 0 && h > 0) {
          pendingW = w;
          pendingH = h;
        }
      }
      if (pendingW <= 0 || pendingH <= 0) return;
      if (pendingW === lastAppliedW && pendingH === lastAppliedH) return;
      if (resizeRafId !== null) return;
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = null;
        if (!chartRef.current) return;
        if (pendingW === lastAppliedW && pendingH === lastAppliedH) return;
        lastAppliedW = pendingW;
        lastAppliedH = pendingH;
        chartRef.current.applyOptions({ width: pendingW, height: pendingH });
      });
    });
    ro.observe(el);

    return () => {
      if (resizeRafId !== null) {
        cancelAnimationFrame(resizeRafId);
        resizeRafId = null;
      }
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      el.removeEventListener('touchend', handleTouchEnd);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      dynamicPriceLinesRef.current = [];
    };
  }, []);

  // Re-apply theme colors on theme change
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const textColor = getCssVar('--text-secondary', '#8b9bb0');
    const gridColor = getCssVar('--chart-grid', 'rgba(148,163,184,0.08)');
    const borderColor = getCssVar('--border', '#212a36');
    const pos = getCssVar('--positive', '#10b981');
    const neg = getCssVar('--negative', '#f43f5e');

    chart.applyOptions({
      layout: { background: { color: 'transparent' }, textColor },
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      rightPriceScale: { borderColor },
      timeScale: { borderColor },
    });
    candleSeriesRef.current?.applyOptions({
      upColor: pos,
      downColor: neg,
      wickUpColor: pos,
      wickDownColor: neg,
    });
    superTrendBullRef.current?.applyOptions({ color: pos });
    superTrendBearRef.current?.applyOptions({ color: neg });
  }, [theme]);

  // Adjust price precision when symbol/price range changes
  useEffect(() => {
    if (!candleSeriesRef.current || currentPrice <= 0) return;
    const dec = getDecimalPlaces(currentPrice);
    candleSeriesRef.current.applyOptions({
      priceFormat: {
        type: 'price',
        precision: dec,
        minMove: Number((1 / Math.pow(10, dec)).toFixed(dec)),
      },
    });
  }, [symbol, currentPrice > 0 ? Math.floor(Math.log10(currentPrice)) : 0]);

  // Recompute overlay series whenever overlay toggles or recalculated indicators change
  useEffect(() => {
    lastIndicatorsRef.current = indicators;
    applyOverlays(lastCandlesRef.current, indicators, overlays);
  }, [overlays, indicators]);

  // Sync Signal Markers + Price Lines (Active TP/SL + Volume Profile POC/VAH/VAL)
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;

    const pos = getCssVar('--positive', '#10b981');
    const neg = getCssVar('--negative', '#f43f5e');

    // Deduplicate & cluster nearby same-direction markers so arrows never stack into a vertical tower
    const isNarrowViewport =
      typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
    const dedup = new Map<string, { sig: TradingSignal; count: number; tSec: number }>();
    for (const s of signals) {
      if (s.symbol !== symbol || hiddenMarkerIds.has(s.id)) continue;
      const tSec = Math.floor((s.candleTime || s.timestamp) / 1000);
      const key = `${tSec}-${s.direction}`;
      const existing = dedup.get(key);
      if (!existing) {
        dedup.set(key, { sig: s, count: 1, tSec });
      } else {
        existing.count += 1;
        if (s.score > existing.sig.score) existing.sig = s;
      }
    }

    // Estimate candle interval to merge adjacent same-direction bursts on narrow screens
    const candlesArr = lastCandlesRef.current;
    const candleGapSec =
      candlesArr.length >= 2
        ? Math.max(60, Math.round((candlesArr[candlesArr.length - 1].time - candlesArr[candlesArr.length - 2].time) / 1000))
        : 900;
    const clusterWindowSec = isNarrowViewport ? candleGapSec * 4 : candleGapSec * 2;

    const sortedItems = Array.from(dedup.values()).sort((a, b) => a.tSec - b.tSec);
    const clustered: Array<{ sig: TradingSignal; count: number; tSec: number }> = [];
    for (const item of sortedItems) {
      const prevSameDir = [...clustered]
        .reverse()
        .find((c) => c.sig.direction === item.sig.direction);
      if (prevSameDir && item.tSec - prevSameDir.tSec <= clusterWindowSec) {
        prevSameDir.count += item.count;
        if (item.sig.score >= prevSameDir.sig.score) {
          prevSameDir.sig = item.sig;
          prevSameDir.tSec = item.tSec;
        }
      } else {
        clustered.push({ ...item });
      }
    }

    const maxMarkers = isNarrowViewport ? 8 : 16;
    const markers: SeriesMarker<Time>[] = clustered
      .sort((a, b) => a.tSec - b.tSec)
      .slice(-maxMarkers)
      .map(({ sig, count, tSec }) => {
        const dirLabel = sig.direction === 'buy' ? 'AL' : 'SAT';
        const text =
          count > 1
            ? isNarrowViewport
              ? `${dirLabel}×${count}`
              : `${dirLabel}×${count} (${sig.score})`
            : `${dirLabel} ${sig.score}`;
        return {
          time: tSec as UTCTimestamp,
          position: sig.direction === 'buy' ? ('belowBar' as const) : ('aboveBar' as const),
          color: sig.direction === 'buy' ? pos : neg,
          shape: sig.direction === 'buy' ? ('arrowUp' as const) : ('arrowDown' as const),
          text,
        };
      });

    series.setMarkers(markers);

    // Clear old dynamic price lines
    for (const line of dynamicPriceLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {
        // ignore
      }
    }
    dynamicPriceLinesRef.current = [];

    // Build prioritized price-line descriptors: dashed/dotted lines + short labels
    // Axis labels only appear while crosshair is active, with progressive overlap suppression
    const crosshairActive = crosshairInfo !== null;
    interface LineSpec {
      price: number;
      color: string;
      lineStyle: LineStyle;
      shortTitle: string;
      fullTitle: string;
      priority: number;
    }
    const specs: LineSpec[] = [];

    // Show TP/SL/Entry lines ONLY for 1 signal: user-focused active signal, or latest active signal
    if (overlays.activeLevels) {
      const symbolActive = signals.filter((s) => s.symbol === symbol && s.status === 'active');
      const target =
        (focusedSignalId ? signals.find((s) => s.id === focusedSignalId && s.symbol === symbol) : undefined) ??
        symbolActive[0];

      if (target) {
        specs.push(
          {
            price: target.tp,
            color: pos,
            lineStyle: LineStyle.Dashed,
            shortTitle: 'TP',
            fullTitle: 'TP',
            priority: 100,
          },
          {
            price: target.sl,
            color: neg,
            lineStyle: LineStyle.Dashed,
            shortTitle: 'SL',
            fullTitle: 'SL',
            priority: 95,
          },
          {
            price: target.price,
            color: getCssVar('--primary', '#38bdf8'),
            lineStyle: LineStyle.Dotted,
            shortTitle: 'E',
            fullTitle: target.direction === 'buy' ? 'AL' : 'SAT',
            priority: 85,
          }
        );
      }
    }

    // Volume Profile POC / VAH / VAL dashed/dotted lines
    if (overlays.volumeProfile && indicators.volumeProfile) {
      const vp = indicators.volumeProfile;
      specs.push(
        {
          price: vp.poc,
          color: '#f59e0b',
          lineStyle: LineStyle.Dashed,
          shortTitle: 'P',
          fullTitle: 'POC',
          priority: 60,
        },
        {
          price: vp.vah,
          color: 'rgba(245, 158, 11, 0.55)',
          lineStyle: LineStyle.Dotted,
          shortTitle: 'H',
          fullTitle: 'VAH',
          priority: 40,
        },
        {
          price: vp.val,
          color: 'rgba(245, 158, 11, 0.55)',
          lineStyle: LineStyle.Dotted,
          shortTitle: 'L',
          fullTitle: 'VAL',
          priority: 35,
        }
      );
    }

    // Sort by priority so highest-priority badges win when prices cluster closely
    specs.sort((a, b) => b.priority - a.priority);
    const refP = currentPrice || (specs[0]?.price ?? 0);
    const minGap = refP > 0 ? refP * 0.0035 : 0; // ~0.35% minimum vertical separation
    const shownPrices: number[] = [];

    for (const sp of specs) {
      const tooClose = shownPrices.some((p) => Math.abs(p - sp.price) < minGap);
      const showLabel = crosshairActive && !tooClose;
      if (showLabel) shownPrices.push(sp.price);

      dynamicPriceLinesRef.current.push(
        series.createPriceLine({
          price: sp.price,
          color: sp.color,
          lineWidth: 1,
          lineStyle: sp.lineStyle,
          axisLabelVisible: showLabel,
          title: showLabel ? sp.fullTitle : sp.shortTitle,
        })
      );
    }
  }, [
    signals,
    focusedSignalId,
    symbol,
    hiddenMarkerIds,
    overlays.activeLevels,
    overlays.volumeProfile,
    indicators.volumeProfile,
    theme,
    crosshairInfo !== null,
    currentPrice > 0 ? Math.round(currentPrice / Math.max(1e-8, currentPrice * 0.005)) : 0,
  ]);

  // Trigger brief edge glow flash on signals / TP / SL / War mode
  useEffect(() => {
    if (!lastFlash) return;
    const colorMap: Record<typeof lastFlash.type, string> = {
      buy: 'rgba(16, 185, 129, 0.45)',
      tp: 'rgba(16, 185, 129, 0.6)',
      sell: 'rgba(244, 63, 94, 0.45)',
      sl: 'rgba(244, 63, 94, 0.55)',
      war: 'rgba(251, 191, 36, 0.65)',
    };
    setFlashColor(colorMap[lastFlash.type]);
    setFlashClass('anim-edge-flash');
    setFlashKey((k) => k + 1);
  }, [lastFlash]);

  useImperativeHandle(ref, () => ({
    setFullData(candles: Candle[], ind: IndicatorSnapshot) {
      lastCandlesRef.current = candles;
      lastIndicatorsRef.current = ind;
      const nextHas = candles.length > 0;
      setHasCandleData((prev) => (prev === nextHas ? prev : nextHas));
      if (!candleSeriesRef.current || !volumeSeriesRef.current || !chartRef.current) return;

      const candleData = candles.map((c) => ({
        time: Math.floor(c.time / 1000) as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }));
      const volData = candles.map((c) => ({
        time: Math.floor(c.time / 1000) as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(16, 185, 129, 0.35)' : 'rgba(244, 63, 94, 0.35)',
      }));

      candleSeriesRef.current.setData(candleData);
      volumeSeriesRef.current.setData(volData);
      applyOverlays(candles, ind, overlaysRef.current);
      if (candles.length > 0) {
        const lastClose = candles[candles.length - 1].close;
        const dec = getDecimalPlaces(lastClose);
        candleSeriesRef.current.applyOptions({
          priceFormat: {
            type: 'price',
            precision: dec,
            minMove: Number((1 / Math.pow(10, dec)).toFixed(dec)),
          },
        });
        chartRef.current.timeScale().fitContent();
      }
    },
    updateRealtime(candle: Candle, ind: IndicatorSnapshot) {
      lastIndicatorsRef.current = ind;
      pendingCandleRef.current = candle;

      if (rafIdRef.current !== null) return;
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        const c = pendingCandleRef.current;
        pendingCandleRef.current = null;
        if (!c || !candleSeriesRef.current || !volumeSeriesRef.current) return;

        setHasCandleData((prev) => (prev ? prev : true));

        const arr = lastCandlesRef.current;
        const prevLast = arr.length > 0 ? arr[arr.length - 1] : null;
        if (prevLast && c.time < prevLast.time) return;

        const t = Math.floor(c.time / 1000) as UTCTimestamp;
        candleSeriesRef.current.update({
          time: t,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        });
        volumeSeriesRef.current.update({
          time: t,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(16, 185, 129, 0.35)' : 'rgba(244, 63, 94, 0.35)',
        });

        if (prevLast && prevLast.time === c.time) {
          arr[arr.length - 1] = c;
        } else {
          arr.push(c);
          if (arr.length > 500) arr.shift();
        }
      });
    },
    zoomIn() {
      const ts = chartRef.current?.timeScale();
      const range = ts?.getVisibleLogicalRange();
      if (!ts || !range) return;
      const center = (range.from + range.to) / 2;
      const half = Math.max(4, ((range.to - range.from) / 2) * 0.78);
      ts.setVisibleLogicalRange({ from: center - half, to: center + half });
    },
    zoomOut() {
      const ts = chartRef.current?.timeScale();
      const range = ts?.getVisibleLogicalRange();
      if (!ts || !range) return;
      const center = (range.from + range.to) / 2;
      const half = ((range.to - range.from) / 2) * 1.28;
      ts.setVisibleLogicalRange({ from: center - half, to: center + half });
    },
    resetZoom() {
      chartRef.current?.timeScale().fitContent();
    },
  }));

  const overlayButtons: {
    key: keyof ChartOverlayConfig;
    label: string;
    detail: string;
    color: string;
  }[] = [
    { key: 'ema20', label: 'EMA 20', detail: 'Kısa vadeli üssel ortalama', color: '#38bdf8' },
    { key: 'ema50', label: 'EMA 50', detail: 'Orta vadeli üssel ortalama', color: '#f59e0b' },
    { key: 'vwap', label: 'VWAP', detail: 'Hacim ağırlıklı ortalama ±1σ', color: '#a78bfa' },
    { key: 'superTrend', label: 'SuperTrend', detail: 'ATR bazlı trend çizgisi', color: '#10b981' },
    { key: 'volumeProfile', label: 'POC', detail: 'POC / VAH / VAL hacim seviyeleri', color: '#f59e0b' },
    { key: 'activeLevels', label: 'TP/SL', detail: 'Aktif sinyal giriş, TP ve SL çizgileri', color: '#f43f5e' },
  ];

  const activeOverlayCount = overlayButtons.filter((b) => overlays[b.key]).length;

  return (
    <div
      className={`workspace-chart-pane relative flex-1 min-h-0 overflow-hidden ${
        fullHeight
          ? 'max-md:min-h-[300px]'
          : splitRatioPct !== undefined
            ? 'max-md:flex-none max-md:min-h-[160px]'
            : 'max-md:flex-[1_1_48dvh] max-md:min-h-[220px] max-md:max-h-[48dvh]'
      } ${visible ? 'flex' : 'hidden'}`}
      style={{
        background: 'transparent',
        ...( !fullHeight && splitRatioPct !== undefined
          ? ({ flex: `0 0 ${splitRatioPct}%` } as React.CSSProperties)
          : {}),
      }}
    >
      <div ref={containerRef} className="w-full h-full" />

      {/* Grey candlestick skeleton shown before live candles arrive */}
      {!hasCandleData && (
        <div
          className="pointer-events-none absolute inset-0 z-10 overflow-hidden bg-[var(--bg)]/60"
          aria-hidden="true"
        >
          {/* Subtle horizontal grid lines */}
          {[18, 36, 54, 72, 86].map((topPct) => (
            <div
              key={topPct}
              className="absolute left-0 right-14 border-t border-dashed border-[var(--border)]/70"
              style={{ top: `${topPct}%` }}
            />
          ))}

          {/* Right price-axis skeleton ticks */}
          <div className="absolute top-0 right-2 bottom-6 w-10 flex flex-col justify-between py-6">
            {[0, 1, 2, 3, 4].map((idx) => (
              <span
                key={idx}
                className="skeleton-shimmer h-[9px] w-full rounded-[2px]"
              />
            ))}
          </div>

          {/* Stylized grey candles + volume bars */}
          <div className="absolute left-3 right-16 top-10 bottom-6 flex items-end justify-between gap-[3px] sm:gap-[5px]">
            {SKELETON_CANDLES.map(([wickTop, wickBottom, bodyTop, bodyBottom, volH], idx) => (
              <div key={idx} className="relative flex-1 h-full min-w-[4px] max-w-[14px]">
                {/* Wick */}
                <span
                  className="absolute left-1/2 -translate-x-1/2 w-[1.5px] rounded-full bg-[var(--text-muted)]/35"
                  style={{
                    top: `${wickTop}%`,
                    height: `${Math.max(8, wickBottom - wickTop)}%`,
                  }}
                />
                {/* Candle body */}
                <span
                  className="absolute inset-x-[1px] rounded-[2px] bg-[var(--border-strong)]/75"
                  style={{
                    top: `${bodyTop}%`,
                    height: `${Math.max(4, bodyBottom - bodyTop)}%`,
                  }}
                />
                {/* Volume histogram bar */}
                <span
                  className="absolute bottom-0 inset-x-[1px] rounded-t-[1px] bg-[var(--border-strong)]/40"
                  style={{ height: `${Math.round(volH * 0.24)}%` }}
                />
              </div>
            ))}
          </div>

          {/* GPU shimmer sheen */}
          <div className="skeleton-sweep-overlay absolute inset-0" />
        </div>
      )}

      {/* GPU-composited border flash on signal / TP / SL / War trigger */}
      {flashKey > 0 && (
        <div
          key={flashKey}
          className={`pointer-events-none absolute inset-0 z-40 ${flashClass}`}
          style={{
            boxShadow: `inset 0 0 0 2px ${flashColor}, inset 0 0 42px ${flashColor}`,
          }}
        />
      )}

      {/* Desktop indicator overlay toolbar — top-left */}
      <div className="hidden md:flex absolute top-2 left-2 z-30 flex-wrap items-center gap-1.5 max-w-[calc(100%-84px)]">
        {overlayButtons.map((btn) => (
          <button
            key={btn.key}
            type="button"
            onClick={() => onToggleOverlay(btn.key)}
            className={`px-2.5 py-1.5 min-h-[34px] text-[10px] font-mono-tabular font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer touch-manipulation ${
              overlays[btn.key]
                ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                : 'border-[var(--border)] bg-[var(--panel-bg)]/85 text-[var(--text-secondary)] hover:text-[var(--text-main)]'
            }`}
          >
            {btn.label}
          </button>
        ))}
        {indicators.squeezeActive && (
          <span className="px-1.5 py-0.5 text-[10px] font-mono-tabular font-semibold text-[var(--neutral)]">
            Squeeze Aktif
          </span>
        )}
      </div>

      {/* Mobile Unified Top HUD Strip — merges Katmanlar + Reset + POC/VAH, morphs to Crosshair readout */}
      <div className="flex md:hidden items-center justify-between gap-2 absolute top-1.5 left-1.5 right-1.5 z-30 min-h-[38px] px-2 py-1 rounded-xl border border-[var(--border)]/80 bg-[var(--panel-bg)]/86 backdrop-blur-md surface-bevel shadow-sm">
        {crosshairInfo ? (
          <div
            className="flex items-center justify-between gap-2 w-full min-w-0 font-mono-tabular text-[10.5px]"
            role="status"
            aria-live="off"
          >
            <span className="text-[9.5px] text-[var(--text-muted)] whitespace-nowrap shrink-0">
              {crosshairInfo.timeLabel}
            </span>
            <div className="flex items-center gap-2.5 min-w-0 overflow-hidden">
              <span className="whitespace-nowrap">
                <strong
                  style={{
                    color: crosshairInfo.changePct >= 0 ? 'var(--positive)' : 'var(--negative)',
                  }}
                >
                  {formatPrice(crosshairInfo.price)}
                </strong>
              </span>
              <span className="whitespace-nowrap">
                <span className="text-[9px] text-[var(--text-muted)] mr-0.5">RSI</span>
                <strong
                  style={{
                    color:
                      crosshairInfo.rsi === null
                        ? 'var(--text-secondary)'
                        : crosshairInfo.rsi >= 70
                          ? 'var(--negative)'
                          : crosshairInfo.rsi <= 30
                            ? 'var(--positive)'
                            : 'var(--text-main)',
                  }}
                >
                  {crosshairInfo.rsi !== null ? crosshairInfo.rsi.toFixed(1) : '-'}
                </strong>
              </span>
              <span className="whitespace-nowrap">
                <strong
                  style={{
                    color: crosshairInfo.isLiveCandle
                      ? delta5s >= 0
                        ? 'var(--positive)'
                        : 'var(--negative)'
                      : crosshairInfo.changePct >= 0
                        ? 'var(--positive)'
                        : 'var(--negative)',
                  }}
                >
                  {crosshairInfo.isLiveCandle
                    ? `${delta5s >= 0 ? '+' : ''}${formatCompactNumber(delta5s)}`
                    : `${crosshairInfo.changePct >= 0 ? '+' : ''}${crosshairInfo.changePct.toFixed(2)}%`}
                </strong>
              </span>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(6);
                  setLayersOpen(true);
                }}
                className={`relative inline-flex items-center gap-1 min-h-[28px] px-2 rounded-lg border text-[10.5px] font-semibold font-mono-tabular cursor-pointer touch-manipulation transition-colors before:content-[''] before:absolute before:-inset-y-[8px] before:-inset-x-[4px] ${
                  layersOpen
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                    : 'border-[var(--border-strong)]/80 bg-[var(--panel-elevated)]/90 text-[var(--text-main)]'
                }`}
                aria-label="Grafik katmanlarını aç"
              >
                <Layers size={12} />
                <span>Katmanlar</span>
                <span className="text-[9.5px] text-[var(--primary)] font-bold">
                  ({activeOverlayCount})
                </span>
                {indicators.squeezeActive && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-[var(--neutral)] anim-live-dot"
                    title="Squeeze Aktif"
                    aria-label="Squeeze Aktif"
                  />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(6);
                  chartRef.current?.timeScale().fitContent();
                }}
                className="relative inline-flex items-center justify-center min-w-[28px] min-h-[28px] rounded-lg border border-[var(--border-strong)]/80 bg-[var(--panel-elevated)]/90 text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer touch-manipulation before:content-[''] before:absolute before:-inset-[8px]"
                title="Görünümü Sıfırla (Çift dokun)"
                aria-label="Görünümü Sıfırla"
              >
                <RotateCcw size={12} />
              </button>
            </div>

            {overlays.volumeProfile && indicators.volumeProfile && (
              <div className="min-w-0 font-mono-tabular text-[9.5px] text-[var(--text-secondary)] truncate whitespace-nowrap text-right">
                <span className="text-[var(--neutral)] font-semibold">POC</span>{' '}
                {formatPrice(indicators.volumeProfile.poc)}
                <span className="mx-1 text-[var(--text-muted)]">·</span>
                <span className="text-[var(--text-muted)]">VAH</span>{' '}
                {formatPrice(indicators.volumeProfile.vah)}
              </div>
            )}
          </>
        )}
      </div>

      {/* Desktop compact single-line Volume Profile mini-readout (POC / VAH / VAL) */}
      {!crosshairInfo && overlays.volumeProfile && indicators.volumeProfile && (
        <div className="hidden md:block pointer-events-none absolute z-20 left-2 top-[46px] max-w-[calc(100%-82px)] px-2 py-0.5 rounded-lg bg-[var(--panel-bg)]/80 backdrop-blur-xs font-mono-tabular text-[9.5px] text-[var(--text-secondary)] truncate whitespace-nowrap">
          <span className="text-[var(--neutral)] font-semibold">POC</span>{' '}
          {formatPrice(indicators.volumeProfile.poc)}
          <span className="mx-1 text-[var(--text-muted)]">·</span>
          <span className="text-[var(--text-muted)]">VAH</span>{' '}
          {formatPrice(indicators.volumeProfile.vah)}
          <span className="mx-1 text-[var(--text-muted)]">·</span>
          <span className="text-[var(--text-muted)]">VAL</span>{' '}
          {formatPrice(indicators.volumeProfile.val)}
        </div>
      )}

      {/* Desktop Live Crosshair Info Card (Price, RSI, Delta) */}
      {crosshairInfo && (
        <div
          className="hidden md:flex pointer-events-none absolute z-30 left-2 top-[48px] max-w-[calc(100%-76px)] px-2.5 py-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--panel-bg)]/92 backdrop-blur-sm shadow-md font-mono-tabular text-[11px] flex-wrap items-center gap-x-2.5 gap-y-0.5"
          role="status"
          aria-live="off"
        >
          <span className="text-[10px] text-[var(--text-muted)] whitespace-nowrap">
            {crosshairInfo.timeLabel}
          </span>
          <span className="whitespace-nowrap">
            <span className="text-[10px] text-[var(--text-muted)] mr-1">Fiyat</span>
            <strong
              style={{
                color: crosshairInfo.changePct >= 0 ? 'var(--positive)' : 'var(--negative)',
              }}
            >
              {formatPrice(crosshairInfo.price)}
            </strong>
          </span>
          <span className="whitespace-nowrap">
            <span className="text-[10px] text-[var(--text-muted)] mr-1">RSI</span>
            <strong
              style={{
                color:
                  crosshairInfo.rsi === null
                    ? 'var(--text-secondary)'
                    : crosshairInfo.rsi >= 70
                      ? 'var(--negative)'
                      : crosshairInfo.rsi <= 30
                        ? 'var(--positive)'
                        : 'var(--text-main)',
              }}
            >
              {crosshairInfo.rsi !== null ? crosshairInfo.rsi.toFixed(1) : '-'}
            </strong>
          </span>
          <span className="whitespace-nowrap">
            <span className="text-[10px] text-[var(--text-muted)] mr-1">
              {crosshairInfo.isLiveCandle ? 'Δ5s' : 'ΔMum'}
            </span>
            <strong
              style={{
                color: crosshairInfo.isLiveCandle
                  ? delta5s >= 0
                    ? 'var(--positive)'
                    : 'var(--negative)'
                  : crosshairInfo.changePct >= 0
                    ? 'var(--positive)'
                    : 'var(--negative)',
              }}
            >
              {crosshairInfo.isLiveCandle
                ? `${delta5s >= 0 ? '+' : ''}${formatCompactNumber(delta5s)}`
                : `${crosshairInfo.changePct >= 0 ? '+' : ''}${crosshairInfo.changePct.toFixed(2)}%`}
            </strong>
          </span>
        </div>
      )}

      {/* Desktop slim vertical zoom rail — hidden on mobile (pinch + double-tap + reset chip) */}
      <div
        className="hidden md:flex absolute bottom-8 right-[82px] z-30 flex-col w-[32px] rounded-lg border border-[var(--border-strong)] bg-[var(--panel-bg)]/78 backdrop-blur-sm shadow-md divide-y divide-[var(--border)] overflow-visible"
        role="group"
        aria-label="Grafik yakınlaştırma kontrolleri"
      >
        <button
          type="button"
          onClick={() => {
            const ts = chartRef.current?.timeScale();
            const range = ts?.getVisibleLogicalRange();
            if (!ts || !range) return;
            const center = (range.from + range.to) / 2;
            const half = Math.max(4, ((range.to - range.from) / 2) * 0.78);
            ts.setVisibleLogicalRange({ from: center - half, to: center + half });
          }}
          title="Yakınlaştır"
          aria-label="Yakınlaştır"
          className="relative w-full min-h-[44px] p-2 flex items-center justify-center rounded-t-lg text-[var(--text-main)] hover:text-[var(--primary)] hover:bg-[var(--hover-bg)]/80 cursor-pointer transition-colors touch-manipulation before:content-[''] before:absolute before:inset-y-0 before:-inset-x-[5px]"
        >
          <Plus size={15} />
        </button>
        <button
          type="button"
          onClick={() => {
            const ts = chartRef.current?.timeScale();
            const range = ts?.getVisibleLogicalRange();
            if (!ts || !range) return;
            const center = (range.from + range.to) / 2;
            const half = ((range.to - range.from) / 2) * 1.28;
            ts.setVisibleLogicalRange({ from: center - half, to: center + half });
          }}
          title="Uzaklaştır"
          aria-label="Uzaklaştır"
          className="relative w-full min-h-[44px] p-2 flex items-center justify-center text-[var(--text-main)] hover:text-[var(--primary)] hover:bg-[var(--hover-bg)]/80 cursor-pointer transition-colors touch-manipulation before:content-[''] before:absolute before:inset-y-0 before:-inset-x-[5px]"
        >
          <Minus size={15} />
        </button>
        <button
          type="button"
          onClick={() => chartRef.current?.timeScale().fitContent()}
          title="Görünümü Sıfırla (Çift dokun)"
          aria-label="Görünümü Sıfırla"
          className="relative w-full min-h-[44px] p-2 flex items-center justify-center rounded-b-lg text-[var(--text-main)] hover:text-[var(--primary)] hover:bg-[var(--hover-bg)]/80 cursor-pointer transition-colors touch-manipulation before:content-[''] before:absolute before:inset-y-0 before:-inset-x-[5px]"
        >
          <RotateCcw size={14} />
        </button>
      </div>

      {/* Mobile Chart Layers Bottom Sheet */}
      {layersOpen && (
        <div
          className="fixed inset-0 z-[2300] md:hidden flex items-end"
          role="dialog"
          aria-modal="true"
          aria-label="Grafik katmanları"
        >
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={() => setLayersOpen(false)}
          />
          <div
            className="relative w-full rounded-t-2xl border-t border-x border-[var(--border-strong)] bg-[var(--panel-bg)] shadow-2xl overflow-hidden"
            style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
          >
            <div className="flex flex-col items-center pt-2 pb-2 px-4 border-b border-[var(--border)]">
              <span className="w-10 h-1 rounded-full bg-[var(--border-strong)] mb-2" aria-hidden="true" />
              <div className="w-full flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-[16px] font-bold tracking-wider text-[var(--primary)]">
                    GRAFİK KATMANLARI
                  </h3>
                  <p className="text-[10px] font-mono-tabular text-[var(--text-muted)]">
                    İki parmak: Yakınlaştır · Çift dokun: Sıfırla
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLayersOpen(false)}
                  className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer touch-manipulation"
                  aria-label="Katman panelini kapat"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {indicators.squeezeActive && (
              <div className="mx-3 mt-3 px-3 py-2 rounded-md border border-[var(--neutral)]/50 bg-[var(--neutral-soft)] text-[11px] font-mono-tabular font-semibold text-[var(--neutral)]">
                Squeeze Aktif — Volatilite sıkışması tespit edildi
              </div>
            )}

            <div className="p-3 space-y-2 max-h-[60dvh] overflow-y-auto">
              {overlayButtons.map((btn) => {
                const enabled = overlays[btn.key];
                return (
                  <button
                    key={btn.key}
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    onClick={() => {
                      triggerHaptic(6);
                      onToggleOverlay(btn.key);
                    }}
                    className={`w-full min-h-[52px] px-3 py-2 rounded-xl border flex items-center justify-between gap-3 text-left cursor-pointer touch-manipulation transition-colors ${
                      enabled
                        ? 'border-[var(--primary)] bg-[var(--primary-soft)]/60'
                        : 'border-[var(--border)] bg-[var(--input-bg)]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: btn.color, opacity: enabled ? 1 : 0.35 }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="text-[13px] font-mono-tabular font-bold text-[var(--text-main)]">
                          {btn.label}
                        </div>
                        <div className="text-[10px] text-[var(--text-secondary)] truncate">
                          {btn.detail}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 px-2.5 py-1 rounded-full text-[10px] font-mono-tabular font-bold border ${
                        enabled
                          ? 'border-[var(--primary)] bg-[var(--primary)] text-[#090c10]'
                          : 'border-[var(--border-strong)] bg-[var(--panel-elevated)] text-[var(--text-muted)]'
                      }`}
                    >
                      {enabled ? 'AÇIK' : 'KAPALI'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
