import { useState } from 'react';
import type { ChallengeConfig, ChallengeRecord } from '../types/trading';
import { FP_PRESETS, type FPPresetKey } from '../utils/challenges';
import { formatUnixTime } from '../utils/marketData';

interface ChallengesViewProps {
  challenges: ChallengeConfig[];
  challengeRecords: ChallengeRecord[];
  activeChallengeId: string;
  onGoTerminal: () => void;
  onGoAiTrade?: (activateFtmPreset?: boolean) => void;
  onCreateFundingPips: (presetKey: FPPresetKey, size: number) => void;
  onCreateCustom: (config: Omit<ChallengeConfig, 'id' | 'currentPhase' | 'status'>) => void;
  onSelectChallenge: (id: string) => void;
  onDeleteChallenge: (id: string) => void;
  onClearRecords: () => void;
}

export function ChallengesView({
  challenges,
  challengeRecords,
  activeChallengeId,
  onGoTerminal,
  onGoAiTrade,
  onCreateFundingPips,
  onCreateCustom,
  onSelectChallenge,
  onDeleteChallenge,
  onClearRecords,
}: ChallengesViewProps) {
  const [fpPreset, setFpPreset] = useState<FPPresetKey>('ftm_2step_plus');
  const [fpSize, setFpSize] = useState<number>(5000);

  const [custName, setCustName] = useState('');
  const [custSize, setCustSize] = useState(50000);
  const [custPhases, setCustPhases] = useState(2);
  const [custP1, setCustP1] = useState(8);
  const [custP2, setCustP2] = useState(5);
  const [custDaily, setCustDaily] = useState(5);
  const [custMax, setCustMax] = useState(10);
  const [custDDType, setCustDDType] = useState<'static' | 'trailing'>('static');
  const [custMinDays, setCustMinDays] = useState(3);
  const [custConsist, setCustConsist] = useState(0);

  const passedCount = challengeRecords.filter((r) => r.outcome === 'MASTER_PASSED').length;
  const breachedCount = challengeRecords.filter((r) => r.outcome === 'FAILED').length;
  const totalCompleted = passedCount + breachedCount;
  const passRate = totalCompleted > 0 ? ((passedCount / totalCompleted) * 100).toFixed(1) : '0.0';

  return (
    <main className="p-4 max-w-[1320px] w-full mx-auto flex flex-col gap-4">
      <div className="bg-[#0b0f18] border border-[#2a3547] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-slate-100">
            FundingPips, FTM 2-Step Plus 5K &amp; Custom Prop Challenges
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Verified prop &amp; FTM 2-Step Plus 5K rules (17:00 NY reset, static or trailing drawdown). Launch Gold Sweep + Delta directly in Ai Trade with all FTM guardrails active.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onGoAiTrade && (
            <button
              type="button"
              onClick={() => onGoAiTrade(true)}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-[#dd9138] text-[#05080e] hover:bg-[#e7a555] cursor-pointer whitespace-nowrap"
            >
              Run FTM 5K Bot in Ai Trade →
            </button>
          )}
          <button
            type="button"
            onClick={onGoTerminal}
            className="px-4 py-2 rounded-lg text-xs font-bold bg-[#5d94e8] text-[#05080e] hover:bg-[#74a6f2] cursor-pointer whitespace-nowrap"
          >
            Trade Active Challenge →
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        {/* Launch Prop Challenge */}
        <section className="bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col justify-between">
          <div>
            <div className="px-4 py-2.5 bg-[#10151f] border-b border-[#1b2434]">
              <h2 className="font-display text-xs font-bold text-slate-200">
                Start a FTM / FundingPips Challenge
              </h2>
            </div>
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Challenge Model</span>
                <select
                  value={fpPreset}
                  onChange={(e) => {
                    const nextKey = e.target.value as FPPresetKey;
                    setFpPreset(nextKey);
                    if (nextKey === 'ftm_2step_plus') setFpSize(5000);
                  }}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                >
                  {(Object.keys(FP_PRESETS) as FPPresetKey[]).map((key) => (
                    <option key={key} value={key}>
                      {FP_PRESETS[key].label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Account Size</span>
                <select
                  value={fpSize}
                  onChange={(e) => setFpSize(Number(e.target.value))}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-2 text-xs font-mono-num tabular-nums text-slate-100 outline-none focus:border-[#5d94e8]"
                >
                  <option value={5000}>$5,000</option>
                  <option value={10000}>$10,000</option>
                  <option value={25000}>$25,000</option>
                  <option value={50000}>$50,000</option>
                  <option value={100000}>$100,000</option>
                </select>
              </label>
            </div>

            {fpPreset === 'ftm_2step_plus' && (
              <div className="mx-4 mb-3 p-3 rounded-lg bg-[#070a11] border border-[#1b2434] text-[11px] text-slate-300 leading-relaxed font-mono-num tabular-nums">
                <div className="font-sans font-bold text-[#dd9138] mb-1">
                  FTM 2-Step Plus 5K · XAUUSD Bot &amp; Bridge Guardrails
                </div>
                <div>
                  • Sessions: <span className="text-slate-100">03:00–06:00 &amp; 08:20–11:00 NY</span> · Flat by{' '}
                  <span className="text-slate-100">15:50 NY</span> · News blackout <span className="text-slate-100">±5m</span>
                </div>
                <div>
                  • Risk: <span className="text-slate-100">$25/trade</span> (skip if 0.01 lot &gt; $25) · Hard SL{' '}
                  <span className="text-slate-100">+$1.00 (10 GC ticks)</span> · TP <span className="text-slate-100">2R (61s delay)</span>
                </div>
                <div>
                  • Limits: <span className="text-slate-100">$40 floating close</span> · Stop after{' '}
                  <span className="text-slate-100">3 trades / 2 losses / $100 day</span> · Review halt at{' '}
                  <span className="text-slate-100">$4,700</span>
                </div>
              </div>
            )}
          </div>

          <div className="p-4 pt-0 flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => onCreateFundingPips(fpPreset, fpSize)}
              className="flex-1 py-2.5 px-4 rounded-lg text-xs font-bold bg-[#4fdf8f] text-[#05080e] hover:bg-[#66e59e] cursor-pointer"
            >
              + Launch Challenge
            </button>
            {fpPreset === 'ftm_2step_plus' && onGoAiTrade && (
              <button
                type="button"
                onClick={() => {
                  onCreateFundingPips('ftm_2step_plus', fpSize);
                  onGoAiTrade(true);
                }}
                className="py-2.5 px-4 rounded-lg text-xs font-bold bg-[#dd9138] text-[#05080e] hover:bg-[#e7a555] cursor-pointer whitespace-nowrap"
              >
                Launch &amp; Open Ai Trade →
              </button>
            )}
          </div>
        </section>

        {/* Custom Challenge */}
        <section className="bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 bg-[#10151f] border-b border-[#1b2434]">
            <h2 className="font-display text-xs font-bold text-slate-200">
              Create Custom Prop Challenge
            </h2>
          </div>
          <div className="p-4 flex flex-col gap-3">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <label className="flex flex-col gap-1 col-span-2 sm:col-span-1">
                <span className="text-[11px] font-semibold text-slate-400">Name</span>
                <input
                  type="text"
                  placeholder="My Custom 50K"
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Size ($)</span>
                <input
                  type="number"
                  min={500}
                  value={custSize}
                  onChange={(e) => setCustSize(Number(e.target.value) || 50000)}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num tabular-nums text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Phases</span>
                <select
                  value={custPhases}
                  onChange={(e) => setCustPhases(Number(e.target.value))}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                >
                  <option value={1}>1-Step</option>
                  <option value={2}>2-Step</option>
                  <option value={0}>Instant</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Phase 1 (%)</span>
                <input
                  type="number"
                  step={0.5}
                  value={custP1}
                  onChange={(e) => setCustP1(Number(e.target.value))}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num tabular-nums text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Phase 2 (%)</span>
                <input
                  type="number"
                  step={0.5}
                  value={custP2}
                  onChange={(e) => setCustP2(Number(e.target.value))}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num tabular-nums text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Daily Loss (%)</span>
                <input
                  type="number"
                  step={0.5}
                  value={custDaily}
                  onChange={(e) => setCustDaily(Number(e.target.value))}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num tabular-nums text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Max Loss (%)</span>
                <input
                  type="number"
                  step={0.5}
                  value={custMax}
                  onChange={(e) => setCustMax(Number(e.target.value))}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num tabular-nums text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">DD Type</span>
                <select
                  value={custDDType}
                  onChange={(e) => setCustDDType(e.target.value as 'static' | 'trailing')}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                >
                  <option value="static">Static</option>
                  <option value="trailing">Trailing</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Min Days</span>
                <input
                  type="number"
                  min={0}
                  value={custMinDays}
                  onChange={(e) => setCustMinDays(Number(e.target.value))}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num tabular-nums text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Consistency (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={custConsist}
                  onChange={(e) => setCustConsist(Number(e.target.value))}
                  className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num tabular-nums text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
            </div>

            <button
              type="button"
              onClick={() =>
                onCreateCustom({
                  name: custName.trim() || 'Custom Prop',
                  size: custSize || 50000,
                  phases: custPhases,
                  p1Target: custP1 || 8,
                  p2Target: custP2 || 5,
                  dailyLoss: custDaily || 5,
                  maxLoss: custMax || 10,
                  ddType: custDDType,
                  minDays: custMinDays || 0,
                  consistency: custConsist || 0,
                })
              }
              className="py-2.5 px-4 rounded-lg text-xs font-bold bg-[#5d94e8] text-[#05080e] hover:bg-[#74a6f2] cursor-pointer"
            >
              + Save Custom Challenge
            </button>
          </div>
        </section>
      </div>

      <h2 className="font-display text-xs font-bold text-slate-300 mt-1">Your Saved Challenges</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {challenges.map((c) => {
          const isSel = c.id === activeChallengeId;
          const phaseLbl =
            c.phases === 0
              ? 'Master'
              : c.status === 'FUNDED'
              ? 'Master Funded'
              : `Phase ${c.currentPhase}/${c.phases}`;
          const tPct = c.currentPhase === 1 ? c.p1Target : c.currentPhase === 2 ? c.p2Target : 0;
          const statusStyle =
            c.status === 'FAILED'
              ? 'text-[#e5404a]'
              : c.status === 'FUNDED'
              ? 'text-[#4fdf8f]'
              : 'text-[#84ceff]';

          return (
            <div
              key={c.id}
              className={`bg-[#0b0f18] rounded-xl p-4 flex flex-col gap-2.5 border ${
                isSel ? 'border-[#5d94e8]' : 'border-[#2a3547]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[11px] font-bold uppercase tracking-wide ${statusStyle}`}>
                  {c.status} · {phaseLbl}
                </span>
                <button
                  type="button"
                  onClick={() => onDeleteChallenge(c.id)}
                  className="text-xs font-bold text-[#e5404a] hover:text-rose-300 px-2 py-1 rounded bg-[#070a11] border border-[#1b2434] cursor-pointer"
                >
                  Delete
                </button>
              </div>

              <div className="font-display text-base font-bold text-slate-100">{c.name}</div>
              <div className="font-mono-num tabular-nums text-xl font-bold text-[#84ceff]">
                ${c.size.toLocaleString()}
              </div>
              <div className="text-xs text-slate-400 font-mono-num tabular-nums">
                Target: <strong className="text-slate-200">{tPct ? `${tPct}%` : 'None'}</strong> · Daily:{' '}
                <strong className="text-slate-200">{c.dailyLoss}%</strong> · Max:{' '}
                <strong className="text-slate-200">
                  {c.maxLoss}% {c.ddType}
                </strong>
              </div>

              <button
                type="button"
                onClick={() => onSelectChallenge(c.id)}
                className={`mt-1 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                  isSel
                    ? 'bg-[#5d94e8] text-[#05080e]'
                    : 'bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8]/70'
                }`}
              >
                {isSel ? 'Active ✓' : 'Select & Trade'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Saved Master & Completed Challenge Records */}
      <section className="bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col mt-1">
        <div className="px-4 py-3 bg-[#10151f] border-b border-[#1b2434] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-100 flex flex-wrap items-center gap-2">
              <span>Completed Challenge Records</span>
              <span className="font-mono-num tabular-nums text-xs text-[#4fdf8f]">{passedCount} Passed</span>
              <span className="text-slate-600">·</span>
              <span className="font-mono-num tabular-nums text-xs text-[#e5404a]">{breachedCount} Breached</span>
              {totalCompleted > 0 && (
                <span className="font-mono-num tabular-nums text-xs text-slate-300">({passRate}% Pass Rate)</span>
              )}
            </h2>
            <p className="text-xs text-slate-400">
              Saved automatically whenever a challenge passes to Master or breaches a drawdown rule.
            </p>
          </div>
          {challengeRecords.length > 0 && (
            <button
              type="button"
              onClick={onClearRecords}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-[#e5404a] hover:border-[#e5404a]/60 cursor-pointer"
            >
              Clear Records
            </button>
          )}
        </div>

        <div className="p-4 overflow-x-auto max-h-[300px]">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1b2434] text-slate-400">
                <th className="text-left py-2 px-2 font-semibold">Challenge</th>
                <th className="text-left py-2 px-2 font-semibold">Outcome</th>
                <th className="text-right py-2 px-2 font-semibold">Size</th>
                <th className="text-left py-2 px-2 font-semibold">Completed Bar</th>
                <th className="text-right py-2 px-2 font-semibold">Final Equity</th>
                <th className="text-right py-2 px-2 font-semibold">Net Profit</th>
                <th className="text-right py-2 px-2 font-semibold">Win Rate</th>
                <th className="text-right py-2 px-2 font-semibold">PF</th>
                <th className="text-right py-2 px-2 font-semibold">Max DD</th>
                <th className="text-right py-2 px-2 font-semibold">Trades</th>
                <th className="text-right py-2 px-2 font-semibold">Days</th>
              </tr>
            </thead>
            <tbody className="font-mono-num tabular-nums">
              {challengeRecords.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-6 text-center font-sans text-slate-500">
                    No saved challenge records yet. Pass a challenge to Master to record it here.
                  </td>
                </tr>
              ) : (
                challengeRecords.map((rec) => (
                  <tr key={rec.id} className="border-b border-[#1b2434]/70 hover:bg-[#10151f]">
                    <td className="py-2 px-2 font-sans font-semibold text-slate-100 whitespace-nowrap">
                      {rec.name}
                    </td>
                    <td
                      className={`py-2 px-2 font-sans font-bold whitespace-nowrap ${
                        rec.outcome === 'MASTER_PASSED' ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                      }`}
                    >
                      {rec.outcome === 'MASTER_PASSED' ? 'Master Passed' : 'Failed'}
                    </td>
                    <td className="py-2 px-2 text-right text-slate-200">
                      ${rec.size.toLocaleString()}
                    </td>
                    <td className="py-2 px-2 text-slate-300 whitespace-nowrap">
                      {formatUnixTime(rec.completedAtBarTime)}
                    </td>
                    <td className="py-2 px-2 text-right text-slate-100">
                      ${rec.finalEquity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td
                      className={`py-2 px-2 text-right font-bold ${
                        rec.netProfit >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                      }`}
                    >
                      {rec.netProfit >= 0 ? '+' : ''}${rec.netProfit.toFixed(2)} ({rec.returnPct >= 0 ? '+' : ''}{rec.returnPct.toFixed(2)}%)
                    </td>
                    <td className="py-2 px-2 text-right text-slate-200">{rec.winRate.toFixed(1)}%</td>
                    <td className="py-2 px-2 text-right text-slate-200">{rec.profitFactor}</td>
                    <td className="py-2 px-2 text-right text-[#e5404a]">-{rec.maxDDPct.toFixed(2)}%</td>
                    <td className="py-2 px-2 text-right text-slate-200">{rec.tradesCount}</td>
                    <td className="py-2 px-2 text-right text-slate-200">{rec.tradingDays}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
