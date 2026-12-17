import type { OHLCBar, SymbolCode, Timeframe } from '../types/trading';

export interface LiveFeedResponse {
  bars: OHLCBar[];
  source: string;
  symbol: string;
  timeframe: Timeframe;
}

const CRYPTO_SYMBOLS = new Set<SymbolCode>(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);

async function parseJsonSafe<T>(res: Response, label: string): Promise<T> {
  const raw = await res.text();
  try {
    return JSON.parse(raw) as T;
  } catch {
    const snippet = raw.replace(/\s+/g, ' ').trim().slice(0, 120);
    throw new Error(
      `${label} returned non-JSON response (HTTP ${res.status})${snippet ? `: ${snippet}` : ''}`
    );
  }
}

export async function fetchLiveOHLC(
  symbol: SymbolCode,
  tf: Timeframe,
  limit = 450,
  signal?: AbortSignal
): Promise<LiveFeedResponse> {
  const params = new URLSearchParams({
    symbol,
    tf,
    limit: String(limit),
  });
  const res = await fetch(`/api/market/ohlc?${params.toString()}`, { signal });
  const data = await parseJsonSafe<Partial<LiveFeedResponse> & { error?: string }>(
    res,
    'Live market feed'
  );
  if (!res.ok || !Array.isArray(data.bars) || data.bars.length === 0) {
    throw new Error(data.error || `Live market feed unavailable (${res.status})`);
  }
  return {
    bars: data.bars,
    source: data.source || 'Live Feed',
    symbol: data.symbol || symbol,
    timeframe: tf,
  };
}

export interface HistoricalFeedResponse {
  bars: OHLCBar[];
  source: string;
  dataset?: string;
  symbol: string;
  timeframe: Timeframe;
  coverageStart: string;
  coverageEnd: string;
  totalMatched?: number;
  truncated?: boolean;
  note?: string;
}

type CompactBarTuple = [number, number, number, number, number, number];

function unpackHistoricalBars(data: {
  bars?: OHLCBar[];
  barsCompact?: CompactBarTuple[];
}): OHLCBar[] {
  if (Array.isArray(data.barsCompact) && data.barsCompact.length > 0) {
    const out: OHLCBar[] = new Array(data.barsCompact.length);
    for (let i = 0; i < data.barsCompact.length; i++) {
      const t = data.barsCompact[i];
      out[i] = {
        time: t[0],
        open: t[1],
        high: t[2],
        low: t[3],
        close: t[4],
        volume: t[5],
      };
    }
    return out;
  }
  return Array.isArray(data.bars) ? data.bars : [];
}

export async function fetchHistoricalRangeOHLC(
  symbol: SymbolCode,
  tf: Timeframe,
  from = '2024-01-01',
  to = '2026-12-31',
  signal?: AbortSignal,
  limit?: number
): Promise<HistoricalFeedResponse> {
  const params = new URLSearchParams({
    symbol,
    tf,
    from,
    compact: '1',
  });
  if (to) params.set('to', to);
  const safeLimit =
    typeof limit === 'number' && Number.isFinite(limit) && limit > 0
      ? Math.min(350000, Math.floor(limit))
      : 300000;
  params.set('limit', String(safeLimit));

  const res = await fetch(`/api/market/historical?${params.toString()}`, { signal });
  const data = await parseJsonSafe<
    Partial<HistoricalFeedResponse> & {
      barsCompact?: CompactBarTuple[];
      error?: string;
    }
  >(res, 'Historical market feed');
  const bars = unpackHistoricalBars(data);
  if (!res.ok || bars.length === 0) {
    throw new Error(data.error || `Historical market feed unavailable (${res.status})`);
  }
  return {
    bars,
    source: data.source || 'Kaggle XAUUSD Historical Dataset',
    dataset: data.dataset,
    symbol: data.symbol || symbol,
    timeframe: tf,
    coverageStart: data.coverageStart || '',
    coverageEnd: data.coverageEnd || '',
    totalMatched: data.totalMatched,
    truncated: data.truncated,
    note: data.note,
  };
}

export async function fetchHistoricalWindowOHLC(
  symbol: SymbolCode,
  tf: Timeframe,
  centerTime: number,
  count = 3000,
  signal?: AbortSignal
): Promise<OHLCBar[]> {
  const params = new URLSearchParams({
    symbol,
    tf,
    centerTime: String(Math.floor(centerTime)),
    count: String(count),
  });
  const res = await fetch(`/api/market/historical/window?${params.toString()}`, { signal });
  const data = await parseJsonSafe<{
    bars?: OHLCBar[];
    barsCompact?: CompactBarTuple[];
    error?: string;
  }>(res, 'Historical window lookup');
  const bars = unpackHistoricalBars(data);
  if (!res.ok || bars.length === 0) {
    throw new Error(data.error || `Historical window unavailable (${res.status})`);
  }
  return bars;
}

export interface ServerFullBacktestPayload {
  symbol: SymbolCode;
  timeframe: Timeframe;
  from: string;
  to: string;
  strategyId: string;
  vpSettings: Record<string, unknown>;
  strategyParams?: Record<string, unknown>;
  pineCode?: string;
}

export interface ServerFullBacktestResponse<TSummary = unknown, TTrade = unknown, TEq = unknown, TAnalytics = unknown> {
  symbol: string;
  timeframe: Timeframe;
  totalBarsProcessed: number;
  coverageStart: string;
  coverageEnd: string;
  summary: TSummary;
  trades: TTrade[];
  totalTradesRecorded: number;
  equityCurve: TEq[];
  analytics: TAnalytics;
  elapsedMs: number;
}

export interface ServerBacktestProgress<
  TSummary = unknown,
  TTrade = unknown,
  TEq = unknown,
  TAnalytics = unknown,
> {
  phase: 'bias' | 'scanning' | 'backtesting' | 'finalizing' | 'cached';
  progressPct: number;
  barsProcessed: number;
  tradesCount: number;
  netPnL: number;
  finalEquity: number;
  winRatePct: number;
  currentDate: string;
  partialResult?: ServerFullBacktestResponse<TSummary, TTrade, TEq, TAnalytics>;
}

export async function runServerFullBacktest<TSummary, TTrade, TEq, TAnalytics>(
  payload: ServerFullBacktestPayload,
  signal?: AbortSignal,
  onProgress?: (
    progress: ServerBacktestProgress<TSummary, TTrade, TEq, TAnalytics>
  ) => void
): Promise<ServerFullBacktestResponse<TSummary, TTrade, TEq, TAnalytics>> {
  const wantsStream = typeof onProgress === 'function';
  const res = await fetch('/api/market/historical/backtest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, stream: wantsStream }),
    signal,
  });

  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  if (wantsStream && ctype.includes('ndjson') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult: ServerFullBacktestResponse<TSummary, TTrade, TEq, TAnalytics> | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: !done });
        let nl = buffer.indexOf('\n');
        while (nl !== -1) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (line) {
            const msg = JSON.parse(line) as {
              type?: string;
              error?: string;
              result?: ServerFullBacktestResponse<TSummary, TTrade, TEq, TAnalytics>;
            } & Partial<ServerBacktestProgress<TSummary, TTrade, TEq, TAnalytics>>;

            if (msg.type === 'progress') {
              onProgress({
                phase: msg.phase || 'backtesting',
                progressPct: Number(msg.progressPct ?? 0),
                barsProcessed: Number(msg.barsProcessed ?? 0),
                tradesCount: Number(msg.tradesCount ?? 0),
                netPnL: Number(msg.netPnL ?? 0),
                finalEquity: Number(msg.finalEquity ?? 0),
                winRatePct: Number(msg.winRatePct ?? 0),
                currentDate: String(msg.currentDate ?? ''),
                partialResult: msg.partialResult,
              });
            } else if (msg.type === 'done' && msg.result) {
              finalResult = msg.result;
            } else if (msg.type === 'error') {
              throw new Error(msg.error || 'Streaming backtest failed.');
            }
          }
          nl = buffer.indexOf('\n');
        }
      }
      if (done) break;
    }

    const tail = buffer.trim();
    if (tail) {
      const msg = JSON.parse(tail) as {
        type?: string;
        error?: string;
        result?: ServerFullBacktestResponse<TSummary, TTrade, TEq, TAnalytics>;
      };
      if (msg.type === 'done' && msg.result) finalResult = msg.result;
      else if (msg.type === 'error') throw new Error(msg.error || 'Streaming backtest failed.');
    }

    if (!finalResult || typeof finalResult.totalBarsProcessed !== 'number') {
      throw new Error('Streaming full backtest ended before returning final results.');
    }
    return finalResult;
  }

  const data = await parseJsonSafe<
    ServerFullBacktestResponse<TSummary, TTrade, TEq, TAnalytics> & {
      error?: string;
    }
  >(res, 'Full-history server backtest');
  if (!res.ok || typeof data.totalBarsProcessed !== 'number') {
    throw new Error(data.error || `Full-history server backtest failed (${res.status})`);
  }
  return data;
}

export function subscribeLiveMarketFeed(params: {
  symbol: SymbolCode;
  tf: Timeframe;
  onBar: (bar: OHLCBar, sourceLabel: string) => void;
  onStatus?: (status: string) => void;
  onError?: (message: string) => void;
}): () => void {
  const { symbol, tf, onBar, onStatus, onError } = params;
  let stopped = false;

  if (CRYPTO_SYMBOLS.has(symbol)) {
    const streamName = `${symbol.toLowerCase()}@kline_${tf}`;
    let ws: WebSocket | null = null;
    let pollTimer: number | null = null;
    let reconnectTimer: number | null = null;

    const startPollingFallback = () => {
      if (stopped || pollTimer !== null) return;
      onStatus?.(`${symbol} Live (HTTP poll)`);
      pollTimer = window.setInterval(() => {
        if (stopped || document.visibilityState !== 'visible') return;
        void fetchLiveOHLC(symbol, tf, 15)
          .then((resp) => {
            if (stopped) return;
            const tail = resp.bars.slice(-3);
            for (const b of tail) onBar(b, resp.source);
            onStatus?.(resp.source);
          })
          .catch((err) => {
            if (!stopped) onError?.(err instanceof Error ? err.message : 'Live poll error');
          });
      }, 5000);
    };

    const connectWs = () => {
      if (stopped) return;
      try {
        ws = new WebSocket(`wss://fstream.binance.com/ws/${streamName}`);
        ws.onopen = () => {
          if (!stopped) onStatus?.(`Binance WS Live · ${symbol}`);
        };
        ws.onmessage = (evt) => {
          if (stopped) return;
          try {
            const msg = JSON.parse(String(evt.data)) as {
              k?: { t: number; o: string; h: string; l: string; c: string; v: string };
            };
            const k = msg.k;
            if (!k) return;
            const bar: OHLCBar = {
              time: Math.floor(Number(k.t) / 1000),
              open: Number(k.o),
              high: Number(k.h),
              low: Number(k.l),
              close: Number(k.c),
              volume: Math.max(1, Number(k.v) || 1),
            };
            if (Number.isFinite(bar.time) && Number.isFinite(bar.close)) {
              onBar(bar, `Binance WS Live · ${symbol}`);
            }
          } catch {
            // ignore malformed ws frame
          }
        };
        ws.onerror = () => {
          ws?.close();
        };
        ws.onclose = () => {
          if (stopped) return;
          startPollingFallback();
          reconnectTimer = window.setTimeout(connectWs, 12000);
        };
      } catch {
        startPollingFallback();
      }
    };

    connectWs();

    return () => {
      stopped = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      try {
        ws?.close();
      } catch {
        // ignore close errors
      }
    };
  }

  // Non-crypto (XAUUSD, MNQ, NQ, SP500): poll backend market proxy every 5s when tab is visible
  const timer = window.setInterval(() => {
    if (stopped || document.visibilityState !== 'visible') return;
    void fetchLiveOHLC(symbol, tf, 15)
      .then((resp) => {
        if (stopped) return;
        const tail = resp.bars.slice(-3);
        for (const b of tail) onBar(b, resp.source);
        onStatus?.(resp.source);
      })
      .catch((err) => {
        if (!stopped) onError?.(err instanceof Error ? err.message : 'Live poll error');
      });
  }, 5000);

  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}
