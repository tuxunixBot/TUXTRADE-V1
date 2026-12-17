import type { DrawingItem, DrawPoint, DrawTool, OHLCBar } from '../types/trading';

export const DRAW_COLOR_PALETTE = [
  '#f59e0b', // Amber
  '#38bdf8', // Sky
  '#4fdf8f', // Emerald
  '#e5404a', // Crimson
  '#a78bfa', // Violet
  '#e2e8f0', // Slate Light
] as const;

export const FIB_LEVELS = [
  { ratio: 0, label: '0.000', color: '#94a3b8' },
  { ratio: 0.236, label: '0.236', color: '#64748b' },
  { ratio: 0.382, label: '0.382', color: '#38bdf8' },
  { ratio: 0.5, label: '0.500', color: '#4fdf8f' },
  { ratio: 0.618, label: '0.618', color: '#f59e0b' },
  { ratio: 0.786, label: '0.786', color: '#fb923c' },
  { ratio: 1, label: '1.000', color: '#94a3b8' },
] as const;

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(93, 148, 232, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(93, 148, 232, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function distToRay(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, ((px - x1) * dx + (py - y1) * dy) / len2);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function drawControlHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  strokeColor = '#06b6d4'
) {
  ctx.fillStyle = '#0b0e14';
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, y, 6.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

export function findBarLogicalIndexByTime(
  bars: readonly { time: number }[],
  time: number,
  stepSec: number
): number {
  const vc = bars.length;
  if (!vc) return 0;
  let lo = 0;
  let hi = vc - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time === time) return mid;
    if (bars[mid].time < time) lo = mid + 1;
    else hi = mid - 1;
  }
  const lastTime = bars[vc - 1].time;
  if (time > lastTime) {
    return vc - 1 + (time - lastTime) / Math.max(1, stepSec);
  }
  const firstTime = bars[0].time;
  if (time < firstTime) {
    return (time - firstTime) / Math.max(1, stepSec);
  }
  return Math.max(0, lo);
}

/**
 * Weak OHLC Magnet Snap: snaps a cursor DrawPoint to the closest candle OHLC level
 * when within `maxPixelDist` vertically (or always nearest OHLC when priceToY is omitted).
 */
export function snapPointToCandleOHLC(
  pt: DrawPoint,
  bars: readonly Pick<OHLCBar, 'time' | 'open' | 'high' | 'low' | 'close'>[],
  priceToY?: (price: number) => number | null,
  maxPixelDist = 36
): DrawPoint {
  if (!bars.length) return pt;
  // Binary search nearest bar by timestamp
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time < pt.time) lo = mid + 1;
    else hi = mid;
  }
  const idxA = lo;
  const idxB = Math.max(0, lo - 1);
  const bar =
    Math.abs(bars[idxA].time - pt.time) <= Math.abs(bars[idxB].time - pt.time)
      ? bars[idxA]
      : bars[idxB];

  // Only magnet-snap horizontally if within 2 bars of existing candle range
  if (bars.length >= 2) {
    const barStep = Math.max(1, bars[bars.length - 1].time - bars[bars.length - 2].time);
    if (Math.abs(bar.time - pt.time) > barStep * 2.5) {
      return pt;
    }
  }

  const candidates = [bar.high, bar.low, bar.open, bar.close];
  let bestPrice = candidates[0];
  let bestDiff = Math.abs(pt.price - bestPrice);
  for (let i = 1; i < candidates.length; i++) {
    const d = Math.abs(pt.price - candidates[i]);
    if (d < bestDiff) {
      bestDiff = d;
      bestPrice = candidates[i];
    }
  }

  if (priceToY) {
    const yCur = priceToY(pt.price);
    const ySnap = priceToY(bestPrice);
    if (yCur !== null && ySnap !== null && Math.abs(yCur - ySnap) > maxPixelDist) {
      return pt;
    }
  }

  return { time: bar.time, price: bestPrice };
}

export function resolvePositionStopPrice(d: DrawingItem): number {
  if (typeof d.slPrice === 'number' && Number.isFinite(d.slPrice)) {
    return d.slPrice;
  }
  const entry = d.p1.price;
  const p2Price = d.p2?.price ?? entry;
  const isShort = d.type === 'short_rr' || (d.type === 'rr' && p2Price < entry);
  const tpDist = Math.abs(p2Price - entry);
  const riskDist = tpDist > 1e-9 ? tpDist * 0.5 : Math.max(0.5, entry * 0.002);
  return isShort ? entry + riskDist : entry - riskDist;
}

function drawPriceTag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  color: string,
  align: 'left' | 'right' = 'left'
) {
  ctx.save();
  ctx.font = 'bold 10.5px "JetBrains Mono", monospace';
  const metrics = ctx.measureText(text);
  const padX = 6;
  const boxW = metrics.width + padX * 2;
  const boxH = 18;
  const boxX = align === 'right' ? x - boxW : x;
  const boxY = y - boxH * 0.5;
  ctx.fillStyle = 'rgba(7, 10, 17, 0.92)';
  ctx.strokeStyle = hexToRgba(color, 0.75);
  ctx.lineWidth = 1;
  ctx.fillRect(boxX, boxY, boxW, boxH);
  ctx.strokeRect(boxX, boxY, boxW, boxH);
  ctx.fillStyle = color;
  ctx.fillText(text, boxX + padX, boxY + 12.5);
  ctx.restore();
}

function formatShortTime(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function hitTestDrawingItems(
  drawings: readonly DrawingItem[],
  x: number,
  y: number,
  toScreen: (pt: DrawPoint) => { x: number; y: number } | null
): { idx: number; part: 'p1' | 'p2' | 'sl' | 'move' } | null {
  for (let i = drawings.length - 1; i >= 0; i--) {
    const d = drawings[i];
    const s1 = toScreen(d.p1);
    if (!s1) continue;

    if (d.type === 'hline') {
      if (Math.abs(y - s1.y) < 18) return { idx: i, part: 'p1' };
      continue;
    }

    if (d.type === 'vline') {
      if (Math.abs(x - s1.x) < 18) return { idx: i, part: 'p1' };
      continue;
    }

    if (!d.p2) continue;
    const s2 = toScreen(d.p2);
    if (!s2) continue;

    if (Math.hypot(x - s1.x, y - s1.y) < 22) return { idx: i, part: 'p1' };
    if (Math.hypot(x - s2.x, y - s2.y) < 22) return { idx: i, part: 'p2' };

    if (d.type === 'long_rr' || d.type === 'short_rr') {
      const slPrice = resolvePositionStopPrice(d);
      const sSl = toScreen({ time: d.p1.time, price: slPrice });
      if (sSl) {
        const slMidX = (s1.x + s2.x) * 0.5;
        if (Math.hypot(x - slMidX, y - sSl.y) < 20 || Math.hypot(x - s1.x, y - sSl.y) < 20) {
          return { idx: i, part: 'sl' };
        }
        const minX = Math.min(s1.x, s2.x) - 10;
        const maxX = Math.max(s1.x, s2.x) + 10;
        const minY = Math.min(s1.y, s2.y, sSl.y) - 10;
        const maxY = Math.max(s1.y, s2.y, sSl.y) + 10;
        if (x >= minX && x <= maxX && y >= minY && y <= maxY) {
          return { idx: i, part: 'move' };
        }
      }
      continue;
    }

    if (d.type === 'trend' && distToSegment(x, y, s1.x, s1.y, s2.x, s2.y) < 18) {
      return { idx: i, part: 'move' };
    }

    if (d.type === 'ray' && distToRay(x, y, s1.x, s1.y, s2.x, s2.y) < 18) {
      return { idx: i, part: 'move' };
    }

    if (
      (d.type === 'box' || d.type === 'rr' || d.type === 'fib' || d.type === 'ruler') &&
      x >= Math.min(s1.x, s2.x) - 12 &&
      x <= Math.max(s1.x, s2.x) + 12 &&
      y >= Math.min(s1.y, s2.y) - 12 &&
      y <= Math.max(s1.y, s2.y) + 12
    ) {
      return { idx: i, part: 'move' };
    }
  }
  return null;
}

export function renderUserDrawingsCanvas(params: {
  ctx: CanvasRenderingContext2D;
  plotW: number;
  plotH: number;
  drawings: readonly DrawingItem[];
  pendingDrawing: DrawingItem | null;
  selectedDrawIdx: number;
  drawTool: DrawTool;
  touchCursor: { x: number; y: number; price: number | null } | null;
  toScreen: (pt: DrawPoint) => { x: number; y: number } | null;
  bars?: readonly { time: number }[];
  stepSec?: number;
}) {
  const {
    ctx,
    plotW,
    plotH,
    drawings,
    pendingDrawing,
    selectedDrawIdx,
    drawTool,
    touchCursor,
    toScreen,
    bars,
    stepSec = 300,
  } = params;

  if (plotW <= 0 || plotH <= 0) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, plotW, plotH);
  ctx.clip();

  const items = pendingDrawing ? [...drawings, pendingDrawing] : drawings;

  items.forEach((d, idx) => {
    const isPending = Boolean(pendingDrawing && idx === items.length - 1);
    const isSel = !isPending && idx === selectedDrawIdx && drawTool === 'edit';
    const s1 = toScreen(d.p1);
    if (!s1) return;

    const baseColor =
      d.color ||
      (d.type === 'hline' || d.type === 'vline'
        ? '#38bdf8'
        : d.type === 'box'
        ? '#a78bfa'
        : d.type === 'fib'
        ? '#f59e0b'
        : d.type === 'ruler'
        ? '#84ceff'
        : '#f59e0b');
    const strokeCol = isSel ? '#06b6d4' : baseColor;

    if (d.type === 'hline') {
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isSel ? 2.4 : 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(0, s1.y);
      ctx.lineTo(plotW, s1.y);
      ctx.stroke();
      ctx.setLineDash([]);
      drawPriceTag(ctx, plotW - 6, s1.y, d.p1.price.toFixed(2), strokeCol, 'right');
      if (isSel) drawControlHandle(ctx, plotW * 0.5, s1.y);
      return;
    }

    if (d.type === 'vline') {
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isSel ? 2.4 : 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(s1.x, 0);
      ctx.lineTo(s1.x, plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      const lbl = formatShortTime(d.p1.time);
      if (lbl) {
        drawPriceTag(ctx, Math.min(plotW - 50, Math.max(46, s1.x)), plotH - 14, lbl, strokeCol, 'left');
      }
      if (isSel) drawControlHandle(ctx, s1.x, plotH * 0.5);
      return;
    }

    if (!d.p2) return;
    const s2 = toScreen(d.p2);
    if (!s2) return;

    if (d.type === 'trend') {
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isSel ? 2.6 : 1.9;
      ctx.beginPath();
      ctx.moveTo(s1.x, s1.y);
      ctx.lineTo(s2.x, s2.y);
      ctx.stroke();

      if (isPending || isSel) {
        const dp = d.p2.price - d.p1.price;
        const pct = d.p1.price !== 0 ? (dp / d.p1.price) * 100 : 0;
        const midX = (s1.x + s2.x) * 0.5;
        const midY = (s1.y + s2.y) * 0.5 - 14;
        const sign = dp >= 0 ? '+' : '';
        drawPriceTag(
          ctx,
          midX,
          midY,
          `${sign}${dp.toFixed(2)} (${sign}${pct.toFixed(2)}%)`,
          strokeCol,
          'left'
        );
      }
      if (isSel) {
        drawControlHandle(ctx, s1.x, s1.y);
        drawControlHandle(ctx, s2.x, s2.y);
      }
    } else if (d.type === 'ray') {
      const dx = s2.x - s1.x;
      const dy = s2.y - s1.y;
      const len = Math.hypot(dx, dy);
      let endX = s2.x;
      let endY = s2.y;
      if (len > 2) {
        const scale = Math.max(plotW, plotH) * 2 / len;
        endX = s1.x + dx * scale;
        endY = s1.y + dy * scale;
      }
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isSel ? 2.6 : 1.8;
      ctx.beginPath();
      ctx.moveTo(s1.x, s1.y);
      ctx.lineTo(s2.x, s2.y);
      ctx.stroke();

      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(s2.x, s2.y);
      ctx.lineTo(endX, endY);
      ctx.stroke();
      ctx.setLineDash([]);

      if (isSel) {
        drawControlHandle(ctx, s1.x, s1.y);
        drawControlHandle(ctx, s2.x, s2.y);
      }
    } else if (d.type === 'box') {
      const left = Math.min(s1.x, s2.x);
      const top = Math.min(s1.y, s2.y);
      const w = Math.abs(s2.x - s1.x);
      const h = Math.abs(s2.y - s1.y);
      ctx.fillStyle = hexToRgba(baseColor, 0.16);
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isSel ? 2.2 : 1.4;
      ctx.fillRect(left, top, w, h);
      ctx.strokeRect(left, top, w, h);

      // 50% Equilibrium midline (Supply/Demand & Order Block standard)
      if (h > 10 && w > 12) {
        const eqY = top + h * 0.5;
        ctx.strokeStyle = hexToRgba(baseColor, 0.65);
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(left, eqY);
        ctx.lineTo(left + w, eqY);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (isSel) {
        drawControlHandle(ctx, s1.x, s1.y);
        drawControlHandle(ctx, s2.x, s2.y);
      }
    } else if (d.type === 'fib') {
      const left = Math.min(s1.x, s2.x);
      const right = Math.max(s1.x, s2.x);
      const spanX = Math.max(36, right - left);
      const pHigh = d.p1.price;
      const pLow = d.p2.price;
      const yTop = s1.y;
      const yBot = s2.y;

      // Highlight Golden Pocket (0.618 - 0.786)
      const y618 = yTop + (yBot - yTop) * 0.618;
      const y786 = yTop + (yBot - yTop) * 0.786;
      ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
      ctx.fillRect(left, Math.min(y618, y786), spanX, Math.abs(y786 - y618));

      // Diagonal anchor guide
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(s1.x, s1.y);
      ctx.lineTo(s2.x, s2.y);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const lvl of FIB_LEVELS) {
        const ly = yTop + (yBot - yTop) * lvl.ratio;
        const lPrice = pHigh + (pLow - pHigh) * lvl.ratio;
        const lineColor = isSel ? '#06b6d4' : lvl.color;
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = lvl.ratio === 0.618 || lvl.ratio === 0.5 ? 1.6 : 1.1;
        ctx.beginPath();
        ctx.moveTo(left, ly);
        ctx.lineTo(left + spanX, ly);
        ctx.stroke();

        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillStyle = lineColor;
        ctx.fillText(`${lvl.label} (${lPrice.toFixed(2)})`, left + 4, ly - 3);
      }

      if (isSel) {
        drawControlHandle(ctx, s1.x, s1.y);
        drawControlHandle(ctx, s2.x, s2.y);
      }
    } else if (d.type === 'long_rr' || d.type === 'short_rr') {
      const isLong = d.type === 'long_rr';
      const slPrice = resolvePositionStopPrice(d);
      const sSl = toScreen({ time: d.p1.time, price: slPrice });
      if (!sSl) return;

      const x0 = Math.min(s1.x, s2.x);
      const w = Math.max(24, Math.abs(s2.x - s1.x));
      const tpY = s2.y;
      const slY = sSl.y;

      // Target zone
      ctx.fillStyle = 'rgba(79, 223, 143, 0.20)';
      ctx.fillRect(x0, Math.min(s1.y, tpY), w, Math.abs(tpY - s1.y));
      ctx.strokeStyle = 'rgba(79, 223, 143, 0.72)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x0, Math.min(s1.y, tpY), w, Math.abs(tpY - s1.y));

      // Risk zone
      ctx.fillStyle = 'rgba(229, 64, 74, 0.20)';
      ctx.fillRect(x0, Math.min(s1.y, slY), w, Math.abs(slY - s1.y));
      ctx.strokeStyle = 'rgba(229, 64, 74, 0.72)';
      ctx.strokeRect(x0, Math.min(s1.y, slY), w, Math.abs(slY - s1.y));

      // Entry hairline
      ctx.strokeStyle = isSel ? '#06b6d4' : '#e2e8f0';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x0, s1.y);
      ctx.lineTo(x0 + w, s1.y);
      ctx.stroke();

      const riskPts = Math.abs(d.p1.price - slPrice);
      const rewardPts = Math.abs(d.p2.price - d.p1.price);
      const rrRatio = riskPts > 1e-9 ? rewardPts / riskPts : 0;
      const badgeText = `${isLong ? 'LONG' : 'SHORT'} 1:${rrRatio.toFixed(2)} · Entry ${d.p1.price.toFixed(2)}`;
      drawPriceTag(ctx, x0 + 6, s1.y - 12, badgeText, isLong ? '#4fdf8f' : '#e5404a', 'left');
      drawPriceTag(ctx, x0 + 6, tpY + (isLong ? -12 : 12), `TP ${d.p2.price.toFixed(2)} (+${rewardPts.toFixed(2)})`, '#4fdf8f', 'left');
      drawPriceTag(ctx, x0 + 6, slY + (isLong ? 12 : -12), `SL ${slPrice.toFixed(2)} (-${riskPts.toFixed(2)})`, '#e5404a', 'left');

      if (isSel) {
        drawControlHandle(ctx, s1.x, s1.y, '#e2e8f0');
        drawControlHandle(ctx, s2.x, s2.y, '#4fdf8f');
        drawControlHandle(ctx, (s1.x + s2.x) * 0.5, sSl.y, '#e5404a');
      }
    } else if (d.type === 'rr') {
      const w = s2.x - s1.x;
      const tpY = s2.y;
      const slY = s1.y + (s1.y - s2.y) * 0.5;
      ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
      ctx.fillRect(s1.x, Math.min(s1.y, tpY), w, Math.abs(tpY - s1.y));
      ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
      ctx.fillRect(s1.x, Math.min(s1.y, slY), w, Math.abs(slY - s1.y));
      ctx.strokeStyle = isSel ? '#06b6d4' : '#e2e8f0';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(s1.x, s1.y);
      ctx.lineTo(s2.x, s1.y);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px "JetBrains Mono", monospace';
      ctx.fillText(`2.0R (${d.p1.price.toFixed(1)})`, s1.x + 4, s1.y - 5);
      if (isSel) {
        drawControlHandle(ctx, s1.x, s1.y);
        drawControlHandle(ctx, s2.x, s2.y);
      }
    } else if (d.type === 'ruler') {
      const dp = d.p2.price - d.p1.price;
      const pct = d.p1.price !== 0 ? (dp / d.p1.price) * 100 : 0;
      const isUp = dp >= 0;
      const tone = isUp ? '#4fdf8f' : '#e5404a';
      const left = Math.min(s1.x, s2.x);
      const top = Math.min(s1.y, s2.y);
      const w = Math.abs(s2.x - s1.x);
      const h = Math.abs(s2.y - s1.y);

      ctx.fillStyle = hexToRgba(tone, 0.14);
      ctx.strokeStyle = isSel ? '#06b6d4' : tone;
      ctx.lineWidth = 1.3;
      ctx.fillRect(left, top, w, h);
      ctx.strokeRect(left, top, w, h);

      // Center crosshair arrows
      ctx.beginPath();
      ctx.moveTo(s1.x, s1.y);
      ctx.lineTo(s2.x, s2.y);
      ctx.stroke();

      let barsLabel = '';
      if (bars && bars.length > 0) {
        const i1 = findBarLogicalIndexByTime(bars, d.p1.time, stepSec);
        const i2 = findBarLogicalIndexByTime(bars, d.p2.time, stepSec);
        const barDelta = Math.max(0, Math.round(Math.abs(i2 - i1)));
        barsLabel = ` · ${barDelta} bars`;
      }
      const sign = isUp ? '+' : '';
      const txt = `${sign}${dp.toFixed(2)} (${sign}${pct.toFixed(2)}%)${barsLabel}`;
      drawPriceTag(ctx, (s1.x + s2.x) * 0.5, isUp ? top - 12 : top + h + 12, txt, tone, 'left');

      if (isSel) {
        drawControlHandle(ctx, s1.x, s1.y);
        drawControlHandle(ctx, s2.x, s2.y);
      }
    }
  });

  if (touchCursor) {
    ctx.strokeStyle = 'rgba(6, 182, 212, 0.8)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(touchCursor.x, 0);
    ctx.lineTo(touchCursor.x, plotH);
    ctx.moveTo(0, touchCursor.y);
    ctx.lineTo(plotW, touchCursor.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#06b6d4';
    ctx.beginPath();
    ctx.arc(touchCursor.x, touchCursor.y, 5, 0, Math.PI * 2);
    ctx.fill();
    if (touchCursor.price !== null) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(touchCursor.x + 10, touchCursor.y - 22, 74, 18);
      ctx.fillStyle = '#06b6d4';
      ctx.font = 'bold 11px "JetBrains Mono", monospace';
      ctx.fillText(touchCursor.price.toFixed(2), touchCursor.x + 14, touchCursor.y - 9);
    }
  }

  ctx.restore();
}
