import type {
  OHLCBar,
  PendingICTSetup,
  PendingMSSSetup,
  StrategyId,
  StrategyOverlayLine,
  StrategyParams,
  Timeframe,
} from '../types/trading';
import { calcATRAt, getFPTradingDayKey } from './indicators';

export const STRATEGY_DESCRIPTIONS: Record<StrategyId, { title: string; summary: string }> = {
  ict: {
    title: 'ICT 2022 Model (4 Confirmations)',
    summary:
      '1) London/NY Killzone -> 2) BSL/SSL Liquidity Sweep -> 3) MSS Displacement (body > 0.6x ATR) creating FVG -> 4) Waits for FVG Retest + Min R:R gate.',
  },
  crt: {
    title: 'CRT (4 Confirmations)',
    summary:
      '1) Previous HTF High/Low Range -> 2) Manipulation Sweep + Close Back Inside -> 3) Strong Momentum Body + Volume >= 0.9x avg -> 4) Opposing CRT Target >= Min R:R.',
  },
  sr: {
    title: 'Support & Resistance (4 Confirmations)',
    summary:
      '1) Pivot S/R Zone -> 2) EMA/RSI Trend Filter -> 3) Bullish/Bearish Engulfing or Pinbar Rejection -> 4) Volume >= 1.05x avg.',
  },
  session: {
    title: 'Session Breakout (3 Confirmations)',
    summary:
      '1) Tight Pre-Session Range (< 2.6x ATR) -> 2) Full Body Close Outside -> 3) Volume >= 1.15x avg alignment.',
  },
  mss_retest: {
    title: 'MSS Retest + Rejection (4 Confirmations)',
    summary:
      '1) Swing Structure Break + Displacement MSS -> 2) Pullback Retest into Broken Swing Zone -> 3) Rejection/Engulfing Candle -> 4) Volume >= 0.9x avg & Min R:R.',
  },
  mss_momentum: {
    title: 'MSS Immediate Momentum Close (3 Confirmations)',
    summary:
      '1) Swing High/Low Break (MSS) -> 2) Immediate Next-Bar Momentum Close (>= 0.5x ATR body) past MSS level -> 3) Volume >= 1.05x avg continuation.',
  },
};

export interface StrategySignal {
  side: 'LONG' | 'SHORT';
  entry: number;
  sl: number;
  tp: number;
  reason: string;
}

function getHTFBucketSec(tf: Timeframe): number {
  const map: Record<Timeframe, number> = {
    '1m': 3600,
    '5m': 14400,
    '15m': 14400,
    '30m': 14400,
    '1h': 86400,
    '4h': 86400,
    '1d': 604800,
    '1w': 2592000,
    '1M': 2592000,
  };
  return map[tf] || 14400;
}

function avgVolumeAt(bars: OHLCBar[], idx: number, len = 20): number {
  let sum = 0;
  let count = 0;
  for (let i = Math.max(0, idx - len); i < idx; i++) {
    sum += bars[i].volume || 1;
    count++;
  }
  return count ? sum / count : 1;
}

function avgRangeBaselineAt(bars: OHLCBar[], idx: number, len = 40): number {
  let sum = 0;
  let count = 0;
  for (let i = Math.max(1, idx - len); i < idx; i++) {
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close)
    );
    sum += tr;
    count++;
  }
  return count ? sum / count : 0;
}

function isBullRejection(b: OHLCBar, prev: OHLCBar): boolean {
  const body = Math.abs(b.close - b.open);
  const lowWick = Math.min(b.open, b.close) - b.low;
  return (
    (b.close > b.open && b.close > prev.high && b.open <= prev.close) ||
    (b.close > b.open && lowWick >= Math.max(body * 1.35, 0.0001))
  );
}

function isBearRejection(b: OHLCBar, prev: OHLCBar): boolean {
  const body = Math.abs(b.close - b.open);
  const upWick = b.high - Math.max(b.open, b.close);
  return (
    (b.close < b.open && b.close < prev.low && b.open >= prev.close) ||
    (b.close < b.open && upWick >= Math.max(body * 1.35, 0.0001))
  );
}

function fastEMAValueAt(bars: OHLCBar[], endIdx: number, period: number): number | null {
  const startIdx = Math.max(0, endIdx - period * 3);
  if (endIdx - startIdx + 1 < period) return null;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = startIdx; i < startIdx + period; i++) sum += bars[i].close;
  let ema = sum / period;
  for (let i = startIdx + period; i <= endIdx; i++) {
    ema = bars[i].close * k + ema * (1 - k);
  }
  return ema;
}

function fastRSIAt(bars: OHLCBar[], endIdx: number, period: number): { cur: number; prev: number } | null {
  const lookback = period * 3;
  const start = Math.max(1, endIdx - lookback);
  if (endIdx - start < period + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = start; i < start + period; i++) {
    const d = bars[i].close - bars[i - 1].close;
    if (d >= 0) gains += d;
    else losses -= d;
  }
  gains /= period;
  losses /= period;
  let prevRsi = losses === 0 ? 100 : 100 - 100 / (1 + gains / losses);
  let curRsi = prevRsi;

  for (let i = start + period; i <= endIdx; i++) {
    prevRsi = curRsi;
    const d = bars[i].close - bars[i - 1].close;
    gains = (gains * (period - 1) + (d > 0 ? d : 0)) / period;
    losses = (losses * (period - 1) + (d < 0 ? -d : 0)) / period;
    curRsi = losses === 0 ? 100 : 100 - 100 / (1 + gains / losses);
  }
  return { cur: curRsi, prev: prevRsi };
}

function getCRTLevels(
  bars: OHLCBar[],
  idx: number,
  activeTF: Timeframe,
  crtMode: 'htf' | 'bars',
  crtBars: number
): { hi: number; lo: number } | null {
  if (crtMode === 'bars') {
    const n = Math.max(6, crtBars || 24);
    if (idx < n + 2) return null;
    const end = idx - (idx % n);
    const start = end - n;
    if (start < 0 || end <= start) return null;
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = start; i < end; i++) {
      if (bars[i].high > hi) hi = bars[i].high;
      if (bars[i].low < lo) lo = bars[i].low;
    }
    return hi > -Infinity ? { hi, lo } : null;
  }

  const htf = getHTFBucketSec(activeTF);
  const curB = Math.floor(bars[idx].time / htf) * htf;
  const prevB = curB - htf;
  let hi = -Infinity;
  let lo = Infinity;
  let found = false;

  for (let i = idx - 1; i >= Math.max(0, idx - 350); i--) {
    const bkt = Math.floor(bars[i].time / htf) * htf;
    if (bkt === prevB) {
      if (bars[i].high > hi) hi = bars[i].high;
      if (bars[i].low < lo) lo = bars[i].low;
      found = true;
    } else if (bkt < prevB && found) {
      break;
    }
  }
  return found ? { hi, lo } : null;
}

function getSRLevels(bars: OHLCBar[], idx: number, pivot: number): { res: number[]; sup: number[] } {
  const p = Math.max(3, pivot || 7);
  const start = Math.max(p, idx - 120);
  const res: number[] = [];
  const sup: number[] = [];

  for (let i = start; i <= idx - p; i++) {
    let isH = true;
    let isL = true;
    for (let k = 1; k <= p; k++) {
      if (bars[i].high <= bars[i - k].high || bars[i].high <= bars[i + k].high) {
        isH = false;
        if (!isL) break;
      }
      if (bars[i].low >= bars[i - k].low || bars[i].low >= bars[i + k].low) {
        isL = false;
        if (!isH) break;
      }
    }
    if (isH) res.push(bars[i].high);
    if (isL) sup.push(bars[i].low);
  }
  return { res: res.slice(-2), sup: sup.slice(-2) };
}

function getSwingExtremes(
  bars: OHLCBar[],
  idx: number,
  lookback: number
): { swingHi: number; swingLo: number; oppHigh: number; oppLow: number } | null {
  const lb = Math.max(8, lookback || 18);
  if (idx < lb + 4) return null;
  let swingHi = -Infinity;
  let swingLo = Infinity;
  for (let i = idx - lb - 2; i < idx - 2; i++) {
    if (bars[i].high > swingHi) swingHi = bars[i].high;
    if (bars[i].low < swingLo) swingLo = bars[i].low;
  }
  let oppHigh = swingHi;
  let oppLow = swingLo;
  for (let i = Math.max(0, idx - lb * 2); i < idx - lb; i++) {
    if (bars[i].high > oppHigh) oppHigh = bars[i].high;
    if (bars[i].low < oppLow) oppLow = bars[i].low;
  }
  return swingHi > -Infinity && swingLo < Infinity
    ? { swingHi, swingLo, oppHigh, oppLow }
    : null;
}

export function calcRiskSizedUnits(
  cashEquity: number,
  entryPx: number,
  slPx: number,
  riskPct: number,
  mult: number
): number {
  const effMult = Math.max(0.01, mult || 1);
  const stopDist = Math.abs(entryPx - slPx);
  if (stopDist <= 0) return 1;
  const rawUnits = (Math.max(1, cashEquity) * (riskPct / 100)) / (stopDist * effMult);
  const maxNotionalUnits = (Math.max(100, cashEquity) * 50) / (Math.max(1, entryPx) * effMult);
  return Math.max(0.01, +Math.min(rawUnits, maxNotionalUnits).toFixed(2));
}

export function resolveStrategyUnits(
  cashEquity: number,
  entryPx: number,
  slPx: number,
  strategyParams: StrategyParams,
  mult: number
): number {
  if (strategyParams.sizingMode === 'lots') {
    const raw = Number(strategyParams.fixedLots);
    const clamped = Number.isFinite(raw) ? Math.min(1000, Math.max(0.01, raw)) : 1;
    return +clamped.toFixed(2);
  }
  return calcRiskSizedUnits(cashEquity, entryPx, slPx, strategyParams.riskPct, mult);
}

export function evaluateStrategyBar(params: {
  bars: OHLCBar[];
  idx: number;
  activeTF: Timeframe;
  strategyParams: StrategyParams;
  pendingICT: PendingICTSetup | null;
  pendingMSS?: PendingMSSSetup | null;
  dayTradeCount: number;
  drawOverlays: boolean;
}): {
  signal: StrategySignal | null;
  nextPendingICT: PendingICTSetup | null;
  nextPendingMSS: PendingMSSSetup | null;
  overlays: StrategyOverlayLine[] | null;
} {
  const {
    bars,
    idx,
    activeTF,
    strategyParams,
    pendingICT,
    pendingMSS = null,
    dayTradeCount,
    drawOverlays,
  } = params;

  if (idx < 60 || dayTradeCount >= strategyParams.maxDayTrades) {
    return {
      signal: null,
      nextPendingICT: pendingICT,
      nextPendingMSS: pendingMSS,
      overlays: null,
    };
  }

  const bar = bars[idx];
  const prev = bars[idx - 1];
  const atr = calcATRAt(bars, idx, 14);
  const avgVol = avgVolumeAt(bars, idx, 20);
  const minRR = strategyParams.minRR || 2.0;

  let setup: StrategySignal | null = null;
  let nextPending = pendingICT;
  let nextMSS = pendingMSS;
  let overlays: StrategyOverlayLine[] | null = null;

  if (strategyParams.strategy === 'ict') {
    const lb = strategyParams.ictLookback || 24;
    const hr = new Date(bar.time * 1000).getUTCHours();
    const inKZ = !strategyParams.ictKillzone || (hr >= 7 && hr < 10) || (hr >= 13 && hr < 16);

    if (nextPending && idx <= nextPending.expiresIdx) {
      if (
        nextPending.side === 'LONG' &&
        bar.low <= nextPending.fvgTop &&
        bar.close > nextPending.fvgBot &&
        bar.close >= bar.open
      ) {
        setup = {
          side: 'LONG',
          entry: bar.close,
          sl: nextPending.sl,
          tp: nextPending.tp,
          reason: 'ICT Sweep+MSS+FVG Retest',
        };
        nextPending = null;
      } else if (
        nextPending.side === 'SHORT' &&
        bar.high >= nextPending.fvgBot &&
        bar.close < nextPending.fvgTop &&
        bar.close <= bar.open
      ) {
        setup = {
          side: 'SHORT',
          entry: bar.close,
          sl: nextPending.sl,
          tp: nextPending.tp,
          reason: 'ICT Sweep+MSS+FVG Retest',
        };
        nextPending = null;
      }
    } else if (nextPending && idx > nextPending.expiresIdx) {
      nextPending = null;
    }

    if (!setup && !nextPending && inKZ) {
      let bsl = -Infinity;
      let ssl = Infinity;
      for (let i = Math.max(0, idx - lb - 4); i < idx - 4; i++) {
        if (bars[i].high > bsl) bsl = bars[i].high;
        if (bars[i].low < ssl) ssl = bars[i].low;
      }

      let sweptLow = false;
      let sweptHigh = false;
      let minSweepLow = Infinity;
      let maxSweepHigh = -Infinity;
      for (let i = Math.max(0, idx - 4); i <= idx; i++) {
        if (bars[i].low < ssl && bars[i].close > ssl) sweptLow = true;
        if (bars[i].high > bsl && bars[i].close < bsl) sweptHigh = true;
        if (bars[i].low < minSweepLow) minSweepLow = bars[i].low;
        if (bars[i].high > maxSweepHigh) maxSweepHigh = bars[i].high;
      }

      const body = Math.abs(bar.close - bar.open);
      const bullFVG =
        bar.low > bars[idx - 2].high &&
        bar.close > bar.open &&
        body > 0.6 * atr &&
        bar.close > bars[idx - 2].high;
      const bearFVG =
        bar.high < bars[idx - 2].low &&
        bar.close < bar.open &&
        body > 0.6 * atr &&
        bar.close < bars[idx - 2].low;

      if (sweptLow && bullFVG) {
        nextPending = {
          side: 'LONG',
          fvgTop: bar.low,
          fvgBot: bars[idx - 2].high,
          sl: minSweepLow - 0.35 * atr,
          tp: bsl,
          expiresIdx: idx + 8,
        };
      } else if (sweptHigh && bearFVG) {
        nextPending = {
          side: 'SHORT',
          fvgTop: bars[idx - 2].low,
          fvgBot: bar.high,
          sl: maxSweepHigh + 0.35 * atr,
          tp: ssl,
          expiresIdx: idx + 8,
        };
      }
    }
  } else if (strategyParams.strategy === 'crt') {
    const crt = getCRTLevels(bars, idx, activeTF, strategyParams.crtMode, strategyParams.crtBars);
    if (crt) {
      if (drawOverlays) {
        overlays = [
          { price: crt.hi, color: '#ef4444', title: 'CRT High' },
          { price: crt.lo, color: '#10b981', title: 'CRT Low' },
        ];
      }
      const body = Math.abs(bar.close - bar.open);
      const volOK = (bar.volume || 1) >= 0.9 * avgVol;
      if (
        (bar.low < crt.lo || prev.low < crt.lo) &&
        bar.close > crt.lo &&
        bar.close > bar.open &&
        body > 0.45 * atr &&
        volOK
      ) {
        setup = {
          side: 'LONG',
          entry: bar.close,
          sl: Math.min(bar.low, prev.low) - 0.3 * atr,
          tp: crt.hi,
          reason: 'CRT Low Sweep + Vol',
        };
      } else if (
        (bar.high > crt.hi || prev.high > crt.hi) &&
        bar.close < crt.hi &&
        bar.close < bar.open &&
        body > 0.45 * atr &&
        volOK
      ) {
        setup = {
          side: 'SHORT',
          entry: bar.close,
          sl: Math.max(bar.high, prev.high) + 0.3 * atr,
          tp: crt.lo,
          reason: 'CRT High Sweep + Vol',
        };
      }
    }
  } else if (strategyParams.strategy === 'sr') {
    const bullCand = isBullRejection(bar, prev);
    const bearCand = isBearRejection(bar, prev);
    const volOK = (bar.volume || 1) >= 1.05 * avgVol;

    if (drawOverlays || (volOK && (bullCand || bearCand))) {
      const sr = getSRLevels(bars, idx, strategyParams.srPivot);
      const tol = (strategyParams.srTol || 0.18) / 100;
      if (drawOverlays) {
        overlays = [
          ...sr.res.map((r) => ({ price: r, color: '#ef4444', title: 'Res' })),
          ...sr.sup.map((s) => ({ price: s, color: '#10b981', title: 'Sup' })),
        ];
      }

      if (volOK && (bullCand || bearCand)) {
        const rsiRes = fastRSIAt(bars, idx, 14);
        const rsiVal = rsiRes ? rsiRes.cur : 50;
        const nearSup = sr.sup.find((s) => bar.low <= s * (1 + tol) && bar.close > s);
        const nearRes = sr.res.find((r) => bar.high >= r * (1 - tol) && bar.close < r);

        if (nearSup && bullCand && rsiVal < 55) {
          const sl = Math.min(bar.low, prev.low) - 0.35 * atr;
          setup = {
            side: 'LONG',
            entry: bar.close,
            sl,
            tp: sr.res.length ? Math.max(...sr.res) : bar.close + (bar.close - sl) * minRR,
            reason: 'S&R Bounce + Pin/Eng + Vol',
          };
        } else if (nearRes && bearCand && rsiVal > 45) {
          const sl = Math.max(bar.high, prev.high) + 0.35 * atr;
          setup = {
            side: 'SHORT',
            entry: bar.close,
            sl,
            tp: sr.sup.length ? Math.min(...sr.sup) : bar.close - (sl - bar.close) * minRR,
            reason: 'S&R Reject + Pin/Eng + Vol',
          };
        }
      }
    }
  } else if (strategyParams.strategy === 'session') {
    const hr = new Date(bar.time * 1000).getUTCHours();
    const min = new Date(bar.time * 1000).getUTCMinutes();
    if ((hr === 7 || hr === 13) && min <= 15) {
      let hi = -Infinity;
      let lo = Infinity;
      for (let i = Math.max(0, idx - 10); i < idx - 1; i++) {
        if (bars[i].high > hi) hi = bars[i].high;
        if (bars[i].low < lo) lo = bars[i].low;
      }
      if (hi - lo < 2.6 * atr && (bar.volume || 1) >= 1.15 * avgVol) {
        if (bar.close > hi && bar.open <= hi) {
          const sl = lo - 0.25 * atr;
          setup = {
            side: 'LONG',
            entry: bar.close,
            sl,
            tp: bar.close + (bar.close - sl) * minRR,
            reason: 'Session Range Break + Vol',
          };
        } else if (bar.close < lo && bar.open >= lo) {
          const sl = hi + 0.25 * atr;
          setup = {
            side: 'SHORT',
            entry: bar.close,
            sl,
            tp: bar.close - (sl - bar.close) * minRR,
            reason: 'Session Range Break + Vol',
          };
        }
      }
    }
  } else if (strategyParams.strategy === 'mss_retest') {
    const lb = strategyParams.mssLookback || 18;
    const win = Math.max(3, strategyParams.mssConfirmBars || 8);
    const swings = getSwingExtremes(bars, idx, lb);

    if (drawOverlays && swings) {
      overlays = [
        { price: swings.swingHi, color: '#f59e0b', title: 'Swing Hi' },
        { price: swings.swingLo, color: '#06b6d4', title: 'Swing Lo' },
      ];
    }

    if (nextMSS && nextMSS.kind === 'retest' && idx <= nextMSS.expiresIdx) {
      if (drawOverlays) {
        overlays = [
          {
            price: nextMSS.swingLevel,
            color: nextMSS.side === 'LONG' ? '#10b981' : '#ef4444',
            title: 'MSS Retest Zone',
          },
        ];
      }
      const volOK = (bar.volume || 1) >= 0.9 * avgVol;
      if (
        nextMSS.side === 'LONG' &&
        bar.low <= nextMSS.zoneTop &&
        bar.close > nextMSS.zoneBot - 0.25 * atr &&
        isBullRejection(bar, prev) &&
        volOK
      ) {
        const sl = Math.min(nextMSS.sl, Math.min(bar.low, prev.low) - 0.25 * atr);
        const risk = Math.max(atr * 0.4, bar.close - sl);
        setup = {
          side: 'LONG',
          entry: bar.close,
          sl,
          tp: Math.max(nextMSS.tp, bar.close + risk * minRR),
          reason: 'MSS Retest + Rejection',
        };
        nextMSS = null;
      } else if (
        nextMSS.side === 'SHORT' &&
        bar.high >= nextMSS.zoneBot &&
        bar.close < nextMSS.zoneTop + 0.25 * atr &&
        isBearRejection(bar, prev) &&
        volOK
      ) {
        const sl = Math.max(nextMSS.sl, Math.max(bar.high, prev.high) + 0.25 * atr);
        const risk = Math.max(atr * 0.4, sl - bar.close);
        setup = {
          side: 'SHORT',
          entry: bar.close,
          sl,
          tp: Math.min(nextMSS.tp, bar.close - risk * minRR),
          reason: 'MSS Retest + Rejection',
        };
        nextMSS = null;
      }
    } else if (nextMSS && idx > nextMSS.expiresIdx) {
      nextMSS = null;
    }

    if (!setup && !nextMSS && swings) {
      const body = Math.abs(bar.close - bar.open);
      if (bar.close > swings.swingHi && prev.close <= swings.swingHi && body >= 0.45 * atr) {
        const sl = swings.swingLo - 0.3 * atr;
        const risk = Math.max(atr * 0.5, bar.close - sl);
        nextMSS = {
          kind: 'retest',
          side: 'LONG',
          swingLevel: swings.swingHi,
          zoneTop: Math.max(swings.swingHi, (bar.open + bar.close) * 0.5),
          zoneBot: Math.min(swings.swingHi, bar.open) - 0.15 * atr,
          sl,
          tp: Math.max(swings.oppHigh, bar.close + risk * minRR),
          expiresIdx: idx + win,
        };
      } else if (bar.close < swings.swingLo && prev.close >= swings.swingLo && body >= 0.45 * atr) {
        const sl = swings.swingHi + 0.3 * atr;
        const risk = Math.max(atr * 0.5, sl - bar.close);
        nextMSS = {
          kind: 'retest',
          side: 'SHORT',
          swingLevel: swings.swingLo,
          zoneTop: Math.max(swings.swingLo, bar.open) + 0.15 * atr,
          zoneBot: Math.min(swings.swingLo, (bar.open + bar.close) * 0.5),
          sl,
          tp: Math.min(swings.oppLow, bar.close - risk * minRR),
          expiresIdx: idx + win,
        };
      }
    }
  } else if (strategyParams.strategy === 'mss_momentum') {
    const lb = strategyParams.mssLookback || 18;
    const swings = getSwingExtremes(bars, idx, lb);

    if (drawOverlays && swings) {
      overlays = [
        { price: swings.swingHi, color: '#f59e0b', title: 'Swing Hi' },
        { price: swings.swingLo, color: '#06b6d4', title: 'Swing Lo' },
      ];
    }

    if (nextMSS && nextMSS.kind === 'momentum' && idx <= nextMSS.expiresIdx) {
      const body = Math.abs(bar.close - bar.open);
      const volOK = (bar.volume || 1) >= 1.05 * avgVol;
      if (
        nextMSS.side === 'LONG' &&
        bar.close > bar.open &&
        bar.close > nextMSS.swingLevel &&
        bar.close > prev.close &&
        body >= 0.5 * atr &&
        volOK
      ) {
        const sl = Math.max(nextMSS.sl, Math.min(bar.low, prev.low) - 0.45 * atr);
        const risk = Math.max(atr * 0.45, bar.close - sl);
        setup = {
          side: 'LONG',
          entry: bar.close,
          sl,
          tp: bar.close + risk * minRR,
          reason: 'MSS Next-Bar Momentum Close',
        };
        nextMSS = null;
      } else if (
        nextMSS.side === 'SHORT' &&
        bar.close < bar.open &&
        bar.close < nextMSS.swingLevel &&
        bar.close < prev.close &&
        body >= 0.5 * atr &&
        volOK
      ) {
        const sl = Math.min(nextMSS.sl, Math.max(bar.high, prev.high) + 0.45 * atr);
        const risk = Math.max(atr * 0.45, sl - bar.close);
        setup = {
          side: 'SHORT',
          entry: bar.close,
          sl,
          tp: bar.close - risk * minRR,
          reason: 'MSS Next-Bar Momentum Close',
        };
        nextMSS = null;
      }
    } else if (nextMSS && idx > nextMSS.expiresIdx) {
      nextMSS = null;
    }

    if (!setup && !nextMSS && swings) {
      const body = Math.abs(bar.close - bar.open);
      if (bar.close > swings.swingHi && prev.close <= swings.swingHi && body >= 0.4 * atr) {
        const sl = Math.min(swings.swingLo, bar.low) - 0.3 * atr;
        nextMSS = {
          kind: 'momentum',
          side: 'LONG',
          swingLevel: swings.swingHi,
          zoneTop: bar.close,
          zoneBot: swings.swingHi,
          sl,
          tp: bar.close + Math.max(atr * 0.5, bar.close - sl) * minRR,
          expiresIdx: idx + 2,
        };
      } else if (bar.close < swings.swingLo && prev.close >= swings.swingLo && body >= 0.4 * atr) {
        const sl = Math.max(swings.swingHi, bar.high) + 0.3 * atr;
        nextMSS = {
          kind: 'momentum',
          side: 'SHORT',
          swingLevel: swings.swingLo,
          zoneTop: swings.swingLo,
          zoneBot: bar.close,
          sl,
          tp: bar.close - Math.max(atr * 0.5, sl - bar.close) * minRR,
          expiresIdx: idx + 2,
        };
      }
    }
  }

  // Direction Filter
  if (setup) {
    if (strategyParams.direction === 'long' && setup.side === 'SHORT') setup = null;
    else if (strategyParams.direction === 'short' && setup.side === 'LONG') setup = null;
  }

  // ATR Volatility Regime Guard: skip dead chop & abnormal news spikes
  if (setup && strategyParams.atrRegimeGuard) {
    const baseAtr = avgRangeBaselineAt(bars, idx, 40);
    const barRange = bar.high - bar.low;
    if ((baseAtr > 0 && atr < 0.45 * baseAtr) || (atr > 0 && barRange > 2.8 * atr)) {
      setup = null;
    }
  }

  // HTF Bias Alignment Filter: align entries with macro EMA trend
  if (setup && strategyParams.htfBiasFilter) {
    const fastMacro = fastEMAValueAt(bars, idx, 100) ?? fastEMAValueAt(bars, idx, 50);
    const slowMacro = fastEMAValueAt(bars, idx, 200) ?? fastEMAValueAt(bars, idx, 100);
    if (fastMacro !== null && slowMacro !== null) {
      const bullBias = fastMacro > slowMacro && bar.close > slowMacro;
      const bearBias = fastMacro < slowMacro && bar.close < slowMacro;
      if (setup.side === 'LONG' && !bullBias) setup = null;
      else if (setup.side === 'SHORT' && !bearBias) setup = null;
    }
  }

  // Minimum R:R Filter
  if (setup) {
    const riskDist = Math.abs(setup.entry - setup.sl);
    const rewardDist = setup.side === 'LONG' ? setup.tp - setup.entry : setup.entry - setup.tp;
    if (riskDist <= 0 || rewardDist / riskDist < minRR) {
      setup = null;
    }
  }

  return {
    signal: setup,
    nextPendingICT: nextPending,
    nextPendingMSS: nextMSS,
    overlays,
  };
}

export { getFPTradingDayKey };
