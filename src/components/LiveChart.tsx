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
import { Plus, Minus, RotateCcw } from 'lucide-react';
import type {
  Candle,
  ChartOverlayConfig,
  IndicatorSnapshot,
  ThemeMode,
  TradingSignal,
} from '../types/trading';
import { formatPrice, getDecimalPlaces } from '../lib/formatters';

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
  visible: boolean;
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

  overlaysRef.current = overlays;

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

  const overlayButtons: { key: keyof ChartOverlayConfig; label: string }[] = [
    { key: 'ema20', label: 'EMA 20' },
    { key: 'ema50', label: 'EMA 50' },
    { key: 'vwap', label: 'VWAP' },
    { key: 'superTrend', label: 'SuperTrend' },
    { key: 'volumeProfile', label: 'POC' },
    { key: 'activeLevels', label: 'TP/SL' },
  ];

  return (
    <div
      className={`relative flex-1 min-h-0 overflow-hidden max-md:flex-[1_0_320px] max-md:min-h-[320px] ${visible ? 'flex' : 'hidden'}`}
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

      {/* Compact indicator overlay toolbar — top-left */}
      <div className="absolute top-2 left-2 z-30 flex flex-wrap items-center gap-1 max-w-[calc(100%-64px)]">
        {overlayButtons.map((btn) => (
          <button
            key={btn.key}
            type="button"
            onClick={() => onToggleOverlay(btn.key)}
            className={`px-1.5 py-0.5 text-[10px] font-mono-tabular font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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

      {/* TradingView-style zoom controls — top-right */}
      <div className="absolute top-2 right-14 z-30 flex flex-col gap-1">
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
          className="w-7 h-7 flex items-center justify-center rounded border border-[var(--border)] bg-[var(--panel-bg)]/90 text-[var(--text-main)] hover:border-[var(--primary)] hover:bg-[var(--hover-bg)] cursor-pointer transition-colors"
        >
          <Plus size={14} />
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
          className="w-7 h-7 flex items-center justify-center rounded border border-[var(--border)] bg-[var(--panel-bg)]/90 text-[var(--text-main)] hover:border-[var(--primary)] hover:bg-[var(--hover-bg)] cursor-pointer transition-colors"
        >
          <Minus size={14} />
        </button>
        <button
          type="button"
          onClick={() => chartRef.current?.timeScale().fitContent()}
          title="Görünümü Sıfırla"
          className="w-7 h-7 flex items-center justify-center rounded border border-[var(--border)] bg-[var(--panel-bg)]/90 text-[var(--text-main)] hover:border-[var(--primary)] hover:bg-[var(--hover-bg)] cursor-pointer transition-colors"
        >
          <RotateCcw size={13} />
        </button>
      </div>
    </div>
  );
});
