import type {
  ExecutionSettings,
  StrategyId,
  StrategyParams,
  SymbolCode,
  Timeframe,
} from '../types/trading';
import { STRATEGY_DESCRIPTIONS } from './strategies';

const WINNING_VAULT_KEY = 'tuxtrade_winning_vault_v1';
const MAX_VAULT_ITEMS = 24;

export type WinningSetupSource = 'backtest' | 'optimizer' | 'benchmark' | 'ai' | 'manual';

export interface SavedWinningSetup {
  id: string;
  fingerprint: string;
  name: string;
  source: WinningSetupSource;
  symbol: SymbolCode;
  isCustomCSV: boolean;
  timeframe: Timeframe;
  strategyParams: StrategyParams;
  executionSettings?: ExecutionSettings;
  wins: number;
  trades: number;
  winRatePct: number;
  profitFactor: number;
  netPnlDollars: number;
  maxDdPct: number;
  passedCount: number;
  breachedCount: number;
  pinned: boolean;
  savedAtIso: string;
  updatedAtIso: string;
}

export interface WinningSetupCandidate {
  name?: string;
  source: WinningSetupSource;
  symbol: SymbolCode;
  isCustomCSV: boolean;
  timeframe: Timeframe;
  strategyParams: StrategyParams;
  executionSettings?: ExecutionSettings;
  wins: number;
  trades: number;
  winRatePct: number;
  profitFactor: number;
  netPnlDollars: number;
  maxDdPct: number;
  passedCount: number;
  breachedCount: number;
}

export function buildStrategyFingerprint(
  symbol: SymbolCode,
  isCustomCSV: boolean,
  timeframe: Timeframe,
  p: StrategyParams
): string {
  const relevant: Record<string, string | number | boolean> = {
    sym: isCustomCSV ? 'CSV' : symbol,
    tf: timeframe,
    s: p.strategy,
    dir: p.direction,
    htf: p.htfBiasFilter,
    atr: p.atrRegimeGuard,
    ptp: p.partialTP,
    be: p.autoBE,
    sm: p.sizingMode === 'lots' ? 'lots' : 'risk',
    fl: p.sizingMode === 'lots' ? +(p.fixedLots ?? 1).toFixed(2) : 0,
    risk: +p.riskPct.toFixed(2),
    rr: +p.minRR.toFixed(1),
    mdt: p.maxDayTrades,
  };

  if (p.strategy === 'ict') {
    relevant.ilb = p.ictLookback;
    relevant.ikz = p.ictKillzone;
  } else if (p.strategy === 'crt') {
    relevant.cm = p.crtMode;
    relevant.cb = p.crtBars;
  } else if (p.strategy === 'sr') {
    relevant.sp = p.srPivot;
    relevant.st = +p.srTol.toFixed(2);
  } else if (p.strategy === 'mss_retest' || p.strategy === 'mss_momentum') {
    relevant.mlb = p.mssLookback;
    if (p.strategy === 'mss_retest') {
      relevant.mcb = p.mssConfirmBars;
    }
  }

  return JSON.stringify(relevant);
}

export function qualifiesAsWinningSetup(c: WinningSetupCandidate): boolean {
  if (c.wins < 4) return false;
  if (c.passedCount > 0 && (c.netPnlDollars >= 0 || c.winRatePct >= 45)) return true;
  if (c.wins >= 8 && c.winRatePct >= 46 && c.netPnlDollars > 0) return true;
  if (c.wins >= 5 && c.winRatePct >= 50 && c.profitFactor >= 1.15 && c.netPnlDollars > 0) {
    return true;
  }
  return c.wins >= 12 && c.profitFactor >= 1.1;
}

function scoreSavedSetup(item: SavedWinningSetup): number {
  const pinBoost = item.pinned ? 100000 : 0;
  return (
    pinBoost +
    item.passedCount * 45 +
    item.wins * 2.4 +
    item.winRatePct * 0.45 +
    Math.min(5, item.profitFactor) * 15 +
    Math.max(-25, Math.min(60, item.netPnlDollars / 1000)) -
    item.breachedCount * 12 -
    item.maxDdPct * 1.5
  );
}

export function sortWinningVault(items: SavedWinningSetup[]): SavedWinningSetup[] {
  return [...items].sort((a, b) => scoreSavedSetup(b) - scoreSavedSetup(a));
}

export function formatDefaultSetupName(c: WinningSetupCandidate): string {
  const meta = STRATEGY_DESCRIPTIONS[c.strategyParams.strategy];
  const shortTitle = meta
    ? meta.title.replace(/\s*\([^)]*\)/, '').trim()
    : c.strategyParams.strategy.toUpperCase();
  const symLabel = c.isCustomCSV ? 'CSV' : c.symbol;
  return `${shortTitle} · ${symLabel} ${c.timeframe.toUpperCase()}`;
}

export function formatStrategyParamsSummary(p: StrategyParams): string {
  const sizeLabel =
    p.sizingMode === 'lots' ? `${+(p.fixedLots ?? 1).toFixed(2)} Lots` : `${p.riskPct}% Risk`;
  const parts: string[] = [
    sizeLabel,
    `${p.minRR}R`,
    `Max ${p.maxDayTrades}/d`,
  ];
  if (p.direction !== 'both') parts.push(p.direction === 'long' ? 'Long Only' : 'Short Only');
  if (p.htfBiasFilter) parts.push('HTF Bias');
  if (p.partialTP) parts.push('50%@1.5R');
  if (p.autoBE) parts.push('Auto-BE');
  if (p.atrRegimeGuard) parts.push('ATR Guard');

  if (p.strategy === 'ict') {
    parts.push(`LB ${p.ictLookback}`);
    if (p.ictKillzone) parts.push('Killzone');
  } else if (p.strategy === 'mss_retest') {
    parts.push(`MSS ${p.mssLookback}·${p.mssConfirmBars}b`);
  } else if (p.strategy === 'mss_momentum') {
    parts.push(`MSS ${p.mssLookback}`);
  } else if (p.strategy === 'crt') {
    parts.push(p.crtMode === 'htf' ? 'HTF Range' : `${p.crtBars}b Range`);
  } else if (p.strategy === 'sr') {
    parts.push(`Pivot ${p.srPivot}`);
  }
  return parts.join(' · ');
}

export function loadWinningVault(): SavedWinningSetup[] {
  try {
    const raw = localStorage.getItem(WINNING_VAULT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (item): item is SavedWinningSetup =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            typeof item.fingerprint === 'string' &&
            item.strategyParams &&
            typeof item.strategyParams.strategy === 'string'
        )
    );
    return sortWinningVault(valid);
  } catch {
    return [];
  }
}

export function saveWinningVault(items: SavedWinningSetup[]): void {
  try {
    localStorage.setItem(WINNING_VAULT_KEY, JSON.stringify(items.slice(0, MAX_VAULT_ITEMS)));
  } catch {
    // Ignore localStorage quota issues safely
  }
}

export function upsertWinningSetup(
  current: SavedWinningSetup[],
  candidate: WinningSetupCandidate,
  options?: { forceSave?: boolean }
): {
  items: SavedWinningSetup[];
  added: boolean;
  updated: boolean;
  entry: SavedWinningSetup | null;
} {
  const forceSave = Boolean(options?.forceSave);
  if (!forceSave && !qualifiesAsWinningSetup(candidate)) {
    return { items: current, added: false, updated: false, entry: null };
  }

  const fingerprint = buildStrategyFingerprint(
    candidate.symbol,
    candidate.isCustomCSV,
    candidate.timeframe,
    candidate.strategyParams
  );
  const nowIso = new Date().toISOString();
  const displayName = candidate.name?.trim() || formatDefaultSetupName(candidate);

  const existingIdx = current.findIndex((item) => item.fingerprint === fingerprint);
  if (existingIdx >= 0) {
    const prev = current[existingIdx];
    const shouldOverwriteMetrics =
      forceSave ||
      candidate.wins > prev.wins ||
      (candidate.wins === prev.wins && candidate.netPnlDollars >= prev.netPnlDollars) ||
      candidate.passedCount > prev.passedCount;

    if (!shouldOverwriteMetrics) {
      return { items: current, added: false, updated: false, entry: prev };
    }

    const updatedItem: SavedWinningSetup = {
      ...prev,
      name: candidate.name?.trim() || prev.name,
      source: candidate.source,
      strategyParams: { ...candidate.strategyParams },
      executionSettings: candidate.executionSettings
        ? { ...candidate.executionSettings }
        : prev.executionSettings,
      wins: candidate.wins,
      trades: candidate.trades,
      winRatePct: candidate.winRatePct,
      profitFactor: candidate.profitFactor,
      netPnlDollars: candidate.netPnlDollars,
      maxDdPct: candidate.maxDdPct,
      passedCount: candidate.passedCount,
      breachedCount: candidate.breachedCount,
      updatedAtIso: nowIso,
    };

    const next = current.map((item, idx) => (idx === existingIdx ? updatedItem : item));
    const sorted = sortWinningVault(next).slice(0, MAX_VAULT_ITEMS);
    saveWinningVault(sorted);
    return { items: sorted, added: false, updated: true, entry: updatedItem };
  }

  const created: SavedWinningSetup = {
    id: `win_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
    fingerprint,
    name: displayName,
    source: candidate.source,
    symbol: candidate.symbol,
    isCustomCSV: candidate.isCustomCSV,
    timeframe: candidate.timeframe,
    strategyParams: { ...candidate.strategyParams },
    executionSettings: candidate.executionSettings
      ? { ...candidate.executionSettings }
      : undefined,
    wins: candidate.wins,
    trades: candidate.trades,
    winRatePct: candidate.winRatePct,
    profitFactor: candidate.profitFactor,
    netPnlDollars: candidate.netPnlDollars,
    maxDdPct: candidate.maxDdPct,
    passedCount: candidate.passedCount,
    breachedCount: candidate.breachedCount,
    pinned: forceSave,
    savedAtIso: nowIso,
    updatedAtIso: nowIso,
  };

  const pinned = current.filter((i) => i.pinned);
  const unpinned = current.filter((i) => !i.pinned);
  const combined = sortWinningVault([created, ...pinned, ...unpinned]);
  const keptPinned = combined.filter((i) => i.pinned);
  const keptUnpinned = combined
    .filter((i) => !i.pinned)
    .slice(0, Math.max(0, MAX_VAULT_ITEMS - keptPinned.length));
  const finalSorted = sortWinningVault([...keptPinned, ...keptUnpinned]).slice(0, MAX_VAULT_ITEMS);

  saveWinningVault(finalSorted);
  return { items: finalSorted, added: true, updated: false, entry: created };
}

export function togglePinWinningSetup(
  current: SavedWinningSetup[],
  id: string
): SavedWinningSetup[] {
  const next = sortWinningVault(
    current.map((item) =>
      item.id === id ? { ...item, pinned: !item.pinned, updatedAtIso: new Date().toISOString() } : item
    )
  );
  saveWinningVault(next);
  return next;
}

export function deleteWinningSetup(
  current: SavedWinningSetup[],
  id: string
): SavedWinningSetup[] {
  const next = current.filter((item) => item.id !== id);
  saveWinningVault(next);
  return next;
}

export function clearUnpinnedWinningSetups(current: SavedWinningSetup[]): SavedWinningSetup[] {
  const next = current.filter((item) => item.pinned);
  saveWinningVault(next);
  return next;
}
