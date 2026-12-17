import { useState } from 'react';
import {
  ChevronDown,
  FastForward,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  StepForward,
} from 'lucide-react';
import type {
  ChallengeConfig,
  ExecutionSettings,
  OHLCBar,
  OpenPosition,
  ReplayMode,
} from '../types/trading';
import { formatUnixTime } from '../utils/marketData';
import { evaluatePreTradeRiskGate } from '../utils/riskGate';
import { calcRiskSizedUnits } from '../utils/strategies';

const MANUAL_SPEED_OPTIONS = [
  { ms: 700, label: '1x' },
  { ms: 300, label: '3x' },
  { ms: 100, label: '10x' },
  { ms: 30, label: '30x' },
];

const LOT_PRESETS = ['0.01', '0.05', '0.10', '0.25', '0.50', '1.00', '2.00', '5.00'];
const RISK_PRESETS = ['0.25', '0.5', '0.75', '1.0', '1.5', '2.0'];

interface ControlSidebarProps {
  activeChallenge: ChallengeConfig;
  currentEquity: number;
  dayOpenHighWater: number;
  challengePeakEq: number;
  tradingDaysCount: number;
  challengeLocked: boolean;
  masterPassCount: number;
  breachCount: number;
  riskGateBlockedCount: number;
  executionSettings: ExecutionSettings;
  onUpdateExecutionSettings: (patch: Partial<ExecutionSettings>) => void;
  mode: ReplayMode;
  onSwitchMode: (m: ReplayMode) => void;
  isPlaying: boolean;
  onReset: () => void;
  onStepBars: (n: number) => void;
  onTogglePlay: () => void;
  manualSizeMode: 'risk' | 'units';
  onChangeManualSizeMode: (v: 'risk' | 'units') => void;
  tradeUnits: string;
  onChangeTradeUnits: (v: string) => void;
  manualSL: string;
  onChangeManualSL: (v: string) => void;
  manualTP: string;
  onChangeManualTP: (v: string) => void;
  playSpeedManual: number;
  onChangePlaySpeedManual: (ms: number) => void;
  onOpenManualTrade: (side: 'LONG' | 'SHORT') => void;
  onCloseManualTrade: () => void;
  openPosition: OpenPosition | null;
  latestBar: OHLCBar | null;
  multiplier: number;
  unitLabel?: string;
  multiplierTag: string;
  visibleCount: number;
  totalBars: number;
  onOpenChallengesPage: () => void;
}

export function ControlSidebar({
  activeChallenge,
  currentEquity,
  dayOpenHighWater,
  challengePeakEq,
  tradingDaysCount,
  challengeLocked,
  masterPassCount,
  breachCount,
  riskGateBlockedCount,
  executionSettings,
  onUpdateExecutionSettings,
  mode,
  onSwitchMode,
  isPlaying,
  onReset,
  onStepBars,
  onTogglePlay,
  manualSizeMode,
  onChangeManualSizeMode,
  tradeUnits,
  onChangeTradeUnits,
  manualSL,
  onChangeManualSL,
  manualTP,
  onChangeManualTP,
  playSpeedManual,
  onChangePlaySpeedManual,
  onOpenManualTrade,
  onCloseManualTrade,
  openPosition,
  latestBar,
  multiplier,
  unitLabel = 'Lots',
  multiplierTag,
  visibleCount,
  totalBars,
  onOpenChallengesPage,
}: ControlSidebarProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const tPct =
    activeChallenge.currentPhase === 1
      ? activeChallenge.p1Target
      : activeChallenge.currentPhase === 2
      ? activeChallenge.p2Target
      : 0;
  const targetDollars = activeChallenge.size * (tPct / 100);
  const profit = currentEquity - activeChallenge.size;
  const progressPct = targetDollars > 0 ? Math.max(0, Math.min(100, (profit / targetDollars) * 100)) : 100;

  const dailyFloor = dayOpenHighWater - activeChallenge.size * (activeChallenge.dailyLoss / 100);
  const dailyRoom = Math.max(0, currentEquity - dailyFloor);

  let maxFloor = activeChallenge.size * (1 - activeChallenge.maxLoss / 100);
  if (activeChallenge.ddType === 'trailing') {
    maxFloor = Math.min(
      activeChallenge.size,
      Math.max(maxFloor, challengePeakEq - activeChallenge.size * (activeChallenge.maxLoss / 100))
    );
  }
  const maxRoom = Math.max(0, currentEquity - maxFloor);

  const phaseText =
    activeChallenge.status === 'FAILED'
      ? 'Breached'
      : activeChallenge.status === 'FUNDED'
      ? 'Master Funded'
      : activeChallenge.phases === 0
      ? 'Zero Instant'
      : `Phase ${activeChallenge.currentPhase}/${activeChallenge.phases}`;

  const phaseClass =
    activeChallenge.status === 'FAILED'
      ? 'text-[#e5404a]'
      : activeChallenge.status === 'FUNDED'
      ? 'text-[#4fdf8f]'
      : 'text-[#84ceff]';

  const unrealized =
    openPosition && latestBar
      ? (openPosition.side === 'LONG'
          ? latestBar.close - openPosition.entryPrice
          : openPosition.entryPrice - latestBar.close) *
        openPosition.units *
        multiplier
      : 0;

  const parsedTradeVal = parseFloat(tradeUnits) || 1;
  const parsedSL = manualSL ? parseFloat(manualSL) : null;
  const parsedTP = manualTP ? parseFloat(manualTP) : null;
  const estUnits =
    manualSizeMode === 'risk' && latestBar && parsedSL && Math.abs(latestBar.close - parsedSL) > 0
      ? calcRiskSizedUnits(currentEquity, latestBar.close, parsedSL, parsedTradeVal, multiplier)
      : parsedTradeVal;
  const manualGate = latestBar
    ? evaluatePreTradeRiskGate({
        challenge: activeChallenge,
        challengeLocked,
        currentEquity,
        dayOpenHighWater,
        challengePeakEq,
        execution: executionSettings,
        entryPrice: latestBar.close,
        slPrice: parsedSL,
        tpPrice: parsedTP,
        units: estUnits,
        multiplier,
      })
    : null;

  const nudgeSize = (delta: number) => {
    const cur = parseFloat(tradeUnits) || (manualSizeMode === 'risk' ? 0.5 : 0.1);
    const maxVal = manualSizeMode === 'risk' ? 10 : 1000;
    const minVal = manualSizeMode === 'risk' ? 0.05 : 0.01;
    const next = Math.min(maxVal, Math.max(minVal, +(cur + delta).toFixed(2)));
    onChangeTradeUnits(String(next));
  };

  return (
    <aside className="bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col min-w-0">
      <div className="px-3.5 py-2.5 bg-[#10151f] border-b border-[#1b2434] flex items-center justify-between gap-2">
        <span className="font-display text-xs font-bold text-slate-100 truncate">
          {activeChallenge.name} (${(activeChallenge.size / 1000).toFixed(0)}K)
        </span>
        <span className={`text-[11px] font-bold whitespace-nowrap ${phaseClass}`}>
          {phaseText}
        </span>
      </div>

      <div className="p-3 flex flex-col gap-3">
      {/* Challenge HUD */}
      <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-3 flex flex-col gap-2">

        {tPct > 0 && (
          <>
            <div className="flex justify-between text-[11px] text-slate-400 font-mono-num">
              <span>
                Target ({tPct}%): ${profit.toFixed(0)} / ${targetDollars.toFixed(0)}
              </span>
              <span>{progressPct.toFixed(1)}%</span>
            </div>
            <div className="w-full h-2 bg-[#070a11] rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#5d94e8] to-[#4fdf8f] transition-[width] duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </>
        )}

        <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] border-t border-[#1b2434]">
          <div>
            <span className="text-slate-400 block">Daily Left</span>
            <span className="font-mono-num font-bold text-slate-100">${dailyRoom.toFixed(0)}</span>
          </div>
          <div>
            <span className="text-slate-400 block">Max Left</span>
            <span className="font-mono-num font-bold text-slate-100">${maxRoom.toFixed(0)}</span>
          </div>
          <div>
            <span className="text-slate-400 block">Days</span>
            <span className="font-mono-num font-bold text-slate-100">
              {tradingDaysCount}/{activeChallenge.minDays}
            </span>
          </div>
        </div>
      </div>

      {/* Mode Switch Tabs */}
      <div className="grid grid-cols-2 gap-1 bg-[#070a11] p-1 rounded-lg border border-[#2a3547]">
        <button
          type="button"
          onClick={() => onSwitchMode('manual')}
          className={`py-2 rounded-md text-xs font-bold transition-colors cursor-pointer ${
            mode === 'manual' ? 'bg-[#5d94e8] text-[#05080e]' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Bar Replay
        </button>
        <button
          type="button"
          onClick={() => onSwitchMode('auto')}
          className={`py-2 rounded-md text-xs font-bold transition-colors cursor-pointer ${
            mode === 'auto' ? 'bg-[#5d94e8] text-[#05080e]' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Pro Strategy
        </button>
      </div>

      {mode === 'manual' ? (
        <div className="flex flex-col gap-3">
          {/* Terminal Bar Replay Deck */}
          <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between text-[11px] font-mono-num tabular-nums text-slate-400">
              <span className="truncate">
                {latestBar ? formatUnixTime(latestBar.time) : 'Ready'}
              </span>
              <span className="whitespace-nowrap">
                {totalBars > 0 ? `${((visibleCount / totalBars) * 100).toFixed(1)}%` : '0%'}
              </span>
            </div>

            <div className="w-full h-1.5 bg-[#1b2434] rounded-sm overflow-hidden">
              <div
                className="h-full bg-[#5d94e8] transition-[width] duration-150"
                style={{
                  width: `${totalBars > 0 ? Math.min(100, (visibleCount / totalBars) * 100) : 0}%`,
                }}
              />
            </div>

            <div className="grid grid-cols-4 gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={onReset}
                title="Reset replay"
                aria-label="Reset replay"
                className="min-h-[42px] sm:min-h-[36px] rounded-md border border-[#2a3547] bg-[#0b0f18] hover:border-[#5d94e8] text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => onStepBars(1)}
                title="Step forward 1 bar"
                aria-label="Step forward 1 bar"
                className="min-h-[42px] sm:min-h-[36px] rounded-md border border-[#2a3547] bg-[#0b0f18] hover:border-[#5d94e8] text-slate-100 flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <StepForward className="w-3.5 h-3.5" />
                <span className="font-mono-num text-[11px] font-bold">1</span>
              </button>

              <button
                type="button"
                onClick={onTogglePlay}
                title={isPlaying ? 'Pause replay' : 'Play replay'}
                aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
                className={`min-h-[42px] sm:min-h-[36px] rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                  isPlaying
                    ? 'bg-[#dd9138] border-[#f6b76b]/60 text-[#05080e] hover:bg-[#e79d47]'
                    : 'bg-[#5d94e8] border-[#84ceff]/60 text-[#05080e] hover:bg-[#74a6f2]'
                }`}
              >
                {isPlaying ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 fill-current translate-x-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => onStepBars(5)}
                title="Step forward 5 bars"
                aria-label="Step forward 5 bars"
                className="min-h-[42px] sm:min-h-[36px] rounded-md border border-[#2a3547] bg-[#0b0f18] hover:border-[#5d94e8] text-slate-100 flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <FastForward className="w-3.5 h-3.5" />
                <span className="font-mono-num text-[11px] font-bold">5</span>
              </button>
            </div>

            <div
              className="grid grid-cols-4 gap-1 bg-[#0b0f18] border border-[#1b2434] p-1 rounded-md"
              role="group"
              aria-label="Manual replay speed"
            >
              {MANUAL_SPEED_OPTIONS.map((sp) => {
                const active = playSpeedManual === sp.ms;
                return (
                  <button
                    key={sp.ms}
                    type="button"
                    onClick={() => onChangePlaySpeedManual(sp.ms)}
                    className={`min-h-[36px] sm:min-h-[28px] py-1 rounded text-[11px] font-mono-num font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      active ? 'bg-[#5d94e8] text-[#05080e]' : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {sp.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-400">Position Sizing</span>
              <select
                value={manualSizeMode}
                onChange={(e) => onChangeManualSizeMode(e.target.value as 'risk' | 'units')}
                className="min-h-[40px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-2 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
              >
                <option value="risk">Risk % of Equity</option>
                <option value="units">Fixed {unitLabel}</option>
              </select>
            </label>

            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-400">
                {manualSizeMode === 'risk' ? 'Risk %' : `Lot / ${unitLabel}`}
              </span>
              <div className="flex items-stretch min-h-[40px] bg-[#070a11] border border-[#2a3547] focus-within:border-[#5d94e8] rounded-lg overflow-hidden">
                <button
                  type="button"
                  aria-label="Decrease lot or risk size"
                  onClick={() => nudgeSize(manualSizeMode === 'risk' ? -0.25 : -0.01)}
                  className="min-w-[36px] text-sm font-mono-num font-bold text-slate-300 hover:bg-[#10151f] hover:text-[#84ceff] cursor-pointer border-r border-[#1b2434]"
                >
                  -
                </button>
                <input
                  type="number"
                  aria-label={manualSizeMode === 'risk' ? 'Risk percentage' : 'Lot size'}
                  value={tradeUnits}
                  min={manualSizeMode === 'risk' ? 0.05 : 0.01}
                  step={manualSizeMode === 'risk' ? 0.25 : 0.01}
                  onChange={(e) => onChangeTradeUnits(e.target.value)}
                  className="w-full min-w-0 bg-transparent px-2 py-2 text-xs font-mono-num text-center text-slate-100 outline-none"
                />
                <button
                  type="button"
                  aria-label="Increase lot or risk size"
                  onClick={() => nudgeSize(manualSizeMode === 'risk' ? 0.25 : 0.01)}
                  className="min-w-[36px] text-sm font-mono-num font-bold text-slate-300 hover:bg-[#10151f] hover:text-[#84ceff] cursor-pointer border-l border-[#1b2434]"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          {/* Quick Lot / Risk Presets + Exposure */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[10.5px] font-mono-num">
              <span className="text-slate-400">
                {manualSizeMode === 'units' ? 'Quick Lot Presets' : 'Quick Risk %'}
              </span>
              <span className="text-[#84ceff] font-semibold">
                {estUnits.toFixed(2)} {unitLabel} · ${(estUnits * multiplier).toFixed(2)}/pt
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {(manualSizeMode === 'units' ? LOT_PRESETS : RISK_PRESETS).map((preset) => {
                const isSelected = Math.abs(parseFloat(tradeUnits) - parseFloat(preset)) < 0.001;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onChangeTradeUnits(preset)}
                    className={`min-h-[32px] py-1 rounded-md text-[10.5px] font-mono-num font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                      isSelected
                        ? 'bg-[#5d94e8]/20 border-[#5d94e8] text-[#84ceff]'
                        : 'bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-slate-100 hover:border-[#2a3547]'
                    }`}
                  >
                    {manualSizeMode === 'risk' ? `${preset}%` : preset}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-400">Stop Loss (Price)</span>
              <input
                type="number"
                value={manualSL}
                placeholder={manualSizeMode === 'risk' ? 'Required' : 'Optional'}
                step="any"
                onChange={(e) => onChangeManualSL(e.target.value)}
                className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-2 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-400">Take Profit (Price)</span>
              <input
                type="number"
                value={manualTP}
                placeholder="Optional"
                step="any"
                onChange={(e) => onChangeManualTP(e.target.value)}
                className="bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-2 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
              />
            </label>
          </div>

          <div className="pt-1 border-t border-[#1b2434]">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="w-full flex items-center justify-between gap-2 py-1.5 px-2 rounded-lg text-[11px] font-semibold text-slate-300 hover:bg-[#10151f] hover:text-white cursor-pointer transition-colors"
            >
              <span className="inline-flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#5d94e8]" />
                <span>Advanced Settings</span>
                <span className="text-[10px] font-mono-num text-slate-400 font-normal">
                  (${executionSettings.commissionPerUnit.toFixed(2)}/u · {executionSettings.slippagePts}pt)
                </span>
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                  showAdvanced ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showAdvanced && (
              <div className="mt-2 flex flex-col gap-2.5 bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                <div className="grid grid-cols-3 gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] font-semibold text-slate-400">Comm ($/u)</span>
                    <input
                      type="number"
                      value={executionSettings.commissionPerUnit}
                      min={0}
                      step={0.5}
                      onChange={(e) =>
                        onUpdateExecutionSettings({
                          commissionPerUnit: Math.max(0, parseFloat(e.target.value) || 0),
                        })
                      }
                      className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] font-semibold text-slate-400">Slip (pts)</span>
                    <input
                      type="number"
                      value={executionSettings.slippagePts}
                      min={0}
                      step={0.05}
                      onChange={(e) =>
                        onUpdateExecutionSettings({
                          slippagePts: Math.max(0, parseFloat(e.target.value) || 0),
                        })
                      }
                      className="bg-[#0b0f18] border border-[#2a3547] rounded-lg px-2 py-1.5 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] font-semibold text-slate-400">Risk Gate</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateExecutionSettings({ riskGateEnabled: !executionSettings.riskGateEnabled })
                      }
                      className={`rounded-lg px-2 py-1.5 text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                        executionSettings.riskGateEnabled
                          ? 'bg-[#4fdf8f]/15 border-[#4fdf8f]/45 text-[#4fdf8f]'
                          : 'bg-[#0b0f18] border-[#2a3547] text-slate-400'
                      }`}
                    >
                      {executionSettings.riskGateEnabled ? 'Active' : 'Off'}
                    </button>
                  </label>
                </div>

                {manualGate && (
                  <div className="pt-2 border-t border-[#1b2434] flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="flex items-center gap-1.5 font-semibold text-slate-300">
                        {manualGate.allowed ? (
                          <ShieldCheck className="w-3.5 h-3.5 text-[#4fdf8f] shrink-0" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5 text-[#dd9138] shrink-0" />
                        )}
                        Pre-Trade Risk Gate
                      </span>
                      <span
                        className={`font-mono-num font-bold ${
                          manualGate.allowed ? 'text-[#4fdf8f]' : 'text-[#dd9138]'
                        }`}
                      >
                        {manualGate.allowed ? 'PASS' : 'BLOCKED'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-mono-num text-slate-400">
                      <span>
                        Size: <strong className="text-slate-200">{estUnits} {unitLabel}</strong>
                      </span>
                      <span>
                        Est Risk:{' '}
                        <strong className="text-slate-200">
                          ${manualGate.estRiskDollars.toFixed(0)} ({manualGate.estRiskPct.toFixed(2)}%)
                        </strong>
                      </span>
                      {manualGate.checks.slice(1, 4).map((c) => (
                        <span
                          key={c.label}
                          className={c.passed ? 'text-[#4fdf8f]/90' : 'text-[#e5404a] font-semibold'}
                        >
                          {c.label}: {c.detail}
                        </span>
                      ))}
                    </div>
                    {!manualGate.allowed && manualGate.blockReason && (
                      <p className="text-[11px] text-[#dd9138] font-medium">{manualGate.blockReason}</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <button
              type="button"
              disabled={!!openPosition || challengeLocked}
              onClick={() => onOpenManualTrade('LONG')}
              className="min-h-[44px] py-2.5 rounded-lg text-xs font-bold bg-[#4fdf8f] text-[#05080e] hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap transition-all"
            >
              Buy / Long
            </button>
            <button
              type="button"
              disabled={!!openPosition || challengeLocked}
              onClick={() => onOpenManualTrade('SHORT')}
              className="min-h-[44px] py-2.5 rounded-lg text-xs font-bold bg-[#e5404a] text-white hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap transition-all"
            >
              Sell / Short
            </button>
          </div>

          <button
            type="button"
            disabled={!openPosition}
            onClick={onCloseManualTrade}
            className="min-h-[40px] py-2 rounded-lg text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            Close Open Position
          </button>

          {openPosition && (
            <div className="bg-[#070a11] border border-[#5d94e8]/50 rounded-lg px-3 py-2 text-xs font-mono-num flex items-center justify-between gap-2">
              <span className="text-slate-200 font-semibold">
                {openPosition.side} {openPosition.units} @ {openPosition.entryPrice}
              </span>
              <span className={`font-bold ${unrealized >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'}`}>
                {unrealized >= 0 ? '+' : ''}${unrealized.toFixed(2)}
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 text-xs">
          <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5 flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Accounts Passed / Breached</span>
              <span className="font-mono-num font-bold">
                <span className="text-[#4fdf8f]">{masterPassCount}P</span>
                <span className="text-slate-500"> / </span>
                <span className="text-[#e5404a]">{breachCount}B</span>
                {masterPassCount + breachCount > 0 && (
                  <span className="text-slate-300 font-semibold">
                    {' '}
                    ({((masterPassCount / (masterPassCount + breachCount)) * 100).toFixed(0)}%)
                  </span>
                )}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Risk Gate Blocked</span>
              <span
                className={`font-mono-num font-bold ${
                  riskGateBlockedCount > 0 ? 'text-[#dd9138]' : 'text-slate-300'
                }`}
              >
                {riskGateBlockedCount}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Execution Costs</span>
              <span className="font-mono-num text-slate-200">
                ${executionSettings.commissionPerUnit.toFixed(2)}/u · {executionSettings.slippagePts}pt
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Risk Guardrail</span>
              <span
                className={`font-mono-num font-semibold ${
                  executionSettings.riskGateEnabled ? 'text-[#4fdf8f]' : 'text-slate-400'
                }`}
              >
                {executionSettings.riskGateEnabled
                  ? `Active (<= ${executionSettings.maxRiskPctGate}%)`
                  : 'Off'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Open Position</span>
              <span className="font-mono-num font-semibold text-slate-200">
                {openPosition ? `${openPosition.side} ${openPosition.units}` : 'Flat'}
              </span>
            </div>
            {openPosition && (
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Unrealized PnL</span>
                <span className={`font-mono-num font-bold ${unrealized >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'}`}>
                  {unrealized >= 0 ? '+' : ''}${unrealized.toFixed(2)}
                </span>
              </div>
            )}
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Strategy rules, fixed lot / risk sizing, and the bar player sit directly under the chart. Completed passes and breaches record automatically.
          </p>

          <button
            type="button"
            onClick={onOpenChallengesPage}
            className="py-2 px-3 rounded-lg text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] cursor-pointer transition-colors"
          >
            View Challenge Records ({masterPassCount}P · {breachCount}B) →
          </button>
        </div>
      )}

      <div className="text-[11px] text-slate-400 font-mono-num flex justify-between pt-1.5 border-t border-[#1b2434]">
        <span>
          Bar: {visibleCount.toLocaleString()} / {totalBars.toLocaleString()}
        </span>
        <span>{multiplierTag}</span>
      </div>
      </div>
    </aside>
  );
}
