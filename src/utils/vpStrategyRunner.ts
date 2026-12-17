import type {
  PendingICTSetup,
  PendingMSSSetup,
  StrategyId,
  StrategyParams,
  Timeframe,
} from '../types/trading';
import {
  calcRolloverSwapUnits,
  calcTradeExcursions,
  calcVPPositionQty,
  checkBrokerMarginQty,
  computeATRSeries,
  computeEMASeries,
  computeVolumeProfileRange,
  computeVolumeStatsSeries,
  createStreamingVPZonesEngine,
  DEFAULT_VP_ZONES_SETTINGS,
  evaluateSpikeZoneCreation,
  getEffectiveExecutionCostPts,
  getNYDateTimeParts,
  getNYFastDayAndMinutes,
  inferBarIntervalSec,
  isFridayPreCloseNY,
  isMinutesInParsedSession,
  isMinutesInSession,
  parseSessionRangeMinutes,
  roundToTick,
  runVPZonesSR,
  StreamingTradeStatsCollector,
  type StreamingVPBotEngine,
  type VPBacktestSummary,
  type VPBacktestTrade,
  type VPBarOutput,
  type VPCandle,
  type VPEquityPoint,
  type VPProfile,
  type VPSignal,
  type VPStreamingBacktestResult,
  type VPTradeExitReason,
  type VPZone,
  type VPZonesSRRunResult,
  type VPZonesSRSettings,
} from './vpZonesSR';
import { evaluateStrategyBar, STRATEGY_DESCRIPTIONS } from './strategies';
import {
  compilePineScript,
  createStreamingPineScriptEngine,
  PineScriptEvaluator,
  runPineScriptBacktest,
} from './pineScriptEngine';
import {
  GoldPart1Engine,
  isGoldPart1StrategyId,
  type GoldPart1StrategyId,
} from './goldPart1Strategies';
import { GoldSweepDeltaEngine } from './goldSweepDelta';
import { isNearMajorNewsNY } from './newsCalendar';

export type BuiltinVPBotStrategyId =
  | 'vp_zones'
  | 'gold_sweep_delta'
  | StrategyId
  | GoldPart1StrategyId;
export type VPBotStrategyId = BuiltinVPBotStrategyId | `pine:${string}`;

const CORE_TERMINAL_STRATEGY_IDS: ReadonlySet<string> = new Set<StrategyId>([
  'ict',
  'crt',
  'sr',
  'session',
  'mss_retest',
  'mss_momentum',
]);

export function isCoreTerminalStrategyId(id: string): id is StrategyId {
  return CORE_TERMINAL_STRATEGY_IDS.has(id);
}

export function isPineStrategyId(id: string): id is `pine:${string}` {
  return typeof id === 'string' && id.startsWith('pine:');
}

export interface VPBotStrategyOption {
  id: BuiltinVPBotStrategyId;
  shortLabel: string;
  title: string;
  summary: string;
}

export const VP_BOT_STRATEGIES: VPBotStrategyOption[] = [
  {
    id: 'vp_zones',
    shortLabel: 'VP Zones S&R',
    title: 'VP Zones S&R (Confluence)',
    summary:
      'Volume Profile POC/VAH/VAL + Volume-Cluster Zones + PDH/PDL + ONH/ONL with rejection score & non-repainting HTF EMA bias.',
  },
  {
    id: 'gold_sweep_delta',
    shortLabel: 'Gold Sweep + Delta (FTM 5K)',
    title: 'TuxTrade Gold Sweep + Delta (XAUUSD · FTM 2-Step Plus 5K)',
    summary:
      'Sweeps PDH/PDL or Asia H/L (18:00-03:00 NY) during 03:00-06:00 & 08:20-11:00 NY with 1m CVD divergence, 3-bar confirmation, $1 stop buffer, 2R TP (61s delay), ±5m news guard, $40 floating close, $100/day & $4,700 review floor.',
  },
  {
    id: 'gold_asian_sweep',
    shortLabel: 'Part 1 · Asian Sweep',
    title: 'Gold Part 1 · Asian Sweep (Judas Swing)',
    summary:
      'Marks Asian High/Low (00:00-07:00 UTC) and fades London/NY liquidity sweeps closing back inside with rejection wick + RVOL & >= 2.5R.',
  },
  {
    id: 'gold_trend_breakout',
    shortLabel: 'Part 1 · Trend Breakout',
    title: 'Gold Part 1 · Trend Breakout (ATR Trail)',
    summary:
      'Macro EMA 50/200 + ADX >= 18 + MACD alignment + 20-bar Donchian breakout with dynamic 3.0x ATR Chandelier trailing stop.',
  },
  {
    id: 'gold_vol_pullback',
    shortLabel: 'Part 1 · Vol Pullback',
    title: 'Gold Part 1 · Volatility Expansion Pullback',
    summary:
      'State machine: spots ATR expansion impulse with EMA trend & ADX, waits 1-3 counter-trend pullback bars, enters continuation breakout.',
  },
  {
    id: 'gold_overnight_drift',
    shortLabel: 'Part 1 · Overnight Drift',
    title: 'Gold Part 1 · Overnight / Session Drift',
    summary:
      'Captures US-close to London session drift (22:00-07:30 UTC) aligned with EMA 50/200 + VWAP + volatility spike guard & 1.8x ATR trail.',
  },
  {
    id: 'mss_retest',
    shortLabel: 'MSS Retest',
    title: STRATEGY_DESCRIPTIONS.mss_retest.title,
    summary: STRATEGY_DESCRIPTIONS.mss_retest.summary,
  },
  {
    id: 'mss_momentum',
    shortLabel: 'MSS Momentum',
    title: STRATEGY_DESCRIPTIONS.mss_momentum.title,
    summary: STRATEGY_DESCRIPTIONS.mss_momentum.summary,
  },
  {
    id: 'ict',
    shortLabel: 'ICT 2022',
    title: STRATEGY_DESCRIPTIONS.ict.title,
    summary: STRATEGY_DESCRIPTIONS.ict.summary,
  },
  {
    id: 'crt',
    shortLabel: 'CRT Sweep',
    title: STRATEGY_DESCRIPTIONS.crt.title,
    summary: STRATEGY_DESCRIPTIONS.crt.summary,
  },
  {
    id: 'sr',
    shortLabel: 'Pivot S&R',
    title: STRATEGY_DESCRIPTIONS.sr.title,
    summary: STRATEGY_DESCRIPTIONS.sr.summary,
  },
  {
    id: 'session',
    shortLabel: 'Session Break',
    title: STRATEGY_DESCRIPTIONS.session.title,
    summary: STRATEGY_DESCRIPTIONS.session.summary,
  },
];

export const DEFAULT_VP_STRATEGY_PARAMS: StrategyParams = {
  strategy: 'mss_retest',
  direction: 'both',
  ictLookback: 24,
  ictKillzone: true,
  crtMode: 'htf',
  crtBars: 24,
  srPivot: 7,
  srTol: 0.18,
  mssLookback: 18,
  mssConfirmBars: 8,
  htfBiasFilter: true,
  partialTP: false,
  atrRegimeGuard: true,
  sizingMode: 'lots',
  fixedLots: 1.0,
  riskPct: 1.0,
  minRR: 2.0,
  autoBE: true,
  maxDayTrades: 3,
};

interface InternalPos {
  id: number;
  side: 'LONG' | 'SHORT';
  signalIndex: number;
  entryIndex: number;
  entryTime: number;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  noFixedTp?: boolean;
  riskPts: number;
  qty: number;
  score: number;
  movedBE: boolean;
  minLow: number;
  maxHigh: number;
  entryCostPts: number;
  entrySpreadPts: number;
  swapPaid: number;
}

interface PendingOrder {
  side: 'LONG' | 'SHORT';
  signalIndex: number;
  stopPrice: number;
  targetPrice: number;
  noFixedTp?: boolean;
  riskPts: number;
  qty: number;
  score: number;
}

/**
 * Pure adapter that runs EITHER `VP Zones S&R` OR any of the 6 core TuxTrade
 * strategies (`mss_retest`, `mss_momentum`, `ict`, `crt`, `sr`, `session`)
 * through the same non-repainting next-bar-open backtest engine, custom lot
 * sizing, simulation account, commission/slippage, and VP chart overlays.
 */
export function runVPBotStrategy(params: {
  strategyId: VPBotStrategyId;
  bars: readonly VPCandle[];
  biasBars: readonly VPCandle[];
  timeframe: Timeframe;
  vpSettings: VPZonesSRSettings;
  strategyParams?: Partial<StrategyParams>;
  pineCode?: string;
  subBars1m?: readonly VPCandle[];
}): VPZonesSRRunResult {
  const { strategyId, bars, biasBars, timeframe, vpSettings, strategyParams, pineCode, subBars1m } =
    params;

  if (strategyId === 'vp_zones') {
    return runVPZonesSR(bars, biasBars, vpSettings, subBars1m);
  }

  if (isPineStrategyId(strategyId)) {
    return runPineScriptBacktest({
      code: pineCode || '',
      bars,
      biasBars,
      timeframe,
      vpSettings,
      subBars1m,
    }).result;
  }

  const isPart1 = isGoldPart1StrategyId(strategyId);
  const s: VPZonesSRSettings = { ...DEFAULT_VP_ZONES_SETTINGS, ...vpSettings };
  const mergedSP: StrategyParams = {
    ...DEFAULT_VP_STRATEGY_PARAMS,
    ...strategyParams,
    strategy: isPart1 || strategyId === 'gold_sweep_delta' ? 'mss_retest' : strategyId,
    direction: s.direction ?? strategyParams?.direction ?? 'both',
    minRR: Math.max(0.5, s.rr || strategyParams?.minRR || 2.0),
    autoBE: s.beR > 0,
    htfBiasFilter: Boolean(s.useTrend),
    maxDayTrades: Math.max(1, s.maxTradesPerDay || 3),
  };

  const part1Engine = isPart1 ? new GoldPart1Engine(strategyId, timeframe) : null;
  const sweepDeltaEngine = strategyId === 'gold_sweep_delta' ? new GoldSweepDeltaEngine() : null;
  const selfTimedSession =
    strategyId === 'gold_sweep_delta' ||
    strategyId === 'gold_asian_sweep' ||
    strategyId === 'gold_overnight_drift' ||
    strategyId === 'gold_trend_breakout';
  const disableEodFlatten =
    strategyId === 'gold_trend_breakout' || strategyId === 'gold_overnight_drift';

  const n = bars.length;
  const atrArr = computeATRSeries(bars, 14);
  const { sma: volMA, stdev: volSD, rvol: rvolArr } = computeVolumeStatsSeries(bars, s.volLen);
  const biasEmaArr = computeEMASeries(biasBars, s.htfEmaLen);
  const biasPeriodSec = Math.max(60, s.htfTimeframeMinutes * 60);
  let biasCursor = -1;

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

  let latestProfile: VPProfile | null = null;
  let activeZones: VPZone[] = [];
  let nextZoneId = 1;
  const vpScratch = {
    buyVols: new Float64Array(Math.max(1, s.vpRows)),
    sellVols: new Float64Array(Math.max(1, s.vpRows)),
  };

  let realizedEquity = s.initialCapital;
  let dayStartEquity = s.initialCapital;
  let tradesToday = 0;
  let lossStreak = 0;
  let locked = false;

  let openPos: InternalPos | null = null;
  const getOpenPos = (): InternalPos | null => openPos;
  let pendingOrder: PendingOrder | null = null;
  let pendingCloseAll = false;
  let pendingICT: PendingICTSetup | null = null;
  let pendingMSS: PendingMSSSetup | null = null;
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
  let newsBlockedCount = 0;
  let spreadRejectedCount = 0;
  let floatingStopsCount = 0;
  let reviewHalted = false;

  const closeOpenPosition = (
    pos: InternalPos,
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
    totalCommission += exitCommission;
    totalSpreadSlipCost += spreadCost;
    if (gapFill) gapStopsCount += 1;
    if (exitReason === 'FLOAT_STOP') floatingStopsCount += 1;

    if (netPnL < 0) lossStreak += 1;
    else if (netPnL > 0) lossStreak = 0;

    const riskDollars = pos.riskPts * pos.qty * s.pointValue;
    const rMultiple = riskDollars > 0 ? netPnL / riskDollars : 0;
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
      entrySpreadPts: pos.entrySpreadPts,
      gapFill,
      netPnL,
      rMultiple,
      maeR,
      mfeR,
      barsHeld: Math.max(1, exitIndex - pos.entryIndex + 1),
    });
  };

  const executeStrategyStep = (
    stepBar: VPCandle,
    htfIdx: number,
    refAtr: number | null,
    fastNy: { minutesOfDay: number; futuresDayInt: number; swapDayInt: number; nyWeekday: number },
    stepDurationSec: number
  ) => {
    if (fastNy.futuresDayInt !== riskFuturesDayInt) {
      riskFuturesDayInt = fastNy.futuresDayInt;
      tradesToday = 0;
      dayStartEquity = realizedEquity;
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

    if (s.reviewEquityFloor && s.reviewEquityFloor > 0 && realizedEquity <= s.reviewEquityFloor) {
      reviewHalted = true;
      locked = true;
    }

    const inFridayCloseStep = isFridayPreCloseNY(fastNy.nyWeekday, fastNy.minutesOfDay, s.fridayFlatten);
    const execCost = getEffectiveExecutionCostPts(slippagePts, stepBar, refAtr, s);
    const currentSpreadPts = execCost.halfSpreadPts * 2;
    const currentSpreadTicks = currentSpreadPts / Math.max(1e-6, s.tickSize);
    const spreadTooWide = Boolean(s.maxSpreadTicks && s.maxSpreadTicks > 0 && currentSpreadTicks > s.maxSpreadTicks);

    if (pendingCloseAll && openPos) {
      const flatPx = roundToTick(
        openPos.side === 'LONG' ? stepBar.open - execCost.totalPts : stepBar.open + execCost.totalPts,
        s.tickSize
      );
      closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'EOD_FLAT', execCost.totalPts, false);
      openPos = null;
    }
    pendingCloseAll = false;

    if (pendingOrder && !openPos && !locked && !reviewHalted && !inFridayCloseStep) {
      if (spreadTooWide) {
        spreadRejectedCount += 1;
      } else {
        const rawOpen = stepBar.open;
        const gappedPastStop =
          pendingOrder.side === 'LONG'
            ? rawOpen <= pendingOrder.stopPrice
            : rawOpen >= pendingOrder.stopPrice;

        if (!gappedPastStop) {
          const entryPx = roundToTick(
            pendingOrder.side === 'LONG' ? rawOpen + execCost.totalPts : rawOpen - execCost.totalPts,
            s.tickSize
          );
          const riskPts =
            pendingOrder.side === 'LONG'
              ? entryPx - pendingOrder.stopPrice
              : pendingOrder.stopPrice - entryPx;
          if (riskPts > 0) {
            const desiredQty = s.skipRiskExceedingMinLot
              ? calcVPPositionQty(riskPts, s, realizedEquity)
              : pendingOrder.qty;
            const marginCheck = checkBrokerMarginQty(desiredQty, entryPx, realizedEquity, s);
            if (marginCheck.marginRejected) {
              marginRejectedCount += 1;
            } else if (marginCheck.qty > 0) {
              const targetPx = roundToTick(
                pendingOrder.noFixedTp
                  ? pendingOrder.side === 'LONG'
                    ? entryPx + Math.max(10, s.rr * 4) * riskPts
                    : entryPx - Math.max(10, s.rr * 4) * riskPts
                  : pendingOrder.side === 'LONG'
                  ? Math.max(pendingOrder.targetPrice, entryPx + s.rr * riskPts)
                  : Math.min(pendingOrder.targetPrice, entryPx - s.rr * riskPts),
                s.tickSize
              );
              const entryComm = perSideCommPerUnit * marginCheck.qty;
              realizedEquity -= entryComm;
              totalCommission += entryComm;
              tradesToday += 1;
              openPos = {
                id: nextTradeId++,
                side: pendingOrder.side,
                signalIndex: pendingOrder.signalIndex,
                entryIndex: htfIdx,
                entryTime: stepBar.time,
                entryPrice: entryPx,
                stopPrice: pendingOrder.stopPrice,
                targetPrice: targetPx,
                noFixedTp: pendingOrder.noFixedTp,
                riskPts,
                qty: marginCheck.qty,
                score: pendingOrder.score,
                movedBE: false,
                minLow: entryPx,
                maxHigh: entryPx,
                entryCostPts: execCost.totalPts,
                entrySpreadPts: currentSpreadPts,
                swapPaid: 0,
              };
            }
          }
        }
      }
      pendingOrder = null;
    } else if (pendingOrder) {
      pendingOrder = null;
    }

    if (openPos) {
      const isFlattenWindow =
        !disableEodFlatten &&
        s.useSessionFilter &&
        timeframe !== '1d' &&
        timeframe !== '4h' &&
        isMinutesInSession(fastNy.minutesOfDay, s.flattenWindow);

      if (inFridayCloseStep) {
        const flatPx = roundToTick(
          openPos.side === 'LONG' ? stepBar.close - execCost.totalPts : stepBar.close + execCost.totalPts,
          s.tickSize
        );
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'FRIDAY_FLAT', execCost.totalPts, false);
        openPos = null;
      } else if (isFlattenWindow) {
        const flatPx = roundToTick(
          openPos.side === 'LONG' ? stepBar.close - execCost.totalPts : stepBar.close + execCost.totalPts,
          s.tickSize
        );
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'EOD_FLAT', execCost.totalPts, false);
        openPos = null;
      } else {
        const stopBeforeBar = openPos.stopPrice;
        const wasBE = openPos.movedBE;
        const floatLimitPts =
          s.floatingLossLimit && s.floatingLossLimit > 0 && openPos.qty * s.pointValue > 0
            ? s.floatingLossLimit / (openPos.qty * s.pointValue)
            : 0;
        const tpUnlocked =
          !(s.tpMinHoldSec && s.tpMinHoldSec > 0) ||
          stepBar.time + stepDurationSec - openPos.entryTime >= s.tpMinHoldSec;

        if (openPos.side === 'LONG') {
          const floatStopPx =
            floatLimitPts > 0 ? roundToTick(openPos.entryPrice - floatLimitPts, s.tickSize) : -Infinity;
          const hitFloatStop = floatLimitPts > 0 && floatStopPx > stopBeforeBar && stepBar.low <= floatStopPx;
          const hitStop = stepBar.low <= stopBeforeBar;
          const hitTarget = tpUnlocked && !openPos.noFixedTp && stepBar.high >= openPos.targetPrice;
          if (hitFloatStop) {
            const isGap = stepBar.open <= floatStopPx;
            const rawTrig = allowGapStop && isGap ? stepBar.open : floatStopPx;
            const exitPx = roundToTick(rawTrig - execCost.totalPts, s.tickSize);
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              exitPx,
              'FLOAT_STOP',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (hitStop) {
            const isGap = stepBar.open <= stopBeforeBar;
            const rawTrig = allowGapStop && isGap ? stepBar.open : stopBeforeBar;
            const exitPx = roundToTick(rawTrig - execCost.totalPts, s.tickSize);
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              exitPx,
              wasBE ? 'BE' : 'SL',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (hitTarget) {
            closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
            openPos = null;
          } else {
            if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
            if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
            if (
              s.beR > 0 &&
              !openPos.movedBE &&
              stepBar.high >= openPos.entryPrice + s.beR * openPos.riskPts
            ) {
              if (openPos.entryPrice > openPos.stopPrice) {
                openPos.stopPrice = openPos.entryPrice;
              }
              openPos.movedBE = true;
            }
          }
        } else {
          const floatStopPx =
            floatLimitPts > 0 ? roundToTick(openPos.entryPrice + floatLimitPts, s.tickSize) : Infinity;
          const hitFloatStop = floatLimitPts > 0 && floatStopPx < stopBeforeBar && stepBar.high >= floatStopPx;
          const hitStop = stepBar.high >= stopBeforeBar;
          const hitTarget = tpUnlocked && !openPos.noFixedTp && stepBar.low <= openPos.targetPrice;
          if (hitFloatStop) {
            const isGap = stepBar.open >= floatStopPx;
            const rawTrig = allowGapStop && isGap ? stepBar.open : floatStopPx;
            const exitPx = roundToTick(rawTrig + execCost.totalPts, s.tickSize);
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              exitPx,
              'FLOAT_STOP',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (hitStop) {
            const isGap = stepBar.open >= stopBeforeBar;
            const rawTrig = allowGapStop && isGap ? stepBar.open : stopBeforeBar;
            const exitPx = roundToTick(rawTrig + execCost.totalPts, s.tickSize);
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              exitPx,
              wasBE ? 'BE' : 'SL',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (hitTarget) {
            closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
            openPos = null;
          } else {
            if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
            if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
            if (
              s.beR > 0 &&
              !openPos.movedBE &&
              stepBar.low <= openPos.entryPrice - s.beR * openPos.riskPts
            ) {
              if (openPos.entryPrice < openPos.stopPrice) {
                openPos.stopPrice = openPos.entryPrice;
              }
              openPos.movedBE = true;
            }
          }
        }
      }
    }
  };

  for (let i = 0; i < n; i++) {
    const bar = bars[i];
    const ny = getNYDateTimeParts(bar.time, s.timezone);
    const nyFast = getNYFastDayAndMinutes(bar.time, s.timezone);
    const atr = atrArr[i];
    const refAtr = i > 0 ? atrArr[i - 1] : atr;
    const rvol = rvolArr[i];

    // Roll futures day (18:00 NY)
    if (ny.futuresDayKey !== currentFuturesDay) {
      if (currentFuturesDay !== '') {
        pdh = Number.isFinite(curDayHigh) ? curDayHigh : pdh;
        pdl = Number.isFinite(curDayLow) ? curDayLow : pdl;
      }
      currentFuturesDay = ny.futuresDayKey;
      curDayHigh = bar.high;
      curDayLow = bar.low;
    } else {
      if (bar.high > curDayHigh) curDayHigh = bar.high;
      if (bar.low < curDayLow) curDayLow = bar.low;
    }

    // Overnight 18:00-09:30 NY
    const inOn = isMinutesInSession(ny.minutesOfDay, s.onSession);
    if (inOn && !prevInOn) {
      onHighRunning = bar.high;
      onLowRunning = bar.low;
      onh = onHighRunning;
      onl = onLowRunning;
    } else if (inOn) {
      if (bar.high > onHighRunning) onHighRunning = bar.high;
      if (bar.low < onLowRunning) onLowRunning = bar.low;
      onh = onHighRunning;
      onl = onLowRunning;
    }
    prevInOn = inOn;

    // Non-repainting HTF EMA(50) bias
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

    // Update chart VP & zone overlays every N bars
    if (i === 0 || i % Math.max(1, s.vpRecalc) === 0 || i === n - 1) {
      const startIdx = Math.max(0, i - s.vpLen + 1);
      const needRows = n <= 5000 || i === n - 1;
      latestProfile = computeVolumeProfileRange(
        bars,
        startIdx,
        i,
        s.vpRows,
        s.vaPct,
        needRows,
        vpScratch
      );
    }

    if (activeZones.length > 0) {
      const surviving: VPZone[] = [];
      for (const z of activeZones) {
        if (i - z.bornIndex > s.zoneLife) continue;
        if (z.dir === 'DEMAND' && atr !== null && bar.close < z.bottom - 0.1 * atr) continue;
        if (z.dir === 'SUPPLY' && atr !== null && bar.close > z.top + 0.1 * atr) continue;
        surviving.push(z);
      }
      activeZones = surviving;
    }
    const createdZone = evaluateSpikeZoneCreation(bar, i, volMA[i], volSD[i], s.volMult, nextZoneId);
    if (createdZone) {
      nextZoneId += 1;
      activeZones = [...activeZones, createdZone];
      if (activeZones.length > s.maxZones) activeZones = activeZones.slice(activeZones.length - s.maxZones);
    }

    let ranSubBars = false;
    let barSubDeltaSum = 0;
    let hasBarSubDelta = false;
    if (hasSubBars && subBars1m) {
      const barEnd = i + 1 < n ? Math.min(bars[i + 1].time, bar.time + execIntervalSec) : bar.time + execIntervalSec;
      while (subCursor < subBars1m.length && subBars1m[subCursor].time < bar.time) {
        subCursor += 1;
      }
      while (subCursor < subBars1m.length && subBars1m[subCursor].time < barEnd) {
        const sub = subBars1m[subCursor];
        const subNyFast = getNYFastDayAndMinutes(sub.time, s.timezone);
        executeStrategyStep(sub, i, refAtr, subNyFast, 60);
        barSubDeltaSum += sub.close > sub.open ? sub.volume : sub.close < sub.open ? -sub.volume : 0;
        hasBarSubDelta = true;
        ranSubBars = true;
        subBar1mUsed = true;
        subCursor += 1;
      }
    }
    if (!ranSubBars) {
      executeStrategyStep(bar, i, atr, nyFast, execIntervalSec);
    }

    // 3. Evaluate daily lock + equity review floor
    if (s.reviewEquityFloor && s.reviewEquityFloor > 0 && realizedEquity <= s.reviewEquityFloor) {
      reviewHalted = true;
    }
    const dayPnL = realizedEquity - dayStartEquity;
    if (
      reviewHalted ||
      tradesToday >= s.maxTradesPerDay ||
      dayPnL <= -Math.abs(s.dailyLossLimit) ||
      lossStreak >= s.maxLossStreak
    ) {
      locked = true;
    }

    // 4. Evaluate selected strategy at closed bar i -> queues for bar i+1 open
    const barSignals: VPSignal[] = [];
    const isIntraday = timeframe === '1m' || timeframe === '5m' || timeframe === '15m';
    const inFridayClose = isFridayPreCloseNY(nyFast.nyWeekday, nyFast.minutesOfDay, s.fridayFlatten);
    const inSession =
      !inFridayClose &&
      (selfTimedSession ||
        !s.useSessionFilter ||
        !isIntraday ||
        isMinutesInSession(ny.minutesOfDay, s.session1) ||
        isMinutesInSession(ny.minutesOfDay, s.session2));

    const curOpenPos = getOpenPos();
    if (sweepDeltaEngine) {
      const sdOut = sweepDeltaEngine.stepBar(
        bar,
        Boolean(curOpenPos),
        s,
        hasBarSubDelta ? barSubDeltaSum : null
      );
      if (sdOut.signal && !curOpenPos && !locked && !reviewHalted && i < n - 1) {
        const sig = sdOut.signal;
        const newsHit = s.newsFilterEnabled
          ? isNearMajorNewsNY(bar.time, s.newsBufferMinutes ?? 5, s.timezone)
          : { blocked: false };
        if (newsHit.blocked) {
          newsBlockedCount += 1;
        } else {
          const dirOk =
            !s.direction ||
            s.direction === 'both' ||
            (s.direction === 'long' && sig.side === 'LONG') ||
            (s.direction === 'short' && sig.side === 'SHORT');
          const riskPts = Math.abs(bar.close - sig.stopPrice);
          const qty = dirOk ? calcVPPositionQty(riskPts, s, realizedEquity) : 0;
          const biasOk =
            !s.useTrend ||
            biasEma === null ||
            (sig.side === 'LONG' && bar.close > biasEma) ||
            (sig.side === 'SHORT' && bar.close < biasEma);

          if (qty > 0 && riskPts > 0 && biasOk) {
            const vpSig: VPSignal = {
              index: i,
              time: bar.time,
              side: sig.side,
              entry: bar.close,
              stop: sig.stopPrice,
              target: sig.targetPrice,
              qty,
              score: 5,
              atr: atr ?? 0,
              rvol,
              zoneHit: false,
              levelHits: [sig.reason],
            };
            barSignals.push(vpSig);
            allSignals.push(vpSig);
            pendingOrder = {
              side: sig.side,
              signalIndex: i,
              stopPrice: sig.stopPrice,
              targetPrice: sig.targetPrice,
              riskPts,
              qty,
              score: 5,
            };
          }
        }
      }
    } else if (part1Engine) {
      const p1Out = part1Engine.stepBar(bar, curOpenPos ? curOpenPos.side : null, s);
      if (curOpenPos) {
        if (p1Out.closeOpenReason) {
          pendingCloseAll = true;
        } else if (p1Out.trailingStopCand !== null) {
          if (curOpenPos.side === 'LONG') {
            if (p1Out.trailingStopCand >= bar.close) {
              pendingCloseAll = true;
            } else if (p1Out.trailingStopCand > curOpenPos.stopPrice) {
              curOpenPos.stopPrice = p1Out.trailingStopCand;
              if (p1Out.trailingStopCand >= curOpenPos.entryPrice) curOpenPos.movedBE = true;
            }
          } else {
            if (p1Out.trailingStopCand <= bar.close) {
              pendingCloseAll = true;
            } else if (p1Out.trailingStopCand < curOpenPos.stopPrice) {
              curOpenPos.stopPrice = p1Out.trailingStopCand;
              if (p1Out.trailingStopCand <= curOpenPos.entryPrice) curOpenPos.movedBE = true;
            }
          }
        }
      }
      if (p1Out.signal && !curOpenPos && !locked && inSession && i < n - 1) {
        const sig = p1Out.signal;
        const dirOk =
          !s.direction ||
          s.direction === 'both' ||
          (s.direction === 'long' && sig.side === 'LONG') ||
          (s.direction === 'short' && sig.side === 'SHORT');
        const riskPts = Math.abs(bar.close - sig.stopPrice);
        const qty = dirOk ? calcVPPositionQty(riskPts, s, realizedEquity) : 0;
        const biasOk =
          !s.useTrend ||
          biasEma === null ||
          (sig.side === 'LONG' && bar.close > biasEma) ||
          (sig.side === 'SHORT' && bar.close < biasEma);

        if (qty > 0 && riskPts > 0 && biasOk) {
          const vpSig: VPSignal = {
            index: i,
            time: bar.time,
            side: sig.side,
            entry: bar.close,
            stop: sig.stopPrice,
            target: sig.targetPrice,
            qty,
            score: 4,
            atr: p1Out.atr ?? atr ?? 0,
            rvol: p1Out.rvol,
            zoneHit: false,
            levelHits: [sig.reason],
          };
          barSignals.push(vpSig);
          allSignals.push(vpSig);
          pendingOrder = {
            side: sig.side,
            signalIndex: i,
            stopPrice: sig.stopPrice,
            targetPrice: sig.targetPrice,
            noFixedTp: sig.noFixedTp,
            riskPts,
            qty,
            score: 4,
          };
        }
      }
    } else {
      const evalRes = evaluateStrategyBar({
        bars: bars as VPCandle[],
        idx: i,
        activeTF: timeframe,
        strategyParams: mergedSP,
        pendingICT,
        pendingMSS,
        dayTradeCount: tradesToday,
        drawOverlays: false,
      });
      pendingICT = evalRes.nextPendingICT;
      pendingMSS = evalRes.nextPendingMSS;

      if (evalRes.signal && !openPos && !locked && inSession && i < n - 1) {
        const sig = evalRes.signal;
        const riskPts = Math.abs(sig.entry - sig.sl);
        const qty = calcVPPositionQty(riskPts, s, realizedEquity);
        if (qty > 0 && riskPts > 0) {
          // Optional HTF alignment check matches VP Bias if enabled
          const biasOk =
            !s.useTrend ||
            biasEma === null ||
            (sig.side === 'LONG' && bar.close > biasEma) ||
            (sig.side === 'SHORT' && bar.close < biasEma);

          if (biasOk) {
            const vpSig: VPSignal = {
              index: i,
              time: bar.time,
              side: sig.side,
              entry: sig.entry,
              stop: sig.sl,
              target:
                sig.side === 'LONG'
                  ? Math.max(sig.tp, sig.entry + s.rr * riskPts)
                  : Math.min(sig.tp, sig.entry - s.rr * riskPts),
              qty,
              score: 4,
              atr: atr ?? 0,
              rvol,
              zoneHit: false,
              levelHits: [sig.reason],
            };
            barSignals.push(vpSig);
            allSignals.push(vpSig);
            pendingOrder = {
              side: sig.side,
              signalIndex: i,
              stopPrice: sig.sl,
              targetPrice: vpSig.target,
              riskPts,
              qty,
              score: 4,
            };
          }
        }
      }
    }

    // 5. Update MTM equity & bar outputs
    let openUnrealized = 0;
    if (curOpenPos) {
      const diff =
        curOpenPos.side === 'LONG' ? bar.close - curOpenPos.entryPrice : curOpenPos.entryPrice - bar.close;
      openUnrealized = diff * curOpenPos.qty * s.pointValue;
    }
    const curEquity = realizedEquity + openUnrealized;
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
    newsBlockedCount,
    spreadRejectedCount,
    floatingStopsCount,
    reviewHalted,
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

// ---------------------------------------------------------------------------
// Live-Market Non-Repainting Paper Trading Engine (`START LIVE` mode)
// ---------------------------------------------------------------------------

export interface VPLiveOpenPosition {
  id: number;
  side: 'LONG' | 'SHORT';
  entryIndex: number;
  entryTime: number;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  noFixedTp?: boolean;
  riskPts: number;
  qty: number;
  score: number;
  movedBE: boolean;
  reason: string;
  minLow?: number;
  maxHigh?: number;
  entrySpreadPts?: number;
}

export interface VPLiveTradingState {
  active: boolean;
  startedAtBarTime: number;
  lastKnownBarTime: number;
  lastEvaluatedClosedBarTime: number;
  initialCapital: number;
  realizedEquity: number;
  peakEquity: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  dayKey: string;
  dayStartEquity: number;
  tradesToday: number;
  lossStreak: number;
  locked: boolean;
  reviewHalted?: boolean;
  newsBlockedCount?: number;
  spreadRejectedCount?: number;
  floatingStopsCount?: number;
  nextTradeId: number;
  openPos: VPLiveOpenPosition | null;
  pendingICT: PendingICTSetup | null;
  pendingMSS: PendingMSSSetup | null;
  trades: VPBacktestTrade[];
  signals: VPSignal[];
  equityCurve: VPEquityPoint[];
  lastSignalText: string | null;
}

export function createInitialLiveTradingState(
  bars: readonly VPCandle[],
  initialCapital: number,
  timezone = 'America/New_York'
): VPLiveTradingState {
  const lastBar = bars.length > 0 ? bars[bars.length - 1] : null;
  const prevClosedBar = bars.length >= 2 ? bars[bars.length - 2] : null;
  const lastTime = lastBar ? lastBar.time : Math.floor(Date.now() / 1000);
  const ny = getNYDateTimeParts(lastTime, timezone);
  return {
    active: true,
    startedAtBarTime: lastTime,
    lastKnownBarTime: lastTime,
    lastEvaluatedClosedBarTime: prevClosedBar ? prevClosedBar.time : 0,
    initialCapital,
    realizedEquity: initialCapital,
    peakEquity: initialCapital,
    maxDrawdown: 0,
    maxDrawdownPct: 0,
    dayKey: ny.futuresDayKey,
    dayStartEquity: initialCapital,
    tradesToday: 0,
    lossStreak: 0,
    locked: false,
    nextTradeId: 1,
    openPos: null,
    pendingICT: null,
    pendingMSS: null,
    trades: [],
    signals: [],
    equityCurve: [{ time: lastTime, equity: initialCapital, drawdown: 0, drawdownPct: 0 }],
    lastSignalText: null,
  };
}

/**
 * Evaluates a live market stream tick cleanly without intrabar lookahead:
 * - Only evaluates signals when a NEW bar timestamp opens (`lastBar.time > state.lastKnownBarTime`),
 *   running the selected strategy on the freshly CLOSED bar (`bars.length - 2`) and filling on `lastBar.open`.
 * - Every live tick manages SL, TP, BE @ 1R, NY EOD flatten, and unrealized MTM equity on `openPos`.
 */
export function stepLiveTradingEngine(params: {
  state: VPLiveTradingState;
  bars: readonly VPCandle[];
  biasBars: readonly VPCandle[];
  strategyId: VPBotStrategyId;
  timeframe: Timeframe;
  vpSettings: VPZonesSRSettings;
  strategyParams?: Partial<StrategyParams>;
  pineCode?: string;
}): VPLiveTradingState {
  const { state, bars, biasBars, strategyId, timeframe, vpSettings, strategyParams, pineCode } = params;
  if (!state.active || bars.length < 30) return state;

  const s: VPZonesSRSettings = { ...DEFAULT_VP_ZONES_SETTINGS, ...vpSettings };
  const slippagePts = Math.max(0, s.slippageTicks) * Math.max(0, s.tickSize);
  const perSideComm = Math.max(0, s.commissionPerContract);

  let next: VPLiveTradingState = {
    ...state,
    trades: state.trades.slice(),
    signals: state.signals.slice(),
    equityCurve: state.equityCurve.slice(),
    openPos: state.openPos ? { ...state.openPos } : null,
  };

  const curIdx = bars.length - 1;
  const curBar = bars[curIdx];
  const curNy = getNYDateTimeParts(curBar.time, s.timezone);

  // Reset daily counters on new NY futures trading day (unless halted for equity review)
  if (curNy.futuresDayKey !== next.dayKey) {
    next.dayKey = curNy.futuresDayKey;
    next.dayStartEquity = next.realizedEquity;
    next.tradesToday = 0;
    next.lossStreak = 0;
    next.locked = Boolean(next.reviewHalted);
  }

  const closeLivePosition = (exitPx: number, exitReason: VPTradeExitReason, barIdx: number, barTime: number) => {
    const pos = next.openPos;
    if (!pos) return;
    const diff = pos.side === 'LONG' ? exitPx - pos.entryPrice : pos.entryPrice - exitPx;
    const grossPnL = diff * pos.qty * s.pointValue;
    const exitComm = perSideComm * pos.qty;
    const commission = exitComm * 2;
    const netPnL = grossPnL - commission;

    next.realizedEquity += grossPnL - exitComm;
    if (netPnL < 0) next.lossStreak += 1;
    else if (netPnL > 0) next.lossStreak = 0;
    if (exitReason === 'FLOAT_STOP') {
      next.floatingStopsCount = (next.floatingStopsCount ?? 0) + 1;
    }

    const riskDollars = pos.riskPts * pos.qty * s.pointValue;
    const rMultiple = riskDollars > 0 ? netPnL / riskDollars : 0;
    const { maeR, mfeR } = calcTradeExcursions(
      pos.side,
      pos.entryPrice,
      pos.riskPts,
      exitPx,
      pos.minLow ?? pos.entryPrice,
      pos.maxHigh ?? pos.entryPrice
    );

    next.trades.push({
      id: pos.id,
      side: pos.side,
      signalIndex: pos.entryIndex - 1,
      entryIndex: pos.entryIndex,
      exitIndex: barIdx,
      entryTime: pos.entryTime,
      exitTime: barTime,
      entryPrice: pos.entryPrice,
      stopPrice: pos.stopPrice,
      targetPrice: pos.targetPrice,
      exitPrice: exitPx,
      qty: pos.qty,
      score: pos.score,
      movedBE: pos.movedBE,
      exitReason,
      grossPnL,
      commission,
      netPnL,
      rMultiple,
      maeR,
      mfeR,
      barsHeld: Math.max(1, barIdx - pos.entryIndex + 1),
      entrySpreadPts: pos.entrySpreadPts,
    });
    next.openPos = null;
    next.lastSignalText = `LIVE EXIT ${pos.side} (${exitReason}) ${netPnL >= 0 ? '+' : '-'}$${Math.abs(netPnL).toFixed(2)}`;
  };

  // 1. Check active position against latest live candle tick
  const disableEodFlatten =
    strategyId === 'gold_trend_breakout' || strategyId === 'gold_overnight_drift';
  if (next.openPos) {
    const pos = next.openPos;
    const isIntraday = timeframe === '1m' || timeframe === '5m' || timeframe === '15m';
    const isFlatten =
      !disableEodFlatten &&
      s.useSessionFilter &&
      isIntraday &&
      isMinutesInSession(curNy.minutesOfDay, s.flattenWindow);

    if (isFlatten) {
      const flatPx = roundToTick(
        pos.side === 'LONG' ? curBar.close - slippagePts : curBar.close + slippagePts,
        s.tickSize
      );
      closeLivePosition(flatPx, 'EOD_FLAT', curIdx, curBar.time);
    } else {
      const stopBefore = pos.stopPrice;
      const wasBE = pos.movedBE;
      const floatLimitPts =
        s.floatingLossLimit && s.floatingLossLimit > 0 && pos.qty * s.pointValue > 0
          ? s.floatingLossLimit / (pos.qty * s.pointValue)
          : 0;
      const barSpan = timeframe === '1m' ? 60 : timeframe === '5m' ? 300 : timeframe === '15m' ? 900 : 3600;
      const tpUnlocked =
        !(s.tpMinHoldSec && s.tpMinHoldSec > 0) ||
        curBar.time + barSpan - pos.entryTime >= s.tpMinHoldSec;

      if (pos.side === 'LONG') {
        const floatStopPx =
          floatLimitPts > 0 ? roundToTick(pos.entryPrice - floatLimitPts, s.tickSize) : -Infinity;
        const hitFloatStop = floatLimitPts > 0 && floatStopPx > stopBefore && curBar.low <= floatStopPx;
        const hitStop = curBar.low <= stopBefore;
        const hitTP = tpUnlocked && !pos.noFixedTp && curBar.high >= pos.targetPrice;
        if (hitFloatStop) {
          closeLivePosition(roundToTick(floatStopPx - slippagePts, s.tickSize), 'FLOAT_STOP', curIdx, curBar.time);
        } else if (hitStop) {
          closeLivePosition(roundToTick(stopBefore - slippagePts, s.tickSize), wasBE ? 'BE' : 'SL', curIdx, curBar.time);
        } else if (hitTP) {
          closeLivePosition(pos.targetPrice, 'TP', curIdx, curBar.time);
        } else {
          pos.minLow = Math.min(pos.minLow ?? pos.entryPrice, curBar.low);
          pos.maxHigh = Math.max(pos.maxHigh ?? pos.entryPrice, curBar.high);
          if (s.beR > 0 && !pos.movedBE && curBar.high >= pos.entryPrice + s.beR * pos.riskPts) {
            if (pos.entryPrice > pos.stopPrice) pos.stopPrice = pos.entryPrice;
            pos.movedBE = true;
          }
        }
      } else {
        const floatStopPx =
          floatLimitPts > 0 ? roundToTick(pos.entryPrice + floatLimitPts, s.tickSize) : Infinity;
        const hitFloatStop = floatLimitPts > 0 && floatStopPx < stopBefore && curBar.high >= floatStopPx;
        const hitStop = curBar.high >= stopBefore;
        const hitTP = tpUnlocked && !pos.noFixedTp && curBar.low <= pos.targetPrice;
        if (hitFloatStop) {
          closeLivePosition(roundToTick(floatStopPx + slippagePts, s.tickSize), 'FLOAT_STOP', curIdx, curBar.time);
        } else if (hitStop) {
          closeLivePosition(roundToTick(stopBefore + slippagePts, s.tickSize), wasBE ? 'BE' : 'SL', curIdx, curBar.time);
        } else if (hitTP) {
          closeLivePosition(pos.targetPrice, 'TP', curIdx, curBar.time);
        } else {
          pos.minLow = Math.min(pos.minLow ?? pos.entryPrice, curBar.low);
          pos.maxHigh = Math.max(pos.maxHigh ?? pos.entryPrice, curBar.high);
          if (s.beR > 0 && !pos.movedBE && curBar.low <= pos.entryPrice - s.beR * pos.riskPts) {
            if (pos.entryPrice < pos.stopPrice) pos.stopPrice = pos.entryPrice;
            pos.movedBE = true;
          }
        }
      }
    }
  }

  // Evaluate daily risk lock & review floor
  if (s.reviewEquityFloor && s.reviewEquityFloor > 0 && next.realizedEquity <= s.reviewEquityFloor) {
    next.reviewHalted = true;
    next.locked = true;
  }
  const dayPnL = next.realizedEquity - next.dayStartEquity;
  if (
    next.reviewHalted ||
    next.tradesToday >= s.maxTradesPerDay ||
    dayPnL <= -Math.abs(s.dailyLossLimit) ||
    next.lossStreak >= s.maxLossStreak
  ) {
    next.locked = true;
  }

  // 2. When a NEW bar opens, evaluate the newly closed bar (`curIdx - 1`) without repainting!
  if (curBar.time > next.lastKnownBarTime && curIdx >= 2) {
    const closedIdx = curIdx - 1;
    const closedBar = bars[closedIdx];
    next.lastKnownBarTime = curBar.time;

    // Manage Part 1 trailing stop / scheduled session exit on freshly closed bar while position is open
    if (
      closedBar.time > next.lastEvaluatedClosedBarTime &&
      next.openPos &&
      isGoldPart1StrategyId(strategyId)
    ) {
      next.lastEvaluatedClosedBarTime = closedBar.time;
      const evalSliceStart = Math.max(0, curIdx - 350);
      const p1Live = new GoldPart1Engine(strategyId, timeframe);
      let lastOut: ReturnType<GoldPart1Engine['stepBar']> | null = null;
      for (let k = evalSliceStart; k <= closedIdx; k++) {
        lastOut = p1Live.stepBar(bars[k], k === closedIdx ? next.openPos.side : null, s);
      }
      if (lastOut) {
        const pos = next.openPos;
        if (lastOut.closeOpenReason) {
          const flatPx = roundToTick(
            pos.side === 'LONG' ? curBar.open - slippagePts : curBar.open + slippagePts,
            s.tickSize
          );
          closeLivePosition(flatPx, 'EOD_FLAT', curIdx, curBar.time);
        } else if (lastOut.trailingStopCand !== null) {
          if (pos.side === 'LONG') {
            if (lastOut.trailingStopCand >= closedBar.close) {
              closeLivePosition(roundToTick(curBar.open - slippagePts, s.tickSize), pos.movedBE ? 'BE' : 'SL', curIdx, curBar.time);
            } else if (lastOut.trailingStopCand > pos.stopPrice) {
              pos.stopPrice = lastOut.trailingStopCand;
              if (lastOut.trailingStopCand >= pos.entryPrice) pos.movedBE = true;
            }
          } else {
            if (lastOut.trailingStopCand <= closedBar.close) {
              closeLivePosition(roundToTick(curBar.open + slippagePts, s.tickSize), pos.movedBE ? 'BE' : 'SL', curIdx, curBar.time);
            } else if (lastOut.trailingStopCand < pos.stopPrice) {
              pos.stopPrice = lastOut.trailingStopCand;
              if (lastOut.trailingStopCand <= pos.entryPrice) pos.movedBE = true;
            }
          }
        }
      }
    }

    if (
      closedBar.time > next.lastEvaluatedClosedBarTime &&
      !next.openPos &&
      !next.locked
    ) {
      next.lastEvaluatedClosedBarTime = closedBar.time;

      let detectedSig: VPSignal | null = null;
      let detectedNoFixedTp = false;
      let detectedKeepTarget = false;
      if (strategyId === 'vp_zones') {
        const res = runVPZonesSR(bars.slice(0, curIdx), biasBars, s);
        const lastOut = res.bars[closedIdx];
        if (lastOut && lastOut.signals.length > 0) {
          detectedSig = lastOut.signals[lastOut.signals.length - 1];
        }
      } else if (isPineStrategyId(strategyId)) {
        const compiled = compilePineScript(pineCode || '');
        const evaluator = new PineScriptEvaluator(compiled);
        const evalSliceStart = Math.max(0, curIdx - 350);
        let lastEvalSignals: ReturnType<PineScriptEvaluator['stepBar']>['signals'] = [];
        for (let k = evalSliceStart; k <= closedIdx; k++) {
          const out = evaluator.stepBar(bars[k], 0);
          if (k === closedIdx) lastEvalSignals = out.signals;
        }
        const entrySig = lastEvalSignals.find((sg) => sg.action === 'entry');
        if (entrySig) {
          const atrNow = computeATRSeries(bars.slice(Math.max(0, closedIdx - 30), curIdx), 14);
          const atrVal = atrNow[atrNow.length - 1] || Math.max(s.tickSize * 4, closedBar.high - closedBar.low);
          const fallbackStop =
            entrySig.side === 'LONG'
              ? closedBar.close - atrVal * 1.5
              : closedBar.close + atrVal * 1.5;
          const stopPx = roundToTick(entrySig.stopPrice ?? fallbackStop, s.tickSize);
          const riskPts = Math.abs(closedBar.close - stopPx);
          const qty = calcVPPositionQty(riskPts, s, next.realizedEquity);
          if (qty > 0 && riskPts > 0) {
            const hasExplicitTarget = Boolean(entrySig.targetPrice !== undefined && entrySig.hasExplicitLimit);
            detectedNoFixedTp = !hasExplicitTarget && compiled.hasDynamicExitManagement;
            detectedKeepTarget = hasExplicitTarget;
            detectedSig = {
              index: closedIdx,
              time: closedBar.time,
              side: entrySig.side,
              entry: closedBar.close,
              stop: stopPx,
              target: roundToTick(
                entrySig.targetPrice ??
                  (entrySig.side === 'LONG'
                    ? closedBar.close + (detectedNoFixedTp ? Math.max(10, s.rr * 4) : s.rr) * riskPts
                    : closedBar.close - (detectedNoFixedTp ? Math.max(10, s.rr * 4) : s.rr) * riskPts),
                s.tickSize
              ),
              qty,
              score: 4,
              atr: atrVal,
              rvol: 1,
              zoneHit: false,
              levelHits: [entrySig.reason],
            };
          }
        }
      } else if (strategyId === 'gold_sweep_delta') {
        const evalSliceStart = Math.max(0, curIdx - 350);
        const sdLive = new GoldSweepDeltaEngine();
        let lastOut: ReturnType<GoldSweepDeltaEngine['stepBar']> | null = null;
        for (let k = evalSliceStart; k <= closedIdx; k++) {
          lastOut = sdLive.stepBar(bars[k], false, s);
        }
        const sig = lastOut?.signal;
        if (sig) {
          const newsHit = s.newsFilterEnabled
            ? isNearMajorNewsNY(closedBar.time, s.newsBufferMinutes ?? 5, s.timezone)
            : { blocked: false };
          if (newsHit.blocked) {
            next.newsBlockedCount = (next.newsBlockedCount ?? 0) + 1;
            next.lastSignalText = `NEWS GUARD BLOCKED (${newsHit.eventName})`;
          } else {
            const dirOk =
              !s.direction ||
              s.direction === 'both' ||
              (s.direction === 'long' && sig.side === 'LONG') ||
              (s.direction === 'short' && sig.side === 'SHORT');
            const riskPts = Math.abs(closedBar.close - sig.stopPrice);
            const qty = dirOk ? calcVPPositionQty(riskPts, s, next.realizedEquity) : 0;
            if (qty > 0 && riskPts > 0) {
              detectedKeepTarget = true;
              detectedSig = {
                index: closedIdx,
                time: closedBar.time,
                side: sig.side,
                entry: closedBar.close,
                stop: sig.stopPrice,
                target: sig.targetPrice,
                qty,
                score: 5,
                atr: 0,
                rvol: 1,
                zoneHit: false,
                levelHits: [sig.reason],
              };
            }
          }
        }
      } else if (isGoldPart1StrategyId(strategyId)) {
        const evalSliceStart = Math.max(0, curIdx - 350);
        const p1Live = new GoldPart1Engine(strategyId, timeframe);
        let lastOut: ReturnType<GoldPart1Engine['stepBar']> | null = null;
        for (let k = evalSliceStart; k <= closedIdx; k++) {
          lastOut = p1Live.stepBar(bars[k], null, s);
        }
        const sig = lastOut?.signal;
        if (sig) {
          const dirOk =
            !s.direction ||
            s.direction === 'both' ||
            (s.direction === 'long' && sig.side === 'LONG') ||
            (s.direction === 'short' && sig.side === 'SHORT');
          const riskPts = Math.abs(closedBar.close - sig.stopPrice);
          const qty = dirOk ? calcVPPositionQty(riskPts, s, next.realizedEquity) : 0;
          if (qty > 0 && riskPts > 0) {
            detectedNoFixedTp = Boolean(sig.noFixedTp);
            detectedKeepTarget = !sig.noFixedTp;
            detectedSig = {
              index: closedIdx,
              time: closedBar.time,
              side: sig.side,
              entry: closedBar.close,
              stop: sig.stopPrice,
              target: sig.targetPrice,
              qty,
              score: 4,
              atr: lastOut?.atr ?? 0,
              rvol: lastOut?.rvol ?? 1,
              zoneHit: false,
              levelHits: [sig.reason],
            };
          }
        }
      } else {
        const mergedSP: StrategyParams = {
          ...DEFAULT_VP_STRATEGY_PARAMS,
          ...strategyParams,
          strategy: strategyId,
          direction: s.direction ?? strategyParams?.direction ?? 'both',
          minRR: Math.max(0.5, s.rr || strategyParams?.minRR || 2.0),
          autoBE: s.beR > 0,
          htfBiasFilter: Boolean(s.useTrend),
          maxDayTrades: Math.max(1, s.maxTradesPerDay || 3),
        };
        const evalOut = evaluateStrategyBar({
          bars: bars.slice(0, curIdx) as VPCandle[],
          idx: closedIdx,
          activeTF: timeframe,
          strategyParams: mergedSP,
          pendingICT: next.pendingICT,
          pendingMSS: next.pendingMSS,
          dayTradeCount: next.tradesToday,
          drawOverlays: false,
        });
        next.pendingICT = evalOut.nextPendingICT;
        next.pendingMSS = evalOut.nextPendingMSS;
        if (evalOut.signal) {
          const sig = evalOut.signal;
          const riskPts = Math.abs(sig.entry - sig.sl);
          const qty = calcVPPositionQty(riskPts, s, next.realizedEquity);
          if (qty > 0 && riskPts > 0) {
            detectedSig = {
              index: closedIdx,
              time: closedBar.time,
              side: sig.side,
              entry: sig.entry,
              stop: sig.sl,
              target:
                sig.side === 'LONG'
                  ? Math.max(sig.tp, sig.entry + s.rr * riskPts)
                  : Math.min(sig.tp, sig.entry - s.rr * riskPts),
              qty,
              score: 4,
              atr: 0,
              rvol: 1,
              zoneHit: false,
              levelHits: [sig.reason],
            };
          }
        }
      }

      if (detectedSig) {
        const newsHit =
          strategyId !== 'gold_sweep_delta' && s.newsFilterEnabled
            ? isNearMajorNewsNY(closedBar.time, s.newsBufferMinutes ?? 5, s.timezone)
            : { blocked: false };
        const execCost = getEffectiveExecutionCostPts(slippagePts, curBar, null, s);
        const currentSpreadPts = execCost.halfSpreadPts * 2;
        const currentSpreadTicks = currentSpreadPts / Math.max(1e-6, s.tickSize);
        const spreadTooWide = Boolean(
          s.maxSpreadTicks && s.maxSpreadTicks > 0 && currentSpreadTicks > s.maxSpreadTicks
        );
        if (newsHit.blocked) {
          next.newsBlockedCount = (next.newsBlockedCount ?? 0) + 1;
          next.lastSignalText = `NEWS GUARD BLOCKED (${newsHit.eventName})`;
        } else if (spreadTooWide) {
          next.spreadRejectedCount = (next.spreadRejectedCount ?? 0) + 1;
          next.lastSignalText = `SPREAD BLOCKED (${currentSpreadTicks.toFixed(1)}t > ${s.maxSpreadTicks}t)`;
        } else {
          const gapped =
            detectedSig.side === 'LONG'
              ? curBar.open <= detectedSig.stop
              : curBar.open >= detectedSig.stop;
          if (!gapped) {
            const entryPx = roundToTick(
              detectedSig.side === 'LONG'
                ? curBar.open + execCost.totalPts
                : curBar.open - execCost.totalPts,
              s.tickSize
            );
            const riskPts =
              detectedSig.side === 'LONG'
                ? entryPx - detectedSig.stop
                : detectedSig.stop - entryPx;
            if (riskPts > 0) {
              const qty = calcVPPositionQty(riskPts, s, next.realizedEquity);
              if (qty > 0) {
                const targetPx = roundToTick(
                  detectedNoFixedTp
                    ? detectedSig.side === 'LONG'
                      ? entryPx + Math.max(10, s.rr * 4) * riskPts
                      : entryPx - Math.max(10, s.rr * 4) * riskPts
                    : detectedKeepTarget
                    ? detectedSig.side === 'LONG'
                      ? Math.max(detectedSig.target, entryPx + s.rr * riskPts)
                      : Math.min(detectedSig.target, entryPx - s.rr * riskPts)
                    : detectedSig.side === 'LONG'
                    ? entryPx + s.rr * riskPts
                    : entryPx - s.rr * riskPts,
                  s.tickSize
                );
                const entryComm = perSideComm * qty;
                next.realizedEquity -= entryComm;
                next.tradesToday += 1;
                const reason = detectedSig.levelHits.join(', ') || strategyId.toUpperCase();
                next.signals.push({ ...detectedSig, entry: entryPx, target: targetPx, qty });
                next.openPos = {
                  id: next.nextTradeId++,
                  side: detectedSig.side,
                  entryIndex: curIdx,
                  entryTime: curBar.time,
                  entryPrice: entryPx,
                  stopPrice: detectedSig.stop,
                  targetPrice: targetPx,
                  noFixedTp: detectedNoFixedTp,
                  riskPts,
                  qty,
                  score: detectedSig.score,
                  movedBE: false,
                  reason,
                  minLow: entryPx,
                  maxHigh: entryPx,
                  entrySpreadPts: currentSpreadPts,
                };
                next.lastSignalText = `LIVE ENTRY ${detectedSig.side} ${qty} @ ${entryPx.toFixed(2)} (${reason})`;
              }
            }
          }
        }
      }
    }
  }

  // 3. Update live MTM equity & drawdown point
  let unrealized = 0;
  if (next.openPos) {
    const diff =
      next.openPos.side === 'LONG'
        ? curBar.close - next.openPos.entryPrice
        : next.openPos.entryPrice - curBar.close;
    unrealized = diff * next.openPos.qty * s.pointValue;
  }
  const curEq = next.realizedEquity + unrealized;
  if (curEq > next.peakEquity) next.peakEquity = curEq;
  const dd = Math.max(0, next.peakEquity - curEq);
  const ddPct = next.peakEquity > 0 ? (dd / next.peakEquity) * 100 : 0;
  if (dd > next.maxDrawdown) next.maxDrawdown = dd;
  if (ddPct > next.maxDrawdownPct) next.maxDrawdownPct = ddPct;

  const eqPoint: VPEquityPoint = {
    time: curBar.time,
    equity: curEq,
    drawdown: dd,
    drawdownPct: ddPct,
  };
  const lastEq = next.equityCurve[next.equityCurve.length - 1];
  if (lastEq && lastEq.time === curBar.time) {
    next.equityCurve[next.equityCurve.length - 1] = eqPoint;
  } else {
    next.equityCurve.push(eqPoint);
    if (next.equityCurve.length > 2000) next.equityCurve.shift();
  }

  return next;
}

/**
 * Pure signal evaluation helper exposed for non-VP-Zones strategy tests & verification.
 */
export function testStrategySignalAtClosedBar(params: {
  strategyId: StrategyId;
  bars: readonly VPCandle[];
  closedIdx: number;
  timeframe: Timeframe;
  strategyParams?: Partial<StrategyParams>;
}): VPSignal | null {
  const { strategyId, bars, closedIdx, timeframe, strategyParams } = params;
  const mergedSP: StrategyParams = {
    ...DEFAULT_VP_STRATEGY_PARAMS,
    ...strategyParams,
    strategy: strategyId,
  };
  const evalOut = evaluateStrategyBar({
    bars: bars as VPCandle[],
    idx: closedIdx,
    activeTF: timeframe,
    strategyParams: mergedSP,
    pendingICT: null,
    pendingMSS: null,
    dayTradeCount: 0,
    drawOverlays: false,
  });
  if (!evalOut.signal) return null;
  return {
    index: closedIdx,
    time: bars[closedIdx].time,
    side: evalOut.signal.side,
    entry: evalOut.signal.entry,
    stop: evalOut.signal.sl,
    target: evalOut.signal.tp,
    qty: 1,
    score: 4,
    atr: 0,
    rvol: 1,
    zoneHit: false,
    levelHits: [evalOut.signal.reason],
  };
}

/**
 * O(1)-memory streaming backtest engine supporting all 7 VP Bot strategies
 * (`vp_zones` + `mss_retest`, `mss_momentum`, `ict`, `crt`, `sr`, `session`)
 * across multi-million-bar historical datasets without holding full arrays in memory.
 */
export function createStreamingVPBotEngine(params: {
  strategyId: VPBotStrategyId;
  biasBars: readonly VPCandle[];
  timeframe: Timeframe;
  vpSettings: VPZonesSRSettings;
  strategyParams?: Partial<StrategyParams>;
  maxStoredTrades?: number;
  pineCode?: string;
}): StreamingVPBotEngine {
  const { strategyId, biasBars, timeframe, vpSettings, strategyParams, maxStoredTrades = 2500, pineCode } = params;

  if (strategyId === 'vp_zones') {
    return createStreamingVPZonesEngine(biasBars, vpSettings, maxStoredTrades);
  }

  if (isPineStrategyId(strategyId)) {
    return createStreamingPineScriptEngine({
      code: pineCode || '',
      biasBars,
      timeframe,
      vpSettings,
      maxStoredTrades,
    });
  }

  const isPart1 = isGoldPart1StrategyId(strategyId);
  const s: VPZonesSRSettings = { ...DEFAULT_VP_ZONES_SETTINGS, ...vpSettings };
  const mergedSP: StrategyParams = {
    ...DEFAULT_VP_STRATEGY_PARAMS,
    ...strategyParams,
    strategy: isPart1 || strategyId === 'gold_sweep_delta' ? 'mss_retest' : strategyId,
    direction: s.direction ?? strategyParams?.direction ?? 'both',
    minRR: Math.max(0.5, s.rr || strategyParams?.minRR || 2.0),
    autoBE: s.beR > 0,
    htfBiasFilter: Boolean(s.useTrend),
    maxDayTrades: Math.max(1, s.maxTradesPerDay || 3),
  };

  const part1Engine = isPart1 ? new GoldPart1Engine(strategyId, timeframe) : null;
  const sweepDeltaEngine = strategyId === 'gold_sweep_delta' ? new GoldSweepDeltaEngine() : null;
  const selfTimedSession =
    strategyId === 'gold_sweep_delta' ||
    strategyId === 'gold_asian_sweep' ||
    strategyId === 'gold_overnight_drift' ||
    strategyId === 'gold_trend_breakout';
  const disableEodFlatten =
    strategyId === 'gold_trend_breakout' || strategyId === 'gold_overnight_drift';

  const biasEmaArr = computeEMASeries(biasBars, s.htfEmaLen);
  const biasPeriodSec = Math.max(60, s.htfTimeframeMinutes * 60);
  let biasCursor = -1;

  // Bounded rolling window buffer (650 trailing bars covers max EMA(200)*3 & HTF lookbacks)
  const crtStep = Math.max(6, mergedSP.crtBars || 24);
  const keepTail = 660;
  const compactThreshold = Math.max(4096, crtStep * 32);
  const barRing: VPCandle[] = [];

  const flatSessionParsed = parseSessionRangeMinutes(s.flattenWindow);
  const sess1Parsed = parseSessionRangeMinutes(s.session1);
  const sess2Parsed = parseSessionRangeMinutes(s.session2);

  let currentFuturesDayInt = Number.MIN_SAFE_INTEGER;
  let prevSwapDayInt = Number.MIN_SAFE_INTEGER;
  let realizedEquity = s.initialCapital;
  let dayStartEquity = s.initialCapital;
  let tradesToday = 0;
  let lossStreak = 0;
  let locked = false;

  let openPos: InternalPos | null = null;
  let pendingOrder: PendingOrder | null = null;
  let pendingCloseAll = false;
  let pendingICT: PendingICTSetup | null = null;
  let pendingMSS: PendingMSSSetup | null = null;
  let nextTradeId = 1;
  let subBarManagedThisBar = false;
  let subBarDeltaThisBar = 0;
  let hasSubBarDeltaThisBar = false;
  let reviewHalted = false;

  const execIntervalSec =
    timeframe === '1m'
      ? 60
      : timeframe === '5m'
      ? 300
      : timeframe === '15m'
      ? 900
      : timeframe === '30m'
      ? 1800
      : timeframe === '1h'
      ? 3600
      : timeframe === '4h'
      ? 14400
      : 86400;
  const slippagePts = Math.max(0, s.slippageTicks) * Math.max(0, s.tickSize);
  const perSideCommPerUnit = Math.max(0, s.commissionPerContract);
  const swapRatePerLot = Math.max(0, s.overnightSwapPerLot ?? 0);
  const allowGapStop = Boolean(s.gapThroughStop);
  const stats = new StreamingTradeStatsCollector(s.initialCapital, s.timezone, maxStoredTrades);

  let barCount = 0;
  let firstBarTime = 0;
  let lastBar: VPCandle | null = null;
  let prevStreamClose: number | null = null;
  let streamTrSum = 0;
  let streamAtr: number | null = null;

  const isIntraday = timeframe === '1m' || timeframe === '5m' || timeframe === '15m';
  const checkFlatten = !disableEodFlatten && s.useSessionFilter && timeframe !== '1d' && timeframe !== '4h';

  const closeOpenPosition = (
    pos: InternalPos,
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

    const riskDollars = pos.riskPts * pos.qty * s.pointValue;
    const rMultiple = riskDollars > 0 ? netPnL / riskDollars : 0;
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
      entrySpreadPts: pos.entrySpreadPts,
      gapFill,
      netPnL,
      rMultiple,
      maeR,
      mfeR,
      barsHeld: Math.max(1, exitIndex - pos.entryIndex + 1),
    });
  };

  const executeStrategyStep = (
    stepBar: VPCandle,
    htfIdx: number,
    refAtr: number | null,
    fastNy: { minutesOfDay: number; futuresDayInt: number; swapDayInt: number; nyWeekday: number },
    stepDurationSec: number
  ) => {
    if (fastNy.futuresDayInt !== currentFuturesDayInt) {
      currentFuturesDayInt = fastNy.futuresDayInt;
      tradesToday = 0;
      dayStartEquity = realizedEquity;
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

    if (s.reviewEquityFloor && s.reviewEquityFloor > 0 && realizedEquity <= s.reviewEquityFloor) {
      reviewHalted = true;
      locked = true;
      stats.markReviewHalted();
    }

    const inFridayCloseStep = isFridayPreCloseNY(fastNy.nyWeekday, fastNy.minutesOfDay, s.fridayFlatten);
    const execCost = getEffectiveExecutionCostPts(slippagePts, stepBar, refAtr, s);
    const currentSpreadPts = execCost.halfSpreadPts * 2;
    const currentSpreadTicks = currentSpreadPts / Math.max(1e-6, s.tickSize);
    const spreadTooWide = Boolean(s.maxSpreadTicks && s.maxSpreadTicks > 0 && currentSpreadTicks > s.maxSpreadTicks);

    if (pendingCloseAll && openPos) {
      const flatPx = roundToTick(
        openPos.side === 'LONG' ? stepBar.open - execCost.totalPts : stepBar.open + execCost.totalPts,
        s.tickSize
      );
      closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'EOD_FLAT', execCost.totalPts, false);
      openPos = null;
    }
    pendingCloseAll = false;

    if (pendingOrder && !openPos && !locked && !reviewHalted && !inFridayCloseStep) {
      if (spreadTooWide) {
        stats.recordSpreadReject();
      } else {
        const rawOpen = stepBar.open;
        const gappedPastStop =
          pendingOrder.side === 'LONG'
            ? rawOpen <= pendingOrder.stopPrice
            : rawOpen >= pendingOrder.stopPrice;

        if (!gappedPastStop) {
          const entryPx = roundToTick(
            pendingOrder.side === 'LONG' ? rawOpen + execCost.totalPts : rawOpen - execCost.totalPts,
            s.tickSize
          );
          const riskPts =
            pendingOrder.side === 'LONG'
              ? entryPx - pendingOrder.stopPrice
              : pendingOrder.stopPrice - entryPx;
          if (riskPts > 0) {
            const desiredQty = s.skipRiskExceedingMinLot
              ? calcVPPositionQty(riskPts, s, realizedEquity)
              : pendingOrder.qty;
            const marginCheck = checkBrokerMarginQty(desiredQty, entryPx, realizedEquity, s);
            if (marginCheck.marginRejected) {
              stats.recordMarginReject();
            } else if (marginCheck.qty > 0) {
              const targetPx = roundToTick(
                pendingOrder.noFixedTp
                  ? pendingOrder.side === 'LONG'
                    ? entryPx + Math.max(10, s.rr * 4) * riskPts
                    : entryPx - Math.max(10, s.rr * 4) * riskPts
                  : pendingOrder.side === 'LONG'
                  ? Math.max(pendingOrder.targetPrice, entryPx + s.rr * riskPts)
                  : Math.min(pendingOrder.targetPrice, entryPx - s.rr * riskPts),
                s.tickSize
              );
              const entryComm = perSideCommPerUnit * marginCheck.qty;
              realizedEquity -= entryComm;
              tradesToday += 1;
              openPos = {
                id: nextTradeId++,
                side: pendingOrder.side,
                signalIndex: pendingOrder.signalIndex,
                entryIndex: htfIdx,
                entryTime: stepBar.time,
                entryPrice: entryPx,
                stopPrice: pendingOrder.stopPrice,
                targetPrice: targetPx,
                noFixedTp: pendingOrder.noFixedTp,
                riskPts,
                qty: marginCheck.qty,
                score: pendingOrder.score,
                movedBE: false,
                minLow: entryPx,
                maxHigh: entryPx,
                entryCostPts: execCost.totalPts,
                entrySpreadPts: currentSpreadPts,
                swapPaid: 0,
              };
            }
          }
        }
      }
      pendingOrder = null;
    } else if (pendingOrder) {
      pendingOrder = null;
    }

    if (openPos) {
      const isFlattenWindow = checkFlatten && isMinutesInParsedSession(fastNy.minutesOfDay, flatSessionParsed);
      if (inFridayCloseStep) {
        const flatPx = roundToTick(
          openPos.side === 'LONG' ? stepBar.close - execCost.totalPts : stepBar.close + execCost.totalPts,
          s.tickSize
        );
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'FRIDAY_FLAT', execCost.totalPts, false);
        openPos = null;
      } else if (isFlattenWindow) {
        const flatPx = roundToTick(
          openPos.side === 'LONG' ? stepBar.close - execCost.totalPts : stepBar.close + execCost.totalPts,
          s.tickSize
        );
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'EOD_FLAT', execCost.totalPts, false);
        openPos = null;
      } else {
        const stopBeforeBar = openPos.stopPrice;
        const wasBE = openPos.movedBE;
        const floatLimitPts =
          s.floatingLossLimit && s.floatingLossLimit > 0 && openPos.qty * s.pointValue > 0
            ? s.floatingLossLimit / (openPos.qty * s.pointValue)
            : 0;
        const tpUnlocked =
          !(s.tpMinHoldSec && s.tpMinHoldSec > 0) ||
          stepBar.time + stepDurationSec - openPos.entryTime >= s.tpMinHoldSec;

        if (openPos.side === 'LONG') {
          const floatStopPx =
            floatLimitPts > 0 ? roundToTick(openPos.entryPrice - floatLimitPts, s.tickSize) : -Infinity;
          const hitFloatStop = floatLimitPts > 0 && floatStopPx > stopBeforeBar && stepBar.low <= floatStopPx;
          const hitStop = stepBar.low <= stopBeforeBar;
          const hitTarget = tpUnlocked && !openPos.noFixedTp && stepBar.high >= openPos.targetPrice;
          if (hitFloatStop) {
            const isGap = stepBar.open <= floatStopPx;
            const rawTrig = allowGapStop && isGap ? stepBar.open : floatStopPx;
            const exitPx = roundToTick(rawTrig - execCost.totalPts, s.tickSize);
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              exitPx,
              'FLOAT_STOP',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (hitStop) {
            const isGap = stepBar.open <= stopBeforeBar;
            const rawTrig = allowGapStop && isGap ? stepBar.open : stopBeforeBar;
            const exitPx = roundToTick(rawTrig - execCost.totalPts, s.tickSize);
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              exitPx,
              wasBE ? 'BE' : 'SL',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (hitTarget) {
            closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
            openPos = null;
          } else {
            if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
            if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
            if (
              s.beR > 0 &&
              !openPos.movedBE &&
              stepBar.high >= openPos.entryPrice + s.beR * openPos.riskPts
            ) {
              if (openPos.entryPrice > openPos.stopPrice) {
                openPos.stopPrice = openPos.entryPrice;
              }
              openPos.movedBE = true;
            }
          }
        } else {
          const floatStopPx =
            floatLimitPts > 0 ? roundToTick(openPos.entryPrice + floatLimitPts, s.tickSize) : Infinity;
          const hitFloatStop = floatLimitPts > 0 && floatStopPx < stopBeforeBar && stepBar.high >= floatStopPx;
          const hitStop = stepBar.high >= stopBeforeBar;
          const hitTarget = tpUnlocked && !openPos.noFixedTp && stepBar.low <= openPos.targetPrice;
          if (hitFloatStop) {
            const isGap = stepBar.open >= floatStopPx;
            const rawTrig = allowGapStop && isGap ? stepBar.open : floatStopPx;
            const exitPx = roundToTick(rawTrig + execCost.totalPts, s.tickSize);
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              exitPx,
              'FLOAT_STOP',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (hitStop) {
            const isGap = stepBar.open >= stopBeforeBar;
            const rawTrig = allowGapStop && isGap ? stepBar.open : stopBeforeBar;
            const exitPx = roundToTick(rawTrig + execCost.totalPts, s.tickSize);
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              exitPx,
              wasBE ? 'BE' : 'SL',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (hitTarget) {
            closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
            openPos = null;
          } else {
            if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
            if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
            if (
              s.beR > 0 &&
              !openPos.movedBE &&
              stepBar.low <= openPos.entryPrice - s.beR * openPos.riskPts
            ) {
              if (openPos.entryPrice < openPos.stopPrice) {
                openPos.stopPrice = openPos.entryPrice;
              }
              openPos.movedBE = true;
            }
          }
        }
      }
    }
  };

  const stepSubBar1m = (bar1m: VPCandle) => {
    stats.markSubBar1mUsed();
    subBarManagedThisBar = true;
    subBarDeltaThisBar += bar1m.close > bar1m.open ? bar1m.volume : bar1m.close < bar1m.open ? -bar1m.volume : 0;
    hasSubBarDeltaThisBar = true;
    const nyFastSub = getNYFastDayAndMinutes(bar1m.time, s.timezone);
    executeStrategyStep(bar1m, barCount, streamAtr, nyFastSub, 60);
  };

  const pushBar = (bar: VPCandle) => {
    const globalIdx = barCount;
    barCount += 1;
    if (globalIdx === 0) firstBarTime = bar.time;
    lastBar = bar;
    const trNow =
      prevStreamClose === null
        ? Math.max(0, bar.high - bar.low)
        : Math.max(
            bar.high - bar.low,
            Math.abs(bar.high - prevStreamClose),
            Math.abs(bar.low - prevStreamClose)
          );
    prevStreamClose = bar.close;
    if (globalIdx < 13) streamTrSum += trNow;
    else if (globalIdx === 13) {
      streamTrSum += trNow;
      streamAtr = streamTrSum / 14;
    } else if (streamAtr !== null) {
      streamAtr = (streamAtr * 13 + trNow) / 14;
    }

    barRing.push(bar);
    if (barRing.length >= compactThreshold) {
      const trimRaw = barRing.length - keepTail;
      const trimCount = Math.floor(trimRaw / crtStep) * crtStep;
      if (trimCount > 0) {
        barRing.splice(0, trimCount);
        if (pendingICT) {
          pendingICT = { ...pendingICT, expiresIdx: pendingICT.expiresIdx - trimCount };
        }
        if (pendingMSS) {
          pendingMSS = { ...pendingMSS, expiresIdx: pendingMSS.expiresIdx - trimCount };
        }
      }
    }
    const localIdx = barRing.length - 1;
    const nyFast = getNYFastDayAndMinutes(bar.time, s.timezone);
    const { minutesOfDay, nyWeekday } = nyFast;

    // HTF EMA(50) bias
    while (
      biasCursor + 1 < biasBars.length &&
      biasBars[biasCursor + 1].time + biasPeriodSec <= bar.time
    ) {
      biasCursor += 1;
    }
    const biasEma = biasCursor >= 0 ? biasEmaArr[biasCursor] : null;

    if (!subBarManagedThisBar) {
      executeStrategyStep(bar, globalIdx, streamAtr, nyFast, execIntervalSec);
    }
    subBarManagedThisBar = false;
    const barDeltaForSweep = hasSubBarDeltaThisBar ? subBarDeltaThisBar : null;
    subBarDeltaThisBar = 0;
    hasSubBarDeltaThisBar = false;

    // 3. Evaluate daily lock + equity review floor
    if (s.reviewEquityFloor && s.reviewEquityFloor > 0 && realizedEquity <= s.reviewEquityFloor) {
      reviewHalted = true;
      stats.markReviewHalted();
    }
    const dayPnL = realizedEquity - dayStartEquity;
    if (
      reviewHalted ||
      tradesToday >= s.maxTradesPerDay ||
      dayPnL <= -Math.abs(s.dailyLossLimit) ||
      lossStreak >= s.maxLossStreak
    ) {
      locked = true;
    }

    // 4. Evaluate selected strategy
    const inFridayClose = isFridayPreCloseNY(nyWeekday, minutesOfDay, s.fridayFlatten);
    const inSession =
      !inFridayClose &&
      (selfTimedSession ||
        !s.useSessionFilter ||
        !isIntraday ||
        isMinutesInParsedSession(minutesOfDay, sess1Parsed) ||
        isMinutesInParsedSession(minutesOfDay, sess2Parsed));

    if (sweepDeltaEngine) {
      const sdOut = sweepDeltaEngine.stepBar(bar, Boolean(openPos), s, barDeltaForSweep);
      if (sdOut.signal && !openPos && !locked && !reviewHalted) {
        const sig = sdOut.signal;
        const newsHit = s.newsFilterEnabled
          ? isNearMajorNewsNY(bar.time, s.newsBufferMinutes ?? 5, s.timezone)
          : { blocked: false };
        if (newsHit.blocked) {
          stats.recordNewsBlock();
        } else {
          const dirOk =
            !s.direction ||
            s.direction === 'both' ||
            (s.direction === 'long' && sig.side === 'LONG') ||
            (s.direction === 'short' && sig.side === 'SHORT');
          const riskPts = Math.abs(bar.close - sig.stopPrice);
          const qty = dirOk ? calcVPPositionQty(riskPts, s, realizedEquity) : 0;
          const biasOk =
            !s.useTrend ||
            biasEma === null ||
            (sig.side === 'LONG' && bar.close > biasEma) ||
            (sig.side === 'SHORT' && bar.close < biasEma);
          if (qty > 0 && riskPts > 0 && biasOk) {
            pendingOrder = {
              side: sig.side,
              signalIndex: globalIdx,
              stopPrice: sig.stopPrice,
              targetPrice: sig.targetPrice,
              riskPts,
              qty,
              score: 5,
            };
          }
        }
      }
    } else if (part1Engine) {
      const p1Out = part1Engine.stepBar(bar, openPos ? openPos.side : null, s);
      if (openPos) {
        if (p1Out.closeOpenReason) {
          pendingCloseAll = true;
        } else if (p1Out.trailingStopCand !== null) {
          if (openPos.side === 'LONG') {
            if (p1Out.trailingStopCand >= bar.close) {
              pendingCloseAll = true;
            } else if (p1Out.trailingStopCand > openPos.stopPrice) {
              openPos.stopPrice = p1Out.trailingStopCand;
              if (p1Out.trailingStopCand >= openPos.entryPrice) openPos.movedBE = true;
            }
          } else {
            if (p1Out.trailingStopCand <= bar.close) {
              pendingCloseAll = true;
            } else if (p1Out.trailingStopCand < openPos.stopPrice) {
              openPos.stopPrice = p1Out.trailingStopCand;
              if (p1Out.trailingStopCand <= openPos.entryPrice) openPos.movedBE = true;
            }
          }
        }
      }

      if (p1Out.signal && !openPos && !locked && inSession) {
        const sig = p1Out.signal;
        const dirOk =
          !s.direction ||
          s.direction === 'both' ||
          (s.direction === 'long' && sig.side === 'LONG') ||
          (s.direction === 'short' && sig.side === 'SHORT');
        const riskPts = Math.abs(bar.close - sig.stopPrice);
        const qty = dirOk ? calcVPPositionQty(riskPts, s, realizedEquity) : 0;
        const biasOk =
          !s.useTrend ||
          biasEma === null ||
          (sig.side === 'LONG' && bar.close > biasEma) ||
          (sig.side === 'SHORT' && bar.close < biasEma);

        if (qty > 0 && riskPts > 0 && biasOk) {
          pendingOrder = {
            side: sig.side,
            signalIndex: globalIdx,
            stopPrice: sig.stopPrice,
            targetPrice: sig.targetPrice,
            noFixedTp: sig.noFixedTp,
            riskPts,
            qty,
            score: 4,
          };
        }
      }
    } else {
      const evalRes = evaluateStrategyBar({
        bars: barRing as VPCandle[],
        idx: localIdx,
        activeTF: timeframe,
        strategyParams: mergedSP,
        pendingICT,
        pendingMSS,
        dayTradeCount: tradesToday,
        drawOverlays: false,
      });
      pendingICT = evalRes.nextPendingICT;
      pendingMSS = evalRes.nextPendingMSS;

      if (evalRes.signal && !openPos && !locked && inSession) {
        const sig = evalRes.signal;
        const riskPts = Math.abs(sig.entry - sig.sl);
        const qty = calcVPPositionQty(riskPts, s, realizedEquity);
        if (qty > 0 && riskPts > 0) {
          const biasOk =
            !s.useTrend ||
            biasEma === null ||
            (sig.side === 'LONG' && bar.close > biasEma) ||
            (sig.side === 'SHORT' && bar.close < biasEma);

          if (biasOk) {
            const targetEst =
              sig.side === 'LONG'
                ? Math.max(sig.tp, sig.entry + s.rr * riskPts)
                : Math.min(sig.tp, sig.entry - s.rr * riskPts);
            pendingOrder = {
              side: sig.side,
              signalIndex: globalIdx,
              stopPrice: sig.sl,
              targetPrice: targetEst,
              riskPts,
              qty,
              score: 4,
            };
          }
        }
      }
    }

    // 5. Update MTM equity
    let openUnrealized = 0;
    if (openPos) {
      const diff =
        openPos.side === 'LONG' ? bar.close - openPos.entryPrice : openPos.entryPrice - bar.close;
      openUnrealized = diff * openPos.qty * s.pointValue;
    }
    stats.recordEquity(globalIdx, bar.time, realizedEquity + openUnrealized, false);
  };

  const getSnapshot = (): VPStreamingBacktestResult => {
    let openUnrealized = 0;
    if (openPos && lastBar) {
      const diff =
        openPos.side === 'LONG'
          ? lastBar.close - openPos.entryPrice
          : openPos.entryPrice - lastBar.close;
      openUnrealized = diff * openPos.qty * s.pointValue;
    }
    return stats.buildSnapshot(barCount, firstBarTime, lastBar?.time ?? 0, realizedEquity + openUnrealized);
  };

  const finalize = (): VPStreamingBacktestResult => {
    pendingOrder = null;
    if (openPos && lastBar && barCount > 0) {
      closeOpenPosition(openPos, barCount - 1, lastBar.time, lastBar.close, 'OPEN_END');
      openPos = null;
    }
    if (lastBar && barCount > 0) {
      stats.recordEquity(barCount - 1, lastBar.time, realizedEquity, true);
    }
    return stats.buildResult(barCount, firstBarTime, lastBar?.time ?? 0, realizedEquity);
  };

  return { pushBar, stepSubBar1m, getSnapshot, finalize };
}

export type { VPStreamingBacktestResult };
