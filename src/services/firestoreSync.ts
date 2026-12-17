import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type {
  ChallengeConfig,
  ChallengeRecord,
  ExecutionSettings,
  IndicatorFlags,
  StrategyId,
  StrategyParams,
  SubPaneMode,
  SymbolCode,
  Timeframe,
} from '../types/trading';
import type { PersistedTerminalConfig } from '../utils/sessionStorage';
import type { SavedWinningSetup, WinningSetupSource } from '../utils/winningVault';
import { DEFAULT_EXECUTION_BY_SYMBOL } from '../utils/riskGate';
import { db } from '../lib/firestoreDb';
import { handleFirestoreError, OperationType } from '../lib/firebase';

const VALID_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
const VALID_SYMBOLS: readonly SymbolCode[] = [
  'XAUUSD',
  'MNQ',
  'NQ',
  'SP500',
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
];
const VALID_TFS: readonly Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M'];
const VALID_STRATEGIES: readonly StrategyId[] = [
  'ict',
  'crt',
  'sr',
  'session',
  'mss_retest',
  'mss_momentum',
];
const VALID_SOURCES: readonly WinningSetupSource[] = [
  'backtest',
  'optimizer',
  'benchmark',
  'ai',
  'manual',
];
const VALID_SUBPANES: readonly SubPaneMode[] = ['rsi', 'macd', 'vol', 'none'];

function clampStr(val: unknown, maxLen: number, fallback = ''): string {
  const str = typeof val === 'string' ? val : fallback;
  return str.slice(0, maxLen);
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.min(max, Math.max(min, num));
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNum(val, min, max, fallback));
}

export function toValidFirestoreId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  if (cleaned.length >= 1 && VALID_ID_REGEX.test(cleaned)) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

function sanitizeSymbol(sym: unknown): SymbolCode {
  return VALID_SYMBOLS.includes(sym as SymbolCode) ? (sym as SymbolCode) : 'XAUUSD';
}

function sanitizeTF(tf: unknown): Timeframe {
  return VALID_TFS.includes(tf as Timeframe) ? (tf as Timeframe) : '5m';
}

function sanitizeStrategyParams(sp: StrategyParams): StrategyParams {
  const strategy: StrategyId = VALID_STRATEGIES.includes(sp.strategy)
    ? sp.strategy
    : 'mss_retest';
  const direction =
    sp.direction === 'long' || sp.direction === 'short' ? sp.direction : 'both';
  const crtMode = sp.crtMode === 'bars' ? 'bars' : 'htf';

  return {
    strategy,
    direction,
    ictLookback: clampInt(sp.ictLookback, 1, 500, 24),
    ictKillzone: Boolean(sp.ictKillzone),
    crtMode,
    crtBars: clampInt(sp.crtBars, 1, 500, 24),
    srPivot: clampInt(sp.srPivot, 1, 200, 7),
    srTol: +clampNum(sp.srTol, 0, 50, 0.18).toFixed(4),
    mssLookback: clampInt(sp.mssLookback, 1, 500, 18),
    mssConfirmBars: clampInt(sp.mssConfirmBars, 1, 200, 8),
    htfBiasFilter: Boolean(sp?.htfBiasFilter),
    partialTP: Boolean(sp?.partialTP),
    atrRegimeGuard: Boolean(sp?.atrRegimeGuard),
    sizingMode: sp?.sizingMode === 'lots' ? 'lots' : 'risk',
    fixedLots: +clampNum(sp?.fixedLots, 0.01, 1000, 1.0).toFixed(2),
    riskPct: +clampNum(sp?.riskPct, 0.05, 10, 0.75).toFixed(4),
    minRR: +clampNum(sp?.minRR, 0.5, 20, 2.0).toFixed(2),
    autoBE: Boolean(sp?.autoBE),
    maxDayTrades: clampInt(sp?.maxDayTrades, 1, 100, 3),
  };
}

function sanitizeExecutionSettings(
  es: ExecutionSettings | undefined,
  symbol: SymbolCode
): ExecutionSettings {
  const symDef = DEFAULT_EXECUTION_BY_SYMBOL[symbol] || DEFAULT_EXECUTION_BY_SYMBOL.XAUUSD;
  const fallback: ExecutionSettings = {
    commissionPerUnit: symDef.commissionPerUnit,
    slippagePts: symDef.slippagePts,
    riskGateEnabled: true,
    maxRiskPctGate: 2.0,
    dailyBufferPct: 0.5,
  };
  const src = es || fallback;
  return {
    commissionPerUnit: +clampNum(src.commissionPerUnit, 0, 1000, fallback.commissionPerUnit).toFixed(4),
    slippagePts: +clampNum(src.slippagePts, 0, 1000, fallback.slippagePts).toFixed(4),
    riskGateEnabled: Boolean(src.riskGateEnabled),
    maxRiskPctGate: +clampNum(src.maxRiskPctGate, 0.1, 25, 2.0).toFixed(2),
    dailyBufferPct: +clampNum(src.dailyBufferPct, 0, 50, 0.5).toFixed(2),
  };
}

function sanitizeIndicators(ind: IndicatorFlags): IndicatorFlags {
  return {
    fvg: Boolean(ind.fvg),
    pdhl: Boolean(ind.pdhl),
    swings: Boolean(ind.swings),
    patterns: Boolean(ind.patterns),
    ema20: Boolean(ind.ema20),
    ema50: Boolean(ind.ema50),
    ema200: Boolean(ind.ema200),
    bb: Boolean(ind.bb),
    vwap: Boolean(ind.vwap),
  };
}

export async function ensureUserAccountDoc(
  user: User,
  activeChallengeId: string
): Promise<string> {
  const uid = user.uid;
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const safeActiveId = activeChallengeId ? toValidFirestoreId(activeChallengeId, 'ch') : '';
  const displayName = clampStr(user.displayName || 'Trader', 120, 'Trader');

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        displayName,
        activeChallengeId: safeActiveId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return safeActiveId;
    }
    const existingData = snap.data();
    const existingActiveId =
      typeof existingData?.activeChallengeId === 'string' ? existingData.activeChallengeId : '';
    if (existingData?.displayName !== displayName) {
      await updateDoc(ref, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
    return existingActiveId || safeActiveId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserActiveChallengeId(
  uid: string,
  activeChallengeId: string
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const safeId = activeChallengeId ? toValidFirestoreId(activeChallengeId, 'ch') : '';
  try {
    await updateDoc(ref, {
      activeChallengeId: safeId,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export interface LoadedCloudState {
  activeChallengeId: string;
  challenges: ChallengeConfig[];
  records: ChallengeRecord[];
  vault: SavedWinningSetup[];
  terminalConfig: Partial<PersistedTerminalConfig> | null;
}

export async function loadUserCloudData(uid: string): Promise<LoadedCloudState> {
  let activeChallengeId = '';
  const userPath = `users/${uid}`;
  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (userSnap.exists()) {
      const data = userSnap.data();
      if (typeof data?.activeChallengeId === 'string') {
        activeChallengeId = data.activeChallengeId;
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  let challenges: ChallengeConfig[] = [];
  const challengesPath = `users/${uid}/challenges`;
  try {
    const q = query(
      collection(db, 'users', uid, 'challenges'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    challenges = snap.docs.map((d) => {
      const x = d.data();
      return {
        id: String(x.id || d.id),
        name: String(x.name || 'Challenge'),
        baseName: typeof x.baseName === 'string' ? x.baseName : undefined,
        runNumber: typeof x.runNumber === 'number' ? x.runNumber : 1,
        size: Number(x.size || 100000),
        phases: Number(x.phases ?? 2),
        p1Target: Number(x.p1Target ?? 8),
        p2Target: Number(x.p2Target ?? 5),
        dailyLoss: Number(x.dailyLoss ?? 5),
        maxLoss: Number(x.maxLoss ?? 10),
        ddType: x.ddType === 'trailing' ? 'trailing' : 'static',
        minDays: Number(x.minDays ?? 0),
        consistency: Number(x.consistency ?? 0),
        currentPhase: Number(x.currentPhase ?? 1),
        status:
          x.status === 'FUNDED' || x.status === 'FAILED' ? x.status : 'ACTIVE',
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, challengesPath);
  }

  let records: ChallengeRecord[] = [];
  const recordsPath = `users/${uid}/records`;
  try {
    const q = query(
      collection(db, 'users', uid, 'records'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    records = snap.docs
      .map((d) => {
        const x = d.data();
        return {
          id: String(x.id || d.id),
          challengeId: String(x.challengeId || ''),
          name: String(x.name || 'Challenge'),
          size: Number(x.size || 100000),
          phases: Number(x.phases ?? 2),
          ddType: (x.ddType === 'trailing' ? 'trailing' : 'static') as 'static' | 'trailing',
          outcome: (x.outcome === 'MASTER_PASSED' ? 'MASTER_PASSED' : 'FAILED') as
            | 'MASTER_PASSED'
            | 'FAILED',
          completedAtBarTime: Number(x.completedAtBarTime || 0),
          savedAtIso: String(x.savedAtIso || ''),
          finalEquity: Number(x.finalEquity || 0),
          netProfit: Number(x.netProfit || 0),
          returnPct: Number(x.returnPct || 0),
          tradesCount: Number(x.tradesCount || 0),
          winRate: Number(x.winRate || 0),
          profitFactor: String(x.profitFactor || '0.00'),
          maxDDPct: Number(x.maxDDPct || 0),
          tradingDays: Number(x.tradingDays || 0),
        };
      })
      .sort((a, b) => b.savedAtIso.localeCompare(a.savedAtIso));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, recordsPath);
  }

  let vault: SavedWinningSetup[] = [];
  const vaultPath = `users/${uid}/vault`;
  try {
    const q = query(
      collection(db, 'users', uid, 'vault'),
      where('ownerId', '==', uid),
      limit(30)
    );
    const snap = await getDocs(q);
    vault = snap.docs.map((d) => {
      const x = d.data();
      const sym = sanitizeSymbol(x.symbol);
      return {
        id: String(x.id || d.id),
        fingerprint: String(x.fingerprint || d.id),
        name: String(x.name || 'Saved Setup'),
        source: VALID_SOURCES.includes(x.source) ? x.source : 'backtest',
        symbol: sym,
        isCustomCSV: Boolean(x.isCustomCSV),
        timeframe: sanitizeTF(x.timeframe),
        strategyParams: sanitizeStrategyParams(x.strategyParams as StrategyParams),
        executionSettings: sanitizeExecutionSettings(
          x.executionSettings as ExecutionSettings,
          sym
        ),
        wins: Number(x.wins || 0),
        trades: Number(x.trades || 0),
        winRatePct: Number(x.winRatePct || 0),
        profitFactor: Number(x.profitFactor || 0),
        netPnlDollars: Number(x.netPnlDollars || 0),
        maxDdPct: Number(x.maxDdPct || 0),
        passedCount: Number(x.passedCount || 0),
        breachedCount: Number(x.breachedCount || 0),
        pinned: Boolean(x.pinned),
        savedAtIso: String(x.savedAtIso || ''),
        updatedAtIso: String(x.updatedAtIso || ''),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, vaultPath);
  }

  let terminalConfig: Partial<PersistedTerminalConfig> | null = null;
  const settingsPath = `users/${uid}/settings/terminal`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'settings', 'terminal'));
    if (snap.exists()) {
      const x = snap.data();
      const sym = sanitizeSymbol(x.symbol);
      terminalConfig = {
        symbol: sym,
        startYear: typeof x.startYear === 'string' ? x.startYear : '2022-01-03',
        endYear: typeof x.endYear === 'string' ? x.endYear : '2025-12-31',
        activeTF: sanitizeTF(x.activeTF),
        mode: x.mode === 'auto' ? 'auto' : 'manual',
        autoRestartMaster: Boolean(x.autoRestartMaster),
        autoRestartBreach: Boolean(x.autoRestartBreach),
        autoApplyPreset: Boolean(x.autoApplyPreset),
        autoSaveWinners: Boolean(x.autoSaveWinners),
        manualSizeMode: x.manualSizeMode === 'units' ? 'units' : 'risk',
        tradeUnits: typeof x.tradeUnits === 'string' ? x.tradeUnits : '1',
        manualSL: typeof x.manualSL === 'string' ? x.manualSL : '',
        manualTP: typeof x.manualTP === 'string' ? x.manualTP : '',
        playSpeedManual: Number(x.playSpeedManual ?? 300),
        playSpeedAuto: Number(x.playSpeedAuto ?? 60),
        showSessions: Boolean(x.showSessions),
        subPaneMode: VALID_SUBPANES.includes(x.subPaneMode) ? x.subPaneMode : 'rsi',
        indicators: sanitizeIndicators(x.indicators as IndicatorFlags),
        strategyParams: sanitizeStrategyParams(x.strategyParams as StrategyParams),
        executionSettings: sanitizeExecutionSettings(
          x.executionSettings as ExecutionSettings,
          sym
        ),
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, settingsPath);
  }

  return {
    activeChallengeId,
    challenges,
    records,
    vault,
    terminalConfig,
  };
}

export async function upsertChallengeCloud(
  uid: string,
  ch: ChallengeConfig
): Promise<void> {
  const id = toValidFirestoreId(ch.id, 'ch');
  const path = `users/${uid}/challenges/${id}`;
  const ref = doc(db, 'users', uid, 'challenges', id);
  const payload = {
    id,
    ownerId: uid,
    name: clampStr(ch.name, 120, 'Challenge'),
    baseName: clampStr(ch.baseName || ch.name, 120, 'Challenge'),
    runNumber: clampInt(ch.runNumber ?? 1, 1, 10000, 1),
    size: clampNum(ch.size, 100, 100000000, 100000),
    phases: clampInt(ch.phases, 0, 3, 2),
    p1Target: clampNum(ch.p1Target, 0, 100, 8),
    p2Target: clampNum(ch.p2Target, 0, 100, 5),
    dailyLoss: clampNum(ch.dailyLoss, 0.1, 50, 5),
    maxLoss: clampNum(ch.maxLoss, 0.1, 80, 10),
    ddType: ch.ddType === 'trailing' ? 'trailing' : 'static',
    minDays: clampInt(ch.minDays, 0, 365, 0),
    consistency: clampNum(ch.consistency, 0, 100, 0),
    currentPhase: clampInt(ch.currentPhase, 0, 3, 1),
    status: ch.status === 'FUNDED' || ch.status === 'FAILED' ? ch.status : 'ACTIVE',
  };

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }
    const prev = snap.data();
    if (prev?.status === 'FAILED') {
      // Terminal state locked by security rules
      return;
    }
    await updateDoc(ref, {
      name: payload.name,
      baseName: payload.baseName,
      runNumber: payload.runNumber,
      size: payload.size,
      phases: payload.phases,
      p1Target: payload.p1Target,
      p2Target: payload.p2Target,
      dailyLoss: payload.dailyLoss,
      maxLoss: payload.maxLoss,
      ddType: payload.ddType,
      minDays: payload.minDays,
      consistency: payload.consistency,
      currentPhase: payload.currentPhase,
      status: payload.status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteChallengeCloud(uid: string, challengeId: string): Promise<void> {
  const id = toValidFirestoreId(challengeId, 'ch');
  const path = `users/${uid}/challenges/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'challenges', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function createChallengeRecordCloud(
  uid: string,
  rec: ChallengeRecord
): Promise<void> {
  const id = toValidFirestoreId(rec.id, 'rec');
  const path = `users/${uid}/records/${id}`;
  const ref = doc(db, 'users', uid, 'records', id);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) return; // Immutable after creation
    await setDoc(ref, {
      id,
      ownerId: uid,
      challengeId: toValidFirestoreId(rec.challengeId, 'ch'),
      name: clampStr(rec.name, 120, 'Challenge'),
      size: clampNum(rec.size, 100, 100000000, 100000),
      phases: clampInt(rec.phases, 0, 3, 2),
      ddType: rec.ddType === 'trailing' ? 'trailing' : 'static',
      outcome: rec.outcome === 'MASTER_PASSED' ? 'MASTER_PASSED' : 'FAILED',
      completedAtBarTime: Number.isFinite(rec.completedAtBarTime) ? rec.completedAtBarTime : 0,
      savedAtIso: clampStr(rec.savedAtIso, 40, new Date().toISOString()),
      finalEquity: Number.isFinite(rec.finalEquity) ? rec.finalEquity : 0,
      netProfit: Number.isFinite(rec.netProfit) ? rec.netProfit : 0,
      returnPct: Number.isFinite(rec.returnPct) ? rec.returnPct : 0,
      tradesCount: clampInt(rec.tradesCount, 0, 1000000, 0),
      winRate: clampNum(rec.winRate, 0, 100, 0),
      profitFactor: clampStr(rec.profitFactor, 24, '0.00'),
      maxDDPct: clampNum(rec.maxDDPct, 0, 100, 0),
      tradingDays: clampInt(rec.tradingDays, 0, 36500, 0),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteChallengeRecordCloud(uid: string, recordId: string): Promise<void> {
  const id = toValidFirestoreId(recordId, 'rec');
  const path = `users/${uid}/records/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'records', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function upsertWinningSetupCloud(
  uid: string,
  item: SavedWinningSetup
): Promise<void> {
  const id = toValidFirestoreId(item.id, 'win');
  const path = `users/${uid}/vault/${id}`;
  const ref = doc(db, 'users', uid, 'vault', id);
  const symbol = sanitizeSymbol(item.symbol);
  const strategyParams = sanitizeStrategyParams(item.strategyParams);
  const executionSettings = sanitizeExecutionSettings(item.executionSettings, symbol);

  const coreFields = {
    name: clampStr(item.name, 120, 'Saved Setup'),
    source: VALID_SOURCES.includes(item.source) ? item.source : 'backtest',
    strategyParams,
    executionSettings,
    wins: clampInt(item.wins, 0, 1000000, 0),
    trades: clampInt(item.trades, 0, 1000000, 0),
    winRatePct: +clampNum(item.winRatePct, 0, 100, 0).toFixed(2),
    profitFactor: +clampNum(item.profitFactor, 0, 1000, 0).toFixed(2),
    netPnlDollars: +clampNum(item.netPnlDollars, -100000000, 100000000, 0).toFixed(2),
    maxDdPct: +clampNum(item.maxDdPct, 0, 100, 0).toFixed(2),
    passedCount: clampInt(item.passedCount, 0, 100000, 0),
    breachedCount: clampInt(item.breachedCount, 0, 100000, 0),
    pinned: Boolean(item.pinned),
    updatedAtIso: clampStr(item.updatedAtIso, 40, new Date().toISOString()),
  };

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        ownerId: uid,
        fingerprint: clampStr(item.fingerprint, 512, id),
        symbol,
        isCustomCSV: Boolean(item.isCustomCSV),
        timeframe: sanitizeTF(item.timeframe),
        savedAtIso: clampStr(item.savedAtIso, 40, new Date().toISOString()),
        ...coreFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }
    await updateDoc(ref, {
      ...coreFields,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteWinningSetupCloud(uid: string, setupId: string): Promise<void> {
  const id = toValidFirestoreId(setupId, 'win');
  const path = `users/${uid}/vault/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'vault', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveTerminalSettingsCloud(
  uid: string,
  cfg: PersistedTerminalConfig
): Promise<void> {
  const path = `users/${uid}/settings/terminal`;
  const ref = doc(db, 'users', uid, 'settings', 'terminal');
  const symbol = sanitizeSymbol(cfg.symbol);

  const fields = {
    symbol,
    startYear: clampStr(cfg.startYear, 20, '2022-01-03'),
    endYear: clampStr(cfg.endYear, 20, '2025-12-31'),
    activeTF: sanitizeTF(cfg.activeTF),
    mode: cfg.mode === 'auto' ? 'auto' : 'manual',
    autoRestartMaster: Boolean(cfg.autoRestartMaster),
    autoRestartBreach: Boolean(cfg.autoRestartBreach ?? true),
    autoApplyPreset: Boolean(cfg.autoApplyPreset ?? true),
    autoSaveWinners: Boolean(cfg.autoSaveWinners ?? false),
    manualSizeMode: cfg.manualSizeMode === 'units' ? 'units' : 'risk',
    tradeUnits: clampStr(cfg.tradeUnits, 32, '1'),
    manualSL: clampStr(cfg.manualSL, 32, ''),
    manualTP: clampStr(cfg.manualTP, 32, ''),
    playSpeedManual: clampNum(cfg.playSpeedManual, 1, 10000, 300),
    playSpeedAuto: clampNum(cfg.playSpeedAuto, 1, 10000, 60),
    showSessions: Boolean(cfg.showSessions),
    subPaneMode: VALID_SUBPANES.includes(cfg.subPaneMode) ? cfg.subPaneMode : 'rsi',
    indicators: sanitizeIndicators(cfg.indicators),
    strategyParams: sanitizeStrategyParams(cfg.strategyParams),
    executionSettings: sanitizeExecutionSettings(cfg.executionSettings, symbol),
  };

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }
    await updateDoc(ref, {
      ...fields,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
