import type {
  ChallengeConfig,
  ExecutionSettings,
  StrategyId,
  StrategyParams,
} from '../types/trading';

export interface StrategyRiskPreset {
  label: string;
  rationale: string;
  strategyPatch: Partial<StrategyParams>;
  executionPatch: Partial<ExecutionSettings>;
  autoRestartMaster: boolean;
}

export const STRATEGY_RISK_PRESETS: Record<StrategyId, StrategyRiskPreset> = {
  ict: {
    label: 'Liquidity Sweep Precision',
    rationale: 'Targets opposing BSL/SSL with 50% Partial TP at 1.5R and 2-trade daily cap.',
    strategyPatch: {
      ictLookback: 24,
      ictKillzone: true,
      htfBiasFilter: false,
      partialTP: true,
      atrRegimeGuard: true,
      riskPct: 0.75,
      minRR: 2.5,
      autoBE: true,
      maxDayTrades: 2,
      direction: 'both',
    },
    executionPatch: {
      riskGateEnabled: true,
      maxRiskPctGate: 1.5,
      dailyBufferPct: 0.5,
    },
    autoRestartMaster: true,
  },
  crt: {
    label: 'HTF Range Reversal Guard',
    rationale: '0.5% risk with 2.2R opposing range target, Partial TP, and Volatility Guard.',
    strategyPatch: {
      crtMode: 'htf',
      crtBars: 24,
      htfBiasFilter: false,
      partialTP: true,
      atrRegimeGuard: true,
      riskPct: 0.5,
      minRR: 2.2,
      autoBE: true,
      maxDayTrades: 2,
      direction: 'both',
    },
    executionPatch: {
      riskGateEnabled: true,
      maxRiskPctGate: 1.25,
      dailyBufferPct: 0.5,
    },
    autoRestartMaster: true,
  },
  sr: {
    label: 'High-R:R Pivot Asymmetric',
    rationale: '0.5% risk with 2.8R target and Auto-BE off lets S&R bounces breathe for high profit factor.',
    strategyPatch: {
      srPivot: 7,
      srTol: 0.15,
      htfBiasFilter: false,
      partialTP: false,
      atrRegimeGuard: true,
      riskPct: 0.5,
      minRR: 2.8,
      autoBE: false,
      maxDayTrades: 4,
      direction: 'both',
    },
    executionPatch: {
      riskGateEnabled: true,
      maxRiskPctGate: 1.25,
      dailyBufferPct: 0.5,
    },
    autoRestartMaster: true,
  },
  session: {
    label: 'Killzone Open Impulse',
    rationale: '0.75% risk across max 2 session opens/day with Partial TP and 1R Break-Even.',
    strategyPatch: {
      htfBiasFilter: true,
      partialTP: true,
      atrRegimeGuard: true,
      riskPct: 0.75,
      minRR: 2.0,
      autoBE: true,
      maxDayTrades: 2,
      direction: 'both',
    },
    executionPatch: {
      riskGateEnabled: true,
      maxRiskPctGate: 1.5,
      dailyBufferPct: 0.5,
    },
    autoRestartMaster: true,
  },
  mss_retest: {
    label: 'Structural Retest Sniper',
    rationale: '0.55% risk waiting for swing break + pullback rejection with 50% Partial TP at 1.5R.',
    strategyPatch: {
      mssLookback: 18,
      mssConfirmBars: 8,
      htfBiasFilter: true,
      partialTP: true,
      atrRegimeGuard: true,
      riskPct: 0.55,
      minRR: 2.5,
      autoBE: true,
      maxDayTrades: 3,
      direction: 'both',
    },
    executionPatch: {
      riskGateEnabled: true,
      maxRiskPctGate: 1.25,
      dailyBufferPct: 0.5,
    },
    autoRestartMaster: true,
  },
  mss_momentum: {
    label: 'Breakout Momentum Continuation',
    rationale: '0.6% risk entering immediate next-bar momentum confirmation with Partial TP + BE runner.',
    strategyPatch: {
      mssLookback: 16,
      mssConfirmBars: 2,
      htfBiasFilter: true,
      partialTP: true,
      atrRegimeGuard: true,
      riskPct: 0.6,
      minRR: 2.0,
      autoBE: true,
      maxDayTrades: 3,
      direction: 'both',
    },
    executionPatch: {
      riskGateEnabled: true,
      maxRiskPctGate: 1.5,
      dailyBufferPct: 0.5,
    },
    autoRestartMaster: true,
  },
};

export function getChallengeAdjustedPreset(
  strategy: StrategyId,
  challenge?: ChallengeConfig
): StrategyRiskPreset {
  const base = STRATEGY_RISK_PRESETS[strategy] || STRATEGY_RISK_PRESETS.ict;
  if (!challenge) return base;

  const isTightProp = challenge.dailyLoss <= 3 || challenge.ddType === 'trailing';
  if (!isTightProp) return base;

  const baseRisk = base.strategyPatch.riskPct ?? 0.5;
  const adjustedRisk = +Math.max(0.25, baseRisk * 0.7).toFixed(2);
  const baseMaxGate = base.executionPatch.maxRiskPctGate ?? 1.5;
  const adjustedGate = +Math.max(0.75, baseMaxGate * 0.75).toFixed(2);

  return {
    ...base,
    label: `${base.label} (Prop-Scaled)`,
    strategyPatch: {
      ...base.strategyPatch,
      riskPct: adjustedRisk,
    },
    executionPatch: {
      ...base.executionPatch,
      maxRiskPctGate: adjustedGate,
    },
  };
}
