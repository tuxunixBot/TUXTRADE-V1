import type { OHLCBar } from '../types/trading';

export interface CandlestickPatternHit {
  idx: number;
  name: string;
  shortLabel: string;
  bias: 'bull' | 'bear' | 'neutral';
}

export function detectCandlestickPatternAt(
  bars: OHLCBar[],
  idx: number
): CandlestickPatternHit | null {
  if (idx < 2 || !bars[idx] || !bars[idx - 1] || !bars[idx - 2]) return null;

  const b0 = bars[idx - 2];
  const b1 = bars[idx - 1];
  const b2 = bars[idx];

  const range2 = Math.max(1e-8, b2.high - b2.low);
  const body2 = Math.abs(b2.close - b2.open);
  const upWick2 = b2.high - Math.max(b2.open, b2.close);
  const lowWick2 = Math.min(b2.open, b2.close) - b2.low;

  const range1 = Math.max(1e-8, b1.high - b1.low);
  const body1 = Math.abs(b1.close - b1.open);
  const body0 = Math.abs(b0.close - b0.open);
  const range0 = Math.max(1e-8, b0.high - b0.low);

  // 1. Morning / Evening Star (3-bar reversal)
  if (
    b0.close < b0.open &&
    body0 > range0 * 0.45 &&
    body1 < range1 * 0.35 &&
    b2.close > b2.open &&
    b2.close > (b0.open + b0.close) / 2 &&
    body2 > range2 * 0.45
  ) {
    return { idx, name: 'Morning Star', shortLabel: 'M-STAR', bias: 'bull' };
  }

  if (
    b0.close > b0.open &&
    body0 > range0 * 0.45 &&
    body1 < range1 * 0.35 &&
    b2.close < b2.open &&
    b2.close < (b0.open + b0.close) / 2 &&
    body2 > range2 * 0.45
  ) {
    return { idx, name: 'Evening Star', shortLabel: 'E-STAR', bias: 'bear' };
  }

  // 2. Bullish / Bearish Engulfing
  if (
    b1.close < b1.open &&
    b2.close > b2.open &&
    b2.open <= b1.close &&
    b2.close >= b1.open &&
    body2 > body1 * 1.08 &&
    body2 > range2 * 0.4
  ) {
    return { idx, name: 'Bullish Engulfing', shortLabel: 'ENG+', bias: 'bull' };
  }

  if (
    b1.close > b1.open &&
    b2.close < b2.open &&
    b2.open >= b1.close &&
    b2.close <= b1.open &&
    body2 > body1 * 1.08 &&
    body2 > range2 * 0.4
  ) {
    return { idx, name: 'Bearish Engulfing', shortLabel: 'ENG-', bias: 'bear' };
  }

  // 3. Hammer / Shooting Star Pinbar
  if (
    lowWick2 >= Math.max(body2 * 2.1, range2 * 0.55) &&
    upWick2 <= range2 * 0.22
  ) {
    return { idx, name: 'Bullish Pinbar', shortLabel: 'PIN+', bias: 'bull' };
  }

  if (
    upWick2 >= Math.max(body2 * 2.1, range2 * 0.55) &&
    lowWick2 <= range2 * 0.22
  ) {
    return { idx, name: 'Bearish Pinbar', shortLabel: 'PIN-', bias: 'bear' };
  }

  // 4. Inside Bar Breakout (b1 inside b0, b2 breaks b0)
  if (b1.high <= b0.high && b1.low >= b0.low) {
    if (b2.close > b0.high && b2.close > b2.open) {
      return { idx, name: 'Inside Bar Break Up', shortLabel: 'IB+', bias: 'bull' };
    }
    if (b2.close < b0.low && b2.close < b2.open) {
      return { idx, name: 'Inside Bar Break Down', shortLabel: 'IB-', bias: 'bear' };
    }
  }

  // 5. Doji Indecision
  if (body2 <= range2 * 0.1 && range2 > 0) {
    return { idx, name: 'Doji', shortLabel: 'DOJI', bias: 'neutral' };
  }

  return null;
}

export function detectVisiblePatterns(
  bars: OHLCBar[],
  fromIdx: number,
  toIdx: number
): CandlestickPatternHit[] {
  const hits: CandlestickPatternHit[] = [];
  const start = Math.max(2, fromIdx);
  const end = Math.min(bars.length - 1, toIdx);
  for (let i = start; i <= end; i++) {
    const hit = detectCandlestickPatternAt(bars, i);
    if (hit) hits.push(hit);
  }
  return hits;
}
