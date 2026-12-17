import { BookmarkPlus, Play, Star, Trash2, Trophy } from 'lucide-react';
import type {
  ChallengeConfig,
  ClosedTrade,
  ExecutionSettings,
  OHLCBar,
  StrategyParams,
  SymbolCode,
  Timeframe,
} from '../types/trading';
import type { StrategyBenchmarkRow } from '../utils/benchmark';
import {
  formatStrategyParamsSummary,
  type SavedWinningSetup,
  type WinningSetupCandidate,
} from '../utils/winningVault';

interface StrategyLabPanelProps {
  symbol: SymbolCode;
  isCustomCSV: boolean;
  activeTF: Timeframe;
  allBars: OHLCBar[];
  strategyParams: StrategyParams;
  executionSettings: ExecutionSettings;
  activeChallenge: ChallengeConfig;
  trades: ClosedTrade[];
  strategyBenchmarkRows: StrategyBenchmarkRow[];
  multiplier: number;
  winningVault: SavedWinningSetup[];
  autoSaveWinners: boolean;
  onToggleAutoSaveWinners: (next: boolean) => void;
  onAutoSaveCandidate: (candidate: WinningSetupCandidate) => void;
  onSaveCurrentSetup: () => void;
  onRestoreWinningSetup: (setup: SavedWinningSetup) => void;
  onTogglePinWinningSetup: (id: string) => void;
  onDeleteWinningSetup: (id: string) => void;
  onClearUnpinnedWinningSetups: () => void;
  onApplyPatch: (patch: Partial<StrategyParams>, label: string) => void;
}

export function StrategyLabPanel({
  winningVault,
  onSaveCurrentSetup,
  onRestoreWinningSetup,
  onTogglePinWinningSetup,
  onDeleteWinningSetup,
  onClearUnpinnedWinningSetups,
}: StrategyLabPanelProps) {
  return (
    <section className="bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col">
      <div className="p-3 flex flex-col gap-3">
        {/* Saved Winning Setups Vault */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#4fdf8f]">
                <Trophy className="w-3.5 h-3.5" />
                Saved Winning Setups Vault ({winningVault.length})
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onSaveCurrentSetup}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-[#070a11] border border-[#4fdf8f]/45 text-[#4fdf8f] hover:bg-[#4fdf8f]/15 cursor-pointer whitespace-nowrap"
              >
                <BookmarkPlus className="w-3 h-3" />
                Save Current Setup
              </button>
              {winningVault.some((i) => !i.pinned) && (
                <button
                  type="button"
                  onClick={onClearUnpinnedWinningSetups}
                  className="px-2.5 py-1 rounded text-[11px] font-semibold bg-[#070a11] border border-[#2a3547] text-slate-400 hover:text-slate-200 cursor-pointer whitespace-nowrap"
                >
                  Clear Unpinned
                </button>
              )}
            </div>
          </div>

          {winningVault.length === 0 ? (
            <div className="bg-[#070a11] border border-[#1b2434] rounded-lg px-3 py-2.5 text-[11.5px] text-slate-400">
              No saved winning setups yet. Setups are saved only when you click Save Current Setup manually.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[250px]">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1b2434] text-slate-400">
                    <th className="text-left py-1.5 px-2 sticky top-0 bg-[#0b0f18] font-semibold">
                      Saved Strategy &amp; Settings
                    </th>
                    <th className="text-right py-1.5 px-2 sticky top-0 bg-[#0b0f18] font-semibold">
                      Wins / Trades
                    </th>
                    <th className="text-right py-1.5 px-2 sticky top-0 bg-[#0b0f18] font-semibold">
                      WR%
                    </th>
                    <th className="text-right py-1.5 px-2 sticky top-0 bg-[#0b0f18] font-semibold">
                      PF
                    </th>
                    <th className="text-right py-1.5 px-2 sticky top-0 bg-[#0b0f18] font-semibold">
                      Passed
                    </th>
                    <th className="text-right py-1.5 px-2 sticky top-0 bg-[#0b0f18] font-semibold">
                      Net PnL
                    </th>
                    <th className="text-right py-1.5 px-2 sticky top-0 bg-[#0b0f18] font-semibold">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="font-mono-num tabular-nums">
                  {winningVault.map((item) => (
                    <tr
                      key={item.id}
                      className={`border-b border-[#1b2434]/70 last:border-b-0 ${
                        item.pinned ? 'bg-[#dd9138]/5' : ''
                      }`}
                    >
                      <td className="py-1.5 px-2 font-sans">
                        <div className="flex items-center gap-1.5 flex-wrap text-xs">
                          <span className="font-semibold text-slate-100">{item.name}</span>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="font-mono-num text-[11px] text-slate-300 uppercase">
                            {item.isCustomCSV ? 'CSV' : item.symbol} · {item.timeframe}
                          </span>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-[11px] text-[#84ceff] capitalize">{item.source}</span>
                        </div>
                        <div className="text-[10.5px] text-slate-400 mt-0.5 font-mono-num">
                          {formatStrategyParamsSummary(item.strategyParams)}
                        </div>
                      </td>
                      <td className="py-1.5 px-2 text-right font-bold text-[#4fdf8f] whitespace-nowrap">
                        {item.wins}W / {item.trades}
                      </td>
                      <td className="py-1.5 px-2 text-right text-slate-200">
                        {item.winRatePct.toFixed(1)}%
                      </td>
                      <td className="py-1.5 px-2 text-right text-slate-200">
                        {item.profitFactor >= 99 ? '∞' : item.profitFactor.toFixed(2)}
                      </td>
                      <td className="py-1.5 px-2 text-right text-[#4fdf8f] font-semibold">
                        {item.passedCount}
                      </td>
                      <td
                        className={`py-1.5 px-2 text-right font-bold whitespace-nowrap ${
                          item.netPnlDollars >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                        }`}
                      >
                        {item.netPnlDollars >= 0 ? '+' : ''}${item.netPnlDollars.toFixed(0)}
                      </td>
                      <td className="py-1.5 px-2 text-right font-sans whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onRestoreWinningSetup(item)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-[#4fdf8f] hover:bg-[#66e59e] text-[#05080e] cursor-pointer"
                          >
                            <Play className="w-2.5 h-2.5 fill-current" />
                            Load
                          </button>
                          <button
                            type="button"
                            onClick={() => onTogglePinWinningSetup(item.id)}
                            title={item.pinned ? 'Unpin setup' : 'Pin favorite setup'}
                            aria-label={item.pinned ? 'Unpin setup' : 'Pin favorite setup'}
                            className={`p-1 rounded border cursor-pointer ${
                              item.pinned
                                ? 'bg-[#dd9138]/15 border-[#dd9138]/55 text-[#dd9138]'
                                : 'bg-[#070a11] border-[#2a3547] text-slate-400 hover:text-[#dd9138]'
                            }`}
                          >
                            <Star className={`w-3 h-3 ${item.pinned ? 'fill-current' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteWinningSetup(item.id)}
                            title="Delete saved setup"
                            aria-label="Delete saved setup"
                            className="p-1 rounded bg-[#070a11] border border-[#2a3547] text-slate-400 hover:text-[#e5404a] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
