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
        scaleMargins: { top: 0.08, bottom: 0.2 },
      },
      localization: {
        locale: 'tr-TR',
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
        rightOffset: 12,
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

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w > 0 && h > 0 && chartRef.current) {
          chartRef.current.applyOptions({ width: w, height: h });
        }
      }
    });
    ro.observe(el);

    return () => {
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

    // Deduplicate markers per (candleTime, direction) keeping the strongest score, concise labels
    const dedup = new Map<string, TradingSignal>();
    for (const s of signals) {
      if (s.symbol !== symbol || hiddenMarkerIds.has(s.id)) continue;
      const tSec = Math.floor((s.candleTime || s.timestamp) / 1000);
      const key = `${tSec}-${s.direction}`;
      const existing = dedup.get(key);
      if (!existing || s.score > existing.score) {
        dedup.set(key, s);
      }
    }

    const markers: SeriesMarker<Time>[] = Array.from(dedup.values())
      .sort((a, b) => (a.candleTime || a.timestamp) - (b.candleTime || b.timestamp))
      .slice(-25)
      .map((s) => ({
        time: Math.floor((s.candleTime || s.timestamp) / 1000) as UTCTimestamp,
        position: s.direction === 'buy' ? ('belowBar' as const) : ('aboveBar' as const),
        color: s.direction === 'buy' ? pos : neg,
        shape: s.direction === 'buy' ? ('arrowUp' as const) : ('arrowDown' as const),
        text: `${s.direction === 'buy' ? 'AL' : 'SAT'} ${s.score}`,
      }));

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

    // Show TP/SL/Entry lines ONLY for 1 signal: user-focused active signal, or latest active signal
    if (overlays.activeLevels) {
      const symbolActive = signals.filter((s) => s.symbol === symbol && s.status === 'active');
      const target =
        (focusedSignalId ? signals.find((s) => s.id === focusedSignalId && s.symbol === symbol) : undefined) ??
        symbolActive[0];

      if (target) {
        dynamicPriceLinesRef.current.push(
          series.createPriceLine({
            price: target.price,
            color: getCssVar('--primary', '#38bdf8'),
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: `${target.direction === 'buy' ? 'AL' : 'SAT'}`,
          }),
          series.createPriceLine({
            price: target.tp,
            color: pos,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: 'TP',
          }),
          series.createPriceLine({
            price: target.sl,
            color: neg,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: 'SL',
          })
        );
      }
    }

    // Volume Profile POC / VAH / VAL lines
    if (overlays.volumeProfile && indicators.volumeProfile) {
      const vp = indicators.volumeProfile;
      dynamicPriceLinesRef.current.push(
        series.createPriceLine({
          price: vp.poc,
          color: '#f59e0b',
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: 'POC',
        }),
        series.createPriceLine({
          price: vp.vah,
          color: 'rgba(245, 158, 11, 0.55)',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'VAH',
        }),
        series.createPriceLine({
          price: vp.val,
          color: 'rgba(245, 158, 11, 0.55)',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'VAL',
        })
      );
    }
  }, [signals, focusedSignalId, symbol, hiddenMarkerIds, overlays.activeLevels, overlays.volumeProfile, indicators.volumeProfile, theme]);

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
      className={`workspace-chart-pane relative flex-1 min-h-0 overflow-hidden max-md:flex-[1_0_320px] max-md:min-h-[320px] ${visible ? 'flex' : 'hidden'}`}
      style={{ background: 'transparent' }}
    >
      <div ref={containerRef} className="w-full h-full" />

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

      {/* Mobile single Katmanlar trigger — top-left */}
      <div className="flex md:hidden items-center gap-1.5 absolute top-2 left-2 z-30">
        <button
          type="button"
          onClick={() => setLayersOpen(true)}
          className={`inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-md border text-[11px] font-semibold font-mono-tabular shadow-sm cursor-pointer touch-manipulation transition-colors ${
            layersOpen
              ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
              : 'border-[var(--border-strong)] bg-[var(--panel-bg)]/90 text-[var(--text-main)] backdrop-blur-sm'
          }`}
          aria-label="Grafik katmanlarını aç"
        >
          <Layers size={15} />
          <span>Katmanlar</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--primary-soft)] text-[var(--primary)] leading-none">
            {activeOverlayCount}
          </span>
          {indicators.squeezeActive && (
            <span
              className="w-2 h-2 rounded-full bg-[var(--neutral)] anim-live-dot"
              title="Squeeze Aktif"
              aria-label="Squeeze Aktif"
            />
          )}
        </button>
      </div>

      {/* Live Crosshair Info Card (Price, RSI, Delta) */}
      {crosshairInfo && (
        <div
          className="pointer-events-none absolute z-30 left-2 top-[58px] md:top-[48px] max-w-[calc(100%-76px)] px-2.5 py-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--panel-bg)]/92 backdrop-blur-sm shadow-md font-mono-tabular text-[11px] flex flex-wrap items-center gap-x-2.5 gap-y-0.5"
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

      {/* TradingView-style zoom controls — bottom-right above time axis (horizontal row on mobile) */}
      <div className="absolute bottom-8 right-16 z-30 flex flex-row gap-1.5">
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
          className="min-w-[40px] min-h-[40px] max-md:min-w-[44px] max-md:min-h-[44px] p-2 flex items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--panel-bg)]/90 text-[var(--text-main)] hover:border-[var(--primary)] hover:bg-[var(--hover-bg)] backdrop-blur-sm shadow-sm cursor-pointer transition-colors touch-manipulation"
        >
          <Plus size={16} />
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
          className="min-w-[40px] min-h-[40px] max-md:min-w-[44px] max-md:min-h-[44px] p-2 flex items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--panel-bg)]/90 text-[var(--text-main)] hover:border-[var(--primary)] hover:bg-[var(--hover-bg)] backdrop-blur-sm shadow-sm cursor-pointer transition-colors touch-manipulation"
        >
          <Minus size={16} />
        </button>
        <button
          type="button"
          onClick={() => chartRef.current?.timeScale().fitContent()}
          title="Görünümü Sıfırla (Çift dokun)"
          aria-label="Görünümü Sıfırla"
          className="min-w-[40px] min-h-[40px] max-md:min-w-[44px] max-md:min-h-[44px] p-2 flex items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--panel-bg)]/90 text-[var(--text-main)] hover:border-[var(--primary)] hover:bg-[var(--hover-bg)] backdrop-blur-sm shadow-sm cursor-pointer transition-colors touch-manipulation"
        >
          <RotateCcw size={15} />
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
                    onClick={() => onToggleOverlay(btn.key)}
                    className={`w-full min-h-[52px] px-3 py-2 rounded-lg border flex items-center justify-between gap-3 text-left cursor-pointer touch-manipulation transition-colors ${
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
