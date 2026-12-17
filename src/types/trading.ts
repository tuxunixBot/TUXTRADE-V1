export type SymbolCode =
  | 'XAUUSD'
  | 'MNQ'
  | 'NQ'
  | 'SP500'
  | 'BTCUSDT'
  | 'ETHUSDT'
  | 'SOLUSDT';
export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '1w' | '1M';
export type ReplayMode = 'manual' | 'auto';
export type StrategyId = 'ict' | 'crt' | 'sr' | 'session' | 'mss_retest' | 'mss_momentum';
export type TradeDirectionFilter = 'both' | 'long' | 'short';
export type SubPaneMode = 'rsi' | 'macd' | 'vol' | 'none';
export type DrawTool =
  | 'cursor'
  | 'edit'
  | 'trend'
  | 'ray'
  | 'hline'
  | 'vline'
  | 'fib'
  | 'box'
  | 'rr'
  | 'long_rr'
  | 'short_rr'
  | 'ruler';
export type AppPage = 'terminal' | 'vp_zones' | 'challenges';

export interface OHLCBar {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface InstrumentSpec {
  code: SymbolCode;
  label: string;
  startPx: number;
  vol: number;
  drift: number;
  mult: number;
  unitLabel: string;
  dec: number;
  marketKind?: 'cfd' | 'futures' | 'perps';
  maxLeverage?: number;
  fundingRate8hPct?: number;
  takerFeePct?: number;
}

export interface IndicatorFlags {
  fvg: boolean;
  pdhl: boolean;
  swings: boolean;
  patterns: boolean;
  ema20: boolean;
  ema50: boolean;
  ema200: boolean;
  bb: boolean;
  vwap: boolean;
}

export interface OpenPosition {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  grossEntryPrice: number;
  entryTime: number;
  units: number;
  originalUnits?: number;
  sl: number | null;
  tp: number | null;
  initRiskDist: number;
  movedBE: boolean;
  partialTaken?: boolean;
  setupReason: string;
  entryFee: number;
}

export interface ClosedTrade {
  side: 'LONG' | 'SHORT';
  units: number;
  entryTime: number;
  entryPrice: number;
  exitTime: number;
  exitPrice: number;
  reason: string;
  grossPnl: number;
  fees: number;
  pnl: number;
}

export interface EquityPoint {
  time: number;
  value: number;
}

export interface DrawPoint {
  time: number;
  price: number;
}

export interface DrawingItem {
  type:
    | 'trend'
    | 'ray'
    | 'hline'
    | 'vline'
    | 'fib'
    | 'box'
    | 'rr'
    | 'long_rr'
    | 'short_rr'
    | 'ruler';
  p1: DrawPoint;
  p2?: DrawPoint;
  slPrice?: number;
  color?: string;
  t0?: number;
}

export interface ChallengeConfig {
  id: string;
  name: string;
  baseName?: string;
  runNumber?: number;
  size: number;
  phases: number; // 0 = instant, 1 = 1-step, 2 = 2-step
  p1Target: number;
  p2Target: number;
  dailyLoss: number;
  maxLoss: number;
  ddType: 'static' | 'trailing';
  minDays: number;
  consistency: number;
  currentPhase: number;
  status: 'ACTIVE' | 'FUNDED' | 'FAILED';
}

export interface ChallengeRecord {
  id: string;
  challengeId: string;
  name: string;
  size: number;
  phases: number;
  ddType: 'static' | 'trailing';
  outcome: 'MASTER_PASSED' | 'FAILED';
  completedAtBarTime: number;
  savedAtIso: string;
  finalEquity: number;
  netProfit: number;
  returnPct: number;
  tradesCount: number;
  winRate: number;
  profitFactor: string;
  maxDDPct: number;
  tradingDays: number;
}

export interface ExecutionSettings {
  commissionPerUnit: number; // USD round-turn per lot / contract
  slippagePts: number; // price points applied adversely on fill/exit
  riskGateEnabled: boolean;
  maxRiskPctGate: number; // max allowed risk % per trade
  dailyBufferPct: number; // min remaining daily loss buffer % of account before blocking
}

export interface StrategyParams {
  strategy: StrategyId;
  direction: TradeDirectionFilter;
  ictLookback: number;
  ictKillzone: boolean;
  crtMode: 'htf' | 'bars';
  crtBars: number;
  srPivot: number;
  srTol: number;
  mssLookback: number;
  mssConfirmBars: number;
  htfBiasFilter: boolean;
  partialTP: boolean;
  atrRegimeGuard: boolean;
  sizingMode?: 'risk' | 'lots';
  fixedLots?: number;
  riskPct: number;
  minRR: number;
  autoBE: boolean;
  maxDayTrades: number;
}

export interface PendingICTSetup {
  side: 'LONG' | 'SHORT';
  fvgTop: number;
  fvgBot: number;
  sl: number;
  tp: number;
  expiresIdx: number;
}

export interface PendingMSSSetup {
  kind: 'retest' | 'momentum';
  side: 'LONG' | 'SHORT';
  swingLevel: number;
  zoneTop: number;
  zoneBot: number;
  sl: number;
  tp: number;
  expiresIdx: number;
}

export interface StrategyOverlayLine {
  price: number;
  color: string;
  title: string;
}
