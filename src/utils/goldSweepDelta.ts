import {
  getNYDateTimeParts,
  getNYFastDayAndMinutes,
  isMinutesInParsedSession,
  parseSessionRangeMinutes,
  roundToTick,
  type VPCandle,
  type VPZonesSRSettings,
} from './vpZonesSR';

export interface GoldSweepDeltaSignal {
  side: 'LONG' | 'SHORT';
  stopPrice: number;
  targetPrice: number;
  reason: string;
}

export interface GoldSweepDeltaStepOutput {
  signal: GoldSweepDeltaSignal | null;
  pdh: number | null;
  pdl: number | null;
  asiaHigh: number | null;
  asiaLow: number | null;
  delta: number;
  cvd: number;
  inWindow: boolean;
}

/**
 * Causal, non-repainting, O(1)-memory engine implementing the uploaded
 * "TuxTrade Gold Sweep + Delta" Pine v6 strategy:
 * - Windows: 03:00-06:00 NY (London) and 08:20-11:00 NY (New York)
 * - Asia range: 18:00-03:00 NY (`onh`, `onl`), PDH/PDL from completed prior futures day
 * - 1-minute approximate delta (`close > open ? volume : close < open ? -volume : 0`) summed into CVD
 * - Sweep of PDH/PDL or Asia H/L closing back inside + CVD divergence over lookback (`look = 20`)
 * - 3-bar confirmation close beyond sweep candle (`confirmMax = 3`)
 * - Hard stop 10 GC ticks ($1.00) beyond sweep extreme + 2R TP
 */
export class GoldSweepDeltaEngine {
  private barIndex = 0;

  // Non-repainting PDH / PDL & Asia range (18:00-03:00 NY)
  private curFuturesDayKey = '';
  private curDayHigh = -Infinity;
  private curDayLow = Infinity;
  private pdh: number | null = null;
  private pdl: number | null = null;

  private prevInOn = false;
  private onh: number | null = null;
  private onl: number | null = null;

  // Cumulative 1m-approximated volume delta & rolling lookback buffers
  private cvd = 0;
  private readonly lookback: number;
  private readonly confirmMax: number;
  private readonly hiRing: number[] = [];
  private readonly loRing: number[] = [];
  private readonly cvdRing: number[] = [];

  // Pending 3-bar sweep confirmation state
  private dir: -1 | 0 | 1 = 0;
  private setupBar = 0;
  private trigger = 0;
  private stopLvl = 0;

  // Session parsers
  private readonly onSess = parseSessionRangeMinutes('1800-0300');
  private readonly winLondon = parseSessionRangeMinutes('0300-0600');
  private readonly winNy = parseSessionRangeMinutes('0820-1100');

  constructor(options?: { lookback?: number; confirmMax?: number }) {
    this.lookback = Math.max(5, options?.lookback ?? 20);
    this.confirmMax = Math.max(1, options?.confirmMax ?? 3);
  }

  /**
   * Steps one closed execution bar.
   * @param bar Closed bar (typically 5m XAUUSD / GC)
   * @param hasOpenPos True if a position is currently open (`pyramiding=0`)
   * @param settings Current Ai Trade settings
   * @param precomputedDelta Optional exact 1m-aggregated delta sum for `bar`
   */
  stepBar(
    bar: VPCandle,
    hasOpenPos: boolean,
    settings: Pick<VPZonesSRSettings, 'tickSize' | 'pointValue' | 'rr' | 'timezone' | 'session1' | 'session2'>,
    precomputedDelta?: number | null
  ): GoldSweepDeltaStepOutput {
    const idx = this.barIndex;
    this.barIndex += 1;

    const tz = settings.timezone || 'America/New_York';
    const ny = getNYDateTimeParts(bar.time, tz);
    const fast = getNYFastDayAndMinutes(bar.time, tz);

    // 1. Completed Prior Day High / Low (rolls at 18:00 NY futures day)
    if (ny.futuresDayKey !== this.curFuturesDayKey) {
      if (this.curFuturesDayKey !== '') {
        if (Number.isFinite(this.curDayHigh)) this.pdh = this.curDayHigh;
        if (Number.isFinite(this.curDayLow)) this.pdl = this.curDayLow;
      }
      this.curFuturesDayKey = ny.futuresDayKey;
      this.curDayHigh = bar.high;
      this.curDayLow = bar.low;
    } else {
      if (bar.high > this.curDayHigh) this.curDayHigh = bar.high;
      if (bar.low < this.curDayLow) this.curDayLow = bar.low;
    }

    // 2. Overnight / Asia session High & Low (18:00-03:00 NY)
    const inON = isMinutesInParsedSession(fast.minutesOfDay, this.onSess);
    if (inON) {
      if (!this.prevInOn || this.onh === null || this.onl === null) {
        this.onh = bar.high;
        this.onl = bar.low;
      } else {
        if (bar.high > this.onh) this.onh = bar.high;
        if (bar.low < this.onl) this.onl = bar.low;
      }
    }
    this.prevInOn = inON;

    // 3. Approximate 1-minute delta & cumulative delta (CVD)
    const barDelta =
      precomputedDelta !== undefined && precomputedDelta !== null
        ? precomputedDelta
        : bar.close > bar.open
        ? bar.volume
        : bar.close < bar.open
        ? -bar.volume
        : 0;
    this.cvd += barDelta;

    // Compute prior [1..lookback] highs/lows BEFORE pushing current bar
    let prevHigh = -Infinity;
    let prevLow = Infinity;
    let prevCvdH = -Infinity;
    let prevCvdL = Infinity;
    const hasLook = this.hiRing.length >= this.lookback;
    if (hasLook) {
      for (let k = 0; k < this.hiRing.length; k++) {
        if (this.hiRing[k] > prevHigh) prevHigh = this.hiRing[k];
        if (this.loRing[k] < prevLow) prevLow = this.loRing[k];
        if (this.cvdRing[k] > prevCvdH) prevCvdH = this.cvdRing[k];
        if (this.cvdRing[k] < prevCvdL) prevCvdL = this.cvdRing[k];
      }
    }

    this.hiRing.push(bar.high);
    this.loRing.push(bar.low);
    this.cvdRing.push(this.cvd);
    if (this.hiRing.length > this.lookback) {
      this.hiRing.shift();
      this.loRing.shift();
      this.cvdRing.shift();
    }

    // 4. Stop buffer: 10 GC ticks ($1.00 on Gold) beyond the sweep
    const tick = Math.max(1e-6, settings.tickSize || 0.01);
    const isGold = settings.pointValue >= 50 && tick <= 0.1;
    const bufPts = isGold ? 1.0 : 10 * tick;

    // 5. Sweep + CVD Divergence check
    const sweepH =
      (this.pdh !== null && bar.high > this.pdh && bar.close < this.pdh) ||
      (!inON && this.onh !== null && bar.high > this.onh && bar.close < this.onh);
    const sweepL =
      (this.pdl !== null && bar.low < this.pdl && bar.close > this.pdl) ||
      (!inON && this.onl !== null && bar.low < this.onl && bar.close > this.onl);

    const bearDiv = hasLook && bar.high > prevHigh && this.cvd <= prevCvdH;
    const bullDiv = hasLook && bar.low < prevLow && this.cvd >= prevCvdL;

    if (sweepH && bearDiv) {
      this.dir = -1;
      this.setupBar = idx;
      this.trigger = bar.low;
      this.stopLvl = roundToTick(bar.high + bufPts, tick);
    }
    if (sweepL && bullDiv) {
      this.dir = 1;
      this.setupBar = idx;
      this.trigger = bar.high;
      this.stopLvl = roundToTick(bar.low - bufPts, tick);
    }

    // Cancel stale (> confirmMax bars) or invalidated setups
    if (
      this.dir !== 0 &&
      (idx - this.setupBar > this.confirmMax ||
        (this.dir === 1 && bar.low < this.stopLvl) ||
        (this.dir === -1 && bar.high > this.stopLvl))
    ) {
      this.dir = 0;
    }

    // 6. Active session windows: 03:00-06:00 & 08:20-11:00 NY
    const sessA = settings.session1 ? parseSessionRangeMinutes(settings.session1) : this.winLondon;
    const sessB = settings.session2 ? parseSessionRangeMinutes(settings.session2) : this.winNy;
    const inWindow =
      isMinutesInParsedSession(fast.minutesOfDay, sessA) ||
      isMinutesInParsedSession(fast.minutesOfDay, sessB);

    let signal: GoldSweepDeltaSignal | null = null;
    if (inWindow && !hasOpenPos && this.dir !== 0 && idx > this.setupBar) {
      const rr = Math.max(1.0, settings.rr || 2.0);
      if (this.dir === 1 && bar.close > this.trigger) {
        const risk = Math.max(tick, bar.close - this.stopLvl);
        signal = {
          side: 'LONG',
          stopPrice: this.stopLvl,
          targetPrice: roundToTick(bar.close + risk * rr, tick),
          reason: 'Sweep Low + Bull CVD Div (PDL/Asia)',
        };
        this.dir = 0;
      } else if (this.dir === -1 && bar.close < this.trigger) {
        const risk = Math.max(tick, this.stopLvl - bar.close);
        signal = {
          side: 'SHORT',
          stopPrice: this.stopLvl,
          targetPrice: roundToTick(bar.close - risk * rr, tick),
          reason: 'Sweep High + Bear CVD Div (PDH/Asia)',
        };
        this.dir = 0;
      }
    }

    return {
      signal,
      pdh: this.pdh,
      pdl: this.pdl,
      asiaHigh: this.onh,
      asiaLow: this.onl,
      delta: barDelta,
      cvd: this.cvd,
      inWindow,
    };
  }
}
