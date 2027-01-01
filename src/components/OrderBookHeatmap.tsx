import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type {
  HeatmapSnapshot,
  MarketAnomalyReport,
  OrderBook,
  OrderBookMicrostructure,
  SpoofEvent,
  ThemeMode,
} from '../types/trading';
import { formatCompactNumber, formatOrderQty, formatPrice, getDecimalPlaces } from '../lib/formatters';

export interface OrderBookHeatmapHandle {
  render: (book: OrderBook, ms: OrderBookMicrostructure | null, history: HeatmapSnapshot[]) => void;
}

interface OrderBookHeatmapProps {
  theme: ThemeMode;
  microstructure: OrderBookMicrostructure | null;
  recentSpoofs?: SpoofEvent[];
  anomalyReport?: MarketAnomalyReport;
  visible: boolean;
  fullHeight: boolean;
  currentPrice: number;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace('#', '');
  if (clean.length !== 6) return [16, 185, 129];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export const OrderBookHeatmap = forwardRef<OrderBookHeatmapHandle, OrderBookHeatmapProps>(
  function OrderBookHeatmap(
    { theme, microstructure, recentSpoofs = [], anomalyReport, visible, fullHeight, currentPrice },
    ref
  ) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const dataRef = useRef<{
      book: OrderBook;
      ms: OrderBookMicrostructure | null;
      history: HeatmapSnapshot[];
    }>({
      book: { bids: [], asks: [], lastUpdateId: null, timestamp: 0 },
      ms: null,
      history: [],
    });
    const [mode, setMode] = useState<'hybrid' | 'depth'>('hybrid');

    const drawCanvas = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.floor(rect.width * dpr);
      const targetH = Math.floor(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const width = rect.width;
      const height = rect.height;
      ctx.clearRect(0, 0, width, height);

      const styles = getComputedStyle(document.documentElement);
      const posHex = styles.getPropertyValue('--positive').trim() || '#10b981';
      const negHex = styles.getPropertyValue('--negative').trim() || '#f43f5e';
      const textSec = styles.getPropertyValue('--text-secondary').trim() || '#8b9bb0';
      const textMain = styles.getPropertyValue('--text-main').trim() || '#e2e8f0';
      const borderCol = styles.getPropertyValue('--border').trim() || '#212a36';
      const primaryHex = styles.getPropertyValue('--primary').trim() || '#38bdf8';

      const [posR, posG, posB] = hexToRgb(posHex);
      const [negR, negG, negB] = hexToRgb(negHex);

      const { book, ms, history } = dataRef.current;
      if (!book.bids.length || !book.asks.length) {
        ctx.fillStyle = textSec;
        ctx.font = '11px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText('Emir defteri verisi bekleniyor — SİSTEMİ BAŞLAT ile canlı akışı açın', width / 2, height / 2);
        return;
      }

      const refPrice = currentPrice || ms?.midPrice || book.bids[0][0];
      const dec = getDecimalPlaces(refPrice);

      if (mode === 'hybrid' && width >= 460 && history.length >= 2) {
        // Left 62%: Time-Series Liquidity Heatmap | Right 38%: Live Order Book Depth Bars
        const splitX = Math.floor(width * 0.62);

        // Focus vertical window around nearest 50 levels + recent snapshots so deep 500-level tails don't flatten price action
        const recentHist = history.slice(-110);
        const bidFocusIdx = Math.min(49, book.bids.length - 1);
        const askFocusIdx = Math.min(49, book.asks.length - 1);
        const curBidMin = book.bids[bidFocusIdx][0];
        const curAskMax = book.asks[askFocusIdx][0];
        const bookSpan = Math.max(curAskMax - curBidMin, refPrice * 0.00025);
        const midVals = recentHist.map((s) => s.midPrice).filter(Number.isFinite);
        const histMin = midVals.length ? Math.min(...midVals) : refPrice;
        const histMax = midVals.length ? Math.max(...midVals) : refPrice;

        // Clamp vertical span so a single old spike doesn't crush the live book into a thin line
        const maxAllowedHalfSpan = Math.max(bookSpan * 1.8, (histMax - histMin) * 0.55);
        let minP = Math.max(refPrice - maxAllowedHalfSpan, Math.min(curBidMin, histMin));
        let maxP = Math.min(refPrice + maxAllowedHalfSpan, Math.max(curAskMax, histMax));
        if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
          minP = curBidMin;
          maxP = curAskMax;
        }
        const pad = (maxP - minP) * 0.06;
        minP -= pad;
        maxP += pad;
        const pSpan = maxP - minP;

        const priceToY = (p: number) => height - ((p - minP) / pSpan) * height;
        const colW = Math.max(2, splitX / Math.max(1, recentHist.length));

        let globalMaxQty = 1e-9;
        for (const snap of recentHist) {
          for (const [, q] of snap.bids) if (q > globalMaxQty) globalMaxQty = q;
          for (const [, q] of snap.asks) if (q > globalMaxQty) globalMaxQty = q;
        }

        const cellH = Math.max(4, height / 24);
        recentHist.forEach((snap, idx) => {
          const x = idx * colW;
          for (const [p, q] of snap.asks) {
            if (p < minP || p > maxP) continue;
            const intensity = Math.min(1, Math.pow(q / globalMaxQty, 0.45));
            const y = priceToY(p) - cellH / 2;
            ctx.fillStyle = `rgba(${negR}, ${negG}, ${negB}, ${0.12 + intensity * 0.72})`;
            ctx.fillRect(x, y, colW + 0.6, cellH);
          }
          for (const [p, q] of snap.bids) {
            if (p < minP || p > maxP) continue;
            const intensity = Math.min(1, Math.pow(q / globalMaxQty, 0.45));
            const y = priceToY(p) - cellH / 2;
            ctx.fillStyle = `rgba(${posR}, ${posG}, ${posB}, ${0.12 + intensity * 0.72})`;
            ctx.fillRect(x, y, colW + 0.6, cellH);
          }
        });

        // Subtle mid-price trail curve over heatmap so heat bands stay dominant
        ctx.beginPath();
        ctx.strokeStyle = primaryHex;
        ctx.globalAlpha = 0.78;
        ctx.lineWidth = 1.15;
        recentHist.forEach((snap, idx) => {
          const x = idx * colW + colW / 2;
          const y = Math.max(2, Math.min(height - 2, priceToY(snap.midPrice)));
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.globalAlpha = 1;

        // Highlight detected institutional walls inside visible heatmap band
        if (ms && ms.walls.length > 0) {
          ctx.save();
          ctx.setLineDash([3, 3]);
          ctx.lineWidth = 1;
          ctx.font = '9px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          for (const wl of ms.walls.slice(0, 8)) {
            if (wl.price < minP || wl.price > maxP) continue;
            const y = priceToY(wl.price);
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(splitX, y);
            ctx.stroke();
            ctx.fillStyle = '#fbbf24';
            ctx.fillText(
              `★ $${formatCompactNumber(wl.notionalUsd)} (${Math.abs(wl.distancePct).toFixed(2)}%)`,
              splitX - 6,
              Math.max(10, Math.min(height - 4, y - 3))
            );
          }
          ctx.restore();
        }

        // Left-edge price labels on heatmap
        ctx.fillStyle = textSec;
        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        const labelCount = Math.min(5, Math.max(3, Math.floor(height / 38)));
        for (let i = 0; i < labelCount; i++) {
          const frac = i / Math.max(1, labelCount - 1);
          const p = maxP - frac * pSpan;
          const y = Math.min(height - 6, Math.max(12, frac * height + 3));
          ctx.fillText(p.toFixed(dec), 6, y);
        }

        // Divider line
        ctx.strokeStyle = borderCol;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(splitX + 0.5, 0);
        ctx.lineTo(splitX + 0.5, height);
        ctx.stroke();

        // Right section: Live depth horizontal bars + cumulative shading + whale wall highlight
        thisDrawDepthBars(
          ctx,
          splitX + 2,
          0,
          width - splitX - 2,
          height,
          book,
          ms,
          dec,
          posR,
          posG,
          posB,
          negR,
          negG,
          negB,
          textMain,
          textSec,
          borderCol
        );
      } else {
        // Full-width classic horizontal depth bars (preserved from original + cumulative overlay + wall callouts)
        thisDrawDepthBars(
          ctx,
          0,
          0,
          width,
          height,
          book,
          ms,
          dec,
          posR,
          posG,
          posB,
          negR,
          negG,
          negB,
          textMain,
          textSec,
          borderCol
        );
      }
    };

    const thisDrawDepthBars = (
      ctx: CanvasRenderingContext2D,
      ox: number,
      oy: number,
      w: number,
      h: number,
      book: OrderBook,
      ms: OrderBookMicrostructure | null,
      dec: number,
      posR: number,
      posG: number,
      posB: number,
      negR: number,
      negG: number,
      negB: number,
      textMain: string,
      textSec: string,
      borderCol: string
    ) => {
      const levelLimit =
        mode === 'depth'
          ? Math.min(40, Math.max(20, Math.floor((h - 32) / 11)))
          : 20;
      const asks = book.asks.slice(0, levelLimit).reverse();
      const bids = book.bids.slice(0, levelLimit);
      const maxQty = Math.max(
        1e-9,
        ...asks.map((l) => l[1]),
        ...bids.map((l) => l[1])
      );

      const wallPrices = new Set((ms?.walls ?? []).map((wl) => wl.price));
      const topPad = 4;
      const bottomPad = 4;
      const midGap = 18;
      const usableHalf = Math.max(20, (h - topPad - bottomPad - midGap) / 2);
      const midTopY = oy + topPad + usableHalf;
      const midBotY = midTopY + midGap;

      const askRowH = usableHalf / Math.max(1, asks.length);
      const bidRowH = usableHalf / Math.max(1, bids.length);
      const askStep = askRowH < 12 ? Math.ceil(12 / askRowH) : 1;
      const bidStep = bidRowH < 12 ? Math.ceil(12 / bidRowH) : 1;

      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      // Cumulative asks (from inside out)
      let askCum = 0;
      const askCums: number[] = new Array(asks.length).fill(0);
      for (let i = asks.length - 1; i >= 0; i--) {
        askCum += asks[i][1];
        askCums[i] = askCum;
      }
      const totalCumMax = Math.max(1e-9, askCum, bids.reduce((s, [, q]) => s + q, 0));

      asks.forEach(([price, qty], idx) => {
        const intensity = Math.min(1, Math.sqrt(qty / maxQty));
        const y = oy + topPad + idx * askRowH;
        const barW = w * intensity;
        const isWall = wallPrices.has(price);

        ctx.fillStyle = `rgba(${negR}, ${negG}, ${negB}, 0.08)`;
        ctx.fillRect(ox, y, w * (askCums[idx] / totalCumMax), askRowH);

        ctx.fillStyle = `rgba(${negR}, ${negG}, ${negB}, ${isWall ? 0.72 : 0.16 + intensity * 0.44})`;
        ctx.fillRect(ox, y, barW, Math.max(1, askRowH - 0.5));

        if (isWall) {
          ctx.fillStyle = '#fbbf24';
          ctx.fillRect(ox + barW - 2, y, 2, askRowH);
        }

        if (idx % askStep === 0 || isWall) {
          ctx.fillStyle = isWall ? '#fbbf24' : intensity > 0.5 ? '#ffffff' : textSec;
          ctx.fillText(
            `${formatOrderQty(qty)} @ ${price.toFixed(dec)}${isWall ? ' ★' : ''}`,
            ox + 8,
            y + askRowH / 2
          );
        }
      });

      // Clean spread band between asks and bids (zero overlap!)
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ox, midTopY);
      ctx.lineTo(ox + w, midTopY);
      ctx.moveTo(ox, midBotY);
      ctx.lineTo(ox + w, midBotY);
      ctx.stroke();

      if (ms) {
        ctx.fillStyle = textMain;
        ctx.textAlign = 'left';
        ctx.fillText(`MID ${ms.midPrice.toFixed(dec)}`, ox + 8, midTopY + midGap / 2);
        ctx.fillStyle = textSec;
        ctx.textAlign = 'right';
        ctx.fillText(`SPREAD ${ms.spreadBps.toFixed(2)} bps`, ox + w - 8, midTopY + midGap / 2);
      }

      ctx.textAlign = 'left';
      let bidCum = 0;
      bids.forEach(([price, qty], idx) => {
        bidCum += qty;
        const intensity = Math.min(1, Math.sqrt(qty / maxQty));
        const y = midBotY + idx * bidRowH;
        const barW = w * intensity;
        const isWall = wallPrices.has(price);

        ctx.fillStyle = `rgba(${posR}, ${posG}, ${posB}, 0.08)`;
        ctx.fillRect(ox, y, w * (bidCum / totalCumMax), bidRowH);

        ctx.fillStyle = `rgba(${posR}, ${posG}, ${posB}, ${isWall ? 0.72 : 0.16 + intensity * 0.44})`;
        ctx.fillRect(ox, y, barW, Math.max(1, bidRowH - 0.5));

        if (isWall) {
          ctx.fillStyle = '#fbbf24';
          ctx.fillRect(ox + barW - 2, y, 2, bidRowH);
        }

        if (idx % bidStep === 0 || isWall) {
          ctx.fillStyle = isWall ? '#fbbf24' : intensity > 0.5 ? '#ffffff' : textSec;
          ctx.fillText(
            `${formatOrderQty(qty)} @ ${price.toFixed(dec)}${isWall ? ' ★' : ''}`,
            ox + 8,
            y + bidRowH / 2
          );
        }
      });
      ctx.textBaseline = 'alphabetic';
    };

    useImperativeHandle(ref, () => ({
      render(book, ms, history) {
        dataRef.current = { book, ms, history };
        drawCanvas();
      },
    }));

    useEffect(() => {
      drawCanvas();
    }, [theme, mode, fullHeight, visible, currentPrice]);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ro = new ResizeObserver(() => drawCanvas());
      ro.observe(canvas);
      return () => ro.disconnect();
    }, [mode, theme]);

    const imbPct = microstructure ? microstructure.weightedImbalance * 100 : 0;

    return (
      <div
        className={`flex flex-col border-t border-[var(--border)] bg-[var(--panel-bg)] min-h-0 ${
          visible ? '' : 'hidden'
        } ${
          fullHeight
            ? 'flex-1 h-auto max-md:flex-[1_0_320px] max-md:min-h-[320px]'
            : 'flex-[0_0_210px] h-[210px] max-md:flex-[0_0_200px] max-md:h-[200px]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border)] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-display text-[12px] font-bold tracking-wider text-[var(--primary)] whitespace-nowrap">
              EMİR DEFTERİ ISI HARİTASI
            </span>
            {microstructure && (
              <div className="hidden sm:flex items-center gap-3 text-[10px] font-mono-tabular text-[var(--text-secondary)]">
                <span>
                  Micro:{' '}
                  <strong className="text-[var(--text-main)]">
                    {formatPrice(microstructure.microPrice)}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Imb:{' '}
                  <strong
                    style={{
                      color:
                        imbPct >= 0 ? 'var(--positive)' : 'var(--negative)',
                    }}
                  >
                    {imbPct >= 0 ? '+' : ''}
                    {imbPct.toFixed(1)}%
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  OFI:{' '}
                  <strong
                    style={{
                      color:
                        microstructure.ofiNormalized >= 0
                          ? 'var(--positive)'
                          : 'var(--negative)',
                    }}
                  >
                    {microstructure.ofiNormalized >= 0 ? '+' : ''}
                    {microstructure.ofiNormalized.toFixed(2)}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Spread:{' '}
                  <strong className="text-[var(--text-main)]">
                    {microstructure.spreadBps.toFixed(2)} bps
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--text-muted)]">
                  {microstructure.depthLevels} kademe
                </span>
                {microstructure.walls.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className="text-[var(--neutral)] font-semibold"
                      title={microstructure.walls
                        .slice(0, 6)
                        .map(
                          (w) =>
                            `${w.side === 'bid' ? 'ALIŞ' : 'SATIŞ'} $${formatCompactNumber(w.notionalUsd)} @ ${formatPrice(w.price)} (${Math.abs(w.distancePct).toFixed(2)}%)`
                        )
                        .join(' | ')}
                    >
                      Duvar: {microstructure.walls.length} (
                      ${formatCompactNumber(
                        microstructure.walls.reduce((s, w) => s + w.notionalUsd, 0)
                      )}
                      )
                    </span>
                  </>
                )}
                {recentSpoofs.length > 0 && (() => {
                  const latest = recentSpoofs[0];
                  return (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className="font-semibold"
                        style={{
                          color: latest.side === 'bid' ? 'var(--negative)' : 'var(--positive)',
                        }}
                        title={`Son spoof: ${latest.side === 'bid' ? 'ALIŞ' : 'SATIŞ'} duvarı $${Math.round(latest.pulledNotionalUsd / 1000)}K @ ${formatPrice(latest.price)} · %${Math.round(latest.fillRatio * 100)} doldu (${(latest.lifetimeMs / 1000).toFixed(1)}s)`}
                      >
                        Spoof: {latest.side === 'bid' ? 'Alış' : 'Satış'} -$
                        {formatCompactNumber(latest.pulledNotionalUsd)}
                      </span>
                    </>
                  );
                })()}
                {anomalyReport && anomalyReport.riskScore >= 25 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className="font-semibold"
                      style={{
                        color:
                          anomalyReport.level === 'critical'
                            ? 'var(--negative)'
                            : 'var(--neutral)',
                      }}
                      title={
                        anomalyReport.recent.length > 0
                          ? anomalyReport.recent
                              .map((a) => `${a.title}: ${a.detail}`)
                              .join(' | ')
                          : `Anomali Risk Skoru: ${anomalyReport.riskScore}/100`
                      }
                    >
                      Anomali: {anomalyReport.riskScore}/100
                      {anomalyReport.recent[0] ? ` (${anomalyReport.recent[0].title})` : ''}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setMode('hybrid')}
              className={`px-2 py-0.5 text-[10px] rounded border cursor-pointer transition-colors whitespace-nowrap ${
                mode === 'hybrid'
                  ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                  : 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-main)]'
              }`}
            >
              Isı + Derinlik
            </button>
            <button
              type="button"
              onClick={() => setMode('depth')}
              className={`px-2 py-0.5 text-[10px] rounded border cursor-pointer transition-colors whitespace-nowrap ${
                mode === 'depth'
                  ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                  : 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-main)]'
              }`}
            >
              Derinlik
            </button>
          </div>
        </div>

        <div className="relative flex-1 min-h-0 w-full">
          <canvas ref={canvasRef} className="block w-full h-full" />
        </div>
      </div>
    );
  }
);
