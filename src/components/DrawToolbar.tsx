import {
  ArrowDownRight,
  ArrowUpRight,
  GanttChart,
  Hand,
  Magnet,
  Minus,
  MousePointer2,
  MoveUpRight,
  Palette,
  Ruler,
  SeparatorVertical,
  Square,
  Trash2,
  TrendingUp,
  Undo2,
  X,
} from 'lucide-react';
import type { DrawTool } from '../types/trading';
import { DRAW_COLOR_PALETTE } from '../utils/chartDrawings';

interface DrawToolbarProps {
  drawTool: DrawTool;
  onSelectTool: (tool: DrawTool) => void;
  hasSelectedDrawing: boolean;
  onDeleteSelected: () => void;
  onUndo: () => void;
  onClearAll: () => void;
  magnetSnap?: boolean;
  onToggleMagnet?: () => void;
  drawColor?: string;
  onChangeDrawColor?: (color: string) => void;
}

export function DrawToolbar({
  drawTool,
  onSelectTool,
  hasSelectedDrawing,
  onDeleteSelected,
  onUndo,
  onClearAll,
  magnetSnap = false,
  onToggleMagnet,
  drawColor = DRAW_COLOR_PALETTE[0],
  onChangeDrawColor,
}: DrawToolbarProps) {
  const tools: { id: DrawTool; label: string; icon: typeof MousePointer2 }[] = [
    { id: 'cursor', label: 'Pan / Zoom Chart (Esc)', icon: MousePointer2 },
    { id: 'edit', label: 'Select, Move & Resize Drawings', icon: Hand },
    { id: 'trend', label: 'Trendline (Price & %)', icon: TrendingUp },
    { id: 'ray', label: 'Extended Trend Ray', icon: MoveUpRight },
    { id: 'hline', label: 'Horizontal Price Level', icon: Minus },
    { id: 'vline', label: 'Vertical Time / Session Marker', icon: SeparatorVertical },
    { id: 'fib', label: 'Fibonacci Retracement (Golden Pocket)', icon: GanttChart },
    { id: 'box', label: 'OB / Supply / Demand Box + 50% EQ', icon: Square },
    { id: 'long_rr', label: 'Long Position (Entry / SL / TP)', icon: ArrowUpRight },
    { id: 'short_rr', label: 'Short Position (Entry / SL / TP)', icon: ArrowDownRight },
    { id: 'ruler', label: 'Measure Price, % & Bars', icon: Ruler },
  ];

  const handleCycleColor = () => {
    if (!onChangeDrawColor) return;
    const curIdx = DRAW_COLOR_PALETTE.findIndex(
      (c) => c.toLowerCase() === drawColor.toLowerCase()
    );
    const nextColor = DRAW_COLOR_PALETTE[(curIdx + 1) % DRAW_COLOR_PALETTE.length];
    onChangeDrawColor(nextColor);
  };

  return (
    <aside
      aria-label="Chart drawing tools"
      className="bg-[#0b0f18] border border-[#2a3547] rounded-xl p-1.5 flex lg:flex-col flex-nowrap overflow-x-auto no-scrollbar gap-1 items-center"
    >
      {tools.map((t) => {
        const Icon = t.icon;
        const active = drawTool === t.id;
        return (
          <button
            key={t.id}
            type="button"
            title={t.label}
            aria-label={t.label}
            aria-pressed={active}
            onClick={() => onSelectTool(t.id)}
            className={`w-10 h-10 lg:w-9 lg:h-9 grid place-items-center rounded-lg border transition-colors cursor-pointer shrink-0 ${
              active
                ? 'bg-[#5d94e8] border-[#84ceff] text-[#05080e]'
                : 'bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-slate-100 hover:border-[#2a3547]'
            }`}
          >
            <Icon className="w-4 h-4" />
          </button>
        );
      })}

      <div className="lg:w-7 lg:h-px w-px h-7 bg-[#1b2434] my-0.5 shrink-0" aria-hidden="true" />

      {onToggleMagnet && (
        <button
          type="button"
          title={magnetSnap ? 'OHLC Magnet Snap ON (Click to disable)' : 'OHLC Magnet Snap OFF (Snap to Candle O/H/L/C)'}
          aria-label="Toggle OHLC Magnet Snap"
          aria-pressed={magnetSnap}
          onClick={onToggleMagnet}
          className={`w-10 h-10 lg:w-9 lg:h-9 grid place-items-center rounded-lg border transition-colors cursor-pointer shrink-0 ${
            magnetSnap
              ? 'bg-[#5d94e8]/20 border-[#5d94e8] text-[#84ceff]'
              : 'bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-slate-100 hover:border-[#2a3547]'
          }`}
        >
          <Magnet className="w-4 h-4" />
        </button>
      )}

      {onChangeDrawColor && (
        <button
          type="button"
          title="Cycle Drawing Accent Color"
          aria-label="Cycle Drawing Accent Color"
          onClick={handleCycleColor}
          className="w-10 h-10 lg:w-9 lg:h-9 grid place-items-center rounded-lg border bg-[#070a11] border-[#1b2434] hover:border-[#2a3547] cursor-pointer shrink-0 transition-colors relative"
        >
          <Palette className="w-3.5 h-3.5 text-slate-300" />
          <span
            className="w-2.5 h-2.5 rounded-sm border border-[#05080e] absolute bottom-1 right-1"
            style={{ backgroundColor: drawColor }}
          />
        </button>
      )}

      <div className="lg:w-7 lg:h-px w-px h-7 bg-[#1b2434] my-0.5 shrink-0" aria-hidden="true" />

      <button
        type="button"
        title="Delete Selected Drawing (Del)"
        aria-label="Delete Selected Drawing"
        disabled={!hasSelectedDrawing}
        onClick={onDeleteSelected}
        className="w-10 h-10 lg:w-9 lg:h-9 grid place-items-center rounded-lg border bg-[#070a11] border-[#1b2434] text-[#e5404a] hover:border-[#e5404a]/60 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0 transition-colors"
      >
        <X className="w-4 h-4" />
      </button>

      <button
        type="button"
        title="Undo Last Drawing"
        aria-label="Undo Last Drawing"
        onClick={onUndo}
        className="w-10 h-10 lg:w-9 lg:h-9 grid place-items-center rounded-lg border bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-slate-100 hover:border-[#2a3547] cursor-pointer shrink-0 transition-colors"
      >
        <Undo2 className="w-4 h-4" />
      </button>

      <button
        type="button"
        title="Clear All Drawings"
        aria-label="Clear All Drawings"
        onClick={onClearAll}
        className="w-10 h-10 lg:w-9 lg:h-9 grid place-items-center rounded-lg border bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-[#e5404a] hover:border-[#e5404a]/50 cursor-pointer shrink-0 transition-colors"
      >
        <Trash2 className="w-4 h-4" />
      </button>
    </aside>
  );
}
