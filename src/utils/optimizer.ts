import type {
  ChallengeConfig,
  ClosedTrade,
  ExecutionSettings,
  OHLCBar,
  StrategyParams,
  Timeframe,
} from '../types/trading';
import {
  simulateStrategyConfig,
  type StrategySimulationResult,
} from './benchmark';

export interface OptimizerCandidate {
  id: string;
  label: string;
  patch: Partial<StrategyParams>;
  result: StrategySimulationResult;
  score: number;
}

export interface OptimizerReport {
  strategy: StrategyParams['strategy'];
  barsAnalyzed: number;
  baseline: OptimizerCandidate;
  candidates: OptimizerCandidate[];
  best: OptimizerCandidate;
}

function scoreCandidate(r: StrategySimulationResult): number {
  const tradePenalty = r.trades < 8 ? -40 : 0;
  const pfCapped = Math.min(4, r.profitFactor);
  return (
    r.passedCount * 35 +
    r.passRatePct * 0.65 +
    pfCapped * 14 +
    r.winRatePct * 0.25 +
    Math.max(-30, Math.min(40, r.netPnlDollars / 1000)) -
    r.breachedCount * 16 -
    r.maxDdPct * 2.2 +
    tradePenalty
  );
}

function buildStrategyVariations(
  base: StrategyParams
): Array<{ label: string; patch: Partial<StrategyParams> }> {
  const vars: Array<{ label: string; patch: Partial<StrategyParams> }> = [
    {
      label: 'HTF Bias + ATR Guard + 50%@1.5R',
      patch: { htfBiasFilter: true, atrRegimeGuard: true, partialTP: true, autoBE: true },
    },
    {
      label: 'Low Risk 0.45% + Min R:R 2.5 + Partial TP',
      patch: {
        riskPct: 0.45,
        minRR: 2.5,
        htfBiasFilter: true,
        atrRegimeGuard: true,
        partialTP: true,
        autoBE: true,
      },
    },
    {
      label: 'Pure Runner (Partial OFF, BE ON, R:R 2.6)',
      patch: {
        riskPct: 0.5,
        minRR: 2.6,
        partialTP: false,
        autoBE: true,
        htfBiasFilter: true,
        atrRegimeGuard: true,
      },
    },
    {
      label: 'Raw Unfiltered (HTF Bias OFF, ATR Guard OFF)',
      patch: { htfBiasFilter: false, atrRegimeGuard: false, partialTP: true, autoBE: true },
    },
    {
      label: 'Strict Daily Cap (Max 2/day · Risk 0.6%)',
      patch: {
        maxDayTrades: 2,
        riskPct: 0.6,
        htfBiasFilter: true,
        atrRegimeGuard: true,
        partialTP: true,
      },
    },
    {
      label: 'Long-Only Bias Filter',
      patch: { direction: 'long', htfBiasFilter: true, atrRegimeGuard: true, partialTP: true },
    },
    {
      label: 'Short-Only Bias Filter',
      patch: { direction: 'short', htfBiasFilter: true, atrRegimeGuard: true, partialTP: true },
    },
    {
      label: 'No Auto-BE Breathing Room (R:R 2.2)',
      patch: { autoBE: false, partialTP: true, minRR: 2.2, riskPct: 0.5 },
    },
  ];

  if (base.sizingMode === 'lots') {
    const baseLots = Math.max(0.01, Number(base.fixedLots || 1));
    vars.push(
      {
        label: `Fixed ${Math.max(0.01, +(baseLots * 0.5).toFixed(2))} Lots Conservative`,
        patch: { sizingMode: 'lots', fixedLots: Math.max(0.01, +(baseLots * 0.5).toFixed(2)), htfBiasFilter: true, partialTP: true },
      },
      {
        label: `Fixed ${Math.min(50, +(baseLots * 1.5).toFixed(2))} Lots Scaled`,
        patch: { sizingMode: 'lots', fixedLots: Math.min(50, +(baseLots * 1.5).toFixed(2)), htfBiasFilter: true, partialTP: true },
      }
    );
  }

  if (base.strategy === 'mss_retest') {
    vars.push(
      {
        label: 'Tight MSS (Lookback 12 · 5-Bar Retest)',
        patch: { mssLookback: 12, mssConfirmBars: 5, htfBiasFilter: true, partialTP: true },
      },
      {
        label: 'Wide MSS (Lookback 26 · 10-Bar Retest)',
        patch: { mssLookback: 26, mssConfirmBars: 10, htfBiasFilter: true, partialTP: true },
      },
      {
        label: 'High R:R Sniper MSS (R:R 3.0 · Risk 0.45%)',
        patch: { mssLookback: 18, mssConfirmBars: 8, minRR: 3.0, riskPct: 0.45, partialTP: true },
      }
    );
  } else if (base.strategy === 'mss_momentum') {
    vars.push(
      {
        label: 'Fast MSS Break (Lookback 12 · R:R 2.0)',
        patch: { mssLookback: 12, minRR: 2.0, htfBiasFilter: true, partialTP: true },
      },
      {
        label: 'Major Swing MSS Break (Lookback 24 · R:R 2.4)',
        patch: { mssLookback: 24, minRR: 2.4, htfBiasFilter: true, partialTP: true },
      }
    );
  } else if (base.strategy === 'ict') {
    vars.push(
      {
        label: 'Tight Killzone Sweep (LB 16 · KZ ON)',
        patch: { ictLookback: 16, ictKillzone: true, minRR: 2.5, riskPct: 0.6 },
      },
      {
        label: 'Macro Liquidity Pool (LB 32 · KZ ON · R:R 3.0)',
        patch: { ictLookback: 32, ictKillzone: true, minRR: 3.0, riskPct: 0.5 },
      },
      {
        label: '24H FVG Hunter (KZ OFF · HTF Bias ON)',
        patch: { ictKillzone: false, htfBiasFilter: true, atrRegimeGuard: true, minRR: 2.2 },
      }
    );
  } else if (base.strategy === 'crt') {
    vars.push(
      {
        label: 'Auto HTF CRT + Strict 0.45% Risk',
        patch: { crtMode: 'htf', riskPct: 0.45, minRR: 2.2, htfBiasFilter: false, atrRegimeGuard: true },
      },
      {
        label: '16-Bar Range CRT + Partial TP',
        patch: { crtMode: 'bars', crtBars: 16, minRR: 2.0, partialTP: true },
      },
      {
        label: '32-Bar Swing CRT + R:R 2.6',
        patch: { crtMode: 'bars', crtBars: 32, minRR: 2.6, riskPct: 0.5 },
      }
    );
  } else if (base.strategy === 'sr') {
    vars.push(
      {
        label: 'Major S/R Pivots (Strength 10 · Tol 0.2%)',
        patch: { srPivot: 10, srTol: 0.2, minRR: 2.8, autoBE: false },
      },
      {
        label: 'Tight Scalping Pivots (Strength 5 · Tol 0.12%)',
        patch: { srPivot: 5, srTol: 0.12, minRR: 2.2, partialTP: true },
      }
    );
  } else if (base.strategy === 'session') {
    vars.push(
      {
        label: 'High-Conviction Open (R:R 2.5 · HTF Bias ON)',
        patch: { minRR: 2.5, htfBiasFilter: true, maxDayTrades: 2, riskPct: 0.6 },
      },
      {
        label: 'Quick Session Grab (R:R 1.8 · Partial TP)',
        patch: { minRR: 1.8, htfBiasFilter: false, partialTP: true, riskPct: 0.55 },
      }
    );
  }

  return vars;
}

export function runStrategyParameterOptimizer(params: {
  baseParams: StrategyParams;
  bars: OHLCBar[];
  activeTF: Timeframe;
  challenge: ChallengeConfig;
  execution: ExecutionSettings;
  multiplier: number;
}): OptimizerReport {
  const { baseParams, bars, activeTF, challenge, execution, multiplier } = params;
  // Cap simulation slice to latest 45,000 bars so 12–14 variants finish in ~300ms
  const slice = bars.length > 45000 ? bars.slice(bars.length - 45000) : bars;

  const evalVariant = (
    id: string,
    label: string,
    patch: Partial<StrategyParams>
  ): OptimizerCandidate => {
    const merged: StrategyParams = { ...baseParams, ...patch };
    const result = simulateStrategyConfig({
      strategyParams: merged,
      label,
      bars: slice,
      activeTF,
      challenge,
      execution,
      multiplier,
    });
    return {
      id,
      label,
      patch,
      result,
      score: scoreCandidate(result),
    };
  };

  const baseline = evalVariant('baseline', 'Current Settings', {});
  const variations = buildStrategyVariations(baseParams).map((v, idx) =>
    evalVariant(`var_${idx}`, v.label, v.patch)
  );

  const allSorted = [baseline, ...variations].sort((a, b) => b.score - a.score);
  return {
    strategy: baseParams.strategy,
    barsAnalyzed: slice.length,
    baseline,
    candidates: allSorted,
    best: allSorted[0],
  };
}

export interface TradeStatsDigest {
  totalTrades: number;
  winRatePct: number;
  profitFactor: string;
  expectancyDollars: number;
  netPnlDollars: number;
  longCount: number;
  longWinRatePct: number;
  longNet: number;
  shortCount: number;
  shortWinRatePct: number;
  shortNet: number;
  sessions: Array<{ label: string; trades: number; winRatePct: number; netPnl: number }>;
  weekdays: Array<{ label: string; trades: number; winRatePct: number; netPnl: number }>;
  topSetups: Array<{ setup: string; trades: number; winRatePct: number; netPnl: number }>;
  worstLosses: Array<{ side: string; timeUtc: string; reason: string; pnl: number }>;
  bestWins: Array<{ side: string; timeUtc: string; reason: string; pnl: number }>;
}

export function buildTradesDigestForAI(trades: ClosedTrade[]): TradeStatsDigest {
  let wins = 0;
  let gp = 0;
  let gl = 0;
  let net = 0;
  let lCnt = 0;
  let lWin = 0;
  let lNet = 0;
  let sCnt = 0;
  let sWin = 0;
  let sNet = 0;

  const sess = [
    { label: 'Asia (00-07 UTC)', trades: 0, wins: 0, netPnl: 0 },
    { label: 'London (07-13 UTC)', trades: 0, wins: 0, netPnl: 0 },
    { label: 'New York (13-21 UTC)', trades: 0, wins: 0, netPnl: 0 },
    { label: 'Off-Hours (21-00 UTC)', trades: 0, wins: 0, netPnl: 0 },
  ];
  const wdNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const wdArr = wdNames.map((label) => ({ label, trades: 0, wins: 0, netPnl: 0 }));
  const setupMap = new Map<string, { trades: number; wins: number; netPnl: number }>();

  for (const t of trades) {
    net += t.pnl;
    if (t.pnl > 0) {
      wins += 1;
      gp += t.pnl;
    } else if (t.pnl < 0) {
      gl += Math.abs(t.pnl);
    }

    if (t.side === 'LONG') {
      lCnt += 1;
      lNet += t.pnl;
      if (t.pnl > 0) lWin += 1;
    } else {
      sCnt += 1;
      sNet += t.pnl;
      if (t.pnl > 0) sWin += 1;
    }

    const d = new Date(t.entryTime * 1000);
    const hr = d.getUTCHours();
    const sIdx = hr < 7 ? 0 : hr < 13 ? 1 : hr < 21 ? 2 : 3;
    sess[sIdx].trades += 1;
    if (t.pnl > 0) sess[sIdx].wins += 1;
    sess[sIdx].netPnl += t.pnl;

    const wd = d.getUTCDay();
    wdArr[wd].trades += 1;
    if (t.pnl > 0) wdArr[wd].wins += 1;
    wdArr[wd].netPnl += t.pnl;

    const key = (t.reason.split(' → ')[0] || 'Manual').trim();
    const prev = setupMap.get(key) || { trades: 0, wins: 0, netPnl: 0 };
    prev.trades += 1;
    if (t.pnl > 0) prev.wins += 1;
    prev.netPnl += t.pnl;
    setupMap.set(key, prev);
  }

  const sortedByPnl = trades.slice().sort((a, b) => a.pnl - b.pnl);
  const fmtTrade = (t: ClosedTrade) => ({
    side: t.side,
    timeUtc: new Date(t.entryTime * 1000).toISOString().slice(0, 16).replace('T', ' '),
    reason: t.reason,
    pnl: +t.pnl.toFixed(2),
  });

  return {
    totalTrades: trades.length,
    winRatePct: trades.length ? +(wins / trades.length * 100).toFixed(1) : 0,
    profitFactor: gl > 0 ? (gp / gl).toFixed(2) : gp > 0 ? '99.0' : '0.00',
    expectancyDollars: trades.length ? +(net / trades.length).toFixed(2) : 0,
    netPnlDollars: +net.toFixed(2),
    longCount: lCnt,
    longWinRatePct: lCnt ? +(lWin / lCnt * 100).toFixed(1) : 0,
    longNet: +lNet.toFixed(2),
    shortCount: sCnt,
    shortWinRatePct: sCnt ? +(sWin / sCnt * 100).toFixed(1) : 0,
    shortNet: +sNet.toFixed(2),
    sessions: sess.map((s) => ({
      label: s.label,
      trades: s.trades,
      winRatePct: s.trades ? +(s.wins / s.trades * 100).toFixed(1) : 0,
      netPnl: +s.netPnl.toFixed(2),
    })),
    weekdays: [1, 2, 3, 4, 5].map((i) => ({
      label: wdArr[i].label,
      trades: wdArr[i].trades,
      winRatePct: wdArr[i].trades ? +(wdArr[i].wins / wdArr[i].trades * 100).toFixed(1) : 0,
      netPnl: +wdArr[i].netPnl.toFixed(2),
    })),
    topSetups: Array.from(setupMap.entries())
      .map(([setup, v]) => ({
        setup,
        trades: v.trades,
        winRatePct: v.trades ? +(v.wins / v.trades * 100).toFixed(1) : 0,
        netPnl: +v.netPnl.toFixed(2),
      }))
      .sort((a, b) => b.netPnl - a.netPnl)
      .slice(0, 6),
    worstLosses: sortedByPnl.slice(0, 4).map(fmtTrade),
    bestWins: sortedByPnl.slice(-4).reverse().map(fmtTrade),
  };
}
