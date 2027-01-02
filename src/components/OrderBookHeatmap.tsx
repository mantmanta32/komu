import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Activity, AlertTriangle, Loader2, RotateCw, WifiOff, X } from 'lucide-react';
import type {
  ConnectionStatus,
  HeatmapSnapshot,
  MarketAnomalyReport,
  OrderBook,
  OrderBookMicrostructure,
  SpoofEvent,
  ThemeMode,
} from '../types/trading';
import { formatCompactNumber, formatOrderQty, formatPrice, getDecimalPlaces } from '../lib/formatters';
import { triggerHaptic } from '../lib/audioEngine';

interface InspectedOrderLevel {
  side: 'bid' | 'ask';
  price: number;
  qty: number;
  cumulative: number;
  notionalUsd: number;
  distancePct: number;
  isWall: boolean;
}

interface DepthHitBox extends InspectedOrderLevel {
  xLeft: number;
  xRight: number;
  yTop: number;
  yBottom: number;
}

interface HeatmapBounds {
  ox: number;
  oy: number;
  w: number;
  h: number;
  minP: number;
  maxP: number;
}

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
  connectionStatus?: ConnectionStatus;
  connectionMessage?: string;
  connectionErrorReason?: string | null;
  onRetry?: () => void;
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
    {
      theme,
      microstructure,
      recentSpoofs = [],
      anomalyReport,
      visible,
      fullHeight,
      currentPrice,
      connectionStatus = 'offline',
      connectionMessage = 'BAĞLANTI YOK',
      connectionErrorReason = null,
      onRetry,
    },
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
    const [hasBookData, setHasBookData] = useState(false);
    const [selectedLevel, setSelectedLevel] = useState<InspectedOrderLevel | null>(null);
    const depthHitBoxesRef = useRef<DepthHitBox[]>([]);
    const heatmapBoundsRef = useRef<HeatmapBounds | null>(null);
    const longPressTimerRef = useRef<number | null>(null);
    const pointerStartRef = useRef<{ x: number; y: number; triggered: boolean } | null>(null);

    useEffect(() => {
      if (!selectedLevel) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setSelectedLevel(null);
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [selectedLevel]);

    const clearLongPress = () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    };

    const drawCanvas = () => {
      depthHitBoxesRef.current = [];
      heatmapBoundsRef.current = null;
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
      const nextHasBook = book.bids.length > 0 && book.asks.length > 0;
      setHasBookData((prev) => (prev === nextHasBook ? prev : nextHasBook));
      if (!nextHasBook) {
        return;
      }

      const refPrice = currentPrice || ms?.midPrice || book.bids[0][0];
      const dec = getDecimalPlaces(refPrice);

      if (mode === 'hybrid' && history.length >= 2) {
        if (width >= 460) {
          // Desktop / wide pane: Left 62% Time-Series Liquidity Heatmap | Right 38% Live Depth Bars
          const splitX = Math.floor(width * 0.62);
          drawHeatmapBand(
            ctx,
            0,
            0,
            splitX,
            height,
            110,
            book,
            ms,
            history,
            refPrice,
            dec,
            posR,
            posG,
            posB,
            negR,
            negG,
            negB,
            textSec,
            primaryHex
          );

          // Vertical divider line
          ctx.strokeStyle = borderCol;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(splitX + 0.5, 0);
          ctx.lineTo(splitX + 0.5, height);
          ctx.stroke();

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
          // Mobile / narrow pane (<460px): Top 56% real horizontal Liquidity Heatmap band | Bottom 44% compact Depth Bars
          const splitY = Math.floor(height * 0.56);
          const snapLimit = Math.max(24, Math.min(56, Math.floor(width / 6)));
          drawHeatmapBand(
            ctx,
            0,
            0,
            width,
            splitY,
            snapLimit,
            book,
            ms,
            history,
            refPrice,
            dec,
            posR,
            posG,
            posB,
            negR,
            negG,
            negB,
            textSec,
            primaryHex
          );

          // Horizontal divider line
          ctx.strokeStyle = borderCol;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, splitY + 0.5);
          ctx.lineTo(width, splitY + 0.5);
          ctx.stroke();

          thisDrawDepthBars(
            ctx,
            0,
            splitY + 1,
            width,
            Math.max(40, height - splitY - 1),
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

        if (mode === 'hybrid' && history.length < 2) {
          ctx.fillStyle = textSec;
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.fillText('Isı geçmişi toplanıyor…', width - 8, 6);
          ctx.textBaseline = 'alphabetic';
        }
      }
    };

    const drawHeatmapBand = (
      ctx: CanvasRenderingContext2D,
      ox: number,
      oy: number,
      w: number,
      h: number,
      snapCount: number,
      book: OrderBook,
      ms: OrderBookMicrostructure | null,
      history: HeatmapSnapshot[],
      refPrice: number,
      dec: number,
      posR: number,
      posG: number,
      posB: number,
      negR: number,
      negG: number,
      negB: number,
      textSec: string,
      primaryHex: string
    ) => {
      // Focus vertical window around nearest 50 levels + recent snapshots so deep 500-level tails don't flatten price action
      const recentHist = history.slice(-snapCount);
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
      heatmapBoundsRef.current = { ox, oy, w, h, minP, maxP };

      const priceToY = (p: number) => oy + h - ((p - minP) / pSpan) * h;
      const colW = Math.max(2, w / Math.max(1, recentHist.length));

      let globalMaxQty = 1e-9;
      for (const snap of recentHist) {
        for (const [, q] of snap.bids) if (q > globalMaxQty) globalMaxQty = q;
        for (const [, q] of snap.asks) if (q > globalMaxQty) globalMaxQty = q;
      }

      const cellH = Math.max(3, h / (h < 120 ? 18 : 24));
      recentHist.forEach((snap, idx) => {
        const x = ox + idx * colW;
        for (const [p, q] of snap.asks) {
          if (p < minP || p > maxP) continue;
          const intensity = Math.min(1, Math.pow(q / globalMaxQty, 0.45));
          const y = priceToY(p) - cellH / 2;
          ctx.fillStyle = `rgba(${negR}, ${negG}, ${negB}, ${0.14 + intensity * 0.72})`;
          ctx.fillRect(x, y, colW + 0.6, cellH);
        }
        for (const [p, q] of snap.bids) {
          if (p < minP || p > maxP) continue;
          const intensity = Math.min(1, Math.pow(q / globalMaxQty, 0.45));
          const y = priceToY(p) - cellH / 2;
          ctx.fillStyle = `rgba(${posR}, ${posG}, ${posB}, ${0.14 + intensity * 0.72})`;
          ctx.fillRect(x, y, colW + 0.6, cellH);
        }
      });

      // Subtle mid-price trail curve over heatmap so heat bands stay dominant
      ctx.beginPath();
      ctx.strokeStyle = primaryHex;
      ctx.globalAlpha = 0.82;
      ctx.lineWidth = 1.2;
      recentHist.forEach((snap, idx) => {
        const x = ox + idx * colW + colW / 2;
        const y = Math.max(oy + 2, Math.min(oy + h - 2, priceToY(snap.midPrice)));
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
        for (const wl of ms.walls.slice(0, w < 460 ? 4 : 8)) {
          if (wl.price < minP || wl.price > maxP) continue;
          const y = priceToY(wl.price);
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
          ctx.beginPath();
          ctx.moveTo(ox, y);
          ctx.lineTo(ox + w, y);
          ctx.stroke();
          const wallLabel =
            w < 460
              ? `★ $${formatCompactNumber(wl.notionalUsd)}`
              : `★ $${formatCompactNumber(wl.notionalUsd)} (${Math.abs(wl.distancePct).toFixed(2)}%)`;
          const labelY = Math.max(oy + 12, Math.min(oy + h - 5, y - 4));
          if (w < 460) {
            ctx.font = 'bold 10px "JetBrains Mono", monospace';
            const tw = ctx.measureText(wallLabel).width;
            ctx.fillStyle = 'rgba(9, 12, 16, 0.78)';
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(ox + w - tw - 12, labelY - 10, tw + 8, 13, 3);
            } else {
              ctx.rect(ox + w - tw - 12, labelY - 10, tw + 8, 13);
            }
            ctx.fill();
          }
          ctx.fillStyle = '#fbbf24';
          ctx.fillText(wallLabel, ox + w - 8, labelY);
        }
        ctx.restore();
      }

      // Left-edge price labels on heatmap
      ctx.fillStyle = textSec;
      ctx.font = '9px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      const labelCount = Math.min(5, Math.max(3, Math.floor(h / 32)));
      for (let i = 0; i < labelCount; i++) {
        const frac = i / Math.max(1, labelCount - 1);
        const p = maxP - frac * pSpan;
        const y = oy + Math.min(h - 5, Math.max(10, frac * h + 2));
        ctx.fillText(p.toFixed(dec), ox + 6, y);
      }

      // Subtle compact badge on narrow mobile heatmap band
      if (w < 460) {
        ctx.fillStyle = primaryHex;
        ctx.font = '9px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`ISI (${recentHist.length})`, ox + w - 6, oy + 11);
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
          : h < 130
            ? Math.max(4, Math.floor((h - 24) / 13))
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

      const midRefPrice = ms?.midPrice || refPriceForHit(book);

      asks.forEach(([price, qty], idx) => {
        const intensity = Math.min(1, Math.sqrt(qty / maxQty));
        const y = oy + topPad + idx * askRowH;
        const barW = w * intensity;
        const isWall = wallPrices.has(price);

        depthHitBoxesRef.current.push({
          side: 'ask',
          price,
          qty,
          cumulative: askCums[idx],
          notionalUsd: price * qty,
          distancePct: midRefPrice > 0 ? ((price - midRefPrice) / midRefPrice) * 100 : 0,
          isWall,
          xLeft: ox,
          xRight: ox + w,
          yTop: y,
          yBottom: y + askRowH,
        });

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

        depthHitBoxesRef.current.push({
          side: 'bid',
          price,
          qty,
          cumulative: bidCum,
          notionalUsd: price * qty,
          distancePct: midRefPrice > 0 ? ((price - midRefPrice) / midRefPrice) * 100 : 0,
          isWall,
          xLeft: ox,
          xRight: ox + w,
          yTop: y,
          yBottom: y + bidRowH,
        });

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

    const refPriceForHit = (b: OrderBook): number =>
      currentPrice || dataRef.current.ms?.midPrice || b.bids[0]?.[0] || 0;

    const inspectCanvasPoint = (x: number, y: number): InspectedOrderLevel | null => {
      // 1) Exact depth bar hit test
      for (const box of depthHitBoxesRef.current) {
        if (x >= box.xLeft && x <= box.xRight && y >= box.yTop && y <= box.yBottom) {
          return {
            side: box.side,
            price: box.price,
            qty: box.qty,
            cumulative: box.cumulative,
            notionalUsd: box.notionalUsd,
            distancePct: box.distancePct,
            isWall: box.isWall,
          };
        }
      }

      // 2) Fallback: map heatmap Y coordinate to nearest live book level
      const hm = heatmapBoundsRef.current;
      const { book, ms } = dataRef.current;
      if (hm && x >= hm.ox && x <= hm.ox + hm.w && y >= hm.oy && y <= hm.oy + hm.h) {
        const frac = (hm.oy + hm.h - y) / Math.max(1, hm.h);
        const targetPrice = hm.minP + frac * (hm.maxP - hm.minP);
        const midRef = ms?.midPrice || refPriceForHit(book);
        const wallSet = new Set((ms?.walls ?? []).map((wl) => wl.price));
        const useAsk = targetPrice >= midRef;
        const list = useAsk ? book.asks : book.bids;
        if (list.length === 0) return null;

        let bestIdx = 0;
        let bestDiff = Infinity;
        for (let i = 0; i < Math.min(list.length, 100); i++) {
          const diff = Math.abs(list[i][0] - targetPrice);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = i;
          }
        }
        let cum = 0;
        for (let i = 0; i <= bestIdx; i++) cum += list[i][1];
        const [price, qty] = list[bestIdx];
        return {
          side: useAsk ? 'ask' : 'bid',
          price,
          qty,
          cumulative: cum,
          notionalUsd: price * qty,
          distancePct: midRef > 0 ? ((price - midRef) / midRef) * 100 : 0,
          isWall: wallSet.has(price),
        };
      }

      return null;
    };

    const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      pointerStartRef.current = { x, y, triggered: false };
      clearLongPress();

      if (e.pointerType === 'touch') {
        longPressTimerRef.current = window.setTimeout(() => {
          const level = inspectCanvasPoint(x, y);
          if (level) {
            triggerHaptic(12);
            setSelectedLevel(level);
            if (pointerStartRef.current) pointerStartRef.current.triggered = true;
          }
        }, 300);
      }
    };

    const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!pointerStartRef.current) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const dx = e.clientX - rect.left - pointerStartRef.current.x;
      const dy = e.clientY - rect.top - pointerStartRef.current.y;
      if (Math.hypot(dx, dy) > 10) {
        clearLongPress();
      }
    };

    const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const start = pointerStartRef.current;
      clearLongPress();
      pointerStartRef.current = null;
      if (!start || start.triggered) return;

      // Immediate inspection on desktop click or clean short tap without scroll
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (Math.hypot(x - start.x, y - start.y) <= 8) {
        const level = inspectCanvasPoint(x, y);
        if (level) {
          if (e.pointerType === 'touch') triggerHaptic(8);
          setSelectedLevel(level);
        }
      }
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
        className={`workspace-heatmap-pane flex flex-col border-t border-[var(--border)] bg-[var(--panel-bg)] min-h-0 ${
          visible ? '' : 'hidden'
        } ${
          fullHeight
            ? 'workspace-heatmap-pane-full flex-1 h-auto min-h-0'
            : 'flex-[0_0_210px] h-[210px] max-md:flex-[1_1_45%] max-md:h-auto max-md:min-h-[150px]'
        }`}
      >
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border)] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-display text-[12px] font-bold tracking-wider text-[var(--primary)] whitespace-nowrap">
              <span className="hidden sm:inline">EMİR DEFTERİ </span>ISI HARİTASI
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
              className={`px-2.5 py-1 min-h-[28px] max-md:min-h-[38px] text-[10px] rounded border cursor-pointer transition-colors whitespace-nowrap touch-manipulation ${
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
              className={`px-2.5 py-1 min-h-[28px] max-md:min-h-[38px] text-[10px] rounded border cursor-pointer transition-colors whitespace-nowrap touch-manipulation ${
                mode === 'depth'
                  ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]'
                  : 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-main)]'
              }`}
            >
              Derinlik
            </button>
          </div>
        </div>

        {/* Always-visible compact mobile micro-stats row (Spread, Imb, Duvar) */}
        {microstructure && (
          <div className="flex sm:hidden items-center justify-between gap-2 px-3 py-1 border-b border-[var(--border)] bg-[var(--input-bg)]/60 text-[10px] font-mono-tabular shrink-0">
            <span>
              Spread:{' '}
              <strong className="text-[var(--text-main)]">
                {microstructure.spreadBps.toFixed(2)} bps
              </strong>
            </span>
            <span>
              Imb:{' '}
              <strong style={{ color: imbPct >= 0 ? 'var(--positive)' : 'var(--negative)' }}>
                {imbPct >= 0 ? '+' : ''}
                {imbPct.toFixed(1)}%
              </strong>
            </span>
            <span className="truncate">
              Duvar:{' '}
              <strong className={microstructure.walls.length > 0 ? 'text-[var(--neutral)]' : 'text-[var(--text-secondary)]'}>
                {microstructure.walls.length > 0
                  ? `${microstructure.walls.length} ($${formatCompactNumber(
                      microstructure.walls.reduce((s, w) => s + w.notionalUsd, 0)
                    )})`
                  : '0'}
              </strong>
            </span>
          </div>
        )}

        {/* 3px Live Order Flow Imbalance Bar */}
        {microstructure && (() => {
          const bidShare = Math.max(8, Math.min(92, 50 + imbPct / 2));
          return (
            <div className="h-[3px] w-full flex bg-[var(--border)] shrink-0 overflow-hidden" aria-hidden="true">
              <div
                className="h-full bg-[var(--positive)] transition-[width] duration-200"
                style={{ width: `${bidShare}%` }}
              />
              <div
                className="h-full bg-[var(--negative)] flex-1 transition-[width] duration-200"
              />
            </div>
          );
        })()}

        <div className="relative flex-1 min-h-0 w-full">
          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={clearLongPress}
            onPointerLeave={clearLongPress}
            className="block w-full h-full cursor-pointer select-none"
            title="Seviye detayı için dokunun veya basılı tutun"
          />
          {!hasBookData && (() => {
            const isConnecting =
              connectionStatus === 'connecting' || connectionStatus === 'reconnecting';
            const isError =
              connectionStatus === 'offline' && Boolean(connectionErrorReason);
            const isStopped =
              connectionStatus === 'offline' &&
              !isError &&
              connectionMessage === 'BAĞLANTI KESİLDİ';

            const accentColor = isError
              ? 'var(--negative)'
              : isConnecting
                ? 'var(--neutral)'
                : isStopped
                  ? 'var(--text-secondary)'
                  : 'var(--primary)';

            const accentBg = isError
              ? 'var(--negative-soft)'
              : isConnecting
                ? 'var(--neutral-soft)'
                : 'var(--primary-soft)';

            const title = isError
              ? connectionMessage || 'BAĞLANTI HATASI'
              : isConnecting
                ? connectionMessage || 'BAĞLANIYOR...'
                : isStopped
                  ? 'Emir defteri akışı durduruldu'
                  : 'Emir defteri verisi bekleniyor';

            const reasonText = isError
              ? connectionErrorReason
              : isConnecting
                ? connectionErrorReason || 'Canlı emir defteri verisi hazırlanıyor.'
                : isStopped
                  ? 'Canlı derinlik ve ısı haritası için yeniden başlatın.'
                  : 'Canlı akışı açmak için sistemi başlatın.';

            const showRetryButton = !isConnecting && Boolean(onRetry);
            const buttonLabel = isError || isStopped ? 'Yeniden Dene' : 'SİSTEMİ BAŞLAT';

            return (
              <div
                className="absolute inset-0 overflow-hidden pointer-events-none"
                role="status"
                aria-live="polite"
              >
                {/* Fading liquidity heatmap grid + depth bar skeleton */}
                <div
                  className="absolute inset-0 flex flex-col sm:flex-row gap-px bg-[var(--border)]/40"
                  aria-hidden="true"
                >
                  {/* Time-series fading heat cells */}
                  <div className="flex-[1_1_58%] grid grid-cols-10 grid-rows-6 gap-1 p-2 bg-[var(--panel-bg)]">
                    {Array.from({ length: 60 }).map((_, idx) => {
                      const row = Math.floor(idx / 10);
                      const col = idx % 10;
                      const isAskBand = row < 3;
                      const intensity = ((row * 7 + col * 5) % 4) + 1;
                      const cellBg =
                        intensity === 1
                          ? 'var(--border-strong)'
                          : isAskBand
                            ? 'var(--negative-soft)'
                            : 'var(--positive-soft)';
                      return (
                        <span
                          key={idx}
                          className="skeleton-cell-pulse rounded-[2px]"
                          style={{
                            backgroundColor: cellBg,
                            animationDelay: `${((col * 130 + row * 90) % 1800)}ms`,
                          }}
                        />
                      );
                    })}
                  </div>

                  {/* Compact depth bars skeleton */}
                  <div className="flex-[1_1_42%] flex flex-col justify-center gap-1.5 px-3 py-2 bg-[var(--panel-bg)]">
                    {[62, 46, 78, 34, 52, 84, 42, 66].map((w, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="skeleton-shimmer h-[7px] w-10 rounded-[2px] shrink-0" />
                        <span
                          className="skeleton-cell-pulse h-[9px] rounded-[2px]"
                          style={{
                            width: `${w}%`,
                            backgroundColor: idx < 4 ? 'var(--negative-soft)' : 'var(--positive-soft)',
                            animationDelay: `${idx * 140}ms`,
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Centered wrapped icon status card */}
                <div className="absolute inset-0 flex items-center justify-center p-3 overflow-y-auto">
                  <div className="pointer-events-auto w-full max-w-[340px] rounded-lg border border-[var(--border-strong)] bg-[var(--panel-bg)]/90 backdrop-blur-[2px] px-3.5 py-3 shadow-lg flex flex-col items-center text-center gap-2">
                    <div
                      className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                      style={{ backgroundColor: accentBg, color: accentColor }}
                    >
                      {isError ? (
                        <AlertTriangle size={18} />
                      ) : isConnecting ? (
                        <Loader2 size={18} className="animate-spin" />
                      ) : isStopped ? (
                        <WifiOff size={18} />
                      ) : (
                        <Activity size={18} />
                      )}
                    </div>
                    <div className="min-w-0 w-full space-y-1">
                      <div
                        className="text-[12px] font-bold font-display tracking-wide whitespace-normal break-words leading-snug"
                        style={{ color: isError ? 'var(--negative)' : 'var(--text-main)' }}
                      >
                        {title}
                      </div>
                      {reasonText && (
                        <p className="text-[11px] font-mono-tabular text-[var(--text-secondary)] whitespace-normal break-words leading-snug">
                          {reasonText}
                        </p>
                      )}
                    </div>
                    {showRetryButton && (
                      <button
                        type="button"
                        onClick={onRetry}
                        className="term-btn term-btn-active min-h-[44px] px-4 text-[11px] font-bold mt-0.5 touch-manipulation"
                      >
                        <RotateCw size={13} />
                        <span>{buttonLabel}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Order Book Level Detail Bottom Sheet */}
        {selectedLevel && (
          <div
            className="fixed inset-0 z-[2350] flex items-end md:items-center md:justify-center"
            role="dialog"
            aria-modal="true"
            aria-label="Emir defteri seviye detayı"
          >
            <div
              className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
              onClick={() => setSelectedLevel(null)}
            />
            <div
              className="sheet-spring relative w-full md:max-w-sm rounded-t-3xl md:rounded-xl border border-[var(--border-strong)] bg-[var(--panel-bg)] shadow-2xl overflow-hidden"
              style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
            >
              <div className="flex flex-col items-center pt-2 pb-2 px-4 border-b border-[var(--border)]">
                <span className="md:hidden w-10 h-1 rounded-full bg-[var(--border-strong)] mb-2" aria-hidden="true" />
                <div className="w-full flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="px-2 py-0.5 rounded text-[10px] font-mono-tabular font-bold border"
                      style={{
                        color: selectedLevel.side === 'bid' ? 'var(--positive)' : 'var(--negative)',
                        borderColor: selectedLevel.side === 'bid' ? 'var(--positive)' : 'var(--negative)',
                        backgroundColor:
                          selectedLevel.side === 'bid' ? 'var(--positive-soft)' : 'var(--negative-soft)',
                      }}
                    >
                      {selectedLevel.side === 'bid' ? 'ALIŞ' : 'SATIŞ'}
                    </span>
                    {selectedLevel.isWall && (
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono-tabular font-bold border border-[var(--neutral)] bg-[var(--neutral-soft)] text-[var(--neutral)]">
                        ★ DUVAR
                      </span>
                    )}
                    <span className="font-display text-[15px] font-bold tracking-wide text-[var(--text-main)] truncate">
                      KADEME DETAYI
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedLevel(null)}
                    className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer touch-manipulation"
                    aria-label="Kademe detayını kapat"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              <div className="p-3 space-y-3 font-mono-tabular">
                <div className="grid grid-cols-2 gap-2">
                  <div className="px-2.5 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)]">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Fiyat</div>
                    <div
                      className="text-[14px] font-bold mt-0.5"
                      style={{
                        color: selectedLevel.side === 'bid' ? 'var(--positive)' : 'var(--negative)',
                      }}
                    >
                      {formatPrice(selectedLevel.price)}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)]">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Miktar (Qty)</div>
                    <div className="text-[14px] font-bold text-[var(--text-main)] mt-0.5">
                      {formatOrderQty(selectedLevel.qty)}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)]">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Kümülatif</div>
                    <div className="text-[13px] font-bold text-[var(--text-main)] mt-0.5">
                      {formatOrderQty(selectedLevel.cumulative)}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)]">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Tutar (USD)</div>
                    <div className="text-[13px] font-bold text-[var(--text-main)] mt-0.5">
                      ${formatCompactNumber(selectedLevel.notionalUsd)}
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)]">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Uzaklık (Mid)</div>
                    <div className="text-[12px] font-bold text-[var(--text-secondary)] mt-0.5">
                      {selectedLevel.distancePct >= 0 ? '+' : ''}
                      {selectedLevel.distancePct.toFixed(3)}%
                    </div>
                  </div>
                  <div className="px-2.5 py-2 rounded border border-[var(--border)] bg-[var(--input-bg)]">
                    <div className="text-[9px] text-[var(--text-muted)] uppercase">Duvar mı?</div>
                    <div
                      className={`text-[12px] font-bold mt-0.5 ${
                        selectedLevel.isWall ? 'text-[var(--neutral)]' : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {selectedLevel.isWall ? 'Evet · Kurumsal' : 'Hayır'}
                    </div>
                  </div>
                </div>

                {microstructure && (
                  <div className="pt-2 border-t border-[var(--border)] grid grid-cols-3 gap-2 text-[10px]">
                    <div>
                      <span className="text-[var(--text-muted)] block">Spread</span>
                      <strong className="text-[var(--text-main)]">
                        {microstructure.spreadBps.toFixed(2)} bps
                      </strong>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">Imb / OFI</span>
                      <strong style={{ color: imbPct >= 0 ? 'var(--positive)' : 'var(--negative)' }}>
                        {imbPct >= 0 ? '+' : ''}
                        {imbPct.toFixed(1)}% / {microstructure.ofiNormalized.toFixed(2)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">Toplam Duvar</span>
                      <strong className="text-[var(--neutral)]">
                        {microstructure.walls.length} (
                        ${formatCompactNumber(
                          microstructure.walls.reduce((s, w) => s + w.notionalUsd, 0)
                        )}
                        )
                      </strong>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);
