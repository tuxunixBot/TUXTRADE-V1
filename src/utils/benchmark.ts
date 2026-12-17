import type {
  ChallengeConfig,
  ExecutionSettings,
  OpenPosition,
  PendingICTSetup,
  PendingMSSSetup,
  StrategyId,
  StrategyParams,
  Timeframe,
} from '../types/trading';
import { getFPTradingDayKey } from './indicators';
import {
  applyEntrySlippage,
  applyExitSlippage,
  evaluatePreTradeRiskGate,
} from './riskGate';
import {
  STRATEGY_DESCRIPTIONS,
  evaluateStrategyBar,
  resolveStrategyUnits,
  type StrategySignal,
} from './strategies';
import { getChallengeAdjustedPreset } from './strategyPresets';

export interface StrategyBenchmarkRow {
  strategy: StrategyId;
  title: string;
  presetLabel: string;
  trades: number;
  wins: number;
  winRatePct: number;
  profitFactor: number;
  expectancyDollars: number;
  netPnlDollars: number;
  maxDdPct: number;
  passedCount: number;
  breachedCount: number;
  passRatePct: number;
  barsTested: number;
}

const STRATEGY_ORDER: StrategyId[] = [
  'mss_retest',
  'mss_momentum',
  'ict',
  'crt',
  'sr',
  'session',
];

const DEFAULT_BASE_PARAMS: Omit<StrategyParams, 'strategy'> = {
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
  partialTP: true,
  atrRegimeGuard: true,
  sizingMode: 'risk',
  fixedLots: 1.0,
  riskPct: 0.5,
  minRR: 2.0,
  autoBE: true,
  maxDayTrades: 3,
};

export interface SimulationBucketStats {
  label: string;
  trades: number;
  wins: number;
  winRatePct: number;
  netPnl: number;
}

export interface StrategySimulationResult extends StrategyBenchmarkRow {
  longTrades: number;
  longWinRatePct: number;
  longNetPnl: number;
  shortTrades: number;
  shortWinRatePct: number;
  shortNetPnl: number;
  sessions: SimulationBucketStats[];
  weekdays: SimulationBucketStats[];
}

export function simulateStrategyConfig(params: {
  strategyParams: StrategyParams;
  label?: string;
  bars: import('../types/trading').OHLCBar[];
  activeTF: Timeframe;
  challenge: ChallengeConfig;
  execution: ExecutionSettings;
  multiplier: number;
}): StrategySimulationResult {
  const { strategyParams: sParams, label = 'Custom', bars, activeTF, challenge, execution: simExec, multiplier } = params;
  const strategy = sParams.strategy;

  let cash = challenge.size;
  let peakEq = challenge.size;
  let maxDdPct = 0;
  let dayKey = getFPTradingDayKey(bars[0].time);
  let dayStartCash = cash;
  let dayHighWater = cash;
  let dayTrades = 0;
  let todayRealized = 0;
  const tradingDays = new Set<number>();

  let currentPhase = challenge.phases === 0 ? 0 : 1;
  let passedCount = 0;
  let breachedCount = 0;

  let pos: OpenPosition | null = null;
  let pendingICT: PendingICTSetup | null = null;
  let pendingMSS: PendingMSSSetup | null = null;
  let pendingSig: StrategySignal | null = null;

  let trades = 0;
  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let netPnlSum = 0;

  let longTrades = 0;
  let longWins = 0;
  let longNetPnl = 0;
  let shortTrades = 0;
  let shortWins = 0;
  let shortNetPnl = 0;

  const sessionMap = [
    { label: 'Asia (00-07 UTC)', trades: 0, wins: 0, netPnl: 0 },
    { label: 'London (07-13 UTC)', trades: 0, wins: 0, netPnl: 0 },
    { label: 'New York (13-21 UTC)', trades: 0, wins: 0, netPnl: 0 },
    { label: 'Off-Hours (21-00)', trades: 0, wins: 0, netPnl: 0 },
  ];
  const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const weekdayAccum = weekdayNames.map((label) => ({
    label,
    trades: 0,
    wins: 0,
    netPnl: 0,
  }));

  const recordTradeStat = (entryTime: number, side: 'LONG' | 'SHORT', net: number) => {
    trades += 1;
    if (net >= 0) {
      wins += 1;
      grossWin += net;
    } else {
      grossLoss += Math.abs(net);
    }
    if (side === 'LONG') {
      longTrades += 1;
      if (net >= 0) longWins += 1;
      longNetPnl += net;
    } else {
      shortTrades += 1;
      if (net >= 0) shortWins += 1;
      shortNetPnl += net;
    }
    const d = new Date(entryTime * 1000);
    const hr = d.getUTCHours();
    const sIdx = hr < 7 ? 0 : hr < 13 ? 1 : hr < 21 ? 2 : 3;
    sessionMap[sIdx].trades += 1;
    if (net >= 0) sessionMap[sIdx].wins += 1;
    sessionMap[sIdx].netPnl += net;

    const wd = d.getUTCDay();
    weekdayAccum[wd].trades += 1;
    if (net >= 0) weekdayAccum[wd].wins += 1;
    weekdayAccum[wd].netPnl += net;
  };

  const closeFull = (rawExit: number) => {
    if (!pos) return;
    const fill = applyExitSlippage(pos.side, rawExit, simExec.slippagePts);
    const netBeforeComm =
      pos.side === 'LONG'
        ? (fill - pos.entryPrice) * pos.units * multiplier
        : (pos.entryPrice - fill) * pos.units * multiplier;
    const exitFee = pos.units * (simExec.commissionPerUnit * 0.5);
    const net = netBeforeComm - pos.entryFee - exitFee;

    cash += net;
    todayRealized += net;
    netPnlSum += net;
    recordTradeStat(pos.entryTime, pos.side, net);
    pos = null;
  };

  const closePartial = (rawExit: number) => {
    if (!pos || pos.partialTaken) return;
    const closeUnits = +(pos.units * 0.5).toFixed(2);
    if (closeUnits <= 0 || closeUnits >= pos.units) return;
    const fill = applyExitSlippage(pos.side, rawExit, simExec.slippagePts);
    const netBeforeComm =
      pos.side === 'LONG'
        ? (fill - pos.entryPrice) * closeUnits * multiplier
        : (pos.entryPrice - fill) * closeUnits * multiplier;
    const entryFeePart = pos.entryFee * (closeUnits / pos.units);
    const exitFeePart = closeUnits * (simExec.commissionPerUnit * 0.5);
    const net = netBeforeComm - entryFeePart - exitFeePart;

    cash += net;
    todayRealized += net;
    netPnlSum += net;
    recordTradeStat(pos.entryTime, pos.side, net);

    pos.units = +(pos.units - closeUnits).toFixed(2);
    pos.entryFee = Math.max(0, pos.entryFee - entryFeePart);
    pos.sl = pos.entryPrice;
    pos.movedBE = true;
    pos.partialTaken = true;
  };

  const resetRunCycle = () => {
    cash = challenge.size;
    peakEq = challenge.size;
    dayStartCash = challenge.size;
    dayHighWater = challenge.size;
    dayTrades = 0;
    todayRealized = 0;
    tradingDays.clear();
    currentPhase = challenge.phases === 0 ? 0 : 1;
    pos = null;
    pendingICT = null;
    pendingMSS = null;
    pendingSig = null;
  };

  for (let i = 60; i < bars.length; i++) {
    const b = bars[i];
    const k = getFPTradingDayKey(b.time);
    if (k !== dayKey) {
      dayKey = k;
      const openEq =
        cash +
        (pos
          ? (pos.side === 'LONG' ? b.open - pos.entryPrice : pos.entryPrice - b.open) *
            pos.units *
            multiplier
          : 0);
      dayStartCash = openEq;
      dayHighWater = Math.max(cash, openEq);
      dayTrades = 0;
      todayRealized = 0;
    }

    // 1. Execute queued signal from previous bar at current bar's OPEN (zero same-bar lookahead)
    if (pendingSig && !pos) {
      const sig = pendingSig;
      pendingSig = null;
      const rawEntry = b.open;
      const fillPx = applyEntrySlippage(sig.side, rawEntry, simExec.slippagePts);
      const validOpen =
        sig.side === 'LONG'
          ? fillPx > sig.sl && (sig.tp === null || fillPx < sig.tp)
          : fillPx < sig.sl && (sig.tp === null || fillPx > sig.tp);
      if (validOpen) {
        const units = resolveStrategyUnits(cash, fillPx, sig.sl, sParams, multiplier);
        const gate = evaluatePreTradeRiskGate({
          challenge,
          challengeLocked: false,
          currentEquity: cash,
          dayOpenHighWater: dayHighWater,
          challengePeakEq: peakEq,
          execution: simExec,
          entryPrice: fillPx,
          slPrice: sig.sl,
          tpPrice: sig.tp,
          units,
          multiplier,
          minRR: sParams.minRR,
          dayTradeCount: dayTrades,
          maxDayTrades: sParams.maxDayTrades,
          todayRealizedPnl: todayRealized,
        });
        if (gate.allowed) {
          const entryFee = units * (simExec.commissionPerUnit * 0.5);
          pos = {
            side: sig.side,
            entryPrice: fillPx,
            grossEntryPrice: rawEntry,
            entryTime: b.time,
            units,
            originalUnits: units,
            sl: sig.sl,
            tp: sig.tp,
            initRiskDist: Math.abs(fillPx - sig.sl),
            movedBE: false,
            partialTaken: false,
            setupReason: sig.reason,
            entryFee,
          };
          dayTrades += 1;
          tradingDays.add(k);
        }
      }
    }

    // 2. Check exits on active position (conservative worst-case ordering: SL first -> Partial OR Full TP -> BE)
    if (pos) {
      const hitSL =
        pos.sl !== null &&
        ((pos.side === 'LONG' && b.low <= pos.sl) || (pos.side === 'SHORT' && b.high >= pos.sl));
      if (hitSL && pos.sl !== null) {
        const stopFill =
          pos.side === 'LONG' ? Math.min(b.open, pos.sl) : Math.max(b.open, pos.sl);
        closeFull(stopFill);
      } else {
        let partialFiredThisBar = false;
        if (sParams.partialTP && !pos.partialTaken && pos.initRiskDist > 0) {
          const pTarget =
            pos.side === 'LONG'
              ? pos.entryPrice + pos.initRiskDist * 1.5
              : pos.entryPrice - pos.initRiskDist * 1.5;
          const hitPartial =
            (pos.side === 'LONG' && b.high >= pTarget) ||
            (pos.side === 'SHORT' && b.low <= pTarget);
          if (hitPartial) {
            closePartial(pTarget);
            partialFiredThisBar = true;
          }
        }
        // Only fill Full TP on bars where Partial didn't just trigger (unless gap/clean continuation)
        if (pos && !partialFiredThisBar && pos.tp !== null) {
          const hitTP =
            (pos.side === 'LONG' && b.high >= pos.tp) ||
            (pos.side === 'SHORT' && b.low <= pos.tp);
          if (hitTP) {
            closeFull(pos.tp);
          }
        }
        // Auto-BE @ 1R (applies to next bar forward)
        if (pos && sParams.autoBE && !pos.movedBE && pos.initRiskDist > 0) {
          const fav = pos.side === 'LONG' ? b.high - pos.entryPrice : pos.entryPrice - b.low;
          if (fav >= pos.initRiskDist) {
            pos.sl = pos.entryPrice;
            pos.movedBE = true;
          }
        }
      }
    }

    // 3. Evaluate new strategy signal at bar CLOSE to execute at NEXT bar's open
    if (!pos && !pendingSig && i < bars.length - 1) {
      const evalRes = evaluateStrategyBar({
        bars,
        idx: i,
        activeTF,
        strategyParams: sParams,
        pendingICT,
        pendingMSS,
        dayTradeCount: dayTrades,
        drawOverlays: false,
      });
      pendingICT = evalRes.nextPendingICT;
      pendingMSS = evalRes.nextPendingMSS;

      if (evalRes.signal) {
        pendingSig = evalRes.signal;
      }
    }

    // 4. Challenge Equity & Drawdown check
    const unr = pos
      ? (pos.side === 'LONG' ? b.close - pos.entryPrice : pos.entryPrice - b.close) *
        pos.units *
        multiplier
      : 0;
    const eq = cash + unr;
    if (eq > peakEq) peakEq = eq;
    if (eq > dayHighWater) dayHighWater = eq;

    const ddFromPeak = peakEq > 0 ? ((peakEq - eq) / peakEq) * 100 : 0;
    if (ddFromPeak > maxDdPct) maxDdPct = ddFromPeak;

    const dailyFloor = dayStartCash - challenge.size * (challenge.dailyLoss / 100);
    let maxFloor = challenge.size * (1 - challenge.maxLoss / 100);
    if (challenge.ddType === 'trailing') {
      maxFloor = Math.min(
        challenge.size,
        Math.max(maxFloor, peakEq - challenge.size * (challenge.maxLoss / 100))
      );
    }

    if (eq <= dailyFloor || eq <= maxFloor) {
      breachedCount += 1;
      resetRunCycle();
      continue;
    }

    // Check target / phase completion
    if (challenge.phases > 0 && currentPhase > 0) {
      const targetPct = currentPhase === 1 ? challenge.p1Target : challenge.p2Target;
      const targetEq = challenge.size * (1 + targetPct / 100);
      if (eq >= targetEq && tradingDays.size >= challenge.minDays) {
        if (currentPhase < challenge.phases) {
          currentPhase += 1;
          cash = challenge.size;
          peakEq = challenge.size;
          dayStartCash = challenge.size;
          dayHighWater = challenge.size;
          dayTrades = 0;
          todayRealized = 0;
          tradingDays.clear();
          pos = null;
        } else {
          passedCount += 1;
          resetRunCycle();
        }
      }
    }
  }

  const winRatePct = trades > 0 ? (wins / trades) * 100 : 0;
  const profitFactor =
    grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0;
  const expectancyDollars = trades > 0 ? netPnlSum / trades : 0;
  const totalRuns = passedCount + breachedCount;
  const passRatePct = totalRuns > 0 ? (passedCount / totalRuns) * 100 : 0;

  return {
    strategy,
    title: STRATEGY_DESCRIPTIONS[strategy].title.replace(/\s*\([^)]*\)/, ''),
    presetLabel: label,
    trades,
    wins,
    winRatePct,
    profitFactor,
    expectancyDollars,
    netPnlDollars: netPnlSum,
    maxDdPct,
    passedCount,
    breachedCount,
    passRatePct,
    barsTested: bars.length,
    longTrades,
    longWinRatePct: longTrades > 0 ? (longWins / longTrades) * 100 : 0,
    longNetPnl,
    shortTrades,
    shortWinRatePct: shortTrades > 0 ? (shortWins / shortTrades) * 100 : 0,
    shortNetPnl,
    sessions: sessionMap.map((s) => ({
      ...s,
      winRatePct: s.trades > 0 ? (s.wins / s.trades) * 100 : 0,
    })),
    weekdays: [1, 2, 3, 4, 5].map((d) => ({
      ...weekdayAccum[d],
      winRatePct:
        weekdayAccum[d].trades > 0
          ? (weekdayAccum[d].wins / weekdayAccum[d].trades) * 100
          : 0,
    })),
  };
}

function simulateSingleStrategy(params: {
  strategy: StrategyId;
  bars: import('../types/trading').OHLCBar[];
  activeTF: Timeframe;
  challenge: ChallengeConfig;
  execution: ExecutionSettings;
  multiplier: number;
}): StrategyBenchmarkRow {
  const { strategy, bars, activeTF, challenge, execution, multiplier } = params;
  const preset = getChallengeAdjustedPreset(strategy, challenge);

  const sParams: StrategyParams = {
    strategy,
    ...DEFAULT_BASE_PARAMS,
    ...preset.strategyPatch,
  };
  const simExec: ExecutionSettings = {
    ...execution,
    ...preset.executionPatch,
  };

  return simulateStrategyConfig({
    strategyParams: sParams,
    label: preset.label,
    bars,
    activeTF,
    challenge,
    execution: simExec,
    multiplier,
  });
}

export function runAllStrategiesBenchmark(params: {
  bars: import('../types/trading').OHLCBar[];
  activeTF: Timeframe;
  challenge: ChallengeConfig;
  execution: ExecutionSettings;
  multiplier: number;
}): StrategyBenchmarkRow[] {
  const { bars, activeTF, challenge, execution, multiplier } = params;
  // Cap simulation window to latest 80k bars to keep CPU responsive across desktop & mobile
  const slice = bars.length > 80000 ? bars.slice(bars.length - 80000) : bars;
  if (slice.length < 100) return [];

  const rows = STRATEGY_ORDER.map((strategy) =>
    simulateSingleStrategy({
      strategy,
      bars: slice,
      activeTF,
      challenge,
      execution,
      multiplier,
    })
  );

  rows.sort((a, b) => {
    if (b.passedCount !== a.passedCount) return b.passedCount - a.passedCount;
    if (b.passRatePct !== a.passRatePct) return b.passRatePct - a.passRatePct;
    return b.netPnlDollars - a.netPnlDollars;
  });

  return rows;
}
