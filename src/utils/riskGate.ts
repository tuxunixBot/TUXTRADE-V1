import type { ChallengeConfig, ExecutionSettings, SymbolCode } from '../types/trading';

export const DEFAULT_EXECUTION_BY_SYMBOL: Record<
  SymbolCode,
  { commissionPerUnit: number; slippagePts: number }
> = {
  XAUUSD: { commissionPerUnit: 7.0, slippagePts: 0.12 },
  MNQ: { commissionPerUnit: 1.5, slippagePts: 0.25 },
  NQ: { commissionPerUnit: 4.5, slippagePts: 0.25 },
  SP500: { commissionPerUnit: 1.5, slippagePts: 0.25 },
  BTCUSDT: { commissionPerUnit: 18.0, slippagePts: 4.0 },
  ETHUSDT: { commissionPerUnit: 2.2, slippagePts: 0.45 },
  SOLUSDT: { commissionPerUnit: 0.14, slippagePts: 0.04 },
};

export function applyEntrySlippage(
  side: 'LONG' | 'SHORT',
  price: number,
  slippagePts: number
): number {
  const slip = Math.max(0, slippagePts || 0);
  return side === 'LONG' ? +(price + slip).toFixed(4) : +(price - slip).toFixed(4);
}

export function applyExitSlippage(
  side: 'LONG' | 'SHORT',
  price: number,
  slippagePts: number
): number {
  const slip = Math.max(0, slippagePts || 0);
  return side === 'LONG' ? +(price - slip).toFixed(4) : +(price + slip).toFixed(4);
}

export interface RiskGateCheck {
  label: string;
  passed: boolean;
  detail: string;
}

export interface RiskGateResult {
  allowed: boolean;
  blockReason: string | null;
  checks: RiskGateCheck[];
  dailyRoomDollars: number;
  maxRoomDollars: number;
  estRiskDollars: number;
  estRiskPct: number;
}

export function evaluatePreTradeRiskGate(params: {
  challenge: ChallengeConfig;
  challengeLocked: boolean;
  currentEquity: number;
  dayOpenHighWater: number;
  challengePeakEq: number;
  execution: ExecutionSettings;
  entryPrice: number;
  slPrice: number | null;
  tpPrice: number | null;
  units: number;
  multiplier: number;
  minRR?: number;
  dayTradeCount?: number;
  maxDayTrades?: number;
  todayRealizedPnl?: number;
}): RiskGateResult {
  const {
    challenge,
    challengeLocked,
    currentEquity,
    dayOpenHighWater,
    challengePeakEq,
    execution,
    entryPrice,
    slPrice,
    tpPrice,
    units,
    multiplier,
    minRR,
    dayTradeCount,
    maxDayTrades,
    todayRealizedPnl,
  } = params;

  const dailyFloor = dayOpenHighWater - challenge.size * (challenge.dailyLoss / 100);
  const dailyRoomDollars = Math.max(0, currentEquity - dailyFloor);

  let maxFloor = challenge.size * (1 - challenge.maxLoss / 100);
  if (challenge.ddType === 'trailing') {
    maxFloor = Math.min(
      challenge.size,
      Math.max(maxFloor, challengePeakEq - challenge.size * (challenge.maxLoss / 100))
    );
  }
  const maxRoomDollars = Math.max(0, currentEquity - maxFloor);

  const stopDist = slPrice ? Math.abs(entryPrice - slPrice) : 0;
  const estFees = units * Math.max(0, execution.commissionPerUnit || 0);
  const estSlipCost = units * Math.max(0, execution.slippagePts || 0) * 2 * multiplier;
  const estRiskDollars = stopDist > 0 ? stopDist * units * multiplier + estFees + estSlipCost : estFees;
  const estRiskPct = currentEquity > 0 ? (estRiskDollars / currentEquity) * 100 : 0;

  const minDailyBufferDollars = challenge.size * (Math.max(0, execution.dailyBufferPct) / 100);

  const checks: RiskGateCheck[] = [];

  // 1. Account Status
  checks.push({
    label: 'Account Active',
    passed: !challengeLocked && challenge.status !== 'FAILED',
    detail: challengeLocked ? 'Breached / Locked' : 'Active',
  });

  // 2. Daily Drawdown Buffer
  const dailyBufferOK =
    dailyRoomDollars > minDailyBufferDollars &&
    (stopDist === 0 || estRiskDollars < dailyRoomDollars * 0.85);
  checks.push({
    label: 'Daily DD Buffer',
    passed: dailyBufferOK,
    detail: `$${dailyRoomDollars.toFixed(0)} left`,
  });

  // 3. Max Drawdown Buffer
  const maxBufferOK =
    maxRoomDollars > 0 && (stopDist === 0 || estRiskDollars < maxRoomDollars * 0.9);
  checks.push({
    label: 'Max DD Buffer',
    passed: maxBufferOK,
    detail: `$${maxRoomDollars.toFixed(0)} left`,
  });

  // 4. Risk % Cap
  const riskCapOK =
    stopDist === 0 || estRiskPct <= Math.max(0.1, execution.maxRiskPctGate || 2.0) + 0.05;
  checks.push({
    label: `Risk <= ${execution.maxRiskPctGate}%`,
    passed: riskCapOK,
    detail: stopDist > 0 ? `${estRiskPct.toFixed(2)}%` : 'No SL',
  });

  // 5. Daily Trade Cap (optional)
  if (typeof dayTradeCount === 'number' && typeof maxDayTrades === 'number') {
    const countOK = dayTradeCount < maxDayTrades;
    checks.push({
      label: 'Trades / Day',
      passed: countOK,
      detail: `${dayTradeCount}/${maxDayTrades}`,
    });
  }

  // 6. Min R:R Check (when both SL and TP are specified)
  if (slPrice && tpPrice && minRR && minRR > 0) {
    const reward = Math.abs(tpPrice - entryPrice);
    const rr = stopDist > 0 ? reward / stopDist : 0;
    checks.push({
      label: `Min R:R ${minRR}`,
      passed: rr >= minRR,
      detail: `${rr.toFixed(2)}R`,
    });
  }

  // 7. FundingPips Consistency Guard (when consistency rule > 0)
  if (challenge.consistency > 0) {
    const maxSingleDayTarget =
      challenge.size * Math.max(0.015, (challenge.consistency / 100) * 0.2);
    const dayPnl = todayRealizedPnl || 0;
    const consistencyOK = dayPnl < maxSingleDayTarget;
    checks.push({
      label: `Consistency (${challenge.consistency}%)`,
      passed: consistencyOK,
      detail: `$${dayPnl.toFixed(0)} / $${maxSingleDayTarget.toFixed(0)}`,
    });
  }

  if (!execution.riskGateEnabled) {
    return {
      allowed: !challengeLocked,
      blockReason: challengeLocked ? 'Account Locked' : null,
      checks,
      dailyRoomDollars,
      maxRoomDollars,
      estRiskDollars,
      estRiskPct,
    };
  }

  const failed = checks.find((c) => !c.passed);
  return {
    allowed: !failed,
    blockReason: failed ? `Risk Gate: ${failed.label} (${failed.detail})` : null,
    checks,
    dailyRoomDollars,
    maxRoomDollars,
    estRiskDollars,
    estRiskPct,
  };
}
