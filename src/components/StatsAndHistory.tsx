import { useEffect, useMemo, useRef, useState } from 'react';
import { createChart, type IChartApi, type ISeriesApi, type Time } from 'lightweight-charts';
import type {
  ChallengeConfig,
  ClosedTrade,
  EquityPoint,
  StrategyId,
} from '../types/trading';
import type { StrategyBenchmarkRow } from '../utils/benchmark';
import { formatUnixTime } from '../utils/marketData';

interface CumulativeStats {
  passed: number;
  breached: number;
  trades: number;
  wins: number;
  netPnl: number;
  maxDdPct: number;
}

interface StatsAndHistoryProps {
  initialSize: number;
  currentEquity: number;
  equityCurve: EquityPoint[];
  trades: ClosedTrade[];
  activeChallenge: ChallengeConfig;
  cumulativeStats?: CumulativeStats;
  strategyBenchmarkRows: StrategyBenchmarkRow[];
  isBenchmarking: boolean;
  onRunBenchmark: () => void;
  onSelectStrategyFromBenchmark: (id: StrategyId) => void;
  onJumpToTrade: (trade: ClosedTrade) => void;
  onExportTradesCSV: () => void;
}

type JournalFilter = 'all' | 'LONG' | 'SHORT' | 'WIN' | 'LOSS';

interface SetupStat {
  setup: string;
  count: number;
  wins: number;
  winRate: number;
  pf: string;
  avgPnl: number;
  netPnl: number;
}

interface BucketStat {
  label: string;
  count: number;
  wins: number;
  winRate: number;
  netPnl: number;
}

interface MonteCarloSummary {
  runs: number;
  passProbPct: number;
  breachProbPct: number;
  medianEquity: number;
  p95MaxDdPct: number;
}

function runMonteCarloSimulation(
  trades: ClosedTrade[],
  challenge: ChallengeConfig,
  seedOffset: number
): MonteCarloSummary | null {
  if (trades.length < 5) return null;
  const pnls = trades.map((t) => t.pnl);
  const runs = 500;
  const size = challenge.size;
  const targetPct =
    challenge.currentPhase === 2 && challenge.p2Target > 0
      ? challenge.p2Target
      : challenge.p1Target > 0
      ? challenge.p1Target
      : 8;
  const targetEq = size * (1 + targetPct / 100);
  const maxFloorStatic = size * (1 - challenge.maxLoss / 100);
  const maxLossDollars = size * (challenge.maxLoss / 100);
  const dailyLossDollars = size * (challenge.dailyLoss / 100);

  let passed = 0;
  let breached = 0;
  const endingEquities: number[] = [];
  const maxDds: number[] = [];

  // Deterministic LCG PRNG for crisp UI stability with manual reroll seed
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

    let eq = size;
    let peak = size;
    let worstDdPct = 0;
    let consecLossDollars = 0;
    let didPass = false;
    let didBreach = false;

    for (let i = 0; i < work.length; i++) {
      const pnl = work[i];
      eq += pnl;
      if (pnl < 0) consecLossDollars += Math.abs(pnl);
      else consecLossDollars = 0;

      if (eq > peak) peak = eq;
      const ddPct = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (ddPct > worstDdPct) worstDdPct = ddPct;

      const trailFloor =
        challenge.ddType === 'trailing'
          ? Math.min(size, Math.max(maxFloorStatic, peak - maxLossDollars))
          : maxFloorStatic;

      if (eq <= trailFloor || consecLossDollars >= dailyLossDollars) {
        didBreach = true;
        break;
      }
      if (eq >= targetEq) {
        didPass = true;
        break;
      }
    }

    if (didPass) passed += 1;
    if (didBreach) breached += 1;
    endingEquities.push(eq);
    maxDds.push(worstDdPct);
  }

  endingEquities.sort((a, b) => a - b);
  maxDds.sort((a, b) => a - b);

  return {
    runs,
    passProbPct: (passed / runs) * 100,
    breachProbPct: (breached / runs) * 100,
    medianEquity: endingEquities[Math.floor(runs * 0.5)] ?? size,
    p95MaxDdPct: maxDds[Math.min(runs - 1, Math.floor(runs * 0.95))] ?? 0,
  };
}

export function StatsAndHistory({
  initialSize,
  currentEquity,
  equityCurve,
  trades,
  activeChallenge,
  cumulativeStats,
  strategyBenchmarkRows,
  isBenchmarking,
  onRunBenchmark,
  onSelectStrategyFromBenchmark,
  onJumpToTrade,
  onExportTradesCSV,
}: StatsAndHistoryProps) {
  const eqWrapRef = useRef<HTMLDivElement>(null);
  const eqChartElRef = useRef<HTMLDivElement>(null);
  const eqChartRef = useRef<IChartApi | null>(null);
  const eqSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);

  const [journalFilter, setJournalFilter] = useState<JournalFilter>('all');
  const [searchReason, setSearchReason] = useState('');
  const [showJournalDetails, setShowJournalDetails] = useState(true);
  const [mcSeed, setMcSeed] = useState(1);

  useEffect(() => {
    const el = eqChartElRef.current;
    if (!el) return;

    const initW = Math.max(280, el.clientWidth || (typeof window !== 'undefined' ? window.innerWidth - 48 : 400));
    const chart = createChart(el, {
      layout: { background: { color: '#070a11' }, textColor: '#94a3b8' },
      grid: {
        vertLines: { color: 'rgba(42, 53, 71, 0.35)' },
        horzLines: { color: 'rgba(42, 53, 71, 0.35)' },
      },
      timeScale: { borderColor: '#1b2434', timeVisible: true, secondsVisible: false },
      rightPriceScale: { borderColor: '#1b2434', autoScale: true },
      height: 155,
      width: initW,
    });

    const area = chart.addAreaSeries({
      lineColor: '#5d94e8',
      topColor: 'rgba(93, 148, 232, 0.32)',
      bottomColor: 'rgba(93, 148, 232, 0.02)',
      lineWidth: 2,
    });

    eqChartRef.current = chart;
    eqSeriesRef.current = area;

    const ro = new ResizeObserver(() => {
      if (eqChartElRef.current && eqChartElRef.current.clientWidth > 0) {
        chart.resize(eqChartElRef.current.clientWidth, 155);
        chart.timeScale().fitContent();
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      eqChartRef.current = null;
      eqSeriesRef.current = null;
    };
  }, []);

  // Downsample equity curve cleanly to <= 900 points and ensure strictly ascending timestamps
  const displayEquity = useMemo(() => {
    const src = equityCurve;
    if (!src.length) return [];
    const dedup: EquityPoint[] = [];
    for (let i = 0; i < src.length; i++) {
      const pt = src[i];
      if (dedup.length > 0 && dedup[dedup.length - 1].time === pt.time) {
        dedup[dedup.length - 1] = pt;
      } else if (dedup.length === 0 || pt.time > dedup[dedup.length - 1].time) {
        dedup.push(pt);
      }
    }
    if (dedup.length <= 900) return dedup;
    const step = Math.ceil(dedup.length / 900);
    const out: EquityPoint[] = [];
    for (let i = 0; i < dedup.length; i += step) {
      out.push(dedup[i]);
    }
    const last = dedup[dedup.length - 1];
    if (out[out.length - 1] !== last) out.push(last);
    return out;
  }, [equityCurve]);

  useEffect(() => {
    if (!eqSeriesRef.current || !eqChartRef.current) return;
    if (!displayEquity.length) {
      eqSeriesRef.current.setData([]);
      return;
    }
    eqSeriesRef.current.setData(
      displayEquity.map((p) => ({ time: p.time as Time, value: p.value }))
    );
    eqChartRef.current.priceScale('right').applyOptions({ autoScale: true });
    eqChartRef.current.timeScale().fitContent();
  }, [displayEquity]);

  const analytics = useMemo(() => {
    const retPct = ((currentEquity - initialSize) / initialSize) * 100;
    let peak = initialSize;
    let maxDD = 0;
    for (let i = 0; i < equityCurve.length; i++) {
      const v = equityCurve[i].value;
      if (v > peak) peak = v;
      maxDD = Math.max(maxDD, ((peak - v) / peak) * 100);
    }

    let winCount = 0;
    let lossCount = 0;
    let grossProfitNet = 0;
    let grossLossNet = 0;
    let totalGross = 0;
    let totalFees = 0;
    let totalNet = 0;
    let largestWin = 0;
    let largestLoss = 0;
    let curWinStreak = 0;
    let curLossStreak = 0;
    let maxWinStreak = 0;
    let maxLossStreak = 0;

    let longCount = 0;
    let longWins = 0;
    let longNet = 0;
    let shortCount = 0;
    let shortWins = 0;
    let shortNet = 0;

    const setupMap = new Map<
      string,
      { count: number; wins: number; gp: number; gl: number; net: number }
    >();

    for (let i = 0; i < trades.length; i++) {
      const t = trades[i];
      const gross = typeof t.grossPnl === 'number' ? t.grossPnl : t.pnl;
      const fees = typeof t.fees === 'number' ? t.fees : 0;
      totalGross += gross;
      totalFees += fees;
      totalNet += t.pnl;

      if (t.pnl > 0) {
        winCount++;
        grossProfitNet += t.pnl;
        if (t.pnl > largestWin) largestWin = t.pnl;
        curWinStreak++;
        curLossStreak = 0;
        if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
      } else if (t.pnl < 0) {
        lossCount++;
        grossLossNet += Math.abs(t.pnl);
        if (t.pnl < largestLoss) largestLoss = t.pnl;
        curLossStreak++;
        curWinStreak = 0;
        if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
      } else {
        curWinStreak = 0;
        curLossStreak = 0;
      }

      if (t.side === 'LONG') {
        longCount++;
        longNet += t.pnl;
        if (t.pnl > 0) longWins++;
      } else {
        shortCount++;
        shortNet += t.pnl;
        if (t.pnl > 0) shortWins++;
      }

      const setupKey = (t.reason.split(' → ')[0] || 'Manual').trim();
      const prev = setupMap.get(setupKey) || { count: 0, wins: 0, gp: 0, gl: 0, net: 0 };
      prev.count++;
      if (t.pnl > 0) {
        prev.wins++;
        prev.gp += t.pnl;
      } else if (t.pnl < 0) {
        prev.gl += Math.abs(t.pnl);
      }
      prev.net += t.pnl;
      setupMap.set(setupKey, prev);
    }

    const wr = trades.length ? (winCount / trades.length) * 100 : 0;
    const pf =
      grossLossNet > 0
        ? (grossProfitNet / grossLossNet).toFixed(2)
        : grossProfitNet > 0
        ? '∞'
        : '0.00';
    const expectancy = trades.length ? totalNet / trades.length : 0;
    const avgWin = winCount ? grossProfitNet / winCount : 0;
    const avgLoss = lossCount ? grossLossNet / lossCount : 0;

    const setupBreakdown: SetupStat[] = Array.from(setupMap.entries())
      .map(([setup, s]) => ({
        setup,
        count: s.count,
        wins: s.wins,
        winRate: s.count ? (s.wins / s.count) * 100 : 0,
        pf: s.gl > 0 ? (s.gp / s.gl).toFixed(2) : s.gp > 0 ? '∞' : '0.00',
        avgPnl: s.count ? s.net / s.count : 0,
        netPnl: s.net,
      }))
      .sort((a, b) => b.netPnl - a.netPnl);

    const sessionBuckets = [
      { label: 'Asia (00-07 UTC)', count: 0, wins: 0, net: 0 },
      { label: 'London (07-13 UTC)', count: 0, wins: 0, net: 0 },
      { label: 'New York (13-21 UTC)', count: 0, wins: 0, net: 0 },
      { label: 'Off-Hours (21-00)', count: 0, wins: 0, net: 0 },
    ];
    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const weekdayMap = new Map<number, { count: number; wins: number; net: number }>();

    for (let i = 0; i < trades.length; i++) {
      const t = trades[i];
      const dt = new Date(t.entryTime * 1000);
      const hr = dt.getUTCHours();
      const sIdx = hr < 7 ? 0 : hr < 13 ? 1 : hr < 21 ? 2 : 3;
      sessionBuckets[sIdx].count += 1;
      if (t.pnl > 0) sessionBuckets[sIdx].wins += 1;
      sessionBuckets[sIdx].net += t.pnl;

      const wd = dt.getUTCDay();
      const curWd = weekdayMap.get(wd) || { count: 0, wins: 0, net: 0 };
      curWd.count += 1;
      if (t.pnl > 0) curWd.wins += 1;
      curWd.net += t.pnl;
      weekdayMap.set(wd, curWd);
    }

    const sessionHeatmap: BucketStat[] = sessionBuckets.map((b) => ({
      label: b.label,
      count: b.count,
      wins: b.wins,
      winRate: b.count ? (b.wins / b.count) * 100 : 0,
      netPnl: b.net,
    }));

    const weekdayHeatmap: BucketStat[] = [1, 2, 3, 4, 5, 0, 6]
      .map((d) => {
        const s = weekdayMap.get(d);
        return {
          label: weekdayNames[d],
          count: s?.count ?? 0,
          wins: s?.wins ?? 0,
          winRate: s && s.count ? (s.wins / s.count) * 100 : 0,
          netPnl: s?.net ?? 0,
        };
      })
      .filter((d) => d.count > 0 || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(d.label));

    return {
      retPct,
      maxDD,
      wr,
      pf,
      expectancy,
      avgWin,
      avgLoss,
      largestWin,
      largestLoss,
      maxWinStreak,
      maxLossStreak,
      totalGross,
      totalFees,
      totalNet,
      longCount,
      longWinRate: longCount ? (longWins / longCount) * 100 : 0,
      longNet,
      shortCount,
      shortWinRate: shortCount ? (shortWins / shortCount) * 100 : 0,
      shortNet,
      setupBreakdown,
      sessionHeatmap,
      weekdayHeatmap,
    };
  }, [currentEquity, equityCurve, initialSize, trades]);

  const monteCarlo = useMemo(
    () => runMonteCarloSimulation(trades, activeChallenge, mcSeed),
    [trades, activeChallenge, mcSeed]
  );

  const filteredTrades = useMemo(() => {
    const q = searchReason.trim().toLowerCase();
    const out: Array<{ trade: ClosedTrade; seq: number }> = [];
    for (let i = trades.length - 1; i >= 0; i--) {
      const t = trades[i];
      if (journalFilter === 'LONG' && t.side !== 'LONG') continue;
      if (journalFilter === 'SHORT' && t.side !== 'SHORT') continue;
      if (journalFilter === 'WIN' && t.pnl <= 0) continue;
      if (journalFilter === 'LOSS' && t.pnl >= 0) continue;
      if (q && !t.reason.toLowerCase().includes(q) && !t.side.toLowerCase().includes(q)) continue;
      out.push({ trade: t, seq: i + 1 });
      if (out.length >= 120) break;
    }
    return out;
  }, [journalFilter, searchReason, trades]);

  return (
    <div className="flex flex-col gap-3 min-w-0">
      {/* Stats & Equity Curve */}
      <section ref={eqWrapRef} className="bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col">
        <div className="px-3.5 py-2.5 bg-[#10151f] border-b border-[#1b2434] flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-xs font-bold text-slate-100">
            Performance &amp; Equity Curve
          </h3>
          <div className="flex flex-wrap items-center gap-2 font-mono-num tabular-nums text-[11px]">
            {cumulativeStats && (cumulativeStats.passed > 0 || cumulativeStats.breached > 0) && (
              <span className="text-slate-300">
                All Runs ({cumulativeStats.passed}P/{cumulativeStats.breached}B):{' '}
                <strong className={cumulativeStats.netPnl >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'}>
                  {cumulativeStats.netPnl >= 0 ? '+' : '-'}${Math.abs(cumulativeStats.netPnl).toFixed(0)}
                </strong>
                {' · '}
                {cumulativeStats.trades} trades ·{' '}
                {(cumulativeStats.trades > 0 ? (cumulativeStats.wins / cumulativeStats.trades) * 100 : 0).toFixed(1)}% WR
              </span>
            )}
            <span className="text-[#84ceff]">
              {trades.length} Phase Trades
            </span>
          </div>
        </div>

        <div className="p-3 flex flex-col gap-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5 py-2">
              <span className="text-[11px] text-slate-400 block">Equity</span>
              <span className="font-mono-num tabular-nums text-sm font-bold text-slate-100">
                ${currentEquity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5 py-2">
              <span className="text-[11px] text-slate-400 block">Net Return</span>
              <span
                className={`font-mono-num tabular-nums text-sm font-bold ${
                  analytics.retPct >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                }`}
              >
                {analytics.retPct >= 0 ? '+' : ''}
                {analytics.retPct.toFixed(2)}%
              </span>
            </div>

            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5 py-2">
              <span className="text-[11px] text-slate-400 block">Win Rate</span>
              <span className="font-mono-num tabular-nums text-sm font-bold text-slate-100">
                {analytics.wr.toFixed(1)}%
              </span>
            </div>

            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5 py-2">
              <span className="text-[11px] text-slate-400 block">Profit Factor</span>
              <span className="font-mono-num tabular-nums text-sm font-bold text-slate-100">{analytics.pf}</span>
            </div>

            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5 py-2">
              <span className="text-[11px] text-slate-400 block">Max DD</span>
              <span className="font-mono-num tabular-nums text-sm font-bold text-[#e5404a]">
                -{analytics.maxDD.toFixed(2)}%
              </span>
            </div>

            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5 py-2">
              <span className="text-[11px] text-slate-400 block">Trades</span>
              <span className="font-mono-num tabular-nums text-sm font-bold text-slate-100">{trades.length}</span>
            </div>
          </div>

          {/* Institutional Trade-Journal Analytics Strip */}
          <div className="border-t border-[#1b2434] pt-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-display text-xs font-bold text-slate-300">
                Journal Analytics &amp; Execution Cost Attribution
              </h4>
              <button
                type="button"
                onClick={() => setShowJournalDetails((v) => !v)}
                className="text-[11px] font-semibold text-[#84ceff] hover:text-white cursor-pointer whitespace-nowrap"
              >
                {showJournalDetails ? 'Hide Breakdown' : 'Show Breakdown'}
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-x-4 gap-y-2 py-1 text-xs">
              <div>
                <span className="text-[11px] text-slate-400 block">Expectancy / Trade</span>
                <span
                  className={`font-mono-num tabular-nums font-bold ${
                    analytics.expectancy >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                  }`}
                >
                  {analytics.expectancy >= 0 ? '+' : ''}${analytics.expectancy.toFixed(2)}
                </span>
              </div>

              <div>
                <span className="text-[11px] text-slate-400 block">Avg Win / Avg Loss</span>
                <span className="font-mono-num tabular-nums font-semibold text-slate-200">
                  <span className="text-[#4fdf8f]">${analytics.avgWin.toFixed(0)}</span>
                  {' / '}
                  <span className="text-[#e5404a]">${analytics.avgLoss.toFixed(0)}</span>
                </span>
              </div>

              <div>
                <span className="text-[11px] text-slate-400 block">Best / Worst Trade</span>
                <span className="font-mono-num tabular-nums font-semibold text-slate-200">
                  <span className="text-[#4fdf8f]">+${analytics.largestWin.toFixed(0)}</span>
                  {' / '}
                  <span className="text-[#e5404a]">${analytics.largestLoss.toFixed(0)}</span>
                </span>
              </div>

              <div>
                <span className="text-[11px] text-slate-400 block">Max Win / Loss Streak</span>
                <span className="font-mono-num tabular-nums font-semibold text-slate-200">
                  <span className="text-[#4fdf8f]">{analytics.maxWinStreak}W</span>
                  {' / '}
                  <span className="text-[#e5404a]">{analytics.maxLossStreak}L</span>
                </span>
              </div>

              <div>
                <span className="text-[11px] text-slate-400 block">Gross / Fees+Slip</span>
                <span className="font-mono-num tabular-nums font-semibold text-slate-200">
                  ${analytics.totalGross.toFixed(0)} /{' '}
                  <span className="text-[#dd9138]">-${analytics.totalFees.toFixed(0)}</span>
                </span>
              </div>

              <div>
                <span className="text-[11px] text-slate-400 block">Long / Short WR</span>
                <span className="font-mono-num tabular-nums font-semibold text-slate-200">
                  {analytics.longWinRate.toFixed(0)}% ({analytics.longCount}) ·{' '}
                  {analytics.shortWinRate.toFixed(0)}% ({analytics.shortCount})
                </span>
              </div>
            </div>

            {showJournalDetails && analytics.setupBreakdown.length > 0 && (
              <div className="border-t border-[#1b2434] pt-2 overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="text-slate-400 border-b border-[#1b2434]">
                      <th className="text-left py-1 px-2 font-semibold">Setup Attribution</th>
                      <th className="text-right py-1 px-2 font-semibold">Trades</th>
                      <th className="text-right py-1 px-2 font-semibold">Win Rate</th>
                      <th className="text-right py-1 px-2 font-semibold">PF</th>
                      <th className="text-right py-1 px-2 font-semibold">Avg PnL</th>
                      <th className="text-right py-1 px-2 font-semibold">Net PnL</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono-num tabular-nums">
                    {analytics.setupBreakdown.map((row) => (
                      <tr key={row.setup} className="border-b border-[#1b2434]/60 last:border-b-0">
                        <td className="py-1.5 px-2 font-sans font-medium text-slate-200 whitespace-nowrap">
                          {row.setup}
                        </td>
                        <td className="py-1.5 px-2 text-right text-slate-300">{row.count}</td>
                        <td className="py-1.5 px-2 text-right text-slate-200">
                          {row.winRate.toFixed(1)}%
                        </td>
                        <td className="py-1.5 px-2 text-right text-slate-200">{row.pf}</td>
                        <td
                          className={`py-1.5 px-2 text-right ${
                            row.avgPnl >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                          }`}
                        >
                          {row.avgPnl >= 0 ? '+' : ''}${row.avgPnl.toFixed(2)}
                        </td>
                        <td
                          className={`py-1.5 px-2 text-right font-bold ${
                            row.netPnl >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                          }`}
                        >
                          {row.netPnl >= 0 ? '+' : ''}${row.netPnl.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Session & Weekday Heatmap */}
            {showJournalDetails && trades.length > 0 && (
              <div className="border-t border-[#1b2434] pt-2.5 grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Session Edge (UTC)
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {analytics.sessionHeatmap.map((s) => (
                      <div
                        key={s.label}
                        className={`border rounded-lg px-2 py-1.5 ${
                          s.count === 0
                            ? 'bg-[#070a11] border-[#1b2434] text-slate-500'
                            : s.netPnl >= 0
                            ? 'bg-[#4fdf8f]/10 border-[#4fdf8f]/35'
                            : 'bg-[#e5404a]/10 border-[#e5404a]/35'
                        }`}
                      >
                        <div className="text-[10px] text-slate-300 truncate">{s.label}</div>
                        <div className="font-mono-num tabular-nums text-xs font-bold mt-0.5 text-slate-100">
                          {s.netPnl >= 0 ? '+' : ''}${s.netPnl.toFixed(0)}
                        </div>
                        <div className="font-mono-num tabular-nums text-[10px] text-slate-400">
                          {s.count}t · {s.winRate.toFixed(0)}% WR
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Weekday Heatmap
                  </h4>
                  <div className="grid grid-cols-5 gap-1.5">
                    {analytics.weekdayHeatmap.map((d) => (
                      <div
                        key={d.label}
                        className={`border rounded-lg px-2 py-1.5 ${
                          d.count === 0
                            ? 'bg-[#070a11] border-[#1b2434] text-slate-500'
                            : d.netPnl >= 0
                            ? 'bg-[#4fdf8f]/10 border-[#4fdf8f]/35'
                            : 'bg-[#e5404a]/10 border-[#e5404a]/35'
                        }`}
                      >
                        <div className="text-[10px] font-semibold text-slate-300">{d.label}</div>
                        <div className="font-mono-num tabular-nums text-xs font-bold mt-0.5 text-slate-100">
                          {d.netPnl >= 0 ? '+' : ''}${d.netPnl.toFixed(0)}
                        </div>
                        <div className="font-mono-num tabular-nums text-[10px] text-slate-400">
                          {d.count}t · {d.winRate.toFixed(0)}%
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Monte Carlo Prop Stress-Test */}
          <div className="border-t border-[#1b2434] pt-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="font-display text-xs font-bold text-slate-200">
                Monte Carlo Prop Stress-Test (500 Permutations vs {activeChallenge.name})
              </h3>
              {monteCarlo && (
                <button
                  type="button"
                  onClick={() => setMcSeed((s) => s + 1)}
                  className="px-2.5 py-1 rounded text-[11px] font-semibold bg-[#070a11] border border-[#2a3547] text-slate-300 hover:border-[#5d94e8] cursor-pointer"
                >
                  Reshuffle 500x
                </button>
              )}
            </div>
            {!monteCarlo ? (
              <p className="text-xs text-slate-500">
                Complete at least 5 closed trades to simulate 500 randomized trade sequences against FundingPips challenge drawdown &amp; target rules.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5 py-2">
                  <span className="text-[10.5px] text-slate-400 block">Pass Probability</span>
                  <span className="font-mono-num tabular-nums text-sm font-bold text-[#4fdf8f]">
                    {monteCarlo.passProbPct.toFixed(1)}%
                  </span>
                </div>
                <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5 py-2">
                  <span className="text-[10.5px] text-slate-400 block">Breach Risk</span>
                  <span className="font-mono-num tabular-nums text-sm font-bold text-[#e5404a]">
                    {monteCarlo.breachProbPct.toFixed(1)}%
                  </span>
                </div>
                <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5 py-2">
                  <span className="text-[10.5px] text-slate-400 block">Median Equity</span>
                  <span className="font-mono-num tabular-nums text-sm font-bold text-slate-100">
                    ${monteCarlo.medianEquity.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </span>
                </div>
                <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5 py-2">
                  <span className="text-[10.5px] text-slate-400 block">95th-Pct Max DD</span>
                  <span className="font-mono-num tabular-nums text-sm font-bold text-[#dd9138]">
                    -{monteCarlo.p95MaxDdPct.toFixed(2)}%
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-[#1b2434] pt-2">
            <h3 className="font-display text-xs font-bold text-slate-400 mb-1.5">Equity Curve</h3>
            <div ref={eqChartElRef} className="w-full h-[155px] rounded-lg overflow-hidden border border-[#1b2434]" />
          </div>
        </div>
      </section>

      {/* Strategy Comparison Matrix */}
      <section className="bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col">
        <div className="px-3.5 py-2.5 bg-[#10151f] border-b border-[#1b2434] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xs font-bold text-slate-100">
              All-6 Strategy Comparison Matrix ({activeChallenge.name})
            </h3>
            <p className="text-[11px] text-slate-400">
              Benchmarks every strategy with its optimal Prop-Scaled Risk Preset on the active market dataset.
            </p>
          </div>
          <button
            type="button"
            disabled={isBenchmarking}
            onClick={onRunBenchmark}
            className="whitespace-nowrap shrink-0 px-3 py-1.5 rounded-lg text-xs font-bold bg-[#5d94e8] hover:bg-[#74a6f2] disabled:opacity-50 text-[#05080e] cursor-pointer transition-colors"
          >
            {isBenchmarking ? 'Benchmarking All 6...' : 'Compare All 6 Strategies'}
          </button>
        </div>

        {strategyBenchmarkRows.length > 0 && (
          <div className="p-3 overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1b2434] text-slate-400">
                  <th className="text-left py-1.5 px-2 font-semibold">Strategy</th>
                  <th className="text-right py-1.5 px-2 font-semibold">Passed</th>
                  <th className="text-right py-1.5 px-2 font-semibold">Breached</th>
                  <th className="text-right py-1.5 px-2 font-semibold">Pass Rate</th>
                  <th className="text-right py-1.5 px-2 font-semibold">Trades</th>
                  <th className="text-right py-1.5 px-2 font-semibold">WR%</th>
                  <th className="text-right py-1.5 px-2 font-semibold">PF</th>
                  <th className="text-right py-1.5 px-2 font-semibold">Exp ($)</th>
                  <th className="text-right py-1.5 px-2 font-semibold">Max DD</th>
                  <th className="text-right py-1.5 px-2 font-semibold">Net PnL</th>
                  <th className="text-right py-1.5 px-2 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="font-mono-num tabular-nums">
                {strategyBenchmarkRows.map((r, idx) => (
                  <tr
                    key={r.strategy}
                    className={`border-b border-[#1b2434]/70 last:border-b-0 ${
                      idx === 0 ? 'bg-[#4fdf8f]/5' : ''
                    }`}
                  >
                    <td className="py-1.5 px-2 font-sans font-semibold text-slate-100 whitespace-nowrap">
                      {r.title}
                    </td>
                    <td className="py-1.5 px-2 text-right font-bold text-[#4fdf8f]">
                      {r.passedCount}
                    </td>
                    <td className="py-1.5 px-2 text-right font-bold text-[#e5404a]">
                      {r.breachedCount}
                    </td>
                    <td className="py-1.5 px-2 text-right text-slate-200">
                      {r.passRatePct.toFixed(0)}%
                    </td>
                    <td className="py-1.5 px-2 text-right text-slate-300">{r.trades}</td>
                    <td className="py-1.5 px-2 text-right text-slate-200">
                      {r.winRatePct.toFixed(1)}%
                    </td>
                    <td className="py-1.5 px-2 text-right text-slate-200">
                      {r.profitFactor >= 99 ? '∞' : r.profitFactor.toFixed(2)}
                    </td>
                    <td
                      className={`py-1.5 px-2 text-right ${
                        r.expectancyDollars >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                      }`}
                    >
                      {r.expectancyDollars >= 0 ? '+' : ''}${r.expectancyDollars.toFixed(0)}
                    </td>
                    <td className="py-1.5 px-2 text-right text-[#dd9138]">
                      -{r.maxDdPct.toFixed(1)}%
                    </td>
                    <td
                      className={`py-1.5 px-2 text-right font-bold ${
                        r.netPnlDollars >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                      }`}
                    >
                      {r.netPnlDollars >= 0 ? '+' : ''}${r.netPnlDollars.toFixed(0)}
                    </td>
                    <td className="py-1.5 px-2 text-right font-sans">
                      <button
                        type="button"
                        onClick={() => onSelectStrategyFromBenchmark(r.strategy)}
                        className="px-2 py-1 rounded text-[11px] font-semibold bg-[#070a11] border border-[#5d94e8]/45 text-[#84ceff] hover:bg-[#5d94e8]/15 cursor-pointer whitespace-nowrap"
                      >
                        Use →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Trade History */}
      <section className="bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col">
        <div className="px-3.5 py-2.5 bg-[#10151f] border-b border-[#1b2434] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="font-display text-xs font-bold text-slate-100">
              Trade History ({filteredTrades.length}
              {filteredTrades.length !== trades.length ? ` of ${trades.length}` : ''})
            </h3>
            {filteredTrades.length > 0 && (
              <span className="text-[10.5px] text-[#84ceff] hidden sm:inline">
                Click any row to jump chart
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center bg-[#070a11] border border-[#1b2434] rounded-lg p-0.5">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'LONG', label: 'Long' },
                  { id: 'SHORT', label: 'Short' },
                  { id: 'WIN', label: 'Wins' },
                  { id: 'LOSS', label: 'Losses' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setJournalFilter(f.id)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    journalFilter === f.id
                      ? 'bg-[#5d94e8] text-[#05080e] font-bold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={searchReason}
              onChange={(e) => setSearchReason(e.target.value)}
              placeholder="Filter setup or exit..."
              aria-label="Filter trade journal by setup or reason"
              className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#5d94e8] w-36 sm:w-44"
            />

            <button
              type="button"
              onClick={onExportTradesCSV}
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8]/60 cursor-pointer whitespace-nowrap"
            >
              Export Trades CSV
            </button>
          </div>
        </div>

        <div className="p-3 overflow-x-auto max-h-[270px]">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1b2434] text-slate-400">
                <th className="text-left py-2 px-2 sticky top-0 bg-[#0b0f18] font-semibold">#</th>
                <th className="text-left py-2 px-2 sticky top-0 bg-[#0b0f18] font-semibold">Side</th>
                <th className="text-right py-2 px-2 sticky top-0 bg-[#0b0f18] font-semibold">Size</th>
                <th className="text-left py-2 px-2 sticky top-0 bg-[#0b0f18] font-semibold">Entry Time</th>
                <th className="text-right py-2 px-2 sticky top-0 bg-[#0b0f18] font-semibold">Entry</th>
                <th className="text-left py-2 px-2 sticky top-0 bg-[#0b0f18] font-semibold">Exit Time</th>
                <th className="text-right py-2 px-2 sticky top-0 bg-[#0b0f18] font-semibold">Exit</th>
                <th className="text-left py-2 px-2 sticky top-0 bg-[#0b0f18] font-semibold">Setup / Exit Reason</th>
                <th className="text-right py-2 px-2 sticky top-0 bg-[#0b0f18] font-semibold">Gross</th>
                <th className="text-right py-2 px-2 sticky top-0 bg-[#0b0f18] font-semibold">Fees</th>
                <th className="text-right py-2 px-2 sticky top-0 bg-[#0b0f18] font-semibold">Net PnL</th>
              </tr>
            </thead>
            <tbody className="font-mono-num tabular-nums">
              {filteredTrades.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-6 text-center font-sans text-slate-500">
                    {trades.length === 0
                      ? 'No closed trades yet. Step bars, place a manual replay trade, or run a Pro Strategy.'
                      : 'No trades match the active journal filter.'}
                  </td>
                </tr>
              ) : (
                filteredTrades.map(({ trade: t, seq }) => {
                  const gross = typeof t.grossPnl === 'number' ? t.grossPnl : t.pnl;
                  const fees = typeof t.fees === 'number' ? t.fees : 0;
                  return (
                    <tr
                      key={`${t.entryTime}-${t.exitTime}-${seq}`}
                      onClick={() => onJumpToTrade(t)}
                      title="Click to jump chart to this trade"
                      className="border-b border-[#1b2434]/70 hover:bg-[#10151f] cursor-pointer transition-colors"
                    >
                      <td className="py-1.5 px-2 text-slate-400">{seq}</td>
                      <td
                        className={`py-1.5 px-2 font-sans font-bold ${
                          t.side === 'LONG' ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                        }`}
                      >
                        {t.side}
                      </td>
                      <td className="py-1.5 px-2 text-right text-slate-200">{t.units}</td>
                      <td className="py-1.5 px-2 text-slate-300 whitespace-nowrap">
                        {formatUnixTime(t.entryTime)}
                      </td>
                      <td className="py-1.5 px-2 text-right text-slate-200">{t.entryPrice.toFixed(2)}</td>
                      <td className="py-1.5 px-2 text-slate-300 whitespace-nowrap">
                        {formatUnixTime(t.exitTime)}
                      </td>
                      <td className="py-1.5 px-2 text-right text-slate-200">{t.exitPrice.toFixed(2)}</td>
                      <td className="py-1.5 px-2 font-sans text-slate-300 whitespace-nowrap">{t.reason}</td>
                      <td
                        className={`py-1.5 px-2 text-right whitespace-nowrap ${
                          gross >= 0 ? 'text-[#4fdf8f]/90' : 'text-[#e5404a]/90'
                        }`}
                      >
                        {gross >= 0 ? '+' : ''}${gross.toFixed(2)}
                      </td>
                      <td className="py-1.5 px-2 text-right text-[#dd9138] whitespace-nowrap">
                        -${fees.toFixed(2)}
                      </td>
                      <td
                        className={`py-1.5 px-2 text-right font-bold whitespace-nowrap ${
                          t.pnl >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                        }`}
                      >
                        {t.pnl >= 0 ? '+' : ''}${t.pnl.toFixed(2)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
