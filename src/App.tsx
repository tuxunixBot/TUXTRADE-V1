import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { ChartWorkspace, type ChartWorkspaceHandle } from './components/ChartWorkspace';
import { ControlSidebar } from './components/ControlSidebar';
import { DrawToolbar } from './components/DrawToolbar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ProStrategyDock } from './components/ProStrategyDock';
import { TopNavAndClocks } from './components/TopNavAndClocks';
import { signInWithGoogle, signOutGoogle, subscribeAuth } from './lib/firebase';
import { lazyNamedWithRetry } from './utils/lazyWithRetry';

const ChallengesView = lazyNamedWithRetry(
  () => import('./components/ChallengesView'),
  'ChallengesView'
);
const GoogleTasksDrawer = lazyNamedWithRetry(
  () => import('./components/GoogleTasksDrawer'),
  'GoogleTasksDrawer'
);
const StatsAndHistory = lazyNamedWithRetry(
  () => import('./components/StatsAndHistory'),
  'StatsAndHistory'
);
const StrategyLabPanel = lazyNamedWithRetry(
  () => import('./components/StrategyLabPanel'),
  'StrategyLabPanel'
);
const VpZonesSRView = lazyNamedWithRetry(
  () => import('./components/VpZonesSRView'),
  'VpZonesSRView'
);
import type {
  AppPage,
  ChallengeConfig,
  ChallengeRecord,
  ClosedTrade,
  DrawingItem,
  DrawTool,
  EquityPoint,
  ExecutionSettings,
  IndicatorFlags,
  OHLCBar,
  OpenPosition,
  PendingICTSetup,
  PendingMSSSetup,
  ReplayMode,
  StrategyId,
  StrategyOverlayLine,
  StrategyParams,
  SubPaneMode,
  SymbolCode,
  Timeframe,
} from './types/trading';
import {
  cloneChallengeForNextRun,
  FP_PRESETS,
  loadChallengeRecordsFromStorage,
  loadChallengesFromStorage,
  saveChallengeRecordsToStorage,
  saveChallengesToStorage,
  type FPPresetKey,
} from './utils/challenges';
import { getFPTradingDayKey } from './utils/indicators';
import {
  formatUnixTime,
  HIST_YEAR_OPTIONS,
  INSTRUMENT_SPECS,
  normalizeHistYear,
  parseCSVMarketData,
  resampleBars,
  resolveHistYearBounds,
  tfSeconds,
} from './utils/marketData';
import {
  fetchHistoricalRangeOHLC,
  fetchLiveOHLC,
  subscribeLiveMarketFeed,
} from './utils/liveMarketFeed';
import {
  applyEntrySlippage,
  applyExitSlippage,
  DEFAULT_EXECUTION_BY_SYMBOL,
  evaluatePreTradeRiskGate,
} from './utils/riskGate';
import { runAllStrategiesBenchmark, type StrategyBenchmarkRow } from './utils/benchmark';
import {
  calcRiskSizedUnits,
  evaluateStrategyBar,
  resolveStrategyUnits,
  type StrategySignal,
} from './utils/strategies';
import { getChallengeAdjustedPreset } from './utils/strategyPresets';
import {
  loadCustomCSVBarsFromIDB,
  loadRunningSession,
  loadTerminalConfig,
  saveCustomCSVBarsToIDB,
  saveRunningSession,
  saveTerminalConfig,
} from './utils/sessionStorage';
import {
  clearUnpinnedWinningSetups,
  deleteWinningSetup,
  loadWinningVault,
  saveWinningVault,
  sortWinningVault,
  togglePinWinningSetup,
  upsertWinningSetup,
  type SavedWinningSetup,
  type WinningSetupCandidate,
} from './utils/winningVault';

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'warn' | 'error';
}

const VALID_STRATEGIES: StrategyId[] = [
  'ict',
  'crt',
  'sr',
  'session',
  'mss_retest',
  'mss_momentum',
];

const VALID_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M'];

function resolveValidSymbol(raw: unknown): SymbolCode {
  return typeof raw === 'string' && raw in INSTRUMENT_SPECS ? (raw as SymbolCode) : 'XAUUSD';
}

function resolveValidTimeframe(raw: unknown): Timeframe {
  return typeof raw === 'string' && (VALID_TIMEFRAMES as string[]).includes(raw)
    ? (raw as Timeframe)
    : '5m';
}

export default function App() {
  const chartRef = useRef<ChartWorkspaceHandle>(null);
  const [initCfg] = useState(() => loadTerminalConfig());
  const [initSession] = useState(() => loadRunningSession());
  const initSessionRef = useRef(initSession);

  // Page & Top bar state
  const [currentPage, setCurrentPage] = useState<AppPage>('terminal');
  const [ftmPresetRequestKey, setFtmPresetRequestKey] = useState(0);
  const [showSessions, setShowSessions] = useState(initCfg?.showSessions ?? true);
  const [statusText, setStatusText] = useState('Ready');
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [strategyBenchmarkRows, setStrategyBenchmarkRows] = useState<StrategyBenchmarkRow[]>([]);
  const [isBenchmarking, setIsBenchmarking] = useState(false);

  // Firebase Auth, Google Tasks token (in-memory only), and cloud sync refs
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [workspaceToken, setWorkspaceToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [tasksDrawerOpen, setTasksDrawerOpen] = useState(false);
  const cloudHydratedUidRef = useRef<string | null>(null);
  const syncedChallengeHashesRef = useRef<Map<string, string>>(new Map());
  const syncedRecordIdsRef = useRef<Set<string>>(new Set());
  const syncedVaultHashesRef = useRef<Map<string, string>>(new Map());
  const lastSyncedActiveChallengeRef = useRef<string>('');
  const lastSyncedConfigHashRef = useRef<string>('');

  const pushToast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-4), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  // Market data state (Kaggle XAUUSD 2004-2026 + Live Real-Time)
  const [symbol, setSymbol] = useState<SymbolCode>(() => resolveValidSymbol(initCfg?.symbol));
  const [startYear, setStartYear] = useState(() => {
    const raw = initCfg?.startYear;
    if (raw === 'live') return 'live';
    return normalizeHistYear(raw, '2004');
  });
  const [endYear, setEndYear] = useState(() => normalizeHistYear(initCfg?.endYear, '2026'));
  const [activeTF, setActiveTF] = useState<Timeframe>(() => resolveValidTimeframe(initCfg?.activeTF));
  const [isCustomCSV, setIsCustomCSV] = useState(false);
  const [customCsvMult, setCustomCsvMult] = useState<number>(
    typeof initCfg?.customCsvMult === 'number' && initCfg.customCsvMult > 0
      ? initCfg.customCsvMult
      : 100
  );
  const [loadingHistorical, setLoadingHistorical] = useState(false);
  const [loadingLiveFeed, setLoadingLiveFeed] = useState(false);
  const [liveFeedSource, setLiveFeedSource] = useState<string | null>(null);
  const [periodChosen, setPeriodChosen] = useState(false);
  const periodChosenRef = useRef(false);
  const isLoadingDataset = loadingHistorical || loadingLiveFeed;
  const datasetLoadSeqRef = useRef(0);

  const rawBaseBarsRef = useRef<OHLCBar[]>([]);
  const nativeStepSecRef = useRef<number>(300);
  const allBarsRef = useRef<OHLCBar[]>([]);
  const [allBarsState, setAllBarsState] = useState<OHLCBar[]>([]);
  const [visibleCount, setVisibleCount] = useState(0);
  const visibleCountRef = useRef(0);

  // Indicators & Drawing state
  const [indicators, setIndicators] = useState<IndicatorFlags>(() => ({
    fvg: true,
    pdhl: true,
    swings: false,
    patterns: true,
    ema20: false,
    ema50: false,
    ema200: false,
    bb: false,
    vwap: false,
    ...(initCfg?.indicators && typeof initCfg.indicators === 'object' ? initCfg.indicators : {}),
  }));
  const [subPaneMode, setSubPaneMode] = useState<SubPaneMode>(initCfg?.subPaneMode ?? 'rsi');
  const [drawTool, setDrawTool] = useState<DrawTool>('cursor');
  const [magnetSnap, setMagnetSnap] = useState(true);
  const [drawColor, setDrawColor] = useState('#f59e0b');
  const [drawings, setDrawings] = useState<DrawingItem[]>(() =>
    Array.isArray(initCfg?.drawings)
      ? initCfg.drawings.filter(
          (d): d is DrawingItem =>
            Boolean(
              d &&
                typeof d === 'object' &&
                d.p1 &&
                typeof d.p1.time === 'number' &&
                typeof d.p1.price === 'number'
            )
        )
      : []
  );
  const [selectedDrawIdx, setSelectedDrawIdx] = useState(-1);

  // Challenges & Records storage
  const [initialStorage] = useState(() => loadChallengesFromStorage());
  const [challenges, setChallenges] = useState<ChallengeConfig[]>(initialStorage.challenges);
  const [activeChallengeId, setActiveChallengeId] = useState<string>(initialStorage.activeId);
  const [challengeRecords, setChallengeRecords] = useState<ChallengeRecord[]>(() =>
    loadChallengeRecordsFromStorage()
  );

  const challengesRef = useRef(challenges);
  challengesRef.current = challenges;
  const activeChallengeIdRef = useRef(activeChallengeId);
  activeChallengeIdRef.current = activeChallengeId;
  const challengeRecordsRef = useRef(challengeRecords);
  challengeRecordsRef.current = challengeRecords;

  const getActiveChallenge = useCallback((): ChallengeConfig => {
    return (
      challengesRef.current.find((c) => c.id === activeChallengeIdRef.current) ||
      challengesRef.current[0]
    );
  }, []);

  // Simulation / Trading engine refs + state
  const [mode, setMode] = useState<ReplayMode>(initCfg?.mode ?? 'manual');
  const modeRef = useRef<ReplayMode>(initCfg?.mode ?? 'manual');
  modeRef.current = mode;

  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  const playTimerRef = useRef<number | null>(null);

  const [isInstantRunning, setIsInstantRunning] = useState(false);
  const isInstantRunningRef = useRef(false);
  isInstantRunningRef.current = isInstantRunning;
  const instantRunCancelRef = useRef(false);
  const instantTimerRef = useRef<number | null>(null);

  const [autoRestartMaster, setAutoRestartMaster] = useState(initCfg?.autoRestartMaster ?? true);
  const autoRestartMasterRef = useRef(initCfg?.autoRestartMaster ?? true);
  autoRestartMasterRef.current = autoRestartMaster;
  const [autoRestartBreach, setAutoRestartBreach] = useState(initCfg?.autoRestartBreach ?? true);
  const autoRestartBreachRef = useRef(initCfg?.autoRestartBreach ?? true);
  autoRestartBreachRef.current = autoRestartBreach;
  const [autoApplyPreset, setAutoApplyPreset] = useState(initCfg?.autoApplyPreset ?? true);
  const autoSaveWinners = false;

  const [winningVault, setWinningVault] = useState<SavedWinningSetup[]>(() => loadWinningVault());
  const winningVaultRef = useRef(winningVault);
  winningVaultRef.current = winningVault;

  const [manualSizeMode, setManualSizeMode] = useState<'risk' | 'units'>(
    initCfg?.manualSizeMode ?? 'risk'
  );
  const [tradeUnits, setTradeUnits] = useState(initCfg?.tradeUnits ?? '1');
  const [manualSL, setManualSL] = useState(initCfg?.manualSL ?? '');
  const [manualTP, setManualTP] = useState(initCfg?.manualTP ?? '');
  const [playSpeedManual, setPlaySpeedManual] = useState(initCfg?.playSpeedManual ?? 300);
  const [playSpeedAuto, setPlaySpeedAuto] = useState(initCfg?.playSpeedAuto ?? 60);

  const [strategyParams, setStrategyParams] = useState<StrategyParams>(() => {
    const saved = initCfg?.strategyParams;
    const rawStrat = saved?.strategy as string | undefined;
    const safeStrat: StrategyId =
      rawStrat && (VALID_STRATEGIES as string[]).includes(rawStrat)
        ? (rawStrat as StrategyId)
        : 'mss_retest';
    return {
      strategy: safeStrat,
      direction: saved?.direction ?? 'both',
      ictLookback: saved?.ictLookback ?? 24,
      ictKillzone: saved?.ictKillzone ?? true,
      crtMode: saved?.crtMode ?? 'htf',
      crtBars: saved?.crtBars ?? 24,
      srPivot: saved?.srPivot ?? 7,
      srTol: saved?.srTol ?? 0.18,
      mssLookback: saved?.mssLookback ?? 18,
      mssConfirmBars: saved?.mssConfirmBars ?? 8,
      htfBiasFilter: saved?.htfBiasFilter ?? true,
      partialTP: saved?.partialTP ?? true,
      atrRegimeGuard: saved?.atrRegimeGuard ?? true,
      sizingMode: saved?.sizingMode === 'lots' ? 'lots' : 'risk',
      fixedLots: typeof saved?.fixedLots === 'number' ? saved.fixedLots : 1.0,
      riskPct: saved?.riskPct ?? 0.75,
      minRR: saved?.minRR ?? 2.0,
      autoBE: saved?.autoBE ?? true,
      maxDayTrades: saved?.maxDayTrades ?? 3,
    };
  });
  const strategyParamsRef = useRef(strategyParams);
  strategyParamsRef.current = strategyParams;

  const [executionSettings, setExecutionSettings] = useState<ExecutionSettings>(() => ({
    commissionPerUnit: DEFAULT_EXECUTION_BY_SYMBOL.XAUUSD.commissionPerUnit,
    slippagePts: DEFAULT_EXECUTION_BY_SYMBOL.XAUUSD.slippagePts,
    riskGateEnabled: true,
    maxRiskPctGate: 2.0,
    dailyBufferPct: 0.5,
    ...(initCfg?.executionSettings || {}),
  }));
  const executionSettingsRef = useRef(executionSettings);
  executionSettingsRef.current = executionSettings;

  const cashEquityRef = useRef(100000);
  const dayOpenHighWaterRef = useRef(100000);
  const challengePeakEqRef = useRef(100000);
  const challengeDayKeyRef = useRef<number | null>(null);
  const dayRealizedPnlRef = useRef(0);
  const challengeLockedRef = useRef(false);
  const tradingDaysRef = useRef<Set<number>>(new Set());
  const dayTradeCountsRef = useRef<Map<number, number>>(new Map());
  const pendingICTRef = useRef<PendingICTSetup | null>(null);
  const pendingMSSRef = useRef<PendingMSSSetup | null>(null);
  const pendingStrategySignalRef = useRef<StrategySignal | null>(null);
  const openPosRef = useRef<OpenPosition | null>(null);
  const tradesRef = useRef<ClosedTrade[]>([]);
  const phaseTradesRef = useRef<ClosedTrade[]>([]);
  const phasePeakEqRef = useRef(100000);
  const phaseMaxDDRatioRef = useRef(0);
  const equityCurveRef = useRef<EquityPoint[]>([]);
  const stratOverlaysRef = useRef<StrategyOverlayLine[]>([]);
  const masterPassCountRef = useRef(0);
  const breachCountRef = useRef(0);
  const riskGateBlockedCountRef = useRef(0);
  const runStatsRef = useRef({
    trades: 0,
    wins: 0,
    grossWin: 0,
    grossLoss: 0,
    netPnl: 0,
    maxDdPct: 0,
  });

  // Reactive UI snapshot states
  const [cashEquity, setCashEquity] = useState(100000);
  const [dayOpenHighWater, setDayOpenHighWater] = useState(100000);
  const [challengePeakEq, setChallengePeakEq] = useState(100000);
  const [tradingDaysCount, setTradingDaysCount] = useState(0);
  const [challengeLocked, setChallengeLocked] = useState(false);
  const [openPosition, setOpenPosition] = useState<OpenPosition | null>(null);
  const [trades, setTrades] = useState<ClosedTrade[]>([]);
  const [equityCurve, setEquityCurve] = useState<EquityPoint[]>([]);
  const [masterPassCount, setMasterPassCount] = useState(0);
  const [breachCount, setBreachCount] = useState(0);
  const [riskGateBlockedCount, setRiskGateBlockedCount] = useState(0);

  const isCustomCSVRef = useRef(isCustomCSV);
  isCustomCSVRef.current = isCustomCSV;
  const customCsvMultRef = useRef(customCsvMult);
  customCsvMultRef.current = customCsvMult;
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;
  const startYearRef = useRef(startYear);
  startYearRef.current = startYear;
  const endYearRef = useRef(endYear);
  endYearRef.current = endYear;
  const activeTFRef = useRef(activeTF);
  activeTFRef.current = activeTF;
  const bootCompleteRef = useRef(false);
  const lastPlayUiSyncRef = useRef(0);
  const lastPlaySaveAtRef = useRef(0);

  const getMultiplier = useCallback(() => {
    return isCustomCSVRef.current
      ? customCsvMultRef.current
      : INSTRUMENT_SPECS[symbolRef.current]?.mult || 1;
  }, []);

  const getCurrentEquity = useCallback(
    (px: number) => {
      const pos = openPosRef.current;
      if (!pos) return cashEquityRef.current;
      const diff = pos.side === 'LONG' ? px - pos.entryPrice : pos.entryPrice - px;
      return cashEquityRef.current + diff * pos.units * getMultiplier();
    },
    [getMultiplier]
  );

  const syncUIToEngine = useCallback(() => {
    setVisibleCount(visibleCountRef.current);
    setCashEquity(cashEquityRef.current);
    setDayOpenHighWater(dayOpenHighWaterRef.current);
    setChallengePeakEq(challengePeakEqRef.current);
    setTradingDaysCount(tradingDaysRef.current.size);
    setChallengeLocked(challengeLockedRef.current);
    setOpenPosition(openPosRef.current ? { ...openPosRef.current } : null);
    setTrades([...tradesRef.current]);
    setEquityCurve([...equityCurveRef.current]);
    setMasterPassCount(masterPassCountRef.current);
    setBreachCount(breachCountRef.current);
    setRiskGateBlockedCount(riskGateBlockedCountRef.current);
    setChallenges(challengesRef.current);
    setActiveChallengeId(activeChallengeIdRef.current);
    setChallengeRecords(challengeRecordsRef.current);
    chartRef.current?.setMarkersAndLines(
      tradesRef.current,
      openPosRef.current,
      stratOverlaysRef.current
    );
  }, []);

  const appendEquityPoint = useCallback((time: number, value: number) => {
    const arr = equityCurveRef.current;
    if (arr.length > 0 && arr[arr.length - 1].time === time) {
      arr[arr.length - 1].value = value;
    } else {
      arr.push({ time, value });
    }
    if (arr.length > 2200) {
      const keepTail = 700;
      const headEnd = arr.length - keepTail;
      const compacted: EquityPoint[] = [arr[0]];
      for (let i = 1; i < headEnd; i += 2) {
        const a = arr[i];
        const b = arr[i + 1];
        if (!b || i + 1 >= headEnd) {
          compacted.push(a);
        } else {
          const prevV = compacted[compacted.length - 1].value;
          compacted.push(Math.abs(b.value - prevV) >= Math.abs(a.value - prevV) ? b : a);
        }
      }
      for (let i = headEnd; i < arr.length; i++) {
        compacted.push(arr[i]);
      }
      equityCurveRef.current = compacted;
    }
  }, []);

  const persistSessionNow = useCallback((wasRunning = false) => {
    if (!bootCompleteRef.current || allBarsRef.current.length === 0) return;
    saveRunningSession({
      version: 1,
      savedAt: Date.now(),
      symbol: symbolRef.current,
      startYear: startYearRef.current,
      endYear: endYearRef.current,
      activeTF: activeTFRef.current,
      isCustomCSV: isCustomCSVRef.current,
      nativeStepSec: nativeStepSecRef.current,
      mode: modeRef.current,
      activeChallengeId: activeChallengeIdRef.current,
      visibleCount: visibleCountRef.current,
      cashEquity: cashEquityRef.current,
      dayOpenHighWater: dayOpenHighWaterRef.current,
      challengePeakEq: challengePeakEqRef.current,
      phasePeakEq: phasePeakEqRef.current,
      phaseMaxDDRatio: phaseMaxDDRatioRef.current,
      challengeDayKey: challengeDayKeyRef.current,
      dayRealizedPnl: dayRealizedPnlRef.current,
      challengeLocked: challengeLockedRef.current,
      tradingDays: Array.from(tradingDaysRef.current),
      dayTradeCounts: Array.from(dayTradeCountsRef.current.entries()),
      pendingICT: pendingICTRef.current,
      pendingMSS: pendingMSSRef.current,
      openPosition: openPosRef.current,
      trades: tradesRef.current,
      phaseTrades: phaseTradesRef.current,
      equityCurve: equityCurveRef.current,
      masterPassCount: masterPassCountRef.current,
      breachCount: breachCountRef.current,
      riskGateBlockedCount: riskGateBlockedCountRef.current,
      wasRunning,
    });
  }, []);

  const stopPlay = useCallback(() => {
    if (playTimerRef.current !== null) {
      window.clearInterval(playTimerRef.current);
      playTimerRef.current = null;
    }
    if (isPlayingRef.current) {
      isPlayingRef.current = false;
      setIsPlaying(false);
      persistSessionNow(false);
    } else {
      setIsPlaying(false);
    }
  }, [persistSessionNow]);

  const stopInstantRun = useCallback(() => {
    instantRunCancelRef.current = true;
    if (instantTimerRef.current !== null) {
      window.clearTimeout(instantTimerRef.current);
      instantTimerRef.current = null;
    }
    if (isInstantRunningRef.current) {
      isInstantRunningRef.current = false;
      setIsInstantRunning(false);
      persistSessionNow(false);
    } else {
      setIsInstantRunning(false);
    }
  }, [persistSessionNow]);

  const executeClose = useCallback(
    (exitPrice: number, exitTime: number, exitReason: string) => {
      const pos = openPosRef.current;
      if (!pos) return;
      const exec = executionSettingsRef.current;
      const mult = getMultiplier();
      const fillExit = applyExitSlippage(pos.side, exitPrice, exec.slippagePts);
      const grossDiff =
        pos.side === 'LONG' ? exitPrice - pos.grossEntryPrice : pos.grossEntryPrice - exitPrice;
      const grossPnl = grossDiff * pos.units * mult;
      const fillDiff =
        pos.side === 'LONG' ? fillExit - pos.entryPrice : pos.entryPrice - fillExit;
      const netBeforeComm = fillDiff * pos.units * mult;
      const pnl = netBeforeComm - pos.entryFee;
      const fees = grossPnl - pnl;

      cashEquityRef.current += pnl;
      dayRealizedPnlRef.current += pnl;
      tradingDaysRef.current.add(getFPTradingDayKey(exitTime));

      const closed: ClosedTrade = {
        side: pos.side,
        units: pos.units,
        entryTime: pos.entryTime,
        entryPrice: pos.entryPrice,
        exitTime,
        exitPrice: fillExit,
        reason: `${pos.setupReason} → ${exitReason}`,
        grossPnl,
        fees,
        pnl,
      };
      tradesRef.current.push(closed);
      phaseTradesRef.current.push(closed);
      if (modeRef.current === 'auto') {
        const rs = runStatsRef.current;
        rs.trades += 1;
        if (pnl > 0) {
          rs.wins += 1;
          rs.grossWin += pnl;
        } else {
          rs.grossLoss += Math.abs(pnl);
        }
        rs.netPnl += pnl;
      }
      openPosRef.current = null;
    },
    [getMultiplier]
  );

  const executePartialClose = useCallback(
    (exitPrice: number, exitTime: number) => {
      const pos = openPosRef.current;
      if (!pos || pos.partialTaken) return;
      const closeUnits = +(pos.units * 0.5).toFixed(2);
      if (closeUnits <= 0 || closeUnits >= pos.units) return;

      const exec = executionSettingsRef.current;
      const mult = getMultiplier();
      const fillExit = applyExitSlippage(pos.side, exitPrice, exec.slippagePts);
      const grossDiff =
        pos.side === 'LONG' ? exitPrice - pos.grossEntryPrice : pos.grossEntryPrice - exitPrice;
      const grossPnl = grossDiff * closeUnits * mult;
      const fillDiff =
        pos.side === 'LONG' ? fillExit - pos.entryPrice : pos.entryPrice - fillExit;
      const netBeforeComm = fillDiff * closeUnits * mult;
      const feePart = pos.entryFee * (closeUnits / pos.units);
      const pnl = netBeforeComm - feePart;
      const fees = grossPnl - pnl;

      cashEquityRef.current += pnl;
      dayRealizedPnlRef.current += pnl;
      tradingDaysRef.current.add(getFPTradingDayKey(exitTime));

      const closed: ClosedTrade = {
        side: pos.side,
        units: closeUnits,
        entryTime: pos.entryTime,
        entryPrice: pos.entryPrice,
        exitTime,
        exitPrice: fillExit,
        reason: `${pos.setupReason} → Partial 50% @1.5R`,
        grossPnl,
        fees,
        pnl,
      };
      tradesRef.current.push(closed);
      phaseTradesRef.current.push(closed);
      if (modeRef.current === 'auto') {
        const rs = runStatsRef.current;
        rs.trades += 1;
        if (pnl > 0) {
          rs.wins += 1;
          rs.grossWin += pnl;
        } else {
          rs.grossLoss += Math.abs(pnl);
        }
        rs.netPnl += pnl;
      }

      pos.units = +(pos.units - closeUnits).toFixed(2);
      pos.entryFee = Math.max(0, +(pos.entryFee - feePart).toFixed(2));
      pos.sl = pos.entryPrice;
      pos.movedBE = true;
      pos.partialTaken = true;
    },
    [getMultiplier]
  );

  const openTrade = useCallback(
    (
      side: 'LONG' | 'SHORT',
      price: number,
      time: number,
      units: number,
      sl: number | null,
      tp: number | null,
      setupReason = 'Manual'
    ) => {
      if (openPosRef.current || challengeLockedRef.current) return;
      const exec = executionSettingsRef.current;
      const fillEntry = applyEntrySlippage(side, price, exec.slippagePts);
      const entryFee = +(units * Math.max(0, exec.commissionPerUnit || 0)).toFixed(2);
      tradingDaysRef.current.add(getFPTradingDayKey(time));
      openPosRef.current = {
        side,
        entryPrice: fillEntry,
        grossEntryPrice: price,
        entryTime: time,
        units,
        originalUnits: units,
        sl,
        tp,
        initRiskDist: sl ? Math.abs(fillEntry - sl) : 0,
        movedBE: false,
        partialTaken: false,
        setupReason,
        entryFee,
      };
    },
    []
  );

  const recordChallengeOutcome = useCallback(
    (ch: ChallengeConfig, outcome: 'MASTER_PASSED' | 'FAILED', barTime: number, finalEq: number) => {
      const chTrades = phaseTradesRef.current;
      const wins = chTrades.filter((t) => t.pnl > 0);
      const gp = wins.reduce((s, t) => s + t.pnl, 0);
      const gl = Math.abs(chTrades.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
      const pf = gl > 0 ? (gp / gl).toFixed(2) : gp > 0 ? '∞' : '0.00';
      const netProfit = finalEq - ch.size;

      const rec: ChallengeRecord = {
        id: `rec_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        challengeId: ch.id,
        name: ch.name,
        size: ch.size,
        phases: ch.phases,
        ddType: ch.ddType,
        outcome,
        completedAtBarTime: barTime,
        savedAtIso: new Date().toISOString(),
        finalEquity: finalEq,
        netProfit,
        returnPct: (netProfit / ch.size) * 100,
        tradesCount: chTrades.length,
        winRate: chTrades.length ? (wins.length / chTrades.length) * 100 : 0,
        profitFactor: pf,
        maxDDPct: phaseMaxDDRatioRef.current * 100,
        tradingDays: tradingDaysRef.current.size,
      };

      const nextRecords = [rec, ...challengeRecordsRef.current].slice(0, 100);
      challengeRecordsRef.current = nextRecords;
      saveChallengeRecordsToStorage(nextRecords);
    },
    []
  );

  const checkChallengeRules = useCallback(
    (bar: OHLCBar, quietToasts = false) => {
      const ch = getActiveChallenge();
      if (!ch || challengeLockedRef.current) return;

      const dayKey = getFPTradingDayKey(bar.time);
      const mtm = getCurrentEquity(bar.close);
      if (dayKey !== challengeDayKeyRef.current) {
        challengeDayKeyRef.current = dayKey;
        dayRealizedPnlRef.current = 0;
        dayOpenHighWaterRef.current = Math.max(cashEquityRef.current, mtm);
      }

      if (mtm > phasePeakEqRef.current) phasePeakEqRef.current = mtm;
      if (phasePeakEqRef.current > 0) {
        const dd = (phasePeakEqRef.current - mtm) / phasePeakEqRef.current;
        if (dd > phaseMaxDDRatioRef.current) phaseMaxDDRatioRef.current = dd;
        if (dd * 100 > runStatsRef.current.maxDdPct) {
          runStatsRef.current.maxDdPct = dd * 100;
        }
      }

      const pos = openPosRef.current;
      const worstEq = pos
        ? getCurrentEquity(pos.side === 'LONG' ? bar.low : bar.high)
        : mtm;
      challengePeakEqRef.current = Math.max(challengePeakEqRef.current, mtm);

      const dailyFloor = dayOpenHighWaterRef.current - ch.size * (ch.dailyLoss / 100);
      let maxFloor = ch.size * (1 - ch.maxLoss / 100);
      if (ch.ddType === 'trailing') {
        maxFloor = Math.min(
          ch.size,
          Math.max(maxFloor, challengePeakEqRef.current - ch.size * (ch.maxLoss / 100))
        );
      }

      if (worstEq <= dailyFloor || worstEq <= maxFloor) {
        const reason = worstEq <= dailyFloor ? 'Daily Loss Breach' : 'Max Drawdown Breach';
        if (pos) {
          executeClose(pos.side === 'LONG' ? bar.low : bar.high, bar.time, reason);
        }
        recordChallengeOutcome(ch, 'FAILED', bar.time, cashEquityRef.current);
        breachCountRef.current += 1;

        const updatedWithFail = challengesRef.current.map((c) =>
          c.id === ch.id ? { ...c, status: 'FAILED' as const } : c
        );

        if (autoRestartBreachRef.current) {
          const nextCh = cloneChallengeForNextRun(ch);
          const nextList = [nextCh, ...updatedWithFail].slice(0, 40);
          challengesRef.current = nextList;
          activeChallengeIdRef.current = nextCh.id;
          saveChallengesToStorage(nextList, nextCh.id);

          // Reset account metrics for the fresh challenge while continuing replay
          challengeLockedRef.current = false;
          pendingICTRef.current = null;
          pendingMSSRef.current = null;
          pendingStrategySignalRef.current = null;
          dayRealizedPnlRef.current = 0;
          cashEquityRef.current = nextCh.size;
          dayOpenHighWaterRef.current = nextCh.size;
          challengePeakEqRef.current = nextCh.size;
          phasePeakEqRef.current = nextCh.size;
          phaseMaxDDRatioRef.current = 0;
          challengeDayKeyRef.current = getFPTradingDayKey(bar.time);
          tradingDaysRef.current.clear();
          dayTradeCountsRef.current.clear();
          phaseTradesRef.current = [];
          tradesRef.current = [];
          equityCurveRef.current = [{ time: bar.time, value: nextCh.size }];
          persistSessionNow(isPlayingRef.current || isInstantRunningRef.current);

          if (!quietToasts) {
            pushToast(
              `${reason} on ${ch.name}! Saved record & started ${nextCh.name}.`,
              'warn'
            );
          }
        } else {
          challengeLockedRef.current = true;
          challengesRef.current = updatedWithFail;
          saveChallengesToStorage(updatedWithFail, ch.id);
          stopPlay();
          persistSessionNow(false);
          pushToast(`${reason} on ${ch.name}!`, 'error');
        }
        return;
      }

      const tPct = ch.currentPhase === 1 ? ch.p1Target : ch.currentPhase === 2 ? ch.p2Target : 0;
      if (
        !openPosRef.current &&
        tPct > 0 &&
        ch.status === 'ACTIVE' &&
        cashEquityRef.current >= ch.size * (1 + tPct / 100) &&
        tradingDaysRef.current.size >= ch.minDays
      ) {
        if (ch.phases === 2 && ch.currentPhase === 1) {
          const updated = challengesRef.current.map((c) =>
            c.id === ch.id ? { ...c, currentPhase: 2 } : c
          );
          challengesRef.current = updated;
          saveChallengesToStorage(updated, ch.id);
          if (!quietToasts) {
            pushToast(`${ch.name}: Phase 1 Passed! Advancing to Phase 2.`, 'success');
          }
          cashEquityRef.current = ch.size;
          dayOpenHighWaterRef.current = ch.size;
          challengePeakEqRef.current = ch.size;
          phasePeakEqRef.current = ch.size;
          tradingDaysRef.current.clear();
          tradesRef.current = [];
          persistSessionNow(isPlayingRef.current || isInstantRunningRef.current);
        } else {
          // Passed to Master! Save previous challenge record permanently
          recordChallengeOutcome(ch, 'MASTER_PASSED', bar.time, cashEquityRef.current);
          masterPassCountRef.current += 1;

          const updatedWithPass = challengesRef.current.map((c) =>
            c.id === ch.id ? { ...c, status: 'FUNDED' as const, currentPhase: 0 } : c
          );

          if (autoRestartMasterRef.current) {
            const nextCh = cloneChallengeForNextRun(ch);
            const nextList = [nextCh, ...updatedWithPass].slice(0, 40);
            challengesRef.current = nextList;
            activeChallengeIdRef.current = nextCh.id;
            saveChallengesToStorage(nextList, nextCh.id);

            // Reset account metrics for the fresh challenge while continuing replay
            pendingICTRef.current = null;
            pendingMSSRef.current = null;
            pendingStrategySignalRef.current = null;
            dayRealizedPnlRef.current = 0;
            cashEquityRef.current = nextCh.size;
            dayOpenHighWaterRef.current = nextCh.size;
            challengePeakEqRef.current = nextCh.size;
            phasePeakEqRef.current = nextCh.size;
            phaseMaxDDRatioRef.current = 0;
            challengeDayKeyRef.current = getFPTradingDayKey(bar.time);
            tradingDaysRef.current.clear();
            dayTradeCountsRef.current.clear();
            phaseTradesRef.current = [];
            tradesRef.current = [];
            equityCurveRef.current = [{ time: bar.time, value: nextCh.size }];
            persistSessionNow(isPlayingRef.current || isInstantRunningRef.current);

            if (!quietToasts) {
              pushToast(
                `Master Unlocked! Saved record & started ${nextCh.name}.`,
                'success'
              );
            }
          } else {
            challengesRef.current = updatedWithPass;
            saveChallengesToStorage(updatedWithPass, ch.id);
            stopPlay();
            persistSessionNow(false);
            pushToast(`Master Funded Account Unlocked & Record Saved!`, 'success');
          }
        }
      }
    },
    [
      executeClose,
      getActiveChallenge,
      getCurrentEquity,
      persistSessionNow,
      pushToast,
      recordChallengeOutcome,
      stopPlay,
    ]
  );

  const resetSession = useCallback(
    (overrideChallenge?: ChallengeConfig) => {
      stopPlay();
      stopInstantRun();
      const bars = allBarsRef.current;
      if (!bars.length) return;

      const ch = overrideChallenge || getActiveChallenge();
      if (ch.status === 'FAILED') {
        const updated = challengesRef.current.map((c) =>
          c.id === ch.id
            ? { ...c, status: 'ACTIVE' as const, currentPhase: c.phases === 0 ? 0 : 1 }
            : c
        );
        challengesRef.current = updated;
        setChallenges(updated);
        saveChallengesToStorage(updated, ch.id);
      }

      const initCount = Math.min(80, bars.length - 1);
      visibleCountRef.current = initCount;
      cashEquityRef.current = ch.size;
      dayOpenHighWaterRef.current = ch.size;
      challengePeakEqRef.current = ch.size;
      phasePeakEqRef.current = ch.size;
      phaseMaxDDRatioRef.current = 0;
      challengeDayKeyRef.current = getFPTradingDayKey(bars[initCount - 1].time);
      dayRealizedPnlRef.current = 0;
      challengeLockedRef.current = false;
      tradingDaysRef.current = new Set();
      dayTradeCountsRef.current = new Map();
      pendingICTRef.current = null;
      pendingMSSRef.current = null;
      pendingStrategySignalRef.current = null;
      openPosRef.current = null;
      tradesRef.current = [];
      phaseTradesRef.current = [];
      stratOverlaysRef.current = [];
      masterPassCountRef.current = 0;
      breachCountRef.current = 0;
      riskGateBlockedCountRef.current = 0;
      runStatsRef.current = {
        trades: 0,
        wins: 0,
        grossWin: 0,
        grossLoss: 0,
        netPnl: 0,
        maxDdPct: 0,
      };

      const initSlice = bars.slice(0, initCount);
      equityCurveRef.current = [{ time: initSlice[initSlice.length - 1].time, value: ch.size }];
      chartRef.current?.resetChartData(initSlice, true);
      syncUIToEngine();
      persistSessionNow(false);
    },
    [getActiveChallenge, persistSessionNow, stopInstantRun, stopPlay, syncUIToEngine]
  );

  const applyTimeframe = useCallback(
    (tf: Timeframe, preserveTime: boolean) => {
      stopPlay();
      stopInstantRun();
      const prevTime =
        preserveTime && visibleCountRef.current > 0 && allBarsRef.current[visibleCountRef.current - 1]
          ? allBarsRef.current[visibleCountRef.current - 1].time
          : null;

      activeTFRef.current = tf;
      setActiveTF(tf);

      const resampled =
        tfSeconds(tf) === nativeStepSecRef.current
          ? rawBaseBarsRef.current
          : resampleBars(rawBaseBarsRef.current, tfSeconds(tf));

      allBarsRef.current = resampled;
      setAllBarsState(resampled);
      setStatusText(`Loaded ${resampled.length.toLocaleString()} ${tf.toUpperCase()} bars`);

      if (prevTime && resampled.length > 80) {
        // Preserve replay bar position when switching timeframe & snap cleanly to last candle
        let idx = resampled.findIndex((b) => b.time >= prevTime);
        if (idx === -1) idx = resampled.length - 1;
        const targetCount = Math.max(Math.min(80, resampled.length - 1), idx + 1);
        visibleCountRef.current = targetCount;
        const slice = resampled.slice(0, targetCount);
        chartRef.current?.resetChartData(slice, true);
        syncUIToEngine();
        persistSessionNow(false);
      } else {
        resetSession();
      }
    },
    [persistSessionNow, resetSession, stopInstantRun, stopPlay, syncUIToEngine]
  );

  const loadLiveTerminalFeed = useCallback(
    async (nextSym: SymbolCode, targetTF: Timeframe) => {
      const seq = ++datasetLoadSeqRef.current;
      stopPlay();
      stopInstantRun();
      setLoadingLiveFeed(true);
      setStatusText(`Fetching live ${nextSym} ${targetTF.toUpperCase()}...`);
      try {
        const resp = await fetchLiveOHLC(nextSym, targetTF, 450);
        if (seq !== datasetLoadSeqRef.current) return;
        setIsCustomCSV(false);
        isCustomCSVRef.current = false;
        setLiveFeedSource(resp.source);
        nativeStepSecRef.current = tfSeconds(targetTF);
        rawBaseBarsRef.current = resp.bars;
        activeTFRef.current = targetTF;
        setActiveTF(targetTF);
        allBarsRef.current = resp.bars;
        setAllBarsState(resp.bars);

        const ch = getActiveChallenge();
        const tailCount = resp.bars.length;
        visibleCountRef.current = tailCount;
        cashEquityRef.current = ch.size;
        dayOpenHighWaterRef.current = ch.size;
        challengePeakEqRef.current = ch.size;
        phasePeakEqRef.current = ch.size;
        phaseMaxDDRatioRef.current = 0;
        challengeDayKeyRef.current = getFPTradingDayKey(resp.bars[tailCount - 1].time);
        dayRealizedPnlRef.current = 0;
        challengeLockedRef.current = false;
        tradingDaysRef.current = new Set();
        dayTradeCountsRef.current = new Map();
        pendingICTRef.current = null;
        pendingMSSRef.current = null;
        pendingStrategySignalRef.current = null;
        openPosRef.current = null;
        tradesRef.current = [];
        phaseTradesRef.current = [];
        stratOverlaysRef.current = [];
        equityCurveRef.current = [{ time: resp.bars[tailCount - 1].time, value: ch.size }];
        chartRef.current?.resetChartData(resp.bars, true);
        syncUIToEngine();
        setStatusText(`${resp.source} · ${tailCount.toLocaleString()} ${targetTF.toUpperCase()} bars`);
        pushToast(`Streaming ${resp.source} (${tailCount} ${targetTF.toUpperCase()} bars).`, 'success');
      } catch (err) {
        if (seq !== datasetLoadSeqRef.current) return;
        const msg = err instanceof Error ? err.message : 'Live market feed unavailable.';
        setLiveFeedSource(null);
        setStatusText('Live feed unavailable');
        pushToast(msg, 'error');
      } finally {
        if (seq === datasetLoadSeqRef.current) {
          setLoadingLiveFeed(false);
        }
      }
    },
    [getActiveChallenge, pushToast, stopInstantRun, stopPlay, syncUIToEngine]
  );

  const loadKaggleXAUHistorical = useCallback(
    async (
      fromYearRaw: string,
      toYearRaw: string,
      targetTF: Timeframe,
      resetAfterLoad = true,
      customLimit?: number
    ) => {
      if (fromYearRaw === 'live') {
        await loadLiveTerminalFeed(symbolRef.current, targetTF);
        return;
      }

      const bounds = resolveHistYearBounds(fromYearRaw, toYearRaw);
      const seq = ++datasetLoadSeqRef.current;
      stopPlay();
      stopInstantRun();
      setLiveFeedSource(null);
      setLoadingHistorical(true);
      const isFullPeriod = periodChosenRef.current || (typeof customLimit === 'number' && customLimit > 2500);
      setStatusText(
        isFullPeriod
          ? `Loading XAUUSD ${targetTF.toUpperCase()} (${bounds.fromYear}–${bounds.toYear})...`
          : `Loading XAUUSD ${targetTF.toUpperCase()} preview...`
      );

      try {
        const limit = customLimit ?? (periodChosenRef.current ? 300000 : 2500);
        const resp = await fetchHistoricalRangeOHLC(
          'XAUUSD',
          targetTF,
          bounds.startDate,
          bounds.endDate,
          undefined,
          limit
        );
        if (seq !== datasetLoadSeqRef.current) return;

        setIsCustomCSV(false);
        isCustomCSVRef.current = false;
        setSymbol('XAUUSD');
        symbolRef.current = 'XAUUSD';
        setStartYear(bounds.fromYear);
        startYearRef.current = bounds.fromYear;
        setEndYear(bounds.toYear);
        endYearRef.current = bounds.toYear;

        const symExec = DEFAULT_EXECUTION_BY_SYMBOL.XAUUSD;
        setExecutionSettings((prev) => {
          const next = {
            ...prev,
            commissionPerUnit: symExec.commissionPerUnit,
            slippagePts: symExec.slippagePts,
          };
          executionSettingsRef.current = next;
          return next;
        });

        nativeStepSecRef.current = tfSeconds(targetTF);
        rawBaseBarsRef.current = resp.bars;
        applyTimeframe(targetTF, !resetAfterLoad);
        setStatusText(
          `${resp.bars.length.toLocaleString()} XAUUSD ${targetTF.toUpperCase()} (${resp.coverageStart} → ${resp.coverageEnd})`
        );
        pushToast(
          `Loaded ${resp.bars.length.toLocaleString()} real XAUUSD ${targetTF.toUpperCase()} bars (${resp.coverageStart} → ${resp.coverageEnd}).`,
          'success'
        );
      } catch (err) {
        if (seq !== datasetLoadSeqRef.current) return;
        const msg =
          err instanceof Error ? err.message : 'Failed to load Kaggle XAUUSD historical data';
        setStatusText('Dataset error');
        pushToast(msg, 'error');
      } finally {
        if (seq === datasetLoadSeqRef.current) {
          setLoadingHistorical(false);
        }
      }
    },
    [applyTimeframe, loadLiveTerminalFeed, pushToast, stopInstantRun, stopPlay]
  );

  const loadBuiltInInstrument = useCallback(
    (
      nextSym: SymbolCode,
      nextFromYear: string,
      nextToYear: string,
      targetTF: Timeframe,
      custom: boolean
    ) => {
      if (custom) return;
      if (nextFromYear === 'live' || nextSym !== 'XAUUSD') {
        if (nextFromYear !== 'live' && nextSym !== 'XAUUSD') {
          setStartYear('live');
          startYearRef.current = 'live';
          pushToast(`Historical Kaggle data is XAUUSD-only; streaming live ${nextSym}.`, 'info');
        }
        void loadLiveTerminalFeed(nextSym, targetTF);
        return;
      }
      void loadKaggleXAUHistorical(nextFromYear, nextToYear, targetTF, true);
    },
    [loadKaggleXAUHistorical, loadLiveTerminalFeed, pushToast]
  );

  // Persist terminal configuration automatically on changes
  useEffect(() => {
    if (!bootCompleteRef.current) return;
    const t = window.setTimeout(() => {
      saveTerminalConfig({
        symbol,
        startYear,
        endYear,
        activeTF,
        mode,
        autoRestartMaster,
        autoRestartBreach,
        autoApplyPreset,
        autoSaveWinners,
        manualSizeMode,
        tradeUnits,
        manualSL,
        manualTP,
        playSpeedManual,
        playSpeedAuto,
        showSessions,
        subPaneMode,
        indicators,
        strategyParams,
        executionSettings,
        drawings,
        customCsvMult,
      });
    }, 180);
    return () => window.clearTimeout(t);
  }, [
    symbol,
    startYear,
    endYear,
    activeTF,
    mode,
    autoRestartMaster,
    autoRestartBreach,
    autoApplyPreset,
    autoSaveWinners,
    manualSizeMode,
    tradeUnits,
    manualSL,
    manualTP,
    playSpeedManual,
    playSpeedAuto,
    showSessions,
    subPaneMode,
    indicators,
    strategyParams,
    executionSettings,
    drawings,
    customCsvMult,
  ]);

  const handleGoogleSignIn = useCallback(async () => {
    setIsSigningIn(true);
    try {
      const res = await signInWithGoogle();
      setAuthUser(res.user);
      setWorkspaceToken(res.accessToken);
      setAuthReady(true);
      pushToast(`Signed in as ${res.user.displayName || 'Trader'}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed';
      pushToast(msg, 'error');
    } finally {
      setIsSigningIn(false);
    }
  }, [pushToast]);

  const handleGoogleSignOut = useCallback(async () => {
    await signOutGoogle();
    cloudHydratedUidRef.current = null;
    syncedChallengeHashesRef.current.clear();
    syncedRecordIdsRef.current.clear();
    syncedVaultHashesRef.current.clear();
    lastSyncedActiveChallengeRef.current = '';
    lastSyncedConfigHashRef.current = '';
    setAuthUser(null);
    setWorkspaceToken(null);
    pushToast('Signed out', 'info');
  }, [pushToast]);

  // Listen for Firebase Auth state changes & schedule deferred Firestore check
  useEffect(() => {
    const dbWarmTimer = window.setTimeout(() => {
      void import('./lib/firestoreDb');
    }, 2200);
    const unsubscribe = subscribeAuth(({ authReady: ready, user, workspaceToken: token }) => {
      setAuthReady(ready);
      setAuthUser(user);
      setWorkspaceToken(token);
      if (!user) {
        cloudHydratedUidRef.current = null;
      }
    });
    return () => {
      window.clearTimeout(dbWarmTimer);
      unsubscribe();
    };
  }, []);

  // Hydrate & merge user's cloud data upon sign-in
  useEffect(() => {
    if (!authReady || !authUser) return;
    if (cloudHydratedUidRef.current === authUser.uid) return;
    let cancelled = false;
    const uid = authUser.uid;

    void (async () => {
      try {
        const { ensureUserAccountDoc, loadUserCloudData, toValidFirestoreId } = await import(
          './services/firestoreSync'
        );
        if (cancelled) return;
        await ensureUserAccountDoc(authUser, activeChallengeIdRef.current);
        const cloud = await loadUserCloudData(uid);
        if (cancelled) return;

        // Merge Challenges
        const cloudChMap = new Map<string, ChallengeConfig>();
        for (const c of cloud.challenges) {
          cloudChMap.set(toValidFirestoreId(c.id, 'ch'), c);
          syncedChallengeHashesRef.current.set(
            toValidFirestoreId(c.id, 'ch'),
            JSON.stringify(c)
          );
        }
        const mergedChallenges: ChallengeConfig[] = [...cloud.challenges];
        for (const localCh of challengesRef.current) {
          const cid = toValidFirestoreId(localCh.id, 'ch');
          if (!cloudChMap.has(cid)) {
            mergedChallenges.push(localCh);
          }
        }
        if (mergedChallenges.length > 0) {
          const resolvedActive =
            cloud.activeChallengeId &&
            mergedChallenges.some((c) => c.id === cloud.activeChallengeId)
              ? cloud.activeChallengeId
              : challengesRef.current.some((c) => c.id === activeChallengeIdRef.current)
              ? activeChallengeIdRef.current
              : mergedChallenges[0].id;
          challengesRef.current = mergedChallenges;
          activeChallengeIdRef.current = resolvedActive;
          lastSyncedActiveChallengeRef.current = cloud.activeChallengeId;
          setChallenges(mergedChallenges);
          setActiveChallengeId(resolvedActive);
          saveChallengesToStorage(mergedChallenges, resolvedActive);
        }

        // Merge Challenge Records
        const cloudRecIds = new Set<string>();
        for (const r of cloud.records) {
          const rid = toValidFirestoreId(r.id, 'rec');
          cloudRecIds.add(rid);
          syncedRecordIdsRef.current.add(rid);
        }
        const mergedRecords: ChallengeRecord[] = [...cloud.records];
        for (const localRec of challengeRecordsRef.current) {
          const rid = toValidFirestoreId(localRec.id, 'rec');
          if (!cloudRecIds.has(rid)) {
            mergedRecords.push(localRec);
          }
        }
        mergedRecords.sort((a, b) => b.savedAtIso.localeCompare(a.savedAtIso));
        challengeRecordsRef.current = mergedRecords;
        setChallengeRecords(mergedRecords);
        saveChallengeRecordsToStorage(mergedRecords);

        // Merge Winning Vault
        const cloudVaultByFp = new Map<string, SavedWinningSetup>();
        for (const v of cloud.vault) {
          cloudVaultByFp.set(v.fingerprint, v);
          syncedVaultHashesRef.current.set(
            toValidFirestoreId(v.id, 'win'),
            JSON.stringify(v)
          );
        }
        const mergedVault: SavedWinningSetup[] = [...cloud.vault];
        for (const localV of winningVaultRef.current) {
          if (!cloudVaultByFp.has(localV.fingerprint)) {
            mergedVault.push(localV);
          }
        }
        const sortedVault = sortWinningVault(mergedVault);
        winningVaultRef.current = sortedVault;
        setWinningVault(sortedVault);
        saveWinningVault(sortedVault);

        // Apply cloud terminal settings if saved previously
        if (cloud.terminalConfig) {
          const tc = cloud.terminalConfig;
          if (tc.indicators) setIndicators((prev) => ({ ...prev, ...tc.indicators }));
          if (tc.strategyParams) {
            strategyParamsRef.current = tc.strategyParams;
            setStrategyParams(tc.strategyParams);
          }
          if (tc.executionSettings) {
            executionSettingsRef.current = tc.executionSettings;
            setExecutionSettings(tc.executionSettings);
          }
          if (typeof tc.showSessions === 'boolean') setShowSessions(tc.showSessions);
          if (tc.subPaneMode) setSubPaneMode(tc.subPaneMode);
          if (typeof tc.autoRestartMaster === 'boolean') setAutoRestartMaster(tc.autoRestartMaster);
          if (typeof tc.autoRestartBreach === 'boolean') setAutoRestartBreach(tc.autoRestartBreach);
          if (typeof tc.autoApplyPreset === 'boolean') setAutoApplyPreset(tc.autoApplyPreset);
          if (tc.manualSizeMode) setManualSizeMode(tc.manualSizeMode);
          if (typeof tc.tradeUnits === 'string') setTradeUnits(tc.tradeUnits);
          if (typeof tc.playSpeedManual === 'number') setPlaySpeedManual(tc.playSpeedManual);
          if (typeof tc.playSpeedAuto === 'number') setPlaySpeedAuto(tc.playSpeedAuto);
          lastSyncedConfigHashRef.current = JSON.stringify({
            symbol: tc.symbol ?? symbolRef.current,
            startYear: tc.startYear ?? startYearRef.current,
            endYear: tc.endYear ?? endYearRef.current,
            activeTF: tc.activeTF ?? activeTFRef.current,
            mode: tc.mode ?? modeRef.current,
            autoRestartMaster: tc.autoRestartMaster ?? autoRestartMasterRef.current,
            autoRestartBreach: tc.autoRestartBreach ?? autoRestartBreachRef.current,
            autoApplyPreset: tc.autoApplyPreset ?? autoApplyPreset,
            autoSaveWinners: false,
            manualSizeMode: tc.manualSizeMode ?? manualSizeMode,
            tradeUnits: tc.tradeUnits ?? tradeUnits,
            manualSL: tc.manualSL ?? manualSL,
            manualTP: tc.manualTP ?? manualTP,
            playSpeedManual: tc.playSpeedManual ?? playSpeedManual,
            playSpeedAuto: tc.playSpeedAuto ?? playSpeedAuto,
            showSessions: tc.showSessions ?? showSessions,
            subPaneMode: tc.subPaneMode ?? subPaneMode,
            indicators: tc.indicators ?? indicators,
            strategyParams: tc.strategyParams ?? strategyParamsRef.current,
            executionSettings: tc.executionSettings ?? executionSettingsRef.current,
          });
        }

        cloudHydratedUidRef.current = uid;
      } catch (err) {
        console.error('Cloud hydration error:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, authUser]);

  // Debounced cloud sync: Challenges & activeChallengeId
  useEffect(() => {
    if (!authReady || !authUser || cloudHydratedUidRef.current !== authUser.uid) return;
    const uid = authUser.uid;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const {
            deleteChallengeCloud,
            toValidFirestoreId,
            updateUserActiveChallengeId,
            upsertChallengeCloud,
          } = await import('./services/firestoreSync');
          const currentIds = new Set<string>();
          for (const ch of challenges) {
            const cid = toValidFirestoreId(ch.id, 'ch');
            currentIds.add(cid);
            const hash = JSON.stringify(ch);
            if (syncedChallengeHashesRef.current.get(cid) !== hash) {
              await upsertChallengeCloud(uid, ch);
              syncedChallengeHashesRef.current.set(cid, hash);
            }
          }
          for (const knownId of Array.from(syncedChallengeHashesRef.current.keys())) {
            if (!currentIds.has(knownId)) {
              await deleteChallengeCloud(uid, knownId);
              syncedChallengeHashesRef.current.delete(knownId);
            }
          }
          if (lastSyncedActiveChallengeRef.current !== activeChallengeId) {
            await updateUserActiveChallengeId(uid, activeChallengeId);
            lastSyncedActiveChallengeRef.current = activeChallengeId;
          }
        } catch (err) {
          console.warn('Challenge cloud sync deferred:', err);
        }
      })();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [authReady, authUser, challenges, activeChallengeId]);

  // Debounced cloud sync: Challenge Records
  useEffect(() => {
    if (!authReady || !authUser || cloudHydratedUidRef.current !== authUser.uid) return;
    const uid = authUser.uid;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const {
            createChallengeRecordCloud,
            deleteChallengeRecordCloud,
            toValidFirestoreId,
          } = await import('./services/firestoreSync');
          const currentIds = new Set<string>();
          for (const rec of challengeRecords) {
            const rid = toValidFirestoreId(rec.id, 'rec');
            currentIds.add(rid);
            if (!syncedRecordIdsRef.current.has(rid)) {
              await createChallengeRecordCloud(uid, rec);
              syncedRecordIdsRef.current.add(rid);
            }
          }
          for (const knownId of Array.from(syncedRecordIdsRef.current)) {
            if (!currentIds.has(knownId)) {
              await deleteChallengeRecordCloud(uid, knownId);
              syncedRecordIdsRef.current.delete(knownId);
            }
          }
        } catch (err) {
          console.warn('Records cloud sync deferred:', err);
        }
      })();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [authReady, authUser, challengeRecords]);

  // Debounced cloud sync: Winning Vault
  useEffect(() => {
    if (!authReady || !authUser || cloudHydratedUidRef.current !== authUser.uid) return;
    const uid = authUser.uid;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const {
            deleteWinningSetupCloud,
            toValidFirestoreId,
            upsertWinningSetupCloud,
          } = await import('./services/firestoreSync');
          const currentIds = new Set<string>();
          for (const item of winningVault) {
            const vid = toValidFirestoreId(item.id, 'win');
            currentIds.add(vid);
            const hash = JSON.stringify(item);
            if (syncedVaultHashesRef.current.get(vid) !== hash) {
              await upsertWinningSetupCloud(uid, item);
              syncedVaultHashesRef.current.set(vid, hash);
            }
          }
          for (const knownId of Array.from(syncedVaultHashesRef.current.keys())) {
            if (!currentIds.has(knownId)) {
              await deleteWinningSetupCloud(uid, knownId);
              syncedVaultHashesRef.current.delete(knownId);
            }
          }
        } catch (err) {
          console.warn('Vault cloud sync deferred:', err);
        }
      })();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [authReady, authUser, winningVault]);

  // Debounced cloud sync: Terminal Settings
  useEffect(() => {
    if (!authReady || !authUser || cloudHydratedUidRef.current !== authUser.uid) return;
    const uid = authUser.uid;
    const cfgPayload = {
      symbol,
      startYear,
      endYear,
      activeTF,
      mode,
      autoRestartMaster,
      autoRestartBreach,
      autoApplyPreset,
      autoSaveWinners,
      manualSizeMode,
      tradeUnits,
      manualSL,
      manualTP,
      playSpeedManual,
      playSpeedAuto,
      showSessions,
      subPaneMode,
      indicators,
      strategyParams,
      executionSettings,
      drawings: [],
    };
    const nextHash = JSON.stringify(cfgPayload);
    if (nextHash === lastSyncedConfigHashRef.current) return;

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const { saveTerminalSettingsCloud } = await import('./services/firestoreSync');
          await saveTerminalSettingsCloud(uid, cfgPayload);
          lastSyncedConfigHashRef.current = nextHash;
        } catch (err) {
          console.warn('Terminal settings cloud sync deferred:', err);
        }
      })();
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [
    authReady,
    authUser,
    symbol,
    startYear,
    endYear,
    activeTF,
    mode,
    autoRestartMaster,
    autoRestartBreach,
    autoApplyPreset,
    autoSaveWinners,
    manualSizeMode,
    tradeUnits,
    manualSL,
    manualTP,
    playSpeedManual,
    playSpeedAuto,
    showSessions,
    subPaneMode,
    indicators,
    strategyParams,
    executionSettings,
  ]);

  // Flush running backtest snapshot on mobile Chrome background / tab eviction / refresh
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        persistSessionNow(isPlayingRef.current || isInstantRunningRef.current);
      }
    };
    const handleUnload = () => {
      persistSessionNow(isPlayingRef.current || isInstantRunningRef.current);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [persistSessionNow]);

  // Initial boot + automatic recovery of interrupted running backtest
  useEffect(() => {
    let cancelled = false;
    const saved = initSessionRef.current;

    const hydrateRecoveredSession = (bars: OHLCBar[], s: NonNullable<typeof saved>) => {
      if (cancelled || bars.length < 20) return false;
      allBarsRef.current = bars;
      setAllBarsState(bars);

      if (s.activeChallengeId && challengesRef.current.some((c) => c.id === s.activeChallengeId)) {
        activeChallengeIdRef.current = s.activeChallengeId;
        setActiveChallengeId(s.activeChallengeId);
      }

      const restoredCount = Math.max(
        Math.min(80, bars.length - 1),
        Math.min(s.visibleCount, bars.length)
      );
      visibleCountRef.current = restoredCount;
      cashEquityRef.current = Number.isFinite(s.cashEquity) ? s.cashEquity : getActiveChallenge().size;
      dayOpenHighWaterRef.current = Number.isFinite(s.dayOpenHighWater)
        ? s.dayOpenHighWater
        : cashEquityRef.current;
      challengePeakEqRef.current = Number.isFinite(s.challengePeakEq)
        ? s.challengePeakEq
        : cashEquityRef.current;
      phasePeakEqRef.current = Number.isFinite(s.phasePeakEq)
        ? s.phasePeakEq
        : cashEquityRef.current;
      phaseMaxDDRatioRef.current = Number.isFinite(s.phaseMaxDDRatio) ? s.phaseMaxDDRatio : 0;
      challengeDayKeyRef.current =
        s.challengeDayKey ?? getFPTradingDayKey(bars[restoredCount - 1].time);
      dayRealizedPnlRef.current = typeof s.dayRealizedPnl === 'number' ? s.dayRealizedPnl : 0;
      challengeLockedRef.current = Boolean(s.challengeLocked);
      tradingDaysRef.current = new Set(Array.isArray(s.tradingDays) ? s.tradingDays : []);
      dayTradeCountsRef.current = new Map(
        Array.isArray(s.dayTradeCounts) ? s.dayTradeCounts : []
      );
      pendingICTRef.current = s.pendingICT || null;
      pendingMSSRef.current = s.pendingMSS || null;
      openPosRef.current = s.openPosition || null;
      tradesRef.current = Array.isArray(s.trades) ? s.trades : [];
      phaseTradesRef.current = Array.isArray(s.phaseTrades) ? s.phaseTrades : [];
      equityCurveRef.current =
        Array.isArray(s.equityCurve) && s.equityCurve.length > 0
          ? s.equityCurve
          : [{ time: bars[restoredCount - 1].time, value: cashEquityRef.current }];
      masterPassCountRef.current = s.masterPassCount || 0;
      breachCountRef.current = s.breachCount || 0;
      riskGateBlockedCountRef.current = s.riskGateBlockedCount || 0;

      const safeTF = resolveValidTimeframe(s.activeTF);
      setStatusText(`Loaded ${bars.length.toLocaleString()} ${safeTF.toUpperCase()} bars`);
      chartRef.current?.resetChartData(bars.slice(0, restoredCount), true);
      syncUIToEngine();
      bootCompleteRef.current = true;

      pushToast(
        s.wasRunning
          ? `Recovered interrupted backtest at bar ${restoredCount.toLocaleString()} / ${bars.length.toLocaleString()} ($${cashEquityRef.current.toFixed(0)}). Tap Play or Resume Run to continue.`
          : `Restored saved session at bar ${restoredCount.toLocaleString()} / ${bars.length.toLocaleString()} ($${cashEquityRef.current.toFixed(0)}).`,
        'info'
      );
      return true;
    };

    const boot = async () => {
      const hasProgress =
        saved &&
        (saved.visibleCount > 80 ||
          (Array.isArray(saved.trades) && saved.trades.length > 0) ||
          saved.openPosition !== null);

      if (hasProgress && saved) {
        const savedTF = resolveValidTimeframe(saved.activeTF);
        const savedSym = resolveValidSymbol(saved.symbol);
        const savedIsLive = saved.startYear === 'live';

        if (saved.isCustomCSV) {
          const csvData = await loadCustomCSVBarsFromIDB();
          if (cancelled) return;
          if (csvData) {
            setIsCustomCSV(true);
            isCustomCSVRef.current = true;
            rawBaseBarsRef.current = csvData.bars;
            nativeStepSecRef.current = csvData.nativeStepSec;
            const resampled =
              tfSeconds(savedTF) === csvData.nativeStepSec
                ? csvData.bars.slice()
                : resampleBars(csvData.bars, tfSeconds(savedTF));
            if (hydrateRecoveredSession(resampled, saved)) return;
          }
        } else if (!savedIsLive && savedSym === 'XAUUSD') {
          try {
            const bounds = resolveHistYearBounds(saved.startYear, saved.endYear);
            const savedLimit =
              saved.visibleCount > 2500
                ? Math.min(300000, Math.max(2500, saved.visibleCount + 200))
                : 2500;
            if (savedLimit > 2500) {
              periodChosenRef.current = true;
              setPeriodChosen(true);
            }
            const resp = await fetchHistoricalRangeOHLC(
              'XAUUSD',
              savedTF,
              bounds.startDate,
              bounds.endDate,
              undefined,
              savedLimit
            );
            if (cancelled) return;
            nativeStepSecRef.current = tfSeconds(savedTF);
            rawBaseBarsRef.current = resp.bars;
            setSymbol('XAUUSD');
            symbolRef.current = 'XAUUSD';
            setStartYear(bounds.fromYear);
            startYearRef.current = bounds.fromYear;
            setEndYear(bounds.toYear);
            endYearRef.current = bounds.toYear;
            setActiveTF(savedTF);
            activeTFRef.current = savedTF;
            setMode(saved.mode === 'auto' ? 'auto' : 'manual');
            modeRef.current = saved.mode === 'auto' ? 'auto' : 'manual';
            if (hydrateRecoveredSession(resp.bars, saved)) return;
          } catch (err) {
            console.error('Failed to reload saved Kaggle XAUUSD session:', err);
          }
        }
      }

      if (cancelled) return;
      bootCompleteRef.current = true;
      const isLiveBoot = startYearRef.current === 'live' || symbolRef.current !== 'XAUUSD';
      if (isLiveBoot) {
        if (startYearRef.current !== 'live') {
          setStartYear('live');
          startYearRef.current = 'live';
        }
        await loadLiveTerminalFeed(symbolRef.current, activeTFRef.current);
      } else {
        await loadKaggleXAUHistorical(
          startYearRef.current,
          endYearRef.current,
          activeTFRef.current,
          true,
          2500
        );
      }
    };

    const bootTimer = window.setTimeout(() => {
      if (!cancelled) void boot();
    }, 30);
    return () => {
      cancelled = true;
      window.clearTimeout(bootTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live real-time market streaming when Time Range = 'live'
  useEffect(() => {
    if (startYear !== 'live' || isCustomCSV || currentPage !== 'terminal') return;
    const unsub = subscribeLiveMarketFeed({
      symbol,
      tf: activeTF,
      onBar: (liveBar, sourceLabel) => {
        setLiveFeedSource(sourceLabel);
        const raw = rawBaseBarsRef.current;
        if (!raw.length) return;
        const last = raw[raw.length - 1];
        const prevLen = allBarsRef.current.length;
        const trackingTail = visibleCountRef.current >= prevLen - 1;
        if (liveBar.time > last.time) {
          const appended = [...raw.slice(-599), liveBar];
          rawBaseBarsRef.current = appended;
          allBarsRef.current = appended;
          setAllBarsState(appended);
          if (trackingTail) {
            visibleCountRef.current = appended.length;
            setVisibleCount(appended.length);
            chartRef.current?.updateLatestBar(liveBar);
          }
        } else if (liveBar.time === last.time) {
          raw[raw.length - 1] = liveBar;
          allBarsRef.current[allBarsRef.current.length - 1] = liveBar;
          if (trackingTail) {
            chartRef.current?.updateLatestBar(liveBar);
          }
        }
      },
      onStatus: (s) => setStatusText(s),
    });
    return unsub;
  }, [activeTF, currentPage, isCustomCSV, symbol, startYear]);

  // Re-sync terminal charts whenever returning to the Terminal tab after unmounting
  useEffect(() => {
    if (currentPage !== 'terminal') return;
    const bars = allBarsRef.current;
    const count = visibleCountRef.current;
    if (!bars.length || count <= 0) return;
    const raf = window.requestAnimationFrame(() => {
      chartRef.current?.resetChartData(bars.slice(0, count), true);
      chartRef.current?.setMarkersAndLines(
        tradesRef.current,
        openPosRef.current,
        stratOverlaysRef.current
      );
      chartRef.current?.forceRedrawOverlays();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [currentPage]);

  const handleSymbolChange = (nextSym: SymbolCode) => {
    setIsCustomCSV(false);
    isCustomCSVRef.current = false;
    setSymbol(nextSym);
    symbolRef.current = nextSym;
    const symExec = DEFAULT_EXECUTION_BY_SYMBOL[nextSym];
    setExecutionSettings((prev) => {
      const next = {
        ...prev,
        commissionPerUnit: symExec.commissionPerUnit,
        slippagePts: symExec.slippagePts,
      };
      executionSettingsRef.current = next;
      return next;
    });
    if (nextSym !== 'XAUUSD') {
      if (startYearRef.current !== 'live') {
        setStartYear('live');
        startYearRef.current = 'live';
        pushToast(`Switched to Live Real-Time feed for ${nextSym} (historical Kaggle data is XAUUSD).`, 'info');
      }
      void loadLiveTerminalFeed(nextSym, activeTF);
    } else if (startYearRef.current === 'live') {
      void loadLiveTerminalFeed('XAUUSD', activeTF);
    } else {
      void loadKaggleXAUHistorical(startYearRef.current, endYearRef.current, activeTF, true);
    }
  };

  const handleToggleTerminalFeedMode = (nextLive: boolean) => {
    setIsCustomCSV(false);
    isCustomCSVRef.current = false;
    if (nextLive) {
      setStartYear('live');
      startYearRef.current = 'live';
      void loadLiveTerminalFeed(symbolRef.current, activeTF);
      return;
    }
    const fromYr = normalizeHistYear(startYearRef.current, '2004');
    const toYr = normalizeHistYear(endYearRef.current, '2026');
    setStartYear(fromYr);
    startYearRef.current = fromYr;
    setEndYear(toYr);
    endYearRef.current = toYr;
    if (symbolRef.current !== 'XAUUSD') {
      setSymbol('XAUUSD');
      symbolRef.current = 'XAUUSD';
    }
    void loadKaggleXAUHistorical(fromYr, toYr, activeTF, true);
  };

  const handleHistYearChange = (nextFromRaw: string, nextToRaw: string) => {
    setIsCustomCSV(false);
    isCustomCSVRef.current = false;
    periodChosenRef.current = true;
    setPeriodChosen(true);
    const bounds = resolveHistYearBounds(nextFromRaw, nextToRaw);
    setStartYear(bounds.fromYear);
    startYearRef.current = bounds.fromYear;
    setEndYear(bounds.toYear);
    endYearRef.current = bounds.toYear;
    if (symbolRef.current !== 'XAUUSD') {
      setSymbol('XAUUSD');
      symbolRef.current = 'XAUUSD';
    }
    void loadKaggleXAUHistorical(bounds.fromYear, bounds.toYear, activeTF, true, 300000);
  };

  const handleSwitchTimeframe = (tf: Timeframe) => {
    const reqSec = tfSeconds(tf);
    if (isCustomCSV) {
      if (reqSec < nativeStepSecRef.current) {
        pushToast(`Uploaded CSV base is >= ${Math.round(nativeStepSecRef.current / 60)}m.`, 'warn');
        return;
      }
      applyTimeframe(tf, true);
      return;
    }
    if (startYearRef.current === 'live' || symbolRef.current !== 'XAUUSD') {
      void loadLiveTerminalFeed(symbolRef.current, tf);
      return;
    }
    void loadKaggleXAUHistorical(startYearRef.current, endYearRef.current, tf, false);
  };

  const handleCSVUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const raw = parseCSVMarketData(String(evt.target?.result || ''));
      if (raw.length < 20) {
        pushToast('CSV needs at least 20 OHLC rows.', 'error');
        return;
      }
      setIsCustomCSV(true);
      isCustomCSVRef.current = true;
      const inferredMult = file.name.toUpperCase().includes('XAU') ? 100 : 1;
      setCustomCsvMult(inferredMult);
      customCsvMultRef.current = inferredMult;
      rawBaseBarsRef.current = raw;

      let minDiff = 2592000;
      for (let i = 1; i < Math.min(50, raw.length); i++) {
        minDiff = Math.min(minDiff, Math.max(60, raw[i].time - raw[i - 1].time));
      }
      nativeStepSecRef.current = minDiff;
      const inferredTF: Timeframe =
        minDiff <= 60
          ? '1m'
          : minDiff <= 300
          ? '5m'
          : minDiff <= 900
          ? '15m'
          : minDiff <= 1800
          ? '30m'
          : minDiff <= 3600
          ? '1h'
          : minDiff <= 14400
          ? '4h'
          : minDiff <= 86400
          ? '1d'
          : minDiff <= 604800
          ? '1w'
          : '1M';
      applyTimeframe(inferredTF, false);
      void saveCustomCSVBarsToIDB(raw, minDiff);
      pushToast(`Loaded ${raw.length.toLocaleString()} real bars from CSV.`, 'success');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const exportMarketCSV = () => {
    const bars = allBarsRef.current;
    if (!bars.length) return;
    const rows = bars
      .map(
        (b) =>
          `${new Date(b.time * 1000).toISOString()},${b.open},${b.high},${b.low},${b.close},${
            b.volume
          }`
      )
      .join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([`Date,Open,High,Low,Close,Volume\n${rows}`], { type: 'text/csv' })
    );
    a.download = `${isCustomCSV ? 'custom' : symbol}_${activeTF}.csv`;
    a.click();
  };

  const exportTradesCSV = () => {
    if (!tradesRef.current.length) {
      pushToast('No closed trades to export.', 'warn');
      return;
    }
    const csv =
      'Side,Units,EntryTime,EntryPrice,ExitTime,ExitPrice,Reason,GrossPnL_USD,Fees_USD,NetPnL_USD\n' +
      tradesRef.current
        .map(
          (t) =>
            `${t.side},${t.units},${formatUnixTime(t.entryTime)},${t.entryPrice},${formatUnixTime(
              t.exitTime
            )},${t.exitPrice},"${t.reason}",${t.grossPnl.toFixed(2)},${t.fees.toFixed(2)},${t.pnl.toFixed(2)}`
        )
        .join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `tuxtrade_trades_${symbol}.csv`;
    a.click();
  };

  const advanceSingleBar = useCallback(
    (renderEach: boolean, quietToasts = false): boolean => {
      const bars = allBarsRef.current;
      if (visibleCountRef.current >= bars.length || challengeLockedRef.current) {
        stopPlay();
        return false;
      }

      const idx = visibleCountRef.current;
      const bar = bars[idx];
      visibleCountRef.current = idx + 1;

      // Execute any signal emitted at the close of bar (idx - 1) on bar idx's open (zero same-bar lookahead)
      if (
        modeRef.current === 'auto' &&
        pendingStrategySignalRef.current &&
        !openPosRef.current &&
        !challengeLockedRef.current
      ) {
        const sig = pendingStrategySignalRef.current;
        pendingStrategySignalRef.current = null;
        const rawOpen = bar.open;
        const exec = executionSettingsRef.current;
        const fillEntry = applyEntrySlippage(sig.side, rawOpen, exec.slippagePts);
        const validOpenFill =
          sig.side === 'LONG'
            ? fillEntry > sig.sl && (!sig.tp || fillEntry < sig.tp)
            : fillEntry < sig.sl && (!sig.tp || fillEntry > sig.tp);

        if (validOpenFill) {
          const mult = getMultiplier();
          const units = resolveStrategyUnits(
            cashEquityRef.current,
            fillEntry,
            sig.sl,
            strategyParamsRef.current,
            mult
          );
          const dayKeyOpen = getFPTradingDayKey(bar.time);
          const dayCountOpen = dayTradeCountsRef.current.get(dayKeyOpen) || 0;
          const todayPnlOpen =
            challengeDayKeyRef.current === dayKeyOpen ? dayRealizedPnlRef.current : 0;
          const gate = evaluatePreTradeRiskGate({
            challenge: getActiveChallenge(),
            challengeLocked: challengeLockedRef.current,
            currentEquity: getCurrentEquity(rawOpen),
            dayOpenHighWater: dayOpenHighWaterRef.current,
            challengePeakEq: challengePeakEqRef.current,
            execution: exec,
            entryPrice: fillEntry,
            slPrice: sig.sl,
            tpPrice: sig.tp,
            units,
            multiplier: mult,
            minRR: strategyParamsRef.current.minRR,
            dayTradeCount: dayCountOpen,
            maxDayTrades: strategyParamsRef.current.maxDayTrades,
            todayRealizedPnl: todayPnlOpen,
          });
          if (gate.allowed) {
            dayTradeCountsRef.current.set(dayKeyOpen, dayCountOpen + 1);
            openTrade(sig.side, rawOpen, bar.time, units, sig.sl, sig.tp, sig.reason);
          } else {
            riskGateBlockedCountRef.current += 1;
          }
        }
      }

      const pos = openPosRef.current;
      if (pos) {
        let partialFired = false;
        if (pos.side === 'LONG') {
          if (pos.sl && bar.low <= pos.sl) {
            executeClose(
              bar.open <= pos.sl ? bar.open : pos.sl,
              bar.time,
              pos.movedBE ? 'Break-Even' : 'Stop Loss'
            );
          } else {
            if (
              modeRef.current === 'auto' &&
              strategyParamsRef.current.partialTP &&
              !pos.partialTaken &&
              pos.initRiskDist > 0
            ) {
              const pTarget = pos.entryPrice + pos.initRiskDist * 1.5;
              if (bar.high >= pTarget) {
                executePartialClose(pTarget, bar.time);
                partialFired = true;
              }
            }
            if (!partialFired && openPosRef.current && pos.tp && bar.high >= pos.tp) {
              executeClose(bar.open >= pos.tp ? bar.open : pos.tp, bar.time, 'Take Profit');
            }
          }
        } else {
          if (pos.sl && bar.high >= pos.sl) {
            executeClose(
              bar.open >= pos.sl ? bar.open : pos.sl,
              bar.time,
              pos.movedBE ? 'Break-Even' : 'Stop Loss'
            );
          } else {
            if (
              modeRef.current === 'auto' &&
              strategyParamsRef.current.partialTP &&
              !pos.partialTaken &&
              pos.initRiskDist > 0
            ) {
              const pTarget = pos.entryPrice - pos.initRiskDist * 1.5;
              if (bar.low <= pTarget) {
                executePartialClose(pTarget, bar.time);
                partialFired = true;
              }
            }
            if (!partialFired && openPosRef.current && pos.tp && bar.low <= pos.tp) {
              executeClose(bar.open <= pos.tp ? bar.open : pos.tp, bar.time, 'Take Profit');
            }
          }
        }

        if (
          openPosRef.current &&
          modeRef.current === 'auto' &&
          strategyParamsRef.current.autoBE &&
          !openPosRef.current.movedBE &&
          openPosRef.current.initRiskDist > 0
        ) {
          const cur = openPosRef.current;
          if (cur.side === 'LONG' && bar.high >= cur.entryPrice + cur.initRiskDist) {
            cur.sl = cur.entryPrice;
            cur.movedBE = true;
          } else if (cur.side === 'SHORT' && bar.low <= cur.entryPrice - cur.initRiskDist) {
            cur.sl = cur.entryPrice;
            cur.movedBE = true;
          }
        }
      }

      if (
        modeRef.current === 'auto' &&
        !openPosRef.current &&
        !pendingStrategySignalRef.current &&
        !challengeLockedRef.current &&
        idx < bars.length - 1
      ) {
        const dayKey = getFPTradingDayKey(bar.time);
        const dayCount = dayTradeCountsRef.current.get(dayKey) || 0;
        const evalRes = evaluateStrategyBar({
          bars,
          idx,
          activeTF: activeTFRef.current,
          strategyParams: strategyParamsRef.current,
          pendingICT: pendingICTRef.current,
          pendingMSS: pendingMSSRef.current,
          dayTradeCount: dayCount,
          drawOverlays: renderEach,
        });
        pendingICTRef.current = evalRes.nextPendingICT;
        pendingMSSRef.current = evalRes.nextPendingMSS;
        if (evalRes.overlays !== null) {
          stratOverlaysRef.current = evalRes.overlays;
        }
        if (evalRes.signal) {
          pendingStrategySignalRef.current = evalRes.signal;
        }
      }

      checkChallengeRules(bar, quietToasts);
      const eqVal = +getCurrentEquity(bar.close).toFixed(2);
      appendEquityPoint(bar.time, eqVal);

      if (renderEach) {
        chartRef.current?.updateLatestBar(bar);
      }
      return true;
    },
    [
      appendEquityPoint,
      checkChallengeRules,
      executeClose,
      executePartialClose,
      getActiveChallenge,
      getCurrentEquity,
      getMultiplier,
      openTrade,
      stopPlay,
    ]
  );

  const runPlayTick = useCallback(
    (speedMs: number) => {
      const prevTradesLen = tradesRef.current.length;
      const prevHadPos = !!openPosRef.current;
      const prevPassCount = masterPassCountRef.current;
      const prevBreachCount = breachCountRef.current;

      if (!advanceSingleBar(true)) {
        stopPlay();
        syncUIToEngine();
        persistSessionNow(false);
        return;
      }

      const tradeEvent =
        tradesRef.current.length !== prevTradesLen ||
        !!openPosRef.current !== prevHadPos ||
        masterPassCountRef.current !== prevPassCount ||
        breachCountRef.current !== prevBreachCount ||
        challengeLockedRef.current;

      const now = performance.now();
      if (tradeEvent || speedMs >= 150 || now - lastPlayUiSyncRef.current >= 220) {
        lastPlayUiSyncRef.current = now;
        syncUIToEngine();
      } else {
        setVisibleCount(visibleCountRef.current);
      }

      if (tradeEvent || now - lastPlaySaveAtRef.current >= 1200) {
        lastPlaySaveAtRef.current = now;
        persistSessionNow(true);
      }
    },
    [advanceSingleBar, persistSessionNow, stopPlay, syncUIToEngine]
  );

  const stepBars = useCallback(
    (n: number) => {
      for (let i = 0; i < n; i++) {
        if (!advanceSingleBar(n <= 10)) break;
      }
      if (n > 10) {
        chartRef.current?.resetChartData(allBarsRef.current.slice(0, visibleCountRef.current), true);
      }
      syncUIToEngine();
      chartRef.current?.forceRedrawOverlays();
      persistSessionNow(false);
    },
    [advanceSingleBar, persistSessionNow, syncUIToEngine]
  );

  const togglePlay = useCallback(() => {
    if (playTimerRef.current !== null) {
      stopPlay();
      syncUIToEngine();
      return;
    }
    const ms = modeRef.current === 'manual' ? playSpeedManual : playSpeedAuto;
    isPlayingRef.current = true;
    setIsPlaying(true);
    lastPlayUiSyncRef.current = performance.now();
    lastPlaySaveAtRef.current = performance.now();
    playTimerRef.current = window.setInterval(() => {
      runPlayTick(ms);
    }, ms);
  }, [playSpeedAuto, playSpeedManual, runPlayTick, stopPlay, syncUIToEngine]);

  // Apply playback speed changes immediately while playing
  useEffect(() => {
    if (!isPlaying || playTimerRef.current === null) return;
    window.clearInterval(playTimerRef.current);
    const ms = mode === 'manual' ? playSpeedManual : playSpeedAuto;
    playTimerRef.current = window.setInterval(() => {
      runPlayTick(ms);
    }, ms);
  }, [isPlaying, mode, playSpeedAuto, playSpeedManual, runPlayTick]);

  const recordWinningSetupCandidate = useCallback(
    (
      candidate: WinningSetupCandidate,
      opts?: { forceSave?: boolean; quietToast?: boolean }
    ): boolean => {
      if (!opts?.forceSave) return false;
      const res = upsertWinningSetup(winningVaultRef.current, candidate, {
        forceSave: true,
      });
      if (!res.entry || (!res.added && !res.updated)) return false;

      winningVaultRef.current = res.items;
      setWinningVault(res.items);

      if (!opts?.quietToast) {
        pushToast(
          `Saved "${res.entry.name}" (${res.entry.wins} wins · ${res.entry.winRatePct.toFixed(0)}% WR).`,
          'success'
        );
      }
      return true;
    },
    [pushToast]
  );

  const captureCurrentAutoRunToVault = useCallback(
    (forceSave = false, quietToast = false) => {
      if (!forceSave) return false;
      const rs = runStatsRef.current;
      const fallbackTrades = tradesRef.current;
      const useRunStats = rs.trades >= fallbackTrades.length && rs.trades > 0;

      let tradesCount = rs.trades;
      let winsCount = rs.wins;
      let gp = rs.grossWin;
      let gl = rs.grossLoss;
      let netPnl = rs.netPnl;
      let maxDd = rs.maxDdPct;

      if (!useRunStats) {
        tradesCount = fallbackTrades.length;
        const winTrades = fallbackTrades.filter((t) => t.pnl > 0);
        winsCount = winTrades.length;
        gp = winTrades.reduce((s, t) => s + t.pnl, 0);
        gl = Math.abs(fallbackTrades.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
        netPnl = fallbackTrades.reduce((s, t) => s + t.pnl, 0);
        maxDd = Math.max(maxDd, phaseMaxDDRatioRef.current * 100);
      }

      const winRatePct = tradesCount > 0 ? (winsCount / tradesCount) * 100 : 0;
      const pf = gl > 0 ? gp / gl : gp > 0 ? 99 : 0;

      return recordWinningSetupCandidate(
        {
          source: 'manual',
          symbol: symbolRef.current,
          isCustomCSV: isCustomCSVRef.current,
          timeframe: activeTFRef.current,
          strategyParams: strategyParamsRef.current,
          executionSettings: executionSettingsRef.current,
          wins: winsCount,
          trades: tradesCount,
          winRatePct,
          profitFactor: pf,
          netPnlDollars: netPnl,
          maxDdPct: maxDd,
          passedCount: masterPassCountRef.current,
          breachedCount: breachCountRef.current,
        },
        { forceSave: true, quietToast }
      );
    },
    [recordWinningSetupCandidate]
  );

  // Non-blocking chunked multi-year backtest runner (supports Restart or Resume from saved bar)
  const runStrategyInstant = useCallback(
    (restart = true) => {
      stopPlay();
      stopInstantRun();
      if (modeRef.current !== 'auto') {
        modeRef.current = 'auto';
        setMode('auto');
      }

      const total = allBarsRef.current.length;
      if (
        restart ||
        visibleCountRef.current <= 80 ||
        visibleCountRef.current >= total ||
        challengeLockedRef.current
      ) {
        resetSession();
      }

      instantRunCancelRef.current = false;
      isInstantRunningRef.current = true;
      setIsInstantRunning(true);
      const CHUNK_SIZE = 2000;
      let chunkIdx = 0;

      const runChunk = () => {
        if (instantRunCancelRef.current) {
          chartRef.current?.resetChartData(allBarsRef.current.slice(0, visibleCountRef.current), true);
          syncUIToEngine();
          isInstantRunningRef.current = false;
          setIsInstantRunning(false);
          persistSessionNow(false);
          return;
        }

        let processed = 0;
        while (
          processed < CHUNK_SIZE &&
          visibleCountRef.current < total &&
          !challengeLockedRef.current
        ) {
          advanceSingleBar(false, true);
          processed++;
        }
        chunkIdx++;

        if (visibleCountRef.current >= total || challengeLockedRef.current) {
          if (openPosRef.current && visibleCountRef.current > 0) {
            const last = allBarsRef.current[visibleCountRef.current - 1];
            executeClose(last.close, last.time, 'End');
          }
          chartRef.current?.resetChartData(allBarsRef.current.slice(0, visibleCountRef.current), true);
          syncUIToEngine();
          chartRef.current?.forceRedrawOverlays();
          isInstantRunningRef.current = false;
          setIsInstantRunning(false);
          persistSessionNow(false);
          pushToast(
            `Backtest finished: ${masterPassCountRef.current} Passed · ${breachCountRef.current} Breached (${tradesRef.current.length} trades in current phase).`,
            'success'
          );
          return;
        }

        setVisibleCount(visibleCountRef.current);
        setMasterPassCount(masterPassCountRef.current);
        setBreachCount(breachCountRef.current);
        setCashEquity(cashEquityRef.current);

        if (chunkIdx % 2 === 0) {
          persistSessionNow(true);
        }
        instantTimerRef.current = window.setTimeout(runChunk, 4);
      };

      instantTimerRef.current = window.setTimeout(runChunk, 4);
    },
    [
      advanceSingleBar,
      executeClose,
      persistSessionNow,
      pushToast,
      resetSession,
      stopInstantRun,
      stopPlay,
      syncUIToEngine,
    ]
  );

  useEffect(() => {
    return () => {
      if (playTimerRef.current !== null) window.clearInterval(playTimerRef.current);
      if (instantTimerRef.current !== null) window.clearTimeout(instantTimerRef.current);
    };
  }, []);

  const handleOpenManualTrade = (side: 'LONG' | 'SHORT') => {
    if (openPosRef.current || challengeLockedRef.current || !visibleCountRef.current) return;
    const bar = allBarsRef.current[visibleCountRef.current - 1];
    const val = parseFloat(tradeUnits) || 1;
    const sl = manualSL ? parseFloat(manualSL) : null;
    const tp = manualTP ? parseFloat(manualTP) : null;
    const mult = getMultiplier();
    let units = val;

    if (manualSizeMode === 'risk') {
      if (!sl) {
        pushToast('Enter a Stop Loss price to calculate Risk % sizing.', 'warn');
        return;
      }
      units = calcRiskSizedUnits(cashEquityRef.current, bar.close, sl, val, mult);
    }

    const dayKey = getFPTradingDayKey(bar.time);
    const gate = evaluatePreTradeRiskGate({
      challenge: getActiveChallenge(),
      challengeLocked: challengeLockedRef.current,
      currentEquity: getCurrentEquity(bar.close),
      dayOpenHighWater: dayOpenHighWaterRef.current,
      challengePeakEq: challengePeakEqRef.current,
      execution: executionSettingsRef.current,
      entryPrice: bar.close,
      slPrice: sl,
      tpPrice: tp,
      units,
      multiplier: mult,
      todayRealizedPnl:
        challengeDayKeyRef.current === dayKey ? dayRealizedPnlRef.current : 0,
    });

    if (!gate.allowed) {
      riskGateBlockedCountRef.current += 1;
      setRiskGateBlockedCount(riskGateBlockedCountRef.current);
      pushToast(gate.blockReason || 'Blocked by Pre-Trade Risk Gate.', 'warn');
      return;
    }

    openTrade(side, bar.close, bar.time, units, sl, tp, 'Manual');
    syncUIToEngine();
    persistSessionNow(false);
  };

  const handleCloseManualTrade = () => {
    if (!openPosRef.current || !visibleCountRef.current) return;
    const bar = allBarsRef.current[visibleCountRef.current - 1];
    executeClose(bar.close, bar.time, 'Manual Close');
    checkChallengeRules(bar);
    syncUIToEngine();
    persistSessionNow(false);
  };

  // Challenges actions
  const handleCreateFundingPips = (presetKey: FPPresetKey, size: number) => {
    const p = FP_PRESETS[presetKey];
    const ch: ChallengeConfig = {
      id: `fp_${Date.now()}`,
      name: p.name,
      baseName: p.name,
      runNumber: 1,
      size,
      phases: p.phases,
      p1Target: p.p1Target,
      p2Target: p.p2Target,
      dailyLoss: p.dailyLoss,
      maxLoss: p.maxLoss,
      ddType: p.ddType,
      minDays: p.minDays,
      consistency: p.consistency,
      currentPhase: p.phases === 0 ? 0 : 1,
      status: 'ACTIVE',
    };
    const next = [ch, ...challengesRef.current];
    challengesRef.current = next;
    activeChallengeIdRef.current = ch.id;
    setChallenges(next);
    setActiveChallengeId(ch.id);
    saveChallengesToStorage(next, ch.id);
    resetSession(ch);
    pushToast(`Launched ${ch.name}!`, 'success');
  };

  const handleCreateCustomChallenge = (
    cfg: Omit<ChallengeConfig, 'id' | 'currentPhase' | 'status'>
  ) => {
    const ch: ChallengeConfig = {
      ...cfg,
      id: `cust_${Date.now()}`,
      baseName: cfg.name,
      runNumber: 1,
      currentPhase: cfg.phases === 0 ? 0 : 1,
      status: 'ACTIVE',
    };
    const next = [ch, ...challengesRef.current];
    challengesRef.current = next;
    activeChallengeIdRef.current = ch.id;
    setChallenges(next);
    setActiveChallengeId(ch.id);
    saveChallengesToStorage(next, ch.id);
    resetSession(ch);
    pushToast(`Saved "${ch.name}"!`, 'info');
  };

  const handleSelectChallenge = (id: string) => {
    const found = challengesRef.current.find((c) => c.id === id);
    if (!found) return;
    activeChallengeIdRef.current = id;
    setActiveChallengeId(id);
    saveChallengesToStorage(challengesRef.current, id);
    resetSession(found);
    setCurrentPage('terminal');
  };

  const handleDeleteChallenge = (id: string) => {
    if (challengesRef.current.length <= 1) {
      pushToast('Keep at least 1 active challenge.', 'warn');
      return;
    }
    const next = challengesRef.current.filter((c) => c.id !== id);
    const nextActive = activeChallengeIdRef.current === id ? next[0].id : activeChallengeIdRef.current;
    challengesRef.current = next;
    activeChallengeIdRef.current = nextActive;
    setChallenges(next);
    setActiveChallengeId(nextActive);
    saveChallengesToStorage(next, nextActive);
  };

  const handleClearRecords = () => {
    challengeRecordsRef.current = [];
    setChallengeRecords([]);
    saveChallengeRecordsToStorage([]);
    pushToast('Cleared completed challenge records.', 'info');
  };

  const applyBestStrategyPreset = useCallback(
    (targetStrat?: StrategyId) => {
      const strat = targetStrat ?? strategyParamsRef.current.strategy;
      const preset = getChallengeAdjustedPreset(strat, getActiveChallenge());
      setStrategyParams((prev) => ({
        ...prev,
        strategy: strat,
        ...preset.strategyPatch,
      }));
      setExecutionSettings((prev) => {
        const next = { ...prev, ...preset.executionPatch };
        executionSettingsRef.current = next;
        return next;
      });
      setAutoRestartMaster(preset.autoRestartMaster);
      pushToast(`Applied "${preset.label}" rules for ${strat.toUpperCase()}.`, 'info');
    },
    [getActiveChallenge, pushToast]
  );

  const handleRunBenchmark = useCallback(() => {
    const bars = allBarsRef.current;
    if (bars.length < 100 || isBenchmarking) return;
    setIsBenchmarking(true);
    window.setTimeout(() => {
      try {
        const ch = getActiveChallenge();
        const rows = runAllStrategiesBenchmark({
          bars,
          activeTF: activeTFRef.current,
          challenge: ch,
          execution: executionSettingsRef.current,
          multiplier: getMultiplier(),
        });
        setStrategyBenchmarkRows(rows);

        pushToast(
          `Benchmarked all 6 strategies across ${Math.min(80000, bars.length).toLocaleString()} bars.`,
          'success'
        );
      } finally {
        setIsBenchmarking(false);
      }
    }, 16);
  }, [getActiveChallenge, getMultiplier, isBenchmarking, pushToast]);

  const handleRestoreWinningSetup = useCallback(
    (setup: SavedWinningSetup) => {
      stopPlay();
      stopInstantRun();
      modeRef.current = 'auto';
      setMode('auto');

      const nextParams: StrategyParams = { ...setup.strategyParams };
      strategyParamsRef.current = nextParams;
      setStrategyParams(nextParams);

      if (setup.executionSettings) {
        const nextExec = { ...setup.executionSettings };
        executionSettingsRef.current = nextExec;
        setExecutionSettings(nextExec);
      }

      if (!setup.isCustomCSV) {
        const symChanged = symbolRef.current !== setup.symbol || isCustomCSVRef.current;
        const tfChanged = activeTFRef.current !== setup.timeframe;
        if (symChanged || tfChanged) {
          setIsCustomCSV(false);
          isCustomCSVRef.current = false;
          setSymbol(setup.symbol);
          symbolRef.current = setup.symbol;
          loadBuiltInInstrument(setup.symbol, startYear, endYear, setup.timeframe, false);
        } else {
          resetSession();
        }
      } else if (isCustomCSVRef.current && activeTFRef.current !== setup.timeframe) {
        handleSwitchTimeframe(setup.timeframe);
      } else {
        resetSession();
      }

      pushToast(
        `Loaded winning setup "${setup.name}" (${setup.wins} wins · ${setup.winRatePct.toFixed(0)}% WR).`,
        'success'
      );
    },
    [
      endYear,
      handleSwitchTimeframe,
      loadBuiltInInstrument,
      pushToast,
      resetSession,
      startYear,
      stopInstantRun,
      stopPlay,
    ]
  );

  const handleTogglePinWinningSetup = useCallback((id: string) => {
    const next = togglePinWinningSetup(winningVaultRef.current, id);
    winningVaultRef.current = next;
    setWinningVault(next);
  }, []);

  const handleDeleteWinningSetup = useCallback(
    (id: string) => {
      const next = deleteWinningSetup(winningVaultRef.current, id);
      winningVaultRef.current = next;
      setWinningVault(next);
      pushToast('Removed setup from Winning Vault.', 'info');
    },
    [pushToast]
  );

  const handleClearUnpinnedWinningSetups = useCallback(() => {
    const next = clearUnpinnedWinningSetups(winningVaultRef.current);
    winningVaultRef.current = next;
    setWinningVault(next);
    pushToast('Cleared unpinned setups from Winning Vault.', 'info');
  }, [pushToast]);

  const handleJumpToTrade = useCallback(
    (trade: ClosedTrade) => {
      if (isPlayingRef.current) stopPlay();
      if (isInstantRunningRef.current) stopInstantRun();
      chartRef.current?.jumpToBarWindow(allBarsRef.current, trade);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      pushToast(`Jumped chart to ${trade.side} trade @ ${trade.entryPrice.toFixed(2)}.`, 'info');
    },
    [pushToast, stopInstantRun, stopPlay]
  );

  const activeChallenge = getActiveChallenge();
  const latestBar = visibleCount > 0 ? allBarsState[visibleCount - 1] : null;
  const currentEquity = latestBar ? getCurrentEquity(latestBar.close) : cashEquity;
  const spec = INSTRUMENT_SPECS[symbol];
  const isLiveMode = !isCustomCSV && (startYear === 'live' || symbol !== 'XAUUSD');
  const activeHistBounds = resolveHistYearBounds(
    startYear === 'live' ? '2004' : startYear,
    endYear
  );
  const multiplierTag = isCustomCSV
    ? `Multiplier: $${customCsvMult}/unit`
    : `Multiplier: $${spec.mult}/${spec.unitLabel}`;
  const chartTitle = `${isCustomCSV ? 'Real CSV' : symbol} · ${activeTF.toUpperCase()}`;
  const dataSourceLabel = isCustomCSV
    ? 'Real CSV'
    : isLiveMode
    ? liveFeedSource || 'Live Real-Time'
    : activeHistBounds.label;

  return (
    <div className="min-h-screen flex flex-col bg-[#05080e] text-[#e8eef7] relative">
      <div className="qo-backdrop" aria-hidden="true" />
      <TopNavAndClocks
        currentPage={currentPage}
        onSelectPage={setCurrentPage}
        showSessions={showSessions}
        onToggleSessions={() => setShowSessions((s) => !s)}
        statusText={statusText}
        user={authUser}
        isSigningIn={isSigningIn}
        onSignIn={() => void handleGoogleSignIn()}
        onSignOut={() => void handleGoogleSignOut()}
        onOpenTasks={() => setTasksDrawerOpen(true)}
      />

      {currentPage === 'terminal' && (
      <div className="flex flex-col flex-1 relative pb-20 md:pb-4">
        {/* Clean Structured Data Controls Bar (Instrument · Mode · From | To · CSV) */}
        <div className="px-3 sm:px-4 py-2.5 bg-[#0b0f18]/95 border-b border-[#1b2434] grid grid-cols-1 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2">
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
            <select
              aria-label="Select Instrument"
              value={symbol}
              onChange={(e) => handleSymbolChange(e.target.value as SymbolCode)}
              className="min-h-[42px] sm:min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-100 outline-none focus:border-[#5d94e8] min-w-0"
            >
              {(Object.keys(INSTRUMENT_SPECS) as SymbolCode[]).map((code) => (
                <option key={code} value={code}>
                  {INSTRUMENT_SPECS[code].label}
                </option>
              ))}
            </select>

            <div className="grid grid-cols-2 bg-[#070a11] p-1 rounded-lg border border-[#2a3547]">
              <button
                type="button"
                disabled={isLoadingDataset}
                onClick={() => handleToggleTerminalFeedMode(false)}
                className={`min-h-[34px] sm:min-h-[28px] px-2.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                  !isLiveMode && !isCustomCSV
                    ? 'bg-[#5d94e8] text-[#05080e]'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                History
              </button>
              <button
                type="button"
                disabled={isLoadingDataset}
                onClick={() => handleToggleTerminalFeedMode(true)}
                className={`min-h-[34px] sm:min-h-[28px] px-2.5 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                  isLiveMode
                    ? 'bg-[#4fdf8f] text-[#05080e]'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Live
              </button>
            </div>
          </div>

          {!isLiveMode && !isCustomCSV && (
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="grid grid-cols-[1fr_auto_1fr] sm:flex items-center gap-1.5 bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1">
                <select
                  aria-label="Historical start year"
                  value={activeHistBounds.fromYear}
                  disabled={isLoadingDataset}
                  onChange={(e) => handleHistYearChange(e.target.value, activeHistBounds.toYear)}
                  className="min-h-[34px] sm:min-h-[28px] bg-transparent px-1.5 text-xs font-mono-num font-bold text-slate-100 outline-none cursor-pointer"
                >
                  {HIST_YEAR_OPTIONS.map((yr) => (
                    <option key={yr} value={yr} className="bg-[#0b0f18]">
                      {yr}
                    </option>
                  ))}
                </select>
                <span className="text-slate-500 text-xs font-mono-num" aria-hidden="true">|</span>
                <select
                  aria-label="Historical end year"
                  value={activeHistBounds.toYear}
                  disabled={isLoadingDataset}
                  onChange={(e) => handleHistYearChange(activeHistBounds.fromYear, e.target.value)}
                  className="min-h-[34px] sm:min-h-[28px] bg-transparent px-1.5 text-xs font-mono-num font-bold text-slate-100 outline-none cursor-pointer"
                >
                  {HIST_YEAR_OPTIONS.map((yr) => (
                    <option key={yr} value={yr} className="bg-[#0b0f18]">
                      {yr}
                    </option>
                  ))}
                </select>
              </div>
              {!periodChosen && (
                <button
                  type="button"
                  disabled={isLoadingDataset}
                  onClick={() =>
                    handleHistYearChange(activeHistBounds.fromYear, activeHistBounds.toYear)
                  }
                  className="min-h-[38px] sm:min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#5d94e8]/15 border border-[#5d94e8]/55 text-[#84ceff] hover:bg-[#5d94e8]/25 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  Load Period
                </button>
              )}
            </div>
          )}

          {isCustomCSV && (
            <select
              aria-label="Custom CSV Dollar Multiplier"
              value={customCsvMult}
              onChange={(e) => {
                const next = Number(e.target.value) || 1;
                setCustomCsvMult(next);
                customCsvMultRef.current = next;
              }}
              className="min-h-[42px] sm:min-h-[36px] bg-[#070a11] border border-[#5d94e8]/55 rounded-lg px-2.5 py-1.5 text-xs font-mono-num font-semibold text-[#84ceff] outline-none shrink-0"
            >
              <option value={1}>CSV: $1/unit</option>
              <option value={2}>CSV: $2/pt (MNQ)</option>
              <option value={20}>CSV: $20/pt (NQ)</option>
              <option value={100}>CSV: $100/lot (Gold)</option>
            </select>
          )}

          {isLoadingDataset && (
            <span className="text-[11px] font-mono-num text-[#84ceff] whitespace-nowrap">
              {loadingLiveFeed ? 'Connecting live...' : 'Loading XAUUSD...'}
            </span>
          )}

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:ml-auto">
            <button
              type="button"
              onClick={exportMarketCSV}
              className="min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] cursor-pointer whitespace-nowrap"
            >
              Download CSV
            </button>

            <label className="cursor-pointer">
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={handleCSVUpload}
              />
              <span className="w-full min-h-[42px] sm:min-h-[36px] inline-flex items-center justify-center px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] whitespace-nowrap">
                Upload CSV
              </span>
            </label>
          </div>
        </div>

        {/* Main Workspace Grid */}
        <div className="p-2.5 sm:p-3.5 grid grid-cols-1 lg:grid-cols-[54px_1fr_340px] gap-3 items-start flex-1">
          <div className="lg:sticky lg:top-3">
            <DrawToolbar
              drawTool={drawTool}
              onSelectTool={(t) => {
                if (t !== 'edit') setSelectedDrawIdx(-1);
                setDrawTool(t);
              }}
              hasSelectedDrawing={selectedDrawIdx >= 0}
              onDeleteSelected={() => {
                if (selectedDrawIdx >= 0) {
                  setDrawings((prev) => prev.filter((_, i) => i !== selectedDrawIdx));
                  setSelectedDrawIdx(-1);
                }
              }}
              onUndo={() => {
                setDrawings((prev) => prev.slice(0, -1));
                setSelectedDrawIdx(-1);
              }}
              onClearAll={() => {
                setDrawings([]);
                setSelectedDrawIdx(-1);
              }}
              magnetSnap={magnetSnap}
              onToggleMagnet={() => setMagnetSnap((m) => !m)}
              drawColor={drawColor}
              onChangeDrawColor={setDrawColor}
            />
          </div>

          <div className="flex flex-col gap-3 min-w-0">
            <ChartWorkspace
              ref={chartRef}
              chartTitle={chartTitle}
              dataSourceLabel={dataSourceLabel}
              activeTF={activeTF}
              onSwitchTimeframe={handleSwitchTimeframe}
              allBars={allBarsState}
              visibleCount={visibleCount}
              showSessions={showSessions}
              indicators={indicators}
              onToggleIndicator={(k) => setIndicators((prev) => ({ ...prev, [k]: !prev[k] }))}
              onHideAllOverlays={() => {
                setIndicators({
                  fvg: false,
                  pdhl: false,
                  swings: false,
                  patterns: false,
                  ema20: false,
                  ema50: false,
                  ema200: false,
                  bb: false,
                  vwap: false,
                });
                setSubPaneMode('none');
              }}
              subPaneMode={subPaneMode}
              onSelectSubPane={setSubPaneMode}
              drawTool={drawTool}
              onChangeDrawTool={setDrawTool}
              drawings={drawings}
              onChangeDrawings={setDrawings}
              selectedDrawIdx={selectedDrawIdx}
              onSelectDrawIdx={setSelectedDrawIdx}
              magnetSnap={magnetSnap}
              drawColor={drawColor}
              isPlaying={isPlaying}
              isInstantRunning={isInstantRunning}
              onStepBars={stepBars}
              onTogglePlay={togglePlay}
              onQuickTrade={handleOpenManualTrade}
              onQuickClose={handleCloseManualTrade}
              hasOpenPosition={!!openPosition}
            />

            {/* Pro Strategy Settings & Bars Player directly under chart area */}
            {mode === 'auto' && (
              <ProStrategyDock
                strategyParams={strategyParams}
                onUpdateStrategyParams={(patch) =>
                  setStrategyParams((prev) => ({ ...prev, ...patch }))
                }
                executionSettings={executionSettings}
                onUpdateExecutionSettings={(patch) => {
                  setExecutionSettings((prev) => {
                    const next = { ...prev, ...patch };
                    executionSettingsRef.current = next;
                    return next;
                  });
                }}
                isPlaying={isPlaying}
                isInstantRunning={isInstantRunning}
                onReset={() => resetSession()}
                onStepBars={stepBars}
                onTogglePlay={togglePlay}
                onInstantRun={() => runStrategyInstant(true)}
                onResumeRun={() => runStrategyInstant(false)}
                canResume={
                  visibleCount > 80 &&
                  visibleCount < allBarsState.length &&
                  !challengeLocked
                }
                onStopInstantRun={stopInstantRun}
                playSpeedAuto={playSpeedAuto}
                onChangePlaySpeedAuto={setPlaySpeedAuto}
                autoRestartMaster={autoRestartMaster}
                onToggleAutoRestartMaster={setAutoRestartMaster}
                autoRestartBreach={autoRestartBreach}
                onToggleAutoRestartBreach={setAutoRestartBreach}
                autoApplyPreset={autoApplyPreset}
                onToggleAutoApplyPreset={setAutoApplyPreset}
                activeChallenge={activeChallenge}
                onApplyBestPreset={applyBestStrategyPreset}
                visibleCount={visibleCount}
                totalBars={allBarsState.length}
                masterPassCount={masterPassCount}
                breachCount={breachCount}
                riskGateBlockedCount={riskGateBlockedCount}
                latestBarTime={latestBar?.time ?? null}
                winningVault={winningVault}
                multiplier={getMultiplier()}
                unitLabel={isCustomCSV ? 'Units' : spec.unitLabel}
                onRestoreWinningSetup={handleRestoreWinningSetup}
                onSaveCurrentSetup={() => {
                  captureCurrentAutoRunToVault(true, false);
                }}
              />
            )}

            <ErrorBoundary inline title="Strategy Lab failed to load">
              <Suspense
                fallback={
                  <div className="bg-[#0b0f18] border border-[#2a3547] rounded-xl p-4 text-xs text-slate-400">
                    Loading Strategy Lab...
                  </div>
                }
              >
                <StrategyLabPanel
                  symbol={symbol}
                  isCustomCSV={isCustomCSV}
                  activeTF={activeTF}
                  allBars={allBarsState}
                  strategyParams={strategyParams}
                  executionSettings={executionSettings}
                  activeChallenge={activeChallenge}
                  trades={trades}
                  strategyBenchmarkRows={strategyBenchmarkRows}
                  multiplier={getMultiplier()}
                  winningVault={winningVault}
                  autoSaveWinners={autoSaveWinners}
                  onToggleAutoSaveWinners={() => {}}
                  onAutoSaveCandidate={() => {}}
                  onSaveCurrentSetup={() => {
                    captureCurrentAutoRunToVault(true, false);
                  }}
                  onRestoreWinningSetup={handleRestoreWinningSetup}
                  onTogglePinWinningSetup={handleTogglePinWinningSetup}
                  onDeleteWinningSetup={handleDeleteWinningSetup}
                  onClearUnpinnedWinningSetups={handleClearUnpinnedWinningSetups}
                  onApplyPatch={(patch, label) => {
                    modeRef.current = 'auto';
                    setMode('auto');
                    setStrategyParams((prev) => ({ ...prev, ...patch }));
                    pushToast(
                      `Applied ${label} to ${strategyParamsRef.current.strategy.toUpperCase()}.`,
                      'success'
                    );
                  }}
                />
              </Suspense>
            </ErrorBoundary>

            <ErrorBoundary inline title="Analytics & Journal failed to load">
              <Suspense
                fallback={
                  <div className="bg-[#0b0f18] border border-[#2a3547] rounded-xl p-4 text-xs text-slate-400">
                    Loading Analytics &amp; Trade Journal...
                  </div>
                }
              >
                <StatsAndHistory
                  initialSize={activeChallenge.size}
                  currentEquity={currentEquity}
                  equityCurve={equityCurve}
                  trades={trades}
                  activeChallenge={activeChallenge}
                  strategyBenchmarkRows={strategyBenchmarkRows}
                  isBenchmarking={isBenchmarking}
                  onRunBenchmark={handleRunBenchmark}
                  onSelectStrategyFromBenchmark={(id) => {
                    modeRef.current = 'auto';
                    setMode('auto');
                    applyBestStrategyPreset(id);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  onJumpToTrade={handleJumpToTrade}
                  onExportTradesCSV={exportTradesCSV}
                  cumulativeStats={{
                    passed: masterPassCount,
                    breached: breachCount,
                    trades: runStatsRef.current.trades,
                    wins: runStatsRef.current.wins,
                    netPnl: runStatsRef.current.netPnl,
                    maxDdPct: runStatsRef.current.maxDdPct,
                  }}
                />
              </Suspense>
            </ErrorBoundary>
          </div>

          <div className="lg:sticky lg:top-3 min-w-0">
            <ControlSidebar
              activeChallenge={activeChallenge}
              currentEquity={currentEquity}
              dayOpenHighWater={dayOpenHighWater}
              challengePeakEq={challengePeakEq}
              tradingDaysCount={tradingDaysCount}
              challengeLocked={challengeLocked}
              masterPassCount={masterPassCount}
              breachCount={breachCount}
              riskGateBlockedCount={riskGateBlockedCount}
              executionSettings={executionSettings}
              onUpdateExecutionSettings={(patch) => {
                setExecutionSettings((prev) => {
                  const next = { ...prev, ...patch };
                  executionSettingsRef.current = next;
                  return next;
                });
              }}
              mode={mode}
              onSwitchMode={(m) => {
                stopPlay();
                stopInstantRun();
                modeRef.current = m;
                setMode(m);
                resetSession();
              }}
              isPlaying={isPlaying}
              onReset={() => resetSession()}
              onStepBars={stepBars}
              onTogglePlay={togglePlay}
              manualSizeMode={manualSizeMode}
              onChangeManualSizeMode={setManualSizeMode}
              tradeUnits={tradeUnits}
              onChangeTradeUnits={setTradeUnits}
              manualSL={manualSL}
              onChangeManualSL={setManualSL}
              manualTP={manualTP}
              onChangeManualTP={setManualTP}
              playSpeedManual={playSpeedManual}
              onChangePlaySpeedManual={setPlaySpeedManual}
              onOpenManualTrade={handleOpenManualTrade}
              onCloseManualTrade={handleCloseManualTrade}
              openPosition={openPosition}
              latestBar={latestBar}
              multiplier={getMultiplier()}
              unitLabel={isCustomCSV ? 'Units' : spec.unitLabel}
              multiplierTag={multiplierTag}
              visibleCount={visibleCount}
              totalBars={allBarsState.length}
              onOpenChallengesPage={() => setCurrentPage('challenges')}
            />
          </div>
        </div>
      </div>
      )}

      {currentPage === 'vp_zones' && (
        <div className="relative">
          <ErrorBoundary inline title="Ai Trade failed to load">
            <Suspense
              fallback={
                <div className="p-6 text-xs text-slate-400">Loading Ai Trade...</div>
              }
            >
              <VpZonesSRView
                winningVault={winningVault}
                ftmPresetRequestKey={ftmPresetRequestKey}
                onSaveWinningSetup={(candidate) =>
                  recordWinningSetupCandidate(candidate, { forceSave: true })
                }
                onTogglePinWinningSetup={handleTogglePinWinningSetup}
                onDeleteWinningSetup={handleDeleteWinningSetup}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      )}

      {currentPage === 'challenges' && (
        <div className="relative pb-20 md:pb-4">
          <ErrorBoundary inline title="Prop Challenges failed to load">
            <Suspense
              fallback={
                <div className="p-6 text-xs text-slate-400">Loading Challenges...</div>
              }
            >
              <ChallengesView
                challenges={challenges}
                challengeRecords={challengeRecords}
                activeChallengeId={activeChallengeId}
                onGoTerminal={() => setCurrentPage('terminal')}
                onGoAiTrade={(activateFtm) => {
                  if (activateFtm) setFtmPresetRequestKey((k) => k + 1);
                  setCurrentPage('vp_zones');
                }}
                onCreateFundingPips={handleCreateFundingPips}
                onCreateCustom={handleCreateCustomChallenge}
                onSelectChallenge={handleSelectChallenge}
                onDeleteChallenge={handleDeleteChallenge}
                onClearRecords={handleClearRecords}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      )}

      {tasksDrawerOpen && (
        <ErrorBoundary inline title="Tasks drawer failed to load">
          <Suspense fallback={null}>
            <GoogleTasksDrawer
              open={tasksDrawerOpen}
              onClose={() => setTasksDrawerOpen(false)}
              user={authUser}
              accessToken={workspaceToken}
              onSignIn={handleGoogleSignIn}
              isSigningIn={isSigningIn}
              activeSetupSummary={`${symbol} ${activeTF.toUpperCase()} · ${strategyParams.strategy.toUpperCase()} (${
                strategyParams.sizingMode === 'lots'
                  ? `${+(strategyParams.fixedLots ?? 1).toFixed(2)} lots`
                  : `${strategyParams.riskPct}% risk`
              }, ${strategyParams.minRR}R)`}
              onNotify={pushToast}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Toast Container */}
      <div className="fixed bottom-20 md:bottom-4 right-4 z-[999] flex flex-col gap-2 max-w-xs">
        {toasts.map((t) => {
          const border =
            t.tone === 'error'
              ? 'border-[#e5404a]'
              : t.tone === 'success'
              ? 'border-[#4fdf8f]'
              : t.tone === 'warn'
              ? 'border-[#dd9138]'
              : 'border-[#5d94e8]';
          return (
            <div
              key={t.id}
              className={`bg-[#0b0f18] border ${border} text-slate-100 px-3.5 py-2.5 rounded-xl text-xs font-semibold shadow-2xl`}
            >
              {t.message}
            </div>
          );
        })}
      </div>
    </div>
  );
}
