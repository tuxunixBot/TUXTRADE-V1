import type { StrategyParams, Timeframe } from '../types/trading';
import { isGoldPart1StrategyId } from './goldPart1Strategies';
import type { SavedPineScript } from './pineScriptEngine';
import {
  isPineStrategyId,
  runVPBotStrategy,
  VP_BOT_STRATEGIES,
  type VPBotStrategyId,
} from './vpStrategyRunner';
import {
  DEFAULT_VP_ZONES_SETTINGS,
  type VPBacktestSummary,
  type VPBacktestTrade,
  type VPCandle,
  type VPZonesSRSettings,
} from './vpZonesSR';

export type RobustnessVerdict = 'VIABLE' | 'DIG_DEEPER' | 'REJECTED';
export type RobustnessCheckCategory = 'deal_breaker' | 'warning' | 'benchmark';
export type RobustnessCheckStatus = 'PASS' | 'WARN' | 'FAIL' | 'INFO';

export interface RobustnessCheckItem {
  id: string;
  title: string;
  category: RobustnessCheckCategory;
  status: RobustnessCheckStatus;
  observed: string;
  threshold: string;
  detail: string;
}

export interface RobustnessMonteCarloSummary {
  runs: number;
  profitableProbPct: number;
  dd10RiskProbPct: number;
  medianEquity: number;
  p05Equity: number;
  p95MaxDdPct: number;
  worstMaxDdPct: number;
}

export interface RobustnessSplitSummary {
  label: string;
  bars: number;
  trades: number;
  winRatePct: number;
  profitFactor: number;
  netPnL: number;
  maxDrawdownPct: number;
}

export interface RobustnessEraBucket {
  label: string;
  trades: number;
  wins: number;
  winRatePct: number;
  profitFactor: number;
  netPnL: number;
}

export interface RobustnessNearbyVariant {
  label: string;
  trades: number;
  profitFactor: number;
  netPnL: number;
  maxDrawdownPct: number;
  passed: boolean;
}

export interface RobustnessEfficiencyMetrics {
  avgMaeR: number;
  avgMfeR: number;
  avgWinMaeR: number;
  avgLossMfeR: number;
  reversedFrom1RCount: number;
  avgBarsHeld: number;
  edgeRatio: number;
}

export interface RobustnessBuyHoldBenchmark {
  bars: number;
  returnPct: number;
  netPnL: number;
  maxDrawdownPct: number;
  alphaNetPnL: number;
  outperformed: boolean;
}

export interface RobustnessAuditReport {
  generatedAt: number;
  strategyId: VPBotStrategyId;
  strategyLabel: string;
  verdict: RobustnessVerdict;
  dealBreakersPassed: number;
  dealBreakersTotal: number;
  warningsPassed: number;
  warningsTotal: number;
  checks: RobustnessCheckItem[];
  monteCarlo: RobustnessMonteCarloSummary | null;
  walkForward: {
    inSample: RobustnessSplitSummary;
    outOfSample: RobustnessSplitSummary;
    oosDecayPct: number | null;
  } | null;
  twoXFeeStress: {
    stressedNetPnL: number;
    stressedPF: number;
    extraFeeDrag: number;
    dynamicSpreadNetPnL: number | null;
    dynamicSpreadPF: number | null;
  };
  outlierCheck: {
    removedTopN: number;
    removedProfit: number;
    remainingNetPnL: number;
    remainingPF: number;
  };
  nearbyStability: {
    variants: RobustnessNearbyVariant[];
    passRatePct: number;
  };
  eras: RobustnessEraBucket[];
  efficiency: RobustnessEfficiencyMetrics;
  buyHold: RobustnessBuyHoldBenchmark | null;
  failedOrWarnIds: string[];
}

export interface StrategyLeaderboardEntry {
  strategyId: VPBotStrategyId;
  label: string;
  category: 'VP & Part 1 Gold' | 'Core Price Action' | 'Pine Script';
  verdict: RobustnessVerdict;
  passCount: number;
  totalChecks: number;
  summary: VPBacktestSummary;
  twoXFeeNetPnL: number;
  twoXFeePF: number;
  oosPF: number | null;
  oosNetPnL: number | null;
  top3ExcludedNetPnL: number;
  avgMaeR: number;
  avgMfeR: number;
  buyHoldAlpha: number;
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function formatMoney(v: number): string {
  const sign = v >= 0 ? '+' : '-';
  return `${sign}$${Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

function formatPF(pf: number): string {
  if (!Number.isFinite(pf)) return 'INF';
  return pf.toFixed(2);
}

function calcTradeSetStats(trades: readonly VPBacktestTrade[]): {
  netPnL: number;
  profitFactor: number;
  winRatePct: number;
  wins: number;
} {
  let netPnL = 0;
  let winSum = 0;
  let lossSum = 0;
  let wins = 0;
  for (let i = 0; i < trades.length; i++) {
    const p = trades[i].netPnL;
    netPnL += p;
    if (p > 0) {
      winSum += p;
      wins += 1;
    } else if (p < 0) {
      lossSum += Math.abs(p);
    }
  }
  const profitFactor = lossSum > 0 ? winSum / lossSum : winSum > 0 ? Infinity : 0;
  const winRatePct = trades.length > 0 ? (wins / trades.length) * 100 : 0;
  return { netPnL, profitFactor, winRatePct, wins };
}

export function computeTwoXFeeStress(
  trades: readonly VPBacktestTrade[],
  settings: VPZonesSRSettings
): {
  stressedNetPnL: number;
  stressedPF: number;
  extraFeeDrag: number;
} {
  const s = { ...DEFAULT_VP_ZONES_SETTINGS, ...settings };
  const extraSlipPtsPerSide = Math.max(s.tickSize, s.slippageTicks * s.tickSize);
  let stressedNetPnL = 0;
  let winSum = 0;
  let lossSum = 0;
  let extraFeeDrag = 0;

  for (let i = 0; i < trades.length; i++) {
    const t = trades[i];
    const extraComm = t.commission > 0 ? t.commission : s.commissionPerContract * t.qty * 2;
    const extraSlipDollars = extraSlipPtsPerSide * 2 * t.qty * s.pointValue;
    const drag = extraComm + extraSlipDollars;
    extraFeeDrag += drag;
    const stressed = t.netPnL - drag;
    stressedNetPnL += stressed;
    if (stressed > 0) winSum += stressed;
    else if (stressed < 0) lossSum += Math.abs(stressed);
  }

  const stressedPF = lossSum > 0 ? winSum / lossSum : winSum > 0 ? Infinity : 0;
  return { stressedNetPnL, stressedPF, extraFeeDrag };
}

export function computeOutlierRemovalCheck(
  trades: readonly VPBacktestTrade[],
  topN = 3
): {
  removedTopN: number;
  removedProfit: number;
  remainingNetPnL: number;
  remainingPF: number;
} {
  if (trades.length === 0) {
    return { removedTopN: 0, removedProfit: 0, remainingNetPnL: 0, remainingPF: 0 };
  }
  const winningIdx: Array<{ idx: number; pnl: number }> = [];
  for (let i = 0; i < trades.length; i++) {
    if (trades[i].netPnL > 0) winningIdx.push({ idx: i, pnl: trades[i].netPnL });
  }
  winningIdx.sort((a, b) => b.pnl - a.pnl);
  const removeSet = new Set<number>();
  let removedProfit = 0;
  const take = Math.min(topN, Math.max(0, trades.length - 1), winningIdx.length);
  for (let k = 0; k < take; k++) {
    removeSet.add(winningIdx[k].idx);
    removedProfit += winningIdx[k].pnl;
  }

  let remainingNetPnL = 0;
  let winSum = 0;
  let lossSum = 0;
  for (let i = 0; i < trades.length; i++) {
    if (removeSet.has(i)) continue;
    const p = trades[i].netPnL;
    remainingNetPnL += p;
    if (p > 0) winSum += p;
    else if (p < 0) lossSum += Math.abs(p);
  }
  const remainingPF = lossSum > 0 ? winSum / lossSum : winSum > 0 ? Infinity : 0;
  return {
    removedTopN: take,
    removedProfit,
    remainingNetPnL,
    remainingPF,
  };
}

export function runMonteCarloAudit(
  trades: readonly VPBacktestTrade[],
  initialCapital: number,
  runs = 1000,
  seed = 1337
): RobustnessMonteCarloSummary | null {
  if (trades.length < 5) return null;
  const n = trades.length;
  const pnls = new Float64Array(n);
  for (let i = 0; i < n; i++) pnls[i] = trades[i].netPnL;

  const endEquities = new Float64Array(runs);
  const maxDds = new Float64Array(runs);
  let profitableCount = 0;
  let dd10Count = 0;
  let worstMaxDdPct = 0;
  const rng = createMulberry32(seed + n * 17);
  const work = new Float64Array(n);

  for (let r = 0; r < runs; r++) {
    work.set(pnls);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = work[i];
      work[i] = work[j];
      work[j] = tmp;
    }

    let eq = initialCapital;
    let peak = initialCapital;
    let maxDdPct = 0;
    for (let i = 0; i < n; i++) {
      eq += work[i];
      if (eq > peak) peak = eq;
      const ddPct = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
    }

    if (eq > initialCapital) profitableCount += 1;
    if (maxDdPct >= 10) dd10Count += 1;
    if (maxDdPct > worstMaxDdPct) worstMaxDdPct = maxDdPct;
    endEquities[r] = eq;
    maxDds[r] = maxDdPct;
  }

  const sortedEq = Array.from(endEquities).sort((a, b) => a - b);
  const sortedDd = Array.from(maxDds).sort((a, b) => a - b);

  return {
    runs,
    profitableProbPct: (profitableCount / runs) * 100,
    dd10RiskProbPct: (dd10Count / runs) * 100,
    medianEquity: sortedEq[Math.floor(runs * 0.5)] ?? initialCapital,
    p05Equity: sortedEq[Math.floor(runs * 0.05)] ?? initialCapital,
    p95MaxDdPct: sortedDd[Math.min(runs - 1, Math.floor(runs * 0.95))] ?? 0,
    worstMaxDdPct,
  };
}

export function computeEfficiencyMetrics(trades: readonly VPBacktestTrade[]): RobustnessEfficiencyMetrics {
  if (trades.length === 0) {
    return {
      avgMaeR: 0,
      avgMfeR: 0,
      avgWinMaeR: 0,
      avgLossMfeR: 0,
      reversedFrom1RCount: 0,
      avgBarsHeld: 0,
      edgeRatio: 0,
    };
  }
  let maeSum = 0;
  let mfeSum = 0;
  let winMaeSum = 0;
  let winCount = 0;
  let lossMfeSum = 0;
  let lossCount = 0;
  let reversedFrom1RCount = 0;
  let barsSum = 0;

  for (let i = 0; i < trades.length; i++) {
    const t = trades[i];
    const mae = t.maeR ?? (t.netPnL < 0 ? Math.abs(t.rMultiple) : 0.35);
    const mfe = t.mfeR ?? (t.netPnL > 0 ? Math.max(0.5, t.rMultiple) : 0.25);
    maeSum += mae;
    mfeSum += mfe;
    barsSum += t.barsHeld ?? Math.max(1, t.exitIndex - t.entryIndex + 1);
    if (t.netPnL > 0) {
      winMaeSum += mae;
      winCount += 1;
    } else if (t.netPnL < 0) {
      lossMfeSum += mfe;
      lossCount += 1;
      if (mfe >= 1.0) reversedFrom1RCount += 1;
    }
  }

  const avgMaeR = +(maeSum / trades.length).toFixed(2);
  const avgMfeR = +(mfeSum / trades.length).toFixed(2);
  return {
    avgMaeR,
    avgMfeR,
    avgWinMaeR: winCount > 0 ? +(winMaeSum / winCount).toFixed(2) : 0,
    avgLossMfeR: lossCount > 0 ? +(lossMfeSum / lossCount).toFixed(2) : 0,
    reversedFrom1RCount,
    avgBarsHeld: +(barsSum / trades.length).toFixed(1),
    edgeRatio: avgMaeR > 0 ? +(avgMfeR / avgMaeR).toFixed(2) : avgMfeR > 0 ? 9.99 : 0,
  };
}

export function computeBuyHoldBenchmark(
  bars: readonly VPCandle[],
  initialCapital: number,
  strategyNetPnL: number
): RobustnessBuyHoldBenchmark | null {
  if (bars.length < 10) return null;
  const startPx = bars[0].open > 0 ? bars[0].open : bars[0].close;
  const endPx = bars[bars.length - 1].close;
  if (startPx <= 0 || endPx <= 0) return null;

  let peakPx = startPx;
  let maxDdPct = 0;
  for (let i = 0; i < bars.length; i++) {
    const hi = bars[i].high;
    const lo = bars[i].low;
    if (hi > peakPx) peakPx = hi;
    const dd = peakPx > 0 ? ((peakPx - lo) / peakPx) * 100 : 0;
    if (dd > maxDdPct) maxDdPct = dd;
  }

  const returnPct = ((endPx - startPx) / startPx) * 100;
  const netPnL = initialCapital * (returnPct / 100);
  const alphaNetPnL = strategyNetPnL - netPnL;

  return {
    bars: bars.length,
    returnPct,
    netPnL,
    maxDrawdownPct: maxDdPct,
    alphaNetPnL,
    outperformed: strategyNetPnL > netPnL,
  };
}

function computeEraBuckets(trades: readonly VPBacktestTrade[]): RobustnessEraBucket[] {
  if (trades.length < 6) return [];
  const half = Math.floor(trades.length / 2);
  const firstHalf = trades.slice(0, half);
  const secondHalf = trades.slice(half);
  const s1 = calcTradeSetStats(firstHalf);
  const s2 = calcTradeSetStats(secondHalf);

  const fmtDate = (sec: number) => {
    const d = new Date(sec * 1000);
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 7) : '';
  };

  return [
    {
      label: `Era 1 (${fmtDate(firstHalf[0].entryTime)} -> ${fmtDate(firstHalf[firstHalf.length - 1].entryTime)})`,
      trades: firstHalf.length,
      wins: s1.wins,
      winRatePct: s1.winRatePct,
      profitFactor: s1.profitFactor,
      netPnL: s1.netPnL,
    },
    {
      label: `Era 2 (${fmtDate(secondHalf[0].entryTime)} -> ${fmtDate(secondHalf[secondHalf.length - 1].entryTime)})`,
      trades: secondHalf.length,
      wins: s2.wins,
      winRatePct: s2.winRatePct,
      profitFactor: s2.profitFactor,
      netPnL: s2.netPnL,
    },
  ];
}

function sliceBarsForAudit(
  bars: readonly VPCandle[],
  biasBars: readonly VPCandle[],
  maxBars = 8500
): { auditBars: readonly VPCandle[]; auditBiasBars: readonly VPCandle[] } {
  if (bars.length <= maxBars) {
    return { auditBars: bars, auditBiasBars: biasBars };
  }
  const sliced = bars.slice(bars.length - maxBars);
  const minTime = sliced[0].time - 86400 * 7;
  const slicedBias = biasBars.filter((b) => b.time >= minTime);
  return { auditBars: sliced, auditBiasBars: slicedBias };
}

export function runRobustnessAudit(params: {
  strategyId: VPBotStrategyId;
  strategyLabel: string;
  bars: readonly VPCandle[];
  biasBars: readonly VPCandle[];
  timeframe: Timeframe;
  vpSettings: VPZonesSRSettings;
  strategyParams?: Partial<StrategyParams>;
  pineCode?: string;
  summary: VPBacktestSummary;
  trades: readonly VPBacktestTrade[];
  monteCarloSeed?: number;
}): RobustnessAuditReport {
  const {
    strategyId,
    strategyLabel,
    bars,
    biasBars,
    timeframe,
    vpSettings,
    strategyParams,
    pineCode,
    summary,
    trades,
    monteCarloSeed = 1337,
  } = params;

  const s: VPZonesSRSettings = { ...DEFAULT_VP_ZONES_SETTINGS, ...vpSettings };
  const { auditBars, auditBiasBars } = sliceBarsForAudit(bars, biasBars, 8500);

  // 1. Trade-level Stress & Analytics
  const feeStress = computeTwoXFeeStress(trades, s);
  const outlier = computeOutlierRemovalCheck(trades, 3);
  const monteCarlo = runMonteCarloAudit(trades, s.initialCapital, 1000, monteCarloSeed);
  const eras = computeEraBuckets(trades);
  const efficiency = computeEfficiencyMetrics(trades);
  const buyHold = computeBuyHoldBenchmark(auditBars, s.initialCapital, summary.netPnL);

  // 2. Dynamic Rollover/Spike Spread Stress simulation on loaded bars
  let dynamicSpreadNetPnL: number | null = null;
  let dynamicSpreadPF: number | null = null;
  if (auditBars.length >= 60) {
    const spreadRes = runVPBotStrategy({
      strategyId,
      bars: auditBars,
      biasBars: auditBiasBars,
      timeframe,
      vpSettings: { ...s, dynamicSpreadStress: true },
      strategyParams,
      pineCode,
    });
    dynamicSpreadNetPnL = spreadRes.summary.netPnL;
    dynamicSpreadPF = spreadRes.summary.profitFactor;
  }

  // 3. Unseen Period Walk-Forward (70% In-Sample vs 30% Out-of-Sample)
  let walkForward: RobustnessAuditReport['walkForward'] = null;
  if (auditBars.length >= 140) {
    const splitIdx = Math.floor(auditBars.length * 0.7);
    const warmupOverlap = Math.min(180, splitIdx);
    const isBars = auditBars.slice(0, splitIdx);
    const oosRawBars = auditBars.slice(splitIdx - warmupOverlap);
    const oosBoundaryTime = auditBars[splitIdx].time;

    const isRun = runVPBotStrategy({
      strategyId,
      bars: isBars,
      biasBars: auditBiasBars.filter((b) => b.time <= auditBars[splitIdx - 1].time),
      timeframe,
      vpSettings: s,
      strategyParams,
      pineCode,
    });

    const oosRun = runVPBotStrategy({
      strategyId,
      bars: oosRawBars,
      biasBars: auditBiasBars,
      timeframe,
      vpSettings: s,
      strategyParams,
      pineCode,
    });
    const oosTradesOnly = oosRun.trades.filter((t) => t.entryTime >= oosBoundaryTime);
    const oosStats = calcTradeSetStats(oosTradesOnly);

    const oosDecayPct =
      isRun.summary.profitFactor > 0 && Number.isFinite(isRun.summary.profitFactor)
        ? ((oosStats.profitFactor - isRun.summary.profitFactor) / isRun.summary.profitFactor) * 100
        : null;

    walkForward = {
      inSample: {
        label: 'In-Sample (First 70%)',
        bars: isBars.length,
        trades: isRun.summary.totalTrades,
        winRatePct: isRun.summary.winRatePct,
        profitFactor: isRun.summary.profitFactor,
        netPnL: isRun.summary.netPnL,
        maxDrawdownPct: isRun.summary.maxDrawdownPct,
      },
      outOfSample: {
        label: 'Unseen Period (Last 30%)',
        bars: auditBars.length - splitIdx,
        trades: oosTradesOnly.length,
        winRatePct: oosStats.winRatePct,
        profitFactor: oosStats.profitFactor,
        netPnL: oosStats.netPnL,
        maxDrawdownPct: oosRun.summary.maxDrawdownPct,
      },
      oosDecayPct,
    };
  }

  // 4. Nearby Parameter Stability (±15% tweaks)
  const variants: RobustnessNearbyVariant[] = [];
  if (auditBars.length >= 80) {
    const paramGrid: Array<{ label: string; patch: Partial<VPZonesSRSettings> }> = [
      { label: 'R:R -15%', patch: { rr: Math.max(1.0, +(s.rr * 0.85).toFixed(2)) } },
      { label: 'R:R +15%', patch: { rr: +(s.rr * 1.15).toFixed(2) } },
      {
        label: 'Stop/ATR Buffer +20%',
        patch: { slBufferATR: Math.max(0.05, +(s.slBufferATR * 1.2).toFixed(2)) },
      },
      {
        label: s.beR > 0 ? 'Break-Even @ 1.25R' : 'Break-Even @ 1.0R',
        patch: { beR: s.beR > 0 ? 1.25 : 1.0 },
      },
    ];

    for (const item of paramGrid) {
      const vr = runVPBotStrategy({
        strategyId,
        bars: auditBars,
        biasBars: auditBiasBars,
        timeframe,
        vpSettings: { ...s, ...item.patch },
        strategyParams,
        pineCode,
      });
      variants.push({
        label: item.label,
        trades: vr.summary.totalTrades,
        profitFactor: vr.summary.profitFactor,
        netPnL: vr.summary.netPnL,
        maxDrawdownPct: vr.summary.maxDrawdownPct,
        passed: vr.summary.totalTrades >= 3 && vr.summary.netPnL > 0 && vr.summary.profitFactor >= 1.0,
      });
    }
  }
  const passVariants = variants.filter((v) => v.passed).length;
  const nearbyPassRate = variants.length > 0 ? (passVariants / variants.length) * 100 : 0;

  // 5. Build the 11 BacktestStudio-style Checks
  const checks: RobustnessCheckItem[] = [];

  // #1 Deal-breaker: Enough Trades
  checks.push({
    id: 'enough_trades',
    title: '01. Enough Trades (Statistical Sample)',
    category: 'deal_breaker',
    status:
      summary.totalTrades >= 30 ? 'PASS' : summary.totalTrades >= 15 ? 'WARN' : 'FAIL',
    observed: `${summary.totalTrades} trades`,
    threshold: '>= 30 trades',
    detail:
      summary.totalTrades >= 30
        ? 'Sample size is large enough for statistical significance.'
        : 'Too few closed trades to separate real edge from random luck.',
  });

  // #2 Deal-breaker: Net Profitable After Fees
  checks.push({
    id: 'after_fees',
    title: '02. Net Positive After Fees',
    category: 'deal_breaker',
    status:
      summary.totalTrades > 0 && summary.netPnL > 0 && summary.profitFactor >= 1.05
        ? 'PASS'
        : summary.netPnL > 0
        ? 'WARN'
        : 'FAIL',
    observed: `${formatMoney(summary.netPnL)} (PF ${formatPF(summary.profitFactor)})`,
    threshold: 'Net > $0 · PF >= 1.05',
    detail: `Includes $${summary.totalCommission.toFixed(2)} commissions + ${s.slippageTicks} tick slippage.`,
  });

  // #3 Deal-breaker: Fees Doubled + Dynamic Rollover Stress
  const twoXPass =
    summary.totalTrades > 0 &&
    feeStress.stressedNetPnL > 0 &&
    feeStress.stressedPF >= 1.0 &&
    (dynamicSpreadNetPnL === null || dynamicSpreadNetPnL > 0);
  const twoXWarn = feeStress.stressedNetPnL > 0;
  checks.push({
    id: 'fees_doubled',
    title: '03. 2x Fees & Rollover Spread Stress',
    category: 'deal_breaker',
    status: twoXPass ? 'PASS' : twoXWarn ? 'WARN' : 'FAIL',
    observed: `2x Net ${formatMoney(feeStress.stressedNetPnL)} · PF ${formatPF(feeStress.stressedPF)}`,
    threshold: 'Remains profitable at 2x costs',
    detail:
      dynamicSpreadNetPnL !== null
        ? `Rollover/Volatility spike spread test: ${formatMoney(dynamicSpreadNetPnL)} (PF ${formatPF(dynamicSpreadPF ?? 0)}).`
        : 'Re-priced all trades with doubled commission & doubled minimum slippage.',
  });

  // #4 Deal-breaker: Worst Drop (Max Drawdown vs Return & Prop 10% Limit)
  const romad = summary.maxDrawdown > 0 ? summary.netPnL / summary.maxDrawdown : summary.netPnL > 0 ? 10 : 0;
  const ddPass = summary.maxDrawdownPct <= 10 && romad >= 1.0 && summary.netPnL > 0;
  const ddWarn = summary.maxDrawdownPct <= 12 && summary.netPnL > 0;
  checks.push({
    id: 'worst_drop',
    title: '04. Worst Drop (Max Drawdown)',
    category: 'deal_breaker',
    status: ddPass ? 'PASS' : ddWarn ? 'WARN' : 'FAIL',
    observed: `-${summary.maxDrawdownPct.toFixed(2)}% (RoMaD ${romad.toFixed(2)}x)`,
    threshold: '<= 10% DD · RoMaD >= 1.0x',
    detail: `Peak-to-valley drawdown -$${summary.maxDrawdown.toFixed(0)} vs Net ${formatMoney(summary.netPnL)}.`,
  });

  // #5 Deal-breaker: Unseen Periods (70/30 Walk-Forward)
  let oosStatus: RobustnessCheckStatus = 'WARN';
  let oosObserved = 'Insufficient bars (<140)';
  let oosDetail = 'Load at least 140 bars to verify In-Sample vs Out-of-Sample stability.';
  if (walkForward) {
    const oos = walkForward.outOfSample;
    oosObserved = `OOS ${oos.trades}t · PF ${formatPF(oos.profitFactor)} · ${formatMoney(oos.netPnL)}`;
    if (oos.trades >= 5 && oos.netPnL > 0 && oos.profitFactor >= 1.05) {
      oosStatus = 'PASS';
      oosDetail = `Out-of-sample held positive against In-Sample PF ${formatPF(walkForward.inSample.profitFactor)}.`;
    } else if (oos.trades >= 3 && oos.netPnL > 0) {
      oosStatus = 'WARN';
      oosDetail = 'Out-of-sample is positive, but trade sample in unseen window is small.';
    } else {
      oosStatus = 'FAIL';
      oosDetail = 'Performance degraded or lacked trades in the unseen final 30% period.';
    }
  }
  checks.push({
    id: 'unseen_periods',
    title: '05. Unseen Periods (Walk-Forward 70/30)',
    category: 'deal_breaker',
    status: oosStatus,
    observed: oosObserved,
    threshold: 'OOS PF >= 1.05 & Net > $0',
    detail: oosDetail,
  });

  // #6 Warning: A Few Lucky Trades (Top 3 outliers stripped)
  const outlierPass =
    trades.length >= 5 && outlier.remainingNetPnL > 0 && outlier.remainingPF >= 1.0;
  checks.push({
    id: 'lucky_trades',
    title: '06. A Few Lucky Trades (Excl. Top 3)',
    category: 'warning',
    status: outlierPass ? 'PASS' : trades.length < 5 ? 'WARN' : 'FAIL',
    observed: `${formatMoney(outlier.remainingNetPnL)} (PF ${formatPF(outlier.remainingPF)})`,
    threshold: 'Positive excluding top 3 wins',
    detail: `Top ${outlier.removedTopN} winning trades contributed ${formatMoney(outlier.removedProfit)} of total profit.`,
  });

  // #7 Warning: Less Luck (Monte Carlo 1000x)
  let mcStatus: RobustnessCheckStatus = 'WARN';
  let mcObserved = 'Need >= 5 trades';
  let mcDetail = 'Complete at least 5 closed trades for 1,000x sequence permutation.';
  if (monteCarlo) {
    mcObserved = `${monteCarlo.profitableProbPct.toFixed(0)}% profit · P95 DD -${monteCarlo.p95MaxDdPct.toFixed(1)}%`;
    mcStatus =
      monteCarlo.profitableProbPct >= 75 && monteCarlo.p95MaxDdPct <= 10
        ? 'PASS'
        : monteCarlo.profitableProbPct >= 55
        ? 'WARN'
        : 'FAIL';
    mcDetail = `Across 1,000 random sequences, median equity is $${monteCarlo.medianEquity.toLocaleString(undefined, { maximumFractionDigits: 0 })} (worst DD -${monteCarlo.worstMaxDdPct.toFixed(1)}%).`;
  }
  checks.push({
    id: 'less_luck',
    title: '07. Less Luck (1,000x Monte Carlo)',
    category: 'warning',
    status: mcStatus,
    observed: mcObserved,
    threshold: '>= 75% win runs · P95 DD <= 10%',
    detail: mcDetail,
  });

  // #8 Warning: Nearby Parameters
  checks.push({
    id: 'nearby_params',
    title: '08. Nearby Parameter Stability',
    category: 'warning',
    status:
      variants.length === 0
        ? 'WARN'
        : nearbyPassRate >= 75
        ? 'PASS'
        : nearbyPassRate >= 50
        ? 'WARN'
        : 'FAIL',
    observed: variants.length > 0 ? `${passVariants}/${variants.length} configs profitable` : 'Need >= 80 bars',
    threshold: '>= 75% neighboring variants positive',
    detail: 'Checks ±15% R:R, wider stop buffer, and BE changes to distinguish plateaus from curve-fit spikes.',
  });

  // #9 Warning: Another Era Consistency
  const era1Ok = eras.length === 2 && eras[0].netPnL > 0;
  const era2Ok = eras.length === 2 && eras[1].netPnL > 0;
  checks.push({
    id: 'another_era',
    title: '09. Another Era Consistency',
    category: 'warning',
    status:
      eras.length < 2
        ? 'WARN'
        : era1Ok && era2Ok
        ? 'PASS'
        : era1Ok || era2Ok
        ? 'WARN'
        : 'FAIL',
    observed:
      eras.length === 2
        ? `Era 1 ${formatMoney(eras[0].netPnL)} · Era 2 ${formatMoney(eras[1].netPnL)}`
        : 'Need >= 6 trades',
    threshold: 'Both halves profitable',
    detail: 'Splits trade history chronologically in half to test regime durability over time.',
  });

  // #10 Warning: Entry/Exit MAE-MFE Edge Ratio
  checks.push({
    id: 'mae_mfe_efficiency',
    title: '10. MAE / MFE Execution Efficiency',
    category: 'warning',
    status:
      trades.length < 4
        ? 'WARN'
        : efficiency.edgeRatio >= 1.25
        ? 'PASS'
        : efficiency.edgeRatio >= 0.9
        ? 'WARN'
        : 'FAIL',
    observed: `Edge ${efficiency.edgeRatio.toFixed(2)}x (${efficiency.avgMfeR.toFixed(2)}R MFE / ${efficiency.avgMaeR.toFixed(2)}R MAE)`,
    threshold: 'MFE/MAE Edge >= 1.25x',
    detail:
      efficiency.reversedFrom1RCount > 0
        ? `${efficiency.reversedFrom1RCount} losing trade(s) reached >= +1.0R MFE before stopping out.`
        : `Average trade held ${efficiency.avgBarsHeld.toFixed(1)} bars with clean entry timing.`,
  });

  // #11 Benchmark: Against the Market (Buy & Hold)
  checks.push({
    id: 'against_market',
    title: '11. Against Buy & Hold Benchmark',
    category: 'benchmark',
    status: 'INFO',
    observed: buyHold
      ? `Strat ${formatMoney(summary.netPnL)} vs B&H ${formatMoney(buyHold.netPnL)}`
      : 'Need >= 10 bars',
    threshold: 'Informational Alpha Comparison',
    detail: buyHold
      ? `Passive Buy & Hold returned ${buyHold.returnPct >= 0 ? '+' : ''}${buyHold.returnPct.toFixed(2)}% with -${buyHold.maxDrawdownPct.toFixed(2)}% drawdown.`
      : 'Load price history to benchmark passive return.',
  });

  const dealBreakers = checks.filter((c) => c.category === 'deal_breaker');
  const warnings = checks.filter((c) => c.category === 'warning');
  const dealBreakersPassed = dealBreakers.filter((c) => c.status === 'PASS').length;
  const warningsPassed = warnings.filter((c) => c.status === 'PASS').length;
  const hasDealBreakerFail = dealBreakers.some((c) => c.status === 'FAIL');
  const hasDealBreakerWarn = dealBreakers.some((c) => c.status === 'WARN');
  const warningFails = warnings.filter((c) => c.status === 'FAIL').length;

  let verdict: RobustnessVerdict = 'VIABLE';
  if (hasDealBreakerFail || warningFails >= 3) {
    verdict = 'REJECTED';
  } else if (hasDealBreakerWarn || warningFails >= 1 || warningsPassed < 3) {
    verdict = 'DIG_DEEPER';
  }

  return {
    generatedAt: Date.now(),
    strategyId,
    strategyLabel,
    verdict,
    dealBreakersPassed,
    dealBreakersTotal: dealBreakers.length,
    warningsPassed,
    warningsTotal: warnings.length,
    checks,
    monteCarlo,
    walkForward,
    twoXFeeStress: {
      ...feeStress,
      dynamicSpreadNetPnL,
      dynamicSpreadPF,
    },
    outlierCheck: outlier,
    nearbyStability: {
      variants,
      passRatePct: nearbyPassRate,
    },
    eras,
    efficiency,
    buyHold,
    failedOrWarnIds: checks
      .filter((c) => c.status === 'FAIL' || c.status === 'WARN')
      .map((c) => c.id),
  };
}

export async function runStrategyAuditLeaderboard(params: {
  bars: readonly VPCandle[];
  biasBars: readonly VPCandle[];
  timeframe: Timeframe;
  vpSettings: VPZonesSRSettings;
  strategyParams?: Partial<StrategyParams>;
  pineScripts: readonly SavedPineScript[];
  onProgress?: (done: number, total: number, currentLabel: string) => void;
  signal?: AbortSignal;
}): Promise<StrategyLeaderboardEntry[]> {
  const { bars, biasBars, timeframe, vpSettings, strategyParams, pineScripts, onProgress, signal } =
    params;

  const queue: Array<{
    strategyId: VPBotStrategyId;
    label: string;
    category: StrategyLeaderboardEntry['category'];
    pineCode?: string;
  }> = VP_BOT_STRATEGIES.map((opt) => ({
    strategyId: opt.id,
    label: opt.shortLabel,
    category:
      opt.id === 'vp_zones' || opt.id === 'gold_sweep_delta' || isGoldPart1StrategyId(opt.id)
        ? 'VP & Part 1 Gold'
        : 'Core Price Action',
  }));

  for (const ps of pineScripts) {
    queue.push({
      strategyId: `pine:${ps.id}`,
      label: `Pine · ${ps.name}`,
      category: 'Pine Script',
      pineCode: ps.code,
    });
  }

  const results: StrategyLeaderboardEntry[] = [];
  for (let i = 0; i < queue.length; i++) {
    if (signal?.aborted) break;
    const item = queue[i];
    onProgress?.(i, queue.length, item.label);
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (signal?.aborted) break;

    const runRes = runVPBotStrategy({
      strategyId: item.strategyId,
      bars,
      biasBars,
      timeframe,
      vpSettings,
      strategyParams,
      pineCode: item.pineCode,
    });

    const audit = runRobustnessAudit({
      strategyId: item.strategyId,
      strategyLabel: item.label,
      bars,
      biasBars,
      timeframe,
      vpSettings,
      strategyParams,
      pineCode: item.pineCode,
      summary: runRes.summary,
      trades: runRes.trades,
    });

    const passCount = audit.checks.filter((c) => c.status === 'PASS').length;
    results.push({
      strategyId: item.strategyId,
      label: item.label,
      category: item.category,
      verdict: audit.verdict,
      passCount,
      totalChecks: 10, // 5 deal breakers + 5 warnings
      summary: runRes.summary,
      twoXFeeNetPnL: audit.twoXFeeStress.stressedNetPnL,
      twoXFeePF: audit.twoXFeeStress.stressedPF,
      oosPF: audit.walkForward ? audit.walkForward.outOfSample.profitFactor : null,
      oosNetPnL: audit.walkForward ? audit.walkForward.outOfSample.netPnL : null,
      top3ExcludedNetPnL: audit.outlierCheck.remainingNetPnL,
      avgMaeR: audit.efficiency.avgMaeR,
      avgMfeR: audit.efficiency.avgMfeR,
      buyHoldAlpha: audit.buyHold ? audit.buyHold.alphaNetPnL : runRes.summary.netPnL,
    });
  }
  onProgress?.(queue.length, queue.length, 'Done');

  const rankVerdict = (v: RobustnessVerdict) => (v === 'VIABLE' ? 3 : v === 'DIG_DEEPER' ? 2 : 1);
  return results.sort((a, b) => {
    const vd = rankVerdict(b.verdict) - rankVerdict(a.verdict);
    if (vd !== 0) return vd;
    if (b.passCount !== a.passCount) return b.passCount - a.passCount;
    return b.twoXFeeNetPnL - a.twoXFeeNetPnL;
  });
}

export function buildQuantAuditBrief(params: {
  symbol: string;
  timeframe: Timeframe;
  audit: RobustnessAuditReport;
  summary: VPBacktestSummary;
  vpSettings: VPZonesSRSettings;
  pineCode?: string;
}): string {
  const { symbol, timeframe, audit, summary, vpSettings, pineCode } = params;
  const lines: string[] = [
    `# Quantitative Strategy Robustness Audit (${symbol} · ${timeframe.toUpperCase()})`,
    `Strategy: ${audit.strategyLabel} (${audit.strategyId})`,
    `Verdict: ${audit.verdict} | Deal-Breakers Passed: ${audit.dealBreakersPassed}/${audit.dealBreakersTotal} | Warnings Passed: ${audit.warningsPassed}/${audit.warningsTotal}`,
    '',
    '## Core Metrics',
    `- Net PnL: ${formatMoney(summary.netPnL)} (${summary.returnPct.toFixed(2)}%) | Trades: ${summary.totalTrades} | Win Rate: ${summary.winRatePct.toFixed(1)}%`,
    `- Profit Factor: ${formatPF(summary.profitFactor)} | Max Drawdown: -${summary.maxDrawdownPct.toFixed(2)}% (-$${summary.maxDrawdown.toFixed(0)})`,
    `- 2x Fee Stress Net: ${formatMoney(audit.twoXFeeStress.stressedNetPnL)} (PF ${formatPF(audit.twoXFeeStress.stressedPF)})`,
    audit.walkForward
      ? `- Walk-Forward 70/30: IS PF ${formatPF(audit.walkForward.inSample.profitFactor)} vs OOS PF ${formatPF(audit.walkForward.outOfSample.profitFactor)} (${audit.walkForward.outOfSample.trades} OOS trades)`
      : '- Walk-Forward: Not enough bars',
    `- MAE/MFE Efficiency: Avg MAE ${audit.efficiency.avgMaeR.toFixed(2)}R | Avg MFE ${audit.efficiency.avgMfeR.toFixed(2)}R | Edge Ratio ${audit.efficiency.edgeRatio.toFixed(2)}x | Reversed >=1R Losers: ${audit.efficiency.reversedFrom1RCount}`,
    `- Current Settings: RR=${vpSettings.rr}, BE=${vpSettings.beR}R, HTF=${vpSettings.useTrend ? 'ON' : 'OFF'}, DynamicSpreadStress=${vpSettings.dynamicSpreadStress ? 'ON' : 'OFF'}`,
    '',
    '## All 11 Robustness Checks',
    ...audit.checks.map(
      (c) => `- [${c.status}] ${c.title}: ${c.observed} (Target: ${c.threshold}) — ${c.detail}`
    ),
  ];

  if (isPineStrategyId(audit.strategyId) && pineCode?.trim()) {
    lines.push('', '## Active Pine Script Source', '```pine', pineCode.trim(), '```');
  }

  lines.push(
    '',
    '## Diagnostic Objective',
    'Diagnose why the FAIL/WARN checks above broke, identify any overfitting or spread/session leakage, and propose concrete rule, exit, or Pine Script fixes so all 5 Deal-Breakers pass with >= 30 trades and positive Out-of-Sample Profit Factor.'
  );

  return lines.join('\n');
}
