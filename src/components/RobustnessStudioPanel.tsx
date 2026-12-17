import { useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trophy,
} from 'lucide-react';
import type { StrategyParams, SymbolCode, Timeframe } from '../types/trading';
import type { SavedPineScript } from '../utils/pineScriptEngine';
import {
  buildQuantAuditBrief,
  runRobustnessAudit,
  runStrategyAuditLeaderboard,
  type RobustnessCheckItem,
  type RobustnessVerdict,
  type StrategyLeaderboardEntry,
} from '../utils/robustnessAudit';
import type { VPBotStrategyId } from '../utils/vpStrategyRunner';
import type {
  VPBacktestSummary,
  VPBacktestTrade,
  VPCandle,
  VPZonesSRSettings,
} from '../utils/vpZonesSR';

type StudioTab = 'scorecard' | 'leaderboard' | 'diagnostics';

interface QuantDiagnosisResponse {
  provider: 'gemini' | 'quant_engine';
  headline: string;
  diagnosis: string;
  rootCauses: string[];
  fixes: string[];
  recommendedSettingsPatch?: Partial<VPZonesSRSettings>;
  improvedPineCode?: string | null;
  note?: string;
}

interface RobustnessStudioPanelProps {
  symbol: SymbolCode;
  timeframe: Timeframe;
  strategyId: VPBotStrategyId;
  strategyLabel: string;
  bars: readonly VPCandle[];
  biasBars: readonly VPCandle[];
  settings: VPZonesSRSettings;
  strategyParams: StrategyParams;
  pineCode?: string;
  pineScripts: readonly SavedPineScript[];
  summary: VPBacktestSummary;
  trades: readonly VPBacktestTrade[];
  onToggleDynamicSpreadStress: (enabled: boolean) => void;
  onSelectStrategy: (strategyId: VPBotStrategyId) => void;
  onApplySettingsPatch: (patch: Partial<VPZonesSRSettings>) => void;
  onSaveImprovedPine: (code: string, nameSuggestion: string) => void;
}

function verdictStyle(verdict: RobustnessVerdict): {
  label: string;
  textClass: string;
  surfaceClass: string;
} {
  if (verdict === 'VIABLE') {
    return {
      label: 'VIABLE',
      textClass: 'text-[#4fdf8f]',
      surfaceClass: 'bg-[#4fdf8f]/10 border-[#4fdf8f]/40',
    };
  }
  if (verdict === 'DIG_DEEPER') {
    return {
      label: 'DIG DEEPER',
      textClass: 'text-[#dd9138]',
      surfaceClass: 'bg-[#dd9138]/10 border-[#dd9138]/40',
    };
  }
  return {
    label: 'REJECTED',
    textClass: 'text-[#e5404a]',
    surfaceClass: 'bg-[#e5404a]/10 border-[#e5404a]/40',
  };
}

function statusTextClass(status: RobustnessCheckItem['status']): string {
  if (status === 'PASS') return 'text-[#4fdf8f]';
  if (status === 'WARN') return 'text-[#dd9138]';
  if (status === 'FAIL') return 'text-[#e5404a]';
  return 'text-[#84ceff]';
}

function fmtUsd(val: number): string {
  const sign = val >= 0 ? '+' : '-';
  return `${sign}$${Math.abs(val).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

function fmtPF(pf: number): string {
  if (!Number.isFinite(pf)) return 'INF';
  return pf.toFixed(2);
}

export function RobustnessStudioPanel({
  symbol,
  timeframe,
  strategyId,
  strategyLabel,
  bars,
  biasBars,
  settings,
  strategyParams,
  pineCode,
  pineScripts,
  summary,
  trades,
  onToggleDynamicSpreadStress,
  onSelectStrategy,
  onApplySettingsPatch,
  onSaveImprovedPine,
}: RobustnessStudioPanelProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>('scorecard');
  const [mcSeed, setMcSeed] = useState(1337);
  const [showStabilityMatrix, setShowStabilityMatrix] = useState(false);

  // Multi-strategy leaderboard state
  const [leaderboard, setLeaderboard] = useState<StrategyLeaderboardEntry[] | null>(null);
  const [leaderboardRunning, setLeaderboardRunning] = useState(false);
  const [leaderboardProgress, setLeaderboardProgress] = useState({ done: 0, total: 0, label: '' });
  const leaderboardAbortRef = useRef<AbortController | null>(null);

  // Quant Diagnostics state
  const [diagQuestion, setDiagQuestion] = useState('');
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [diagResult, setDiagResult] = useState<QuantDiagnosisResponse | null>(null);
  const [copiedBrief, setCopiedBrief] = useState(false);

  const audit = useMemo(
    () =>
      runRobustnessAudit({
        strategyId,
        strategyLabel,
        bars,
        biasBars,
        timeframe,
        vpSettings: settings,
        strategyParams,
        pineCode,
        summary,
        trades,
        monteCarloSeed: mcSeed,
      }),
    [
      strategyId,
      strategyLabel,
      bars,
      biasBars,
      timeframe,
      settings,
      strategyParams,
      pineCode,
      summary,
      trades,
      mcSeed,
    ]
  );

  const vStyle = verdictStyle(audit.verdict);
  const dealBreakers = audit.checks.filter((c) => c.category === 'deal_breaker');
  const warnings = audit.checks.filter((c) => c.category === 'warning');
  const benchmarks = audit.checks.filter((c) => c.category === 'benchmark');

  const handleRunLeaderboard = async () => {
    if (leaderboardRunning || bars.length < 40) return;
    leaderboardAbortRef.current?.abort();
    const ctrl = new AbortController();
    leaderboardAbortRef.current = ctrl;
    setLeaderboardRunning(true);
    setLeaderboardProgress({ done: 0, total: 1, label: 'Starting...' });

    try {
      const rows = await runStrategyAuditLeaderboard({
        bars,
        biasBars,
        timeframe,
        vpSettings: settings,
        strategyParams,
        pineScripts,
        onProgress: (done, total, currentLabel) => {
          setLeaderboardProgress({ done, total, label: currentLabel });
        },
        signal: ctrl.signal,
      });
      if (!ctrl.signal.aborted) {
        setLeaderboard(rows);
      }
    } finally {
      setLeaderboardRunning(false);
    }
  };

  const handleCancelLeaderboard = () => {
    leaderboardAbortRef.current?.abort();
    setLeaderboardRunning(false);
  };

  const handleCopyBrief = async () => {
    const text = buildQuantAuditBrief({
      symbol,
      timeframe,
      audit,
      summary,
      vpSettings: settings,
      pineCode,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBrief(true);
      window.setTimeout(() => setCopiedBrief(false), 2000);
    } catch {
      setDiagError('Clipboard write was blocked by browser permissions.');
    }
  };

  const handleRunDiagnostics = async () => {
    if (diagLoading) return;
    setDiagLoading(true);
    setDiagError(null);
    try {
      const res = await fetch('/api/audit-robustness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol,
          timeframe,
          strategyId,
          strategyLabel,
          verdict: audit.verdict,
          checks: audit.checks,
          summary,
          efficiency: audit.efficiency,
          walkForward: audit.walkForward,
          twoXFeeStress: audit.twoXFeeStress,
          vpSettings: {
            rr: settings.rr,
            beR: settings.beR,
            slBufferATR: settings.slBufferATR,
            rvolMin: settings.rvolMin,
            maxTradesPerDay: settings.maxTradesPerDay,
            useTrend: settings.useTrend,
            direction: settings.direction,
            dynamicSpreadStress: Boolean(settings.dynamicSpreadStress),
          },
          pineCode,
          question: diagQuestion.trim() || undefined,
        }),
      });
      const raw = await res.text();
      let json: { audit?: QuantDiagnosisResponse; error?: string } = {};
      try {
        json = JSON.parse(raw) as { audit?: QuantDiagnosisResponse; error?: string };
      } catch {
        const snippet = raw.replace(/\s+/g, ' ').trim().slice(0, 120);
        throw new Error(
          `Diagnostics returned HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`
        );
      }
      if (!res.ok || !json.audit) {
        throw new Error(json.error || `Diagnostics failed (HTTP ${res.status})`);
      }
      setDiagResult(json.audit);
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : 'Unable to complete robustness diagnosis.');
    } finally {
      setDiagLoading(false);
    }
  };

  return (
    <div className="border-t border-[#1b2434] pt-4 space-y-3">
      {/* Studio Top Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#84ceff]" />
            <h3 className="font-display text-xs sm:text-sm font-bold text-slate-100">
              Robustness Studio &amp; 11-Check Verdict
            </h3>
          </div>

          <div
            className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-md border font-mono-num tabular-nums text-[11px] font-bold ${vStyle.surfaceClass} ${vStyle.textClass}`}
          >
            <span>VERDICT: {vStyle.label}</span>
            <span className="text-slate-400 font-normal">·</span>
            <span className="text-slate-200">
              {audit.dealBreakersPassed}/{audit.dealBreakersTotal} Deal-Breakers
            </span>
            <span className="text-slate-400 font-normal">·</span>
            <span className="text-slate-200">
              {audit.warningsPassed}/{audit.warningsTotal} Warnings
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 bg-[#070a11] border border-[#2a3547] rounded-md px-2.5 py-1 cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={Boolean(settings.dynamicSpreadStress)}
              onChange={(e) => onToggleDynamicSpreadStress(e.target.checked)}
              className="accent-[#5d94e8]"
            />
            <span>Rollover / Spike Spread Stress</span>
          </label>

          <div className="inline-flex items-center bg-[#070a11] border border-[#1b2434] rounded-md p-0.5">
            {(
              [
                ['scorecard', '11-Check Scorecard'],
                ['leaderboard', 'Strategy Leaderboard'],
                ['diagnostics', 'Quant Diagnostics'],
              ] as const
            ).map(([tid, tlabel]) => (
              <button
                key={tid}
                type="button"
                onClick={() => setActiveTab(tid)}
                className={`min-h-[30px] px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === tid
                    ? 'bg-[#5d94e8] text-[#05080e] font-bold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {tlabel}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* TAB 1: 11-CHECK SCORECARD */}
      {activeTab === 'scorecard' && (
        <div className="space-y-3">
          {/* Core Stress & Execution Strip (5 columns, flat single-elevation) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono-num tabular-nums">
            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-3 py-2">
              <div className="font-sans text-[10.5px] text-slate-400">2x Fee Stress Net</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  audit.twoXFeeStress.stressedNetPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                }`}
              >
                {fmtUsd(audit.twoXFeeStress.stressedNetPnL)}
              </div>
              <div className="text-[10px] text-slate-500">
                PF {fmtPF(audit.twoXFeeStress.stressedPF)}
                {audit.twoXFeeStress.dynamicSpreadNetPnL !== null
                  ? ` · Spread ${fmtUsd(audit.twoXFeeStress.dynamicSpreadNetPnL)}`
                  : ''}
              </div>
            </div>

            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-3 py-2">
              <div className="font-sans text-[10.5px] text-slate-400">Walk-Forward OOS (30%)</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  (audit.walkForward?.outOfSample.netPnL ?? 0) > 0
                    ? 'text-[#4fdf8f]'
                    : 'text-[#e5404a]'
                }`}
              >
                {audit.walkForward
                  ? `PF ${fmtPF(audit.walkForward.outOfSample.profitFactor)}`
                  : 'Need 140+ bars'}
              </div>
              <div className="text-[10px] text-slate-500">
                {audit.walkForward
                  ? `IS ${fmtPF(audit.walkForward.inSample.profitFactor)} · OOS ${audit.walkForward.outOfSample.trades}t ${fmtUsd(audit.walkForward.outOfSample.netPnL)}`
                  : 'Insufficient range'}
              </div>
            </div>

            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-3 py-2">
              <div className="font-sans text-[10.5px] text-slate-400">Excl. Top-3 Wins</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  audit.outlierCheck.remainingNetPnL > 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                }`}
              >
                {fmtUsd(audit.outlierCheck.remainingNetPnL)}
              </div>
              <div className="text-[10px] text-slate-500">
                PF {fmtPF(audit.outlierCheck.remainingPF)} · Top3 {fmtUsd(audit.outlierCheck.removedProfit)}
              </div>
            </div>

            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-3 py-2">
              <div className="flex items-center justify-between">
                <span className="font-sans text-[10.5px] text-slate-400">1,000x Monte Carlo</span>
                {audit.monteCarlo && (
                  <button
                    type="button"
                    onClick={() => setMcSeed((s) => s + 17)}
                    title="Reshuffle 1,000 trade sequences"
                    className="text-slate-400 hover:text-[#84ceff] cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                )}
              </div>
              <div className="text-sm font-bold text-slate-100 mt-0.5">
                {audit.monteCarlo
                  ? `${audit.monteCarlo.profitableProbPct.toFixed(0)}% Profitable`
                  : 'Need 5+ trades'}
              </div>
              <div className="text-[10px] text-slate-500">
                {audit.monteCarlo
                  ? `P95 DD -${audit.monteCarlo.p95MaxDdPct.toFixed(1)}% · Worst -${audit.monteCarlo.worstMaxDdPct.toFixed(1)}%`
                  : 'Too few closed trades'}
              </div>
            </div>

            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-3 py-2">
              <div className="font-sans text-[10.5px] text-slate-400">MAE / MFE Edge</div>
              <div className="text-sm font-bold text-[#84ceff] mt-0.5">
                {audit.efficiency.edgeRatio.toFixed(2)}x ({audit.efficiency.avgMfeR.toFixed(2)}R /{' '}
                {audit.efficiency.avgMaeR.toFixed(2)}R)
              </div>
              <div className="text-[10px] text-slate-500">
                Avg {audit.efficiency.avgBarsHeld.toFixed(1)} bars · {audit.efficiency.reversedFrom1RCount} rev &gt;=1R
              </div>
            </div>

            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-3 py-2">
              <div className="font-sans text-[10.5px] text-slate-400">Buy &amp; Hold Alpha</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  (audit.buyHold?.alphaNetPnL ?? 0) >= 0 ? 'text-[#4fdf8f]' : 'text-[#dd9138]'
                }`}
              >
                {audit.buyHold ? fmtUsd(audit.buyHold.alphaNetPnL) : '—'}
              </div>
              <div className="text-[10px] text-slate-500">
                {audit.buyHold
                  ? `B&H ${audit.buyHold.returnPct >= 0 ? '+' : ''}${audit.buyHold.returnPct.toFixed(1)}% (DD -${audit.buyHold.maxDrawdownPct.toFixed(1)}%)`
                  : 'Passive benchmark'}
              </div>
            </div>
          </div>

          {/* Structured 11-Check Checklist Table */}
          <div className="bg-[#070a11] border border-[#1b2434] rounded-lg overflow-hidden">
            <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#1b2434]">
              {/* Left: 5 Deal-Breakers + Benchmark */}
              <div>
                <div className="px-3 py-2 bg-[#10151f]/80 border-b border-[#1b2434] flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  <span>Deal-Breakers (Required for Viable)</span>
                  <span className="font-mono-num tabular-nums text-slate-400">
                    {audit.dealBreakersPassed}/{audit.dealBreakersTotal} Passed
                  </span>
                </div>
                <div className="divide-y divide-[#1b2434]/80">
                  {[...dealBreakers, ...benchmarks].map((c) => (
                    <div key={c.id} className="px-3 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-200">{c.title}</span>
                        <span
                          className={`font-mono-num tabular-nums font-bold text-[11px] shrink-0 ${statusTextClass(
                            c.status
                          )}`}
                        >
                          {c.status}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mt-0.5 font-mono-num tabular-nums text-[11px]">
                        <span className="text-slate-100">{c.observed}</span>
                        <span className="text-slate-500">Target: {c.threshold}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">{c.detail}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right: 5 Luck, Curve-Fit & Execution Warnings */}
              <div>
                <div className="px-3 py-2 bg-[#10151f]/80 border-b border-[#1b2434] flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  <span>Stability, Luck &amp; Execution Warnings</span>
                  <span className="font-mono-num tabular-nums text-slate-400">
                    {audit.warningsPassed}/{audit.warningsTotal} Passed
                  </span>
                </div>
                <div className="divide-y divide-[#1b2434]/80">
                  {warnings.map((c) => (
                    <div key={c.id} className="px-3 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-200">{c.title}</span>
                        <span
                          className={`font-mono-num tabular-nums font-bold text-[11px] shrink-0 ${statusTextClass(
                            c.status
                          )}`}
                        >
                          {c.status}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mt-0.5 font-mono-num tabular-nums text-[11px]">
                        <span className="text-slate-100">{c.observed}</span>
                        <span className="text-slate-500">Target: {c.threshold}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">{c.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Expandable Nearby Parameter Plateau & Chronological Era Split */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowStabilityMatrix((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#84ceff] hover:text-slate-100 cursor-pointer"
            >
              {showStabilityMatrix ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
              <span>
                {showStabilityMatrix
                  ? 'Hide Nearby ±15% Parameter & Era Breakdown'
                  : 'Show Nearby ±15% Parameter & Era Breakdown'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('diagnostics');
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3 h-3 text-[#84ceff]" />
              <span>Diagnose &amp; Fix Failed Checks</span>
            </button>
          </div>

          {showStabilityMatrix && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 bg-[#070a11] border border-[#1b2434] rounded-lg p-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Nearby Parameter Sensitivity (±15% Plateau Test)
                </div>
                {audit.nearbyStability.variants.length === 0 ? (
                  <p className="text-xs text-slate-500">Load at least 80 bars for neighbor sweeps.</p>
                ) : (
                  <table className="w-full text-xs border-collapse font-mono-num tabular-nums">
                    <thead>
                      <tr className="border-b border-[#1b2434] text-slate-400">
                        <th className="text-left py-1.5 font-sans">Variant</th>
                        <th className="text-right py-1.5">Trades</th>
                        <th className="text-right py-1.5">PF</th>
                        <th className="text-right py-1.5">Net</th>
                        <th className="text-right py-1.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1b2434]/60">
                      {audit.nearbyStability.variants.map((v) => (
                        <tr key={v.label}>
                          <td className="py-1.5 font-sans text-slate-200">{v.label}</td>
                          <td className="py-1.5 text-right text-slate-300">{v.trades}</td>
                          <td className="py-1.5 text-right text-slate-200">{fmtPF(v.profitFactor)}</td>
                          <td
                            className={`py-1.5 text-right font-semibold ${
                              v.netPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                            }`}
                          >
                            {fmtUsd(v.netPnL)}
                          </td>
                          <td
                            className={`py-1.5 text-right font-bold ${
                              v.passed ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                            }`}
                          >
                            {v.passed ? 'PASS' : 'FAIL'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Chronological Era Split &amp; Walk-Forward Windows
                </div>
                <div className="space-y-2 text-xs font-mono-num tabular-nums">
                  {audit.walkForward && (
                    <div className="grid grid-cols-2 gap-2">
                      <div className="border border-[#1b2434] rounded px-2.5 py-2">
                        <div className="font-sans text-[10.5px] text-slate-400">In-Sample (70%)</div>
                        <div className="font-bold text-slate-100 mt-0.5">
                          PF {fmtPF(audit.walkForward.inSample.profitFactor)} ·{' '}
                          {fmtUsd(audit.walkForward.inSample.netPnL)}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {audit.walkForward.inSample.trades} trades · DD -
                          {audit.walkForward.inSample.maxDrawdownPct.toFixed(1)}%
                        </div>
                      </div>
                      <div className="border border-[#1b2434] rounded px-2.5 py-2">
                        <div className="font-sans text-[10.5px] text-slate-400">Out-of-Sample (30%)</div>
                        <div
                          className={`font-bold mt-0.5 ${
                            audit.walkForward.outOfSample.netPnL >= 0
                              ? 'text-[#4fdf8f]'
                              : 'text-[#e5404a]'
                          }`}
                        >
                          PF {fmtPF(audit.walkForward.outOfSample.profitFactor)} ·{' '}
                          {fmtUsd(audit.walkForward.outOfSample.netPnL)}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {audit.walkForward.outOfSample.trades} trades · DD -
                          {audit.walkForward.outOfSample.maxDrawdownPct.toFixed(1)}%
                        </div>
                      </div>
                    </div>
                  )}

                  {audit.eras.length === 2 ? (
                    <div className="grid grid-cols-2 gap-2">
                      {audit.eras.map((era) => (
                        <div key={era.label} className="border border-[#1b2434] rounded px-2.5 py-2">
                          <div className="font-sans text-[10.5px] text-slate-400 truncate">
                            {era.label}
                          </div>
                          <div
                            className={`font-bold mt-0.5 ${
                              era.netPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                            }`}
                          >
                            {fmtUsd(era.netPnL)} · PF {fmtPF(era.profitFactor)}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {era.trades}t · {era.winRatePct.toFixed(0)}% WR
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-500 font-sans">Complete at least 6 trades for Era Split.</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MULTI-STRATEGY AUDIT LEADERBOARD */}
      {activeTab === 'leaderboard' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#070a11] border border-[#1b2434] rounded-lg px-3 py-2.5">
            <div className="text-xs text-slate-300">
              Audit all built-in Gold/Price-Action strategies plus your saved Pine Scripts across the loaded{' '}
              <span className="font-mono-num tabular-nums text-[#84ceff] font-semibold">
                {bars.length.toLocaleString()}
              </span>{' '}
              bars ({symbol} · {timeframe.toUpperCase()}).
            </div>

            <div className="flex items-center gap-2">
              {leaderboardRunning && (
                <span className="text-[11px] font-mono-num tabular-nums text-[#84ceff]">
                  Testing {leaderboardProgress.done}/{leaderboardProgress.total}:{' '}
                  {leaderboardProgress.label}
                </span>
              )}
              {leaderboardRunning ? (
                <button
                  type="button"
                  onClick={handleCancelLeaderboard}
                  className="min-h-[32px] inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold bg-[#e5404a] text-white cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop Audit</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={bars.length < 40}
                  onClick={handleRunLeaderboard}
                  className="min-h-[32px] inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-bold bg-[#5d94e8] hover:bg-[#71a5f4] text-[#05080e] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Trophy className="w-3.5 h-3.5" />
                  <span>{leaderboard ? 'Re-Audit All Strategies' : 'Audit All Strategies'}</span>
                </button>
              )}
            </div>
          </div>

          {!leaderboard ? (
            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-6 text-center text-xs text-slate-400">
              Click <strong className="text-slate-200">Audit All Strategies</strong> to rank every built-in
              engine and custom Pine Script by Verdict, 2x Fee Survivability, Out-of-Sample Walk-Forward PF,
              and Buy &amp; Hold Alpha.
            </div>
          ) : (
            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1b2434] bg-[#10151f]/80 text-slate-400">
                    <th className="text-left py-2 px-2.5 font-semibold">Strategy</th>
                    <th className="text-left py-2 px-2 font-semibold">Group</th>
                    <th className="text-left py-2 px-2 font-semibold">Verdict</th>
                    <th className="text-right py-2 px-2 font-semibold">Score</th>
                    <th className="text-right py-2 px-2 font-semibold">Trades</th>
                    <th className="text-right py-2 px-2 font-semibold">WR%</th>
                    <th className="text-right py-2 px-2 font-semibold">Net</th>
                    <th className="text-right py-2 px-2 font-semibold">2x Fee Net</th>
                    <th className="text-right py-2 px-2 font-semibold">OOS PF</th>
                    <th className="text-right py-2 px-2 font-semibold">Excl Top3</th>
                    <th className="text-right py-2 px-2 font-semibold">MAE/MFE</th>
                    <th className="text-right py-2 px-2 font-semibold">Max DD</th>
                    <th className="text-right py-2 px-2.5 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="font-mono-num tabular-nums divide-y divide-[#1b2434]/75">
                  {leaderboard.map((row) => {
                    const rowVerdict = verdictStyle(row.verdict);
                    const isCurrent = row.strategyId === strategyId;
                    return (
                      <tr
                        key={row.strategyId}
                        className={isCurrent ? 'bg-[#5d94e8]/10' : 'hover:bg-[#10151f]/60'}
                      >
                        <td className="py-2 px-2.5 font-sans font-semibold text-slate-100 whitespace-nowrap">
                          {row.label}
                        </td>
                        <td className="py-2 px-2 font-sans text-slate-400 whitespace-nowrap">
                          {row.category}
                        </td>
                        <td className={`py-2 px-2 font-bold whitespace-nowrap ${rowVerdict.textClass}`}>
                          {rowVerdict.label}
                        </td>
                        <td className="py-2 px-2 text-right text-slate-200">
                          {row.passCount}/{row.totalChecks}
                        </td>
                        <td className="py-2 px-2 text-right text-slate-300">{row.summary.totalTrades}</td>
                        <td className="py-2 px-2 text-right text-slate-300">
                          {row.summary.winRatePct.toFixed(0)}%
                        </td>
                        <td
                          className={`py-2 px-2 text-right font-semibold ${
                            row.summary.netPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                          }`}
                        >
                          {fmtUsd(row.summary.netPnL)}
                        </td>
                        <td
                          className={`py-2 px-2 text-right font-semibold ${
                            row.twoXFeeNetPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                          }`}
                        >
                          {fmtUsd(row.twoXFeeNetPnL)}
                        </td>
                        <td className="py-2 px-2 text-right text-slate-200">
                          {row.oosPF !== null ? fmtPF(row.oosPF) : '—'}
                        </td>
                        <td
                          className={`py-2 px-2 text-right ${
                            row.top3ExcludedNetPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                          }`}
                        >
                          {fmtUsd(row.top3ExcludedNetPnL)}
                        </td>
                        <td className="py-2 px-2 text-right text-[#84ceff]">
                          {row.avgMaeR.toFixed(2)}/{row.avgMfeR.toFixed(2)}
                        </td>
                        <td className="py-2 px-2 text-right text-[#e5404a]">
                          -{row.summary.maxDrawdownPct.toFixed(1)}%
                        </td>
                        <td className="py-2 px-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onSelectStrategy(row.strategyId)}
                            className={`px-2 py-1 rounded text-[11px] font-sans font-semibold cursor-pointer whitespace-nowrap ${
                              isCurrent
                                ? 'bg-[#1b2434] text-slate-300'
                                : 'bg-[#5d94e8] text-[#05080e] hover:bg-[#71a5f4]'
                            }`}
                          >
                            {isCurrent ? 'Active' : 'Load'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: QUANT DIAGNOSTICS */}
      {activeTab === 'diagnostics' && (
        <div className="space-y-3">
          <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-3 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-slate-100">
                  Quantitative Robustness Diagnosis &amp; Rule Repair
                </div>
                <p className="text-[11px] text-slate-400">
                  Evaluates failed 11-check thresholds, MAE/MFE execution ratios, and active Pine rules to
                  generate targeted parameter and exit repairs.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyBrief}
                className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#0b0f18] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedBrief ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#4fdf8f]" />
                    <span>Copied Brief</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Audit Brief</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={diagQuestion}
                onChange={(e) => setDiagQuestion(e.target.value)}
                placeholder="Ask a quant question (optional, e.g. 'Why did Unseen Periods fail?')"
                aria-label="Custom robustness diagnosis question"
                className="flex-1 min-h-[36px] bg-[#0b0f18] border border-[#2a3547] rounded-md px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#5d94e8]"
              />
              <button
                type="button"
                disabled={diagLoading}
                onClick={handleRunDiagnostics}
                className="min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-bold bg-[#5d94e8] hover:bg-[#71a5f4] text-[#05080e] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{diagLoading ? 'Diagnosing...' : 'Diagnose Failed Checks'}</span>
              </button>
            </div>

            {diagError && <p className="text-xs text-[#e5404a]">{diagError}</p>}

            {diagResult && (
              <div className="border-t border-[#1b2434] pt-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-100">{diagResult.headline}</span>
                  <span className="font-mono-num text-[11px] uppercase text-[#84ceff]">
                    Engine: {diagResult.provider === 'gemini' ? 'Quant Gemini' : 'Deterministic Quant'}
                  </span>
                </div>
                <p className="text-slate-300">{diagResult.diagnosis}</p>
                {diagResult.note && <p className="text-[11px] text-[#dd9138]">{diagResult.note}</p>}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                      Root Causes Found
                    </div>
                    <ul className="space-y-1 text-slate-300 list-disc pl-4">
                      {diagResult.rootCauses.map((rc, idx) => (
                        <li key={idx}>{rc}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                      Recommended Fixes
                    </div>
                    <ul className="space-y-1 text-[#4fdf8f] list-disc pl-4">
                      {diagResult.fixes.map((fx, idx) => (
                        <li key={idx}>{fx}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {diagResult.recommendedSettingsPatch &&
                    Object.keys(diagResult.recommendedSettingsPatch).length > 0 && (
                      <button
                        type="button"
                        onClick={() => onApplySettingsPatch(diagResult.recommendedSettingsPatch!)}
                        className="min-h-[32px] px-3 py-1 rounded-md text-xs font-bold bg-[#4fdf8f] hover:bg-[#64eba0] text-[#05080e] cursor-pointer whitespace-nowrap"
                      >
                        Apply Recommended Settings Patch
                      </button>
                    )}

                  {diagResult.improvedPineCode && (
                    <button
                      type="button"
                      onClick={() =>
                        onSaveImprovedPine(
                          diagResult.improvedPineCode!,
                          `${strategyLabel} (Audited)`
                        )
                      }
                      className="min-h-[32px] px-3 py-1 rounded-md text-xs font-bold bg-[#5d94e8] hover:bg-[#71a5f4] text-[#05080e] cursor-pointer whitespace-nowrap"
                    >
                      Save &amp; Test Improved Pine Script
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
