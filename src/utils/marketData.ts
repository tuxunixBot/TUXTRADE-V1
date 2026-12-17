import type { InstrumentSpec, OHLCBar, SymbolCode, Timeframe } from '../types/trading';

export const INSTRUMENT_SPECS: Record<SymbolCode, InstrumentSpec> = {
  XAUUSD: {
    code: 'XAUUSD',
    label: 'XAUUSD (Gold · $100/lot)',
    startPx: 1825.0,
    vol: 0.0014,
    drift: 0.000012,
    mult: 100,
    unitLabel: 'Lots',
    dec: 2,
  },
  MNQ: {
    code: 'MNQ',
    label: 'MNQ (Micro Nasdaq · $2/pt)',
    startPx: 16400.0,
    vol: 0.0019,
    drift: 0.000016,
    mult: 2,
    unitLabel: 'Cntr',
    dec: 2,
  },
  NQ: {
    code: 'NQ',
    label: 'NQ (E-mini Nasdaq · $20/pt)',
    startPx: 16400.0,
    vol: 0.0019,
    drift: 0.000016,
    mult: 20,
    unitLabel: 'Cntr',
    dec: 2,
  },
  SP500: {
    code: 'SP500',
    label: 'SP500 / MES ($5/pt)',
    startPx: 4760.0,
    vol: 0.0012,
    drift: 0.000011,
    mult: 5,
    unitLabel: 'Cntr',
    dec: 2,
    marketKind: 'futures',
  },
  BTCUSDT: {
    code: 'BTCUSDT',
    label: 'BTCUSDT Perp ($1/BTC · 50x)',
    startPx: 46800.0,
    vol: 0.0024,
    drift: 0.000018,
    mult: 1,
    unitLabel: 'BTC',
    dec: 2,
    marketKind: 'perps',
    maxLeverage: 50,
    fundingRate8hPct: 0.01,
    takerFeePct: 0.05,
  },
  ETHUSDT: {
    code: 'ETHUSDT',
    label: 'ETHUSDT Perp ($1/ETH · 50x)',
    startPx: 3650.0,
    vol: 0.0028,
    drift: 0.000016,
    mult: 1,
    unitLabel: 'ETH',
    dec: 2,
    marketKind: 'perps',
    maxLeverage: 50,
    fundingRate8hPct: 0.01,
    takerFeePct: 0.05,
  },
  SOLUSDT: {
    code: 'SOLUSDT',
    label: 'SOLUSDT Perp ($1/SOL · 25x)',
    startPx: 145.0,
    vol: 0.0038,
    drift: 0.000022,
    mult: 1,
    unitLabel: 'SOL',
    dec: 2,
    marketKind: 'perps',
    maxLeverage: 25,
    fundingRate8hPct: 0.012,
    takerFeePct: 0.05,
  },
};

export function tfSeconds(tf: Timeframe): number {
  const map: Record<Timeframe, number> = {
    '1m': 60,
    '5m': 300,
    '15m': 900,
    '30m': 1800,
    '1h': 3600,
    '4h': 14400,
    '1d': 86400,
    '1w': 604800,
    '1M': 2592000,
  };
  return map[tf] || 300;
}

export function formatUnixTime(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

export function getTodayUTCDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

export function resampleBars(bars: OHLCBar[], sec: number): OHLCBar[] {
  const out: OHLCBar[] = [];
  let cur: OHLCBar | null = null;
  let curBucket = -1;

  for (const b of bars) {
    const bucket = Math.floor(b.time / sec) * sec;
    if (bucket !== curBucket) {
      if (cur) out.push(cur);
      curBucket = bucket;
      cur = { time: bucket, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
    } else if (cur) {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += b.volume;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export const HIST_MIN_YEAR = 2004;
export const HIST_MAX_YEAR = 2026;
export const HIST_YEAR_OPTIONS: string[] = Array.from(
  { length: HIST_MAX_YEAR - HIST_MIN_YEAR + 1 },
  (_, i) => String(HIST_MIN_YEAR + i)
);

export function normalizeHistYear(raw: unknown, fallback = '2004'): string {
  const s = String(raw ?? '').trim().slice(0, 4);
  const num = Number(s);
  if (Number.isInteger(num) && num >= HIST_MIN_YEAR && num <= HIST_MAX_YEAR) {
    return String(num);
  }
  return fallback;
}

export function resolveHistYearBounds(
  fromRaw: unknown,
  toRaw: unknown
): { fromYear: string; toYear: string; startDate: string; endDate: string; label: string } {
  const y1 = Number(normalizeHistYear(fromRaw, '2004'));
  const y2 = Number(normalizeHistYear(toRaw, '2026'));
  const fromNum = Math.min(y1, y2);
  const toNum = Math.max(y1, y2);
  const fromYear = String(fromNum);
  const toYear = String(toNum);
  return {
    fromYear,
    toYear,
    startDate: `${fromYear}-01-01`,
    endDate: `${toYear}-12-31`,
    label: `${fromYear} – ${toYear} · XAUUSD`,
  };
}

export interface UnifiedTimeRangeOption {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  isLive?: boolean;
}

export const UNIFIED_TIME_RANGE_OPTIONS: UnifiedTimeRangeOption[] = [
  { key: 'live', label: 'Live Real-Time', startDate: '', endDate: '', isLive: true },
  {
    key: '2004-2026',
    label: '2004 – 2026 · XAUUSD',
    startDate: '2004-01-01',
    endDate: '2026-12-31',
  },
  {
    key: '2021-2026',
    label: '2021 – 2026 · XAUUSD',
    startDate: '2021-01-01',
    endDate: '2026-12-31',
  },
  {
    key: '2024-2026',
    label: '2024 – 2026 · XAUUSD',
    startDate: '2024-01-01',
    endDate: '2026-12-31',
  },
];

export function normalizeUnifiedTimeRangeKey(raw: unknown, fallback = '2004-2026'): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const v = raw.trim();
  if (v === 'live') return 'live';
  if (UNIFIED_TIME_RANGE_OPTIONS.some((o) => o.key === v)) return v;
  if (v.startsWith('2021') || v.startsWith('2022') || v.startsWith('2023') || v === '2020-real') {
    return '2021-2026';
  }
  if (v.startsWith('2024') || v.startsWith('2025') || v.startsWith('2026')) return '2024-2026';
  if (v.startsWith('2004') || v.startsWith('201')) return '2004-2026';
  return fallback;
}

export function getUnifiedTimeRangeMeta(key: string): UnifiedTimeRangeOption {
  const norm = normalizeUnifiedTimeRangeKey(key);
  return (
    UNIFIED_TIME_RANGE_OPTIONS.find((o) => o.key === norm) ??
    UNIFIED_TIME_RANGE_OPTIONS[1]
  );
}

function parseCompactHistTimestamp(raw: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})[ T_-]?(\d{2})(\d{2})(\d{2})?$/.exec(raw.trim());
  if (!m) return NaN;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hr = Number(m[4]);
  const min = Number(m[5]);
  const sec = m[6] ? Number(m[6]) : 0;
  // HistData ASCII files use EST (UTC-5) timestamps; shift +18000s so UTC sessions & Sunday 23:00 open align cleanly
  return Math.floor(Date.UTC(year, month - 1, day, hr, min, sec) / 1000) + 18000;
}

function synthesizeTickVolume(open: number, high: number, low: number, close: number): number {
  const range = Math.max(0, high - low);
  const body = Math.abs(close - open);
  const rel = (range / Math.max(0.01, close)) * 120000 + body * 140;
  return Math.max(10, Math.round(rel));
}

export function parseCSVMarketData(text: string): OHLCBar[] {
  const lines = text.split(/\r?\n/);
  if (!lines.length) return [];

  let firstNonEmpty = '';
  let firstIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed) {
      firstNonEmpty = trimmed;
      firstIdx = i;
      break;
    }
  }
  if (firstIdx === -1) return [];

  const delim = firstNonEmpty.includes(';')
    ? ';'
    : firstNonEmpty.includes('\t')
      ? '\t'
      : ',';

  let hIdx = -1;
  let cols: string[] = [];
  let checked = 0;
  for (let i = firstIdx; i < lines.length && checked < 6; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    checked++;
    const parts = trimmed
      .toLowerCase()
      .split(delim)
      .map((s) => s.trim().replace(/"/g, ''));
    if (
      parts.includes('open') &&
      parts.includes('high') &&
      parts.includes('low') &&
      parts.includes('close')
    ) {
      hIdx = i;
      cols = parts;
      break;
    }
  }

  // Branch 1: Headerless HistData ASCII format (`YYYYMMDD HHMMSS;OPEN;HIGH;LOW;CLOSE;VOL`)
  if (hIdx === -1) {
    const out: OHLCBar[] = [];
    let lastTime = -1;
    for (let i = firstIdx; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const r = line.split(delim);
      if (r.length < 5) continue;

      const rawT = r[0].replace(/"/g, '').trim();
      let ts = parseCompactHistTimestamp(rawT);
      if (Number.isNaN(ts)) {
        ts = /^\d+$/.test(rawT) ? parseInt(rawT, 10) : Math.floor(Date.parse(rawT) / 1000);
      }
      if (ts > 1e12) ts = Math.floor(ts / 1000);

      const o = parseFloat(r[1]);
      const h = parseFloat(r[2]);
      const l = parseFloat(r[3]);
      const c = parseFloat(r[4]);
      if (
        !Number.isFinite(ts) ||
        !Number.isFinite(o) ||
        !Number.isFinite(h) ||
        !Number.isFinite(l) ||
        !Number.isFinite(c)
      ) {
        continue;
      }

      const rawVol = r.length >= 6 ? parseFloat(r[5]) : 0;
      const vol =
        Number.isFinite(rawVol) && rawVol > 0 ? rawVol : synthesizeTickVolume(o, h, l, c);
      const bar: OHLCBar = { time: ts, open: o, high: h, low: l, close: c, volume: vol };

      if (ts > lastTime) {
        out.push(bar);
        lastTime = ts;
      } else if (ts === lastTime && out.length > 0) {
        out[out.length - 1] = bar;
      } else {
        // Out-of-order fallback: insert sorted via Map below
        out.push(bar);
      }
    }

    // Ensure strict chronological uniqueness if any bar arrived out of order
    let strictlySorted = true;
    for (let i = 1; i < out.length; i++) {
      if (out[i].time <= out[i - 1].time) {
        strictlySorted = false;
        break;
      }
    }
    if (strictlySorted) return out;

    const dedup = new Map<number, OHLCBar>();
    for (const b of out) dedup.set(b.time, b);
    return Array.from(dedup.values()).sort((a, b) => a.time - b.time);
  }

  // Branch 2: Standard CSV with header row
  const iD = cols.findIndex((c) => ['date', 'time', 'timestamp', 'datetime'].includes(c));
  const iO = cols.indexOf('open');
  const iH = cols.indexOf('high');
  const iL = cols.indexOf('low');
  const iC = cols.indexOf('close');
  const iV = cols.indexOf('volume');

  const map = new Map<number, OHLCBar>();
  for (let i = hIdx + 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const r = trimmed.split(delim).map((s) => s.trim().replace(/"/g, ''));
    if (r.length < 5) continue;
    const rawT = iD >= 0 ? r[iD] : r[0];
    let ts = parseCompactHistTimestamp(rawT);
    if (Number.isNaN(ts)) {
      ts = /^\d+$/.test(rawT) ? parseInt(rawT, 10) : Math.floor(Date.parse(rawT) / 1000);
    }
    if (ts > 1e12) ts = Math.floor(ts / 1000);

    const o = +r[iO];
    const h = +r[iH];
    const l = +r[iL];
    const c = +r[iC];
    if ([ts, o, h, l, c].some((v) => !Number.isFinite(v))) continue;

    const rawVol = iV >= 0 ? +r[iV] : 0;
    const vol = Number.isFinite(rawVol) && rawVol > 0 ? rawVol : synthesizeTickVolume(o, h, l, c);

    map.set(ts, {
      time: ts,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: vol,
    });
  }

  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}
