import { useEffect, useMemo, useState } from 'react';
import { Code2, FileUp, Play, Plus, Trash2, X } from 'lucide-react';
import {
  compilePineScript,
  PINE_SCRIPT_TEMPLATES,
  type SavedPineScript,
} from '../utils/pineScriptEngine';

interface PineScriptModalProps {
  isOpen: boolean;
  savedScripts: SavedPineScript[];
  editingScriptId: string | null;
  onClose: () => void;
  onSaveAndSelect: (script: SavedPineScript) => void;
  onDeleteScript: (id: string) => void;
}

export function PineScriptModal({
  isOpen,
  savedScripts,
  editingScriptId,
  onClose,
  onSaveAndSelect,
  onDeleteScript,
}: PineScriptModalProps) {
  const [activeId, setActiveId] = useState<string | null>(editingScriptId);
  const [name, setName] = useState<string>('');
  const [code, setCode] = useState<string>(PINE_SCRIPT_TEMPLATES[0].code);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    if (editingScriptId) {
      const found = savedScripts.find((s) => s.id === editingScriptId);
      if (found) {
        setActiveId(found.id);
        setName(found.name);
        setCode(found.code);
        return;
      }
    }
    setActiveId(null);
    setName('');
    setCode(PINE_SCRIPT_TEMPLATES[0].code);
  }, [isOpen, editingScriptId, savedScripts]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const compiledPreview = useMemo(() => {
    try {
      return compilePineScript(code);
    } catch {
      return null;
    }
  }, [code]);

  if (!isOpen) return null;

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const txt = String(evt.target?.result || '');
      if (!txt.trim()) {
        setErrorMsg('The selected file is empty.');
        return;
      }
      setCode(txt);
      const parsed = compilePineScript(txt);
      const cleanFileName = file.name.replace(/\.(pine|txt|pinescript)$/i, '');
      setName(
        parsed.title !== 'Custom Pine Script' ? parsed.title : cleanFileName || 'Imported Pine'
      );
      setActiveId(null);
      setErrorMsg(null);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleLoadSaved = (item: SavedPineScript) => {
    setActiveId(item.id);
    setName(item.name);
    setCode(item.code);
    setErrorMsg(null);
  };

  const handleNewBlank = () => {
    setActiveId(null);
    setName('My Pine Strategy');
    setCode(`//@version=5
strategy("My Pine Strategy", overlay=true)

fast = ta.ema(close, 12)
slow = ta.ema(close, 26)

if ta.crossover(fast, slow)
    strategy.entry("Long", strategy.long)
if ta.crossunder(fast, slow)
    strategy.entry("Short", strategy.short)

plot(fast, title="Fast EMA", color=#4fdf8f)
plot(slow, title="Slow EMA", color=#e5404a)`);
    setErrorMsg(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCode = code.trim();
    if (!trimmedCode) {
      setErrorMsg('Please paste or import Pine Script code before saving.');
      return;
    }
    const compiled = compilePineScript(trimmedCode);
    const resolvedName =
      name.trim() ||
      (compiled.title !== 'Custom Pine Script' ? compiled.title : `Pine Script ${savedScripts.length + 1}`);
    const now = Date.now();
    const existing = activeId ? savedScripts.find((s) => s.id === activeId) : undefined;
    const nextScript: SavedPineScript = {
      id: existing?.id ?? `pine_${now}`,
      name: resolvedName,
      code: trimmedCode,
      detectedType: compiled.detectedType,
      inputs: compiled.inputs,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    onSaveAndSelect(nextScript);
  };

  return (
    <div
      className="fixed inset-0 z-[1100] bg-black/75 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Add & Import Pine Script"
    >
      <div className="bg-[#0b0f18] border border-[#2a3547] rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-4 py-3 bg-[#10151f] border-b border-[#1b2434] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Code2 className="w-4 h-4 text-[#84ceff] shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-bold text-slate-100 truncate">
                Pine Script Strategy &amp; Indicator Importer
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Paste TradingView Pine Script (v4/v5/v6) or import a .pine / .txt file to run &amp; plot in Ai Trade
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Pine Script editor"
            className="p-1.5 rounded-lg bg-[#070a11] border border-[#2a3547] text-slate-300 hover:text-white hover:border-[#5d94e8] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left Sidebar: Saved Scripts + Templates */}
          <aside className="md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-[#1b2434] bg-[#070a11] p-3 flex flex-col gap-3 overflow-y-auto max-h-52 md:max-h-none">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Saved Scripts ({savedScripts.length})
              </span>
              <button
                type="button"
                onClick={handleNewBlank}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-[#5d94e8]/18 border border-[#5d94e8]/55 text-[#84ceff] hover:bg-[#5d94e8]/30 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                New
              </button>
            </div>

            {savedScripts.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No saved scripts yet. Pick a template below or paste your own Pine Script.
              </p>
            ) : (
              <div className="space-y-1.5">
                {savedScripts.map((item) => {
                  const selected = activeId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs ${
                        selected
                          ? 'bg-[#5d94e8]/18 border-[#5d94e8] text-[#84ceff]'
                          : 'bg-[#0b0f18] border-[#1b2434] text-slate-200 hover:border-[#2a3547]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleLoadSaved(item)}
                        className="flex-1 min-w-0 text-left truncate font-semibold cursor-pointer"
                      >
                        {item.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteScript(item.id);
                          if (activeId === item.id) {
                            setActiveId(null);
                            setName('');
                          }
                        }}
                        aria-label={`Delete ${item.name}`}
                        className="p-1 text-slate-400 hover:text-[#e5404a] cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="pt-2 border-t border-[#1b2434] space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#dd9138] block">
                Part 1 · Gold Quant Scripts
              </span>
              {PINE_SCRIPT_TEMPLATES.filter((t) => t.category === 'gold_part1').map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    setActiveId(null);
                    setName(tpl.name);
                    setCode(tpl.code);
                    setErrorMsg(null);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-lg bg-[#0b0f18] border border-[#dd9138]/30 hover:border-[#dd9138] transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-slate-100">{tpl.name}</div>
                  <div className="text-[10.5px] text-slate-400 mt-0.5 line-clamp-2">
                    {tpl.description}
                  </div>
                </button>
              ))}
            </div>

            <div className="pt-2 border-t border-[#1b2434] space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
                Pro Starter Templates
              </span>
              {PINE_SCRIPT_TEMPLATES.filter((t) => t.category !== 'gold_part1').map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    setActiveId(null);
                    setName(tpl.name);
                    setCode(tpl.code);
                    setErrorMsg(null);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-lg bg-[#0b0f18] border border-[#1b2434] hover:border-[#5d94e8] transition-colors cursor-pointer"
                >
                  <div className="text-xs font-semibold text-slate-100">{tpl.name}</div>
                  <div className="text-[10.5px] text-slate-400 mt-0.5 line-clamp-2">
                    {tpl.description}
                  </div>
                </button>
              ))}
            </div>
          </aside>

          {/* Main Editor Area */}
          <div className="flex-1 min-w-0 flex flex-col p-3.5 gap-3 overflow-y-auto">
            <div className="flex flex-col sm:flex-row sm:items-end gap-2">
              <label className="flex-1 flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-slate-400">Strategy / Script Name</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={compiledPreview?.title || 'e.g. EMA Cross + ATR Stop'}
                  className="min-h-[38px] bg-[#070a11] border border-[#2a3547] rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>

              <label className="cursor-pointer shrink-0">
                <input
                  type="file"
                  accept=".pine,.txt,.pinescript,text/plain"
                  onChange={handleImportFile}
                  className="hidden"
                />
                <span className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] whitespace-nowrap">
                  <FileUp className="w-3.5 h-3.5 text-[#84ceff]" />
                  Import .pine / .txt
                </span>
              </label>
            </div>

            {compiledPreview && (
              <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg bg-[#070a11] border border-[#1b2434] text-[11px]">
                <span className="text-slate-400">
                  Detected:{' '}
                  <strong className="text-[#84ceff] uppercase">{compiledPreview.detectedType}</strong>
                </span>
                <span className="text-slate-600">·</span>
                <span className="text-slate-300 font-mono-num">
                  {compiledPreview.statements.length} statements
                </span>
                <span className="text-slate-600">·</span>
                <span className="text-slate-300 font-mono-num">
                  {compiledPreview.inputs.length} inputs
                </span>
                <span className="text-slate-600">·</span>
                <span className="text-[#4fdf8f]">
                  {compiledPreview.hasExplicitStrategyCalls
                    ? 'strategy.entry / exit ready'
                    : 'Indicator signal + Risk Engine mode'}
                </span>
              </div>
            )}

            {errorMsg && (
              <div className="px-3 py-2 rounded-lg bg-[#e5404a]/15 border border-[#e5404a]/50 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}

            <label className="flex-1 flex flex-col gap-1 min-h-[260px]">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Pine Script Code</span>
                <span className="font-mono-num">{code.split('\n').length} lines</span>
              </div>
              <textarea
                value={code}
                onChange={(e) => setCode(e.target.value)}
                spellCheck={false}
                placeholder="//@version=5&#10;strategy(&quot;My Strategy&quot;, overlay=true)&#10;..."
                className="flex-1 min-h-[260px] w-full bg-[#070a11] border border-[#2a3547] focus:border-[#5d94e8] rounded-lg p-3 font-mono-num text-xs leading-relaxed text-slate-100 outline-none resize-y"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1b2434]">
              <span className="text-[11px] text-slate-400">
                Supports ta.ema, ta.sma, ta.vwap, ta.dmi, ta.adx, ta.rsi, ta.macd, ta.bb, ta.atr, ta.supertrend, ta.pivothigh/low, ta.highest/lowest, in_session, time(), strategy.entry/exit (trailing) &amp; close_all.
              </span>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-slate-300 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold bg-[#4fdf8f] hover:bg-[#64eba0] text-[#05080e] cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Save &amp; Run on Chart
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
