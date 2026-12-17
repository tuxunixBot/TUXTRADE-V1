import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CrosshairMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';
import {
  Activity,
  BookmarkPlus,
  ChevronDown,
  Code2,
  Download,
  Eye,
  EyeOff,
  FastForward,
  Layers,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  StepForward,
  Trash2,
  Trophy,
  Upload,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import type {
  DrawingItem,
  DrawPoint,
  DrawTool,
  OHLCBar,
  StrategyParams,
  SymbolCode,
  Timeframe,
} from '../types/trading';
import { DrawToolbar } from './DrawToolbar';
import {
  DRAW_COLOR_PALETTE,
  findBarLogicalIndexByTime,
  hitTestDrawingItems,
  renderUserDrawingsCanvas,
  resolvePositionStopPrice,
  snapPointToCandleOHLC,
} from '../utils/chartDrawings';
import {
  fetchHistoricalRangeOHLC,
  fetchHistoricalWindowOHLC,
  fetchLiveOHLC,
  runServerFullBacktest,
  subscribeLiveMarketFeed,
  type ServerBacktestProgress,
} from '../utils/liveMarketFeed';
import {
  HIST_YEAR_OPTIONS,
  parseCSVMarketData,
  resampleBars,
  resolveHistYearBounds,
} from '../utils/marketData';
import {
  calcVPPositionQty,
  computeVolumeProfileRange,
  computeVPAnalytics,
  DEFAULT_VP_ZONES_SETTINGS,
  FTM_5K_GOLD_PRESET_SETTINGS,
  getNYDateTimeParts,
  REALISTIC_PHASE_A_PRESET,
  runVPZonesOptimizer,
  sliceVPResultAtBar,
  summarizeVPTrades,
  type VPBacktestSummary,
  type VPBacktestTrade,
  type VPBarOutput,
  type VPCandle,
  type VPEquityPoint,
  type VPOptimizerCandidate,
  type VPOptimizerReport,
  type VPStreamingBacktestResult,
  type VPTradeAnalytics,
  type VPZonesSRRunResult,
  type VPZonesSRSettings,
} from '../utils/vpZonesSR';
import {
  createInitialLiveTradingState,
  DEFAULT_VP_STRATEGY_PARAMS,
  isCoreTerminalStrategyId,
  isPineStrategyId,
  runVPBotStrategy,
  stepLiveTradingEngine,
  VP_BOT_STRATEGIES,
  type VPBotStrategyId,
  type VPLiveTradingState,
} from '../utils/vpStrategyRunner';
import { isGoldPart1StrategyId } from '../utils/goldPart1Strategies';
import {
  compilePineScript,
  loadSavedPineScripts,
  savePineScriptsToStorage,
  type SavedPineScript,
} from '../utils/pineScriptEngine';
import { PineScriptModal } from './PineScriptModal';
import { RobustnessStudioPanel } from './RobustnessStudioPanel';
import type { SavedWinningSetup, WinningSetupCandidate } from '../utils/winningVault';

type VPDatasetSource =
  | 'xau_kaggle'
  | 'live_xau'
  | 'live_mnq'
  | 'live_sp500'
  | 'live_btc'
  | 'live_eth'
  | 'live_sol'
  | 'csv';

type VPTimeframe = Timeframe;
type VPSettingsGroup = 'vp_levels' | 'zones_entry' | 'risk_session';
type VPJournalFilter = 'all' | 'LONG' | 'SHORT' | 'WIN' | 'LOSS' | 'REVERSED_1R';

interface InstrumentFeedMeta {
  symbol: SymbolCode;
  label: string;
  pointValue: number;
  tickSize: number;
  fractional: boolean;
  defaultSpreadTicks: number;
}

const LIVE_DATASET_META: Partial<Record<VPDatasetSource, InstrumentFeedMeta>> = {
  live_xau: { symbol: 'XAUUSD', label: 'Live · XAUUSD', pointValue: 100, tickSize: 0.01, fractional: true, defaultSpreadTicks: 25 },
  live_mnq: { symbol: 'MNQ', label: 'Live · MNQ Futures', pointValue: 2, tickSize: 0.25, fractional: false, defaultSpreadTicks: 2 },
  live_sp500: { symbol: 'SP500', label: 'Live · S&P 500', pointValue: 5, tickSize: 0.25, fractional: false, defaultSpreadTicks: 1 },
  live_btc: { symbol: 'BTCUSDT', label: 'Live · BTCUSDT', pointValue: 1, tickSize: 0.1, fractional: true, defaultSpreadTicks: 5 },
  live_eth: { symbol: 'ETHUSDT', label: 'Live · ETHUSDT', pointValue: 1, tickSize: 0.01, fractional: true, defaultSpreadTicks: 5 },
  live_sol: { symbol: 'SOLUSDT', label: 'Live · SOLUSDT', pointValue: 1, tickSize: 0.01, fractional: true, defaultSpreadTicks: 2 },
};

const HIST_DATASET_META: Partial<Record<VPDatasetSource, InstrumentFeedMeta>> = {
  xau_kaggle: {
    symbol: 'XAUUSD',
    label: 'Kaggle XAUUSD (2004–2026)',
    pointValue: 100,
    tickSize: 0.01,
    fractional: true,
    defaultSpreadTicks: 25,
  },
};

function resolveSymbolForDataset(ds: VPDatasetSource): SymbolCode {
  return LIVE_DATASET_META[ds]?.symbol ?? HIST_DATASET_META[ds]?.symbol ?? 'XAUUSD';
}

function liveDatasetForSymbol(sym: SymbolCode): VPDatasetSource {
  switch (sym) {
    case 'XAUUSD':
      return 'live_xau';
    case 'MNQ':
    case 'NQ':
      return 'live_mnq';
    case 'SP500':
      return 'live_sp500';
    case 'BTCUSDT':
      return 'live_btc';
    case 'ETHUSDT':
      return 'live_eth';
    case 'SOLUSDT':
      return 'live_sol';
  }
}

function histDatasetForSymbol(sym: SymbolCode): VPDatasetSource {
  return sym === 'XAUUSD' ? 'xau_kaggle' : liveDatasetForSymbol(sym);
}

function normalizeLegacyVPDataset(raw: unknown): VPDatasetSource {
  if (raw === 'xau_kaggle' || raw === 'csv') return raw;
  if (typeof raw === 'string' && raw in LIVE_DATASET_META) return raw as VPDatasetSource;
  if (raw === 'hist_mnq' || raw === 'mnq' || raw === 'nq') return 'live_mnq';
  if (raw === 'hist_sp500') return 'live_sp500';
  if (raw === 'hist_btc') return 'live_btc';
  if (raw === 'hist_eth') return 'live_eth';
  if (raw === 'hist_sol') return 'live_sol';
  return 'xau_kaggle';
}

function htfMinutesToTimeframe(mins: number): Timeframe {
  if (mins >= 43200) return '1M';
  if (mins >= 10080) return '1w';
  if (mins >= 1440) return '1d';
  if (mins >= 240) return '4h';
  if (mins >= 60) return '1h';
  if (mins >= 30) return '30m';
  if (mins >= 15) return '15m';
  if (mins >= 5) return '5m';
  return '1m';
}

function tfToSeconds(tf: VPTimeframe): number {
  switch (tf) {
    case '1m':
      return 60;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '30m':
      return 1800;
    case '1h':
      return 3600;
    case '4h':
      return 14400;
    case '1d':
      return 86400;
    case '1w':
      return 604800;
    case '1M':
      return 2592000;
  }
}

function tfToMinutes(tf: VPTimeframe): number {
  return tfToSeconds(tf) / 60;
}

interface SavedVPSetup {
  id: string;
  name: string;
  strategyId?: VPBotStrategyId;
  strategyParams?: StrategyParams;
  dataset: VPDatasetSource;
  timeframe: VPTimeframe;
  settings: VPZonesSRSettings;
  winRatePct: number;
  trades: number;
  netPnL: number;
  returnPct: number;
  pinned: boolean;
  savedAt: number;
}

export interface VpZonesSRViewProps {
  winningVault?: SavedWinningSetup[];
  ftmPresetRequestKey?: number;
  onSaveWinningSetup?: (candidate: WinningSetupCandidate) => boolean;
  onTogglePinWinningSetup?: (id: string) => void;
  onDeleteWinningSetup?: (id: string) => void;
}

const VP_VAULT_KEY = 'tuxtrade_vp_vault_v1';
const VP_DRAWINGS_KEY = 'tuxtrade_vp_drawings_v1';
const EXEC_TIMEFRAMES: VPTimeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M'];
const BIAS_TIMEFRAMES: Array<{ minutes: number; label: string }> = [
  { minutes: 15, label: '15m' },
  { minutes: 30, label: '30m' },
  { minutes: 60, label: '1H' },
  { minutes: 240, label: '4H' },
  { minutes: 1440, label: '1D' },
  { minutes: 10080, label: '1W' },
];
const CAPITAL_PRESETS = [1000, 5000, 10000, 25000, 50000, 100000, 250000];
const LOT_PRESETS = [0.01, 0.05, 0.1, 0.25, 0.5, 1.0, 2.0, 5.0];
const RISK_PCT_PRESETS = [0.25, 0.5, 1.0, 1.5, 2.0];
const RISK_USD_PRESETS = [50, 100, 200, 500, 1000];
const PLAYER_SPEEDS = [
  { ms: 400, step: 1, label: '1x' },
  { ms: 160, step: 2, label: '5x' },
  { ms: 60, step: 4, label: '15x' },
  { ms: 20, step: 12, label: '60x' },
];

function loadVPVault(): SavedVPSetup[] {
  try {
    const raw = localStorage.getItem(VP_VAULT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is SavedVPSetup => Boolean(item && typeof item === 'object' && item.id))
      .map((item) => ({
        ...item,
        dataset: normalizeLegacyVPDataset(item.dataset),
      }));
  } catch {
    return [];
  }
}

function saveVPVault(items: SavedVPSetup[]): void {
  try {
    localStorage.setItem(VP_VAULT_KEY, JSON.stringify(items.slice(0, 30)));
  } catch {
    // ignore storage errors
  }
}

function loadVPDrawings(): DrawingItem[] {
  try {
    const raw = localStorage.getItem(VP_DRAWINGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (d): d is DrawingItem =>
        Boolean(d && typeof d === 'object' && d.p1 && typeof d.p1.time === 'number' && typeof d.p1.price === 'number')
    );
  } catch {
    return [];
  }
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(93, 148, 232, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((v) => Number.isNaN(v))) return `rgba(93, 148, 232, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function formatNYTimestamp(unixSec: number, timezone: string): string {
  const ny = getNYDateTimeParts(unixSec, timezone);
  const mm = String(ny.month).padStart(2, '0');
  const dd = String(ny.day).padStart(2, '0');
  const hh = String(ny.hour).padStart(2, '0');
  const min = String(ny.minute).padStart(2, '0');
  return `${ny.year}-${mm}-${dd} ${hh}:${min}`;
}

export function VpZonesSRView({
  winningVault = [],
  ftmPresetRequestKey = 0,
  onSaveWinningSetup,
  onTogglePinWinningSetup,
  onDeleteWinningSetup,
}: VpZonesSRViewProps) {
  const [selectedStrategy, setSelectedStrategy] = useState<VPBotStrategyId>('vp_zones');
  const [strategyParams, setStrategyParams] = useState<StrategyParams>(() => ({
    ...DEFAULT_VP_STRATEGY_PARAMS,
  }));
  const [datasetSource, setDatasetSource] = useState<VPDatasetSource>('xau_kaggle');
  const [timeframe, setTimeframe] = useState<VPTimeframe>('5m');
  const [histFromYear, setHistFromYear] = useState('2004');
  const [histToYear, setHistToYear] = useState('2026');
  const [hasSelectedPeriod, setHasSelectedPeriod] = useState(false);
  const [settings, setSettings] = useState<VPZonesSRSettings>(() => ({
    ...DEFAULT_VP_ZONES_SETTINGS,
    ...REALISTIC_PHASE_A_PRESET,
    baseSpreadTicks: 25,
    pointValue: 100,
    tickSize: 0.01,
    allowFractionalQty: true,
    fixedLots: 0.1,
  }));
  const [settingsTab, setSettingsTab] = useState<VPSettingsGroup>('vp_levels');
  const [showAdvancedParams, setShowAdvancedParams] = useState(false);
  const [showBiasEma, setShowBiasEma] = useState(true);
  const [showSignals, setShowSignals] = useState(true);
  const [hiddenPinePlots, setHiddenPinePlots] = useState<Record<string, boolean>>({});
  const [showChartHud, setShowChartHud] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tuxtrade_vp_show_hud') !== '0';
    } catch {
      return true;
    }
  });
  const toggleChartHud = useCallback(() => {
    setShowChartHud((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('tuxtrade_vp_show_hud', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pineScripts, setPineScripts] = useState<SavedPineScript[]>(() => loadSavedPineScripts());
  const [pineModalOpen, setPineModalOpen] = useState(false);
  const [editingPineId, setEditingPineId] = useState<string | null>(null);

  const activePineScript = useMemo(
    () =>
      isPineStrategyId(selectedStrategy)
        ? pineScripts.find((p) => `pine:${p.id}` === selectedStrategy) ?? null
        : null,
    [selectedStrategy, pineScripts]
  );

  const rawUploadedBarsRef = useRef<OHLCBar[] | null>(null);
  const historicalBarsRef = useRef<OHLCBar[]>([]);
  const historicalBiasBarsRef = useRef<OHLCBar[]>([]);
  const liveBarsRef = useRef<OHLCBar[]>([]);
  const liveBiasBarsRef = useRef<OHLCBar[]>([]);

  const [datasetVersion, setDatasetVersion] = useState(0);
  const [uploadedName, setUploadedName] = useState<string>('');
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [historicalMeta, setHistoricalMeta] = useState<{
    source: string;
    coverageStart: string;
    coverageEnd: string;
    totalMatched?: number;
    truncated?: boolean;
    note?: string;
  } | null>(null);

  const [serverFullResult, setServerFullResult] = useState<VPStreamingBacktestResult | null>(null);
  const [loadingFullBacktest, setLoadingFullBacktest] = useState(false);
  const [fullBacktestProgress, setFullBacktestProgress] = useState<ServerBacktestProgress<
    VPBacktestSummary,
    VPBacktestTrade,
    VPEquityPoint,
    VPTradeAnalytics
  > | null>(null);
  const fullBacktestAbortRef = useRef<AbortController | null>(null);
  const [manualBacktestState, setManualBacktestState] = useState<{
    result: VPZonesSRRunResult;
    offset: number;
    legacySummary: VPBacktestSummary | null;
  } | null>(null);
  const [backtestDirty, setBacktestDirty] = useState(false);
  const [tradeChartWindow, setTradeChartWindow] = useState<{
    tradeId: number;
    bars: VPCandle[];
  } | null>(null);

  // START LIVE Paper Bot Engine
  const [liveTrading, setLiveTrading] = useState<VPLiveTradingState | null>(null);
  const liveTradingRef = useRef<VPLiveTradingState | null>(null);
  liveTradingRef.current = liveTrading;
  const pendingStartLiveRef = useRef(false);
  const [liveFeedDisconnected, setLiveFeedDisconnected] = useState(false);

  const applyFtm5kGoldPreset = useCallback(() => {
    setSelectedStrategy('gold_sweep_delta');
    setTimeframe('5m');
    setSettings((prev) => ({
      ...prev,
      ...REALISTIC_PHASE_A_PRESET,
      ...FTM_5K_GOLD_PRESET_SETTINGS,
    }));
    setInspectIdxOverride(null);
    setSelectedTradeId(null);
  }, []);

  const lastFtmReqRef = useRef(0);
  useEffect(() => {
    if (ftmPresetRequestKey > 0 && ftmPresetRequestKey !== lastFtmReqRef.current) {
      lastFtmReqRef.current = ftmPresetRequestKey;
      applyFtm5kGoldPreset();
    }
  }, [ftmPresetRequestKey, applyFtm5kGoldPreset]);

  // Interactive Chart Drawing Tools state
  const [drawTool, setDrawTool] = useState<DrawTool>('cursor');
  const [magnetSnap, setMagnetSnap] = useState(true);
  const [drawColor, setDrawColor] = useState<string>(DRAW_COLOR_PALETTE[0]);
  const [drawings, setDrawings] = useState<DrawingItem[]>(() => loadVPDrawings());
  const [selectedDrawIdx, setSelectedDrawIdx] = useState(-1);

  // Interactive Bar Player state
  const [inspectIdxOverride, setInspectIdxOverride] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playerSpeedIdx, setPlayerSpeedIdx] = useState(1);
  const [selectedTradeId, setSelectedTradeId] = useState<number | null>(null);

  // TradingView-style UI layout state
  const [accountPopoverOpen, setAccountPopoverOpen] = useState(false);
  const [layersPopoverOpen, setLayersPopoverOpen] = useState(false);
  const [showEquityPane, setShowEquityPane] = useState(true);
  const [workspaceTab, setWorkspaceTab] = useState<'journal' | 'robustness' | 'optimizer'>('journal');
  const accountPopoverRef = useRef<HTMLDivElement>(null);
  const layersPopoverRef = useRef<HTMLDivElement>(null);

  // Pro Analytics, Optimizer & Vault state
  const [journalFilter, setJournalFilter] = useState<VPJournalFilter>('all');
  const [journalQuery, setJournalQuery] = useState('');
  const [optimizerReport, setOptimizerReport] = useState<VPOptimizerReport | null>(null);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [vpVault, setVpVault] = useState<SavedVPSetup[]>(() => loadVPVault());
  const [customSetupName, setCustomSetupName] = useState('');
  const [vaultNotice, setVaultNotice] = useState<string | null>(null);

  const chartStageRef = useRef<HTMLDivElement>(null);
  const chartBoxRef = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const chartApiRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const emaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const pinePlotSeriesRef = useRef<ISeriesApi<'Line'>[]>([]);
  const drawOverlayRef = useRef<() => void>(() => {});
  const drawUserDrawingsRef = useRef<() => void>(() => {});

  const eqChartBoxRef = useRef<HTMLDivElement>(null);
  const eqChartApiRef = useRef<IChartApi | null>(null);
  const eqSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const ddSeriesRef = useRef<ISeriesApi<'Baseline'> | null>(null);
  const tradesRef = useRef<VPBacktestTrade[]>([]);
  const drawToolRef = useRef<DrawTool>(drawTool);
  drawToolRef.current = drawTool;
  const tfRef = useRef<VPTimeframe>(timeframe);
  tfRef.current = timeframe;

  // Drawing interaction refs
  const pendingDrawRef = useRef<DrawingItem | null>(null);
  const dragActionRef = useRef<{
    idx: number;
    part: 'p1' | 'p2' | 'sl' | 'move';
    startPt: DrawPoint | null;
    origP1: DrawPoint;
    origP2: DrawPoint | null;
    origSlPrice?: number;
  } | null>(null);
  const touchCursorRef = useRef<{ x: number; y: number; price: number | null } | null>(null);

  // Keep latest live bot config in ref so WebSocket stream evaluates with zero reconnects
  const liveCfgRef = useRef({
    selectedStrategy,
    timeframe,
    settings,
    strategyParams,
    pineCode: activePineScript?.code,
  });
  liveCfgRef.current = {
    selectedStrategy,
    timeframe,
    settings,
    strategyParams,
    pineCode: activePineScript?.code,
  };

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    const resizeTimer = window.setTimeout(() => {
      const stage = chartStageRef.current;
      if (chartApiRef.current && stage && stage.clientWidth > 0 && stage.clientHeight > 0) {
        chartApiRef.current.resize(stage.clientWidth, stage.clientHeight);
        drawOverlayRef.current();
        drawUserDrawingsRef.current();
      }
    }, 30);
    return () => {
      window.clearTimeout(resizeTimer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isFullscreen]);

  const visibleBarsRef = useRef<VPCandle[]>([]);
  const chartStartIdxRef = useRef(0);

  const updateSetting = useCallback(
    <K extends keyof VPZonesSRSettings>(key: K, value: VPZonesSRSettings[K]) => {
      setSettings((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const updateStratParam = useCallback(
    <K extends keyof StrategyParams>(key: K, value: StrategyParams[K]) => {
      setStrategyParams((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  // Persist VP drawings
  useEffect(() => {
    try {
      localStorage.setItem(VP_DRAWINGS_KEY, JSON.stringify(drawings.slice(0, 80)));
    } catch {
      // ignore storage errors
    }
  }, [drawings]);

  // Select Dataset Handler
  const handleSelectDataset = useCallback(
    async (next: VPDatasetSource, opts?: { keepLiveIntent?: boolean }) => {
      setIsPlaying(false);
      setDataError(null);
      setLiveStatus(null);
      setHistoricalMeta(null);
      if (!opts?.keepLiveIntent) {
        pendingStartLiveRef.current = false;
        setLiveTrading(null);
      }
      setDatasetSource(next);
      setInspectIdxOverride(null);
      setSelectedTradeId(null);
      setOptimizerReport(null);

      const feedMeta = LIVE_DATASET_META[next] ?? HIST_DATASET_META[next];
      if (feedMeta) {
        setSettings((p) => ({
          ...p,
          pointValue: feedMeta.pointValue,
          tickSize: feedMeta.tickSize,
          allowFractionalQty: feedMeta.fractional,
          baseSpreadTicks: feedMeta.defaultSpreadTicks,
          fixedLots:
            feedMeta.fractional && p.sizingMode === 'fixed_lots'
              ? Math.min(1, p.fixedLots ?? 0.1)
              : p.fixedLots,
        }));
      }
    },
    []
  );

  // Fetch Kaggle XAUUSD multi-timeframe dataset (2004–2026) when `xau_kaggle` is active
  useEffect(() => {
    const histMeta = HIST_DATASET_META[datasetSource];
    if (!histMeta) {
      historicalBarsRef.current = [];
      historicalBiasBarsRef.current = [];
      setHistoricalMeta(null);
      setServerFullResult(null);
      setTradeChartWindow(null);
      return;
    }

    let cancelled = false;
    const ctrl = new AbortController();
    const biasTf = htfMinutesToTimeframe(settings.htfTimeframeMinutes);
    const limit = hasSelectedPeriod ? 300000 : 2500;
    const { startDate: safeFrom, endDate: safeTo } = resolveHistYearBounds(histFromYear, histToYear);
    setLoadingData(true);
    setDataError(null);
    setServerFullResult(null);
    setTradeChartWindow(null);

    Promise.all([
      fetchHistoricalRangeOHLC(histMeta.symbol, timeframe, safeFrom, safeTo, ctrl.signal, limit),
      biasTf !== timeframe && tfToMinutes(biasTf) > tfToMinutes(timeframe)
        ? fetchHistoricalRangeOHLC(
            histMeta.symbol,
            biasTf,
            safeFrom,
            safeTo,
            ctrl.signal,
            limit
          ).catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([execResp, biasResp]) => {
        if (cancelled) return;
        historicalBarsRef.current = execResp.bars;
        historicalBiasBarsRef.current = biasResp?.bars?.length ? biasResp.bars : execResp.bars;
        setHistoricalMeta({
          source: execResp.source,
          coverageStart: execResp.coverageStart,
          coverageEnd: execResp.coverageEnd,
          totalMatched: execResp.totalMatched,
          truncated: execResp.truncated,
          note: execResp.note,
        });
        setLoadingData(false);
        setDatasetVersion((v) => v + 1);
      })
      .catch((err) => {
        if (cancelled) return;
        historicalBarsRef.current = [];
        historicalBiasBarsRef.current = [];
        setHistoricalMeta(null);
        setServerFullResult(null);
        setLoadingData(false);
        setDataError(
          err instanceof Error ? err.message : 'Kaggle XAUUSD historical feed unavailable'
        );
        setDatasetVersion((v) => v + 1);
      });

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [datasetSource, timeframe, histFromYear, histToYear, hasSelectedPeriod, settings.htfTimeframeMinutes]);

  // Fetch + stream real-time market data whenever a Live dataset source is active
  useEffect(() => {
    const liveMeta = LIVE_DATASET_META[datasetSource];
    if (!liveMeta) {
      liveBarsRef.current = [];
      liveBiasBarsRef.current = [];
      setLiveStatus(null);
      return;
    }

    let cancelled = false;
    const ctrl = new AbortController();
    const biasTf = htfMinutesToTimeframe(settings.htfTimeframeMinutes);
    setLoadingData(true);
    setDataError(null);

    Promise.all([
      fetchLiveOHLC(liveMeta.symbol, timeframe, 500, ctrl.signal),
      biasTf !== timeframe
        ? fetchLiveOHLC(liveMeta.symbol, biasTf, 250, ctrl.signal).catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([execResp, biasResp]) => {
        if (cancelled) return;
        liveBarsRef.current = execResp.bars;
        liveBiasBarsRef.current = biasResp?.bars?.length ? biasResp.bars : execResp.bars;
        setLiveStatus(execResp.source);
        setLoadingData(false);

        if (pendingStartLiveRef.current && execResp.bars.length >= 30) {
          pendingStartLiveRef.current = false;
          const initialLive = createInitialLiveTradingState(
            execResp.bars,
            liveCfgRef.current.settings.initialCapital,
            liveCfgRef.current.settings.timezone
          );
          setLiveTrading(initialLive);
        }

        setDatasetVersion((v) => v + 1);
      })
      .catch((err) => {
        if (cancelled) return;
        pendingStartLiveRef.current = false;
        liveBarsRef.current = [];
        liveBiasBarsRef.current = [];
        setLoadingData(false);
        setLiveStatus(null);
        setDataError(err instanceof Error ? err.message : 'Live market feed unavailable');
        setDatasetVersion((v) => v + 1);
      });

    const unsub = subscribeLiveMarketFeed({
      symbol: liveMeta.symbol,
      tf: timeframe,
      onStatus: (st) => {
        if (!cancelled) {
          setLiveStatus(st);
          setLiveFeedDisconnected(false);
        }
      },
      onError: (msg) => {
        if (!cancelled) {
          setLiveFeedDisconnected(true);
          if (liveBarsRef.current.length === 0) setDataError(msg);
        }
      },
      onBar: (bar, srcLabel) => {
        if (cancelled) return;
        setLiveFeedDisconnected(false);
        const arr = liveBarsRef.current.slice();
        const last = arr[arr.length - 1];
        let shifted = false;
        if (!last || bar.time > last.time) {
          arr.push(bar);
          if (arr.length > 2500) {
            arr.shift();
            shifted = true;
          }
        } else if (bar.time === last.time) {
          arr[arr.length - 1] = bar;
        } else {
          return;
        }
        liveBarsRef.current = arr;
        setLiveStatus(srcLabel);

        // If `START LIVE` trading bot is active, execute non-repainting closed-bar step!
        let curLiveState = liveTradingRef.current;
        if (shifted && curLiveState) {
          curLiveState = {
            ...curLiveState,
            openPos: curLiveState.openPos
              ? { ...curLiveState.openPos, entryIndex: Math.max(0, curLiveState.openPos.entryIndex - 1) }
              : null,
            pendingICT: curLiveState.pendingICT
              ? { ...curLiveState.pendingICT, expiresIdx: curLiveState.pendingICT.expiresIdx - 1 }
              : null,
            pendingMSS: curLiveState.pendingMSS
              ? { ...curLiveState.pendingMSS, expiresIdx: curLiveState.pendingMSS.expiresIdx - 1 }
              : null,
          };
        }
        if (curLiveState?.active && arr.length >= 30) {
          const cfg = liveCfgRef.current;
          const biasSec = Math.max(
            tfToSeconds(cfg.timeframe),
            Math.max(60, cfg.settings.htfTimeframeMinutes * 60)
          );
          const biasSrc =
            liveBiasBarsRef.current.length > 0 &&
            htfMinutesToTimeframe(cfg.settings.htfTimeframeMinutes) !== cfg.timeframe
              ? liveBiasBarsRef.current
              : resampleBars(arr, biasSec);
          const nextState = stepLiveTradingEngine({
            state: curLiveState,
            bars: arr,
            biasBars: biasSrc,
            strategyId: cfg.selectedStrategy,
            timeframe: cfg.timeframe,
            vpSettings: cfg.settings,
            strategyParams: cfg.strategyParams,
            pineCode: cfg.pineCode,
          });
          setLiveTrading(nextState);
        }

        setDatasetVersion((v) => v + 1);
      },
    });

    return () => {
      cancelled = true;
      ctrl.abort();
      unsub();
    };
  }, [datasetSource, timeframe, settings.htfTimeframeMinutes]);

  const handleToggleStartLive = () => {
    if (liveTrading?.active) {
      pendingStartLiveRef.current = false;
      setLiveTrading((prev) => (prev ? { ...prev, active: false } : null));
      return;
    }

    setIsPlaying(false);
    setSelectedTradeId(null);
    setInspectIdxOverride(null);

    if (LIVE_DATASET_META[datasetSource]) {
      if (liveBarsRef.current.length >= 30) {
        setLiveTrading(
          createInitialLiveTradingState(
            liveBarsRef.current,
            settings.initialCapital,
            settings.timezone
          )
        );
      } else {
        pendingStartLiveRef.current = true;
      }
      return;
    }

    // Switch to matching live instrument feed and start live execution as soon as seed loads
    const targetSym = resolveSymbolForDataset(datasetSource);
    const liveDs = liveDatasetForSymbol(targetSym);
    pendingStartLiveRef.current = true;
    void handleSelectDataset(liveDs, { keepLiveIntent: true });
  };

  const handleManualFlattenLive = () => {
    const cur = liveTrading;
    if (!cur || !cur.openPos || liveBarsRef.current.length === 0) return;
    const lastBar = liveBarsRef.current[liveBarsRef.current.length - 1];
    const pos = cur.openPos;
    const slippagePts = Math.max(0, settings.slippageTicks) * Math.max(0, settings.tickSize);
    const exitPx = pos.side === 'LONG' ? lastBar.close - slippagePts : lastBar.close + slippagePts;
    const diff = pos.side === 'LONG' ? exitPx - pos.entryPrice : pos.entryPrice - exitPx;
    const grossPnL = diff * pos.qty * settings.pointValue;
    const exitComm = Math.max(0, settings.commissionPerContract) * pos.qty;
    const commission = exitComm * 2;
    const netPnL = grossPnL - commission;
    const realizedEquity = cur.realizedEquity + grossPnL - exitComm;
    const riskDollars = pos.riskPts * pos.qty * settings.pointValue;
    const rMultiple = riskDollars > 0 ? netPnL / riskDollars : 0;

    const closed: VPBacktestTrade = {
      id: pos.id,
      side: pos.side,
      signalIndex: pos.entryIndex - 1,
      entryIndex: pos.entryIndex,
      exitIndex: liveBarsRef.current.length - 1,
      entryTime: pos.entryTime,
      exitTime: lastBar.time,
      entryPrice: pos.entryPrice,
      stopPrice: pos.stopPrice,
      targetPrice: pos.targetPrice,
      exitPrice: exitPx,
      qty: pos.qty,
      score: pos.score,
      movedBE: pos.movedBE,
      exitReason: 'EOD_FLAT',
      grossPnL,
      commission,
      netPnL,
      rMultiple,
    };

    setLiveTrading({
      ...cur,
      realizedEquity,
      openPos: null,
      trades: [...cur.trades, closed],
      lastSignalText: `MANUAL FLATTEN ${pos.side} ${netPnL >= 0 ? '+' : '-'}$${Math.abs(netPnL).toFixed(2)}`,
    });
  };

  const handleHistYearChange = (kind: 'from' | 'to', year: string) => {
    setIsPlaying(false);
    setInspectIdxOverride(null);
    setSelectedTradeId(null);
    setHasSelectedPeriod(true);
    if (kind === 'from') {
      setHistFromYear(year);
      if (Number(year) > Number(histToYear)) setHistToYear(year);
    } else {
      setHistToYear(year);
      if (Number(year) < Number(histFromYear)) setHistFromYear(year);
    }
    if (datasetSource !== 'xau_kaggle') {
      void handleSelectDataset('xau_kaggle');
    }
  };

  const handleCSVUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsPlaying(false);
    setLiveTrading(null);
    setDataError(null);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const parsed = parseCSVMarketData(String(evt.target?.result || ''));
      if (parsed.length < 50) {
        setDataError('CSV must contain at least 50 valid OHLCV rows.');
        return;
      }
      rawUploadedBarsRef.current = parsed;
      setUploadedName(file.name);
      setDatasetSource('csv');
      setInspectIdxOverride(null);
      setSelectedTradeId(null);
      setOptimizerReport(null);
      setDatasetVersion((v) => v + 1);
      if (file.name.toUpperCase().includes('XAU')) {
        setSettings((p) => ({
          ...p,
          pointValue: 100,
          tickSize: 0.01,
          allowFractionalQty: true,
          baseSpreadTicks: 25,
        }));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSelectTimeframe = (nextTf: VPTimeframe) => {
    setIsPlaying(false);
    setTimeframe(nextTf);
    setInspectIdxOverride(null);
    setSelectedTradeId(null);
    const execMin = tfToMinutes(nextTf);
    if (settings.htfTimeframeMinutes <= execMin) {
      const nextBiasMin =
        execMin >= 1440
          ? 10080
          : execMin >= 240
          ? 1440
          : execMin >= 60
          ? 240
          : execMin >= 30
          ? 60
          : execMin >= 15
          ? 30
          : 15;
      updateSetting('htfTimeframeMinutes', nextBiasMin);
    }
  };

  // Assemble executionBars + biasBars (+ real 1m subBars when uploaded CSV is 1m)
  const { executionBars, biasBars, subBars1m } = useMemo(() => {
    const execSec = tfToMinutes(timeframe) * 60;
    const biasSec = Math.max(execSec, Math.max(60, settings.htfTimeframeMinutes * 60));
    const maxExecBars = 300000;

    let execRaw: OHLCBar[] = [];
    let biasSource: OHLCBar[] = [];
    let sub1m: OHLCBar[] | undefined;

    if (LIVE_DATASET_META[datasetSource]) {
      execRaw = liveBarsRef.current;
      biasSource =
        liveBiasBarsRef.current.length > 0 ? liveBiasBarsRef.current : liveBarsRef.current;
    } else if (HIST_DATASET_META[datasetSource]) {
      execRaw = historicalBarsRef.current.slice(-maxExecBars);
      biasSource =
        historicalBiasBarsRef.current.length > 0
          ? historicalBiasBarsRef.current
          : execRaw;
    } else if (datasetSource === 'csv' && rawUploadedBarsRef.current) {
      const uploaded = rawUploadedBarsRef.current;
      const is1m = uploaded.length > 2 && uploaded[1].time - uploaded[0].time <= 90;
      execRaw =
        timeframe === '1m' && is1m
          ? uploaded.slice(-maxExecBars)
          : resampleBars(uploaded, execSec);
      if (execRaw.length > maxExecBars) execRaw = execRaw.slice(-maxExecBars);
      biasSource = uploaded;
      if (is1m && timeframe !== '1m') {
        sub1m = uploaded;
      }
    }

    const useNativeBias =
      (LIVE_DATASET_META[datasetSource] &&
        liveBiasBarsRef.current.length > 0 &&
        htfMinutesToTimeframe(settings.htfTimeframeMinutes) !== timeframe) ||
      (HIST_DATASET_META[datasetSource] &&
        historicalBiasBarsRef.current.length > 0 &&
        htfMinutesToTimeframe(settings.htfTimeframeMinutes) !== timeframe);

    const bias = useNativeBias ? biasSource : resampleBars(biasSource, biasSec);
    return {
      executionBars: execRaw as VPCandle[],
      biasBars: bias as VPCandle[],
      subBars1m: sub1m as VPCandle[] | undefined,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetSource, timeframe, datasetVersion, settings.htfTimeframeMinutes]);

  // Never auto-run backtesting on mount or year/strategy/dataset switches — clear stale runs instead
  useEffect(() => {
    fullBacktestAbortRef.current?.abort();
    fullBacktestAbortRef.current = null;
    setLoadingFullBacktest(false);
    setFullBacktestProgress(null);
    setServerFullResult(null);
    setManualBacktestState(null);
    setBacktestDirty(false);
  }, [datasetSource, histFromYear, histToYear, timeframe, selectedStrategy, activePineScript?.code, uploadedName]);

  // If parameters change after a backtest ran, mark stale cleanly without auto-running
  useEffect(() => {
    fullBacktestAbortRef.current?.abort();
    fullBacktestAbortRef.current = null;
    setLoadingFullBacktest(false);
    setFullBacktestProgress(null);
    setBacktestDirty(true);
  }, [settings, strategyParams]);

  // Cancel any in-flight streaming backtest on unmount
  useEffect(() => {
    return () => {
      fullBacktestAbortRef.current?.abort();
      fullBacktestAbortRef.current = null;
    };
  }, []);

  const emptyRunResult = useMemo<VPZonesSRRunResult>(
    () => ({
      bars: [],
      signals: [],
      trades: [],
      equityCurve: [],
      summary: summarizeVPTrades([], [], settings.initialCapital),
      lastBar: null,
    }),
    [settings.initialCapital]
  );

  const runResult = manualBacktestState?.result ?? emptyRunResult;
  const runResultOffset = manualBacktestState?.offset ?? 0;

  const inspectIdx = useMemo(() => {
    if (executionBars.length === 0) return -1;
    if (inspectIdxOverride === null) return executionBars.length - 1;
    return Math.max(0, Math.min(executionBars.length - 1, inspectIdxOverride));
  }, [executionBars.length, inspectIdxOverride]);

  const warmupIdx = useMemo(() => {
    if (executionBars.length === 0) return 0;
    return Math.min(executionBars.length - 1, Math.max(30, Math.min(settings.vpLen, 120)));
  }, [executionBars.length, settings.vpLen]);

  // Priority: Live Paper Session > Server Full-Dataset Result (when inspectIdxOverride === null) > Interactive Bar Player Slice
  const isShowingLiveSession = Boolean(liveTrading);
  const isShowingServerFull = Boolean(
    !liveTrading && serverFullResult && inspectIdxOverride === null
  );
  const hasBacktestResult = Boolean(manualBacktestState || serverFullResult);

  const liveSlice = useMemo(() => {
    if (liveTrading) {
      const lastEq =
        liveTrading.equityCurve.length > 0
          ? liveTrading.equityCurve[liveTrading.equityCurve.length - 1].equity
          : liveTrading.realizedEquity;
      const liveSummary = summarizeVPTrades(
        liveTrading.trades,
        liveTrading.equityCurve,
        liveTrading.initialCapital,
        lastEq
      );
      const activeAsTrade: VPBacktestTrade | null = liveTrading.openPos
        ? {
            id: liveTrading.openPos.id,
            side: liveTrading.openPos.side,
            signalIndex: liveTrading.openPos.entryIndex - 1,
            entryIndex: liveTrading.openPos.entryIndex,
            exitIndex: executionBars.length - 1,
            entryTime: liveTrading.openPos.entryTime,
            exitTime:
              executionBars[executionBars.length - 1]?.time ?? liveTrading.openPos.entryTime,
            entryPrice: liveTrading.openPos.entryPrice,
            stopPrice: liveTrading.openPos.stopPrice,
            targetPrice: liveTrading.openPos.targetPrice,
            exitPrice:
              executionBars[executionBars.length - 1]?.close ?? liveTrading.openPos.entryPrice,
            qty: liveTrading.openPos.qty,
            score: liveTrading.openPos.score,
            movedBE: liveTrading.openPos.movedBE,
            exitReason: 'OPEN_END',
            grossPnL: 0,
            commission: 0,
            netPnL: 0,
            rMultiple: 0,
          }
        : null;
      return {
        trades: liveTrading.trades,
        equityCurve: liveTrading.equityCurve,
        summary: liveSummary,
        activeTrade: activeAsTrade,
      };
    }
    if (serverFullResult && inspectIdxOverride === null) {
      return {
        trades: serverFullResult.trades,
        equityCurve: serverFullResult.equityCurve,
        summary: serverFullResult.summary,
        activeTrade: null,
      };
    }
    if (runResultOffset > 0 && inspectIdx >= 0) {
      return sliceVPResultAtBar(runResult, inspectIdx - runResultOffset);
    }
    return sliceVPResultAtBar(runResult, inspectIdx);
  }, [liveTrading, serverFullResult, inspectIdxOverride, runResult, runResultOffset, inspectIdx, executionBars]);

  const analytics = useMemo(
    () =>
      isShowingServerFull && serverFullResult
        ? serverFullResult.analytics
        : computeVPAnalytics(liveSlice.trades, settings.timezone),
    [isShowingServerFull, serverFullResult, liveSlice.trades, settings.timezone]
  );

  tradesRef.current = liveSlice.trades;

  // Lightweight Phase A vs. Legacy Fast delta comparison (populated only on manual backtest run)
  const isRealisticActive = Boolean(
    settings.useSubBar1m ||
      settings.sessionSpreadModel ||
      settings.gapThroughStop ||
      (settings.overnightSwapPerLot ?? 0) > 0 ||
      settings.fridayFlatten ||
      (settings.leverage ?? 0) > 0
  );

  const legacyBaselineComparison =
    isRealisticActive && !isShowingLiveSession && !isShowingServerFull
      ? manualBacktestState?.legacySummary ?? null
      : null;

  // Close header/chart popovers on outside click or Escape
  useEffect(() => {
    if (!accountPopoverOpen && !layersPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        accountPopoverOpen &&
        accountPopoverRef.current &&
        !accountPopoverRef.current.contains(target)
      ) {
        setAccountPopoverOpen(false);
      }
      if (
        layersPopoverOpen &&
        layersPopoverRef.current &&
        !layersPopoverRef.current.contains(target)
      ) {
        setLayersPopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAccountPopoverOpen(false);
        setLayersPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [accountPopoverOpen, layersPopoverOpen]);

  const localInspectIdx = inspectIdx - runResultOffset;
  const activeBarState: VPBarOutput | null =
    localInspectIdx >= 0 && localInspectIdx < runResult.bars.length
      ? runResult.bars[localInspectIdx]
      : null;

  const selectedTrade: VPBacktestTrade | null = useMemo(
    () => liveSlice.trades.find((t) => t.id === selectedTradeId) ?? null,
    [liveSlice.trades, selectedTradeId]
  );

  const guideTrade = liveSlice.activeTrade ?? selectedTrade;

  // Bar Player playback loop
  useEffect(() => {
    if (!isPlaying || executionBars.length === 0) return;
    const cfg = PLAYER_SPEEDS[playerSpeedIdx] ?? PLAYER_SPEEDS[1];
    const id = window.setInterval(() => {
      setInspectIdxOverride((prev) => {
        const cur = prev === null ? warmupIdx : prev;
        const next = cur + cfg.step;
        if (next >= executionBars.length - 1) {
          setIsPlaying(false);
          return null;
        }
        return next;
      });
    }, cfg.ms);
    return () => window.clearInterval(id);
  }, [isPlaying, playerSpeedIdx, executionBars.length, warmupIdx]);

  const runClientSliceBacktest = useCallback(
    (maxWindowBars?: number) => {
      if (executionBars.length === 0) return;
      const offset =
        typeof maxWindowBars === 'number' && executionBars.length > maxWindowBars
          ? executionBars.length - maxWindowBars
          : 0;
      const targetBars = offset > 0 ? executionBars.slice(offset) : executionBars;
      const startT = targetBars[0]?.time ?? 0;
      const targetBias =
        offset > 0 ? biasBars.filter((b) => b.time >= startT - 86400 * 14) : biasBars;

      const res = runVPBotStrategy({
        strategyId: selectedStrategy,
        bars: targetBars,
        biasBars: targetBias,
        timeframe,
        vpSettings: settings,
        strategyParams,
        pineCode: activePineScript?.code,
        subBars1m: settings.useSubBar1m ? subBars1m : undefined,
      });

      let legacySummary: VPBacktestSummary | null = null;
      if (isRealisticActive && offset === 0 && targetBars.length >= 30 && targetBars.length <= 4500) {
        const legacySettings: VPZonesSRSettings = {
          ...settings,
          useSubBar1m: false,
          sessionSpreadModel: false,
          dynamicSpreadStress: false,
          gapThroughStop: false,
          overnightSwapPerLot: 0,
          fridayFlatten: false,
          leverage: 0,
          baseSpreadTicks: 0,
        };
        legacySummary = runVPBotStrategy({
          strategyId: selectedStrategy,
          bars: targetBars,
          biasBars: targetBias,
          timeframe,
          vpSettings: legacySettings,
          strategyParams,
          pineCode: activePineScript?.code,
        }).summary;
      }

      setManualBacktestState({
        result: res,
        offset,
        legacySummary,
      });
      setBacktestDirty(false);
    },
    [
      executionBars,
      biasBars,
      selectedStrategy,
      timeframe,
      settings,
      strategyParams,
      activePineScript?.code,
      subBars1m,
      isRealisticActive,
    ]
  );

  const handleTogglePlay = () => {
    if (executionBars.length === 0) return;
    setSelectedTradeId(null);
    setTradeChartWindow(null);
    if (!manualBacktestState) {
      runClientSliceBacktest(25000);
    }
    if (!isPlaying && inspectIdxOverride === null) {
      setInspectIdxOverride(warmupIdx);
    }
    setIsPlaying((p) => !p);
  };

  const handleResetPlayer = () => {
    setIsPlaying(false);
    setSelectedTradeId(null);
    setTradeChartWindow(null);
    setInspectIdxOverride(warmupIdx);
  };

  const handleStepPlayer = (barsToStep: number) => {
    setIsPlaying(false);
    setSelectedTradeId(null);
    setTradeChartWindow(null);
    if (executionBars.length === 0) return;
    if (!manualBacktestState) {
      runClientSliceBacktest(25000);
    }
    setInspectIdxOverride((prev) => {
      const cur = prev === null ? executionBars.length - 1 : prev;
      const next = Math.min(executionBars.length - 1, cur + barsToStep);
      return next >= executionBars.length - 1 ? null : next;
    });
  };

  const handleRunBacktest = () => {
    if (loadingData || executionBars.length === 0) return;
    fullBacktestAbortRef.current?.abort();
    fullBacktestAbortRef.current = null;
    setIsPlaying(false);
    setLiveTrading(null);
    pendingStartLiveRef.current = false;
    setSelectedTradeId(null);
    setTradeChartWindow(null);
    setInspectIdxOverride(null);
    setServerFullResult(null);
    setBacktestDirty(false);

    const wantsMagnifierServer = Boolean(settings.useSubBar1m) && timeframe !== '1m';
    const isTruncated =
      Boolean(historicalMeta?.truncated) &&
      (historicalMeta?.totalMatched ?? 0) > executionBars.length;
    const needsServerFull =
      datasetSource === 'xau_kaggle' &&
      (hasSelectedPeriod ? isTruncated || wantsMagnifierServer : wantsMagnifierServer);

    if (!needsServerFull) {
      setLoadingFullBacktest(false);
      setFullBacktestProgress(null);
      runClientSliceBacktest();
      return;
    }

    // Run lightweight visual chart window markers on click, and stream full multi-year backtest on backend
    runClientSliceBacktest(12000);

    const ctrl = new AbortController();
    fullBacktestAbortRef.current = ctrl;
    const { startDate: safeFrom, endDate: safeTo } = resolveHistYearBounds(histFromYear, histToYear);
    setLoadingFullBacktest(true);
    setFullBacktestProgress({
      phase: 'scanning',
      progressPct: 1,
      barsProcessed: 0,
      tradesCount: 0,
      netPnL: 0,
      finalEquity: settings.initialCapital,
      winRatePct: 0,
      currentDate: safeFrom,
    });

    void runServerFullBacktest<
      VPBacktestSummary,
      VPBacktestTrade,
      VPEquityPoint,
      VPTradeAnalytics
    >(
      {
        symbol: 'XAUUSD',
        timeframe,
        from: safeFrom,
        to: safeTo,
        strategyId: selectedStrategy,
        vpSettings: settings as unknown as Record<string, unknown>,
        strategyParams: strategyParams as unknown as Record<string, unknown>,
        pineCode: activePineScript?.code,
      },
      ctrl.signal,
      (prog) => {
        if (ctrl.signal.aborted) return;
        setFullBacktestProgress(prog);
        if (prog.partialResult) {
          const pr = prog.partialResult;
          setServerFullResult({
            totalBarsProcessed: pr.totalBarsProcessed,
            coverageStart: pr.coverageStart,
            coverageEnd: pr.coverageEnd,
            summary: pr.summary,
            trades: pr.trades,
            totalTradesRecorded: pr.totalTradesRecorded,
            equityCurve: pr.equityCurve,
            analytics: pr.analytics,
          });
        }
      }
    )
      .then((resp) => {
        if (ctrl.signal.aborted) return;
        setServerFullResult({
          totalBarsProcessed: resp.totalBarsProcessed,
          coverageStart: resp.coverageStart,
          coverageEnd: resp.coverageEnd,
          summary: resp.summary,
          trades: resp.trades,
          totalTradesRecorded: resp.totalTradesRecorded,
          equityCurve: resp.equityCurve,
          analytics: resp.analytics,
        });
        setLoadingFullBacktest(false);
        setFullBacktestProgress(null);
        if (fullBacktestAbortRef.current === ctrl) {
          fullBacktestAbortRef.current = null;
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setLoadingFullBacktest(false);
          setFullBacktestProgress(null);
        }
        if (fullBacktestAbortRef.current === ctrl) {
          fullBacktestAbortRef.current = null;
        }
      });
  };

  const handleExitLiveToBacktest = () => {
    setIsPlaying(false);
    setLiveTrading(null);
    pendingStartLiveRef.current = false;
    setSelectedTradeId(null);
    setTradeChartWindow(null);
    setInspectIdxOverride(null);
  };

  // Interactive Drawing Coordinates & Renderer
  const timePriceToScreen = useCallback(
    (pt: DrawPoint): { x: number; y: number } | null => {
      const chart = chartApiRef.current;
      const series = candleSeriesRef.current;
      const bars = visibleBarsRef.current;
      if (!chart || !series || bars.length === 0) return null;
      const logical = findBarLogicalIndexByTime(bars, pt.time, tfToSeconds(timeframe));
      const x = chart.timeScale().logicalToCoordinate(logical as never);
      const y = series.priceToCoordinate(pt.price);
      return x === null || y === null ? null : { x, y };
    },
    [timeframe]
  );

  const screenToTimePrice = useCallback(
    (x: number, y: number): DrawPoint | null => {
      const chart = chartApiRef.current;
      const series = candleSeriesRef.current;
      const bars = visibleBarsRef.current;
      const vc = bars.length;
      if (!chart || !series || !vc) return null;
      const logical = chart.timeScale().coordinateToLogical(x);
      const price = series.coordinateToPrice(y);
      if (logical === null || price === null) return null;

      const stepSec = tfToSeconds(timeframe);
      let time: number;
      if (logical >= vc - 1) {
        time = bars[vc - 1].time + Math.round((logical - (vc - 1)) * stepSec);
      } else if (logical <= 0) {
        time = bars[0].time + Math.round(logical * stepSec);
      } else {
        time = bars[Math.round(logical)].time;
      }
      const rawPt: DrawPoint = { time, price };
      if (magnetSnap) {
        return snapPointToCandleOHLC(rawPt, bars, (p) => series.priceToCoordinate(p), 36);
      }
      return rawPt;
    },
    [timeframe, magnetSnap]
  );

  const drawUserDrawings = useCallback(() => {
    const canvas = drawCanvasRef.current;
    const stage = chartStageRef.current;
    const chart = chartApiRef.current;
    if (!canvas || !stage || !chart) return;

    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (w <= 0 || h <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const plotW = chart.timeScale().width() || Math.max(100, w - 68);
    const plotH = Math.max(80, h - 28);

    renderUserDrawingsCanvas({
      ctx,
      plotW,
      plotH,
      drawings,
      pendingDrawing: pendingDrawRef.current,
      selectedDrawIdx,
      drawTool,
      touchCursor: touchCursorRef.current,
      toScreen: timePriceToScreen,
      bars: visibleBarsRef.current,
      stepSec: tfToSeconds(timeframe),
    });
  }, [drawings, selectedDrawIdx, drawTool, timePriceToScreen, timeframe]);

  drawUserDrawingsRef.current = drawUserDrawings;

  // Canvas overlay: Left Volume Profile histogram, POC/VAH/VAL lines, PDH/PDL, ONH/ONL, Zones, SL/Entry/TP
  const drawOverlay = useCallback(() => {
    const canvas = overlayCanvasRef.current;
    const stage = chartStageRef.current;
    const chart = chartApiRef.current;
    const series = candleSeriesRef.current;
    if (!canvas || !stage || !chart || !series) return;

    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (w <= 0 || h <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!activeBarState || executionBars.length === 0 || inspectIdx < 0) return;

    const ts = chart.timeScale();
    const chartRightX = w - 68;

    const drawHLine = (
      price: number | null,
      color: string,
      label: string,
      dashed: boolean,
      startX = 0
    ) => {
      if (price === null || !Number.isFinite(price)) return;
      const y = series.priceToCoordinate(price);
      if (y === null || y < 4 || y > h - 22) return;

      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      if (dashed) ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(Math.max(0, startX), y);
      ctx.lineTo(chartRightX, y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = '600 10px ui-monospace, SFMono-Regular, monospace';
      ctx.fillStyle = color;
      ctx.fillText(`${label} ${price.toFixed(2)}`, Math.max(6, chartRightX - 106), y - 4);
      ctx.restore();
    };

    // 1. Volume-cluster zones (extended right)
    if (settings.showZones && activeBarState.zones.length > 0) {
      for (const z of activeBarState.zones) {
        const yTop = series.priceToCoordinate(z.top);
        const yBot = series.priceToCoordinate(z.bottom);
        if (yTop === null || yBot === null) continue;
        const bornTime = executionBars[runResultOffset + z.bornIndex]?.time;
        const xRaw = bornTime ? ts.timeToCoordinate(bornTime as Time) : 0;
        const x0 = xRaw === null ? 0 : Math.max(0, xRaw);
        if (x0 > chartRightX) continue;

        const topPx = Math.min(yTop, yBot);
        const heightPx = Math.max(3, Math.abs(yBot - yTop));
        const widthPx = Math.max(12, chartRightX - x0);
        const baseCol = z.dir === 'DEMAND' ? settings.colDemand : settings.colSupply;

        ctx.save();
        ctx.fillStyle = hexToRgba(baseCol, 0.16);
        ctx.strokeStyle = hexToRgba(baseCol, 0.65);
        ctx.lineWidth = 1;
        ctx.fillRect(x0, topPx, widthPx, heightPx);
        ctx.strokeRect(x0, topPx, widthPx, heightPx);

        ctx.font = '700 10px ui-monospace, SFMono-Regular, monospace';
        const tw = ctx.measureText(z.label).width;
        const lx = Math.min(chartRightX - tw - 12, x0 + 4);
        const ly = z.dir === 'DEMAND' ? topPx + heightPx + 11 : Math.max(12, topPx - 4);
        ctx.fillStyle = hexToRgba(baseCol, 0.92);
        ctx.fillText(z.label, lx, ly);
        ctx.restore();
      }
    }

    // 2. Key Levels (PDH/PDL, ONH/ONL)
    if (settings.showPD) {
      drawHLine(activeBarState.levels.pdh, settings.colPD, 'PDH', true);
      drawHLine(activeBarState.levels.pdl, settings.colPD, 'PDL', true);
    }
    if (settings.showON) {
      drawHLine(activeBarState.levels.onh, settings.colON, 'ONH', true);
      drawHLine(activeBarState.levels.onl, settings.colON, 'ONL', true);
    }

    // 3. Volume Profile Histogram (LEFT of chart, buy/sell stacked, POC highlighted, VA opaque)
    if (settings.showVP && activeBarState.profile) {
      let prof = activeBarState.profile;
      if (prof.rows.length === 0 && executionBars.length > 0 && inspectIdx >= 0) {
        const sIdx = Math.max(0, inspectIdx - settings.vpLen + 1);
        const rebuilt = computeVolumeProfileRange(
          executionBars,
          sIdx,
          inspectIdx,
          settings.vpRows,
          settings.vaPct,
          true
        );
        if (rebuilt) prof = rebuilt;
      }
      let maxRowVol = 0;
      for (const r of prof.rows) {
        const tot = r.buyVol + r.sellVol;
        if (tot > maxRowVol) maxRowVol = tot;
      }

      const logicalRange = ts.getVisibleLogicalRange();
      const visibleBarsCount =
        logicalRange && logicalRange.to > logicalRange.from
          ? Math.max(20, logicalRange.to - logicalRange.from)
          : 120;
      const pxPerBar = chartRightX / visibleBarsCount;
      const histMaxWidth = Math.max(40, Math.min(chartRightX * 0.34, settings.vpWidth * pxPerBar));

      let anchorX = 4;
      if (!settings.anchorLeft) {
        const startIdx = Math.max(0, inspectIdx - settings.vpLen + 1);
        const startT = executionBars[startIdx]?.time;
        const coord = startT ? ts.timeToCoordinate(startT as Time) : null;
        if (coord !== null) anchorX = Math.max(4, Math.min(chartRightX - histMaxWidth, coord));
      }

      if (maxRowVol > 0) {
        const step = prof.rows.length > 0 ? prof.rows[0].priceHigh - prof.rows[0].priceLow : 0;
        for (const r of prof.rows) {
          const tot = r.buyVol + r.sellVol;
          if (tot <= 0) continue;
          const yTop = series.priceToCoordinate(r.priceHigh);
          const yBot = series.priceToCoordinate(r.priceLow);
          if (yTop === null || yBot === null) continue;

          const topPx = Math.min(yTop, yBot);
          const barH = Math.max(1.5, Math.abs(yBot - yTop) - 0.8);
          const inVA =
            r.priceLow >= prof.val - step * 0.001 && r.priceHigh <= prof.vah + step * 0.001;
          const isPOC = prof.poc >= r.priceLow && prof.poc < r.priceHigh;
          const alpha = isPOC ? 0.72 : inVA ? 0.54 : 0.25;

          const buyW = (r.buyVol / maxRowVol) * histMaxWidth;
          const sellW = (r.sellVol / maxRowVol) * histMaxWidth;

          ctx.save();
          if (r.buyVol > 0) {
            ctx.fillStyle = hexToRgba(isPOC ? settings.colPOC : settings.colBuy, alpha);
            ctx.fillRect(anchorX, topPx, buyW, barH);
          }
          if (r.sellVol > 0) {
            ctx.fillStyle = hexToRgba(isPOC ? settings.colPOC : settings.colSell, alpha);
            ctx.fillRect(anchorX + buyW, topPx, sellW, barH);
          }
          ctx.restore();
        }
      }

      drawHLine(prof.poc, settings.colPOC, 'POC', false, anchorX);
      drawHLine(prof.vah, settings.colVA, 'VAH', true, anchorX);
      drawHLine(prof.val, settings.colVA, 'VAL', true, anchorX);
    }

    // 4. Open/Selected Trade SL/Entry/TP guide lines
    if (guideTrade) {
      drawHLine(guideTrade.entryPrice, '#84ceff', `ENTRY #${guideTrade.id}`, false);
      drawHLine(guideTrade.stopPrice, '#e5404a', guideTrade.movedBE ? 'BE STOP' : 'STOP', true);
      drawHLine(guideTrade.targetPrice, '#4fdf8f', 'TARGET', true);
    }
  }, [activeBarState, executionBars, inspectIdx, runResultOffset, guideTrade, settings]);

  drawOverlayRef.current = drawOverlay;

  // Mount main candlestick + Bias EMA chart ONCE
  useEffect(() => {
    const box = chartBoxRef.current;
    const stage = chartStageRef.current;
    if (!box || !stage) return;

    const initW = Math.max(
      280,
      stage.clientWidth || (typeof window !== 'undefined' ? window.innerWidth - 32 : 720)
    );
    const initH = Math.max(
      240,
      stage.clientHeight || (typeof window !== 'undefined' && window.innerWidth < 768 ? 360 : 460)
    );

    const chart = createChart(box, {
      width: initW,
      height: initH,
      layout: { background: { color: '#070a11' }, textColor: '#cbd5e1' },
      grid: {
        vertLines: { color: 'rgba(42, 53, 71, 0.35)' },
        horzLines: { color: 'rgba(42, 53, 71, 0.35)' },
      },
      crosshair: { mode: CrosshairMode.Normal },
      timeScale: {
        borderColor: '#1b2434',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
      },
      rightPriceScale: { borderColor: '#1b2434', autoScale: true },
    });

    const candle = chart.addCandlestickSeries({
      upColor: '#4fdf8f',
      downColor: '#e5404a',
      borderVisible: false,
      wickUpColor: '#4fdf8f',
      wickDownColor: '#e5404a',
    });

    const emaLine = chart.addLineSeries({
      color: '#5d94e8',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
    });

    chartApiRef.current = chart;
    candleSeriesRef.current = candle;
    emaSeriesRef.current = emaLine;

    const ro = new ResizeObserver(() => {
      if (stage.clientWidth > 0 && stage.clientHeight > 0) {
        chart.resize(stage.clientWidth, stage.clientHeight);
        requestAnimationFrame(() => {
          drawOverlayRef.current();
          drawUserDrawingsRef.current();
        });
      }
    });
    ro.observe(stage);

    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      requestAnimationFrame(() => {
        drawOverlayRef.current();
        drawUserDrawingsRef.current();
      });
    });

    // Click any bar/marker on chart to inspect the matching trade ticket
    chart.subscribeClick((param) => {
      if (drawToolRef.current !== 'cursor') return;
      if (typeof param.time !== 'number') return;
      const clickTime = param.time;
      const tol = tfToSeconds(tfRef.current) * 1.5;
      let bestTrade: VPBacktestTrade | null = null;
      let bestDist = Infinity;
      for (const tr of tradesRef.current) {
        const dEntry = Math.abs(tr.entryTime - clickTime);
        const dExit = Math.abs(tr.exitTime - clickTime);
        const d = Math.min(dEntry, dExit);
        if (d <= tol && d < bestDist) {
          bestDist = d;
          bestTrade = tr;
        }
      }
      if (bestTrade) {
        setSelectedTradeId(bestTrade.id);
      }
    });

    const rafInit = requestAnimationFrame(() => {
      if (stage.clientWidth > 0 && stage.clientHeight > 0) {
        chart.resize(stage.clientWidth, stage.clientHeight);
        drawOverlayRef.current();
        drawUserDrawingsRef.current();
      }
    });

    return () => {
      cancelAnimationFrame(rafInit);
      ro.disconnect();
      pinePlotSeriesRef.current = [];
      chart.remove();
      chartApiRef.current = null;
      candleSeriesRef.current = null;
      emaSeriesRef.current = null;
    };
  }, []);

  // Mount docked equity & underwater drawdown (%) sub-pane chart
  useEffect(() => {
    if (!showEquityPane) {
      eqChartApiRef.current = null;
      eqSeriesRef.current = null;
      ddSeriesRef.current = null;
      return;
    }
    const box = eqChartBoxRef.current;
    if (!box) return;

    const subPaneH = 136;
    const initW = Math.max(
      280,
      box.clientWidth || (typeof window !== 'undefined' ? window.innerWidth - 48 : 640)
    );
    const chart = createChart(box, {
      width: initW,
      height: subPaneH,
      layout: { background: { color: '#070a11' }, textColor: '#94a3b8' },
      grid: {
        vertLines: { color: 'rgba(42, 53, 71, 0.25)' },
        horzLines: { color: 'rgba(42, 53, 71, 0.25)' },
      },
      timeScale: { borderColor: '#1b2434', timeVisible: true, secondsVisible: false },
      rightPriceScale: { borderColor: '#1b2434', autoScale: true },
      leftPriceScale: {
        visible: true,
        borderColor: '#1b2434',
        autoScale: true,
        scaleMargins: { top: 0.45, bottom: 0.02 },
      },
    });

    const area = chart.addAreaSeries({
      priceScaleId: 'right',
      lineColor: '#4fdf8f',
      topColor: 'rgba(79, 223, 143, 0.24)',
      bottomColor: 'rgba(79, 223, 143, 0.02)',
      lineWidth: 2,
      priceFormat: { type: 'price', precision: 0, minMove: 1 },
    });

    const ddSeries = chart.addBaselineSeries({
      priceScaleId: 'left',
      baseValue: { type: 'price', price: 0 },
      topLineColor: 'rgba(0, 0, 0, 0)',
      topFillColor1: 'rgba(0, 0, 0, 0)',
      topFillColor2: 'rgba(0, 0, 0, 0)',
      bottomLineColor: '#e5404a',
      bottomFillColor1: 'rgba(229, 64, 74, 0.14)',
      bottomFillColor2: 'rgba(229, 64, 74, 0.36)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: {
        type: 'custom',
        formatter: (v: number) => `${v.toFixed(1)}%`,
      },
    });

    eqChartApiRef.current = chart;
    eqSeriesRef.current = area;
    ddSeriesRef.current = ddSeries;

    const ro = new ResizeObserver(() => {
      if (box.clientWidth > 0) {
        chart.resize(box.clientWidth, subPaneH);
        chart.timeScale().fitContent();
      }
    });
    ro.observe(box);

    const rafInit = requestAnimationFrame(() => {
      if (box.clientWidth > 0) {
        chart.resize(box.clientWidth, subPaneH);
        chart.timeScale().fitContent();
      }
    });

    return () => {
      cancelAnimationFrame(rafInit);
      ro.disconnect();
      chart.remove();
      eqChartApiRef.current = null;
      eqSeriesRef.current = null;
      ddSeriesRef.current = null;
    };
  }, [showEquityPane]);

  // Push candlesticks, HTF Bias EMA, and buy/sell markers
  useEffect(() => {
    const chart = chartApiRef.current;
    const candle = candleSeriesRef.current;
    const ema = emaSeriesRef.current;
    if (!chart || !candle || !ema) return;

    if (tradeChartWindow && selectedTrade && tradeChartWindow.tradeId === selectedTrade.id) {
      const wBars = tradeChartWindow.bars;
      chartStartIdxRef.current = 0;
      visibleBarsRef.current = wBars;
      candle.setData(
        wBars.map((b) => ({
          time: b.time as Time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        }))
      );
      ema.setData([]);
      candle.setMarkers([
        {
          time: selectedTrade.entryTime as Time,
          position: selectedTrade.side === 'LONG' ? 'belowBar' : 'aboveBar',
          color: selectedTrade.side === 'LONG' ? '#2fa89a' : '#d1584f',
          shape: selectedTrade.side === 'LONG' ? 'arrowUp' : 'arrowDown',
          text: `${selectedTrade.side === 'LONG' ? 'L' : 'S'} #${selectedTrade.id}`,
        },
      ]);
      const eIdx = wBars.findIndex((b) => b.time >= selectedTrade.entryTime);
      const xIdx = wBars.findIndex((b) => b.time >= selectedTrade.exitTime);
      if (eIdx >= 0) {
        const from = Math.max(0, eIdx - 45);
        const to = Math.min(wBars.length + 4, (xIdx >= eIdx ? xIdx : eIdx) + 35);
        chart.timeScale().setVisibleLogicalRange({ from, to });
      } else {
        chart.timeScale().fitContent();
      }
      const tw = window.setTimeout(() => {
        drawOverlay();
        drawUserDrawings();
      }, 24);
      return () => window.clearTimeout(tw);
    }

    const maxEndIdx = inspectIdx >= 0 ? inspectIdx : executionBars.length - 1;
    const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 768;
    const maxChartBars = isMobileViewport ? 3500 : 12000;

    let sliceStart = Math.max(0, maxEndIdx - maxChartBars + 1);
    let sliceEnd = maxEndIdx + 1;

    let localSelectedEntry = -1;
    let localSelectedExit = -1;
    if (selectedTrade && executionBars.length > 0) {
      localSelectedEntry = findBarLogicalIndexByTime(
        executionBars,
        selectedTrade.entryTime,
        tfToSeconds(timeframe)
      );
      localSelectedExit = findBarLogicalIndexByTime(
        executionBars,
        selectedTrade.exitTime,
        tfToSeconds(timeframe)
      );
      if (
        selectedTrade.entryTime >= executionBars[0].time &&
        (localSelectedEntry < sliceStart || localSelectedEntry >= sliceEnd)
      ) {
        const half = Math.floor(maxChartBars / 2);
        sliceStart = Math.max(0, localSelectedEntry - half);
        sliceEnd = Math.min(executionBars.length, sliceStart + maxChartBars);
        if (sliceEnd - sliceStart < maxChartBars && sliceStart > 0) {
          sliceStart = Math.max(0, sliceEnd - maxChartBars);
        }
      }
    }

    const visibleBars = executionBars.slice(sliceStart, sliceEnd);
    chartStartIdxRef.current = sliceStart;
    visibleBarsRef.current = visibleBars;

    candle.setData(
      visibleBars.map((b) => ({
        time: b.time as Time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }))
    );

    if (showBiasEma && settings.useTrend) {
      const emaData = visibleBars
        .map((b, i) => {
          const localIdx = sliceStart + i - runResultOffset;
          const val = localIdx >= 0 ? runResult.bars[localIdx]?.biasEma : undefined;
          return val !== null && val !== undefined
            ? { time: b.time as Time, value: val }
            : null;
        })
        .filter((pt): pt is { time: Time; value: number } => pt !== null);
      ema.setData(emaData);
    } else {
      ema.setData([]);
    }

    // Sync any Pine Script `plot(...)` / `hline(...)` lines on the chart
    for (const oldLine of pinePlotSeriesRef.current) {
      try {
        chart.removeSeries(oldLine);
      } catch {
        // ignore disposed chart series
      }
    }
    pinePlotSeriesRef.current = [];
    if (runResult.pinePlots && runResult.pinePlots.length > 0 && visibleBars.length > 0) {
      for (const p of runResult.pinePlots.slice(0, 6)) {
        const plotKey = p.id || p.title;
        if (hiddenPinePlots[plotKey]) continue;
        const lineData: Array<{ time: Time; value: number }> = [];
        for (let i = 0; i < visibleBars.length; i++) {
          const localIdx = sliceStart + i - runResultOffset;
          const v = localIdx >= 0 ? p.values[localIdx] : null;
          if (v !== null && v !== undefined && Number.isFinite(v)) {
            lineData.push({ time: visibleBars[i].time as Time, value: v });
          }
        }
        if (lineData.length > 0) {
          const sLine = chart.addLineSeries({
            color: p.color || '#84ceff',
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: true,
            title: p.title,
          });
          sLine.setData(lineData);
          pinePlotSeriesRef.current.push(sLine);
        }
      }
    }

    const minChartTime = visibleBars.length > 0 ? visibleBars[0].time : 0;
    const maxChartTime = visibleBars.length > 0 ? visibleBars[visibleBars.length - 1].time : 0;

    if (showSignals) {
      const activeSignals = (
        liveTrading
          ? liveTrading.signals
          : runResult.signals.filter((sg) => sg.index + runResultOffset <= inspectIdx)
      )
        .filter((sg) => sg.time >= minChartTime && sg.time <= maxChartTime)
        .slice(-250);

      const markers: SeriesMarker<Time>[] = activeSignals.map((sg) => ({
        time: sg.time as Time,
        position: sg.side === 'LONG' ? 'belowBar' : 'aboveBar',
        color: sg.side === 'LONG' ? '#2fa89a' : '#d1584f',
        shape: sg.side === 'LONG' ? 'arrowUp' : 'arrowDown',
        text: liveTrading
          ? `LIVE ${sg.side === 'LONG' ? 'BUY' : 'SELL'}`
          : `${sg.side === 'LONG' ? 'L' : 'S'} ${sg.score}`,
      }));

      candle.setMarkers(markers);
    } else {
      candle.setMarkers([]);
    }

    const visibleCount = visibleBars.length;
    if (visibleCount > 0 && selectedTrade && localSelectedEntry >= sliceStart && localSelectedEntry < sliceEnd) {
      const from = Math.max(0, localSelectedEntry - sliceStart - 45);
      const to = Math.min(
        visibleCount + 4,
        (localSelectedExit >= localSelectedEntry ? localSelectedExit : localSelectedEntry) -
          sliceStart +
          35
      );
      chart.timeScale().setVisibleLogicalRange({ from, to });
    } else if (visibleCount > 0 && drawTool === 'cursor') {
      const from = Math.max(0, visibleCount - 150);
      chart.timeScale().setVisibleLogicalRange({ from, to: visibleCount + 6 });
    }
    const t = window.setTimeout(() => {
      drawOverlay();
      drawUserDrawings();
    }, 24);
    return () => window.clearTimeout(t);
  }, [
    executionBars,
    inspectIdx,
    runResult.bars,
    runResult.signals,
    runResult.pinePlots,
    runResultOffset,
    liveTrading,
    selectedTrade,
    tradeChartWindow,
    timeframe,
    showBiasEma,
    showSignals,
    hiddenPinePlots,
    settings.useTrend,
    drawTool,
    drawOverlay,
    drawUserDrawings,
  ]);

  // Redraw user drawings whenever drawing array or active tool changes
  useEffect(() => {
    drawUserDrawings();
  }, [drawings, selectedDrawIdx, drawTool, drawUserDrawings]);

  // Push progressive / live equity curve + underwater drawdown (%)
  useEffect(() => {
    const chart = eqChartApiRef.current;
    const series = eqSeriesRef.current;
    const ddSeries = ddSeriesRef.current;
    if (!chart || !series) return;
    const src = liveSlice.equityCurve;
    if (src.length === 0) {
      series.setData([]);
      ddSeries?.setData([]);
      return;
    }
    const step = src.length > 900 ? Math.ceil(src.length / 900) : 1;
    let peak = src[0].equity;
    const eqPts: Array<{ time: Time; value: number }> = [];
    const ddPts: Array<{ time: Time; value: number }> = [];
    for (let i = 0; i < src.length; i++) {
      const pt = src[i];
      if (pt.equity > peak) peak = pt.equity;
      if (step === 1 || i % step === 0 || i === src.length - 1) {
        const ddPct = peak > 0 ? -((peak - pt.equity) / peak) * 100 : 0;
        eqPts.push({ time: pt.time as Time, value: pt.equity });
        ddPts.push({ time: pt.time as Time, value: Math.min(0, +ddPct.toFixed(2)) });
      }
    }
    series.setData(eqPts);
    ddSeries?.setData(ddPts);
    chart.timeScale().fitContent();
  }, [liveSlice.equityCurve, showEquityPane]);

  // Drawing Canvas Event Handlers (Mouse & Touch)
  const getDrawXY = (clientX: number, clientY: number, isTouch: boolean) => {
    const rect = drawCanvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: clientX - rect.left, y: clientY - rect.top + (isTouch ? -36 : 0) };
  };

  const handleDrawStart = (x: number, y: number, isTouch: boolean) => {
    if (visibleBarsRef.current.length === 0) return;
    if (isTouch && candleSeriesRef.current) {
      touchCursorRef.current = { x, y, price: candleSeriesRef.current.coordinateToPrice(y) };
    }

    if (drawTool === 'edit') {
      const hit = hitTestDrawingItems(drawings, x, y, timePriceToScreen);
      if (hit) {
        setSelectedDrawIdx(hit.idx);
        const startPt = screenToTimePrice(x, y);
        const d = drawings[hit.idx];
        dragActionRef.current = {
          idx: hit.idx,
          part: hit.part,
          startPt,
          origP1: { ...d.p1 },
          origP2: d.p2 ? { ...d.p2 } : null,
          origSlPrice: d.slPrice,
        };
      } else {
        setSelectedDrawIdx(-1);
      }
      drawUserDrawings();
      return;
    }

    const pt = screenToTimePrice(x, y);
    if (!pt) return;

    if (drawTool === 'hline' || drawTool === 'vline') {
      const next = [...drawings, { type: drawTool, p1: pt, color: drawColor }];
      setDrawings(next);
      setSelectedDrawIdx(next.length - 1);
      setDrawTool('edit');
    } else if (!pendingDrawRef.current) {
      pendingDrawRef.current = {
        type: drawTool as DrawingItem['type'],
        p1: pt,
        p2: pt,
        color: drawColor,
        t0: Date.now(),
      };
    } else {
      const completed: DrawingItem = { ...pendingDrawRef.current, p2: pt };
      if (completed.type === 'long_rr' || completed.type === 'short_rr') {
        completed.slPrice = resolvePositionStopPrice(completed);
      }
      pendingDrawRef.current = null;
      const next = [...drawings, completed];
      setDrawings(next);
      setSelectedDrawIdx(next.length - 1);
      setDrawTool('edit');
    }
    drawUserDrawings();
  };

  const handleDrawMove = (x: number, y: number, isTouch: boolean) => {
    if (isTouch && candleSeriesRef.current) {
      touchCursorRef.current = { x, y, price: candleSeriesRef.current.coordinateToPrice(y) };
    }

    if (dragActionRef.current) {
      const pt = screenToTimePrice(x, y);
      if (!pt) return;
      const act = dragActionRef.current;
      const next = drawings.map((item, i) => {
        if (i !== act.idx) return item;
        const copy: DrawingItem = {
          ...item,
          p1: { ...item.p1 },
          p2: item.p2 ? { ...item.p2 } : undefined,
        };
        if (act.part === 'p1') copy.p1 = pt;
        else if (act.part === 'p2') copy.p2 = pt;
        else if (act.part === 'sl') copy.slPrice = pt.price;
        else if (act.part === 'move' && act.startPt) {
          const dt = pt.time - act.startPt.time;
          const dp = pt.price - act.startPt.price;
          copy.p1 = { time: act.origP1.time + dt, price: act.origP1.price + dp };
          if (copy.p2 && act.origP2) {
            copy.p2 = { time: act.origP2.time + dt, price: act.origP2.price + dp };
          }
          if (typeof act.origSlPrice === 'number') {
            copy.slPrice = act.origSlPrice + dp;
          }
        }
        return copy;
      });
      setDrawings(next);
      drawUserDrawings();
      return;
    }

    if (pendingDrawRef.current) {
      const pt = screenToTimePrice(x, y);
      if (pt) {
        pendingDrawRef.current.p2 = pt;
        if (pendingDrawRef.current.type === 'long_rr' || pendingDrawRef.current.type === 'short_rr') {
          pendingDrawRef.current.slPrice = resolvePositionStopPrice(pendingDrawRef.current);
        }
        drawUserDrawings();
      }
    }
  };

  const handleDrawEnd = (x: number, y: number) => {
    touchCursorRef.current = null;
    if (dragActionRef.current) {
      dragActionRef.current = null;
      drawUserDrawings();
      return;
    }
    if (pendingDrawRef.current && Date.now() - (pendingDrawRef.current.t0 || 0) > 200) {
      const pt = screenToTimePrice(x, y);
      if (pt) pendingDrawRef.current.p2 = pt;
      if (pendingDrawRef.current.type === 'long_rr' || pendingDrawRef.current.type === 'short_rr') {
        pendingDrawRef.current.slPrice = resolvePositionStopPrice(pendingDrawRef.current);
      }
      const next = [...drawings, pendingDrawRef.current];
      pendingDrawRef.current = null;
      setDrawings(next);
      setSelectedDrawIdx(next.length - 1);
      setDrawTool('edit');
    }
    drawUserDrawings();
  };

  const handleDeleteSelectedDrawing = useCallback(() => {
    if (selectedDrawIdx < 0 || selectedDrawIdx >= drawings.length) return;
    setDrawings((prev) => prev.filter((_, idx) => idx !== selectedDrawIdx));
    setSelectedDrawIdx(-1);
  }, [selectedDrawIdx, drawings.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Escape') {
        if (pendingDrawRef.current) {
          pendingDrawRef.current = null;
          drawUserDrawings();
        } else if (drawTool !== 'cursor') {
          setSelectedDrawIdx(-1);
          setDrawTool('cursor');
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawIdx >= 0 && selectedDrawIdx < drawings.length) {
        handleDeleteSelectedDrawing();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawTool, selectedDrawIdx, drawings.length, handleDeleteSelectedDrawing, drawUserDrawings]);

  const handleUndoDrawing = () => {
    setDrawings((prev) => prev.slice(0, -1));
    setSelectedDrawIdx(-1);
  };

  const handleClearDrawings = () => {
    setDrawings([]);
    setSelectedDrawIdx(-1);
  };

  const zoomChart = (factor: number) => {
    const chart = chartApiRef.current;
    if (!chart) return;
    const r = chart.timeScale().getVisibleLogicalRange();
    if (!r) return;
    const center = (r.from + r.to) / 2;
    const half = Math.max(8, ((r.to - r.from) / 2) * factor);
    chart.timeScale().setVisibleLogicalRange({ from: center - half, to: center + half });
  };

  const fitChart = () => {
    chartApiRef.current?.priceScale('right').applyOptions({ autoScale: true });
    chartApiRef.current?.timeScale().fitContent();
  };

  const handleJumpToTrade = (trade: VPBacktestTrade) => {
    setIsPlaying(false);
    setSelectedTradeId(trade.id);
    if (!isShowingLiveSession) setInspectIdxOverride(null);
    if (
      datasetSource === 'xau_kaggle' &&
      executionBars.length > 0 &&
      trade.entryTime < executionBars[0].time
    ) {
      void fetchHistoricalWindowOHLC('XAUUSD', timeframe, trade.entryTime, 3000)
        .then((bars) => {
          setTradeChartWindow({ tradeId: trade.id, bars: bars as VPCandle[] });
        })
        .catch(() => {
          setTradeChartWindow(null);
        });
      return;
    }
    setTradeChartWindow(null);
  };

  const handleRunOptimizer = () => {
    if (executionBars.length < 60 || isOptimizing) return;
    setIsOptimizing(true);
    window.setTimeout(() => {
      try {
        if (selectedStrategy === 'vp_zones') {
          const rep = runVPZonesOptimizer(executionBars, biasBars, settings);
          setOptimizerReport(rep);
        } else {
          // Optimize active core strategy inside VP Bot
          const slice =
            executionBars.length > 18000 ? executionBars.slice(-18000) : executionBars;
          const startT = slice[0]?.time ?? 0;
          const biasSlice = biasBars.filter((b) => b.time >= startT - 86400 * 5);
          const variants: Array<{ id: string; label: string; patch: Partial<VPZonesSRSettings> }> = [
            { id: 'current', label: 'Current Settings', patch: {} },
            { id: 'rr_2', label: 'R:R 2.0 + BE @ 1R + HTF Bias', patch: { rr: 2.0, beR: 1.0, useTrend: true } },
            { id: 'rr_25', label: 'R:R 2.5 + BE @ 1R + HTF Bias', patch: { rr: 2.5, beR: 1.0, useTrend: true } },
            { id: 'rr_30', label: 'Runner R:R 3.0 + No BE', patch: { rr: 3.0, beR: 0, useTrend: true } },
            { id: 'no_bias', label: 'No HTF Bias + R:R 2.0', patch: { rr: 2.0, useTrend: false, beR: 1.0 } },
            { id: 'long_only', label: 'Long Only + HTF Bias', patch: { direction: 'long', useTrend: true, rr: 2.0 } },
            { id: 'short_only', label: 'Short Only + HTF Bias', patch: { direction: 'short', useTrend: true, rr: 2.0 } },
            { id: 'all_sess', label: '24H Sessions + R:R 2.0', patch: { useSessionFilter: false, rr: 2.0, beR: 1.0 } },
          ];
          const cands: VPOptimizerCandidate[] = variants.map((v) => {
            const res = runVPBotStrategy({
              strategyId: selectedStrategy,
              bars: slice,
              biasBars: biasSlice,
              timeframe,
              vpSettings: { ...settings, ...v.patch },
              strategyParams,
              pineCode: activePineScript?.code,
            });
            const s = res.summary;
            const pf = Number.isFinite(s.profitFactor) ? Math.min(5, s.profitFactor) : 4;
            const penalty = s.totalTrades < 3 ? -45 : 0;
            return {
              id: v.id,
              label: v.label,
              patch: v.patch,
              summary: s,
              score: s.returnPct * 1.4 + pf * 10 + s.winRatePct * 0.2 - s.maxDrawdownPct * 2.2 + penalty,
            };
          });
          cands.sort((a, b) => b.score - a.score);
          setOptimizerReport({
            barsAnalyzed: slice.length,
            candidates: cands,
            best: cands[0],
          });
        }
      } finally {
        setIsOptimizing(false);
      }
    }, 16);
  };

  // Save current winning strategy + all settings (both Ai Trade Vault + Cloud Winning Vault for standard strategies)
  const handleSaveCurrentSetup = () => {
    const sum: VPBacktestSummary = liveSlice.summary;
    const defaultLabel = `${activeStratMeta.shortLabel} · ${resolveSymbolForDataset(datasetSource)} ${timeframe.toUpperCase()} · ${
      settings.sizingMode === 'fixed_lots'
        ? `${(settings.fixedLots ?? 1).toFixed(2)} Lots`
        : settings.sizingMode === 'risk_pct'
        ? `${settings.riskPct ?? 1}% Risk`
        : `$${settings.riskUSD} Risk`
    }${isShowingLiveSession ? ' [LIVE]' : ''}`;
    const finalName = customSetupName.trim() || defaultLabel;

    const item: SavedVPSetup = {
      id: `vp_${Date.now()}`,
      name: finalName,
      strategyId: selectedStrategy,
      strategyParams: { ...strategyParams },
      dataset: datasetSource,
      timeframe,
      settings: { ...settings },
      winRatePct: sum.winRatePct,
      trades: sum.totalTrades,
      netPnL: sum.netPnL,
      returnPct: sum.returnPct,
      pinned: false,
      savedAt: Date.now(),
    };
    const next = [item, ...vpVault].slice(0, 30);
    setVpVault(next);
    saveVPVault(next);
    setCustomSetupName('');

    let cloudSaved = false;
    if (isCoreTerminalStrategyId(selectedStrategy) && onSaveWinningSetup) {
      const candidate: WinningSetupCandidate = {
        name: finalName,
        source: 'manual',
        symbol: resolveSymbolForDataset(datasetSource),
        isCustomCSV: datasetSource === 'csv',
        timeframe,
        strategyParams: {
          ...strategyParams,
          strategy: selectedStrategy,
          direction: settings.direction ?? 'both',
          minRR: Math.max(0.5, settings.rr),
          autoBE: settings.beR > 0,
          htfBiasFilter: Boolean(settings.useTrend),
          sizingMode: settings.sizingMode === 'fixed_lots' ? 'lots' : 'risk',
          fixedLots: Math.max(0.01, settings.fixedLots ?? 1),
          riskPct: Math.min(10, Math.max(0.1, settings.riskPct ?? 1)),
          maxDayTrades: Math.min(100, Math.max(1, settings.maxTradesPerDay)),
        },
        executionSettings: {
          commissionPerUnit: Math.max(0, settings.commissionPerContract * 2),
          slippagePts: Math.max(0, settings.slippageTicks * settings.tickSize),
          riskGateEnabled: true,
          maxRiskPctGate: 2.0,
          dailyBufferPct: 0.5,
        },
        wins: sum.wins,
        trades: sum.totalTrades,
        winRatePct: sum.winRatePct,
        profitFactor: Number.isFinite(sum.profitFactor) ? sum.profitFactor : 5,
        netPnlDollars: sum.netPnL,
        maxDdPct: sum.maxDrawdownPct,
        passedCount: sum.netPnL > 0 ? 1 : 0,
        breachedCount: 0,
      };
      cloudSaved = onSaveWinningSetup(candidate);
    }

    setVaultNotice(
      cloudSaved
        ? `Saved "${finalName}" to VP Vault & synced to Cloud Winning Vault.`
        : `Saved "${finalName}" with full settings to VP Vault.`
    );
    window.setTimeout(() => setVaultNotice(null), 4000);
  };

  const handleLoadVaultSetup = (setup: SavedVPSetup) => {
    setIsPlaying(false);
    setLiveTrading(null);
    setInspectIdxOverride(null);
    setSelectedTradeId(null);
    if (setup.strategyId) setSelectedStrategy(setup.strategyId);
    if (setup.strategyParams) setStrategyParams({ ...setup.strategyParams });
    setSettings({ ...setup.settings });
    setTimeframe(setup.timeframe);
    const normalizedDs = normalizeLegacyVPDataset(setup.dataset);
    if (normalizedDs !== 'csv') {
      void handleSelectDataset(normalizedDs);
    }
    setVaultNotice(`Loaded "${setup.name}" settings.`);
    window.setTimeout(() => setVaultNotice(null), 3000);
  };

  const handleLoadCloudWinningSetup = (setup: SavedWinningSetup) => {
    setIsPlaying(false);
    setLiveTrading(null);
    setInspectIdxOverride(null);
    setSelectedTradeId(null);
    setSelectedStrategy(setup.strategyParams.strategy);
    setStrategyParams({ ...setup.strategyParams });
    setTimeframe(setup.timeframe);
    setSettings((prev) => ({
      ...prev,
      direction: setup.strategyParams.direction,
      rr: setup.strategyParams.minRR,
      beR: setup.strategyParams.autoBE ? 1.0 : 0,
      useTrend: setup.strategyParams.htfBiasFilter,
      sizingMode: setup.strategyParams.sizingMode === 'lots' ? 'fixed_lots' : 'risk_pct',
      fixedLots: setup.strategyParams.fixedLots ?? prev.fixedLots,
      riskPct: setup.strategyParams.riskPct,
      maxTradesPerDay: setup.strategyParams.maxDayTrades,
    }));
    const ds = histDatasetForSymbol(setup.symbol);
    void handleSelectDataset(ds);
    setVaultNotice(`Loaded cloud winning setup "${setup.name}".`);
    window.setTimeout(() => setVaultNotice(null), 3000);
  };

  const handleTogglePinVault = (id: string) => {
    const next = vpVault
      .map((v) => (v.id === id ? { ...v, pinned: !v.pinned } : v))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.savedAt - a.savedAt);
    setVpVault(next);
    saveVPVault(next);
  };

  const handleDeleteVault = (id: string) => {
    const next = vpVault.filter((v) => v.id !== id);
    setVpVault(next);
    saveVPVault(next);
  };

  const handleExportVaultJSON = () => {
    if (vpVault.length === 0) return;
    const blob = new Blob([JSON.stringify(vpVault, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tuxtrade_vp_winning_setups.json`;
    a.click();
  };

  const exportVPTradesCSV = () => {
    if (liveSlice.trades.length === 0) return;
    const csv =
      'ID,Side,EntryNY,ExitNY,Qty,Score,Entry,Stop,Target,Exit,Reason,Commission,Swap_USD,Spread_Pts,SpreadCost_USD,GapFill,NetPnL_USD,R,MAE_R,MFE_R,BarsHeld\n' +
      liveSlice.trades
        .map(
          (t) =>
            `${t.id},${t.side},${formatNYTimestamp(t.entryTime, settings.timezone)},${formatNYTimestamp(
              t.exitTime,
              settings.timezone
            )},${t.qty},${t.score},${t.entryPrice},${t.stopPrice},${t.targetPrice},${
              t.exitPrice
            },${t.exitReason},${t.commission.toFixed(2)},${(t.swapPaid ?? 0).toFixed(2)},${(
              t.entrySpreadPts ?? 0
            ).toFixed(2)},${(t.spreadCost ?? 0).toFixed(2)},${t.gapFill ? 'YES' : 'NO'},${t.netPnL.toFixed(
              2
            )},${t.rMultiple.toFixed(2)},${(t.maeR ?? 0).toFixed(2)},${(t.mfeR ?? 0).toFixed(2)},${
              t.barsHeld ?? Math.max(1, t.exitIndex - t.entryIndex + 1)
            }`
        )
        .join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `${selectedStrategy}_${datasetSource}_${timeframe}.csv`;
    a.click();
  };

  const filteredTrades = useMemo(() => {
    const q = journalQuery.trim().toLowerCase();
    const out: VPBacktestTrade[] = [];
    for (let i = liveSlice.trades.length - 1; i >= 0; i--) {
      const t = liveSlice.trades[i];
      if (journalFilter === 'LONG' && t.side !== 'LONG') continue;
      if (journalFilter === 'SHORT' && t.side !== 'SHORT') continue;
      if (journalFilter === 'WIN' && t.netPnL <= 0) continue;
      if (journalFilter === 'LOSS' && t.netPnL >= 0) continue;
      if (journalFilter === 'REVERSED_1R' && (t.netPnL >= 0 || (t.mfeR ?? 0) < 1.0)) continue;
      if (
        q &&
        !t.exitReason.toLowerCase().includes(q) &&
        !t.side.toLowerCase().includes(q) &&
        !String(t.score).includes(q)
      ) {
        continue;
      }
      out.push(t);
    }
    return out;
  }, [journalFilter, journalQuery, liveSlice.trades]);

  const summary = liveSlice.summary;
  const pocStr = activeBarState?.profile ? activeBarState.profile.poc.toFixed(2) : '—';
  const vahStr = activeBarState?.profile ? activeBarState.profile.vah.toFixed(2) : '—';
  const valStr = activeBarState?.profile ? activeBarState.profile.val.toFixed(2) : '—';
  const biasLabel = activeBarState?.bias ?? 'NEUTRAL';
  const dailyState = activeBarState?.daily;

  const sizingMode = settings.sizingMode ?? 'risk_usd';
  const fixedLots = Math.max(0.01, Number(settings.fixedLots ?? 1) || 1);
  const progressPct =
    executionBars.length > 0 && inspectIdx >= 0
      ? Math.min(100, Math.max(0, ((inspectIdx + 1) / executionBars.length) * 100))
      : 0;

  const nudgeLots = (delta: number) => {
    const stepBase = settings.allowFractionalQty ? 0.01 : 1;
    const minLot = settings.allowFractionalQty ? 0.01 : 1;
    const next = Math.min(
      settings.maxQty,
      Math.max(minLot, +(fixedLots + delta * (stepBase === 1 ? 100 : 1)).toFixed(2))
    );
    updateSetting('fixedLots', next);
  };

  const activeStratMeta = useMemo(() => {
    if (activePineScript) {
      return {
        id: selectedStrategy,
        shortLabel: activePineScript.name,
        title: `${activePineScript.name} (Pine Script)`,
        summary: `Imported Pine Script (${activePineScript.detectedType}) · ${activePineScript.inputs.length} inputs · Runs through Ai Trade risk engine & plots.`,
      };
    }
    return VP_BOT_STRATEGIES.find((s) => s.id === selectedStrategy) ?? VP_BOT_STRATEGIES[0];
  }, [activePineScript, selectedStrategy]);
  const latestBarPrice = executionBars.length > 0 ? executionBars[executionBars.length - 1].close : 0;
  const liveUnrealized =
    liveTrading?.openPos && latestBarPrice > 0
      ? (liveTrading.openPos.side === 'LONG'
          ? latestBarPrice - liveTrading.openPos.entryPrice
          : liveTrading.openPos.entryPrice - latestBarPrice) *
        liveTrading.openPos.qty *
        settings.pointValue
      : 0;

  // Quick live unit check helper to avoid unused import warnings on calcVPPositionQty
  const sampleLotCap = useMemo(
    () =>
      calcVPPositionQty(
        Math.max(0.5, settings.tickSize * 10),
        settings,
        summary.finalEquity
      ),
    [settings, summary.finalEquity]
  );

  const handleSavePineScript = (script: SavedPineScript) => {
    setPineScripts((prev) => {
      const exists = prev.some((p) => p.id === script.id);
      const next = exists
        ? prev.map((p) => (p.id === script.id ? script : p))
        : [script, ...prev];
      savePineScriptsToStorage(next);
      return next;
    });
    setSelectedStrategy(`pine:${script.id}`);
    setInspectIdxOverride(null);
    setSelectedTradeId(null);
    setPineModalOpen(false);
    setEditingPineId(null);
  };

  const handleDeletePineScript = (id: string) => {
    setPineScripts((prev) => {
      const next = prev.filter((p) => p.id !== id);
      savePineScriptsToStorage(next);
      return next;
    });
    if (selectedStrategy === `pine:${id}`) {
      setSelectedStrategy('vp_zones');
    }
  };

  const handleSaveImprovedPine = (code: string, nameSuggestion: string) => {
    const compiled = compilePineScript(code);
    const now = Date.now();
    const script: SavedPineScript = {
      id: `ai_${now}`,
      name: compiled.title || nameSuggestion,
      code,
      detectedType: compiled.detectedType,
      inputs: compiled.inputs,
      createdAt: now,
      updatedAt: now,
    };
    handleSavePineScript(script);
  };

  const handleApplyAuditSettingsPatch = (patch: Partial<VPZonesSRSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    setInspectIdxOverride(null);
    setSelectedTradeId(null);
  };

  const activeLayersCount =
    Number(settings.showVP) +
    Number(settings.showZones) +
    Number(settings.showPD) +
    Number(settings.showON) +
    Number(Boolean(settings.useTrend && showBiasEma)) +
    Number(showSignals) +
    Number(showChartHud) +
    Number(showEquityPane) +
    (runResult.pinePlots ?? []).filter((p) => !hiddenPinePlots[p.id || p.title]).length;

  const totalLayersCount =
    7 + Number(Boolean(settings.useTrend)) + Math.min(6, runResult.pinePlots?.length ?? 0);

  return (
    <main className="p-2 sm:p-3 max-w-[1640px] w-full mx-auto flex flex-col gap-2.5 relative pb-20 md:pb-6">
      {/* 1. TradingView-Style Compact Chart-First Top Strip */}
      <section className="bg-[#0b0f18] border border-[#2a3547] rounded-xl px-3 py-2 flex flex-col gap-2 relative z-30">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Left: Dataset, History Period, Strategy + Pine */}
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
            <select
              aria-label="Ai Trade dataset"
              value={datasetSource}
              disabled={loadingData}
              onChange={(e) => void handleSelectDataset(e.target.value as VPDatasetSource)}
              className="min-h-[40px] sm:min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-md px-2.5 py-1 text-xs font-semibold text-slate-100 outline-none focus:border-[#5d94e8] flex-1 min-w-[155px] sm:flex-none sm:max-w-[205px]"
            >
              <optgroup label="Kaggle XAUUSD Historical (2004–2026)">
                <option value="xau_kaggle">XAUUSD · 2004–2026 (Kaggle)</option>
              </optgroup>
              <optgroup label="Live Real-Time Streams">
                <option value="live_xau">Live · XAUUSD</option>
                <option value="live_mnq">Live · MNQ Futures</option>
                <option value="live_sp500">Live · S&amp;P 500</option>
                <option value="live_btc">Live · BTCUSDT</option>
                <option value="live_eth">Live · ETHUSDT</option>
                <option value="live_sol">Live · SOLUSDT</option>
              </optgroup>
              {rawUploadedBarsRef.current && (
                <optgroup label="Custom Uploaded CSV">
                  <option value="csv">CSV · {uploadedName || 'Uploaded'}</option>
                </optgroup>
              )}
            </select>

            {datasetSource === 'xau_kaggle' && (
              <div className="flex items-center gap-1 bg-[#070a11] border border-[#1b2434] p-0.5 rounded-md font-mono-num text-[11px]">
                <select
                  aria-label="Historical start year"
                  value={histFromYear}
                  disabled={loadingData}
                  onChange={(e) => handleHistYearChange('from', e.target.value)}
                  className="min-h-[30px] bg-[#0b0f18] border border-[#2a3547] rounded px-1.5 py-0.5 text-slate-100 outline-none focus:border-[#5d94e8]"
                >
                  {HIST_YEAR_OPTIONS.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
                <span className="text-slate-500">–</span>
                <select
                  aria-label="Historical end year"
                  value={histToYear}
                  disabled={loadingData}
                  onChange={(e) => handleHistYearChange('to', e.target.value)}
                  className="min-h-[30px] bg-[#0b0f18] border border-[#2a3547] rounded px-1.5 py-0.5 text-slate-100 outline-none focus:border-[#5d94e8]"
                >
                  {HIST_YEAR_OPTIONS.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
                {!hasSelectedPeriod && (
                  <button
                    type="button"
                    disabled={loadingData}
                    onClick={() => setHasSelectedPeriod(true)}
                    className="min-h-[30px] px-2 py-0.5 rounded text-[11px] font-sans font-semibold bg-[#5d94e8]/18 border border-[#5d94e8]/55 text-[#84ceff] hover:bg-[#5d94e8]/28 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    Load Period
                  </button>
                )}
              </div>
            )}

            <label className="cursor-pointer shrink-0">
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={handleCSVUpload}
              />
              <span className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] whitespace-nowrap">
                <Upload className="w-3.5 h-3.5 text-[#84ceff]" />
                <span>CSV</span>
              </span>
            </label>

            <div className="h-5 w-px bg-[#1b2434] hidden sm:block mx-0.5" />

            <select
              aria-label="Ai Trade strategy"
              value={selectedStrategy}
              onChange={(e) => {
                const nextStrat = e.target.value as VPBotStrategyId;
                if (nextStrat === 'gold_sweep_delta') {
                  applyFtm5kGoldPreset();
                } else {
                  setSelectedStrategy(nextStrat);
                  setInspectIdxOverride(null);
                  setSelectedTradeId(null);
                }
              }}
              className="min-h-[40px] sm:min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-md px-2.5 py-1 text-xs font-semibold text-slate-100 outline-none focus:border-[#5d94e8] flex-1 min-w-[165px] sm:flex-none sm:max-w-[235px]"
            >
              <optgroup label="VP Zones & Gold Quant">
                {VP_BOT_STRATEGIES.filter(
                  (st) =>
                    st.id === 'vp_zones' ||
                    st.id === 'gold_sweep_delta' ||
                    isGoldPart1StrategyId(st.id)
                ).map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.shortLabel}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Core Price Action">
                {VP_BOT_STRATEGIES.filter((st) => isCoreTerminalStrategyId(st.id)).map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.shortLabel}
                  </option>
                ))}
              </optgroup>
              {pineScripts.length > 0 && (
                <optgroup label="Imported Pine Scripts">
                  {pineScripts.map((ps) => (
                    <option key={ps.id} value={`pine:${ps.id}`}>
                      Pine · {ps.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>

            <button
              type="button"
              onClick={() => {
                setEditingPineId(activePineScript ? activePineScript.id : null);
                setPineModalOpen(true);
              }}
              className="min-h-[36px] inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-[#84ceff] hover:border-[#5d94e8] cursor-pointer whitespace-nowrap"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>{activePineScript ? 'Pine' : '+ Pine'}</span>
            </button>
          </div>

          {/* Right: Bias HTF + Account/Lot Popover + Realism Toggle + START LIVE */}
          <div className="w-full xl:w-auto flex flex-wrap items-center justify-between sm:justify-end gap-1.5">
            {/* Compact Bias HTF selector */}
            <label className="inline-flex items-center gap-1.5 bg-[#070a11] border border-[#2a3547] rounded-md px-2 min-h-[36px] text-[11px]">
              <span className="text-slate-400 font-semibold">Bias</span>
              <select
                aria-label="Bias HTF timeframe"
                value={settings.htfTimeframeMinutes}
                onChange={(e) => updateSetting('htfTimeframeMinutes', Number(e.target.value))}
                className="bg-transparent text-xs font-mono-num font-bold text-[#84ceff] outline-none cursor-pointer"
              >
                {BIAS_TIMEFRAMES.map((b) => (
                  <option key={b.minutes} value={b.minutes} className="bg-[#0b0f18]">
                    {b.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Execution Fidelity Segmented Toggle: Realistic vs Legacy Fast */}
            <div
              className="inline-flex items-center bg-[#070a11] border border-[#2a3547] p-0.5 rounded-md text-[11px] font-semibold"
              role="group"
              aria-label="Execution realism mode"
            >
              <button
                type="button"
                onClick={() => {
                  const feedMeta = LIVE_DATASET_META[datasetSource] ?? HIST_DATASET_META[datasetSource];
                  setSettings((prev) => ({
                    ...prev,
                    ...REALISTIC_PHASE_A_PRESET,
                    baseSpreadTicks: feedMeta?.defaultSpreadTicks ?? prev.baseSpreadTicks ?? 25,
                  }));
                }}
                className={`min-h-[30px] px-2 py-0.5 rounded inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  isRealisticActive
                    ? 'bg-[#5d94e8] text-[#05080e] font-bold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                <span>Realistic</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setSettings((prev) => ({
                    ...prev,
                    useSubBar1m: false,
                    sessionSpreadModel: false,
                    dynamicSpreadStress: false,
                    gapThroughStop: false,
                    overnightSwapPerLot: 0,
                    fridayFlatten: false,
                    leverage: 0,
                  }))
                }
                className={`min-h-[30px] px-2 py-0.5 rounded cursor-pointer transition-colors whitespace-nowrap ${
                  !isRealisticActive
                    ? 'bg-[#dd9138] text-[#05080e] font-bold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Fast
              </button>
            </div>

            {/* Compact Account & Lot Sizing Popover Trigger */}
            <div ref={accountPopoverRef} className="relative">
              <button
                type="button"
                aria-expanded={accountPopoverOpen}
                aria-label="Open account capital and lot sizing controls"
                onClick={() => setAccountPopoverOpen((o) => !o)}
                className={`min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono-num tabular-nums border transition-colors cursor-pointer whitespace-nowrap ${
                  accountPopoverOpen
                    ? 'bg-[#5d94e8]/18 border-[#5d94e8] text-[#84ceff]'
                    : 'bg-[#070a11] border-[#2a3547] text-slate-100 hover:border-[#5d94e8]'
                }`}
              >
                <Wallet className="w-3.5 h-3.5 text-[#4fdf8f]" />
                <span className="font-bold">
                  $
                  {settings.initialCapital >= 1000
                    ? `${+(settings.initialCapital / 1000).toFixed(1)}K`
                    : settings.initialCapital}
                </span>
                <span className="text-slate-500">·</span>
                <span className="text-[#84ceff] font-semibold">
                  {sizingMode === 'fixed_lots'
                    ? `${fixedLots.toFixed(2)}L`
                    : sizingMode === 'risk_pct'
                    ? `${settings.riskPct ?? 1}%`
                    : `$${settings.riskUSD}`}
                </span>
                <span className="text-slate-500 hidden sm:inline">·</span>
                <span className="text-slate-400 uppercase text-[10px] hidden sm:inline">
                  {settings.direction ?? 'both'}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {accountPopoverOpen && (
                <>
                  <div
                    className="sm:hidden fixed inset-0 z-[65] bg-black/60 backdrop-blur-[1px]"
                    onClick={() => setAccountPopoverOpen(false)}
                    aria-hidden="true"
                  />
                  <div className="fixed sm:absolute inset-x-3 bottom-[64px] sm:inset-auto sm:right-0 sm:top-[42px] sm:bottom-auto z-[70] sm:w-[440px] max-h-[75vh] sm:max-h-none overflow-y-auto sm:overflow-visible bg-[#0b0f18] border border-[#2a3547] rounded-xl p-3.5 shadow-2xl flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#1b2434]">
                    <span className="font-display text-xs font-bold text-slate-100">
                      {isShowingLiveSession
                        ? 'Live Paper Account & Sizing'
                        : 'Simulation Account & Lot Size'}
                    </span>
                    <div className="flex items-center gap-2 font-mono-num tabular-nums text-[11px]">
                      <span
                        className={`font-bold ${
                          summary.netPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                        }`}
                      >
                        Eq: $
                        {summary.finalEquity.toLocaleString(undefined, {
                          maximumFractionDigits: 2,
                        })}{' '}
                        ({summary.returnPct >= 0 ? '+' : ''}
                        {summary.returnPct.toFixed(1)}%)
                      </span>
                      <button
                        type="button"
                        onClick={() => setAccountPopoverOpen(false)}
                        aria-label="Close account controls"
                        className="p-0.5 rounded text-slate-400 hover:text-slate-100 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Starting Capital + Max DD */}
                  <div className="flex items-end gap-2">
                    <label className="flex-1 flex flex-col gap-1">
                      <span className="text-[11px] text-slate-400">Starting Capital ($)</span>
                      <input
                        type="number"
                        aria-label="Simulation starting capital"
                        min={100}
                        step="any"
                        value={settings.initialCapital}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (Number.isFinite(val))
                            updateSetting('initialCapital', Math.max(100, val));
                        }}
                        className="min-h-[38px] bg-[#070a11] border border-[#2a3547] rounded-md px-2.5 py-1 text-sm font-mono-num font-bold text-slate-100 outline-none focus:border-[#5d94e8]"
                      />
                    </label>
                    <div className="flex flex-col items-end font-mono-num tabular-nums pb-1">
                      <span className="text-[10px] text-slate-400">Max DD</span>
                      <span className="text-xs font-bold text-[#e5404a]">
                        -{summary.maxDrawdownPct.toFixed(2)}%
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    {CAPITAL_PRESETS.map((cap) => {
                      const active = Math.abs(settings.initialCapital - cap) < 1;
                      return (
                        <button
                          key={cap}
                          type="button"
                          onClick={() => updateSetting('initialCapital', cap)}
                          className={`min-h-[28px] px-2 py-0.5 rounded text-[11px] font-mono-num font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                            active
                              ? 'bg-[#5d94e8]/20 border-[#5d94e8] text-[#84ceff]'
                              : 'bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          ${cap >= 1000 ? `${cap / 1000}K` : cap}
                        </button>
                      );
                    })}
                  </div>

                  {/* Sizing Mode & Lots/Risk */}
                  <div className="border-t border-[#1b2434] pt-2.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-mono-num">
                      <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer font-sans">
                        <input
                          type="checkbox"
                          checked={settings.allowFractionalQty}
                          onChange={(e) => updateSetting('allowFractionalQty', e.target.checked)}
                          className="accent-[#5d94e8]"
                        />
                        <span>Fractional (0.01)</span>
                      </label>
                      <span className="text-[#84ceff] font-bold">
                        ${settings.pointValue}/pt · {sampleLotCap}u cap
                      </span>
                    </div>

                    <div className="grid grid-cols-12 gap-2 items-end">
                      <label className="col-span-5 flex flex-col gap-1">
                        <span className="text-[11px] text-slate-400">Sizing Method</span>
                        <select
                          aria-label="VP sizing mode"
                          value={sizingMode}
                          onChange={(e) =>
                            updateSetting(
                              'sizingMode',
                              e.target.value as 'risk_usd' | 'risk_pct' | 'fixed_lots'
                            )
                          }
                          className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-md px-2 py-1 text-xs font-semibold text-slate-100 outline-none focus:border-[#5d94e8]"
                        >
                          <option value="fixed_lots">Fixed Lots</option>
                          <option value="risk_pct">Risk %</option>
                          <option value="risk_usd">Risk $</option>
                        </select>
                      </label>

                      {sizingMode === 'fixed_lots' ? (
                        <div className="col-span-7 flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Lot Size</span>
                          <div className="flex items-stretch min-h-[36px] bg-[#070a11] border border-[#2a3547] focus-within:border-[#5d94e8] rounded-md overflow-hidden">
                            <button
                              type="button"
                              aria-label="Decrease VP lot size"
                              onClick={() => nudgeLots(-0.01)}
                              className="min-w-[34px] text-sm font-mono-num font-bold text-slate-300 hover:bg-[#10151f] hover:text-[#84ceff] cursor-pointer border-r border-[#1b2434]"
                            >
                              −
                            </button>
                            <input
                              type="number"
                              aria-label="VP fixed lot size"
                              min={0.01}
                              max={settings.maxQty}
                              step={settings.allowFractionalQty ? 0.01 : 1}
                              value={fixedLots}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                if (Number.isFinite(val)) {
                                  updateSetting(
                                    'fixedLots',
                                    Math.min(settings.maxQty, Math.max(0.01, +val.toFixed(2)))
                                  );
                                }
                              }}
                              className="w-full min-w-0 bg-transparent px-1.5 text-xs font-mono-num font-bold text-center text-slate-100 outline-none"
                            />
                            <button
                              type="button"
                              aria-label="Increase VP lot size"
                              onClick={() => nudgeLots(0.01)}
                              className="min-w-[34px] text-sm font-mono-num font-bold text-slate-300 hover:bg-[#10151f] hover:text-[#84ceff] cursor-pointer border-l border-[#1b2434]"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      ) : sizingMode === 'risk_pct' ? (
                        <label className="col-span-7 flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">
                            Risk % (~$
                            {((summary.finalEquity * (settings.riskPct ?? 1)) / 100).toFixed(0)})
                          </span>
                          <input
                            type="number"
                            min={0.1}
                            max={10}
                            step={0.25}
                            value={settings.riskPct ?? 1}
                            onChange={(e) =>
                              updateSetting('riskPct', Math.max(0.1, Number(e.target.value) || 1))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-md px-2 py-1 text-xs font-mono-num font-bold text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                      ) : (
                        <label className="col-span-7 flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Risk per Trade ($)</span>
                          <input
                            type="number"
                            min={1}
                            step={25}
                            value={settings.riskUSD}
                            onChange={(e) =>
                              updateSetting('riskUSD', Math.max(1, Number(e.target.value) || 200))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-md px-2 py-1 text-xs font-mono-num font-bold text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-slate-400">$/pt Mult</span>
                        <input
                          type="number"
                          min={0.01}
                          step="any"
                          value={settings.pointValue}
                          onChange={(e) =>
                            updateSetting('pointValue', Math.max(0.01, Number(e.target.value) || 1))
                          }
                          className="min-h-[34px] bg-[#070a11] border border-[#2a3547] rounded-md px-2 py-1 text-xs font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-slate-400">Direction</span>
                        <select
                          value={settings.direction ?? 'both'}
                          onChange={(e) =>
                            updateSetting(
                              'direction',
                              e.target.value as 'both' | 'long' | 'short'
                            )
                          }
                          className="min-h-[34px] bg-[#070a11] border border-[#2a3547] rounded-md px-2 py-1 text-xs text-slate-100 outline-none focus:border-[#5d94e8]"
                        >
                          <option value="both">Both</option>
                          <option value="long">Longs Only</option>
                          <option value="short">Shorts Only</option>
                        </select>
                      </label>
                    </div>

                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pt-0.5">
                      {sizingMode === 'fixed_lots'
                        ? LOT_PRESETS.map((lot) => {
                            const active = Math.abs(fixedLots - lot) < 0.001;
                            return (
                              <button
                                key={lot}
                                type="button"
                                onClick={() =>
                                  setSettings((p) => ({
                                    ...p,
                                    sizingMode: 'fixed_lots',
                                    fixedLots: lot,
                                    allowFractionalQty: lot < 1 ? true : p.allowFractionalQty,
                                    maxQty: Math.max(p.maxQty, lot),
                                  }))
                                }
                                className={`min-h-[28px] px-2 py-0.5 rounded text-[11px] font-mono-num font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                                  active
                                    ? 'bg-[#5d94e8]/20 border-[#5d94e8] text-[#84ceff]'
                                    : 'bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-slate-100'
                                }`}
                              >
                                {lot.toFixed(2)}L
                              </button>
                            );
                          })
                        : sizingMode === 'risk_pct'
                        ? RISK_PCT_PRESETS.map((pct) => {
                            const active = Math.abs((settings.riskPct ?? 1) - pct) < 0.01;
                            return (
                              <button
                                key={pct}
                                type="button"
                                onClick={() => updateSetting('riskPct', pct)}
                                className={`min-h-[28px] px-2 py-0.5 rounded text-[11px] font-mono-num font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                                  active
                                    ? 'bg-[#5d94e8]/20 border-[#5d94e8] text-[#84ceff]'
                                    : 'bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-slate-100'
                                }`}
                              >
                                {pct}%
                              </button>
                            );
                          })
                        : RISK_USD_PRESETS.map((usd) => {
                            const active = Math.abs(settings.riskUSD - usd) < 0.5;
                            return (
                              <button
                                key={usd}
                                type="button"
                                onClick={() => updateSetting('riskUSD', usd)}
                                className={`min-h-[28px] px-2 py-0.5 rounded text-[11px] font-mono-num font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                                  active
                                    ? 'bg-[#5d94e8]/20 border-[#5d94e8] text-[#84ceff]'
                                    : 'bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-slate-100'
                                }`}
                              >
                                ${usd}
                              </button>
                            );
                          })}
                    </div>
                  </div>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              disabled={loadingData || executionBars.length === 0 || loadingFullBacktest}
              onClick={handleRunBacktest}
              className="min-h-[40px] sm:min-h-[36px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-md text-xs font-extrabold tracking-wide bg-[#5d94e8] border border-[#84ceff]/60 text-[#05080e] hover:bg-[#74a6f2] disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5 fill-current" />
              <span>{loadingFullBacktest ? 'Running...' : 'Run Backtest'}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleStartLive}
              className={`min-h-[40px] sm:min-h-[36px] flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-md text-xs font-extrabold tracking-wide border transition-colors cursor-pointer whitespace-nowrap ${
                liveTrading?.active
                  ? 'bg-[#e5404a] border-[#ff7078] text-white'
                  : 'bg-[#4fdf8f] border-[#7ff5b2] text-[#05080e] hover:bg-[#64eba0]'
              }`}
            >
              {liveTrading?.active ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>STOP LIVE</span>
                </>
              ) : (
                <>
                  <Radio className="w-3.5 h-3.5" />
                  <span>START LIVE</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Slim Secondary Info Strip: Dataset Coverage / Live Feed Status */}
        {(liveStatus || historicalMeta) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num tabular-nums pt-1 border-t border-[#1b2434]/80">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {liveStatus && LIVE_DATASET_META[datasetSource] && (
                <span className="text-[#4fdf8f] sm:whitespace-nowrap">{liveStatus}</span>
              )}
              {historicalMeta && (
                <span className="text-[#84ceff] sm:whitespace-nowrap">
                  {historicalMeta.coverageStart} → {historicalMeta.coverageEnd} ·{' '}
                  {hasSelectedPeriod
                    ? `${(historicalMeta.totalMatched ?? executionBars.length).toLocaleString()} bars`
                    : `Preview ${executionBars.length.toLocaleString()} bars (pick period for full history)`}
                  {loadingFullBacktest ? ' · Backtesting all bars...' : ''}
                </span>
              )}
              {!isShowingLiveSession && !loadingFullBacktest && !hasBacktestResult && (
                <span className="text-slate-400">· Ready (click Run Backtest)</span>
              )}
              {!isShowingLiveSession && !loadingFullBacktest && hasBacktestResult && backtestDirty && (
                <span className="text-[#dd9138]">· Settings changed (click Run Backtest)</span>
              )}
            </div>
            <div className="flex items-center gap-3 text-slate-400">
              <span>
                Net:{' '}
                <strong className={summary.netPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'}>
                  {summary.netPnL >= 0 ? '+' : '-'}${Math.abs(summary.netPnL).toFixed(0)} (
                  {summary.returnPct >= 0 ? '+' : ''}
                  {summary.returnPct.toFixed(1)}%)
                </strong>
              </span>
              <span className="hidden sm:inline">
                WR: <strong className="text-[#84ceff]">{summary.winRatePct.toFixed(1)}%</strong>
              </span>
              <span className="hidden md:inline">
                Trades: <strong className="text-slate-200">{summary.totalTrades}</strong>
              </span>
            </div>
          </div>
        )}

        {loadingFullBacktest && fullBacktestProgress && (
          <div className="bg-[#070a11] border border-[#2a3547] rounded-lg px-3 py-2 flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num tabular-nums">
              <div className="flex items-center gap-2 text-slate-200 font-semibold">
                <span className="text-[#84ceff]">
                  {fullBacktestProgress.phase === 'bias'
                    ? 'Loading HTF Bias'
                    : fullBacktestProgress.phase === 'scanning'
                    ? 'Scanning Period'
                    : fullBacktestProgress.phase === 'finalizing'
                    ? 'Finalizing Metrics'
                    : 'Streaming Full Backtest'}
                </span>
                <span className="text-slate-500">·</span>
                <span>{fullBacktestProgress.currentDate || histFromYear}</span>
                <span className="text-slate-500">·</span>
                <span>{fullBacktestProgress.barsProcessed.toLocaleString()} bars</span>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-slate-300">
                  Trades: <strong>{fullBacktestProgress.tradesCount.toLocaleString()}</strong>
                </span>
                <span
                  className={
                    fullBacktestProgress.netPnL >= 0
                      ? 'text-[#4fdf8f] font-bold'
                      : 'text-[#e5404a] font-bold'
                  }
                >
                  {fullBacktestProgress.netPnL >= 0 ? '+' : '-'}$
                  {Math.abs(fullBacktestProgress.netPnL).toLocaleString(undefined, {
                    maximumFractionDigits: 0,
                  })}
                </span>
                <span className="text-[#84ceff] font-bold">
                  {Math.min(100, Math.max(0, Math.round(fullBacktestProgress.progressPct)))}%
                </span>
                <button
                  type="button"
                  onClick={() => {
                    fullBacktestAbortRef.current?.abort();
                    setLoadingFullBacktest(false);
                    setFullBacktestProgress(null);
                  }}
                  className="px-2 py-0.5 rounded bg-[#e5404a]/15 border border-[#e5404a]/50 text-[#e5404a] hover:bg-[#e5404a]/25 font-sans font-semibold cursor-pointer"
                >
                  Stop
                </button>
              </div>
            </div>
            <div className="w-full h-1.5 bg-[#111827] rounded-sm overflow-hidden">
              <div
                className="h-full bg-[#5d94e8] transition-all duration-150"
                style={{
                  width: `${Math.min(100, Math.max(2, fullBacktestProgress.progressPct))}%`,
                }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Live Trading Engine Active Status Strip */}
      {liveTrading && (
        <section
          className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 ${
            liveTrading.active
              ? 'bg-[#0a1a15] border-[#4fdf8f]/50'
              : 'bg-[#0b0f18] border-[#dd9138]/50'
          }`}
        >
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 font-display font-bold text-slate-100">
              <Activity
                className={`w-4 h-4 ${
                  liveTrading.active ? 'text-[#4fdf8f]' : 'text-[#dd9138]'
                }`}
              />
              {liveTrading.active ? 'LIVE ENGINE RUNNING' : 'LIVE SESSION PAUSED'}
            </span>
            <span className="text-slate-400 font-mono-num">
              {activeStratMeta.shortLabel} · {resolveSymbolForDataset(datasetSource)}{' '}
              {timeframe.toUpperCase()}
            </span>
            {liveTrading.openPos ? (
              <span className="font-mono-num tabular-nums text-slate-100 bg-[#070a11] border border-[#2a3547] rounded-md px-2.5 py-1">
                OPEN{' '}
                <strong
                  className={
                    liveTrading.openPos.side === 'LONG' ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                  }
                >
                  {liveTrading.openPos.side} {liveTrading.openPos.qty}
                </strong>{' '}
                @ {liveTrading.openPos.entryPrice.toFixed(2)} · SL{' '}
                {liveTrading.openPos.stopPrice.toFixed(2)} · TP{' '}
                {liveTrading.openPos.targetPrice.toFixed(2)} ·{' '}
                <strong className={liveUnrealized >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'}>
                  {liveUnrealized >= 0 ? '+' : '-'}${Math.abs(liveUnrealized).toFixed(2)}
                </strong>
              </span>
            ) : (
              <span className="text-slate-400 font-mono-num">
                {liveFeedDisconnected
                  ? 'Data feed disconnected — new orders blocked until reconnected'
                  : liveTrading.reviewHalted
                  ? `Equity review halt ($${(settings.reviewEquityFloor ?? 4700).toLocaleString()} floor reached)`
                  : liveTrading.locked
                  ? 'Daily risk limit reached — waiting for next NY day'
                  : 'Flat · Restart position check clear · Evaluating closed bars'}
              </span>
            )}
            {liveTrading.lastSignalText && (
              <span className="text-[11px] font-mono-num text-[#84ceff]">
                {liveTrading.lastSignalText}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {liveTrading.openPos && (
              <button
                type="button"
                onClick={handleManualFlattenLive}
                className="min-h-[34px] px-3 py-1 rounded-md text-xs font-bold bg-[#e5404a]/20 border border-[#e5404a] text-[#ff8b92] hover:bg-[#e5404a]/30 cursor-pointer"
              >
                Close Position
              </button>
            )}
            <button
              type="button"
              onClick={handleExitLiveToBacktest}
              className="min-h-[34px] px-3 py-1 rounded-md text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] cursor-pointer"
            >
              Return to Backtest View
            </button>
          </div>
        </section>
      )}

      {dataError && (
        <div className="px-4 py-2 rounded-xl bg-[#e5404a]/10 border border-[#e5404a]/40 text-xs text-rose-200">
          {dataError}
        </div>
      )}

      {/* 3. Main Chart + Interactive Drawing Toolbar + Bar Player + Settings Panel */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
        <div className="xl:col-span-8 flex flex-col lg:flex-row gap-2.5 min-w-0">
          {/* Interactive Chart Drawing Toolbar */}
          <div className="w-full lg:w-auto min-w-0 shrink-0">
            <DrawToolbar
              drawTool={drawTool}
              onSelectTool={(t) => {
                pendingDrawRef.current = null;
                dragActionRef.current = null;
                setDrawTool(t);
              }}
              hasSelectedDrawing={selectedDrawIdx >= 0 && selectedDrawIdx < drawings.length}
              onDeleteSelected={handleDeleteSelectedDrawing}
              onUndo={handleUndoDrawing}
              onClearAll={handleClearDrawings}
              magnetSnap={magnetSnap}
              onToggleMagnet={() => setMagnetSnap((m) => !m)}
              drawColor={drawColor}
              onChangeDrawColor={setDrawColor}
            />
          </div>

          {/* Chart & Player Container */}
          <div
            className={`flex-1 min-w-0 bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col ${
              isFullscreen ? 'fixed inset-0 z-[1050] rounded-none h-screen w-screen' : ''
            }`}
          >
            <div className="px-2.5 sm:px-3 py-2 bg-[#10151f] border-b border-[#1b2434] flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2">
              <div className="flex items-center gap-2 text-xs min-w-0 w-full sm:w-auto">
                <span className="font-bold text-slate-100 whitespace-nowrap shrink-0">
                  {resolveSymbolForDataset(datasetSource)} · {timeframe.toUpperCase()}
                </span>
                <span className="text-[#84ceff] font-semibold hidden sm:inline truncate max-w-[160px]">
                  · {activeStratMeta.shortLabel}
                </span>

                {/* Inline Timeframe Switcher directly on the Chart Header */}
                <div
                  className="flex items-center gap-0.5 bg-[#070a11] p-0.5 rounded-md border border-[#1b2434] overflow-x-auto no-scrollbar flex-1 sm:flex-none min-w-0"
                  role="group"
                  aria-label="Chart timeframe switcher"
                >
                  {EXEC_TIMEFRAMES.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => handleSelectTimeframe(tf)}
                      className={`min-h-[30px] sm:min-h-[26px] px-2 py-0.5 rounded text-[11px] font-mono-num font-bold transition-colors cursor-pointer whitespace-nowrap uppercase shrink-0 ${
                        timeframe === tf
                          ? 'bg-[#5d94e8] text-[#05080e]'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between sm:justify-end gap-1.5 text-[11px] font-mono-num tabular-nums w-full sm:w-auto">
                {drawTool !== 'cursor' && (
                  <button
                    type="button"
                    onClick={() => setDrawTool('cursor')}
                    className="px-2 py-1 rounded bg-[#5d94e8]/20 border border-[#5d94e8] text-[#84ceff] font-sans font-semibold cursor-pointer"
                  >
                    Done Drawing ({drawings.length})
                  </button>
                )}
                {guideTrade && selectedTrade && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTradeId(null);
                      setTradeChartWindow(null);
                    }}
                    className="px-2 py-1 rounded bg-[#5d94e8]/15 text-[#84ceff] cursor-pointer"
                  >
                    Clear Guide
                  </button>
                )}

                {/* Unified TradingView Layers Dropdown */}
                <div ref={layersPopoverRef} className="relative">
                  <button
                    type="button"
                    aria-expanded={layersPopoverOpen}
                    aria-label="Toggle chart layers menu"
                    onClick={() => setLayersPopoverOpen((o) => !o)}
                    className={`min-h-[32px] px-2.5 rounded-md border inline-flex items-center gap-1.5 cursor-pointer font-sans font-semibold transition-colors ${
                      layersPopoverOpen
                        ? 'bg-[#5d94e8]/20 border-[#5d94e8] text-[#84ceff]'
                        : 'bg-[#070a11] border-[#2a3547] text-slate-200 hover:border-[#5d94e8]'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5 text-[#84ceff]" />
                    <span>
                      Layers ({activeLayersCount}/{totalLayersCount})
                    </span>
                    <ChevronDown className="w-3 h-3 text-slate-400" />
                  </button>

                  {layersPopoverOpen && (
                    <>
                      <div
                        className="sm:hidden fixed inset-0 z-[65] bg-black/60 backdrop-blur-[1px]"
                        onClick={() => setLayersPopoverOpen(false)}
                        aria-hidden="true"
                      />
                      <div className="fixed sm:absolute inset-x-3 bottom-[64px] sm:inset-auto sm:right-0 sm:top-[38px] sm:bottom-auto z-[70] sm:w-64 max-h-[72vh] sm:max-h-none overflow-y-auto sm:overflow-visible bg-[#0b0f18] border border-[#2a3547] rounded-xl sm:rounded-lg p-3 sm:p-2 shadow-2xl flex flex-col gap-1 text-xs sm:text-[11px] font-sans">
                        <div className="flex items-center justify-between px-1 pb-2 sm:pb-1.5 mb-0.5 border-b border-[#1b2434]">
                          <span className="font-bold uppercase tracking-wider text-[10px] text-slate-400">
                            Chart Overlays &amp; Panes
                          </span>
                          <div className="flex items-center gap-2 sm:gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSettings((prev) => ({
                                ...prev,
                                showVP: true,
                                showZones: true,
                                showPD: true,
                                showON: true,
                              }));
                              setShowBiasEma(true);
                              setShowSignals(true);
                              setShowEquityPane(true);
                              setHiddenPinePlots({});
                            }}
                            className="text-[10px] font-semibold text-[#84ceff] hover:underline cursor-pointer"
                          >
                            All On
                          </button>
                          <span className="text-slate-600">·</span>
                          <button
                            type="button"
                            onClick={() => {
                              setSettings((prev) => ({
                                ...prev,
                                showVP: false,
                                showZones: false,
                                showPD: false,
                                showON: false,
                              }));
                              setShowBiasEma(false);
                              setShowSignals(false);
                              if (runResult.pinePlots?.length) {
                                const nextHidden: Record<string, boolean> = {};
                                for (const p of runResult.pinePlots) {
                                  nextHidden[p.id || p.title] = true;
                                }
                                setHiddenPinePlots(nextHidden);
                              }
                            }}
                            className="text-[10px] font-semibold text-[#e5404a] hover:underline cursor-pointer"
                          >
                            Hide Overlays
                          </button>
                          <button
                            type="button"
                            onClick={() => setLayersPopoverOpen(false)}
                            aria-label="Close chart layers menu"
                            className="sm:hidden p-1 rounded text-slate-400 hover:text-slate-100 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {(
                        [
                          {
                            label: 'Volume Profile',
                            active: settings.showVP,
                            toggle: () => updateSetting('showVP', !settings.showVP),
                          },
                          {
                            label: 'S/D Zones',
                            active: settings.showZones,
                            toggle: () => updateSetting('showZones', !settings.showZones),
                          },
                          {
                            label: 'PDH / PDL Levels',
                            active: settings.showPD,
                            toggle: () => updateSetting('showPD', !settings.showPD),
                          },
                          {
                            label: 'ONH / ONL Levels',
                            active: settings.showON,
                            toggle: () => updateSetting('showON', !settings.showON),
                          },
                          ...(settings.useTrend
                            ? [
                                {
                                  label: `HTF Bias EMA(${settings.htfEmaLen})`,
                                  active: showBiasEma,
                                  toggle: () => setShowBiasEma((v) => !v),
                                },
                              ]
                            : []),
                          {
                            label: 'Trade Signals',
                            active: showSignals,
                            toggle: () => setShowSignals((v) => !v),
                          },
                          {
                            label: 'Status HUD Card',
                            active: showChartHud,
                            toggle: toggleChartHud,
                          },
                          {
                            label: 'Equity & Drawdown Pane',
                            active: showEquityPane,
                            toggle: () => setShowEquityPane((v) => !v),
                          },
                        ] as Array<{ label: string; active: boolean; toggle: () => void }>
                      ).map((layer) => (
                        <button
                          key={layer.label}
                          type="button"
                          onClick={layer.toggle}
                          className={`w-full min-h-[40px] sm:min-h-0 px-2.5 sm:px-2 py-2 sm:py-1.5 rounded flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                            layer.active
                              ? 'bg-[#5d94e8]/12 text-slate-100'
                              : 'text-slate-500 hover:bg-[#10151f] hover:text-slate-300'
                          }`}
                        >
                          <span>{layer.label}</span>
                          {layer.active ? (
                            <Eye className="w-3.5 h-3.5 text-[#84ceff]" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                          )}
                        </button>
                      ))}

                      {runResult.pinePlots && runResult.pinePlots.length > 0 && (
                        <div className="border-t border-[#1b2434] mt-1 pt-1 space-y-0.5">
                          <div className="px-1.5 text-[10px] font-bold uppercase text-slate-500">
                            Pine Script Plots
                          </div>
                          {runResult.pinePlots.slice(0, 6).map((p) => {
                            const plotKey = p.id || p.title;
                            const hidden = Boolean(hiddenPinePlots[plotKey]);
                            return (
                              <button
                                key={plotKey}
                                type="button"
                                onClick={() =>
                                  setHiddenPinePlots((prev) => ({
                                    ...prev,
                                    [plotKey]: !prev[plotKey],
                                  }))
                                }
                                className={`w-full min-h-[38px] sm:min-h-0 px-2.5 sm:px-2 py-1.5 sm:py-1 rounded flex items-center justify-between gap-2 text-left cursor-pointer ${
                                  !hidden
                                    ? 'bg-[#5d94e8]/12 text-slate-100'
                                    : 'text-slate-500 hover:bg-[#10151f]'
                                }`}
                              >
                                <span style={{ color: hidden ? undefined : p.color || '#84ceff' }}>
                                  {p.title}
                                </span>
                                {!hidden ? (
                                  <Eye className="w-3.5 h-3.5 text-[#84ceff]" />
                                ) : (
                                  <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      </div>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1.5">

                <button
                  type="button"
                  onClick={() => zoomChart(0.75)}
                  aria-label="Zoom in chart"
                  className="min-w-[32px] min-h-[32px] rounded-md bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] cursor-pointer"
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={() => zoomChart(1.35)}
                  aria-label="Zoom out chart"
                  className="min-w-[32px] min-h-[32px] rounded-md bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] cursor-pointer"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={fitChart}
                  className="min-h-[32px] px-2 rounded-md bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] cursor-pointer"
                >
                  Fit
                </button>
                <button
                  type="button"
                  onClick={() => setIsFullscreen((f) => !f)}
                  aria-label={isFullscreen ? 'Back to normal screen' : 'Fullscreen chart'}
                  className="min-h-[32px] px-2.5 rounded-md bg-[#5d94e8] hover:bg-[#74a6f2] text-[#05080e] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                    <span className={isFullscreen ? 'inline' : 'hidden sm:inline'}>
                      {isFullscreen ? 'Normal' : 'Full'}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Mobile Status Bar */}
            <div className="sm:hidden px-3 py-2 bg-[#070a11] border-b border-[#1b2434] grid grid-cols-4 gap-2 text-[10.5px] font-mono-num tabular-nums">
              <div>
                <span className="text-slate-500 block">POC</span>
                <span className="font-bold" style={{ color: settings.colPOC }}>
                  {pocStr}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">VAH/VAL</span>
                <span className="text-slate-200 truncate block">
                  {vahStr}/{valStr}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Bias · Day</span>
                <span
                  className={`font-bold ${
                    biasLabel === 'LONG'
                      ? 'text-[#4fdf8f]'
                      : biasLabel === 'SHORT'
                      ? 'text-[#e5404a]'
                      : 'text-slate-400'
                  }`}
                >
                  {biasLabel} ({dailyState?.tradesToday ?? 0}/{settings.maxTradesPerDay})
                </span>
              </div>
              <div className="text-right">
                <span className="text-slate-500 block">
                  {dailyState?.locked ? 'LOCKED' : 'ACTIVE'}
                </span>
                <span
                  className={`font-bold ${
                    (dailyState?.dayPnL ?? 0) >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                  }`}
                >
                  {(dailyState?.dayPnL ?? 0) >= 0 ? '+' : '-'}$
                  {Math.abs(dailyState?.dayPnL ?? 0).toFixed(0)}
                </span>
              </div>
            </div>

            <div
              ref={chartStageRef}
              className={`relative w-full bg-[#070a11] ${
                isFullscreen ? 'flex-1 min-h-0' : 'h-[310px] sm:h-[450px]'
              }`}
            >
              {isFullscreen && (
                <button
                  type="button"
                  onClick={() => setIsFullscreen(false)}
                  aria-label="Exit fullscreen and return to normal screen"
                  className="absolute top-2.5 left-2.5 z-40 min-h-[34px] px-3 py-1.5 rounded-lg bg-[#0b0f18]/92 border border-[#5d94e8] text-[#84ceff] hover:bg-[#5d94e8] hover:text-[#05080e] text-xs font-bold inline-flex items-center gap-1.5 shadow-xl cursor-pointer"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Normal Screen</span>
                </button>
              )}
              <div ref={chartBoxRef} className="absolute inset-0" />
              <canvas
                ref={overlayCanvasRef}
                className="absolute inset-0 pointer-events-none z-10"
              />
              <canvas
                ref={drawCanvasRef}
                onMouseDown={(e) => {
                  if (drawTool !== 'cursor') {
                    const { x, y } = getDrawXY(e.clientX, e.clientY, false);
                    handleDrawStart(x, y, false);
                  }
                }}
                onMouseMove={(e) => {
                  if (dragActionRef.current || pendingDrawRef.current) {
                    const { x, y } = getDrawXY(e.clientX, e.clientY, false);
                    handleDrawMove(x, y, false);
                  }
                }}
                onMouseUp={(e) => {
                  if (dragActionRef.current || pendingDrawRef.current) {
                    const { x, y } = getDrawXY(e.clientX, e.clientY, false);
                    handleDrawEnd(x, y);
                  }
                }}
                onTouchStart={(e) => {
                  if (drawTool !== 'cursor' && e.touches[0]) {
                    const { x, y } = getDrawXY(e.touches[0].clientX, e.touches[0].clientY, true);
                    handleDrawStart(x, y, true);
                  }
                }}
                onTouchMove={(e) => {
                  if (
                    drawTool !== 'cursor' &&
                    (dragActionRef.current || pendingDrawRef.current) &&
                    e.touches[0]
                  ) {
                    const { x, y } = getDrawXY(e.touches[0].clientX, e.touches[0].clientY, true);
                    handleDrawMove(x, y, true);
                  }
                }}
                onTouchEnd={(e) => {
                  if (drawTool !== 'cursor' && e.changedTouches[0]) {
                    const { x, y } = getDrawXY(
                      e.changedTouches[0].clientX,
                      e.changedTouches[0].clientY,
                      true
                    );
                    handleDrawEnd(x, y);
                  }
                }}
                className={`absolute inset-0 z-20 touch-none ${
                  drawTool !== 'cursor'
                    ? 'pointer-events-auto cursor-crosshair'
                    : 'pointer-events-none'
                }`}
              />

              {/* Interactive Floating Trade Ticket Popover (Click trade row or chart bar marker) */}
              {selectedTrade && (
                <div
                  className={`absolute top-2 left-2 sm:top-2.5 sm:left-2.5 z-30 bg-[#0b0f18]/95 backdrop-blur-xs border border-[#2a3547] rounded-lg px-2.5 sm:px-3 py-2 sm:py-2.5 text-[11px] w-[calc(100%-70px)] max-w-[265px] sm:w-[270px] shadow-2xl ${
                    drawTool !== 'cursor' ? 'pointer-events-none opacity-60' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-[#1b2434]">
                    <div className="flex items-center gap-1.5 font-mono-num">
                      <span className="text-slate-400 font-bold">#{selectedTrade.id}</span>
                      <span
                        className={`font-extrabold ${
                          selectedTrade.side === 'LONG' ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                        }`}
                      >
                        {selectedTrade.side}
                      </span>
                      <span className="text-slate-300">{selectedTrade.qty}L</span>
                      {selectedTrade.gapFill && (
                        <span className="px-1 py-0.5 rounded bg-[#dd9138]/15 border border-[#dd9138]/45 text-[#dd9138] text-[9px] font-bold">
                          GAP SL
                        </span>
                      )}
                      {selectedTrade.exitReason === 'FRIDAY_FLAT' && (
                        <span className="px-1 py-0.5 rounded bg-[#5d94e8]/15 border border-[#5d94e8]/45 text-[#84ceff] text-[9px] font-bold">
                          FRI FLAT
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTradeId(null);
                        setTradeChartWindow(null);
                      }}
                      aria-label="Close trade ticket"
                      className="text-slate-400 hover:text-slate-100 p-0.5 rounded hover:bg-[#1b2434] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono-num tabular-nums">
                    <span className="font-sans text-slate-400">Net P&amp;L</span>
                    <span
                      className={`text-right font-bold ${
                        selectedTrade.netPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                      }`}
                    >
                      {selectedTrade.netPnL >= 0 ? '+' : '-'}$
                      {Math.abs(selectedTrade.netPnL).toFixed(2)} (
                      {selectedTrade.rMultiple >= 0 ? '+' : ''}
                      {selectedTrade.rMultiple.toFixed(2)}R)
                    </span>

                    <span className="font-sans text-slate-400">Entry / Exit</span>
                    <span className="text-right text-slate-200">
                      {selectedTrade.entryPrice.toFixed(2)} → {selectedTrade.exitPrice.toFixed(2)}
                    </span>

                    <span className="font-sans text-slate-400">SL / TP</span>
                    <span className="text-right text-slate-300">
                      {selectedTrade.stopPrice.toFixed(2)} / {selectedTrade.targetPrice.toFixed(2)}
                    </span>

                    <span className="font-sans text-slate-400">MAE / MFE</span>
                    <span className="text-right">
                      <span className="text-[#e5404a]">
                        -{selectedTrade.maeR !== undefined ? selectedTrade.maeR.toFixed(2) : '0.00'}R
                      </span>{' '}
                      /{' '}
                      <span className="text-[#4fdf8f]">
                        +{selectedTrade.mfeR !== undefined ? selectedTrade.mfeR.toFixed(2) : '0.00'}R
                      </span>
                    </span>

                    <span className="font-sans text-slate-400">Swap / Spread</span>
                    <span className="text-right text-[#dd9138]">
                      -${(selectedTrade.swapPaid ?? 0).toFixed(2)} / -$
                      {(selectedTrade.spreadCost ?? 0).toFixed(2)}
                    </span>

                    <span className="font-sans text-slate-400">Exit</span>
                    <span className="text-right font-sans text-slate-200 truncate">
                      {selectedTrade.exitReason}
                    </span>
                  </div>
                </div>
              )}

              {/* Desktop Status Table */}
              {showChartHud && (
                <div
                  className={`hidden sm:block absolute top-2.5 right-[76px] z-30 bg-[#0b0f18]/92 backdrop-blur-xs border border-[#2a3547] rounded-lg px-3 py-2 text-[11px] min-w-[192px] shadow-xl ${
                    drawTool !== 'cursor' ? 'pointer-events-none opacity-60' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 pb-1 mb-1 border-b border-[#1b2434]">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Status
                    </span>
                    <button
                      type="button"
                      onClick={toggleChartHud}
                      aria-label="Hide status overlay"
                      title="Hide status overlay"
                      className="text-slate-400 hover:text-slate-100 p-0.5 rounded hover:bg-[#1b2434] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono-num tabular-nums">
                    <span className="font-sans text-slate-400">POC</span>
                    <span className="text-right font-semibold" style={{ color: settings.colPOC }}>
                      {pocStr}
                    </span>

                    <span className="font-sans text-slate-400">VAH</span>
                    <span className="text-right" style={{ color: settings.colVA }}>
                      {vahStr}
                    </span>

                    <span className="font-sans text-slate-400">VAL</span>
                    <span className="text-right" style={{ color: settings.colVA }}>
                      {valStr}
                    </span>

                    <span className="font-sans text-slate-400">Bias</span>
                    <span
                      className={`text-right font-bold ${
                        biasLabel === 'LONG'
                          ? 'text-[#4fdf8f]'
                          : biasLabel === 'SHORT'
                          ? 'text-[#e5404a]'
                          : 'text-slate-400'
                      }`}
                    >
                      {biasLabel}
                    </span>

                    <span className="font-sans text-slate-400">Trades today</span>
                    <span className="text-right text-slate-100">
                      {liveTrading
                        ? `${liveTrading.tradesToday}/${settings.maxTradesPerDay}`
                        : `${dailyState?.tradesToday ?? 0}/${settings.maxTradesPerDay}`}
                    </span>

                    <span className="font-sans text-slate-400">Day P&amp;L</span>
                    <span
                      className={`text-right font-semibold ${
                        (dailyState?.dayPnL ?? 0) >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                      }`}
                    >
                      {(dailyState?.dayPnL ?? 0) >= 0 ? '+' : '-'}$
                      {Math.abs(dailyState?.dayPnL ?? 0).toFixed(2)}
                    </span>

                    <span className="font-sans text-slate-400">State</span>
                    <span
                      className={`text-right font-bold ${
                        (liveTrading ? liveTrading.locked : dailyState?.locked)
                          ? 'text-[#e5404a]'
                          : 'text-[#4fdf8f]'
                      }`}
                    >
                      {(liveTrading ? liveTrading.locked : dailyState?.locked) ? 'LOCKED' : 'ACTIVE'}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Docked Equity & Underwater Drawdown (%) Sub-Pane */}
            {showEquityPane && !isFullscreen && (
              <div className="border-t border-[#1b2434] bg-[#070a11]">
                <div className="px-2.5 sm:px-3 py-1 bg-[#0b0f18] border-b border-[#1b2434] flex items-center justify-between gap-2 text-[11px] font-mono-num tabular-nums">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
                    <span className="font-sans font-bold text-slate-300">
                      <span className="sm:hidden">Equity &amp; DD (%)</span>
                      <span className="hidden sm:inline">
                        {isShowingLiveSession
                          ? 'Live Equity & Drawdown (%)'
                          : 'Equity & Underwater Drawdown (%)'}
                      </span>
                    </span>
                    <span className={summary.netPnL >= 0 ? 'text-[#4fdf8f] font-bold' : 'text-[#e5404a] font-bold'}>
                      ${summary.finalEquity.toLocaleString(undefined, { maximumFractionDigits: 0 })} (
                      {summary.returnPct >= 0 ? '+' : ''}
                      {summary.returnPct.toFixed(1)}%)
                    </span>
                    <span className="text-[#e5404a] font-semibold">
                      DD -{summary.maxDrawdownPct.toFixed(2)}%
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowEquityPane(false)}
                    aria-label="Hide equity drawdown pane"
                    className="text-slate-400 hover:text-slate-100 p-1 rounded hover:bg-[#1b2434] cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div ref={eqChartBoxRef} className="w-full h-[112px] sm:h-[136px]" />
              </div>
            )}

            {/* Terminal Replay Toolbar */}
            <div className="px-3 sm:px-3.5 py-2.5 bg-[#10151f] border-t border-[#1b2434] flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num tabular-nums text-slate-400">
                <span className="text-[#84ceff] font-semibold">
                  {inspectIdx >= 0 && executionBars[inspectIdx]
                    ? `${formatNYTimestamp(executionBars[inspectIdx].time, settings.timezone)} NY`
                    : 'Ready'}
                </span>
                <div className="flex items-center gap-2">
                  <span>
                    Zones {activeBarState?.zones.length ?? 0}/{settings.maxZones}
                  </span>
                  <span aria-hidden="true">/</span>
                  <span>
                    Bar {(inspectIdx + 1).toLocaleString()} /{' '}
                    {executionBars.length.toLocaleString()} ({progressPct.toFixed(1)}%)
                  </span>
                </div>
              </div>

              <input
                type="range"
                aria-label="Inspect historical bar"
                min={warmupIdx}
                max={Math.max(0, executionBars.length - 1)}
                value={Math.max(warmupIdx, inspectIdx)}
                disabled={Boolean(liveTrading?.active)}
                onChange={(e) => {
                  setIsPlaying(false);
                  setSelectedTradeId(null);
                  const val = Number(e.target.value);
                  setInspectIdxOverride(val >= executionBars.length - 1 ? null : val);
                }}
                className="w-full h-1.5 bg-[#1b2434] accent-[#5d94e8] rounded-sm cursor-pointer disabled:opacity-40"
              />

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="grid grid-cols-4 sm:flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={Boolean(liveTrading?.active)}
                    onClick={handleResetPlayer}
                    title="Reset player to warmup bar"
                    aria-label="Reset VP player"
                    className="min-h-[40px] sm:min-h-[32px] sm:px-2.5 rounded-md border border-[#2a3547] bg-[#070a11] hover:border-[#5d94e8] text-slate-200 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(liveTrading?.active)}
                    onClick={() => handleStepPlayer(1)}
                    title="Step forward 1 bar"
                    aria-label="Step forward 1 bar"
                    className="min-h-[40px] sm:min-h-[32px] sm:px-2.5 rounded-md border border-[#2a3547] bg-[#070a11] hover:border-[#5d94e8] text-slate-100 flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <StepForward className="w-3.5 h-3.5" />
                    <span className="font-mono-num text-[11px] font-bold">1</span>
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(liveTrading?.active)}
                    onClick={handleTogglePlay}
                    title={isPlaying ? 'Pause replay' : 'Play replay'}
                    aria-label={isPlaying ? 'Pause bar player' : 'Play bar player'}
                    className={`min-h-[40px] sm:min-h-[32px] sm:px-3.5 rounded-md border flex items-center justify-center gap-1.5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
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
                    disabled={Boolean(liveTrading?.active)}
                    onClick={() => handleStepPlayer(10)}
                    title="Step forward 10 bars"
                    aria-label="Step forward 10 bars"
                    className="min-h-[40px] sm:min-h-[32px] sm:px-2.5 rounded-md border border-[#2a3547] bg-[#070a11] hover:border-[#5d94e8] text-slate-100 flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    <FastForward className="w-3.5 h-3.5" />
                    <span className="font-mono-num text-[11px] font-bold">10</span>
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <div
                    className="grid grid-cols-4 sm:flex items-center gap-1 bg-[#070a11] p-1 rounded-md border border-[#1b2434]"
                    role="group"
                    aria-label="VP playback speed"
                  >
                    {PLAYER_SPEEDS.map((sp, idx) => (
                      <button
                        key={sp.label}
                        type="button"
                        onClick={() => setPlayerSpeedIdx(idx)}
                        className={`min-h-[34px] sm:min-h-[26px] px-2 py-0.5 rounded text-[11px] font-mono-num font-bold transition-colors cursor-pointer whitespace-nowrap ${
                          playerSpeedIdx === idx
                            ? 'bg-[#5d94e8] text-[#05080e]'
                            : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        {sp.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={loadingData || executionBars.length === 0 || loadingFullBacktest}
                    onClick={handleRunBacktest}
                    className="w-full sm:w-auto min-h-[40px] sm:min-h-[32px] px-3 rounded-md border border-[#5d94e8]/60 bg-[#5d94e8]/18 text-[#84ceff] hover:bg-[#5d94e8] hover:text-[#05080e] disabled:opacity-45 flex items-center justify-center gap-1.5 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Zap className="w-3.5 h-3.5 fill-current" />
                    <span>{loadingFullBacktest ? 'Running...' : 'Run Backtest'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Settings Panel (4 cols) — Clean Essentials + Collapsible Advanced Parameters */}
        <div className="xl:col-span-4 bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col">
          <div className="px-3.5 py-2.5 bg-[#10151f] border-b border-[#1b2434] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#84ceff]" />
              <h2 className="font-display text-sm font-bold text-slate-100">
                Strategy Settings
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                const feedMeta = LIVE_DATASET_META[datasetSource] ?? HIST_DATASET_META[datasetSource];
                setSettings({
                  ...DEFAULT_VP_ZONES_SETTINGS,
                  ...(feedMeta
                    ? {
                        pointValue: feedMeta.pointValue,
                        tickSize: feedMeta.tickSize,
                        allowFractionalQty: feedMeta.fractional,
                        fixedLots: feedMeta.fractional ? 0.1 : DEFAULT_VP_ZONES_SETTINGS.fixedLots,
                      }
                    : {}),
                });
                setStrategyParams({ ...DEFAULT_VP_STRATEGY_PARAMS });
              }}
              className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#070a11] border border-[#2a3547] text-slate-300 hover:border-[#5d94e8] hover:text-[#84ceff] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Defaults
            </button>
          </div>

          {/* Core Trade Essentials Always Visible */}
          <div className="p-3.5 border-b border-[#1b2434] grid grid-cols-2 gap-2.5 text-xs">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Reward : Risk</span>
              <input
                type="number"
                min={0.5}
                step={0.25}
                value={settings.rr}
                onChange={(e) =>
                  updateSetting('rr', Math.max(0.5, Number(e.target.value) || 2))
                }
                className="min-h-[38px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1 font-mono-num font-bold text-slate-100 outline-none focus:border-[#5d94e8]"
              />
            </label>

            {selectedStrategy === 'vp_zones' ? (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">Min Confluence Score</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={settings.minScore}
                  onChange={(e) =>
                    updateSetting('minScore', Math.max(1, Number(e.target.value) || 3))
                  }
                  className="min-h-[38px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1 font-mono-num font-bold text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
            ) : selectedStrategy === 'ict' ? (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">ICT Liquidity Lookback</span>
                <input
                  type="number"
                  min={8}
                  max={120}
                  value={strategyParams.ictLookback}
                  onChange={(e) =>
                    updateStratParam('ictLookback', Math.max(8, Number(e.target.value) || 24))
                  }
                  className="min-h-[38px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1 font-mono-num font-bold text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
            ) : selectedStrategy === 'crt' ? (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">CRT Range Bars</span>
                <input
                  type="number"
                  min={6}
                  max={120}
                  value={strategyParams.crtBars}
                  onChange={(e) =>
                    updateStratParam('crtBars', Math.max(6, Number(e.target.value) || 24))
                  }
                  className="min-h-[38px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1 font-mono-num font-bold text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
            ) : selectedStrategy === 'sr' ? (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">S&amp;R Pivot Window</span>
                <input
                  type="number"
                  min={3}
                  max={30}
                  value={strategyParams.srPivot}
                  onChange={(e) =>
                    updateStratParam('srPivot', Math.max(3, Number(e.target.value) || 7))
                  }
                  className="min-h-[38px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1 font-mono-num font-bold text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
            ) : isPineStrategyId(selectedStrategy) ? (
              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">Pine Script</span>
                <button
                  type="button"
                  onClick={() => {
                    setEditingPineId(activePineScript ? activePineScript.id : null);
                    setPineModalOpen(true);
                  }}
                  className="min-h-[38px] bg-[#070a11] border border-[#2a3547] hover:border-[#5d94e8] rounded-lg px-2.5 py-1 text-xs font-semibold text-[#84ceff] cursor-pointer truncate"
                >
                  Edit Pine Code
                </button>
              </div>
            ) : selectedStrategy === 'gold_sweep_delta' ? (
              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">FTM 5K Bot Rules</span>
                <button
                  type="button"
                  onClick={applyFtm5kGoldPreset}
                  className="min-h-[38px] bg-[#dd9138]/15 border border-[#dd9138]/55 hover:bg-[#dd9138]/25 rounded-lg px-2.5 py-1 text-[11px] font-bold text-[#f3b768] cursor-pointer truncate text-left"
                >
                  Apply FTM 5K ($25 Risk · $40 Float)
                </button>
              </div>
            ) : isGoldPart1StrategyId(selectedStrategy) ? (
              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">Quant Engine Profile</span>
                <div className="min-h-[38px] flex items-center bg-[#070a11] border border-[#dd9138]/35 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#f3b768] truncate">
                  {selectedStrategy === 'gold_asian_sweep'
                    ? '00-07 UTC Range · Sweep Judas'
                    : selectedStrategy === 'gold_trend_breakout'
                    ? 'Donchian + ADX · 3x ATR Trail'
                    : selectedStrategy === 'gold_vol_pullback'
                    ? 'ATR Expansion · 1-3 Bar PB'
                    : '22-07 UTC Drift · VWAP Guard'}
                </div>
              </div>
            ) : (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">MSS Swing Lookback</span>
                <input
                  type="number"
                  min={8}
                  max={100}
                  value={strategyParams.mssLookback}
                  onChange={(e) =>
                    updateStratParam('mssLookback', Math.max(8, Number(e.target.value) || 18))
                  }
                  className="min-h-[38px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1 font-mono-num font-bold text-slate-100 outline-none focus:border-[#5d94e8]"
                />
              </label>
            )}

            <label className="flex items-center gap-2 text-slate-200 cursor-pointer min-h-[36px] bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5">
              <input
                type="checkbox"
                checked={settings.beR > 0}
                onChange={(e) => updateSetting('beR', e.target.checked ? 1.0 : 0)}
                className="accent-[#5d94e8]"
              />
              <span>BE Stop @ 1R</span>
            </label>
            <label className="flex items-center gap-2 text-slate-200 cursor-pointer min-h-[36px] bg-[#070a11] border border-[#1b2434] rounded-lg px-2.5">
              <input
                type="checkbox"
                checked={settings.useTrend}
                onChange={(e) => updateSetting('useTrend', e.target.checked)}
                className="accent-[#5d94e8]"
              />
              <span>HTF Bias Filter</span>
            </label>

            <button
              type="button"
              onClick={() => setShowAdvancedParams((v) => !v)}
              aria-expanded={showAdvancedParams}
              className="col-span-2 min-h-[36px] rounded-lg border border-[#2a3547] bg-[#070a11] text-[11px] font-semibold text-slate-300 hover:border-[#5d94e8] hover:text-[#84ceff] transition-colors cursor-pointer"
            >
              {showAdvancedParams
                ? 'Hide Advanced Parameters'
                : 'Advanced Parameters (Strategy, VP, Session)'}
            </button>
          </div>

          {showAdvancedParams && (
            <>
              <div className="p-2 bg-[#070a11] border-b border-[#1b2434] grid grid-cols-3 gap-1">
                {(
                  [
                    ['vp_levels', 'VP & Levels'],
                    ['zones_entry', 'Strategy & Zones'],
                    ['risk_session', 'Risk & Session'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setSettingsTab(k)}
                    className={`min-h-[34px] py-1.5 px-2 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                      settingsTab === k
                        ? 'bg-[#5d94e8] text-[#05080e] font-bold'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="p-3.5 space-y-4 max-h-[420px] overflow-y-auto text-xs">
                {settingsTab === 'vp_levels' && (
                  <>
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#84ceff]">
                        1. Volume Profile (Left Side)
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex items-center gap-2 text-slate-200 cursor-pointer min-h-[32px]">
                          <input
                            type="checkbox"
                            checked={settings.showVP}
                            onChange={(e) => updateSetting('showVP', e.target.checked)}
                            className="accent-[#5d94e8]"
                          />
                          <span>Show Profile</span>
                        </label>
                        <label className="flex items-center gap-2 text-slate-200 cursor-pointer min-h-[32px]">
                          <input
                            type="checkbox"
                            checked={settings.anchorLeft}
                            onChange={(e) => updateSetting('anchorLeft', e.target.checked)}
                            className="accent-[#5d94e8]"
                          />
                          <span>Anchor Left</span>
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Lookback Bars</span>
                          <input
                            type="number"
                            min={50}
                            max={900}
                            value={settings.vpLen}
                            onChange={(e) =>
                              updateSetting('vpLen', Math.max(50, Number(e.target.value) || 300))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Rows</span>
                          <input
                            type="number"
                            min={10}
                            max={80}
                            value={settings.vpRows}
                            onChange={(e) =>
                              updateSetting('vpRows', Math.max(10, Number(e.target.value) || 32))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Value Area (%)</span>
                          <input
                            type="number"
                            min={50}
                            max={95}
                            step={1}
                            value={settings.vaPct}
                            onChange={(e) =>
                              updateSetting(
                                'vaPct',
                                Math.min(95, Math.max(50, Number(e.target.value) || 70))
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Width (bars)</span>
                          <input
                            type="number"
                            min={10}
                            max={150}
                            value={settings.vpWidth}
                            onChange={(e) =>
                              updateSetting('vpWidth', Math.max(10, Number(e.target.value) || 40))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1 col-span-2">
                          <span className="text-[11px] text-slate-400">Recalc Every N Bars</span>
                          <input
                            type="number"
                            min={1}
                            max={20}
                            value={settings.vpRecalc}
                            onChange={(e) =>
                              updateSetting('vpRecalc', Math.max(1, Number(e.target.value) || 3))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-[#1b2434]">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#84ceff]">
                        2. Key Levels
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex items-center gap-2 text-slate-200 cursor-pointer min-h-[32px]">
                          <input
                            type="checkbox"
                            checked={settings.showPD}
                            onChange={(e) => updateSetting('showPD', e.target.checked)}
                            className="accent-[#5d94e8]"
                          />
                          <span>Show PDH / PDL</span>
                        </label>
                        <label className="flex items-center gap-2 text-slate-200 cursor-pointer min-h-[32px]">
                          <input
                            type="checkbox"
                            checked={settings.showON}
                            onChange={(e) => updateSetting('showON', e.target.checked)}
                            className="accent-[#5d94e8]"
                          />
                          <span>Show ONH / ONL</span>
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Timezone</span>
                          <input
                            type="text"
                            value={settings.timezone}
                            onChange={(e) =>
                              updateSetting('timezone', e.target.value || 'America/New_York')
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Overnight Session</span>
                          <input
                            type="text"
                            value={settings.onSession}
                            onChange={(e) => updateSetting('onSession', e.target.value)}
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                      </div>
                    </div>
                  </>
                )}

                {settingsTab === 'zones_entry' && (
                  <>
                    {selectedStrategy !== 'vp_zones' && (
                      <div className="space-y-2 pb-2 border-b border-[#1b2434]">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#4fdf8f]">
                          Core Strategy Tuning ({activeStratMeta.shortLabel})
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="flex items-center gap-2 text-slate-200 cursor-pointer min-h-[32px]">
                            <input
                              type="checkbox"
                              checked={strategyParams.atrRegimeGuard}
                              onChange={(e) =>
                                updateStratParam('atrRegimeGuard', e.target.checked)
                              }
                              className="accent-[#5d94e8]"
                            />
                            <span>ATR Volatility Guard</span>
                          </label>
                          <label className="flex items-center gap-2 text-slate-200 cursor-pointer min-h-[32px]">
                            <input
                              type="checkbox"
                              checked={strategyParams.ictKillzone}
                              onChange={(e) => updateStratParam('ictKillzone', e.target.checked)}
                              className="accent-[#5d94e8]"
                            />
                            <span>ICT Killzone Gate</span>
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] text-slate-400">MSS Confirm Bars</span>
                            <input
                              type="number"
                              min={3}
                              max={30}
                              value={strategyParams.mssConfirmBars}
                              onChange={(e) =>
                                updateStratParam(
                                  'mssConfirmBars',
                                  Math.max(3, Number(e.target.value) || 8)
                                )
                              }
                              className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] text-slate-400">CRT Mode</span>
                            <select
                              value={strategyParams.crtMode}
                              onChange={(e) =>
                                updateStratParam('crtMode', e.target.value as 'htf' | 'bars')
                              }
                              className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 text-slate-100 outline-none focus:border-[#5d94e8]"
                            >
                              <option value="htf">HTF Candle</option>
                              <option value="bars">Fixed Bars</option>
                            </select>
                          </label>
                          <label className="flex flex-col gap-1 col-span-2">
                            <span className="text-[11px] text-slate-400">S&amp;R Tolerance %</span>
                            <input
                              type="number"
                              min={0.02}
                              step={0.02}
                              value={strategyParams.srTol}
                              onChange={(e) =>
                                updateStratParam(
                                  'srTol',
                                  Math.max(0.02, Number(e.target.value) || 0.18)
                                )
                              }
                              className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                            />
                          </label>
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#84ceff]">
                        3. Volume-Cluster Zones
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex items-center gap-2 text-slate-200 col-span-2 cursor-pointer min-h-[32px]">
                          <input
                            type="checkbox"
                            checked={settings.showZones}
                            onChange={(e) => updateSetting('showZones', e.target.checked)}
                            className="accent-[#5d94e8]"
                          />
                          <span>Show Zones</span>
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Volume Avg Length</span>
                          <input
                            type="number"
                            min={10}
                            value={settings.volLen}
                            onChange={(e) =>
                              updateSetting('volLen', Math.max(10, Number(e.target.value) || 50))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Spike = Avg + N×SD</span>
                          <input
                            type="number"
                            min={0.5}
                            step={0.25}
                            value={settings.volMult}
                            onChange={(e) =>
                              updateSetting('volMult', Math.max(0.5, Number(e.target.value) || 2))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Max Active Zones</span>
                          <input
                            type="number"
                            min={1}
                            max={30}
                            value={settings.maxZones}
                            onChange={(e) =>
                              updateSetting('maxZones', Math.max(1, Number(e.target.value) || 10))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Max Age (bars)</span>
                          <input
                            type="number"
                            min={50}
                            value={settings.zoneLife}
                            onChange={(e) =>
                              updateSetting(
                                'zoneLife',
                                Math.max(50, Number(e.target.value) || 600)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-[#1b2434]">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#84ceff]">
                        4. Entry Confluence &amp; Bias
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Level Band (ATR)</span>
                          <input
                            type="number"
                            min={0.02}
                            step={0.01}
                            value={settings.tolATR}
                            onChange={(e) =>
                              updateSetting(
                                'tolATR',
                                Math.max(0.02, Number(e.target.value) || 0.15)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Min Wick Ratio</span>
                          <input
                            type="number"
                            min={0.05}
                            max={0.8}
                            step={0.05}
                            value={settings.wickMin}
                            onChange={(e) =>
                              updateSetting(
                                'wickMin',
                                Math.min(0.8, Math.max(0.05, Number(e.target.value) || 0.3))
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Min RVOL</span>
                          <input
                            type="number"
                            min={0.5}
                            step={0.1}
                            value={settings.rvolMin}
                            onChange={(e) =>
                              updateSetting(
                                'rvolMin',
                                Math.max(0.5, Number(e.target.value) || 1.2)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Zone Weight (pts)</span>
                          <input
                            type="number"
                            min={1}
                            max={5}
                            value={settings.zoneWeight}
                            onChange={(e) =>
                              updateSetting(
                                'zoneWeight',
                                Math.max(1, Number(e.target.value) || 2)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1 col-span-2">
                          <span className="text-[11px] text-slate-400">HTF EMA Length</span>
                          <input
                            type="number"
                            min={5}
                            max={300}
                            value={settings.htfEmaLen}
                            onChange={(e) =>
                              updateSetting(
                                'htfEmaLen',
                                Math.max(5, Number(e.target.value) || 50)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                      </div>
                    </div>
                  </>
                )}

                {settingsTab === 'risk_session' && (
                  <>
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#84ceff]">
                        5. Stops, Targets, Commission &amp; Slippage
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Stop Buffer (ATR)</span>
                          <input
                            type="number"
                            min={0}
                            step={0.05}
                            value={settings.slBufferATR}
                            onChange={(e) =>
                              updateSetting(
                                'slBufferATR',
                                Math.max(0, Number(e.target.value) || 0.25)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">BE Trigger (R, 0=off)</span>
                          <input
                            type="number"
                            min={0}
                            step={0.25}
                            value={settings.beR}
                            onChange={(e) =>
                              updateSetting('beR', Math.max(0, Number(e.target.value) || 0))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Min Stop (ATR)</span>
                          <input
                            type="number"
                            min={0.1}
                            step={0.1}
                            value={settings.minRiskATR}
                            onChange={(e) =>
                              updateSetting(
                                'minRiskATR',
                                Math.max(0.1, Number(e.target.value) || 0.4)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Max Stop (ATR)</span>
                          <input
                            type="number"
                            min={0.5}
                            step={0.1}
                            value={settings.maxRiskATR}
                            onChange={(e) =>
                              updateSetting(
                                'maxRiskATR',
                                Math.max(0.5, Number(e.target.value) || 3)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Max Size (qty)</span>
                          <input
                            type="number"
                            min={0.01}
                            step="any"
                            value={settings.maxQty}
                            onChange={(e) =>
                              updateSetting(
                                'maxQty',
                                Math.max(0.01, Number(e.target.value) || 10)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Comm ($/u/side)</span>
                          <input
                            type="number"
                            min={0}
                            step={0.01}
                            value={settings.commissionPerContract}
                            onChange={(e) =>
                              updateSetting(
                                'commissionPerContract',
                                Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Slippage (ticks)</span>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={settings.slippageTicks}
                            onChange={(e) =>
                              updateSetting(
                                'slippageTicks',
                                Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Tick Size</span>
                          <input
                            type="number"
                            min={0.0001}
                            step={0.01}
                            value={settings.tickSize}
                            onChange={(e) =>
                              updateSetting(
                                'tickSize',
                                Math.max(0.0001, Number(e.target.value) || 0.25)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex items-center gap-2 text-slate-200 col-span-2 cursor-pointer min-h-[32px] pt-1">
                          <input
                            type="checkbox"
                            checked={Boolean(settings.dynamicSpreadStress)}
                            onChange={(e) => updateSetting('dynamicSpreadStress', e.target.checked)}
                            className="accent-[#5d94e8]"
                          />
                          <span>
                            Dynamic Spread Stress (2.5× Rollover · 1.75× NY Open · 2.25× High-ATR)
                          </span>
                        </label>
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-[#1b2434]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-[#84ceff]">
                          5B. Phase A Institutional Realism
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              const feedMeta = LIVE_DATASET_META[datasetSource] ?? HIST_DATASET_META[datasetSource];
                              setSettings((prev) => ({
                                ...prev,
                                ...REALISTIC_PHASE_A_PRESET,
                                baseSpreadTicks: feedMeta?.defaultSpreadTicks ?? prev.baseSpreadTicks ?? 25,
                              }));
                            }}
                            className={`px-2 py-1 rounded-md text-[10.5px] font-semibold border cursor-pointer ${
                              settings.useSubBar1m && settings.sessionSpreadModel && settings.gapThroughStop
                                ? 'bg-[#5d94e8]/20 border-[#5d94e8] text-[#84ceff]'
                                : 'bg-[#070a11] border-[#2a3547] text-slate-300 hover:border-[#5d94e8]'
                            }`}
                          >
                            Realistic Mode
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSettings((prev) => ({
                                ...prev,
                                useSubBar1m: false,
                                sessionSpreadModel: false,
                                dynamicSpreadStress: false,
                                gapThroughStop: false,
                                overnightSwapPerLot: 0,
                                fridayFlatten: false,
                                leverage: 0,
                              }))
                            }
                            className={`px-2 py-1 rounded-md text-[10.5px] font-semibold border cursor-pointer ${
                              !settings.useSubBar1m && !settings.sessionSpreadModel && !settings.gapThroughStop
                                ? 'bg-[#5d94e8]/20 border-[#5d94e8] text-[#84ceff]'
                                : 'bg-[#070a11] border-[#2a3547] text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            Legacy Fast
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex items-center gap-2 text-slate-200 col-span-2 cursor-pointer min-h-[30px]">
                          <input
                            type="checkbox"
                            checked={Boolean(settings.useSubBar1m)}
                            onChange={(e) => updateSetting('useSubBar1m', e.target.checked)}
                            className="accent-[#5d94e8]"
                          />
                          <span>1m Bar Magnifier (Sub-Bar SL/TP/BE Sequencing)</span>
                        </label>
                        <label className="flex items-center gap-2 text-slate-200 col-span-2 cursor-pointer min-h-[30px]">
                          <input
                            type="checkbox"
                            checked={Boolean(settings.sessionSpreadModel)}
                            onChange={(e) => updateSetting('sessionSpreadModel', e.target.checked)}
                            className="accent-[#5d94e8]"
                          />
                          <span>Session Bid/Ask Spread (London/NY vs Asia &amp; 4× Rollover)</span>
                        </label>
                        <label className="flex items-center gap-2 text-slate-200 col-span-2 cursor-pointer min-h-[30px]">
                          <input
                            type="checkbox"
                            checked={Boolean(settings.gapThroughStop)}
                            onChange={(e) => updateSetting('gapThroughStop', e.target.checked)}
                            className="accent-[#5d94e8]"
                          />
                          <span>Gap-Through-SL Open Fills (Honest Slippage on Gaps)</span>
                        </label>
                        <label className="flex items-center gap-2 text-slate-200 col-span-2 cursor-pointer min-h-[30px]">
                          <input
                            type="checkbox"
                            checked={Boolean(settings.fridayFlatten)}
                            onChange={(e) => updateSetting('fridayFlatten', e.target.checked)}
                            className="accent-[#5d94e8]"
                          />
                          <span>Friday 16:45 NY Pre-Close Flatten</span>
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Base Spread (ticks)</span>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={settings.baseSpreadTicks ?? 0}
                            onChange={(e) =>
                              updateSetting('baseSpreadTicks', Math.max(0, Number(e.target.value) || 0))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Swap ($/lot · 3× Wed)</span>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={settings.overnightSwapPerLot ?? 0}
                            onChange={(e) =>
                              updateSetting(
                                'overnightSwapPerLot',
                                Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1 col-span-2">
                          <span className="text-[11px] text-slate-400">Max Leverage (0 = Unlimited)</span>
                          <input
                            type="number"
                            min={0}
                            step={10}
                            value={settings.leverage ?? 0}
                            onChange={(e) =>
                              updateSetting('leverage', Math.max(0, Number(e.target.value) || 0))
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-[#1b2434]">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#84ceff]">
                        6. Session &amp; Daily Limits
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex items-center gap-2 text-slate-200 col-span-2 cursor-pointer min-h-[32px]">
                          <input
                            type="checkbox"
                            checked={settings.useSessionFilter}
                            onChange={(e) => updateSetting('useSessionFilter', e.target.checked)}
                            className="accent-[#5d94e8]"
                          />
                          <span>Restrict to NY Sessions</span>
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Session 1 (NY)</span>
                          <input
                            type="text"
                            value={settings.session1}
                            onChange={(e) => updateSetting('session1', e.target.value)}
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Session 2 (NY)</span>
                          <input
                            type="text"
                            value={settings.session2}
                            onChange={(e) => updateSetting('session2', e.target.value)}
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Flatten Window</span>
                          <input
                            type="text"
                            value={settings.flattenWindow}
                            onChange={(e) => updateSetting('flattenWindow', e.target.value)}
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Max Trades / Day</span>
                          <input
                            type="number"
                            min={1}
                            value={settings.maxTradesPerDay}
                            onChange={(e) =>
                              updateSetting(
                                'maxTradesPerDay',
                                Math.max(1, Number(e.target.value) || 3)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Daily Loss Limit ($)</span>
                          <input
                            type="number"
                            min={1}
                            value={settings.dailyLossLimit}
                            onChange={(e) =>
                              updateSetting(
                                'dailyLossLimit',
                                Math.max(1, Number(e.target.value) || 500)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Max Loss Streak</span>
                          <input
                            type="number"
                            min={1}
                            value={settings.maxLossStreak}
                            onChange={(e) =>
                              updateSetting(
                                'maxLossStreak',
                                Math.max(1, Number(e.target.value) || 2)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-[#1b2434]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-[#dd9138]">
                          7. FTM / Bridge Safety Guardrails
                        </span>
                        <button
                          type="button"
                          onClick={applyFtm5kGoldPreset}
                          className="px-2 py-0.5 rounded text-[10.5px] font-bold bg-[#dd9138]/18 border border-[#dd9138]/55 text-[#f3b768] hover:bg-[#dd9138]/30 cursor-pointer"
                        >
                          Load FTM 5K
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex items-center gap-2 text-slate-200 col-span-2 cursor-pointer min-h-[30px]">
                          <input
                            type="checkbox"
                            checked={Boolean(settings.newsFilterEnabled)}
                            onChange={(e) => updateSetting('newsFilterEnabled', e.target.checked)}
                            className="accent-[#dd9138]"
                          />
                          <span>Major News Blackout (NFP / FOMC / CPI / ISM)</span>
                        </label>
                        <label className="flex items-center gap-2 text-slate-200 col-span-2 cursor-pointer min-h-[30px]">
                          <input
                            type="checkbox"
                            checked={Boolean(settings.skipRiskExceedingMinLot)}
                            onChange={(e) =>
                              updateSetting('skipRiskExceedingMinLot', e.target.checked)
                            }
                            className="accent-[#dd9138]"
                          />
                          <span>Skip Entry if Min Lot (0.01) Risks &gt; Risk ($)</span>
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">News Buffer (±min)</span>
                          <input
                            type="number"
                            min={0}
                            max={60}
                            value={settings.newsBufferMinutes ?? 5}
                            onChange={(e) =>
                              updateSetting(
                                'newsBufferMinutes',
                                Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Floating Close ($)</span>
                          <input
                            type="number"
                            min={0}
                            step={5}
                            value={settings.floatingLossLimit ?? 0}
                            onChange={(e) =>
                              updateSetting(
                                'floatingLossLimit',
                                Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">TP Delay (sec)</span>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={settings.tpMinHoldSec ?? 0}
                            onChange={(e) =>
                              updateSetting(
                                'tpMinHoldSec',
                                Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-slate-400">Max Spread (ticks)</span>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={settings.maxSpreadTicks ?? 0}
                            onChange={(e) =>
                              updateSetting(
                                'maxSpreadTicks',
                                Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                        <label className="flex flex-col gap-1 col-span-2">
                          <span className="text-[11px] text-slate-400">
                            Equity Review Halt Floor ($ · 0=off)
                          </span>
                          <input
                            type="number"
                            min={0}
                            step={50}
                            value={settings.reviewEquityFloor ?? 0}
                            onChange={(e) =>
                              updateSetting(
                                'reviewEquityFloor',
                                Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            className="min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2 py-1 font-mono-num text-slate-100 outline-none focus:border-[#5d94e8]"
                          />
                        </label>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </section>

      {/* 4. TradingView-Style Tabbed Lower Workspace */}
      <section className="bg-[#0b0f18] border border-[#2a3547] rounded-xl overflow-hidden flex flex-col">
        {/* Crisp Underlined Navigation Tabs */}
        <div
          className="px-3.5 bg-[#10151f] border-b border-[#1b2434] flex items-center gap-1 overflow-x-auto no-scrollbar"
          role="tablist"
          aria-label="Analytics workspace tabs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'journal'}
            onClick={() => setWorkspaceTab('journal')}
            className={`min-h-[40px] px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-2 ${
              workspaceTab === 'journal'
                ? 'border-[#5d94e8] text-[#84ceff]'
                : 'border-transparent text-slate-400 hover:text-slate-100'
            }`}
          >
            <span>Performance &amp; Journal</span>
            <span className="px-1.5 py-0.5 rounded bg-[#070a11] border border-[#2a3547] text-[10px] font-mono-num text-slate-300">
              {liveSlice.trades.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'robustness'}
            onClick={() => setWorkspaceTab('robustness')}
            className={`min-h-[40px] px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-2 ${
              workspaceTab === 'robustness'
                ? 'border-[#5d94e8] text-[#84ceff]'
                : 'border-transparent text-slate-400 hover:text-slate-100'
            }`}
          >
            <span>Robustness &amp; Leaderboard</span>
            <span className="px-1.5 py-0.5 rounded bg-[#070a11] border border-[#2a3547] text-[10px] font-mono-num text-slate-400">
              11 Checks
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'optimizer'}
            onClick={() => setWorkspaceTab('optimizer')}
            className={`min-h-[40px] px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-2 ${
              workspaceTab === 'optimizer'
                ? 'border-[#5d94e8] text-[#84ceff]'
                : 'border-transparent text-slate-400 hover:text-slate-100'
            }`}
          >
            <span>Optimizer &amp; Vault</span>
            <span className="px-1.5 py-0.5 rounded bg-[#070a11] border border-[#2a3547] text-[10px] font-mono-num text-slate-400">
              {vpVault.length + winningVault.length}
            </span>
          </button>
        </div>

        {/* Tab 1: Backtest Performance, Realism Impact, Session Edge & Upgraded Trade Journal */}
        {workspaceTab === 'journal' && (
          <div className="p-3.5 sm:p-4 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1b2434]">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-sm font-bold text-slate-100">
                  {isShowingLiveSession
                    ? 'Live Session Performance & Journal'
                    : 'Backtest Performance & Analytics'}
                </h2>
                {isShowingServerFull && serverFullResult && (
                  <span className="text-[11px] font-mono-num tabular-nums text-[#4fdf8f]">
                    All {serverFullResult.totalBarsProcessed.toLocaleString()} bars processed (
                    {serverFullResult.totalTradesRecorded.toLocaleString()} trades)
                  </span>
                )}
                {!isShowingLiveSession && !loadingFullBacktest && !hasBacktestResult && (
                  <span className="text-[11px] font-mono-num text-slate-400">
                    Click &ldquo;Run Backtest&rdquo; to execute
                  </span>
                )}
                {!isShowingLiveSession && !loadingFullBacktest && hasBacktestResult && backtestDirty && (
                  <span className="text-[11px] font-mono-num text-[#dd9138]">
                    Settings changed — click &ldquo;Run Backtest&rdquo; to refresh
                  </span>
                )}
                {loadingFullBacktest && (
                  <span className="text-[11px] font-mono-num tabular-nums text-[#84ceff]">
                    {settings.useSubBar1m && timeframe !== '1m'
                      ? 'Streaming 1m Bar Magnifier...'
                      : 'Scanning full dataset...'}
                  </span>
                )}
              </div>
              <span className="text-[11px] font-mono-num tabular-nums text-slate-400">
                Comm: ${settings.commissionPerContract.toFixed(2)}/u/side · Spread:{' '}
                {settings.baseSpreadTicks ?? 0}t · Slip: {settings.slippageTicks}t ({settings.tickSize}) · PV: $
                {settings.pointValue}
              </span>
            </div>

            {/* 7-KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 font-mono-num tabular-nums">
              <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-3">
                <div className="font-sans text-[11px] text-slate-400">Net P&amp;L</div>
                <div
                  className={`text-base font-bold mt-0.5 ${
                    summary.netPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                  }`}
                >
                  {summary.netPnL >= 0 ? '+' : '-'}${Math.abs(summary.netPnL).toFixed(2)}
                </div>
                <div className="text-[10.5px] text-slate-500">
                  {summary.returnPct >= 0 ? '+' : ''}
                  {summary.returnPct.toFixed(2)}%
                </div>
              </div>

              <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-3">
                <div className="font-sans text-[11px] text-slate-400">Win Rate</div>
                <div className="text-base font-bold text-[#84ceff] mt-0.5">
                  {summary.winRatePct.toFixed(1)}%
                </div>
                <div className="text-[10.5px] text-slate-500">
                  {summary.wins}W · {summary.losses}L · {summary.breakevens}BE
                </div>
              </div>

              <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-3">
                <div className="font-sans text-[11px] text-slate-400">Expectancy</div>
                <div
                  className={`text-base font-bold mt-0.5 ${
                    summary.expectancy >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                  }`}
                >
                  {summary.expectancy >= 0 ? '+' : '-'}${Math.abs(summary.expectancy).toFixed(2)}
                </div>
                <div className="text-[10.5px] text-slate-500">per trade</div>
              </div>

              <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-3">
                <div className="font-sans text-[11px] text-slate-400">Profit Factor</div>
                <div className="text-base font-bold text-slate-100 mt-0.5">
                  {Number.isFinite(summary.profitFactor) ? summary.profitFactor.toFixed(2) : '∞'}
                </div>
                <div className="text-[10.5px] text-slate-500">
                  Avg W ${summary.avgWin.toFixed(0)} / L ${summary.avgLoss.toFixed(0)}
                </div>
              </div>

              <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-3">
                <div className="font-sans text-[11px] text-slate-400">Max Drawdown</div>
                <div className="text-base font-bold text-[#e5404a] mt-0.5">
                  -${summary.maxDrawdown.toFixed(2)}
                </div>
                <div className="text-[10.5px] text-slate-500">
                  {summary.maxDrawdownPct.toFixed(2)}%
                </div>
              </div>

              <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-3">
                <div className="font-sans text-[11px] text-slate-400">Sim Equity</div>
                <div className="text-base font-bold text-slate-100 mt-0.5">
                  ${summary.finalEquity.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                </div>
                <div className="text-[10.5px] text-slate-500">
                  Start ${summary.initialCapital.toLocaleString()}
                </div>
              </div>

              <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-3">
                <div className="font-sans text-[11px] text-slate-400">Total Trades</div>
                <div className="text-base font-bold text-slate-100 mt-0.5">{summary.totalTrades}</div>
                <div className="text-[10.5px] text-[#dd9138]">
                  Comm ${summary.totalCommission.toFixed(2)}
                </div>
              </div>
            </div>

            {/* Phase A Execution Realism & Legacy Fast Comparison */}
            <div className="border-t border-[#1b2434] pt-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Phase A Execution Realism &amp; Cost Drag
                </div>
                {legacyBaselineComparison && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-num tabular-nums bg-[#070a11] border border-[#2a3547] rounded-md px-2.5 py-1">
                    <span className="font-sans text-slate-400">vs Legacy Fast:</span>
                    <span className="text-slate-300">
                      {legacyBaselineComparison.netPnL >= 0 ? '+' : '-'}$
                      {Math.abs(legacyBaselineComparison.netPnL).toFixed(0)} ({legacyBaselineComparison.totalTrades}t)
                    </span>
                    <span className="text-slate-500">→</span>
                    <span className={summary.netPnL >= 0 ? 'text-[#4fdf8f] font-bold' : 'text-[#e5404a] font-bold'}>
                      {summary.netPnL >= 0 ? '+' : '-'}${Math.abs(summary.netPnL).toFixed(0)} ({summary.totalTrades}t)
                    </span>
                    {(() => {
                      const delta = summary.netPnL - legacyBaselineComparison.netPnL;
                      return (
                        <span className={delta >= 0 ? 'text-[#4fdf8f]' : 'text-[#dd9138]'}>
                          ({delta >= 0 ? '+' : '-'}${Math.abs(delta).toFixed(0)} realism delta)
                        </span>
                      );
                    })()}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono-num tabular-nums">
                <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                  <div className="font-sans text-[10.5px] text-slate-400">Execution Engine</div>
                  <div
                    className={`font-bold mt-0.5 ${
                      summary.subBar1mUsed ? 'text-[#4fdf8f]' : 'text-[#84ceff]'
                    }`}
                  >
                    {summary.subBar1mUsed ? '1m Bar Magnifier' : `${timeframe.toUpperCase()} Bar-Only`}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {settings.gapThroughStop ? 'Gap-SL On' : 'Ideal SL'} ·{' '}
                    {settings.fridayFlatten ? 'Fri 16:45 Flat' : 'Weekend Hold'}
                  </div>
                </div>
                <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                  <div className="font-sans text-[10.5px] text-slate-400">Overnight Swap</div>
                  <div className="font-bold text-[#dd9138] mt-0.5">
                    -${(summary.totalSwap ?? analytics.totalSwap ?? 0).toFixed(2)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    ${(settings.overnightSwapPerLot ?? 0).toFixed(0)}/lot · 3× Wed
                  </div>
                </div>
                <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                  <div className="font-sans text-[10.5px] text-slate-400">Spread &amp; Slippage</div>
                  <div className="font-bold text-[#dd9138] mt-0.5">
                    -${(summary.totalSpreadSlipCost ?? analytics.totalSpreadSlipCost ?? 0).toFixed(2)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {settings.sessionSpreadModel ? 'Session Bid/Ask' : 'Fixed Spread'} ·{' '}
                    {settings.baseSpreadTicks ?? 0}t
                  </div>
                </div>
                <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                  <div className="font-sans text-[10.5px] text-slate-400">Gap-Through-SL</div>
                  <div className="font-bold text-slate-100 mt-0.5">
                    {(summary.gapStopsCount ?? analytics.gapStopsCount ?? 0).toLocaleString()}
                  </div>
                  <div className="text-[10px] text-slate-500">Adverse open fills</div>
                </div>
                <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                  <div className="font-sans text-[10.5px] text-slate-400">Margin Rejects</div>
                  <div className="font-bold text-slate-100 mt-0.5">
                    {(summary.marginRejectedCount ?? 0).toLocaleString()}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {settings.leverage ? `${settings.leverage}:1 Max Lev` : 'No Lev Cap'}
                  </div>
                </div>
              </div>

              {(settings.newsFilterEnabled ||
                (settings.floatingLossLimit ?? 0) > 0 ||
                (settings.maxSpreadTicks ?? 0) > 0 ||
                (settings.reviewEquityFloor ?? 0) > 0 ||
                (settings.tpMinHoldSec ?? 0) > 0) && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono-num tabular-nums">
                  <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                    <div className="font-sans text-[10.5px] text-slate-400">News Blocked</div>
                    <div className="font-bold text-[#dd9138] mt-0.5">
                      {(summary.newsBlockedCount ?? liveTrading?.newsBlockedCount ?? 0).toLocaleString()}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {settings.newsFilterEnabled
                        ? `±${settings.newsBufferMinutes ?? 5}m NY blackout`
                        : 'Filter off'}
                    </div>
                  </div>
                  <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                    <div className="font-sans text-[10.5px] text-slate-400">Spread Blocked</div>
                    <div className="font-bold text-[#dd9138] mt-0.5">
                      {(
                        summary.spreadRejectedCount ??
                        liveTrading?.spreadRejectedCount ??
                        0
                      ).toLocaleString()}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {settings.maxSpreadTicks
                        ? `Cap ${settings.maxSpreadTicks}t · TP +${settings.tpMinHoldSec ?? 0}s`
                        : 'No spread cap'}
                    </div>
                  </div>
                  <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                    <div className="font-sans text-[10.5px] text-slate-400">Float Loss Stops</div>
                    <div className="font-bold text-[#e5404a] mt-0.5">
                      {(
                        summary.floatingStopsCount ??
                        liveTrading?.floatingStopsCount ??
                        0
                      ).toLocaleString()}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {settings.floatingLossLimit
                        ? `$${settings.floatingLossLimit} emergency close`
                        : 'Off'}
                    </div>
                  </div>
                  <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                    <div className="font-sans text-[10.5px] text-slate-400">Review Floor</div>
                    <div
                      className={`font-bold mt-0.5 ${
                        summary.reviewHalted || liveTrading?.reviewHalted
                          ? 'text-[#e5404a]'
                          : 'text-[#4fdf8f]'
                      }`}
                    >
                      {summary.reviewHalted || liveTrading?.reviewHalted ? 'HALTED' : 'OK'}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {settings.reviewEquityFloor
                        ? `$${settings.reviewEquityFloor.toLocaleString()} equity floor`
                        : 'No floor'}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Direction & NY Session Breakdown */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 border-t border-[#1b2434] pt-3">
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Direction &amp; Execution Breakdown
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono-num tabular-nums">
                  <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                    <div className="font-sans text-[10.5px] text-slate-400">Longs</div>
                    <div className="font-bold text-[#4fdf8f]">
                      {analytics.longCount} ({analytics.longWinRate.toFixed(0)}%)
                    </div>
                    <div className="text-[10.5px] text-slate-300">
                      {analytics.longNet >= 0 ? '+' : '-'}${Math.abs(analytics.longNet).toFixed(0)}
                    </div>
                  </div>
                  <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                    <div className="font-sans text-[10.5px] text-slate-400">Shorts</div>
                    <div className="font-bold text-[#e5404a]">
                      {analytics.shortCount} ({analytics.shortWinRate.toFixed(0)}%)
                    </div>
                    <div className="text-[10.5px] text-slate-300">
                      {analytics.shortNet >= 0 ? '+' : '-'}${Math.abs(analytics.shortNet).toFixed(0)}
                    </div>
                  </div>
                  <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                    <div className="font-sans text-[10.5px] text-slate-400">Streaks</div>
                    <div className="font-bold text-slate-100">
                      <span className="text-[#4fdf8f]">{analytics.maxWinStreak}W</span> /{' '}
                      <span className="text-[#e5404a]">{analytics.maxLossStreak}L</span>
                    </div>
                    <div className="text-[10px] text-slate-400">Max Consec</div>
                  </div>
                  <div className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5">
                    <div className="font-sans text-[10.5px] text-slate-400">Best / Worst</div>
                    <div className="font-bold text-[#4fdf8f]">+${analytics.bestTrade.toFixed(0)}</div>
                    <div className="text-[10px] text-[#e5404a]">
                      -${Math.abs(analytics.worstTrade).toFixed(0)}
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  NY Session Edge &amp; Exits
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs font-mono-num tabular-nums">
                  {analytics.sessions.map((s) => (
                    <div
                      key={s.label}
                      className={`border rounded-lg p-2.5 ${
                        s.count === 0
                          ? 'bg-[#070a11] border-[#1b2434] text-slate-500'
                          : s.netPnL >= 0
                          ? 'bg-[#4fdf8f]/10 border-[#4fdf8f]/35'
                          : 'bg-[#e5404a]/10 border-[#e5404a]/35'
                      }`}
                    >
                      <div className="font-sans text-[10px] text-slate-300 truncate">{s.label}</div>
                      <div className="font-bold text-slate-100 mt-0.5">
                        {s.netPnL >= 0 ? '+' : '-'}${Math.abs(s.netPnL).toFixed(0)}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {s.count}t · {s.winRate.toFixed(0)}% WR
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Upgraded Filterable Trade Journal (Swap, Spread, GAP SL / FRI FLAT) */}
            <div className="space-y-2.5 border-t border-[#1b2434] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="font-display text-xs font-bold text-slate-100">
                    Trade Journal ({filteredTrades.length}
                    {filteredTrades.length !== liveSlice.trades.length
                      ? ` of ${liveSlice.trades.length}`
                      : ''}
                    )
                  </h3>
                  {filteredTrades.length > 0 && (
                    <span className="text-[10.5px] text-[#84ceff] hidden sm:inline">
                      Click any row or chart bar marker to inspect trade ticket
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
                  <div className="flex items-center bg-[#070a11] border border-[#1b2434] rounded-lg p-0.5 overflow-x-auto max-w-full no-scrollbar w-full sm:w-auto">
                    {(
                      [
                        ['all', 'All'],
                        ['LONG', 'Long'],
                        ['SHORT', 'Short'],
                        ['WIN', 'Wins'],
                        ['LOSS', 'Losses'],
                        ['REVERSED_1R', 'Rev >=1R'],
                      ] as const
                    ).map(([fid, flabel]) => (
                      <button
                        key={fid}
                        type="button"
                        onClick={() => setJournalFilter(fid)}
                        className={`min-h-[32px] sm:min-h-[28px] px-2.5 sm:px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                          journalFilter === fid
                            ? 'bg-[#5d94e8] text-[#05080e] font-bold'
                            : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        {flabel}
                      </button>
                    ))}
                  </div>

                  <input
                    type="text"
                    value={journalQuery}
                    onChange={(e) => setJournalQuery(e.target.value)}
                    placeholder="Filter exit/score..."
                    aria-label="Filter VP trades"
                    className="min-h-[36px] sm:min-h-[32px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#5d94e8] flex-1 min-w-[140px] sm:flex-none sm:w-40"
                  />

                  <button
                    type="button"
                    disabled={liveSlice.trades.length === 0}
                    onClick={exportVPTradesCSV}
                    className="min-h-[36px] sm:min-h-[32px] inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3 h-3" />
                    Export CSV
                  </button>
                </div>
              </div>

              {/* Mobile Compact Trade Cards */}
              <div className="md:hidden space-y-2 max-h-[380px] overflow-y-auto pr-0.5">
                {filteredTrades.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-500 bg-[#070a11] border border-[#1b2434] rounded-lg px-3">
                    {isShowingLiveSession
                      ? 'Live session active — closed trades appear here automatically once exits trigger.'
                      : 'No trades triggered under the current parameters.'}
                  </div>
                ) : (
                  filteredTrades.map((tr) => {
                    const isSelected = tr.id === selectedTradeId;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => handleJumpToTrade(tr)}
                        className={`w-full text-left rounded-lg border p-2.5 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#5d94e8]/15 border-[#5d94e8]'
                            : 'bg-[#070a11] border-[#1b2434] hover:border-[#2a3547]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#1b2434]/80 font-mono-num tabular-nums text-xs">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-slate-400 font-bold">#{tr.id}</span>
                            <span
                              className={`font-extrabold ${
                                tr.side === 'LONG' ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                              }`}
                            >
                              {tr.side}
                            </span>
                            <span className="text-slate-300">{tr.qty}L</span>
                            {tr.gapFill && (
                              <span className="px-1 py-0.5 rounded bg-[#dd9138]/15 border border-[#dd9138]/45 text-[#dd9138] text-[9px] font-bold">
                                GAP SL
                              </span>
                            )}
                            {tr.exitReason === 'FRIDAY_FLAT' && (
                              <span className="px-1 py-0.5 rounded bg-[#5d94e8]/15 border border-[#5d94e8]/45 text-[#84ceff] text-[9px] font-bold">
                                FRI FLAT
                              </span>
                            )}
                          </div>
                          <span
                            className={`font-bold ${
                              tr.netPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                            }`}
                          >
                            {tr.netPnL >= 0 ? '+' : '-'}${Math.abs(tr.netPnL).toFixed(2)} (
                            {tr.rMultiple >= 0 ? '+' : ''}
                            {tr.rMultiple.toFixed(2)}R)
                          </span>
                        </div>

                        <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono-num tabular-nums">
                          <span className="text-slate-400">
                            {tr.entryPrice.toFixed(2)} → {tr.exitPrice.toFixed(2)}
                          </span>
                          <span className="text-right text-slate-300 font-sans truncate">
                            {tr.exitReason} · Sc {tr.score}
                          </span>
                          <span className="text-slate-500">
                            {formatNYTimestamp(tr.entryTime, settings.timezone)}
                          </span>
                          <span className="text-right text-[#dd9138]">
                            Cost -${(tr.commission + (tr.swapPaid ?? 0) + (tr.spreadCost ?? 0)).toFixed(2)}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="hidden md:block overflow-x-auto max-h-[340px]">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#1b2434] bg-[#10151f]/70 text-slate-400">
                      <th className="text-left py-2 px-2 font-semibold">#</th>
                      <th className="text-left py-2 px-2 font-semibold">Side</th>
                      <th className="text-left py-2 px-2 font-semibold">Entry (NY)</th>
                      <th className="text-left py-2 px-2 font-semibold">Exit (NY)</th>
                      <th className="text-right py-2 px-2 font-semibold">Qty</th>
                      <th className="text-right py-2 px-2 font-semibold">Score</th>
                      <th className="text-right py-2 px-2 font-semibold">Entry</th>
                      <th className="text-right py-2 px-2 font-semibold">Stop</th>
                      <th className="text-right py-2 px-2 font-semibold">Target</th>
                      <th className="text-right py-2 px-2 font-semibold">Exit</th>
                      <th className="text-left py-2 px-2 font-semibold">Reason</th>
                      <th className="text-right py-2 px-2 font-semibold">MAE</th>
                      <th className="text-right py-2 px-2 font-semibold">MFE</th>
                      <th className="text-right py-2 px-2 font-semibold">Comm</th>
                      <th className="text-right py-2 px-2 font-semibold">Swap</th>
                      <th className="text-right py-2 px-2 font-semibold">Spread</th>
                      <th className="text-right py-2 px-2 font-semibold">Net P&amp;L</th>
                      <th className="text-right py-2 px-2 font-semibold">R</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono-num tabular-nums">
                    {filteredTrades.length === 0 ? (
                      <tr>
                        <td colSpan={18} className="py-6 text-center font-sans text-slate-500">
                          {isShowingLiveSession
                            ? 'Live session active — closed trades appear here automatically once exits trigger.'
                            : loadingFullBacktest
                            ? 'Running backtest across the selected dataset...'
                            : !hasBacktestResult
                            ? 'No backtest executed yet. Adjust your years, strategy, or settings, then click "Run Backtest".'
                            : 'No trades triggered under the current parameters. Try another strategy, 2004–2026 XAUUSD range, or lowering Min Confluence Score.'}
                        </td>
                      </tr>
                    ) : (
                      filteredTrades.map((tr) => {
                        const isSelected = tr.id === selectedTradeId;
                        return (
                          <tr
                            key={tr.id}
                            onClick={() => handleJumpToTrade(tr)}
                            className={`border-b border-[#1b2434]/75 cursor-pointer transition-colors ${
                              isSelected ? 'bg-[#5d94e8]/15' : 'hover:bg-[#10151f]'
                            }`}
                          >
                            <td className="py-2 px-2 text-slate-400">{tr.id}</td>
                            <td
                              className={`py-2 px-2 font-bold ${
                                tr.side === 'LONG' ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                              }`}
                            >
                              {tr.side}
                            </td>
                            <td className="py-2 px-2 text-slate-300 whitespace-nowrap">
                              {formatNYTimestamp(tr.entryTime, settings.timezone)}
                            </td>
                            <td className="py-2 px-2 text-slate-300 whitespace-nowrap">
                              {formatNYTimestamp(tr.exitTime, settings.timezone)}
                            </td>
                            <td className="py-2 px-2 text-right text-slate-200">{tr.qty}</td>
                            <td className="py-2 px-2 text-right text-[#84ceff]">{tr.score}</td>
                            <td className="py-2 px-2 text-right text-slate-200">
                              {tr.entryPrice.toFixed(2)}
                            </td>
                            <td className="py-2 px-2 text-right text-[#e5404a]/90">
                              {tr.stopPrice.toFixed(2)}
                            </td>
                            <td className="py-2 px-2 text-right text-[#4fdf8f]/90">
                              {tr.targetPrice.toFixed(2)}
                            </td>
                            <td className="py-2 px-2 text-right text-slate-200">
                              {tr.exitPrice.toFixed(2)}
                            </td>
                            <td className="py-2 px-2 font-sans text-slate-300 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5">
                                <span>{tr.exitReason}</span>
                                {tr.gapFill && (
                                  <span className="px-1 py-0.5 rounded bg-[#dd9138]/15 border border-[#dd9138]/45 text-[#dd9138] text-[9.5px] font-mono-num font-bold">
                                    GAP SL
                                  </span>
                                )}
                                {tr.exitReason === 'FRIDAY_FLAT' && (
                                  <span className="px-1 py-0.5 rounded bg-[#5d94e8]/15 border border-[#5d94e8]/45 text-[#84ceff] text-[9.5px] font-mono-num font-bold">
                                    FRI FLAT
                                  </span>
                                )}
                              </span>
                            </td>
                            <td className="py-2 px-2 text-right text-[#e5404a]/90">
                              {tr.maeR !== undefined ? `-${tr.maeR.toFixed(2)}R` : '—'}
                            </td>
                            <td className="py-2 px-2 text-right text-[#4fdf8f]/90">
                              {tr.mfeR !== undefined ? `+${tr.mfeR.toFixed(2)}R` : '—'}
                            </td>
                            <td className="py-2 px-2 text-right text-[#dd9138]">
                              -${tr.commission.toFixed(2)}
                            </td>
                            <td className="py-2 px-2 text-right text-[#dd9138]">
                              {tr.swapPaid ? `-$${tr.swapPaid.toFixed(2)}` : '$0.00'}
                            </td>
                            <td className="py-2 px-2 text-right text-[#dd9138]">
                              {tr.spreadCost ? `-$${tr.spreadCost.toFixed(2)}` : '$0.00'}
                            </td>
                            <td
                              className={`py-2 px-2 text-right font-bold ${
                                tr.netPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                              }`}
                            >
                              {tr.netPnL >= 0 ? '+' : '-'}${Math.abs(tr.netPnL).toFixed(2)}
                            </td>
                            <td
                              className={`py-2 px-2 text-right ${
                                tr.rMultiple >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                              }`}
                            >
                              {tr.rMultiple >= 0 ? '+' : ''}
                              {tr.rMultiple.toFixed(2)}R
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Robustness Studio: 11-Check Scorecard, Multi-Strategy Leaderboard & Quant Diagnostics */}
        {workspaceTab === 'robustness' && (
          <div className="p-3.5 sm:p-4">
            <RobustnessStudioPanel
              symbol={resolveSymbolForDataset(datasetSource)}
              timeframe={timeframe}
              strategyId={selectedStrategy}
              strategyLabel={activeStratMeta.shortLabel}
              bars={executionBars}
              biasBars={biasBars}
              settings={settings}
              strategyParams={strategyParams}
              pineCode={activePineScript?.code}
              pineScripts={pineScripts}
              summary={summary}
              trades={liveSlice.trades}
              onToggleDynamicSpreadStress={(enabled) => updateSetting('dynamicSpreadStress', enabled)}
              onSelectStrategy={(sid) => {
                setSelectedStrategy(sid);
                setInspectIdxOverride(null);
                setSelectedTradeId(null);
              }}
              onApplySettingsPatch={handleApplyAuditSettingsPatch}
              onSaveImprovedPine={handleSaveImprovedPine}
            />
          </div>
        )}

        {/* Tab 3: Strategy Optimizer & Winning Strategies Vault */}
        {workspaceTab === 'optimizer' && (
          <div className="p-3.5 sm:p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1b2434]">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-100 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#84ceff]" />
                  Strategy Optimizer &amp; Winning Setups Vault
                </h2>
                <p className="text-[11px] text-slate-400">
                  Sweep presets across {activeStratMeta.shortLabel} or save winning strategies with all parameters for 1-click reload.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
                <input
                  type="text"
                  value={customSetupName}
                  onChange={(e) => setCustomSetupName(e.target.value)}
                  placeholder="Optional winning setup name..."
                  aria-label="Custom winning setup name"
                  className="min-h-[42px] sm:min-h-[36px] bg-[#070a11] border border-[#2a3547] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#4fdf8f] w-full sm:w-52"
                />
                <div className="grid grid-cols-2 sm:flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isOptimizing || executionBars.length < 60}
                    onClick={handleRunOptimizer}
                    className="min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold bg-[#5d94e8] hover:bg-[#74a6f2] disabled:opacity-50 text-[#05080e] cursor-pointer whitespace-nowrap"
                  >
                    {isOptimizing ? 'Scanning...' : 'Find Best Settings'}
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveCurrentSetup}
                    className="min-h-[42px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-[#4fdf8f]/18 border border-[#4fdf8f]/55 text-[#4fdf8f] hover:bg-[#4fdf8f]/28 cursor-pointer whitespace-nowrap"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    Save Winning
                  </button>
                </div>
                {vpVault.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportVaultJSON}
                    className="min-h-[42px] sm:min-h-[36px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-slate-300 hover:border-[#5d94e8] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export JSON
                  </button>
                )}
              </div>
            </div>

            {vaultNotice && (
              <div className="px-3 py-2 rounded-lg bg-[#4fdf8f]/12 border border-[#4fdf8f]/45 text-xs text-[#4fdf8f] font-medium">
                {vaultNotice}
              </div>
            )}

            {optimizerReport && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-300 font-mono-num tabular-nums">
                    Tested {optimizerReport.candidates.length} configs on{' '}
                    {optimizerReport.barsAnalyzed.toLocaleString()} bars · Best:{' '}
                    <strong className="font-sans text-[#4fdf8f]">{optimizerReport.best.label}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSettings((prev) => ({ ...prev, ...optimizerReport.best.patch }))
                    }
                    className="min-h-[32px] px-2.5 py-1 rounded text-[11px] font-bold bg-[#4fdf8f] text-[#05080e] cursor-pointer"
                  >
                    Apply #1 Settings →
                  </button>
                </div>

                <div className="overflow-x-auto max-h-[240px]">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#1b2434] text-slate-400">
                        <th className="text-left py-1.5 px-2 font-semibold">Config</th>
                        <th className="text-right py-1.5 px-2 font-semibold">Trades</th>
                        <th className="text-right py-1.5 px-2 font-semibold">WR%</th>
                        <th className="text-right py-1.5 px-2 font-semibold">PF</th>
                        <th className="text-right py-1.5 px-2 font-semibold">Max DD</th>
                        <th className="text-right py-1.5 px-2 font-semibold">Net P&amp;L</th>
                        <th className="text-right py-1.5 px-2 font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono-num tabular-nums">
                      {optimizerReport.candidates.map((cand, idx) => (
                        <tr
                          key={cand.id}
                          className={`border-b border-[#1b2434]/70 last:border-b-0 ${
                            idx === 0 ? 'bg-[#4fdf8f]/10' : ''
                          }`}
                        >
                          <td className="py-1.5 px-2 font-sans font-medium text-slate-100 whitespace-nowrap">
                            {cand.label}
                          </td>
                          <td className="py-1.5 px-2 text-right text-slate-300">
                            {cand.summary.totalTrades}
                          </td>
                          <td className="py-1.5 px-2 text-right text-slate-200">
                            {cand.summary.winRatePct.toFixed(1)}%
                          </td>
                          <td className="py-1.5 px-2 text-right text-slate-200">
                            {Number.isFinite(cand.summary.profitFactor)
                              ? cand.summary.profitFactor.toFixed(2)
                              : '∞'}
                          </td>
                          <td className="py-1.5 px-2 text-right text-[#dd9138]">
                            -{cand.summary.maxDrawdownPct.toFixed(1)}%
                          </td>
                          <td
                            className={`py-1.5 px-2 text-right font-bold ${
                              cand.summary.netPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'
                            }`}
                          >
                            {cand.summary.netPnL >= 0 ? '+' : '-'}$
                            {Math.abs(cand.summary.netPnL).toFixed(0)}
                          </td>
                          <td className="py-1.5 px-2 text-right font-sans">
                            <button
                              type="button"
                              onClick={() => setSettings((prev) => ({ ...prev, ...cand.patch }))}
                              className="px-2 py-1 rounded text-[11px] font-semibold bg-[#070a11] border border-[#5d94e8]/45 text-[#84ceff] hover:bg-[#5d94e8]/15 cursor-pointer"
                            >
                              Apply
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {vpVault.length > 0 && (
              <div className="border-t border-[#1b2434] pt-2.5 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#4fdf8f]">
                  <Trophy className="w-3.5 h-3.5" />
                  Saved Ai Trade Winning Setups ({vpVault.length})
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                  {vpVault.map((item) => (
                    <div
                      key={item.id}
                      className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-100 truncate">{item.name}</div>
                        <div className="font-mono-num text-[11px] text-slate-400">
                          {(item.strategyId ?? 'vp_zones').toUpperCase()} · {item.trades}t ·{' '}
                          {item.winRatePct.toFixed(0)}% WR ·{' '}
                          <span className={item.netPnL >= 0 ? 'text-[#4fdf8f]' : 'text-[#e5404a]'}>
                            {item.netPnL >= 0 ? '+' : '-'}${Math.abs(item.netPnL).toFixed(0)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleLoadVaultSetup(item)}
                          className="px-2 py-1 rounded text-[11px] font-bold bg-[#4fdf8f] text-[#05080e] cursor-pointer"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTogglePinVault(item.id)}
                          aria-label="Pin saved VP setup"
                          className={`p-1.5 rounded border cursor-pointer ${
                            item.pinned
                              ? 'bg-[#dd9138]/15 border-[#dd9138]/55 text-[#dd9138]'
                              : 'bg-[#0b0f18] border-[#2a3547] text-slate-400'
                          }`}
                        >
                          <Star className={`w-3 h-3 ${item.pinned ? 'fill-current' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteVault(item.id)}
                          aria-label="Delete saved VP setup"
                          className="p-1.5 rounded bg-[#0b0f18] border border-[#2a3547] text-slate-400 hover:text-[#e5404a] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {winningVault.length > 0 && (
              <div className="border-t border-[#1b2434] pt-2.5 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#84ceff]">
                  <Trophy className="w-3.5 h-3.5" />
                  Cloud-Synced Winning Vault ({winningVault.length})
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                  {winningVault.slice(0, 9).map((item) => (
                    <div
                      key={item.id}
                      className="bg-[#070a11] border border-[#1b2434] rounded-lg p-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-100 truncate">{item.name}</div>
                        <div className="font-mono-num text-[11px] text-slate-400">
                          {item.strategyParams.strategy.toUpperCase()} · {item.symbol}{' '}
                          {item.timeframe.toUpperCase()} · {item.winRatePct.toFixed(0)}% WR
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleLoadCloudWinningSetup(item)}
                          className="px-2 py-1 rounded text-[11px] font-bold bg-[#5d94e8] text-[#05080e] cursor-pointer"
                        >
                          Load
                        </button>
                        {onTogglePinWinningSetup && (
                          <button
                            type="button"
                            onClick={() => onTogglePinWinningSetup(item.id)}
                            aria-label="Pin cloud winning setup"
                            className={`p-1.5 rounded border cursor-pointer ${
                              item.pinned
                                ? 'bg-[#dd9138]/15 border-[#dd9138]/55 text-[#dd9138]'
                                : 'bg-[#0b0f18] border-[#2a3547] text-slate-400'
                            }`}
                          >
                            <Star className={`w-3 h-3 ${item.pinned ? 'fill-current' : ''}`} />
                          </button>
                        )}
                        {onDeleteWinningSetup && (
                          <button
                            type="button"
                            onClick={() => onDeleteWinningSetup(item.id)}
                            aria-label="Delete cloud winning setup"
                            className="p-1.5 rounded bg-[#0b0f18] border border-[#2a3547] text-slate-400 hover:text-[#e5404a] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <PineScriptModal
        isOpen={pineModalOpen}
        savedScripts={pineScripts}
        editingScriptId={editingPineId}
        onClose={() => {
          setPineModalOpen(false);
          setEditingPineId(null);
        }}
        onSaveAndSelect={handleSavePineScript}
        onDeleteScript={handleDeletePineScript}
      />
    </main>
  );
}
