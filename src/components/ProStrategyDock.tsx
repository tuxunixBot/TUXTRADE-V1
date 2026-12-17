import { useState } from 'react';
import {
  BookmarkPlus,
  ChevronDown,
  FastForward,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  StepForward,
  Trophy,
  Zap,
} from 'lucide-react';
import type {
  ChallengeConfig,
  ExecutionSettings,
  StrategyId,
  StrategyParams,
  TradeDirectionFilter,
} from '../types/trading';
import { formatUnixTime } from '../utils/marketData';
import { STRATEGY_DESCRIPTIONS } from '../utils/strategies';
import { getChallengeAdjustedPreset } from '../utils/strategyPresets';
import type { SavedWinningSetup } from '../utils/winningVault';

interface ProStrategyDockProps {
  strategyParams: StrategyParams;
  onUpdateStrategyParams: (patch: Partial<StrategyParams>) => void;
  executionSettings: ExecutionSettings;
  onUpdateExecutionSettings: (patch: Partial<ExecutionSettings>) => void;
  isPlaying: boolean;
  isInstantRunning: boolean;
  onReset: () => void;
  onStepBars: (n: number) => void;
  onTogglePlay: () => void;
  onInstantRun: () => void;
  onResumeRun?: () => void;
  canResume?: boolean;
  onStopInstantRun: () => void;
  playSpeedAuto: number;
  onChangePlaySpeedAuto: (ms: number) => void;
  autoRestartMaster: boolean;
  onToggleAutoRestartMaster: (v: boolean) => void;
  autoRestartBreach: boolean;
  onToggleAutoRestartBreach: (v: boolean) => void;
  autoApplyPreset: boolean;
  onToggleAutoApplyPreset: (v: boolean) => void;
  onApplyBestPreset: (strategyId?: StrategyId) => void;
  activeChallenge: ChallengeConfig;
  visibleCount: number;
  totalBars: number;
  masterPassCount: number;
  breachCount: number;
  riskGateBlockedCount: number;
  latestBarTime?: number | null;
  winningVault?: SavedWinningSetup[];
  multiplier?: number;
  unitLabel?: string;
  onRestoreWinningSetup?: (setup: SavedWinningSetup) => void;
  onSaveCurrentSetup?: () => void;
}

const AUTO_SPEED_OPTIONS = [
  { ms: 250, label: '1x' },
  { ms: 60, label: '15x' },
  { ms: 16, label: '60x' },
];

const LOT_PRESETS = [0.01, 0.05, 0.1, 0.25, 0.5, 1.0, 2.0, 5.0];
const RISK_PRESETS = [0.25, 0.5, 0.75, 1.0, 1.5];

export function ProStrategyDock({
  strategyParams,
  onUpdateStrategyParams,
  executionSettings,
  onUpdateExecutionSettings,
  isPlaying,
  isInstantRunning,
  onReset,
  onStepBars,
  onTogglePlay,
  onInstantRun,
  onResumeRun,
  canResume = false,
  onStopInstantRun,
  playSpeedAuto,
  onChangePlaySpeedAuto,
  autoRestartMaster,
  onToggleAutoRestartMaster,
  autoRestartBreach,
  onToggleAutoRestartBreach,
  autoApplyPreset,
  onToggleAutoApplyPreset,
  onApplyBestPreset,
  activeChallenge,
  visibleCount,
  totalBars,
  masterPassCount,
  breachCount,
  riskGateBlockedCount,
  latestBarTime,
  winningVault = [],
  multiplier = 100,
  unitLabel = 'Lots',
  onRestoreWinningSetup,
  onSaveCurrentSetup,
}: ProStrategyDockProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const stratMeta = STRATEGY_DESCRIPTIONS[strategyParams.strategy];
  const recommended = getChallengeAdjustedPreset(strategyParams.strategy, activeChallenge);
  const progressPct = totalBars > 0 ? Math.min(100, Math.max(0, (visibleCount / totalBars) * 100)) : 0;
  const completedAccounts = masterPassCount + breachCount;
  const accountPassRate = completedAccounts > 0 ? (masterPassCount / completedAccounts) * 100 : 0;
  const sizingMode = strategyParams.sizingMode === 'lots' ? 'lots' : 'risk';
  const fixedLots = Math.max(0.01, Math.min(1000, Number(strategyParams.fixedLots ?? 1.0) || 1.0));

  const nudgeLots = (delta: number) => {
    const next = Math.min(1000, Math.max(0.01, +(fixedLots + delta).toFixed(2)));
    onUpdateStrategyParams({ fixedLots: next });
  };

  return (
    <section className="bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col min-w-0">
      <div className="px-4 py-2.5 bg-[#10151f] border-b border-[#1b2434] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <h3 className="font-display font-bold text-slate-100 whitespace-nowrap">
            Strategy Bar Player &amp; Automation
          </h3>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="text-[#84ceff] font-mono-num whitespace-nowrap">
            {latestBarTime ? formatUnixTime(latestBarTime) : 'Ready'}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-mono-num text-slate-400 flex-wrap">
          {(masterPassCount > 0 || breachCount > 0) && (
            <>
              <span className="text-[#4fdf8f] font-bold whitespace-nowrap">
                Passed: {masterPassCount}
              </span>
              <span className="text-[#e5404a] font-bold whitespace-nowrap">
                Breached: {breachCount}
              </span>
              <span className="text-slate-300 font-semibold whitespace-nowrap">
                ({accountPassRate.toFixed(0)}%)
              </span>
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
            </>
          )}
          {riskGateBlockedCount > 0 && (
            <>
              <span className="text-[#dd9138] font-semibold whitespace-nowrap">
                Gate Blocked: {riskGateBlockedCount}
              </span>
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
            </>
          )}
          <span className="whitespace-nowrap">
            {visibleCount.toLocaleString()} / {totalBars.toLocaleString()} ({progressPct.toFixed(1)}%)
          </span>
        </div>
      </div>

      <div className="p-4 flex flex-col gap-4">
      {/* Terminal Replay Toolbar */}
      <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-3.5 py-3 flex flex-col gap-2.5">
        <div
          role="progressbar"
          aria-valuenow={Math.round(progressPct)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Backtest bar progress"
          className="relative w-full h-1.5 bg-[#1b2434] rounded-sm overflow-hidden"
        >
          <div
            className="h-full bg-[#5d94e8] transition-[width] duration-150"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
          {/* Transport Cluster */}
          <div className="grid grid-cols-4 sm:flex items-center gap-1.5">
            <button
              type="button"
              disabled={isInstantRunning}
              onClick={onReset}
              title="Reset to start"
              aria-label="Reset replay to start"
              className="min-h-[44px] sm:min-h-[36px] sm:px-3 rounded-md border border-[#2a3547] bg-[#0b0f18] hover:border-[#5d94e8] text-slate-200 flex items-center justify-center transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              disabled={isInstantRunning}
              onClick={() => onStepBars(1)}
              title="Step forward 1 bar"
              aria-label="Step forward 1 bar"
              className="min-h-[44px] sm:min-h-[36px] sm:px-3 rounded-md border border-[#2a3547] bg-[#0b0f18] hover:border-[#5d94e8] text-slate-100 flex items-center justify-center gap-1 transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0 whitespace-nowrap"
            >
              <StepForward className="w-3.5 h-3.5" />
              <span className="font-mono-num text-[11px] font-bold">1</span>
            </button>

            <button
              type="button"
              disabled={isInstantRunning}
              onClick={onTogglePlay}
              title={isPlaying ? 'Pause replay' : 'Play replay'}
              aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
              className={`min-h-[44px] sm:min-h-[36px] sm:px-4 rounded-md border flex items-center justify-center gap-1.5 text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0 whitespace-nowrap ${
                isPlaying
                  ? 'bg-[#dd9138] border-[#f6b76b]/60 text-[#05080e] hover:bg-[#e79d47]'
                  : 'bg-[#5d94e8] border-[#84ceff]/60 text-[#05080e] hover:bg-[#74a6f2]'
              }`}
            >
              {isPlaying ? (
                <>
                  <Pause className="w-4 h-4 fill-current" />
                  <span className="hidden sm:inline">Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  <span className="hidden sm:inline">Play</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isInstantRunning}
              onClick={() => onStepBars(10)}
              title="Step forward 10 bars"
              aria-label="Step forward 10 bars"
              className="min-h-[44px] sm:min-h-[36px] sm:px-3 rounded-md border border-[#2a3547] bg-[#0b0f18] hover:border-[#5d94e8] text-slate-100 flex items-center justify-center gap-1 transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0 whitespace-nowrap"
            >
              <FastForward className="w-3.5 h-3.5" />
              <span className="font-mono-num text-[11px] font-bold">10</span>
            </button>
          </div>

          {/* Speed Selector + Full Backtest Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div
              className="grid grid-cols-3 sm:flex items-center gap-1 bg-[#0b0f18] border border-[#1b2434] p-1 rounded-md"
              role="group"
              aria-label="Playback speed"
            >
              {AUTO_SPEED_OPTIONS.map((sp) => {
                const active = playSpeedAuto === sp.ms;
                return (
                  <button
                    key={sp.ms}
                    type="button"
                    onClick={() => onChangePlaySpeedAuto(sp.ms)}
                    className={`min-h-[38px] sm:min-h-[28px] px-2.5 py-1 rounded text-[11px] font-mono-num font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#5d94e8] text-[#05080e]'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {sp.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 sm:flex items-center gap-1.5 shrink-0">
              {isInstantRunning ? (
                <button
                  type="button"
                  onClick={onStopInstantRun}
                  className="col-span-2 min-h-[44px] sm:min-h-[36px] px-4 rounded-md border border-[#ff7078]/60 flex items-center justify-center gap-1.5 text-xs font-bold bg-[#e5404a] text-white hover:bg-[#ef525b] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop Run</span>
                </button>
              ) : canResume && onResumeRun ? (
                <>
                  <button
                    type="button"
                    onClick={onResumeRun}
                    className="min-h-[44px] sm:min-h-[36px] px-3.5 rounded-md border border-[#7ff5b2]/60 flex items-center justify-center gap-1.5 text-xs font-bold bg-[#4fdf8f] text-[#05080e] hover:bg-[#64eba0] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Zap className="w-3.5 h-3.5 fill-current" />
                    <span>Resume Run</span>
                  </button>
                  <button
                    type="button"
                    onClick={onInstantRun}
                    title="Restart full backtest from bar 1"
                    className="min-h-[44px] sm:min-h-[36px] px-3 rounded-md border border-[#2a3547] bg-[#0b0f18] text-xs font-semibold text-slate-200 hover:border-[#5d94e8] flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <span>Restart</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onInstantRun}
                  className="col-span-2 min-h-[44px] sm:min-h-[36px] px-4 rounded-md border border-[#5d94e8]/60 bg-[#5d94e8]/18 text-[#84ceff] hover:bg-[#5d94e8] hover:text-[#05080e] flex items-center justify-center gap-1.5 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Zap className="w-3.5 h-3.5 fill-current" />
                  <span>Full Backtest</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Strategy Settings + Risk Rules Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Left: Strategy + Parameters */}
        <div className="flex flex-col gap-2">
          {/* Quick Access to Saved Winning Setups */}
          <div className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-2 flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#4fdf8f]">
                <Trophy className="w-3.5 h-3.5" />
                Saved Winning Setups ({winningVault.length})
              </span>
              {onSaveCurrentSetup && (
                <button
                  type="button"
                  onClick={onSaveCurrentSetup}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-semibold bg-[#10151f] border border-[#4fdf8f]/45 text-[#4fdf8f] hover:bg-[#4fdf8f]/15 cursor-pointer whitespace-nowrap"
                >
                  <BookmarkPlus className="w-3 h-3" />
                  Save Current
                </button>
              )}
            </div>
            {winningVault.length > 0 && onRestoreWinningSetup ? (
              <select
                aria-label="Load a saved winning setup"
                value=""
                onChange={(e) => {
                  const chosen = winningVault.find((item) => item.id === e.target.value);
                  if (chosen) onRestoreWinningSetup(chosen);
                }}
                className="bg-[#0b0f18] border border-[#2a3547] rounded-md px-2 py-1.5 text-[11.5px] text-slate-100 outline-none focus:border-[#4fdf8f] cursor-pointer"
              >
                <option value="">Quick-load a winning strategy &amp; settings...</option>
                {winningVault.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.pinned ? '★ ' : ''}
                    {item.name} — {item.wins}W/{item.trades} ({item.winRatePct.toFixed(0)}% WR ·{' '}
                    {item.netPnlDollars >= 0 ? '+' : ''}${item.netPnlDollars.toFixed(0)})
                  </option>
                ))}
              </select>
            ) : (
              <p className="text-[10.5px] text-slate-400">
                Click Save Current above to save a strategy &amp; settings manually.
              </p>
            )}
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-slate-400">
              Institutional / Price-Action Strategy
            </span>
            <select
              value={strategyParams.strategy}
              onChange={(e) => {
                const nextStrat = e.target.value as StrategyId;
                if (autoApplyPreset) {
                  onApplyBestPreset(nextStrat);
                } else {
                  onUpdateStrategyParams({ strategy: nextStrat });
                }
              }}
              className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
            >
              <option value="mss_retest">MSS Retest + Rejection (Sweep + Pullback Pin)</option>
              <option value="mss_momentum">MSS Immediate Momentum Close (Next-Bar Break)</option>
              <option value="ict">ICT 2022 Model (Sweep + MSS + FVG)</option>
              <option value="crt">CRT (HTF Sweep + Close Inside + Vol)</option>
              <option value="sr">Support &amp; Resistance (Pivot + Candle + Vol)</option>
              <option value="session">London / NY Breakout (Close + Vol + Trend)</option>
            </select>
          </label>

          <div className="bg-[#5d94e8]/10 border border-[#5d94e8]/30 rounded-lg px-2.5 py-2 text-[11.5px] text-slate-300 leading-relaxed">
            <strong className="text-slate-100 block mb-0.5">{stratMeta?.title}</strong>
            {stratMeta?.summary}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-400">Min R:R Filter</span>
              <input
                type="number"
                min={1.0}
                step={0.2}
                value={strategyParams.minRR}
                onChange={(e) => onUpdateStrategyParams({ minRR: Number(e.target.value) || 2 })}
                className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-400">Trade Direction</span>
              <select
                value={strategyParams.direction}
                onChange={(e) =>
                  onUpdateStrategyParams({ direction: e.target.value as TradeDirectionFilter })
                }
                className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
              >
                <option value="both">Both (Long &amp; Short)</option>
                <option value="long">Long Only</option>
                <option value="short">Short Only</option>
              </select>
            </label>
          </div>
        </div>

        {/* Right: Essential Sizing + Break-Even */}
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-400">Position Sizing</span>
              <select
                value={sizingMode}
                onChange={(e) =>
                  onUpdateStrategyParams({
                    sizingMode: e.target.value as 'risk' | 'lots',
                    fixedLots,
                  })
                }
                className="min-h-[40px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
              >
                <option value="risk">Risk % of Equity</option>
                <option value="lots">Fixed {unitLabel}</option>
              </select>
            </label>

            {sizingMode === 'lots' ? (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-400">Lot Size ({unitLabel})</span>
                  <span className="font-mono-num text-[10px] text-[#84ceff]">
                    ${(fixedLots * multiplier).toFixed(2)}/pt
                  </span>
                </div>
                <div className="flex items-stretch min-h-[40px] bg-[#070a11] border border-[#2a3547] focus-within:border-[#5d94e8] rounded-lg overflow-hidden">
                  <button
                    type="button"
                    aria-label="Decrease auto lot size"
                    onClick={() => nudgeLots(-0.01)}
                    className="min-w-[36px] text-sm font-mono-num font-bold text-slate-300 hover:bg-[#10151f] hover:text-[#84ceff] cursor-pointer border-r border-[#1b2434]"
                  >
                    -
                  </button>
                  <input
                    type="number"
                    aria-label="Strategy fixed lot size"
                    min={0.01}
                    max={1000}
                    step={0.01}
                    value={fixedLots}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      onUpdateStrategyParams({
                        sizingMode: 'lots',
                        fixedLots: Number.isFinite(val)
                          ? Math.min(1000, Math.max(0.01, +val.toFixed(2)))
                          : 0.01,
                      });
                    }}
                    className="w-full min-w-0 bg-transparent px-2 py-1.5 text-xs font-mono-num text-center text-slate-100 outline-none"
                  />
                  <button
                    type="button"
                    aria-label="Increase auto lot size"
                    onClick={() => nudgeLots(0.01)}
                    className="min-w-[36px] text-sm font-mono-num font-bold text-slate-300 hover:bg-[#10151f] hover:text-[#84ceff] cursor-pointer border-l border-[#1b2434]"
                  >
                    +
                  </button>
                </div>
              </div>
            ) : (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Risk per Trade (%)</span>
                <input
                  type="number"
                  min={0.05}
                  max={5}
                  step={0.05}
                  value={strategyParams.riskPct}
                  onChange={(e) =>
                    onUpdateStrategyParams({ riskPct: Number(e.target.value) || 0.1 })
                  }
                  className="min-h-[40px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
            )}
          </div>

          {sizingMode === 'lots' ? (
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1">
              {LOT_PRESETS.map((preset) => {
                const active = Math.abs(fixedLots - preset) < 0.001;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onUpdateStrategyParams({ sizingMode: 'lots', fixedLots: preset })}
                    className={`min-h-[32px] py-1 rounded-md text-[10.5px] font-mono-num font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#5d94e8]/20 border-[#5d94e8] text-[#84ceff]'
                        : 'bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-slate-100 hover:border-[#2a3547]'
                    }`}
                  >
                    {preset.toFixed(2)}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-5 gap-1">
              {RISK_PRESETS.map((preset) => {
                const active = Math.abs(strategyParams.riskPct - preset) < 0.01;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onUpdateStrategyParams({ sizingMode: 'risk', riskPct: preset })}
                    className={`min-h-[32px] py-1 rounded-md text-[10.5px] font-mono-num font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#5d94e8]/20 border-[#5d94e8] text-[#84ceff]'
                        : 'bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-slate-100 hover:border-[#2a3547]'
                    }`}
                  >
                    {preset}%
                  </button>
                );
              })}
            </div>
          )}

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-slate-400">Auto Break-Even</span>
            <select
              value={strategyParams.autoBE ? '1' : '0'}
              onChange={(e) => onUpdateStrategyParams({ autoBE: e.target.value === '1' })}
              className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
            >
              <option value="1">Move SL to BE @ 1R</option>
              <option value="0">Off</option>
            </select>
          </label>
        </div>
      </div>

      {/* Collapsible Advanced Strategy & Execution Settings */}
      <div className="border-t border-[#1b2434] pt-2.5">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          aria-expanded={showAdvanced}
          className="w-full flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg text-xs font-semibold text-slate-300 bg-[#070a11] border border-[#1b2434] hover:border-[#2a3547] hover:text-white cursor-pointer transition-colors"
        >
          <span className="inline-flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#5d94e8]" />
            <span>Advanced Settings</span>
            <span className="text-[10.5px] font-mono-num text-slate-400 font-normal">
              (Guards · Sub-Params · Comm/Slip · Prop Automation)
            </span>
          </span>
          <ChevronDown
            className={`w-4 h-4 text-slate-400 transition-transform ${
              showAdvanced ? 'rotate-180' : ''
            }`}
          />
        </button>

        {showAdvanced && (
          <div className="mt-3 bg-[#070a11] border border-[#1b2434] rounded-xl p-3 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1b2434]">
              <div className="text-[11px] leading-snug text-slate-400">
                <span className="text-[#84ceff] font-semibold">{recommended.label}: </span>
                <span className="font-mono-num text-[10.5px] text-slate-200">
                  {sizingMode === 'lots'
                    ? `Fixed ${fixedLots.toFixed(2)} ${unitLabel}`
                    : `Risk ${recommended.strategyPatch.riskPct}%`}{' '}
                  · R:R {recommended.strategyPatch.minRR} · BE{' '}
                  {recommended.strategyPatch.autoBE ? '1R' : 'Off'} · Max{' '}
                  {recommended.strategyPatch.maxDayTrades}/d
                </span>
                <p className="text-[10.5px] text-slate-400 mt-0.5">{recommended.rationale}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onToggleAutoApplyPreset(!autoApplyPreset)}
                  className={`px-2 py-1 rounded-md text-[10.5px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                    autoApplyPreset
                      ? 'bg-[#4fdf8f]/15 border-[#4fdf8f]/45 text-[#4fdf8f]'
                      : 'bg-[#0b0f18] border-[#1b2434] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Auto-Fit: {autoApplyPreset ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() => onApplyBestPreset(strategyParams.strategy)}
                  className="px-2.5 py-1 rounded-md text-[10.5px] font-bold bg-[#5d94e8]/15 border border-[#5d94e8]/45 text-[#84ceff] hover:bg-[#5d94e8]/25 transition-colors cursor-pointer flex items-center gap-1 whitespace-nowrap"
                >
                  <Sparkles className="w-3 h-3 shrink-0" />
                  <span>Apply Best</span>
                </button>
              </div>
            </div>

            {strategyParams.strategy === 'ict' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-400">Swing Lookback</span>
                  <input
                    type="number"
                    min={8}
                    value={strategyParams.ictLookback}
                    onChange={(e) =>
                      onUpdateStrategyParams({ ictLookback: Number(e.target.value) || 24 })
                    }
                    className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-400">Killzone Filter</span>
                  <select
                    value={strategyParams.ictKillzone ? '1' : '0'}
                    onChange={(e) =>
                      onUpdateStrategyParams({ ictKillzone: e.target.value === '1' })
                    }
                    className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                  >
                    <option value="1">London/NY Only</option>
                    <option value="0">24 Hours</option>
                  </select>
                </label>
              </div>
            )}

            {strategyParams.strategy === 'crt' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-400">CRT Range</span>
                  <select
                    value={strategyParams.crtMode}
                    onChange={(e) =>
                      onUpdateStrategyParams({ crtMode: e.target.value as 'htf' | 'bars' })
                    }
                    className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                  >
                    <option value="htf">Auto HTF Candle</option>
                    <option value="bars">Fixed N-Bars</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-400">Bars (if Fixed)</span>
                  <input
                    type="number"
                    min={6}
                    value={strategyParams.crtBars}
                    onChange={(e) =>
                      onUpdateStrategyParams({ crtBars: Number(e.target.value) || 24 })
                    }
                    className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                  />
                </label>
              </div>
            )}

            {strategyParams.strategy === 'sr' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-400">Pivot Strength</span>
                  <input
                    type="number"
                    min={3}
                    value={strategyParams.srPivot}
                    onChange={(e) =>
                      onUpdateStrategyParams({ srPivot: Number(e.target.value) || 7 })
                    }
                    className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-400">Zone Tol (%)</span>
                  <input
                    type="number"
                    min={0.02}
                    step={0.05}
                    value={strategyParams.srTol}
                    onChange={(e) =>
                      onUpdateStrategyParams({ srTol: Number(e.target.value) || 0.18 })
                    }
                    className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                  />
                </label>
              </div>
            )}

            {(strategyParams.strategy === 'mss_retest' ||
              strategyParams.strategy === 'mss_momentum') && (
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-slate-400">Swing Lookback</span>
                  <input
                    type="number"
                    min={8}
                    max={50}
                    value={strategyParams.mssLookback}
                    onChange={(e) =>
                      onUpdateStrategyParams({ mssLookback: Number(e.target.value) || 18 })
                    }
                    className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                  />
                </label>
                {strategyParams.strategy === 'mss_retest' ? (
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] font-semibold text-slate-400">Retest Window (Bars)</span>
                    <input
                      type="number"
                      min={3}
                      max={24}
                      value={strategyParams.mssConfirmBars}
                      onChange={(e) =>
                        onUpdateStrategyParams({ mssConfirmBars: Number(e.target.value) || 8 })
                      }
                      className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                    />
                  </label>
                ) : (
                  <div className="flex flex-col gap-1 justify-end">
                    <span className="text-[11px] font-semibold text-slate-400">Confirm Window</span>
                    <div className="bg-[#0b0f18] border border-[#1b2434] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-300">
                      Next 1–2 Bars
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onUpdateStrategyParams({ htfBiasFilter: !strategyParams.htfBiasFilter })
                }
                className={`px-2 py-1.5 rounded-lg text-[10.5px] font-semibold border transition-colors cursor-pointer whitespace-nowrap truncate ${
                  strategyParams.htfBiasFilter
                    ? 'bg-[#5d94e8]/15 border-[#5d94e8]/50 text-[#84ceff]'
                    : 'bg-[#0b0f18] border-[#1b2434] text-slate-400 hover:text-slate-200'
                }`}
              >
                HTF Bias: {strategyParams.htfBiasFilter ? 'On' : 'Off'}
              </button>
              <button
                type="button"
                onClick={() => onUpdateStrategyParams({ partialTP: !strategyParams.partialTP })}
                className={`px-2 py-1.5 rounded-lg text-[10.5px] font-semibold border transition-colors cursor-pointer whitespace-nowrap truncate ${
                  strategyParams.partialTP
                    ? 'bg-[#4fdf8f]/15 border-[#4fdf8f]/50 text-[#4fdf8f]'
                    : 'bg-[#0b0f18] border-[#1b2434] text-slate-400 hover:text-slate-200'
                }`}
              >
                50% @1.5R: {strategyParams.partialTP ? 'On' : 'Off'}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateStrategyParams({ atrRegimeGuard: !strategyParams.atrRegimeGuard })
                }
                className={`px-2 py-1.5 rounded-lg text-[10.5px] font-semibold border transition-colors cursor-pointer whitespace-nowrap truncate ${
                  strategyParams.atrRegimeGuard
                    ? 'bg-[#dd9138]/15 border-[#dd9138]/50 text-[#dd9138]'
                    : 'bg-[#0b0f18] border-[#1b2434] text-slate-400 hover:text-slate-200'
                }`}
              >
                ATR Guard: {strategyParams.atrRegimeGuard ? 'On' : 'Off'}
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Max Trades / Day</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={strategyParams.maxDayTrades}
                  onChange={(e) =>
                    onUpdateStrategyParams({ maxDayTrades: Number(e.target.value) || 3 })
                  }
                  className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">On Pass to Master</span>
                <select
                  value={autoRestartMaster ? '1' : '0'}
                  onChange={(e) => onToggleAutoRestartMaster(e.target.value === '1')}
                  className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                >
                  <option value="1">Save &amp; Auto-Start New</option>
                  <option value="0">Stop at Master</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">On Account Breach</span>
                <select
                  value={autoRestartBreach ? '1' : '0'}
                  onChange={(e) => onToggleAutoRestartBreach(e.target.value === '1')}
                  className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                >
                  <option value="1">Save &amp; Auto-Start New</option>
                  <option value="0">Stop on Breach</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Commission ($/u)</span>
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  value={executionSettings.commissionPerUnit}
                  onChange={(e) =>
                    onUpdateExecutionSettings({
                      commissionPerUnit: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Slippage (pts)</span>
                <input
                  type="number"
                  min={0}
                  step={0.05}
                  value={executionSettings.slippagePts}
                  onChange={(e) =>
                    onUpdateExecutionSettings({
                      slippagePts: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Risk Gate Cap (%)</span>
                <div className="grid grid-cols-2 gap-1">
                  <select
                    aria-label="Pre-Trade Risk Gate"
                    value={executionSettings.riskGateEnabled ? '1' : '0'}
                    onChange={(e) =>
                      onUpdateExecutionSettings({ riskGateEnabled: e.target.value === '1' })
                    }
                    className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-1.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                  >
                    <option value="1">On</option>
                    <option value="0">Off</option>
                  </select>
                  <input
                    type="number"
                    aria-label="Max Risk Cap (%)"
                    min={0.1}
                    max={10}
                    step={0.25}
                    value={executionSettings.maxRiskPctGate}
                    onChange={(e) =>
                      onUpdateExecutionSettings({
                        maxRiskPctGate: Math.max(0.1, Number(e.target.value) || 2.0),
                      })
                    }
                    className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                  />
                </div>
              </label>
            </div>
          </div>
        )}
      </div>
      </div>
    </section>
  );
}
