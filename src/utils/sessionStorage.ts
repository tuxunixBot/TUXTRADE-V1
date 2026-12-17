import type {
  ClosedTrade,
  DrawingItem,
  EquityPoint,
  ExecutionSettings,
  IndicatorFlags,
  OHLCBar,
  OpenPosition,
  PendingICTSetup,
  PendingMSSSetup,
  ReplayMode,
  StrategyParams,
  SubPaneMode,
  SymbolCode,
  Timeframe,
} from '../types/trading';

const CONFIG_STORAGE_KEY = 'tuxtrade_terminal_config_v1';
const SESSION_STORAGE_KEY = 'tuxtrade_running_session_v1';

const IDB_NAME = 'tuxtrade_storage_v1';
const IDB_STORE = 'datasets';
const IDB_CSV_KEY = 'custom_csv_bars';

export interface PersistedTerminalConfig {
  symbol: SymbolCode;
  startYear: string;
  endYear: string;
  activeTF: Timeframe;
  mode: ReplayMode;
  autoRestartMaster: boolean;
  autoRestartBreach?: boolean;
  autoApplyPreset?: boolean;
  autoSaveWinners?: boolean;
  manualSizeMode: 'risk' | 'units';
  tradeUnits: string;
  manualSL: string;
  manualTP: string;
  playSpeedManual: number;
  playSpeedAuto: number;
  showSessions: boolean;
  subPaneMode: SubPaneMode;
  indicators: IndicatorFlags;
  strategyParams: StrategyParams;
  executionSettings: ExecutionSettings;
  drawings: DrawingItem[];
  customCsvMult?: number;
}

export interface PersistedSessionSnapshot {
  version: number;
  savedAt: number;
  symbol: SymbolCode;
  startYear: string;
  endYear: string;
  activeTF: Timeframe;
  isCustomCSV: boolean;
  nativeStepSec: number;
  mode: ReplayMode;
  activeChallengeId: string;
  visibleCount: number;
  cashEquity: number;
  dayOpenHighWater: number;
  challengePeakEq: number;
  phasePeakEq: number;
  phaseMaxDDRatio: number;
  challengeDayKey: number | null;
  challengeLocked: boolean;
  tradingDays: number[];
  dayTradeCounts: [number, number][];
  pendingICT: PendingICTSetup | null;
  pendingMSS?: PendingMSSSetup | null;
  dayRealizedPnl?: number;
  openPosition: OpenPosition | null;
  trades: ClosedTrade[];
  phaseTrades: ClosedTrade[];
  equityCurve: EquityPoint[];
  masterPassCount: number;
  breachCount?: number;
  riskGateBlockedCount: number;
  wasRunning: boolean;
}

export function loadTerminalConfig(): Partial<PersistedTerminalConfig> | null {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveTerminalConfig(cfg: PersistedTerminalConfig): void {
  try {
    const safeCfg: PersistedTerminalConfig = {
      ...cfg,
      drawings: cfg.drawings.slice(-80),
    };
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(safeCfg));
  } catch {
    // Ignore storage quota issues safely
  }
}

function downsampleEquity(points: EquityPoint[], maxPts = 450): EquityPoint[] {
  if (points.length <= maxPts) return points;
  const step = Math.ceil(points.length / maxPts);
  const out: EquityPoint[] = [];
  for (let i = 0; i < points.length; i += step) {
    out.push(points[i]);
  }
  const last = points[points.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

export function loadRunningSession(): PersistedSessionSnapshot | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return null;
    return parsed as PersistedSessionSnapshot;
  } catch {
    return null;
  }
}

export function saveRunningSession(snapshot: PersistedSessionSnapshot): void {
  try {
    const compact: PersistedSessionSnapshot = {
      ...snapshot,
      dayTradeCounts: snapshot.dayTradeCounts.slice(-14),
      trades: snapshot.trades.slice(-600),
      phaseTrades: snapshot.phaseTrades.slice(-600),
      equityCurve: downsampleEquity(snapshot.equityCurve, 420),
    };
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Fallback if storage is tight: trim trade arrays harder
    try {
      const minimal: PersistedSessionSnapshot = {
        ...snapshot,
        dayTradeCounts: snapshot.dayTradeCounts.slice(-7),
        trades: snapshot.trades.slice(-150),
        phaseTrades: snapshot.phaseTrades.slice(-150),
        equityCurve: downsampleEquity(snapshot.equityCurve, 180),
      };
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(minimal));
    } catch {
      // Ignore if browser storage is completely disabled
    }
  }
}

function openDatasetDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function saveCustomCSVBarsToIDB(
  bars: OHLCBar[],
  nativeStepSec: number
): Promise<void> {
  try {
    const db = await openDatasetDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ bars, nativeStepSec }, IDB_CSV_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IDB errors silently
  }
}

export async function loadCustomCSVBarsFromIDB(): Promise<{
  bars: OHLCBar[];
  nativeStepSec: number;
} | null> {
  try {
    const db = await openDatasetDB();
    const res = await new Promise<{ bars: OHLCBar[]; nativeStepSec: number } | null>(
      (resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(IDB_CSV_KEY);
        req.onsuccess = () => resolve((req.result as { bars: OHLCBar[]; nativeStepSec: number }) || null);
        req.onerror = () => reject(req.error);
      }
    );
    db.close();
    if (res && Array.isArray(res.bars) && res.bars.length >= 20) return res;
    return null;
  } catch {
    return null;
  }
}
