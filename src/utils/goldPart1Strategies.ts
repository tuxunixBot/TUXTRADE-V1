import type { Timeframe } from '../types/trading';
import { isMinutesInSession, roundToTick, type VPCandle, type VPZonesSRSettings } from './vpZonesSR';

export type GoldPart1StrategyId =
  | 'gold_asian_sweep'
  | 'gold_trend_breakout'
  | 'gold_vol_pullback'
  | 'gold_overnight_drift';

export const GOLD_PART1_STRATEGY_IDS: ReadonlySet<string> = new Set<GoldPart1StrategyId>([
  'gold_asian_sweep',
  'gold_trend_breakout',
  'gold_vol_pullback',
  'gold_overnight_drift',
]);

export function isGoldPart1StrategyId(id: string): id is GoldPart1StrategyId {
  return GOLD_PART1_STRATEGY_IDS.has(id);
}

export interface GoldPart1Signal {
  side: 'LONG' | 'SHORT';
  stopPrice: number;
  targetPrice: number;
  trailAtrMult?: number;
  noFixedTp?: boolean;
  reason: string;
}

export interface GoldPart1StepOutput {
  signal: GoldPart1Signal | null;
  closeOpenReason: string | null;
  trailingStopCand: number | null;
  atr: number | null;
  rvol: number;
}

function getUtcDayAndMinutes(unixSec: number): { utcDayInt: number; minutesOfDay: number } {
  const secInDay = ((unixSec % 86400) + 86400) % 86400;
  return {
    utcDayInt: Math.floor(unixSec / 86400),
    minutesOfDay: (secInDay / 60) | 0,
  };
}

/**
 * Causal, non-repainting, O(1)-memory engine for the 4 Part 1 Quantitative Gold Strategies.
 * Evaluates strictly at closed bar `i` using past/current closed data only (next-bar-open execution).
 */
export class GoldPart1Engine {
  private barCount = 0;
  private prevBar: VPCandle | null = null;

  // Incremental EMAs
  private ema21: number | null = null;
  private ema50: number | null = null;
  private ema200: number | null = null;

  // Incremental ATR(14) & ADX/DMI(14)
  private atr14: number | null = null;
  private dmiTr: number | null = null;
  private dmiPlusDM: number | null = null;
  private dmiMinusDM: number | null = null;
  private adx14: number | null = null;
  private plusDI = 0;
  private minusDI = 0;

  // Incremental MACD(12, 26, 9)
  private macdFast: number | null = null;
  private macdSlow: number | null = null;
  private macdSignal: number | null = null;
  private macdHist = 0;

  // Rolling Volume SMA(20)
  private readonly volRing: number[] = [];
  private volSum = 0;

  // Rolling Donchian & Chandelier windows
  private readonly hiRing: number[] = [];
  private readonly loRing: number[] = [];

  // Cumulative UTC-day VWAP (used for Overnight Drift)
  private vwapDayInt = Number.MIN_SAFE_INTEGER;
  private vwapPVSum = 0;
  private vwapVolSum = 0;

  // Strategy 1: Asian Range Sweep State
  private asiaDayInt = Number.MIN_SAFE_INTEGER;
  private asiaHi: number | null = null;
  private asiaLo: number | null = null;
  private asiaBars = 0;
  private asiaTradedToday = false;
  private prevInAsia = false;

  // Strategy 3: Volatility Expansion Pullback State Machine
  private pullDir: 'LONG' | 'SHORT' | null = null;
  private pullCount = 0;
  private pullTriggerLevel = 0;
  private pullStopExtreme = 0;

  // Strategy 4: Overnight Drift session tracker
  private driftSessionDay = Number.MIN_SAFE_INTEGER;
  private driftTradedWindow = false;

  constructor(
    private readonly strategyId: GoldPart1StrategyId,
    private readonly timeframe: Timeframe
  ) {}

  stepBar(
    bar: VPCandle,
    openPosSide: 'LONG' | 'SHORT' | null,
    settings: VPZonesSRSettings
  ): GoldPart1StepOutput {
    const idx = this.barCount;
    this.barCount += 1;
    const prev = this.prevBar;

    // 1. True Range & ATR(14)
    const tr = prev
      ? Math.max(
          bar.high - bar.low,
          Math.abs(bar.high - prev.close),
          Math.abs(bar.low - prev.close)
        )
      : bar.high - bar.low;
    this.atr14 = this.atr14 === null ? tr : (13 * this.atr14 + tr) / 14;
    const atr = Math.max(settings.tickSize * 4, this.atr14);

    // 2. EMAs (21, 50, 200)
    const k21 = 2 / 22;
    const k50 = 2 / 51;
    const k200 = 2 / 201;
    this.ema21 = this.ema21 === null ? bar.close : k21 * bar.close + (1 - k21) * this.ema21;
    this.ema50 = this.ema50 === null ? bar.close : k50 * bar.close + (1 - k50) * this.ema50;
    this.ema200 = this.ema200 === null ? bar.close : k200 * bar.close + (1 - k200) * this.ema200;

    // 3. DMI / ADX(14)
    if (prev) {
      const upMove = bar.high - prev.high;
      const downMove = prev.low - bar.low;
      const pDM = upMove > downMove && upMove > 0 ? upMove : 0;
      const mDM = downMove > upMove && downMove > 0 ? downMove : 0;
      this.dmiTr = this.dmiTr === null ? tr : (13 * this.dmiTr + tr) / 14;
      this.dmiPlusDM = this.dmiPlusDM === null ? pDM : (13 * this.dmiPlusDM + pDM) / 14;
      this.dmiMinusDM = this.dmiMinusDM === null ? mDM : (13 * this.dmiMinusDM + mDM) / 14;
      this.plusDI = this.dmiTr > 0 ? (100 * this.dmiPlusDM) / this.dmiTr : 0;
      this.minusDI = this.dmiTr > 0 ? (100 * this.dmiMinusDM) / this.dmiTr : 0;
      const diSum = this.plusDI + this.minusDI;
      const dx = diSum > 0 ? (100 * Math.abs(this.plusDI - this.minusDI)) / diSum : 0;
      this.adx14 = this.adx14 === null ? dx : (13 * this.adx14 + dx) / 14;
    }

    // 4. MACD(12, 26, 9)
    const kf = 2 / 13;
    const ks = 2 / 27;
    const ksig = 2 / 10;
    this.macdFast = this.macdFast === null ? bar.close : kf * bar.close + (1 - kf) * this.macdFast;
    this.macdSlow = this.macdSlow === null ? bar.close : ks * bar.close + (1 - ks) * this.macdSlow;
    const macdLine = this.macdFast - this.macdSlow;
    this.macdSignal =
      this.macdSignal === null ? macdLine : ksig * macdLine + (1 - ksig) * this.macdSignal;
    this.macdHist = macdLine - this.macdSignal;

    // 5. Rolling Volume SMA(20)
    const vNow = Math.max(0, bar.volume);
    this.volRing.push(vNow);
    this.volSum += vNow;
    if (this.volRing.length > 20) {
      this.volSum -= this.volRing.shift()!;
    }
    const volAvg = this.volRing.length > 0 ? this.volSum / this.volRing.length : vNow;
    const rvol = volAvg > 0 ? vNow / volAvg : 1;

    // Capture prior 20-bar Donchian High/Low BEFORE pushing current bar (strictly non-repainting [1])
    const prevDonchianReady = this.hiRing.length >= 20 && this.loRing.length >= 20;
    const prevHi20 = prevDonchianReady ? Math.max(...this.hiRing) : null;
    const prevLo20 = prevDonchianReady ? Math.min(...this.loRing) : null;

    this.hiRing.push(bar.high);
    this.loRing.push(bar.low);
    if (this.hiRing.length > 20) this.hiRing.shift();
    if (this.loRing.length > 20) this.loRing.shift();

    // 6. UTC Clock & VWAP
    const { utcDayInt, minutesOfDay } = getUtcDayAndMinutes(bar.time);
    if (utcDayInt !== this.vwapDayInt) {
      this.vwapDayInt = utcDayInt;
      this.vwapPVSum = 0;
      this.vwapVolSum = 0;
    }
    const hlc3 = (bar.high + bar.low + bar.close) / 3;
    const vWeight = Math.max(1, vNow);
    this.vwapPVSum += hlc3 * vWeight;
    this.vwapVolSum += vWeight;
    const vwap = this.vwapVolSum > 0 ? this.vwapPVSum / this.vwapVolSum : hlc3;

    // Reset Asian Sweep tracker if new UTC day
    if (utcDayInt !== this.asiaDayInt) {
      this.asiaDayInt = utcDayInt;
      this.asiaHi = null;
      this.asiaLo = null;
      this.asiaBars = 0;
      this.asiaTradedToday = false;
    }

    const inAsia = isMinutesInSession(minutesOfDay, '0000-0700');
    if (inAsia) {
      if (!this.prevInAsia || this.asiaHi === null || this.asiaLo === null) {
        this.asiaHi = bar.high;
        this.asiaLo = bar.low;
        this.asiaBars = 1;
      } else {
        this.asiaHi = Math.max(this.asiaHi, bar.high);
        this.asiaLo = Math.min(this.asiaLo, bar.low);
        this.asiaBars += 1;
      }
    }
    this.prevInAsia = inAsia;

    // Overnight Drift day key shifts at 22:00 UTC so 22:00..07:00 belongs to one night session
    const driftKey = minutesOfDay >= 22 * 60 ? utcDayInt + 1 : utcDayInt;
    if (driftKey !== this.driftSessionDay) {
      this.driftSessionDay = driftKey;
      this.driftTradedWindow = false;
    }

    this.prevBar = bar;

    // Compute Strategy-Specific Trailing Stops & Exits for Open Positions
    let closeOpenReason: string | null = null;
    let trailingStopCand: number | null = null;

    if (openPosSide && this.strategyId === 'gold_trend_breakout') {
      // 10-bar Chandelier / 3.0x ATR trailing stop
      const look10Hi = Math.max(...this.hiRing.slice(-10));
      const look10Lo = Math.min(...this.loRing.slice(-10));
      trailingStopCand = roundToTick(
        openPosSide === 'LONG' ? look10Hi - 3.0 * atr : look10Lo + 3.0 * atr,
        settings.tickSize
      );
    } else if (openPosSide && this.strategyId === 'gold_overnight_drift') {
      trailingStopCand = roundToTick(
        openPosSide === 'LONG' ? bar.close - 1.8 * atr : bar.close + 1.8 * atr,
        settings.tickSize
      );
      if (isMinutesInSession(minutesOfDay, '1300-1430') && this.timeframe !== '1d') {
        closeOpenReason = 'Pre-NY Session Drift Exit';
      }
    }

    // Do not emit new entry signals during initial warmup or while in an open trade
    if (idx < 35 || openPosSide !== null) {
      if (openPosSide !== null) {
        this.pullDir = null;
        this.pullCount = 0;
      }
      return {
        signal: null,
        closeOpenReason,
        trailingStopCand,
        atr,
        rvol,
      };
    }

    const rrMult = Math.max(1.2, settings.rr || 2.0);
    const tick = Math.max(0.0001, settings.tickSize);
    const adx = this.adx14 ?? 0;

    // =========================================================================
    // 1. London / NY Asian-Range Liquidity Sweep ("Judas Swing")
    // =========================================================================
    if (this.strategyId === 'gold_asian_sweep') {
      const inKillzone =
        this.timeframe === '1d' ? true : isMinutesInSession(minutesOfDay, '0700-1630');
      const minAsiaBars =
        this.timeframe === '4h' || this.timeframe === '1d' ? 1 : this.timeframe === '1h' ? 3 : 6;
      const asiaReady =
        !inAsia &&
        this.asiaHi !== null &&
        this.asiaLo !== null &&
        this.asiaHi > this.asiaLo &&
        this.asiaBars >= minAsiaBars;

      if (inKillzone && asiaReady && !this.asiaTradedToday) {
        const range = Math.max(bar.high - bar.low, tick);
        const upperWick = bar.high - Math.max(bar.open, bar.close);
        const lowerWick = Math.min(bar.open, bar.close) - bar.low;
        const volOk = vNow === 0 || rvol >= 1.02;

        // Bullish sweep below Asia Low -> reclaims inside Asia range
        const bullSweep =
          bar.low < this.asiaLo! - 0.04 * atr &&
          bar.close > this.asiaLo! &&
          bar.close > bar.open &&
          lowerWick >= range * 0.25 &&
          volOk;

        // Bearish sweep above Asia High -> reclaims inside Asia range
        const bearSweep =
          bar.high > this.asiaHi! + 0.04 * atr &&
          bar.close < this.asiaHi! &&
          bar.close < bar.open &&
          upperWick >= range * 0.25 &&
          volOk;

        if (bullSweep) {
          const sl = roundToTick(bar.low - 0.35 * atr, tick);
          const risk = bar.close - sl;
          if (risk >= tick * 2) {
            const targetRR = Math.max(rrMult, 2.5);
            const tp = roundToTick(Math.max(this.asiaHi!, bar.close + targetRR * risk), tick);
            this.asiaTradedToday = true;
            return {
              signal: {
                side: 'LONG',
                stopPrice: sl,
                targetPrice: tp,
                reason: 'Asian Low Judas Sweep',
              },
              closeOpenReason: null,
              trailingStopCand: null,
              atr,
              rvol,
            };
          }
        }

        if (bearSweep) {
          const sl = roundToTick(bar.high + 0.35 * atr, tick);
          const risk = sl - bar.close;
          if (risk >= tick * 2) {
            const targetRR = Math.max(rrMult, 2.5);
            const tp = roundToTick(Math.min(this.asiaLo!, bar.close - targetRR * risk), tick);
            this.asiaTradedToday = true;
            return {
              signal: {
                side: 'SHORT',
                stopPrice: sl,
                targetPrice: tp,
                reason: 'Asian High Judas Sweep',
              },
              closeOpenReason: null,
              trailingStopCand: null,
              atr,
              rvol,
            };
          }
        }
      }

      return { signal: null, closeOpenReason: null, trailingStopCand: null, atr, rvol };
    }

    // =========================================================================
    // 2. Multi-Filter Trend Breakout (Donchian + EMA50/200 + ADX + 3.0x ATR Trail)
    // =========================================================================
    if (this.strategyId === 'gold_trend_breakout') {
      if (idx >= 55 && prevHi20 !== null && prevLo20 !== null && this.ema50 !== null && this.ema200 !== null) {
        const bullRegime =
          this.ema50 > this.ema200 &&
          bar.close > this.ema50 &&
          adx >= 18 &&
          this.plusDI > this.minusDI &&
          this.macdHist > 0;
        const bearRegime =
          this.ema50 < this.ema200 &&
          bar.close < this.ema50 &&
          adx >= 18 &&
          this.minusDI > this.plusDI &&
          this.macdHist < 0;

        if (bullRegime && bar.close > prevHi20) {
          const sl = roundToTick(bar.close - 3.0 * atr, tick);
          const risk = bar.close - sl;
          if (risk >= tick * 2) {
            return {
              signal: {
                side: 'LONG',
                stopPrice: sl,
                targetPrice: roundToTick(bar.close + Math.max(10, rrMult * 4) * risk, tick),
                trailAtrMult: 3.0,
                noFixedTp: true,
                reason: 'Donchian + ADX Trend Trail',
              },
              closeOpenReason: null,
              trailingStopCand: null,
              atr,
              rvol,
            };
          }
        }

        if (bearRegime && bar.close < prevLo20) {
          const sl = roundToTick(bar.close + 3.0 * atr, tick);
          const risk = sl - bar.close;
          if (risk >= tick * 2) {
            return {
              signal: {
                side: 'SHORT',
                stopPrice: sl,
                targetPrice: roundToTick(bar.close - Math.max(10, rrMult * 4) * risk, tick),
                trailAtrMult: 3.0,
                noFixedTp: true,
                reason: 'Donchian + ADX Trend Trail',
              },
              closeOpenReason: null,
              trailingStopCand: null,
              atr,
              rvol,
            };
          }
        }
      }

      return { signal: null, closeOpenReason: null, trailingStopCand: null, atr, rvol };
    }

    // =========================================================================
    // 3. Volatility-Expansion Pullback State Machine
    // =========================================================================
    if (this.strategyId === 'gold_vol_pullback') {
      if (this.ema21 !== null && this.ema50 !== null) {
        const bullImpulse =
          bar.close > this.ema21 &&
          this.ema21 > this.ema50 &&
          adx >= 18 &&
          tr > atr * 1.25 &&
          bar.close > bar.open;
        const bearImpulse =
          bar.close < this.ema21 &&
          this.ema21 < this.ema50 &&
          adx >= 18 &&
          tr > atr * 1.25 &&
          bar.close < bar.open;

        if (bullImpulse) {
          this.pullDir = 'LONG';
          this.pullCount = 0;
          this.pullTriggerLevel = bar.high;
          this.pullStopExtreme = bar.low;
        } else if (bearImpulse) {
          this.pullDir = 'SHORT';
          this.pullCount = 0;
          this.pullTriggerLevel = bar.low;
          this.pullStopExtreme = bar.high;
        } else if (this.pullDir === 'LONG') {
          if (bar.close < this.ema50) {
            this.pullDir = null;
            this.pullCount = 0;
          } else if (bar.close < bar.open && this.pullCount < 3) {
            this.pullCount += 1;
            this.pullTriggerLevel = bar.high;
            this.pullStopExtreme = Math.min(this.pullStopExtreme, bar.low);
          } else if (this.pullCount >= 1 && bar.close > this.pullTriggerLevel && bar.close > bar.open) {
            const rawSl = Math.min(this.pullStopExtreme - 0.35 * atr, bar.close - 1.4 * atr);
            const sl = roundToTick(rawSl, tick);
            const risk = bar.close - sl;
            this.pullDir = null;
            this.pullCount = 0;
            if (risk >= tick * 2) {
              const targetRR = Math.max(rrMult, 2.2);
              return {
                signal: {
                  side: 'LONG',
                  stopPrice: sl,
                  targetPrice: roundToTick(bar.close + targetRR * risk, tick),
                  reason: 'Vol Expansion Pullback',
                },
                closeOpenReason: null,
                trailingStopCand: null,
                atr,
                rvol,
              };
            }
          } else if (this.pullCount >= 3) {
            this.pullDir = null;
            this.pullCount = 0;
          }
        } else if (this.pullDir === 'SHORT') {
          if (bar.close > this.ema50) {
            this.pullDir = null;
            this.pullCount = 0;
          } else if (bar.close > bar.open && this.pullCount < 3) {
            this.pullCount += 1;
            this.pullTriggerLevel = bar.low;
            this.pullStopExtreme = Math.max(this.pullStopExtreme, bar.high);
          } else if (this.pullCount >= 1 && bar.close < this.pullTriggerLevel && bar.close < bar.open) {
            const rawSl = Math.max(this.pullStopExtreme + 0.35 * atr, bar.close + 1.4 * atr);
            const sl = roundToTick(rawSl, tick);
            const risk = sl - bar.close;
            this.pullDir = null;
            this.pullCount = 0;
            if (risk >= tick * 2) {
              const targetRR = Math.max(rrMult, 2.2);
              return {
                signal: {
                  side: 'SHORT',
                  stopPrice: sl,
                  targetPrice: roundToTick(bar.close - targetRR * risk, tick),
                  reason: 'Vol Expansion Pullback',
                },
                closeOpenReason: null,
                trailingStopCand: null,
                atr,
                rvol,
              };
            }
          } else if (this.pullCount >= 3) {
            this.pullDir = null;
            this.pullCount = 0;
          }
        }
      }

      return { signal: null, closeOpenReason: null, trailingStopCand: null, atr, rvol };
    }

    // =========================================================================
    // 4. Gold Overnight / Session Drift (Trend + Volatility Guard)
    // =========================================================================
    if (this.strategyId === 'gold_overnight_drift') {
      const inDriftWindow =
        this.timeframe === '1d' ? true : isMinutesInSession(minutesOfDay, '2200-0730');
      const volGuardOk = atr / Math.max(bar.close, 1) < 0.015;
      if (
        idx >= 55 &&
        inDriftWindow &&
        volGuardOk &&
        !this.driftTradedWindow &&
        this.ema50 !== null &&
        this.ema200 !== null
      ) {
        if (bar.close > this.ema200 && this.ema50 > this.ema200 && bar.close >= vwap && bar.close > bar.open) {
          const sl = roundToTick(bar.close - 1.8 * atr, tick);
          const risk = bar.close - sl;
          if (risk >= tick * 2) {
            this.driftTradedWindow = true;
            return {
              signal: {
                side: 'LONG',
                stopPrice: sl,
                targetPrice: roundToTick(bar.close + Math.max(rrMult, 2.4) * risk, tick),
                trailAtrMult: 1.8,
                reason: 'Overnight Session Drift Long',
              },
              closeOpenReason: null,
              trailingStopCand: null,
              atr,
              rvol,
            };
          }
        }

        if (bar.close < this.ema200 && this.ema50 < this.ema200 && bar.close <= vwap && bar.close < bar.open) {
          const sl = roundToTick(bar.close + 1.8 * atr, tick);
          const risk = sl - bar.close;
          if (risk >= tick * 2) {
            this.driftTradedWindow = true;
            return {
              signal: {
                side: 'SHORT',
                stopPrice: sl,
                targetPrice: roundToTick(bar.close - Math.max(rrMult, 2.4) * risk, tick),
                trailAtrMult: 1.8,
                reason: 'Overnight Session Drift Short',
              },
              closeOpenReason: null,
              trailingStopCand: null,
              atr,
              rvol,
            };
          }
        }
      }
    }

    return { signal: null, closeOpenReason: null, trailingStopCand: null, atr, rvol };
  }
}
