import type { OHLCBar } from '../types/trading';

export interface VPCandle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface VPProfileRow {
  priceLow: number;
  priceHigh: number;
  buyVol: number;
  sellVol: number;
}

export interface VPProfile {
  poc: number;
  vah: number;
  val: number;
  rows: VPProfileRow[];
}

export interface VPKeyLevels {
  pdh: number | null;
  pdl: number | null;
  onh: number | null;
  onl: number | null;
}

export type VPZoneDirection = 'DEMAND' | 'SUPPLY';

export interface VPZone {
  id: number;
  dir: VPZoneDirection;
  top: number;
  bottom: number;
  volume: number;
  bornIndex: number;
  label: string;
}

export type VPSignalSide = 'LONG' | 'SHORT';

export interface VPSignal {
  index: number;
  time: number;
  side: VPSignalSide;
  entry: number;
  stop: number;
  target: number;
  qty: number;
  score: number;
  atr: number;
  rvol: number;
  zoneHit: boolean;
  levelHits: string[];
}

export interface VPDailyState {
  tradingDayKey: string;
  tradesToday: number;
  dayPnL: number;
  lossStreak: number;
  locked: boolean;
}

export interface VPBarOutput {
  index: number;
  time: number;
  atr: number | null;
  rvol: number;
  bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  biasEma: number | null;
  profile: VPProfile | null;
  levels: VPKeyLevels;
  zones: VPZone[];
  signals: VPSignal[];
  daily: VPDailyState;
}

export type VPTradeExitReason =
  | 'TP'
  | 'SL'
  | 'BE'
  | 'FLOAT_STOP'
  | 'EQUITY_STOP'
  | 'EOD_FLAT'
  | 'FRIDAY_FLAT'
  | 'OPEN_END';

export interface VPBacktestTrade {
  id: number;
  side: VPSignalSide;
  signalIndex: number;
  entryIndex: number;
  exitIndex: number;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  exitPrice: number;
  qty: number;
  score: number;
  movedBE: boolean;
  exitReason: VPTradeExitReason;
  grossPnL: number;
  commission: number;
  swapPaid?: number;
  spreadCost?: number;
  entrySpreadPts?: number;
  gapFill?: boolean;
  netPnL: number;
  rMultiple: number;
  maeR?: number;
  mfeR?: number;
  barsHeld?: number;
}

export interface VPEquityPoint {
  time: number;
  equity: number;
  drawdown: number;
  drawdownPct: number;
}

export interface VPBacktestSummary {
  initialCapital: number;
  finalEquity: number;
  netPnL: number;
  returnPct: number;
  totalTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  expectancy: number;
  profitFactor: number;
  avgWin: number;
  avgLoss: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  totalCommission: number;
  totalSwap?: number;
  totalSpreadSlipCost?: number;
  gapStopsCount?: number;
  marginRejectedCount?: number;
  newsBlockedCount?: number;
  spreadRejectedCount?: number;
  floatingStopsCount?: number;
  reviewHalted?: boolean;
  subBar1mUsed?: boolean;
}

export interface VPZonesSRSettings {
  // 1. Volume Profile
  showVP: boolean;
  anchorLeft: boolean;
  vpLen: number;
  vpRows: number;
  vaPct: number;
  vpWidth: number;
  vpRecalc: number;
  colBuy: string;
  colSell: string;
  colPOC: string;
  colVA: string;

  // 2. Key Levels
  showPD: boolean;
  showON: boolean;
  timezone: string;
  onSession: string;
  colPD: string;
  colON: string;

  // 3. Volume-cluster zones
  showZones: boolean;
  volLen: number;
  volMult: number;
  maxZones: number;
  zoneLife: number;
  colDemand: string;
  colSupply: string;

  // 4. Entry logic
  tolATR: number;
  wickMin: number;
  zoneWeight: number;
  rvolMin: number;
  minScore: number;
  useTrend: boolean;
  htfTimeframeMinutes: number;
  htfEmaLen: number;

  // 5. Risk, Lot Size & Instrument
  sizingMode?: 'risk_usd' | 'risk_pct' | 'fixed_lots';
  riskUSD: number;
  riskPct?: number;
  fixedLots?: number;
  pointValue: number;
  tickSize: number;
  allowFractionalQty: boolean;
  rr: number;
  slBufferATR: number;
  minRiskATR: number;
  maxRiskATR: number;
  beR: number;
  maxQty: number;
  direction?: 'both' | 'long' | 'short';

  // 6. Session & daily limits & backtest costs
  useSessionFilter: boolean;
  session1: string;
  session2: string;
  flattenWindow: string;
  maxTradesPerDay: number;
  dailyLossLimit: number;
  maxLossStreak: number;
  initialCapital: number;
  commissionPerContract: number;
  slippageTicks: number;
  dynamicSpreadStress?: boolean;

  // Phase A Execution Realism
  useSubBar1m?: boolean;
  sessionSpreadModel?: boolean;
  baseSpreadTicks?: number;
  gapThroughStop?: boolean;
  overnightSwapPerLot?: number;
  fridayFlatten?: boolean;
  leverage?: number;

  // FTM 2-Step Plus / EA Bridge Guardrails
  newsFilterEnabled?: boolean;
  newsBufferMinutes?: number;
  floatingLossLimit?: number;
  tpMinHoldSec?: number;
  maxSpreadTicks?: number;
  reviewEquityFloor?: number;
  skipRiskExceedingMinLot?: boolean;
}

export const DEFAULT_VP_ZONES_SETTINGS: VPZonesSRSettings = {
  showVP: true,
  anchorLeft: true,
  vpLen: 300,
  vpRows: 32,
  vaPct: 70.0,
  vpWidth: 40,
  vpRecalc: 3,
  colBuy: '#2f9e8f',
  colSell: '#8a6fd1',
  colPOC: '#e0a030',
  colVA: '#7f8fa6',

  showPD: true,
  showON: true,
  timezone: 'America/New_York',
  onSession: '1800-0930',
  colPD: '#9aa4b2',
  colON: '#c9a227',

  showZones: true,
  volLen: 50,
  volMult: 2.0,
  maxZones: 10,
  zoneLife: 600,
  colDemand: '#b44fd1',
  colSupply: '#2fa89a',

  tolATR: 0.15,
  wickMin: 0.30,
  zoneWeight: 2,
  rvolMin: 1.2,
  minScore: 3,
  useTrend: true,
  htfTimeframeMinutes: 15,
  htfEmaLen: 50,

  sizingMode: 'risk_usd',
  riskUSD: 200.0,
  riskPct: 1.0,
  fixedLots: 1.0,
  pointValue: 2.0, // MNQ = $2 / point
  tickSize: 0.25, // MNQ tick = 0.25
  allowFractionalQty: false,
  rr: 2.0,
  slBufferATR: 0.25,
  minRiskATR: 0.4,
  maxRiskATR: 3.0,
  beR: 1.0,
  maxQty: 10,
  direction: 'both',

  useSessionFilter: true,
  session1: '0930-1130',
  session2: '1330-1545',
  flattenWindow: '1555-1800',
  maxTradesPerDay: 3,
  dailyLossLimit: 500.0,
  maxLossStreak: 2,
  initialCapital: 50000,
  commissionPerContract: 0.62,
  slippageTicks: 1,
  dynamicSpreadStress: false,

  useSubBar1m: false,
  sessionSpreadModel: false,
  baseSpreadTicks: 1,
  gapThroughStop: false,
  overnightSwapPerLot: 0,
  fridayFlatten: false,
  leverage: 0,

  newsFilterEnabled: false,
  newsBufferMinutes: 5,
  floatingLossLimit: 0,
  tpMinHoldSec: 0,
  maxSpreadTicks: 0,
  reviewEquityFloor: 0,
  skipRiskExceedingMinLot: false,
};

export const REALISTIC_PHASE_A_PRESET: Partial<VPZonesSRSettings> = {
  useSubBar1m: true,
  sessionSpreadModel: true,
  dynamicSpreadStress: true,
  gapThroughStop: true,
  overnightSwapPerLot: 12,
  fridayFlatten: true,
  leverage: 100,
};

export const FTM_5K_GOLD_PRESET_SETTINGS: Partial<VPZonesSRSettings> = {
  initialCapital: 5000,
  sizingMode: 'risk_usd',
  riskUSD: 25,
  pointValue: 100,
  tickSize: 0.01,
  allowFractionalQty: true,
  rr: 2.0,
  beR: 0,
  maxQty: 5,
  direction: 'both',
  useTrend: false,
  useSessionFilter: true,
  session1: '0300-0600',
  session2: '0820-1100',
  flattenWindow: '1550-1700',
  onSession: '1800-0300',
  maxTradesPerDay: 3,
  dailyLossLimit: 100,
  maxLossStreak: 2,
  commissionPerContract: 1.0,
  slippageTicks: 2,
  useSubBar1m: true,
  sessionSpreadModel: true,
  baseSpreadTicks: 25,
  dynamicSpreadStress: true,
  gapThroughStop: true,
  overnightSwapPerLot: 12,
  fridayFlatten: true,
  leverage: 100,
  newsFilterEnabled: true,
  newsBufferMinutes: 5,
  floatingLossLimit: 40,
  tpMinHoldSec: 61,
  maxSpreadTicks: 45,
  reviewEquityFloor: 4700,
  skipRiskExceedingMinLot: true,
};

export interface VPZonesSRRunResult {
  bars: VPBarOutput[];
  signals: VPSignal[];
  trades: VPBacktestTrade[];
  equityCurve: VPEquityPoint[];
  summary: VPBacktestSummary;
  lastBar: VPBarOutput | null;
  pinePlots?: Array<{
    id: string;
    title: string;
    color: string;
    values: Array<number | null>;
  }>;
}

export interface NYDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  minutesOfDay: number;
  futuresDayKey: string;
}

const dstBoundsCache = new Map<number, { startUtcSec: number; endUtcSec: number }>();

function nthWeekdayOfMonthDay(year: number, monthZeroIdx: number, weekday: number, nth: number): number {
  const firstDow = new Date(Date.UTC(year, monthZeroIdx, 1)).getUTCDay();
  const delta = (weekday - firstDow + 7) % 7;
  return 1 + delta + (nth - 1) * 7;
}

function getNYDstBoundsUtcSec(utcYear: number): { startUtcSec: number; endUtcSec: number } {
  const cached = dstBoundsCache.get(utcYear);
  if (cached) return cached;
  // US DST (2007+): 2nd Sunday in March 02:00 EST (07:00 UTC) -> 1st Sunday in November 02:00 EDT (06:00 UTC)
  const marchDay = nthWeekdayOfMonthDay(utcYear, 2, 0, 2);
  const novDay = nthWeekdayOfMonthDay(utcYear, 10, 0, 1);
  const startUtcSec = Math.floor(Date.UTC(utcYear, 2, marchDay, 7, 0, 0) / 1000);
  const endUtcSec = Math.floor(Date.UTC(utcYear, 10, novDay, 6, 0, 0) / 1000);
  const bounds = { startUtcSec, endUtcSec };
  dstBoundsCache.set(utcYear, bounds);
  return bounds;
}

const intlFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getIntlParts(unixSec: number, timezone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  let fmt = intlFormatterCache.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    intlFormatterCache.set(timezone, fmt);
  }
  const parts = fmt.formatToParts(new Date(unixSec * 1000));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'hour') hour = Number(p.value) % 24;
    else if (p.type === 'minute') minute = Number(p.value);
  }
  return { year, month, day, hour, minute };
}

// Cached single-year fast path avoids allocating new Date() on 6.79M+ sequential bars
let cachedFastYear = -1;
let cachedFastYearStartSec = 0;
let cachedFastYearEndSec = 0;
let cachedFastDstStartSec = 0;
let cachedFastDstEndSec = 0;

function getNYOffsetSecondsFast(unixSec: number): number {
  if (unixSec >= cachedFastYearStartSec && unixSec < cachedFastYearEndSec && cachedFastYear >= 2007) {
    return unixSec >= cachedFastDstStartSec && unixSec < cachedFastDstEndSec ? -14400 : -18000;
  }
  const approxYear = new Date(unixSec * 1000).getUTCFullYear();
  if (approxYear >= 2007) {
    const { startUtcSec, endUtcSec } = getNYDstBoundsUtcSec(approxYear);
    cachedFastYear = approxYear;
    cachedFastYearStartSec = Math.floor(Date.UTC(approxYear, 0, 1, 0, 0, 0) / 1000);
    cachedFastYearEndSec = Math.floor(Date.UTC(approxYear + 1, 0, 1, 0, 0, 0) / 1000);
    cachedFastDstStartSec = startUtcSec;
    cachedFastDstEndSec = endUtcSec;
    return unixSec >= startUtcSec && unixSec < endUtcSec ? -14400 : -18000;
  }
  const p = getIntlParts(unixSec, 'America/New_York');
  const localAsUtc = Math.floor(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0) / 1000);
  return localAsUtc - Math.floor(unixSec / 60) * 60;
}

/**
 * Zero-allocation integer NY minutes-of-day + futures-day integer key for tight streaming loops.
 */
export function getNYFastDayAndMinutes(
  unixSec: number,
  timezone = 'America/New_York'
): { minutesOfDay: number; futuresDayInt: number; swapDayInt: number; nyWeekday: number } {
  let offsetSec: number;
  if (timezone === 'America/New_York') {
    offsetSec = getNYOffsetSecondsFast(unixSec);
  } else {
    const p = getIntlParts(unixSec, timezone);
    offsetSec =
      Math.floor(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0) / 1000) -
      Math.floor(unixSec / 60) * 60;
  }
  const localSec = unixSec + offsetSec;
  const secInDay = ((localSec % 86400) + 86400) % 86400;
  const dayFloor = Math.floor(localSec / 86400);
  return {
    minutesOfDay: (secInDay / 60) | 0,
    futuresDayInt: Math.floor((localSec + 21600) / 86400),
    swapDayInt: Math.floor((localSec - 61200) / 86400),
    nyWeekday: (((dayFloor + 4) % 7) + 7) % 7,
  };
}

/**
 * Converts a UTC unix-seconds timestamp into America/New_York (or custom IANA timezone)
 * calendar components plus the futures trading day key (session rollover at 18:00 local).
 */
export function getNYDateTimeParts(
  unixSec: number,
  timezone = 'America/New_York'
): NYDateTimeParts {
  let year: number;
  let month: number;
  let day: number;
  let hour: number;
  let minute: number;
  let offsetSec: number;

  if (timezone === 'America/New_York') {
    offsetSec = getNYOffsetSecondsFast(unixSec);
    const localMs = (unixSec + offsetSec) * 1000;
    const d = new Date(localMs);
    year = d.getUTCFullYear();
    month = d.getUTCMonth() + 1;
    day = d.getUTCDate();
    hour = d.getUTCHours();
    minute = d.getUTCMinutes();
  } else {
    const p = getIntlParts(unixSec, timezone);
    year = p.year;
    month = p.month;
    day = p.day;
    hour = p.hour;
    minute = p.minute;
    offsetSec =
      Math.floor(Date.UTC(year, month - 1, day, hour, minute, 0) / 1000) -
      Math.floor(unixSec / 60) * 60;
  }

  // Futures trading day begins at 18:00 NY -> shift +6 hours to map [18:00 D .. 17:59 D+1) to D+1
  const shiftedMs = (unixSec + offsetSec + 6 * 3600) * 1000;
  const sd = new Date(shiftedMs);
  const fYear = sd.getUTCFullYear();
  const fMonth = String(sd.getUTCMonth() + 1).padStart(2, '0');
  const fDay = String(sd.getUTCDate()).padStart(2, '0');

  return {
    year,
    month,
    day,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
    futuresDayKey: `${fYear}-${fMonth}-${fDay}`,
  };
}

const sessionRangeCache = new Map<string, { startMin: number; endMin: number } | null>();

export function parseSessionRangeMinutes(session: string): { startMin: number; endMin: number } | null {
  const cached = sessionRangeCache.get(session);
  if (cached !== undefined) return cached;
  const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(session.trim());
  const parsed = m
    ? {
        startMin: Number(m[1]) * 60 + Number(m[2]),
        endMin: Number(m[3]) * 60 + Number(m[4]),
      }
    : null;
  sessionRangeCache.set(session, parsed);
  return parsed;
}

export function isMinutesInParsedSession(
  minutesOfDay: number,
  parsed: { startMin: number; endMin: number } | null
): boolean {
  if (!parsed) return false;
  const { startMin, endMin } = parsed;
  if (startMin === endMin) return true;
  if (startMin < endMin) {
    return minutesOfDay >= startMin && minutesOfDay < endMin;
  }
  return minutesOfDay >= startMin || minutesOfDay < endMin;
}

export function isMinutesInSession(minutesOfDay: number, session: string): boolean {
  return isMinutesInParsedSession(minutesOfDay, parseSessionRangeMinutes(session));
}

export function formatCompactVolume(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '0';
  if (vol >= 1_000_000) {
    const m = vol / 1_000_000;
    return `${m >= 10 ? Math.round(m) : +m.toFixed(2)}M`;
  }
  if (vol >= 1_000) {
    const k = vol / 1_000;
    return `${k >= 10 ? Math.round(k) : +k.toFixed(1)}K`;
  }
  return `${Math.round(vol)}`;
}

export function roundToTick(price: number, tickSize: number): number {
  if (!Number.isFinite(tickSize) || tickSize <= 0) return price;
  return Math.round(price / tickSize) * tickSize;
}

/**
 * Computes Wilder's ATR(period) matching TradingView Pine `ta.atr(period)`.
 */
export function computeATRSeries(bars: readonly VPCandle[], period = 14): (number | null)[] {
  const n = bars.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n === 0 || period < 1) return out;

  const tr = new Float64Array(n);
  tr[0] = Math.max(0, bars[0].high - bars[0].low);
  for (let i = 1; i < n; i++) {
    const h = bars[i].high;
    const l = bars[i].low;
    const pc = bars[i - 1].close;
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }

  if (n < period) return out;

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += tr[i];
  }
  let rma = sum / period;
  out[period - 1] = rma;

  for (let i = period; i < n; i++) {
    rma = (rma * (period - 1) + tr[i]) / period;
    out[i] = rma;
  }
  return out;
}

/**
 * Computes rolling SMA and population standard deviation of volume (matching Pine `ta.sma` & `ta.stdev`).
 */
export function computeVolumeStatsSeries(
  bars: readonly VPCandle[],
  length = 50
): { sma: (number | null)[]; stdev: (number | null)[]; rvol: number[] } {
  const n = bars.length;
  const sma: (number | null)[] = new Array(n).fill(null);
  const stdev: (number | null)[] = new Array(n).fill(null);
  const rvol: number[] = new Array(n).fill(0);
  if (n === 0 || length < 1) return { sma, stdev, rvol };

  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, bars[i].volume || 0);
    sum += v;
    sumSq += v * v;
    if (i >= length) {
      const old = Math.max(0, bars[i - length].volume || 0);
      sum -= old;
      sumSq -= old * old;
    }
    if (i >= length - 1) {
      const mean = sum / length;
      const variance = Math.max(0, sumSq / length - mean * mean);
      sma[i] = mean;
      stdev[i] = Math.sqrt(variance);
      rvol[i] = mean > 0 ? v / mean : 0;
    }
  }
  return { sma, stdev, rvol };
}

/**
 * Computes EMA(length) over a series (matching Pine `ta.ema`).
 */
export function computeEMASeries(bars: readonly VPCandle[], length = 50): (number | null)[] {
  const n = bars.length;
  const out: (number | null)[] = new Array(n).fill(null);
  if (n === 0 || length < 1 || n < length) return out;

  let sum = 0;
  for (let i = 0; i < length; i++) {
    sum += bars[i].close;
  }
  let ema = sum / length;
  out[length - 1] = ema;
  const k = 2 / (length + 1);
  for (let i = length; i < n; i++) {
    ema = bars[i].close * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

/**
 * Pure Volume Profile computation over a slice of candles.
 * Spreads each candle's volume equally across the rows covered by [low, high].
 * close >= open -> buyVol; otherwise -> sellVol.
 * Value area expands outward from POC one row at a time toward the larger neighbor.
 */
export function computeVolumeProfile(
  windowBars: readonly VPCandle[],
  numRows = 32,
  vaPct = 70
): VPProfile | null {
  return computeVolumeProfileRange(windowBars, 0, windowBars.length - 1, numRows, vaPct);
}

export function computeVolumeProfileRange(
  bars: readonly VPCandle[],
  startIdx: number,
  endIdx: number,
  numRows = 32,
  vaPct = 70,
  includeRows = true,
  scratch?: { buyVols: Float64Array; sellVols: Float64Array }
): VPProfile | null {
  const sIdx = Math.max(0, startIdx);
  const eIdx = Math.min(bars.length - 1, endIdx);
  if (eIdx < sIdx || numRows < 1) return null;

  let loP = Infinity;
  let hiP = -Infinity;
  for (let i = sIdx; i <= eIdx; i++) {
    if (bars[i].low < loP) loP = bars[i].low;
    if (bars[i].high > hiP) hiP = bars[i].high;
  }
  if (!Number.isFinite(loP) || !Number.isFinite(hiP) || hiP <= loP) return null;

  const step = (hiP - loP) / numRows;
  let buyVols: Float64Array;
  let sellVols: Float64Array;
  if (scratch && scratch.buyVols.length >= numRows && scratch.sellVols.length >= numRows) {
    buyVols = scratch.buyVols;
    sellVols = scratch.sellVols;
    buyVols.fill(0, 0, numRows);
    sellVols.fill(0, 0, numRows);
  } else {
    buyVols = new Float64Array(numRows);
    sellVols = new Float64Array(numRows);
  }

  for (let i = sIdx; i <= eIdx; i++) {
    const b = bars[i];
    const v = Math.max(0, b.volume || 0);
    const r0 = Math.max(0, Math.min(numRows - 1, Math.floor((b.low - loP) / step)));
    const r1 = Math.max(r0, Math.min(numRows - 1, Math.floor((b.high - loP) / step)));
    const share = v / (r1 - r0 + 1);
    const isBuy = b.close >= b.open;
    for (let r = r0; r <= r1; r++) {
      if (isBuy) buyVols[r] += share;
      else sellVols[r] += share;
    }
  }

  let maxRowVol = -1;
  let pIdx = 0;
  let totalVol = 0;
  const rows: VPProfileRow[] = includeRows ? new Array(numRows) : [];
  for (let r = 0; r < numRows; r++) {
    const buyVol = buyVols[r];
    const sellVol = sellVols[r];
    const rowTotal = buyVol + sellVol;
    totalVol += rowTotal;
    if (rowTotal > maxRowVol) {
      maxRowVol = rowTotal;
      pIdx = r;
    }
    if (includeRows) {
      rows[r] = {
        priceLow: loP + r * step,
        priceHigh: loP + (r + 1) * step,
        buyVol,
        sellVol,
      };
    }
  }

  let loI = pIdx;
  let hiI = pIdx;
  let acc = Math.max(0, maxRowVol);
  const target = totalVol * (vaPct / 100);

  while (acc < target && (loI > 0 || hiI < numRows - 1)) {
    const upV = hiI < numRows - 1 ? buyVols[hiI + 1] + sellVols[hiI + 1] : -1;
    const dnV = loI > 0 ? buyVols[loI - 1] + sellVols[loI - 1] : -1;
    if (upV >= dnV) {
      hiI += 1;
      acc += Math.max(0, upV);
    } else {
      loI -= 1;
      acc += Math.max(0, dnV);
    }
  }

  return {
    poc: loP + (pIdx + 0.5) * step,
    vah: loP + (hiI + 1) * step,
    val: loP + loI * step,
    rows,
  };
}

/**
 * Tests whether a candle passes the rejection criterion against a [bot, top] band.
 */
export function testRejectionHit(
  bar: VPCandle,
  side: VPSignalSide,
  bot: number,
  top: number,
  atr: number,
  wickMin = 0.3
): boolean {
  const range = bar.high - bar.low;
  if (range <= 0 || !Number.isFinite(atr) || atr <= 0) return false;
  if (side === 'LONG') {
    const lowerWick = Math.min(bar.open, bar.close) - bar.low;
    return (
      bar.low <= top &&
      bar.close > top &&
      bar.close > bar.open &&
      bar.low >= bot - 0.5 * atr &&
      lowerWick / range >= wickMin
    );
  }
  const upperWick = bar.high - Math.max(bar.open, bar.close);
  return (
    bar.high >= bot &&
    bar.close < bot &&
    bar.close < bar.open &&
    bar.high <= top + 0.5 * atr &&
    upperWick / range >= wickMin
  );
}

/**
 * Creates a volume-cluster zone if the candle is a volume spike with directional CLV.
 * clv >= 0.6 -> DEMAND [low, mid], clv <= 0.4 -> SUPPLY [mid, high].
 */
export function evaluateSpikeZoneCreation(
  bar: VPCandle,
  barIndex: number,
  volMA: number | null,
  volSD: number | null,
  volMult: number,
  zoneId: number
): VPZone | null {
  const range = bar.high - bar.low;
  if (range <= 0 || volMA === null || volSD === null) return null;
  if (!(bar.volume > volMA + volMult * volSD)) return null;

  const clv = (bar.close - bar.low) / range;
  const mid = (bar.high + bar.low) / 2;
  if (clv >= 0.6) {
    return {
      id: zoneId,
      dir: 'DEMAND',
      top: mid,
      bottom: bar.low,
      volume: bar.volume,
      bornIndex: barIndex,
      label: `D ${formatCompactVolume(bar.volume)}`,
    };
  }
  if (clv <= 0.4) {
    return {
      id: zoneId,
      dir: 'SUPPLY',
      top: bar.high,
      bottom: mid,
      volume: bar.volume,
      bornIndex: barIndex,
      label: `S ${formatCompactVolume(bar.volume)}`,
    };
  }
  return null;
}

/**
 * Computes position quantity = floor(riskUSD / (risk * pointValue)), capped by maxQty.
 * Supports fixed lot overrides and equity-percentage risk sizing for custom simulation accounts.
 */
export function calcVPPositionQty(
  riskPts: number,
  settings: Pick<
    VPZonesSRSettings,
    'riskUSD' | 'pointValue' | 'maxQty' | 'allowFractionalQty'
  > &
    Partial<
      Pick<
        VPZonesSRSettings,
        'sizingMode' | 'riskPct' | 'fixedLots' | 'initialCapital' | 'skipRiskExceedingMinLot'
      >
    >,
  currentEquity?: number
): number {
  const mode = settings.sizingMode ?? 'risk_usd';
  const maxCap = Math.max(0.01, settings.maxQty || 10);

  if (mode === 'fixed_lots') {
    const rawFixed = Math.max(0, Number(settings.fixedLots ?? 1) || 0);
    if (settings.allowFractionalQty) {
      const q = Math.min(Math.floor(rawFixed * 100) / 100, maxCap);
      return q >= 0.01 ? q : 0;
    }
    const q = Math.min(Math.floor(rawFixed), Math.floor(maxCap));
    return q >= 1 ? q : 0;
  }

  if (!Number.isFinite(riskPts) || riskPts <= 0) return 0;
  if (!Number.isFinite(settings.pointValue) || settings.pointValue <= 0) return 0;

  const effRiskUSD =
    mode === 'risk_pct'
      ? Math.max(
          1,
          (currentEquity ?? settings.initialCapital ?? 50000) *
            ((settings.riskPct ?? 1) / 100)
        )
      : settings.riskUSD;

  const raw = effRiskUSD / (riskPts * settings.pointValue);
  if (settings.allowFractionalQty) {
    if (settings.skipRiskExceedingMinLot) {
      const q = Math.min(Math.floor(raw * 100) / 100, maxCap);
      if (q < 0.01) return 0;
      if (0.01 * riskPts * settings.pointValue > effRiskUSD + 1e-6) return 0;
      return q;
    }
    const q = Math.min(Math.floor(raw * 1000) / 1000, maxCap);
    return q >= 0.01 ? q : 0;
  }
  const q = Math.min(Math.floor(raw), Math.floor(maxCap));
  return q >= 1 ? q : 0;
}

export function getEffectiveBarSlippagePts(
  baseSlippagePts: number,
  bar: Pick<VPCandle, 'time' | 'high' | 'low'>,
  atr: number | null,
  tickSize: number,
  dynamicSpreadStress?: boolean
): number {
  if (!dynamicSpreadStress) return baseSlippagePts;
  const secInDay = ((bar.time % 86400) + 86400) % 86400;
  const utcMin = (secInDay / 60) | 0;
  let mult = 1.0;
  if (utcMin >= 21 * 60) mult = 2.5;
  else if (utcMin >= 13 * 60 + 25 && utcMin <= 14 * 60 + 35) mult = 1.75;
  if (atr !== null && atr > 0) {
    const barRange = Math.max(0, bar.high - bar.low);
    if (barRange >= 2.0 * atr) {
      mult = Math.max(mult, Math.min(3.5, Math.max(2.25, barRange / atr)));
    }
  }
  const floorSlip = Math.max(tickSize, baseSlippagePts);
  return floorSlip * mult;
}

export function getRealisticExecutionHalfSpreadPts(
  bar: Pick<VPCandle, 'time' | 'high' | 'low'>,
  atr: number | null,
  s: Pick<VPZonesSRSettings, 'tickSize' | 'pointValue' | 'sessionSpreadModel' | 'baseSpreadTicks' | 'timezone'>
): number {
  if (!s.sessionSpreadModel) return 0;
  const tick = Math.max(1e-6, s.tickSize || 0.01);
  const defaultTicks = tick <= 0.02 && (s.pointValue || 1) >= 50 ? 25 : 1;
  const baseTicks = s.baseSpreadTicks !== undefined ? Math.max(0, s.baseSpreadTicks) : defaultTicks;
  const baseFullSpread = baseTicks * tick;
  if (baseFullSpread <= 0) return 0;

  const { minutesOfDay } = getNYFastDayAndMinutes(bar.time, s.timezone);
  let sessMult = 1.0;
  if (minutesOfDay >= 1015 && minutesOfDay <= 1085) {
    // NY Rollover 16:55 - 18:05 NY
    sessMult = 4.0;
  } else if (minutesOfDay > 1085 || minutesOfDay < 120) {
    // Asia session 18:05 - 02:00 NY
    sessMult = 1.5;
  } else if (minutesOfDay >= 420 && minutesOfDay < 960) {
    // London/NY liquid hours 07:00 - 16:00 NY
    sessMult = 1.0;
  } else {
    sessMult = 1.25;
  }

  let volMult = 1.0;
  const range = Math.max(0, bar.high - bar.low);
  if (atr !== null && atr > 0 && range >= 2.0 * atr) {
    volMult = Math.min(2.5, Math.max(1.5, range / (atr * 1.25)));
  }

  return baseFullSpread * sessMult * volMult * 0.5;
}

export function getEffectiveExecutionCostPts(
  baseSlippagePts: number,
  bar: Pick<VPCandle, 'time' | 'high' | 'low'>,
  atr: number | null,
  s: Pick<
    VPZonesSRSettings,
    'tickSize' | 'pointValue' | 'dynamicSpreadStress' | 'sessionSpreadModel' | 'baseSpreadTicks' | 'timezone'
  >
): { slipPts: number; halfSpreadPts: number; totalPts: number } {
  const slipPts = getEffectiveBarSlippagePts(
    baseSlippagePts,
    bar,
    atr,
    s.tickSize,
    s.dynamicSpreadStress
  );
  const halfSpreadPts = getRealisticExecutionHalfSpreadPts(bar, atr, s);
  return { slipPts, halfSpreadPts, totalPts: slipPts + halfSpreadPts };
}

export function calcRolloverSwapUnits(prevSwapDayInt: number, curSwapDayInt: number): number {
  if (prevSwapDayInt === Number.MIN_SAFE_INTEGER || curSwapDayInt <= prevSwapDayInt) return 0;
  let units = 0;
  const start = Math.max(prevSwapDayInt + 1, curSwapDayInt - 365);
  for (let d = start; d <= curSwapDayInt; d++) {
    const dow = (((d + 4) % 7) + 7) % 7;
    if (dow === 3) units += 3; // Wednesday 17:00 NY triple rollover
    else if (dow >= 1 && dow <= 5) units += 1;
  }
  return units;
}

export function checkBrokerMarginQty(
  desiredQty: number,
  entryPrice: number,
  curEquity: number,
  s: Pick<VPZonesSRSettings, 'pointValue' | 'allowFractionalQty' | 'leverage'>
): { qty: number; marginRejected: boolean } {
  if (desiredQty <= 0) return { qty: 0, marginRejected: false };
  const lev = s.leverage ?? 0;
  if (!Number.isFinite(lev) || lev <= 0) return { qty: desiredQty, marginRejected: false };
  if (!Number.isFinite(curEquity) || curEquity <= 0 || !Number.isFinite(entryPrice) || entryPrice <= 0) {
    return { qty: 0, marginRejected: true };
  }
  const marginPerUnit = (entryPrice * Math.max(1e-6, s.pointValue)) / lev;
  if (marginPerUnit <= 0) return { qty: desiredQty, marginRejected: false };
  const rawMax = curEquity / marginPerUnit;
  const maxUnits = s.allowFractionalQty
    ? Math.floor(rawMax * 1000) / 1000
    : Math.floor(rawMax);
  const minUnit = s.allowFractionalQty ? 0.01 : 1;
  if (maxUnits < minUnit) {
    return { qty: 0, marginRejected: true };
  }
  return { qty: Math.min(desiredQty, maxUnits), marginRejected: false };
}

export function isFridayPreCloseNY(
  nyWeekday: number,
  minutesOfDay: number,
  fridayFlatten?: boolean
): boolean {
  return Boolean(fridayFlatten) && nyWeekday === 5 && minutesOfDay >= 16 * 60 + 45;
}

export function inferBarIntervalSec(bars: readonly VPCandle[]): number {
  if (bars.length < 2) return 60;
  const deltas: number[] = [];
  const limit = Math.min(bars.length - 1, 24);
  for (let i = 1; i <= limit; i++) {
    const d = bars[i].time - bars[i - 1].time;
    if (d > 0) deltas.push(d);
  }
  if (deltas.length === 0) return 60;
  deltas.sort((a, b) => a - b);
  return deltas[Math.floor(deltas.length / 2)] || 60;
}

export function calcTradeExcursions(
  side: VPSignalSide,
  entryPrice: number,
  riskPts: number,
  exitPrice: number,
  minLow: number,
  maxHigh: number
): { maeR: number; mfeR: number } {
  if (riskPts <= 0 || !Number.isFinite(riskPts)) return { maeR: 0, mfeR: 0 };
  const worst = Math.min(minLow, exitPrice);
  const best = Math.max(maxHigh, exitPrice);
  const adversePts =
    side === 'LONG' ? Math.max(0, entryPrice - worst) : Math.max(0, best - entryPrice);
  const favorablePts =
    side === 'LONG' ? Math.max(0, best - entryPrice) : Math.max(0, entryPrice - worst);
  return {
    maeR: +(adversePts / riskPts).toFixed(2),
    mfeR: +(favorablePts / riskPts).toFixed(2),
  };
}

interface InternalOpenPosition {
  id: number;
  side: VPSignalSide;
  signalIndex: number;
  entryIndex: number;
  entryTime: number;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  riskPts: number;
  qty: number;
  score: number;
  movedBE: boolean;
  minLow: number;
  maxHigh: number;
  entryCostPts: number;
  swapPaid: number;
}

interface PendingEntryOrder {
  side: VPSignalSide;
  signalIndex: number;
  stopPrice: number;
  riskPts: number;
  qty: number;
  score: number;
}

/**
 * Pure VP Zones S&R Strategy & Backtest Engine.
 * Zero mutation of input arrays; deterministic output per bar plus full trade list and equity curve.
 */
export function runVPZonesSR(
  bars: readonly VPCandle[],
  biasBars: readonly VPCandle[],
  partialSettings: Partial<VPZonesSRSettings> = {},
  subBars1m?: readonly VPCandle[]
): VPZonesSRRunResult {
  const s: VPZonesSRSettings = { ...DEFAULT_VP_ZONES_SETTINGS, ...partialSettings };
  const n = bars.length;

  const atrArr = computeATRSeries(bars, 14);
  const { sma: volMA, stdev: volSD, rvol: rvolArr } = computeVolumeStatsSeries(bars, s.volLen);

  // Precompute 15m (bias) EMA50 with strict non-repainting closed-bar lookup
  const biasEmaArr = computeEMASeries(biasBars, s.htfEmaLen);
  const biasPeriodSec = Math.max(60, s.htfTimeframeMinutes * 60);
  let biasCursor = -1;

  // Key level state (futures day starting 18:00 NY & overnight 18:00-09:30 NY)
  let currentFuturesDay = '';
  let riskFuturesDayInt = Number.MIN_SAFE_INTEGER;
  let prevSwapDayInt = Number.MIN_SAFE_INTEGER;
  let curDayHigh = -Infinity;
  let curDayLow = Infinity;
  let pdh: number | null = null;
  let pdl: number | null = null;

  let prevInOn = false;
  let onHighRunning = -Infinity;
  let onLowRunning = Infinity;
  let onh: number | null = null;
  let onl: number | null = null;

  // Volume Profile state
  let latestProfile: VPProfile | null = null;
  let prevBarProfile: VPProfile | null = null;
  const vpScratch = {
    buyVols: new Float64Array(Math.max(1, s.vpRows)),
    sellVols: new Float64Array(Math.max(1, s.vpRows)),
  };

  // Active volume-cluster zones
  let activeZones: VPZone[] = [];
  let nextZoneId = 1;

  // Execution & Daily risk state
  let realizedEquity = s.initialCapital;
  let dayStartEquity = s.initialCapital;
  let tradesToday = 0;
  let lossStreak = 0;
  let locked = false;

  let openPos: InternalOpenPosition | null = null;
  const getOpenPos = (): InternalOpenPosition | null => openPos;
  let pendingOrder: PendingEntryOrder | null = null;
  let nextTradeId = 1;

  const slippagePts = Math.max(0, s.slippageTicks) * Math.max(0, s.tickSize);
  const perSideCommPerUnit = Math.max(0, s.commissionPerContract);
  const swapRatePerLot = Math.max(0, s.overnightSwapPerLot ?? 0);
  const allowGapStop = Boolean(s.gapThroughStop);
  const execIntervalSec = inferBarIntervalSec(bars);
  const hasSubBars = Boolean(s.useSubBar1m && subBars1m && subBars1m.length > 0 && execIntervalSec > 60);
  let subCursor = 0;
  let subBar1mUsed = false;

  const barOutputs: VPBarOutput[] = new Array(n);
  const allSignals: VPSignal[] = [];
  const trades: VPBacktestTrade[] = [];
  const equityCurve: VPEquityPoint[] = [];
  let peakEquity = s.initialCapital;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;
  let totalCommission = 0;
  let totalSwap = 0;
  let totalSpreadSlipCost = 0;
  let gapStopsCount = 0;
  let marginRejectedCount = 0;

  const closeOpenPosition = (
    pos: InternalOpenPosition,
    exitIndex: number,
    exitTime: number,
    exitPrice: number,
    exitReason: VPTradeExitReason,
    exitCostPts = 0,
    gapFill = false
  ) => {
    const priceDiff = pos.side === 'LONG' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
    const grossPnL = priceDiff * pos.qty * s.pointValue;
    const exitCommission = perSideCommPerUnit * pos.qty;
    const entryCommission = perSideCommPerUnit * pos.qty;
    const commission = entryCommission + exitCommission;
    const spreadCost = (pos.entryCostPts + exitCostPts) * pos.qty * s.pointValue;
    const netPnL = grossPnL - commission - pos.swapPaid;

    realizedEquity += grossPnL - exitCommission; // entryCommission & swapPaid already deducted
    totalCommission += exitCommission;
    totalSpreadSlipCost += spreadCost;
    if (gapFill) gapStopsCount += 1;

    if (netPnL < 0) lossStreak += 1;
    else if (netPnL > 0) lossStreak = 0;

    const rMultiple = pos.riskPts > 0 ? priceDiff / pos.riskPts : 0;
    const { maeR, mfeR } = calcTradeExcursions(
      pos.side,
      pos.entryPrice,
      pos.riskPts,
      exitPrice,
      pos.minLow,
      pos.maxHigh
    );
    trades.push({
      id: pos.id,
      side: pos.side,
      signalIndex: pos.signalIndex,
      entryIndex: pos.entryIndex,
      exitIndex,
      entryTime: pos.entryTime,
      exitTime,
      entryPrice: pos.entryPrice,
      stopPrice: pos.stopPrice,
      targetPrice: pos.targetPrice,
      exitPrice,
      qty: pos.qty,
      score: pos.score,
      movedBE: pos.movedBE,
      exitReason,
      grossPnL,
      commission,
      swapPaid: pos.swapPaid,
      spreadCost,
      gapFill,
      netPnL,
      rMultiple,
      maeR,
      mfeR,
      barsHeld: Math.max(1, exitIndex - pos.entryIndex + 1),
    });
    openPos = null;
  };

  const executeBarExecutionStep = (
    stepBar: VPCandle,
    htfIdx: number,
    refAtr: number | null,
    fastNy: { minutesOfDay: number; futuresDayInt: number; swapDayInt: number; nyWeekday: number }
  ) => {
    if (fastNy.futuresDayInt !== riskFuturesDayInt) {
      riskFuturesDayInt = fastNy.futuresDayInt;
      const openMtm = openPos
        ? (openPos.side === 'LONG'
            ? stepBar.open - openPos.entryPrice
            : openPos.entryPrice - stepBar.open) *
          openPos.qty *
          s.pointValue
        : 0;
      dayStartEquity = realizedEquity + openMtm;
      tradesToday = 0;
      lossStreak = 0;
      locked = false;
    }

    if (openPos && swapRatePerLot > 0) {
      const swapUnits = calcRolloverSwapUnits(prevSwapDayInt, fastNy.swapDayInt);
      if (swapUnits > 0) {
        const swapCharge = swapRatePerLot * openPos.qty * swapUnits;
        realizedEquity -= swapCharge;
        openPos.swapPaid += swapCharge;
        totalSwap += swapCharge;
      }
    }
    prevSwapDayInt = fastNy.swapDayInt;

    const inFlatStep = isMinutesInSession(fastNy.minutesOfDay, s.flattenWindow);
    const inFridayCloseStep = isFridayPreCloseNY(fastNy.nyWeekday, fastNy.minutesOfDay, s.fridayFlatten);
    const execCost = getEffectiveExecutionCostPts(slippagePts, stepBar, refAtr, s);

    if (pendingOrder && !openPos) {
      if (!inFlatStep && !inFridayCloseStep && !locked) {
        const fillPrice =
          pendingOrder.side === 'LONG'
            ? stepBar.open + execCost.totalPts
            : stepBar.open - execCost.totalPts;
        const actualRisk =
          pendingOrder.side === 'LONG'
            ? fillPrice - pendingOrder.stopPrice
            : pendingOrder.stopPrice - fillPrice;

        const gapMinRisk =
          refAtr !== null && refAtr > 0 ? refAtr * Math.min(0.25, s.minRiskATR) : s.tickSize;
        if (actualRisk > 0 && actualRisk >= gapMinRisk) {
          const marginCheck = checkBrokerMarginQty(pendingOrder.qty, fillPrice, realizedEquity, s);
          if (marginCheck.marginRejected) {
            marginRejectedCount += 1;
          } else if (marginCheck.qty > 0) {
            const targetPrice = roundToTick(
              pendingOrder.side === 'LONG'
                ? fillPrice + s.rr * actualRisk
                : fillPrice - s.rr * actualRisk,
              s.tickSize
            );
            const entryComm = perSideCommPerUnit * marginCheck.qty;
            realizedEquity -= entryComm;
            totalCommission += entryComm;

            openPos = {
              id: nextTradeId++,
              side: pendingOrder.side,
              signalIndex: pendingOrder.signalIndex,
              entryIndex: htfIdx,
              entryTime: stepBar.time,
              entryPrice: fillPrice,
              stopPrice: pendingOrder.stopPrice,
              targetPrice,
              riskPts: actualRisk,
              qty: marginCheck.qty,
              score: pendingOrder.score,
              movedBE: false,
              minLow: fillPrice,
              maxHigh: fillPrice,
              entryCostPts: execCost.totalPts,
              swapPaid: 0,
            };
            tradesToday += 1;

            const sigRef = allSignals.find((sg) => sg.index === pendingOrder!.signalIndex);
            if (sigRef) {
              sigRef.entry = fillPrice;
              sigRef.target = targetPrice;
              sigRef.qty = marginCheck.qty;
            }
          }
        }
      }
      pendingOrder = null;
    }

    if (openPos) {
      if (inFridayCloseStep) {
        const flatPx =
          openPos.side === 'LONG'
            ? stepBar.close - execCost.totalPts
            : stepBar.close + execCost.totalPts;
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'FRIDAY_FLAT', execCost.totalPts, false);
      } else if (inFlatStep) {
        const flatPx =
          openPos.side === 'LONG'
            ? stepBar.close - execCost.totalPts
            : stepBar.close + execCost.totalPts;
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'EOD_FLAT', execCost.totalPts, false);
      } else if (openPos.side === 'LONG') {
        if (stepBar.low <= openPos.stopPrice) {
          const isGap = stepBar.open <= openPos.stopPrice;
          const rawTrigger = allowGapStop && isGap ? stepBar.open : openPos.stopPrice;
          const exitPx = rawTrigger - execCost.totalPts;
          closeOpenPosition(
            openPos,
            htfIdx,
            stepBar.time,
            exitPx,
            openPos.movedBE ? 'BE' : 'SL',
            execCost.totalPts,
            allowGapStop && isGap
          );
        } else if (stepBar.high >= openPos.targetPrice) {
          closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
        } else {
          if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
          if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
          if (
            s.beR > 0 &&
            !openPos.movedBE &&
            stepBar.high >= openPos.entryPrice + s.beR * openPos.riskPts
          ) {
            openPos.stopPrice = openPos.entryPrice;
            openPos.movedBE = true;
          }
        }
      } else {
        if (stepBar.high >= openPos.stopPrice) {
          const isGap = stepBar.open >= openPos.stopPrice;
          const rawTrigger = allowGapStop && isGap ? stepBar.open : openPos.stopPrice;
          const exitPx = rawTrigger + execCost.totalPts;
          closeOpenPosition(
            openPos,
            htfIdx,
            stepBar.time,
            exitPx,
            openPos.movedBE ? 'BE' : 'SL',
            execCost.totalPts,
            allowGapStop && isGap
          );
        } else if (stepBar.low <= openPos.targetPrice) {
          closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
        } else {
          if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
          if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
          if (
            s.beR > 0 &&
            !openPos.movedBE &&
            stepBar.low <= openPos.entryPrice - s.beR * openPos.riskPts
          ) {
            openPos.stopPrice = openPos.entryPrice;
            openPos.movedBE = true;
          }
        }
      }
    }
  };

  for (let i = 0; i < n; i++) {
    const bar = bars[i];
    const atr = atrArr[i];
    const refAtr = i > 0 ? atrArr[i - 1] : atr;
    const rvol = rvolArr[i];
    const ny = getNYDateTimeParts(bar.time, s.timezone);
    const nyFast = getNYFastDayAndMinutes(bar.time, s.timezone);

    // ── 1. Trading day rollover (18:00 NY futures session) ──
    if (ny.futuresDayKey !== currentFuturesDay) {
      if (currentFuturesDay !== '' && Number.isFinite(curDayHigh) && Number.isFinite(curDayLow)) {
        pdh = curDayHigh;
        pdl = curDayLow;
      }
      currentFuturesDay = ny.futuresDayKey;
      curDayHigh = bar.high;
      curDayLow = bar.low;
    } else {
      if (bar.high > curDayHigh) curDayHigh = bar.high;
      if (bar.low < curDayLow) curDayLow = bar.low;
    }

    // ── 2. Overnight session high/low (18:00-09:30 NY, frozen at end) ──
    const inOn = isMinutesInSession(ny.minutesOfDay, s.onSession);
    if (inOn) {
      if (!prevInOn) {
        onHighRunning = bar.high;
        onLowRunning = bar.low;
      } else {
        if (bar.high > onHighRunning) onHighRunning = bar.high;
        if (bar.low < onLowRunning) onLowRunning = bar.low;
      }
    } else if (prevInOn && Number.isFinite(onHighRunning) && Number.isFinite(onLowRunning)) {
      onh = onHighRunning;
      onl = onLowRunning;
    }
    prevInOn = inOn;

    // ── 3. Session & flatten flags for current bar ──
    const inFlat = isMinutesInSession(ny.minutesOfDay, s.flattenWindow);
    const inFridayClose = isFridayPreCloseNY(nyFast.nyWeekday, nyFast.minutesOfDay, s.fridayFlatten);
    const inSess1 = isMinutesInSession(ny.minutesOfDay, s.session1);
    const inSess2 = isMinutesInSession(ny.minutesOfDay, s.session2);
    const sessOK = s.useSessionFilter ? inSess1 || inSess2 : true;

    // ── 4–5. Fill & Manage Position (1m Bar Magnifier if available, else HTF bar) ──
    let ranSubBars = false;
    if (hasSubBars && subBars1m) {
      const barEnd = i + 1 < n ? Math.min(bars[i + 1].time, bar.time + execIntervalSec) : bar.time + execIntervalSec;
      while (subCursor < subBars1m.length && subBars1m[subCursor].time < bar.time) {
        subCursor += 1;
      }
      while (subCursor < subBars1m.length && subBars1m[subCursor].time < barEnd) {
        const sub = subBars1m[subCursor];
        const subNyFast = getNYFastDayAndMinutes(sub.time, s.timezone);
        executeBarExecutionStep(sub, i, refAtr, subNyFast);
        ranSubBars = true;
        subBar1mUsed = true;
        subCursor += 1;
      }
    }
    if (!ranSubBars) {
      executeBarExecutionStep(bar, i, atr, nyFast);
    }

    // ── 6. Advance non-repainting 15m bias EMA (latest CLOSED 15m bar) ──
    while (
      biasCursor + 1 < biasBars.length &&
      biasBars[biasCursor + 1].time + biasPeriodSec <= bar.time
    ) {
      biasCursor += 1;
    }
    const biasEma = biasCursor >= 0 ? biasEmaArr[biasCursor] : null;
    const bias: 'LONG' | 'SHORT' | 'NEUTRAL' =
      biasEma === null
        ? 'NEUTRAL'
        : bar.close > biasEma
        ? 'LONG'
        : bar.close < biasEma
        ? 'SHORT'
        : 'NEUTRAL';

    // ── 7. Volume Profile (last vpLen bars, recompute every vpRecalc bars or last bar) ──
    const prevPoc = prevBarProfile?.poc ?? null;
    const prevVah = prevBarProfile?.vah ?? null;
    const prevVal = prevBarProfile?.val ?? null;

    const recalcStep = Math.max(1, s.vpRecalc);
    const shouldCalcVP = i >= s.vpLen - 1 && (i % recalcStep === 0 || i === n - 1);
    if (shouldCalcVP) {
      const startIdx = i - s.vpLen + 1;
      const needRows = n <= 5000 || i === n - 1;
      const computed = computeVolumeProfileRange(
        bars,
        startIdx,
        i,
        s.vpRows,
        s.vaPct,
        needRows,
        vpScratch
      );
      if (computed) latestProfile = computed;
    }
    prevBarProfile = latestProfile;

    // ── 8. Prune dead/expired volume-cluster zones BEFORE scoring ──
    const atrVal = atr ?? 0;
    if (activeZones.length > 0) {
      activeZones = activeZones.filter((z) => {
        const broken =
          (z.dir === 'DEMAND' && bar.close < z.bottom - 0.1 * atrVal) ||
          (z.dir === 'SUPPLY' && bar.close > z.top + 0.1 * atrVal);
        const expired = i - z.bornIndex > s.zoneLife;
        return !broken && !expired;
      });
    }

    // ── 9. Confluence scoring on surviving zones + key levels + previous VP ──
    const barSignals: VPSignal[] = [];
    const activePosSnapshot = getOpenPos();
    const currentOpenMtm: number = activePosSnapshot
      ? (activePosSnapshot.side === 'LONG'
          ? bar.close - activePosSnapshot.entryPrice
          : activePosSnapshot.entryPrice - bar.close) *
        activePosSnapshot.qty *
        s.pointValue
      : 0;
    const curEquity: number = realizedEquity + currentOpenMtm;
    const dayPnL = curEquity - dayStartEquity;
    locked =
      locked ||
      dayPnL <= -s.dailyLossLimit ||
      lossStreak >= s.maxLossStreak ||
      tradesToday >= s.maxTradesPerDay;

    if (atr !== null && atr > 0) {
      let zL = 0;
      let zS = 0;
      for (let zIdx = 0; zIdx < activeZones.length; zIdx++) {
        const z = activeZones[zIdx];
        if (z.dir === 'DEMAND' && zL === 0 && testRejectionHit(bar, 'LONG', z.bottom, z.top, atr, s.wickMin)) {
          zL = s.zoneWeight;
        }
        if (z.dir === 'SUPPLY' && zS === 0 && testRejectionHit(bar, 'SHORT', z.bottom, z.top, atr, s.wickMin)) {
          zS = s.zoneWeight;
        }
      }

      const tol = atr * s.tolATR;
      const namedLevels: { name: string; price: number | null }[] = [
        { name: 'PDH', price: pdh },
        { name: 'PDL', price: pdl },
        { name: 'ONH', price: onh },
        { name: 'ONL', price: onl },
        { name: 'POC', price: prevPoc },
        { name: 'VAH', price: prevVah },
        { name: 'VAL', price: prevVal },
      ];

      let lvL = 0;
      let lvS = 0;
      const longHits: string[] = [];
      const shortHits: string[] = [];

      for (let li = 0; li < namedLevels.length; li++) {
        const lv = namedLevels[li];
        if (lv.price === null) continue;
        const bot = lv.price - tol;
        const top = lv.price + tol;
        if (testRejectionHit(bar, 'LONG', bot, top, atr, s.wickMin)) {
          lvL += 1;
          longHits.push(lv.name);
        }
        if (testRejectionHit(bar, 'SHORT', bot, top, atr, s.wickMin)) {
          lvS += 1;
          shortHits.push(lv.name);
        }
      }

      const volPts = rvol >= s.rvolMin ? 1 : 0;
      const lBase = zL + lvL;
      const sBase = zS + lvS;
      const lScore = lBase > 0 ? lBase + volPts : 0;
      const sScore = sBase > 0 ? sBase + volPts : 0;

      const longBiasOK = !s.useTrend || biasEma === null || bar.close > biasEma;
      const shortBiasOK = !s.useTrend || biasEma === null || bar.close < biasEma;
      const canTrade =
        sessOK && !inFlat && !inFridayClose && !locked && openPos === null && pendingOrder === null;

      const slL = roundToTick(bar.low - atr * s.slBufferATR, s.tickSize);
      const slS = roundToTick(bar.high + atr * s.slBufferATR, s.tickSize);
      const rkL = bar.close - slL;
      const rkS = slS - bar.close;

      const qtyL: number =
        rkL >= atr * s.minRiskATR && rkL <= atr * s.maxRiskATR
          ? calcVPPositionQty(rkL, s, curEquity)
          : 0;
      const qtyS: number =
        rkS >= atr * s.minRiskATR && rkS <= atr * s.maxRiskATR
          ? calcVPPositionQty(rkS, s, curEquity)
          : 0;

      const dirFilter = s.direction ?? 'both';
      const longSig =
        dirFilter !== 'short' &&
        canTrade &&
        longBiasOK &&
        lScore >= s.minScore &&
        qtyL > 0;
      const shortSig =
        dirFilter !== 'long' &&
        canTrade &&
        shortBiasOK &&
        sScore >= s.minScore &&
        qtyS > 0 &&
        !longSig;

      if (longSig) {
        const targetEst = roundToTick(bar.close + s.rr * rkL, s.tickSize);
        const sig: VPSignal = {
          index: i,
          time: bar.time,
          side: 'LONG',
          entry: bar.close,
          stop: slL,
          target: targetEst,
          qty: qtyL,
          score: lScore,
          atr,
          rvol,
          zoneHit: zL > 0,
          levelHits: longHits,
        };
        barSignals.push(sig);
        allSignals.push(sig);
        if (i < n - 1) {
          pendingOrder = {
            side: 'LONG',
            signalIndex: i,
            stopPrice: slL,
            riskPts: rkL,
            qty: qtyL,
            score: lScore,
          };
        }
      } else if (shortSig) {
        const targetEst = roundToTick(bar.close - s.rr * rkS, s.tickSize);
        const sig: VPSignal = {
          index: i,
          time: bar.time,
          side: 'SHORT',
          entry: bar.close,
          stop: slS,
          target: targetEst,
          qty: qtyS,
          score: sScore,
          atr,
          rvol,
          zoneHit: zS > 0,
          levelHits: shortHits,
        };
        barSignals.push(sig);
        allSignals.push(sig);
        if (i < n - 1) {
          pendingOrder = {
            side: 'SHORT',
            signalIndex: i,
            stopPrice: slS,
            riskPts: rkS,
            qty: qtyS,
            score: sScore,
          };
        }
      }
    }

    // ── 10. Create new volume-cluster zone AFTER scoring (cannot trigger on creation bar) ──
    const newZone = evaluateSpikeZoneCreation(
      bar,
      i,
      volMA[i],
      volSD[i],
      s.volMult,
      nextZoneId
    );
    if (newZone) {
      nextZoneId += 1;
      if (activeZones.length >= s.maxZones) {
        activeZones = activeZones.slice(activeZones.length - s.maxZones + 1);
      }
      activeZones = [...activeZones, newZone];
    }

    // Update equity curve & drawdown
    if (curEquity > peakEquity) peakEquity = curEquity;
    const dd = Math.max(0, peakEquity - curEquity);
    const ddPct = peakEquity > 0 ? (dd / peakEquity) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
    equityCurve.push({
      time: bar.time,
      equity: curEquity,
      drawdown: dd,
      drawdownPct: ddPct,
    });

    barOutputs[i] = {
      index: i,
      time: bar.time,
      atr,
      rvol,
      bias,
      biasEma,
      profile: latestProfile,
      levels: { pdh, pdl, onh, onl },
      zones: activeZones,
      signals: barSignals,
      daily: {
        tradingDayKey: currentFuturesDay,
        tradesToday,
        dayPnL,
        lossStreak,
        locked,
      },
    };
  }

  // Close any lingering position at the final bar close for complete backtest accounting
  if (openPos && n > 0) {
    const lastBar = bars[n - 1];
    closeOpenPosition(openPos, n - 1, lastBar.time, lastBar.close, 'OPEN_END');
    if (equityCurve.length > 0) {
      const lastEq = equityCurve[equityCurve.length - 1];
      lastEq.equity = realizedEquity;
      if (realizedEquity > peakEquity) peakEquity = realizedEquity;
      lastEq.drawdown = Math.max(0, peakEquity - realizedEquity);
      lastEq.drawdownPct = peakEquity > 0 ? (lastEq.drawdown / peakEquity) * 100 : 0;
      if (lastEq.drawdown > maxDrawdown) maxDrawdown = lastEq.drawdown;
      if (lastEq.drawdownPct > maxDrawdownPct) maxDrawdownPct = lastEq.drawdownPct;
    }
  }

  const wins = trades.filter((t) => t.netPnL > 0);
  const losses = trades.filter((t) => t.netPnL < 0);
  const breakevens = trades.filter((t) => t.netPnL === 0);
  const grossWinSum = wins.reduce((acc, t) => acc + t.netPnL, 0);
  const grossLossAbs = Math.abs(losses.reduce((acc, t) => acc + t.netPnL, 0));
  const netPnL = realizedEquity - s.initialCapital;

  const summary: VPBacktestSummary = {
    initialCapital: s.initialCapital,
    finalEquity: realizedEquity,
    netPnL,
    returnPct: s.initialCapital > 0 ? (netPnL / s.initialCapital) * 100 : 0,
    totalTrades: trades.length,
    wins: wins.length,
    losses: losses.length,
    breakevens: breakevens.length,
    winRatePct: trades.length > 0 ? (wins.length / trades.length) * 100 : 0,
    expectancy: trades.length > 0 ? netPnL / trades.length : 0,
    profitFactor: grossLossAbs > 0 ? grossWinSum / grossLossAbs : grossWinSum > 0 ? Infinity : 0,
    avgWin: wins.length > 0 ? grossWinSum / wins.length : 0,
    avgLoss: losses.length > 0 ? grossLossAbs / losses.length : 0,
    maxDrawdown,
    maxDrawdownPct,
    totalCommission,
    totalSwap,
    totalSpreadSlipCost,
    gapStopsCount,
    marginRejectedCount,
    subBar1mUsed,
  };

  return {
    bars: barOutputs,
    signals: allSignals,
    trades,
    equityCurve,
    summary,
    lastBar: barOutputs.length > 0 ? barOutputs[barOutputs.length - 1] : null,
  };
}

export function summarizeVPTrades(
  trades: readonly VPBacktestTrade[],
  equityCurve: readonly VPEquityPoint[],
  initialCapital: number,
  finalEquityOverride?: number
): VPBacktestSummary {
  const wins = trades.filter((t) => t.netPnL > 0);
  const losses = trades.filter((t) => t.netPnL < 0);
  const breakevens = trades.filter((t) => t.netPnL === 0);
  const grossWinSum = wins.reduce((acc, t) => acc + t.netPnL, 0);
  const grossLossAbs = Math.abs(losses.reduce((acc, t) => acc + t.netPnL, 0));
  const totalCommission = trades.reduce((acc, t) => acc + t.commission, 0);
  const totalSwap = trades.reduce((acc, t) => acc + (t.swapPaid ?? 0), 0);
  const totalSpreadSlipCost = trades.reduce((acc, t) => acc + (t.spreadCost ?? 0), 0);
  const gapStopsCount = trades.reduce((acc, t) => acc + (t.gapFill ? 1 : 0), 0);
  const finalEquity =
    finalEquityOverride ??
    (equityCurve.length > 0 ? equityCurve[equityCurve.length - 1].equity : initialCapital);
  const netPnL = finalEquity - initialCapital;

  let maxDrawdown = 0;
  let maxDrawdownPct = 0;
  for (let i = 0; i < equityCurve.length; i++) {
    if (equityCurve[i].drawdown > maxDrawdown) maxDrawdown = equityCurve[i].drawdown;
    if (equityCurve[i].drawdownPct > maxDrawdownPct) maxDrawdownPct = equityCurve[i].drawdownPct;
  }

  return {
    initialCapital,
    finalEquity,
    netPnL,
    returnPct: initialCapital > 0 ? (netPnL / initialCapital) * 100 : 0,
    totalTrades: trades.length,
    wins: wins.length,
    losses: losses.length,
    breakevens: breakevens.length,
    winRatePct: trades.length > 0 ? (wins.length / trades.length) * 100 : 0,
    expectancy: trades.length > 0 ? netPnL / trades.length : 0,
    profitFactor: grossLossAbs > 0 ? grossWinSum / grossLossAbs : grossWinSum > 0 ? Infinity : 0,
    avgWin: wins.length > 0 ? grossWinSum / wins.length : 0,
    avgLoss: losses.length > 0 ? grossLossAbs / losses.length : 0,
    maxDrawdown,
    maxDrawdownPct,
    totalCommission,
    totalSwap,
    totalSpreadSlipCost,
    gapStopsCount,
  };
}

export interface VPSlicedSnapshot {
  trades: VPBacktestTrade[];
  equityCurve: VPEquityPoint[];
  summary: VPBacktestSummary;
  activeTrade: VPBacktestTrade | null;
}

/**
 * Slices a completed VPZonesSRRunResult at `barIndex` so the interactive Bar Player
 * animates closed trades, open MTM equity, and KPIs progressively bar-by-bar at 60fps.
 */
export function sliceVPResultAtBar(
  result: VPZonesSRRunResult,
  barIndex: number
): VPSlicedSnapshot {
  if (result.bars.length === 0 || barIndex < 0) {
    return {
      trades: [],
      equityCurve: [],
      summary: result.summary,
      activeTrade: null,
    };
  }
  if (barIndex >= result.bars.length - 1) {
    return {
      trades: result.trades,
      equityCurve: result.equityCurve,
      summary: result.summary,
      activeTrade: null,
    };
  }

  const trades = result.trades.filter((t) => t.exitIndex <= barIndex);
  const activeTrade =
    result.trades.find((t) => t.entryIndex <= barIndex && t.exitIndex > barIndex) ?? null;
  const equityCurve = result.equityCurve.slice(0, barIndex + 1);
  const eqNow =
    equityCurve.length > 0
      ? equityCurve[equityCurve.length - 1].equity
      : result.summary.initialCapital;
  const summary = summarizeVPTrades(trades, equityCurve, result.summary.initialCapital, eqNow);

  return { trades, equityCurve, summary, activeTrade };
}

export interface VPTradeAnalytics {
  longCount: number;
  longWinRate: number;
  longNet: number;
  shortCount: number;
  shortWinRate: number;
  shortNet: number;
  bestTrade: number;
  worstTrade: number;
  maxWinStreak: number;
  maxLossStreak: number;
  grossPnL: number;
  totalCommission: number;
  totalSwap?: number;
  totalSpreadSlipCost?: number;
  gapStopsCount?: number;
  sessions: { label: string; count: number; winRate: number; netPnL: number }[];
  exits: { reason: VPTradeExitReason; count: number; netPnL: number }[];
}

export function computeVPAnalytics(
  trades: readonly VPBacktestTrade[],
  timezone = 'America/New_York'
): VPTradeAnalytics {
  let longCount = 0;
  let longWins = 0;
  let longNet = 0;
  let shortCount = 0;
  let shortWins = 0;
  let shortNet = 0;
  let bestTrade = 0;
  let worstTrade = 0;
  let curW = 0;
  let curL = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let grossPnL = 0;
  let totalCommission = 0;
  let totalSwap = 0;
  let totalSpreadSlipCost = 0;
  let gapStopsCount = 0;

  const sessBuckets = [
    { label: 'NY AM (09:30-11:30)', count: 0, wins: 0, net: 0 },
    { label: 'NY PM (13:30-15:45)', count: 0, wins: 0, net: 0 },
    { label: 'Extended / Overnight', count: 0, wins: 0, net: 0 },
  ];
  const exitMap = new Map<VPTradeExitReason, { count: number; net: number }>();

  for (const t of trades) {
    grossPnL += t.grossPnL;
    totalCommission += t.commission;
    totalSwap += t.swapPaid ?? 0;
    totalSpreadSlipCost += t.spreadCost ?? 0;
    if (t.gapFill) gapStopsCount += 1;
    if (t.netPnL > bestTrade) bestTrade = t.netPnL;
    if (t.netPnL < worstTrade) worstTrade = t.netPnL;

    if (t.netPnL > 0) {
      curW += 1;
      curL = 0;
      if (curW > maxWinStreak) maxWinStreak = curW;
    } else if (t.netPnL < 0) {
      curL += 1;
      curW = 0;
      if (curL > maxLossStreak) maxLossStreak = curL;
    } else {
      curW = 0;
      curL = 0;
    }

    if (t.side === 'LONG') {
      longCount += 1;
      longNet += t.netPnL;
      if (t.netPnL > 0) longWins += 1;
    } else {
      shortCount += 1;
      shortNet += t.netPnL;
      if (t.netPnL > 0) shortWins += 1;
    }

    const ny = getNYDateTimeParts(t.entryTime, timezone);
    const sIdx =
      ny.minutesOfDay >= 570 && ny.minutesOfDay < 690
        ? 0
        : ny.minutesOfDay >= 810 && ny.minutesOfDay < 945
        ? 1
        : 2;
    sessBuckets[sIdx].count += 1;
    if (t.netPnL > 0) sessBuckets[sIdx].wins += 1;
    sessBuckets[sIdx].net += t.netPnL;

    const ex = exitMap.get(t.exitReason) ?? { count: 0, net: 0 };
    ex.count += 1;
    ex.net += t.netPnL;
    exitMap.set(t.exitReason, ex);
  }

  return {
    longCount,
    longWinRate: longCount > 0 ? (longWins / longCount) * 100 : 0,
    longNet,
    shortCount,
    shortWinRate: shortCount > 0 ? (shortWins / shortCount) * 100 : 0,
    shortNet,
    bestTrade,
    worstTrade,
    maxWinStreak,
    maxLossStreak,
    grossPnL,
    totalCommission,
    totalSwap,
    totalSpreadSlipCost,
    gapStopsCount,
    sessions: sessBuckets.map((b) => ({
      label: b.label,
      count: b.count,
      winRate: b.count > 0 ? (b.wins / b.count) * 100 : 0,
      netPnL: b.net,
    })),
    exits: Array.from(exitMap.entries()).map(([reason, v]) => ({
      reason,
      count: v.count,
      netPnL: v.net,
    })),
  };
}

export interface VPMonteCarloSummary {
  runs: number;
  profitableProbPct: number;
  drawdownWarnProbPct: number;
  medianEquity: number;
  p95MaxDdPct: number;
}

export function runVPMonteCarlo(
  trades: readonly VPBacktestTrade[],
  initialCapital: number,
  maxAcceptableDdPct = 10,
  seedOffset = 1
): VPMonteCarloSummary | null {
  if (trades.length < 4) return null;
  const pnls = trades.map((t) => t.netPnL);
  const runs = 500;
  let profitable = 0;
  let ddWarn = 0;
  const endings: number[] = [];
  const maxDds: number[] = [];

  let s = (trades.length * 2654435761 + seedOffset * 1013904223) >>> 0;
  const nextRand = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const work = pnls.slice();
  for (let r = 0; r < runs; r++) {
    for (let i = work.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      const tmp = work[i];
      work[i] = work[j];
      work[j] = tmp;
    }
    let eq = initialCapital;
    let peak = initialCapital;
    let worstDdPct = 0;
    for (let i = 0; i < work.length; i++) {
      eq += work[i];
      if (eq > peak) peak = eq;
      const ddPct = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (ddPct > worstDdPct) worstDdPct = ddPct;
    }
    if (eq > initialCapital) profitable += 1;
    if (worstDdPct >= maxAcceptableDdPct) ddWarn += 1;
    endings.push(eq);
    maxDds.push(worstDdPct);
  }

  endings.sort((a, b) => a - b);
  maxDds.sort((a, b) => a - b);
  return {
    runs,
    profitableProbPct: (profitable / runs) * 100,
    drawdownWarnProbPct: (ddWarn / runs) * 100,
    medianEquity: endings[Math.floor(runs * 0.5)] ?? initialCapital,
    p95MaxDdPct: maxDds[Math.min(runs - 1, Math.floor(runs * 0.95))] ?? 0,
  };
}

export interface VPOptimizerCandidate {
  id: string;
  label: string;
  patch: Partial<VPZonesSRSettings>;
  summary: VPBacktestSummary;
  score: number;
}

export interface VPOptimizerReport {
  barsAnalyzed: number;
  candidates: VPOptimizerCandidate[];
  best: VPOptimizerCandidate;
}

export function runVPZonesOptimizer(
  bars: readonly VPCandle[],
  biasBars: readonly VPCandle[],
  baseSettings: VPZonesSRSettings
): VPOptimizerReport {
  const variants: Array<{ id: string; label: string; patch: Partial<VPZonesSRSettings> }> = [
    { id: 'current', label: 'Current Settings', patch: {} },
    {
      id: 'score2_rr2',
      label: 'More Setups (Min Score 2 · R:R 2.0)',
      patch: { minScore: 2, rr: 2.0, beR: 1.0 },
    },
    {
      id: 'score3_rr25',
      label: 'Sniper Confluence (Score 3 · R:R 2.5 · BE 1R)',
      patch: { minScore: 3, rr: 2.5, beR: 1.0 },
    },
    {
      id: 'no_be_runner',
      label: 'Pure Runner (BE Off · R:R 2.2 · Score 3)',
      patch: { minScore: 3, rr: 2.2, beR: 0 },
    },
    {
      id: 'rvol_relaxed',
      label: 'Relaxed RVOL (1.0x) + High Zone Weight (3)',
      patch: { rvolMin: 1.0, zoneWeight: 3, minScore: 3 },
    },
    {
      id: 'all_sessions',
      label: '24H Sessions (Session Filter Off · Score 3)',
      patch: { useSessionFilter: false, minScore: 3, rr: 2.0 },
    },
    {
      id: 'no_htf_bias',
      label: 'Counter-Trend Allowed (HTF Bias Off · Score 3)',
      patch: { useTrend: false, minScore: 3, rr: 2.0 },
    },
    {
      id: 'long_only',
      label: 'Long Only + HTF Bias',
      patch: { direction: 'long', useTrend: true },
    },
    {
      id: 'short_only',
      label: 'Short Only + HTF Bias',
      patch: { direction: 'short', useTrend: true },
    },
    {
      id: 'tight_wick',
      label: 'Strict Wick 0.35 + R:R 3.0',
      patch: { wickMin: 0.35, rr: 3.0, beR: 1.25 },
    },
  ];

  // Use tail <= 18,000 bars so 10-variant optimization completes rapidly on mobile
  const slice = bars.length > 18000 ? bars.slice(bars.length - 18000) : bars;
  const startT = slice[0]?.time ?? 0;
  const biasSlice = biasBars.filter((b) => b.time >= startT - 60 * 60 * 24 * 5);

  const candidates: VPOptimizerCandidate[] = variants.map((v) => {
    const res = runVPZonesSR(slice, biasSlice, { ...baseSettings, ...v.patch });
    const s = res.summary;
    const pfCapped = Number.isFinite(s.profitFactor) ? Math.min(5, s.profitFactor) : 4;
    const tradePenalty = s.totalTrades < 3 ? -45 : 0;
    const score =
      s.returnPct * 1.4 +
      pfCapped * 10 +
      s.winRatePct * 0.2 -
      s.maxDrawdownPct * 2.2 +
      tradePenalty;
    return {
      id: v.id,
      label: v.label,
      patch: v.patch,
      summary: s,
      score,
    };
  });

  candidates.sort((a, b) => b.score - a.score);
  return {
    barsAnalyzed: slice.length,
    candidates,
    best: candidates[0],
  };
}

// ---------------------------------------------------------------------------
// Streaming O(1)-Memory Backtest Accumulator & VP Zones S&R Streaming Engine
// ---------------------------------------------------------------------------

export interface VPStreamingBacktestResult {
  totalBarsProcessed: number;
  coverageStart: string;
  coverageEnd: string;
  summary: VPBacktestSummary;
  trades: VPBacktestTrade[];
  totalTradesRecorded: number;
  equityCurve: VPEquityPoint[];
  analytics: VPTradeAnalytics;
}

export class StreamingTradeStatsCollector {
  private readonly initialCapital: number;
  private readonly timezone: string;
  private readonly maxStoredTrades: number;

  public totalTrades = 0;
  public wins = 0;
  public losses = 0;
  public breakevens = 0;
  public grossWinSum = 0;
  public grossLossAbs = 0;
  public totalCommission = 0;
  public totalSwap = 0;
  public totalSpreadSlipCost = 0;
  public gapStopsCount = 0;
  public marginRejectedCount = 0;
  public newsBlockedCount = 0;
  public spreadRejectedCount = 0;
  public floatingStopsCount = 0;
  public reviewHalted = false;
  public subBar1mUsed = false;
  public grossPnL = 0;

  private longCount = 0;
  private longWins = 0;
  private longNet = 0;
  private shortCount = 0;
  private shortWins = 0;
  private shortNet = 0;
  private bestTrade = 0;
  private worstTrade = 0;
  private curW = 0;
  private curL = 0;
  private maxWinStreak = 0;
  private maxLossStreak = 0;

  private sessBuckets = [
    { label: 'NY AM (09:30-11:30)', count: 0, wins: 0, net: 0 },
    { label: 'NY PM (13:30-15:45)', count: 0, wins: 0, net: 0 },
    { label: 'Extended / Overnight', count: 0, wins: 0, net: 0 },
  ];
  private exitMap = new Map<VPTradeExitReason, { count: number; net: number }>();

  public storedTrades: VPBacktestTrade[] = [];
  public equityCurve: VPEquityPoint[] = [];
  private equityStride = 1;
  private peakEquity: number;
  public maxDrawdown = 0;
  public maxDrawdownPct = 0;

  constructor(initialCapital: number, timezone = 'America/New_York', maxStoredTrades = 2500) {
    this.initialCapital = initialCapital;
    this.timezone = timezone;
    this.maxStoredTrades = maxStoredTrades;
    this.peakEquity = initialCapital;
  }

  recordSwap(amount: number): void {
    if (amount > 0 && Number.isFinite(amount)) this.totalSwap += amount;
  }

  recordMarginReject(): void {
    this.marginRejectedCount += 1;
  }

  recordNewsBlock(): void {
    this.newsBlockedCount += 1;
  }

  recordSpreadReject(): void {
    this.spreadRejectedCount += 1;
  }

  markReviewHalted(): void {
    this.reviewHalted = true;
  }

  markSubBar1mUsed(): void {
    this.subBar1mUsed = true;
  }

  recordTrade(t: VPBacktestTrade): void {
    this.totalTrades += 1;
    this.grossPnL += t.grossPnL;
    this.totalCommission += t.commission;
    this.totalSpreadSlipCost += t.spreadCost ?? 0;
    if (t.gapFill) this.gapStopsCount += 1;
    if (t.exitReason === 'FLOAT_STOP') this.floatingStopsCount += 1;

    if (t.netPnL > 0) {
      this.wins += 1;
      this.grossWinSum += t.netPnL;
      this.curW += 1;
      this.curL = 0;
      if (this.curW > this.maxWinStreak) this.maxWinStreak = this.curW;
    } else if (t.netPnL < 0) {
      this.losses += 1;
      this.grossLossAbs += Math.abs(t.netPnL);
      this.curL += 1;
      this.curW = 0;
      if (this.curL > this.maxLossStreak) this.maxLossStreak = this.curL;
    } else {
      this.breakevens += 1;
      this.curW = 0;
      this.curL = 0;
    }

    if (t.netPnL > this.bestTrade) this.bestTrade = t.netPnL;
    if (t.netPnL < this.worstTrade) this.worstTrade = t.netPnL;

    if (t.side === 'LONG') {
      this.longCount += 1;
      this.longNet += t.netPnL;
      if (t.netPnL > 0) this.longWins += 1;
    } else {
      this.shortCount += 1;
      this.shortNet += t.netPnL;
      if (t.netPnL > 0) this.shortWins += 1;
    }

    const ny = getNYDateTimeParts(t.entryTime, this.timezone);
    const sIdx =
      ny.minutesOfDay >= 570 && ny.minutesOfDay < 690
        ? 0
        : ny.minutesOfDay >= 810 && ny.minutesOfDay < 945
        ? 1
        : 2;
    this.sessBuckets[sIdx].count += 1;
    if (t.netPnL > 0) this.sessBuckets[sIdx].wins += 1;
    this.sessBuckets[sIdx].net += t.netPnL;

    const ex = this.exitMap.get(t.exitReason) ?? { count: 0, net: 0 };
    ex.count += 1;
    ex.net += t.netPnL;
    this.exitMap.set(t.exitReason, ex);

    this.storedTrades.push(t);
    if (this.storedTrades.length > this.maxStoredTrades * 1.2) {
      this.storedTrades.splice(0, this.storedTrades.length - this.maxStoredTrades);
    }
  }

  recordEquity(barIndex: number, time: number, curEquity: number, forceRecord = false): void {
    if (curEquity > this.peakEquity) this.peakEquity = curEquity;
    const dd = Math.max(0, this.peakEquity - curEquity);
    const ddPct = this.peakEquity > 0 ? (dd / this.peakEquity) * 100 : 0;
    if (dd > this.maxDrawdown) this.maxDrawdown = dd;
    if (ddPct > this.maxDrawdownPct) this.maxDrawdownPct = ddPct;

    if (forceRecord || barIndex % this.equityStride === 0) {
      const pt: VPEquityPoint = { time, equity: curEquity, drawdown: dd, drawdownPct: ddPct };
      const last = this.equityCurve[this.equityCurve.length - 1];
      if (last && last.time === time) {
        this.equityCurve[this.equityCurve.length - 1] = pt;
      } else {
        this.equityCurve.push(pt);
        if (this.equityCurve.length >= 2000) {
          this.equityStride *= 2;
          this.equityCurve = this.equityCurve.filter((_, idx) => idx % 2 === 0);
        }
      }
    }
  }

  buildResult(
    totalBarsProcessed: number,
    firstBarTime: number,
    lastBarTime: number,
    realizedEquity: number
  ): VPStreamingBacktestResult {
    if (this.storedTrades.length > this.maxStoredTrades) {
      this.storedTrades = this.storedTrades.slice(this.storedTrades.length - this.maxStoredTrades);
    }
    const netPnL = realizedEquity - this.initialCapital;
    const summary: VPBacktestSummary = {
      initialCapital: this.initialCapital,
      finalEquity: realizedEquity,
      netPnL,
      returnPct: this.initialCapital > 0 ? (netPnL / this.initialCapital) * 100 : 0,
      totalTrades: this.totalTrades,
      wins: this.wins,
      losses: this.losses,
      breakevens: this.breakevens,
      winRatePct: this.totalTrades > 0 ? (this.wins / this.totalTrades) * 100 : 0,
      expectancy: this.totalTrades > 0 ? netPnL / this.totalTrades : 0,
      profitFactor:
        this.grossLossAbs > 0
          ? this.grossWinSum / this.grossLossAbs
          : this.grossWinSum > 0
          ? Infinity
          : 0,
      avgWin: this.wins > 0 ? this.grossWinSum / this.wins : 0,
      avgLoss: this.losses > 0 ? this.grossLossAbs / this.losses : 0,
      maxDrawdown: this.maxDrawdown,
      maxDrawdownPct: this.maxDrawdownPct,
      totalCommission: this.totalCommission,
      totalSwap: this.totalSwap,
      totalSpreadSlipCost: this.totalSpreadSlipCost,
      gapStopsCount: this.gapStopsCount,
      marginRejectedCount: this.marginRejectedCount,
      newsBlockedCount: this.newsBlockedCount,
      spreadRejectedCount: this.spreadRejectedCount,
      floatingStopsCount: this.floatingStopsCount,
      reviewHalted: this.reviewHalted,
      subBar1mUsed: this.subBar1mUsed,
    };

    const analytics: VPTradeAnalytics = {
      longCount: this.longCount,
      longWinRate: this.longCount > 0 ? (this.longWins / this.longCount) * 100 : 0,
      longNet: this.longNet,
      shortCount: this.shortCount,
      shortWinRate: this.shortCount > 0 ? (this.shortWins / this.shortCount) * 100 : 0,
      shortNet: this.shortNet,
      bestTrade: this.bestTrade,
      worstTrade: this.worstTrade,
      maxWinStreak: this.maxWinStreak,
      maxLossStreak: this.maxLossStreak,
      grossPnL: this.grossPnL,
      totalCommission: this.totalCommission,
      totalSwap: this.totalSwap,
      totalSpreadSlipCost: this.totalSpreadSlipCost,
      gapStopsCount: this.gapStopsCount,
      sessions: this.sessBuckets.map((b) => ({
        label: b.label,
        count: b.count,
        winRate: b.count > 0 ? (b.wins / b.count) * 100 : 0,
        netPnL: b.net,
      })),
      exits: Array.from(this.exitMap.entries()).map(([reason, v]) => ({
        reason,
        count: v.count,
        netPnL: v.net,
      })),
    };

    return {
      totalBarsProcessed,
      coverageStart: firstBarTime > 0 ? new Date(firstBarTime * 1000).toISOString().slice(0, 10) : '',
      coverageEnd: lastBarTime > 0 ? new Date(lastBarTime * 1000).toISOString().slice(0, 10) : '',
      summary,
      trades: this.storedTrades,
      totalTradesRecorded: this.totalTrades,
      equityCurve: this.equityCurve,
      analytics,
    };
  }

  buildSnapshot(
    totalBarsProcessed: number,
    firstBarTime: number,
    lastBarTime: number,
    realizedEquity: number
  ): VPStreamingBacktestResult {
    const res = this.buildResult(totalBarsProcessed, firstBarTime, lastBarTime, realizedEquity);
    return {
      ...res,
      trades: this.storedTrades.slice(-300),
      equityCurve: this.equityCurve.slice(),
    };
  }
}

export interface StreamingVPBotEngine {
  pushBar: (bar: VPCandle) => void;
  stepSubBar1m?: (bar1m: VPCandle) => void;
  getSnapshot?: () => VPStreamingBacktestResult;
  finalize: () => VPStreamingBacktestResult;
}

/**
 * O(1)-memory streaming VP Zones S&R engine producing identical trade logic and metrics
 * to `runVPZonesSR` across arbitrarily large datasets (6.79M+ bars).
 */
export function createStreamingVPZonesEngine(
  biasBars: readonly VPCandle[],
  partialSettings: Partial<VPZonesSRSettings> = {},
  maxStoredTrades = 2500
): StreamingVPBotEngine {
  const s: VPZonesSRSettings = { ...DEFAULT_VP_ZONES_SETTINGS, ...partialSettings };
  const biasEmaArr = computeEMASeries(biasBars, s.htfEmaLen);
  const biasPeriodSec = Math.max(60, s.htfTimeframeMinutes * 60);
  let biasCursor = -1;

  // Incremental ATR(14) state
  const atrPeriod = 14;
  let prevClose: number | null = null;
  let trSum = 0;
  let atrRma: number | null = null;

  // Incremental Rolling Volume(s.volLen) ring buffer
  const volLen = Math.max(1, s.volLen);
  const volRing = new Float64Array(volLen);
  let volRingPos = 0;
  let volSum = 0;
  let volSumSq = 0;

  // Bounded bar ring buffer for Volume Profile calculation (large threshold minimizes array splices)
  const keepBars = Math.max(s.vpLen + 16, 512);
  const maxBufBars = Math.max(4096, keepBars * 8);
  const barRing: VPCandle[] = [];
  const vpScratch = {
    buyVols: new Float64Array(Math.max(1, s.vpRows)),
    sellVols: new Float64Array(Math.max(1, s.vpRows)),
  };

  const onSessionParsed = parseSessionRangeMinutes(s.onSession);
  const flatSessionParsed = parseSessionRangeMinutes(s.flattenWindow);
  const sess1Parsed = parseSessionRangeMinutes(s.session1);
  const sess2Parsed = parseSessionRangeMinutes(s.session2);

  let currentFuturesDayInt = Number.MIN_SAFE_INTEGER;
  let riskFuturesDayInt = Number.MIN_SAFE_INTEGER;
  let prevSwapDayInt = Number.MIN_SAFE_INTEGER;
  let curDayHigh = -Infinity;
  let curDayLow = Infinity;
  let pdh: number | null = null;
  let pdl: number | null = null;

  let prevInOn = false;
  let onHighRunning = -Infinity;
  let onLowRunning = Infinity;
  let onh: number | null = null;
  let onl: number | null = null;

  let latestProfile: VPProfile | null = null;
  const recalcStep = Math.max(1, s.vpRecalc);
  let scheduledVpGlobalIdx = -1;
  let lastMaterializedVpGlobalIdx = -1;

  let activeZones: VPZone[] = [];
  let nextZoneId = 1;

  let realizedEquity = s.initialCapital;
  let dayStartEquity = s.initialCapital;
  let tradesToday = 0;
  let lossStreak = 0;
  let locked = false;

  let openPos: InternalOpenPosition | null = null;
  let pendingOrder: PendingEntryOrder | null = null;
  let nextTradeId = 1;
  let subBarManagedThisBar = false;

  const slippagePts = Math.max(0, s.slippageTicks) * Math.max(0, s.tickSize);
  const perSideCommPerUnit = Math.max(0, s.commissionPerContract);
  const swapRatePerLot = Math.max(0, s.overnightSwapPerLot ?? 0);
  const allowGapStop = Boolean(s.gapThroughStop);
  const stats = new StreamingTradeStatsCollector(s.initialCapital, s.timezone, maxStoredTrades);

  let barCount = 0;
  let firstBarTime = 0;
  let lastBar: VPCandle | null = null;

  const closeOpenPosition = (
    pos: InternalOpenPosition,
    exitIndex: number,
    exitTime: number,
    exitPrice: number,
    exitReason: VPTradeExitReason,
    exitCostPts = 0,
    gapFill = false
  ) => {
    const priceDiff = pos.side === 'LONG' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
    const grossPnL = priceDiff * pos.qty * s.pointValue;
    const exitCommission = perSideCommPerUnit * pos.qty;
    const entryCommission = perSideCommPerUnit * pos.qty;
    const commission = entryCommission + exitCommission;
    const spreadCost = (pos.entryCostPts + exitCostPts) * pos.qty * s.pointValue;
    const netPnL = grossPnL - commission - pos.swapPaid;

    realizedEquity += grossPnL - exitCommission;
    if (netPnL < 0) lossStreak += 1;
    else if (netPnL > 0) lossStreak = 0;

    const rMultiple = pos.riskPts > 0 ? priceDiff / pos.riskPts : 0;
    const { maeR, mfeR } = calcTradeExcursions(
      pos.side,
      pos.entryPrice,
      pos.riskPts,
      exitPrice,
      pos.minLow,
      pos.maxHigh
    );
    stats.recordTrade({
      id: pos.id,
      side: pos.side,
      signalIndex: pos.signalIndex,
      entryIndex: pos.entryIndex,
      exitIndex,
      entryTime: pos.entryTime,
      exitTime,
      entryPrice: pos.entryPrice,
      stopPrice: pos.stopPrice,
      targetPrice: pos.targetPrice,
      exitPrice,
      qty: pos.qty,
      score: pos.score,
      movedBE: pos.movedBE,
      exitReason,
      grossPnL,
      commission,
      swapPaid: pos.swapPaid,
      spreadCost,
      gapFill,
      netPnL,
      rMultiple,
      maeR,
      mfeR,
      barsHeld: Math.max(1, exitIndex - pos.entryIndex + 1),
    });
    openPos = null;
  };

  const executeExecutionStep = (
    stepBar: VPCandle,
    htfIdx: number,
    refAtr: number | null,
    fastNy: { minutesOfDay: number; futuresDayInt: number; swapDayInt: number; nyWeekday: number }
  ) => {
    if (fastNy.futuresDayInt !== riskFuturesDayInt) {
      riskFuturesDayInt = fastNy.futuresDayInt;
      const openMtm = openPos
        ? (openPos.side === 'LONG' ? stepBar.open - openPos.entryPrice : openPos.entryPrice - stepBar.open) *
          openPos.qty *
          s.pointValue
        : 0;
      dayStartEquity = realizedEquity + openMtm;
      tradesToday = 0;
      lossStreak = 0;
      locked = false;
    }

    if (openPos && swapRatePerLot > 0) {
      const swapUnits = calcRolloverSwapUnits(prevSwapDayInt, fastNy.swapDayInt);
      if (swapUnits > 0) {
        const swapCharge = swapRatePerLot * openPos.qty * swapUnits;
        realizedEquity -= swapCharge;
        openPos.swapPaid += swapCharge;
        stats.recordSwap(swapCharge);
      }
    }
    prevSwapDayInt = fastNy.swapDayInt;

    const inFlatStep = isMinutesInParsedSession(fastNy.minutesOfDay, flatSessionParsed);
    const inFridayCloseStep = isFridayPreCloseNY(fastNy.nyWeekday, fastNy.minutesOfDay, s.fridayFlatten);
    const execCost = getEffectiveExecutionCostPts(slippagePts, stepBar, refAtr, s);

    if (pendingOrder && !openPos) {
      if (!inFlatStep && !inFridayCloseStep && !locked) {
        const fillPrice =
          pendingOrder.side === 'LONG'
            ? stepBar.open + execCost.totalPts
            : stepBar.open - execCost.totalPts;
        const actualRisk =
          pendingOrder.side === 'LONG'
            ? fillPrice - pendingOrder.stopPrice
            : pendingOrder.stopPrice - fillPrice;

        const gapMinRisk =
          refAtr !== null && refAtr > 0 ? refAtr * Math.min(0.25, s.minRiskATR) : s.tickSize;
        if (actualRisk > 0 && actualRisk >= gapMinRisk) {
          const marginCheck = checkBrokerMarginQty(pendingOrder.qty, fillPrice, realizedEquity, s);
          if (marginCheck.marginRejected) {
            stats.recordMarginReject();
          } else if (marginCheck.qty > 0) {
            const targetPrice = roundToTick(
              pendingOrder.side === 'LONG'
                ? fillPrice + s.rr * actualRisk
                : fillPrice - s.rr * actualRisk,
              s.tickSize
            );
            const entryComm = perSideCommPerUnit * marginCheck.qty;
            realizedEquity -= entryComm;

            openPos = {
              id: nextTradeId++,
              side: pendingOrder.side,
              signalIndex: pendingOrder.signalIndex,
              entryIndex: htfIdx,
              entryTime: stepBar.time,
              entryPrice: fillPrice,
              stopPrice: pendingOrder.stopPrice,
              targetPrice,
              riskPts: actualRisk,
              qty: marginCheck.qty,
              score: pendingOrder.score,
              movedBE: false,
              minLow: fillPrice,
              maxHigh: fillPrice,
              entryCostPts: execCost.totalPts,
              swapPaid: 0,
            };
            tradesToday += 1;
          }
        }
      }
      pendingOrder = null;
    }

    if (openPos) {
      if (inFridayCloseStep) {
        const flatPx =
          openPos.side === 'LONG' ? stepBar.close - execCost.totalPts : stepBar.close + execCost.totalPts;
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'FRIDAY_FLAT', execCost.totalPts, false);
      } else if (inFlatStep) {
        const flatPx =
          openPos.side === 'LONG' ? stepBar.close - execCost.totalPts : stepBar.close + execCost.totalPts;
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'EOD_FLAT', execCost.totalPts, false);
      } else if (openPos.side === 'LONG') {
        if (stepBar.low <= openPos.stopPrice) {
          const isGap = stepBar.open <= openPos.stopPrice;
          const rawTrigger = allowGapStop && isGap ? stepBar.open : openPos.stopPrice;
          const exitPx = rawTrigger - execCost.totalPts;
          closeOpenPosition(
            openPos,
            htfIdx,
            stepBar.time,
            exitPx,
            openPos.movedBE ? 'BE' : 'SL',
            execCost.totalPts,
            allowGapStop && isGap
          );
        } else if (stepBar.high >= openPos.targetPrice) {
          closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
        } else {
          if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
          if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
          if (
            s.beR > 0 &&
            !openPos.movedBE &&
            stepBar.high >= openPos.entryPrice + s.beR * openPos.riskPts
          ) {
            openPos.stopPrice = openPos.entryPrice;
            openPos.movedBE = true;
          }
        }
      } else {
        if (stepBar.high >= openPos.stopPrice) {
          const isGap = stepBar.open >= openPos.stopPrice;
          const rawTrigger = allowGapStop && isGap ? stepBar.open : openPos.stopPrice;
          const exitPx = rawTrigger + execCost.totalPts;
          closeOpenPosition(
            openPos,
            htfIdx,
            stepBar.time,
            exitPx,
            openPos.movedBE ? 'BE' : 'SL',
            execCost.totalPts,
            allowGapStop && isGap
          );
        } else if (stepBar.low <= openPos.targetPrice) {
          closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
        } else {
          if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
          if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
          if (
            s.beR > 0 &&
            !openPos.movedBE &&
            stepBar.low <= openPos.entryPrice - s.beR * openPos.riskPts
          ) {
            openPos.stopPrice = openPos.entryPrice;
            openPos.movedBE = true;
          }
        }
      }
    }
  };

  const stepSubBar1m = (bar1m: VPCandle) => {
    stats.markSubBar1mUsed();
    subBarManagedThisBar = true;
    const nyFastSub = getNYFastDayAndMinutes(bar1m.time, s.timezone);
    executeExecutionStep(bar1m, barCount, atrRma, nyFastSub);
  };

  const pushBar = (bar: VPCandle) => {
    const i = barCount;
    barCount += 1;
    if (i === 0) firstBarTime = bar.time;
    lastBar = bar;

    // Maintain bounded candle window for VP calculation (always covers vpLen + recalcStep lookback)
    barRing.push(bar);
    if (barRing.length > maxBufBars) {
      barRing.splice(0, barRing.length - keepBars - recalcStep);
    }

    // Incremental ATR(14)
    const tr =
      prevClose === null
        ? Math.max(0, bar.high - bar.low)
        : Math.max(bar.high - bar.low, Math.abs(bar.high - prevClose), Math.abs(bar.low - prevClose));
    prevClose = bar.close;
    if (i < atrPeriod - 1) {
      trSum += tr;
    } else if (i === atrPeriod - 1) {
      trSum += tr;
      atrRma = trSum / atrPeriod;
    } else if (atrRma !== null) {
      atrRma = (atrRma * (atrPeriod - 1) + tr) / atrPeriod;
    }
    const atr = atrRma;

    // Incremental Volume SMA & STDEV & RVOL
    const v = Math.max(0, bar.volume || 0);
    if (i >= volLen) {
      const old = volRing[volRingPos];
      volSum -= old;
      volSumSq -= old * old;
    }
    volRing[volRingPos] = v;
    volRingPos = (volRingPos + 1) % volLen;
    volSum += v;
    volSumSq += v * v;

    let volMean: number | null = null;
    let volStdev: number | null = null;
    let rvol = 0;
    if (i >= volLen - 1) {
      volMean = volSum / volLen;
      volStdev = Math.sqrt(Math.max(0, volSumSq / volLen - volMean * volMean));
      rvol = volMean > 0 ? v / volMean : 0;
    }

    const nyFast = getNYFastDayAndMinutes(bar.time, s.timezone);
    const { minutesOfDay, futuresDayInt, nyWeekday } = nyFast;

    // 1. Trading day rollover
    if (futuresDayInt !== currentFuturesDayInt) {
      if (currentFuturesDayInt !== Number.MIN_SAFE_INTEGER && Number.isFinite(curDayHigh) && Number.isFinite(curDayLow)) {
        pdh = curDayHigh;
        pdl = curDayLow;
      }
      currentFuturesDayInt = futuresDayInt;
      curDayHigh = bar.high;
      curDayLow = bar.low;
    } else {
      if (bar.high > curDayHigh) curDayHigh = bar.high;
      if (bar.low < curDayLow) curDayLow = bar.low;
    }

    // 2. Overnight High/Low
    const inOn = isMinutesInParsedSession(minutesOfDay, onSessionParsed);
    if (inOn) {
      if (!prevInOn) {
        onHighRunning = bar.high;
        onLowRunning = bar.low;
      } else {
        if (bar.high > onHighRunning) onHighRunning = bar.high;
        if (bar.low < onLowRunning) onLowRunning = bar.low;
      }
    } else if (prevInOn && Number.isFinite(onHighRunning) && Number.isFinite(onLowRunning)) {
      onh = onHighRunning;
      onl = onLowRunning;
    }
    prevInOn = inOn;

    // 3. Session & flatten
    const inFlat = isMinutesInParsedSession(minutesOfDay, flatSessionParsed);
    const inFridayClose = isFridayPreCloseNY(nyWeekday, minutesOfDay, s.fridayFlatten);
    const inSess1 = isMinutesInParsedSession(minutesOfDay, sess1Parsed);
    const inSess2 = isMinutesInParsedSession(minutesOfDay, sess2Parsed);
    const sessOK = s.useSessionFilter ? inSess1 || inSess2 : true;

    // 4–5. Fill & manage position unless already stepped via real 1m sub-bars for this HTF candle
    if (!subBarManagedThisBar) {
      executeExecutionStep(bar, i, atr, nyFast);
    }
    subBarManagedThisBar = false;

    // 6. HTF Bias EMA
    while (
      biasCursor + 1 < biasBars.length &&
      biasBars[biasCursor + 1].time + biasPeriodSec <= bar.time
    ) {
      biasCursor += 1;
    }
    const biasEma = biasCursor >= 0 ? biasEmaArr[biasCursor] : null;

    // 7. Volume Profile schedule (materialized lazily only on candidate signal bars)
    const prevScheduledVpIdx = scheduledVpGlobalIdx;
    if (i >= s.vpLen - 1 && i % recalcStep === 0) {
      scheduledVpGlobalIdx = i;
    }

    // 8. Prune zones (avoid array allocation unless at least one zone is broken or expired)
    const atrVal = atr ?? 0;
    if (activeZones.length > 0) {
      let needsPrune = false;
      for (let zi = 0; zi < activeZones.length; zi++) {
        const z = activeZones[zi];
        if (
          (z.dir === 'DEMAND' && bar.close < z.bottom - 0.1 * atrVal) ||
          (z.dir === 'SUPPLY' && bar.close > z.top + 0.1 * atrVal) ||
          i - z.bornIndex > s.zoneLife
        ) {
          needsPrune = true;
          break;
        }
      }
      if (needsPrune) {
        const nextZ: VPZone[] = [];
        for (let zi = 0; zi < activeZones.length; zi++) {
          const z = activeZones[zi];
          const broken =
            (z.dir === 'DEMAND' && bar.close < z.bottom - 0.1 * atrVal) ||
            (z.dir === 'SUPPLY' && bar.close > z.top + 0.1 * atrVal);
          if (!broken && i - z.bornIndex <= s.zoneLife) nextZ.push(z);
        }
        activeZones = nextZ;
      }
    }

    // 9. Scoring & signal queueing
    const activePosSnapshot: InternalOpenPosition | null = openPos;
    const currentOpenMtm = activePosSnapshot
      ? (activePosSnapshot.side === 'LONG'
          ? bar.close - activePosSnapshot.entryPrice
          : activePosSnapshot.entryPrice - bar.close) *
        activePosSnapshot.qty *
        s.pointValue
      : 0;
    const curEquity = realizedEquity + currentOpenMtm;
    const dayPnL = curEquity - dayStartEquity;
    locked =
      locked ||
      dayPnL <= -s.dailyLossLimit ||
      lossStreak >= s.maxLossStreak ||
      tradesToday >= s.maxTradesPerDay;

    if (atr !== null && atr > 0 && sessOK && !inFlat && !inFridayClose && !locked && openPos === null && pendingOrder === null) {
      const barRange = bar.high - bar.low;
      if (barRange > 0) {
        const dirFilter = s.direction ?? 'both';
        const longBiasOK = dirFilter !== 'short' && (!s.useTrend || biasEma === null || bar.close > biasEma);
        const shortBiasOK = dirFilter !== 'long' && (!s.useTrend || biasEma === null || bar.close < biasEma);

        const isBullWick =
          longBiasOK &&
          bar.close > bar.open &&
          (bar.open - bar.low) / barRange >= s.wickMin;
        const isBearWick =
          shortBiasOK &&
          bar.close < bar.open &&
          (bar.high - bar.open) / barRange >= s.wickMin;

        if (isBullWick || isBearWick) {
          if (prevScheduledVpIdx >= 0 && lastMaterializedVpGlobalIdx !== prevScheduledVpIdx) {
            const endLocal = barRing.length - 1 - (i - prevScheduledVpIdx);
            const startLocal = Math.max(0, endLocal - s.vpLen + 1);
            const computed = computeVolumeProfileRange(
              barRing,
              startLocal,
              endLocal,
              s.vpRows,
              s.vaPct,
              false,
              vpScratch
            );
            if (computed) latestProfile = computed;
            lastMaterializedVpGlobalIdx = prevScheduledVpIdx;
          }
          const prevPoc = prevScheduledVpIdx >= 0 ? (latestProfile?.poc ?? null) : null;
          const prevVah = prevScheduledVpIdx >= 0 ? (latestProfile?.vah ?? null) : null;
          const prevVal = prevScheduledVpIdx >= 0 ? (latestProfile?.val ?? null) : null;

          const tol = atr * s.tolATR;
          const wickMinLow = bar.low + 0.5 * atr;
          const wickMaxHigh = bar.high - 0.5 * atr;
          const volPts = rvol >= s.rvolMin ? 1 : 0;

          if (isBullWick) {
            let zL = 0;
            for (let zIdx = 0; zIdx < activeZones.length; zIdx++) {
              const z = activeZones[zIdx];
              if (
                z.dir === 'DEMAND' &&
                bar.low <= z.top &&
                bar.close > z.top &&
                z.bottom <= wickMinLow
              ) {
                zL = s.zoneWeight;
                break;
              }
            }
            let lvL = 0;
            if (pdh !== null && bar.low <= pdh + tol && bar.close > pdh + tol && pdh - tol <= wickMinLow) lvL += 1;
            if (pdl !== null && bar.low <= pdl + tol && bar.close > pdl + tol && pdl - tol <= wickMinLow) lvL += 1;
            if (onh !== null && bar.low <= onh + tol && bar.close > onh + tol && onh - tol <= wickMinLow) lvL += 1;
            if (onl !== null && bar.low <= onl + tol && bar.close > onl + tol && onl - tol <= wickMinLow) lvL += 1;
            if (prevPoc !== null && bar.low <= prevPoc + tol && bar.close > prevPoc + tol && prevPoc - tol <= wickMinLow) lvL += 1;
            if (prevVah !== null && bar.low <= prevVah + tol && bar.close > prevVah + tol && prevVah - tol <= wickMinLow) lvL += 1;
            if (prevVal !== null && bar.low <= prevVal + tol && bar.close > prevVal + tol && prevVal - tol <= wickMinLow) lvL += 1;

            const lScore = zL + lvL > 0 ? zL + lvL + volPts : 0;
            if (lScore >= s.minScore) {
              const slL = roundToTick(bar.low - atr * s.slBufferATR, s.tickSize);
              const rkL = bar.close - slL;
              if (rkL >= atr * s.minRiskATR && rkL <= atr * s.maxRiskATR) {
                const qtyL = calcVPPositionQty(rkL, s, curEquity);
                if (qtyL > 0) {
                  pendingOrder = {
                    side: 'LONG',
                    signalIndex: i,
                    stopPrice: slL,
                    riskPts: rkL,
                    qty: qtyL,
                    score: lScore,
                  };
                }
              }
            }
          }

          if (isBearWick && !pendingOrder) {
            let zS = 0;
            for (let zIdx = 0; zIdx < activeZones.length; zIdx++) {
              const z = activeZones[zIdx];
              if (
                z.dir === 'SUPPLY' &&
                bar.high >= z.bottom &&
                bar.close < z.bottom &&
                z.top >= wickMaxHigh
              ) {
                zS = s.zoneWeight;
                break;
              }
            }
            let lvS = 0;
            if (pdh !== null && bar.high >= pdh - tol && bar.close < pdh - tol && pdh + tol >= wickMaxHigh) lvS += 1;
            if (pdl !== null && bar.high >= pdl - tol && bar.close < pdl - tol && pdl + tol >= wickMaxHigh) lvS += 1;
            if (onh !== null && bar.high >= onh - tol && bar.close < onh - tol && onh + tol >= wickMaxHigh) lvS += 1;
            if (onl !== null && bar.high >= onl - tol && bar.close < onl - tol && onl + tol >= wickMaxHigh) lvS += 1;
            if (prevPoc !== null && bar.high >= prevPoc - tol && bar.close < prevPoc - tol && prevPoc + tol >= wickMaxHigh) lvS += 1;
            if (prevVah !== null && bar.high >= prevVah - tol && bar.close < prevVah - tol && prevVah + tol >= wickMaxHigh) lvS += 1;
            if (prevVal !== null && bar.high >= prevVal - tol && bar.close < prevVal - tol && prevVal + tol >= wickMaxHigh) lvS += 1;

            const sScore = zS + lvS > 0 ? zS + lvS + volPts : 0;
            if (sScore >= s.minScore) {
              const slS = roundToTick(bar.high + atr * s.slBufferATR, s.tickSize);
              const rkS = slS - bar.close;
              if (rkS >= atr * s.minRiskATR && rkS <= atr * s.maxRiskATR) {
                const qtyS = calcVPPositionQty(rkS, s, curEquity);
                if (qtyS > 0) {
                  pendingOrder = {
                    side: 'SHORT',
                    signalIndex: i,
                    stopPrice: slS,
                    riskPts: rkS,
                    qty: qtyS,
                    score: sScore,
                  };
                }
              }
            }
          }
        }
      }
    }

    // 10. Create zone AFTER scoring
    const newZone = evaluateSpikeZoneCreation(bar, i, volMean, volStdev, s.volMult, nextZoneId);
    if (newZone) {
      nextZoneId += 1;
      if (activeZones.length >= s.maxZones) activeZones.shift();
      activeZones.push(newZone);
    }

    stats.recordEquity(i, bar.time, curEquity, false);
  };

  const getSnapshot = (): VPStreamingBacktestResult => {
    const openMtm =
      openPos && lastBar
        ? (openPos.side === 'LONG'
            ? lastBar.close - openPos.entryPrice
            : openPos.entryPrice - lastBar.close) *
          openPos.qty *
          s.pointValue
        : 0;
    return stats.buildSnapshot(barCount, firstBarTime, lastBar?.time ?? 0, realizedEquity + openMtm);
  };

  const finalize = (): VPStreamingBacktestResult => {
    pendingOrder = null;
    if (openPos && lastBar && barCount > 0) {
      closeOpenPosition(openPos, barCount - 1, lastBar.time, lastBar.close, 'OPEN_END');
    }
    if (lastBar && barCount > 0) {
      stats.recordEquity(barCount - 1, lastBar.time, realizedEquity, true);
    }
    return stats.buildResult(barCount, firstBarTime, lastBar?.time ?? 0, realizedEquity);
  };

  return { pushBar, stepSubBar1m, getSnapshot, finalize };
}
