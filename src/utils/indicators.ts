import type { OHLCBar } from '../types/trading';

export interface TimeValuePoint {
  time: number;
  value: number;
}

export interface HistogramPoint {
  time: number;
  value: number;
  color: string;
}

export function getFPTradingDayKey(unixSec: number): number {
  return Math.floor((unixSec + 2 * 3600) / 86400);
}

export function calcEMAArray(bars: { time: number; close: number }[], period: number): TimeValuePoint[] {
  const k = 2 / (period + 1);
  const out: TimeValuePoint[] = [];
  let ema: number | null = null;

  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) continue;
    if (i === period - 1) {
      ema = bars.slice(0, period).reduce((s, b) => s + b.close, 0) / period;
    } else if (ema !== null) {
      ema = bars[i].close * k + ema * (1 - k);
    }
    if (ema !== null) {
      out.push({ time: bars[i].time, value: ema });
    }
  }
  return out;
}

export function calcATRAt(bars: OHLCBar[], idx: number, period = 14): number {
  if (idx <= 0 || !bars[idx]) return 0;
  if (idx < period + 1) return bars[idx].high - bars[idx].low;
  let sum = 0;
  for (let i = idx - period + 1; i <= idx; i++) {
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close)
    );
    sum += tr;
  }
  return sum / period;
}

export function calcBBArray(bars: OHLCBar[], period = 20, mult = 2): { up: TimeValuePoint[]; low: TimeValuePoint[] } {
  const up: TimeValuePoint[] = [];
  const low: TimeValuePoint[] = [];
  for (let i = period - 1; i < bars.length; i++) {
    const slice = bars.slice(i - period + 1, i + 1);
    const mean = slice.reduce((s, b) => s + b.close, 0) / period;
    const std = Math.sqrt(slice.reduce((s, b) => s + (b.close - mean) ** 2, 0) / period);
    up.push({ time: bars[i].time, value: mean + mult * std });
    low.push({ time: bars[i].time, value: mean - mult * std });
  }
  return { up, low };
}

export function calcSessionVWAP(bars: OHLCBar[]): TimeValuePoint[] {
  const out: TimeValuePoint[] = [];
  let pv = 0;
  let vol = 0;
  let curDay = -1;

  for (const b of bars) {
    const day = getFPTradingDayKey(b.time);
    if (day !== curDay) {
      curDay = day;
      pv = 0;
      vol = 0;
    }
    const v = b.volume || 1;
    pv += ((b.high + b.low + b.close) / 3) * v;
    vol += v;
    out.push({ time: b.time, value: pv / vol });
  }
  return out;
}

export function calcRSIArray(bars: OHLCBar[], period = 14): TimeValuePoint[] {
  const out: TimeValuePoint[] = [];
  let gains = 0;
  let losses = 0;

  for (let i = 1; i < bars.length; i++) {
    const diff = bars[i].close - bars[i - 1].close;
    if (i <= period) {
      if (diff >= 0) gains += diff;
      else losses -= diff;
      if (i === period) {
        gains /= period;
        losses /= period;
        out.push({
          time: bars[i].time,
          value: losses === 0 ? 100 : 100 - 100 / (1 + gains / losses),
        });
      }
    } else {
      gains = (gains * (period - 1) + (diff > 0 ? diff : 0)) / period;
      losses = (losses * (period - 1) + (diff < 0 ? -diff : 0)) / period;
      out.push({
        time: bars[i].time,
        value: losses === 0 ? 100 : 100 - 100 / (1 + gains / losses),
      });
    }
  }
  return out;
}

export function calcMACDArray(bars: OHLCBar[]): {
  line: TimeValuePoint[];
  sig: TimeValuePoint[];
  hist: HistogramPoint[];
} {
  const e12 = calcEMAArray(bars, 12);
  const e26 = calcEMAArray(bars, 26);
  const map12 = new Map(e12.map((x) => [x.time, x.value]));
  const macdPts: { time: number; close: number }[] = [];

  for (const x of e26) {
    const v12 = map12.get(x.time);
    if (v12 !== undefined) {
      macdPts.push({ time: x.time, close: v12 - x.value });
    }
  }

  const sigPts = calcEMAArray(macdPts, 9);
  const mapSig = new Map(sigPts.map((x) => [x.time, x.value]));
  const line: TimeValuePoint[] = [];
  const sig: TimeValuePoint[] = [];
  const hist: HistogramPoint[] = [];

  for (const m of macdPts) {
    line.push({ time: m.time, value: m.close });
    const sv = mapSig.get(m.time);
    if (sv !== undefined) {
      const hv = m.close - sv;
      sig.push({ time: m.time, value: sv });
      hist.push({
        time: m.time,
        value: hv,
        color: hv >= 0 ? 'rgba(16,185,129,0.75)' : 'rgba(239,68,68,0.75)',
      });
    }
  }
  return { line, sig, hist };
}
