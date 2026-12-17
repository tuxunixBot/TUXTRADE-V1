import 'dotenv/config';
import express, { type Express, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import type { StrategyParams, Timeframe } from './src/types/trading';
import { DEFAULT_VP_ZONES_SETTINGS, type VPCandle, type VPZonesSRSettings } from './src/utils/vpZonesSR';
import {
  createStreamingVPBotEngine,
  type VPBotStrategyId,
} from './src/utils/vpStrategyRunner';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const isVercel = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);

interface AnalyzeRequestBody {
  symbol?: string;
  timeframe?: string;
  activeChallenge?: Record<string, unknown>;
  strategyParams?: Record<string, unknown>;
  executionSettings?: Record<string, unknown>;
  tradesDigest?: Record<string, unknown>;
  optimizerTop?: Array<Record<string, unknown>>;
  benchmarkSummary?: Array<Record<string, unknown>>;
  question?: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function extractZipFileEntries(
  zipPath: string,
  destDir: string,
  onlyFileName?: string
): Promise<void> {
  const fh = await fs.promises.open(zipPath, 'r');
  try {
    const st = await fh.stat();
    const tailLen = Math.min(st.size, 65558);
    const tailBuf = Buffer.alloc(tailLen);
    await fh.read(tailBuf, 0, tailLen, st.size - tailLen);

    let eocdPos = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tailBuf.readUInt32LE(i) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos < 0) {
      throw new Error('Invalid ZIP archive: missing End of Central Directory');
    }

    const cdSize = tailBuf.readUInt32LE(eocdPos + 12);
    const cdOffset = tailBuf.readUInt32LE(eocdPos + 16);
    const cdBuf = Buffer.alloc(cdSize);
    await fh.read(cdBuf, 0, cdSize, cdOffset);

    let offset = 0;
    while (offset + 46 <= cdBuf.length) {
      if (cdBuf.readUInt32LE(offset) !== 0x02014b50) break;
      const method = cdBuf.readUInt16LE(offset + 10);
      const compSize = cdBuf.readUInt32LE(offset + 20);
      const nameLen = cdBuf.readUInt16LE(offset + 28);
      const extraLen = cdBuf.readUInt16LE(offset + 30);
      const commentLen = cdBuf.readUInt16LE(offset + 32);
      const localHeaderOff = cdBuf.readUInt32LE(offset + 42);
      const rawName = cdBuf.toString('utf8', offset + 46, offset + 46 + nameLen);
      offset += 46 + nameLen + extraLen + commentLen;

      if (rawName.endsWith('/')) continue;
      const safeName = path.posix.basename(rawName);
      if (!safeName || (onlyFileName && safeName !== onlyFileName)) continue;

      const lfh = Buffer.alloc(30);
      await fh.read(lfh, 0, 30, localHeaderOff);
      if (lfh.readUInt32LE(0) !== 0x04034b50) {
        throw new Error(`Invalid ZIP local file header for ${safeName}`);
      }
      const lfhNameLen = lfh.readUInt16LE(26);
      const lfhExtraLen = lfh.readUInt16LE(28);
      const dataStart = localHeaderOff + 30 + lfhNameLen + lfhExtraLen;
      const outPath = path.join(destDir, safeName);

      if (compSize === 0) {
        await fs.promises.writeFile(outPath, Buffer.alloc(0));
        continue;
      }

      const readStream = fs.createReadStream(zipPath, {
        start: dataStart,
        end: dataStart + compSize - 1,
        highWaterMark: 256 * 1024,
      });
      const writeStream = fs.createWriteStream(outPath, { highWaterMark: 256 * 1024 });

      if (method === 0) {
        await pipeline(readStream, writeStream);
      } else if (method === 8) {
        await pipeline(readStream, zlib.createInflateRaw(), writeStream);
      } else {
        readStream.destroy();
        writeStream.destroy();
        throw new Error(`Unsupported ZIP compression method ${method} for ${safeName}`);
      }
    }
  } finally {
    await fh.close();
  }
}

export function createApiApp(): Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      aiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    });
  });

  const normalizeMarketTf = (raw: unknown, fallback = '5m'): string => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return fallback;
    if (trimmed === '1M' || trimmed === '1mo' || trimmed.toLowerCase() === '1month') return '1M';
    const lower = trimmed.toLowerCase();
    const valid = new Set(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']);
    return valid.has(lower) ? lower : fallback;
  };

  app.get('/api/market/ohlc', async (req: Request, res: Response) => {
    const rawSym = String(req.query.symbol || 'XAUUSD').toUpperCase().trim();
    const tf = normalizeMarketTf(req.query.tf, '5m');
    const rawLimit = Number(req.query.limit || 400);
    const limit = Math.min(1000, Math.max(5, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 400));

    type OHLCBarOut = { time: number; open: number; high: number; low: number; close: number; volume: number };

    const dedupeSort = (bars: OHLCBarOut[]): OHLCBarOut[] => {
      const m = new Map<number, OHLCBarOut>();
      for (const b of bars) {
        if (
          Number.isFinite(b.time) &&
          Number.isFinite(b.open) &&
          Number.isFinite(b.high) &&
          Number.isFinite(b.low) &&
          Number.isFinite(b.close) &&
          b.high >= b.low
        ) {
          m.set(b.time, b);
        }
      }
      return Array.from(m.values()).sort((a, b) => a.time - b.time);
    };

    const resample4h = (bars: OHLCBarOut[]): OHLCBarOut[] => {
      const out: OHLCBarOut[] = [];
      let cur: OHLCBarOut | null = null;
      let curBucket = -1;
      for (const b of bars) {
        const bucket = Math.floor(b.time / 14400) * 14400;
        if (bucket !== curBucket) {
          if (cur) out.push(cur);
          curBucket = bucket;
          cur = { ...b, time: bucket };
        } else if (cur) {
          cur.high = Math.max(cur.high, b.high);
          cur.low = Math.min(cur.low, b.low);
          cur.close = b.close;
          cur.volume += b.volume;
        }
      }
      if (cur) out.push(cur);
      return out;
    };

    try {
      // 1. Crypto Perps / Spot via Binance
      if (rawSym === 'BTCUSDT' || rawSym === 'ETHUSDT' || rawSym === 'SOLUSDT') {
        const endpoints = [
          {
            url: `https://fapi.binance.com/fapi/v1/klines?symbol=${rawSym}&interval=${tf}&limit=${limit}`,
            source: 'Binance Futures Live',
          },
          {
            url: `https://api.binance.com/api/v3/klines?symbol=${rawSym}&interval=${tf}&limit=${limit}`,
            source: 'Binance Spot Live',
          },
        ];

        let lastErr = 'Binance upstream unavailable';
        for (const ep of endpoints) {
          try {
            const resp = await fetch(ep.url, {
              headers: { 'User-Agent': 'TuxTrade/1.0' },
              signal: AbortSignal.timeout(7000),
            });
            if (!resp.ok) {
              lastErr = `Binance HTTP ${resp.status}`;
              continue;
            }
            const raw = (await resp.json()) as unknown;
            if (!Array.isArray(raw) || raw.length === 0) continue;
            const parsed: OHLCBarOut[] = [];
            for (const row of raw) {
              if (!Array.isArray(row) || row.length < 6) continue;
              const t = Math.floor(Number(row[0]) / 1000);
              const o = Number(row[1]);
              const h = Number(row[2]);
              const l = Number(row[3]);
              const c = Number(row[4]);
              const v = Number(row[5]);
              parsed.push({
                time: t,
                open: o,
                high: h,
                low: l,
                close: c,
                volume: Number.isFinite(v) && v > 0 ? v : 1,
              });
            }
            const clean = dedupeSort(parsed);
            if (clean.length > 0) {
              res.json({ bars: clean, source: ep.source, symbol: rawSym, timeframe: tf });
              return;
            }
          } catch (err) {
            lastErr = err instanceof Error ? err.message : lastErr;
          }
        }
        res.status(502).json({ error: `Unable to reach live crypto feed (${lastErr}).` });
        return;
      }

      // 2. Gold & US Equity Index Futures via Yahoo Finance
      const tickerCandidates: Record<string, string[]> = {
        XAUUSD: ['XAUUSD=X', 'GC=F'],
        MNQ: ['NQ=F'],
        NQ: ['NQ=F'],
        SP500: ['ES=F', '^GSPC'],
      };
      const tickers = tickerCandidates[rawSym] || ['XAUUSD=X', 'GC=F'];

      const yfMap: Record<string, { interval: string; range: string }> = {
        '1m': { interval: '1m', range: '5d' },
        '5m': { interval: '5m', range: '1mo' },
        '15m': { interval: '15m', range: '1mo' },
        '30m': { interval: '30m', range: '1mo' },
        '1h': { interval: '1h', range: '6mo' },
        '4h': { interval: '1h', range: '1y' },
        '1d': { interval: '1d', range: '2y' },
        '1w': { interval: '1wk', range: '5y' },
        '1M': { interval: '1mo', range: '10y' },
      };
      const yfCfg = yfMap[tf] || yfMap['5m'];

      let lastErr = 'Yahoo Finance upstream unavailable';
      for (const ticker of tickers) {
        try {
          const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
            ticker
          )}?interval=${yfCfg.interval}&range=${yfCfg.range}&includePrePost=true`;
          const resp = await fetch(url, {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(8000),
          });
          if (!resp.ok) {
            lastErr = `Yahoo ${ticker} HTTP ${resp.status}`;
            continue;
          }
          const json = (await resp.json()) as {
            chart?: {
              result?: Array<{
                timestamp?: number[];
                indicators?: {
                  quote?: Array<{
                    open?: Array<number | null>;
                    high?: Array<number | null>;
                    low?: Array<number | null>;
                    close?: Array<number | null>;
                    volume?: Array<number | null>;
                  }>;
                };
              }>;
              error?: { description?: string };
            };
          };
          const result = json.chart?.result?.[0];
          const ts = result?.timestamp;
          const q = result?.indicators?.quote?.[0];
          if (!ts || !q || !Array.isArray(ts) || ts.length === 0) {
            lastErr = json.chart?.error?.description || `No data returned for ${ticker}`;
            continue;
          }

          const parsed: OHLCBarOut[] = [];
          for (let i = 0; i < ts.length; i++) {
            const t = Number(ts[i]);
            const o = q.open?.[i];
            const h = q.high?.[i];
            const l = q.low?.[i];
            const c = q.close?.[i];
            const v = q.volume?.[i];
            if (
              typeof t !== 'number' ||
              typeof o !== 'number' ||
              typeof h !== 'number' ||
              typeof l !== 'number' ||
              typeof c !== 'number'
            ) {
              continue;
            }
            const range = Math.max(0.01, h - l);
            const fallbackVol = Math.max(25, Math.round((range / Math.max(1, c)) * 120000));
            parsed.push({
              time: t,
              open: +o.toFixed(4),
              high: +h.toFixed(4),
              low: +l.toFixed(4),
              close: +c.toFixed(4),
              volume: typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallbackVol,
            });
          }

          let clean = dedupeSort(parsed);
          if (tf === '4h') clean = resample4h(clean);
          if (clean.length > limit) clean = clean.slice(clean.length - limit);

          if (clean.length > 0) {
            res.json({
              bars: clean,
              source: `Live Market (${ticker})`,
              symbol: rawSym,
              timeframe: tf,
            });
            return;
          }
        } catch (err) {
          lastErr = err instanceof Error ? err.message : lastErr;
        }
      }

      res.status(502).json({ error: `Unable to fetch live feed for ${rawSym} (${lastErr}).` });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Live market feed error.',
      });
    }
  });

  // Kaggle XAU/USD Historical Dataset (novandraanugrah/xauusd-gold-price-historical-data-2004-2024)
  const KAGGLE_XAUUSD_SLUG = 'novandraanugrah/xauusd-gold-price-historical-data-2004-2024';
  const KAGGLE_XAUUSD_DOWNLOAD_URL =
    'https://www.kaggle.com/api/v1/datasets/download/novandraanugrah/xauusd-gold-price-historical-data-2004-2024';
  const KAGGLE_DIR = path.resolve(__dirname, 'data', 'kaggle-xauusd');
  const TMP_KAGGLE_DIR = path.join('/tmp', 'kaggle-xauusd');
  const KAGGLE_TF_FILES: Record<string, string> = {
    '1m': 'XAU_1m_data.csv',
    '5m': 'XAU_5m_data.csv',
    '15m': 'XAU_15m_data.csv',
    '30m': 'XAU_30m_data.csv',
    '1h': 'XAU_1h_data.csv',
    '4h': 'XAU_4h_data.csv',
    '1d': 'XAU_1d_data.csv',
    '1w': 'XAU_1w_data.csv',
    '1M': 'XAU_1Month_data.csv',
  };

  let kaggleDownloadPromise: Promise<void> | null = null;
  const resolveExistingKagglePath = async (fileName: string): Promise<string | null> => {
    for (const dir of [KAGGLE_DIR, TMP_KAGGLE_DIR]) {
      const candidate = path.join(dir, fileName);
      try {
        const st = await fs.promises.stat(candidate);
        if (st.isFile() && st.size > 0) return candidate;
      } catch {
        // Not present in this directory
      }
    }
    return null;
  };

  const ensureKaggleXauusdFile = async (tf: string): Promise<string> => {
    const fileName = KAGGLE_TF_FILES[tf] || KAGGLE_TF_FILES['1h'];
    const existing = await resolveExistingKagglePath(fileName);
    if (existing) return existing;

    // On Vercel serverless, root FS is read-only and /tmp has a 512MB total cap:
    // extract only the requested CSV into /tmp/kaggle-xauusd so even large TFs fit cleanly.
    let targetDir = KAGGLE_DIR;
    if (isVercel) {
      targetDir = TMP_KAGGLE_DIR;
    } else {
      try {
        await fs.promises.mkdir(KAGGLE_DIR, { recursive: true });
      } catch {
        targetDir = TMP_KAGGLE_DIR;
      }
    }

    const downloadOnce = async () => {
      await fs.promises.mkdir(targetDir, { recursive: true });
      // Clear cached /tmp CSVs when space is tight (e.g. extracting 333MB 1m file alongside 103MB zip in 512MB /tmp)
      if (targetDir === TMP_KAGGLE_DIR && fileName === 'XAU_1m_data.csv') {
        const entries = await fs.promises.readdir(TMP_KAGGLE_DIR).catch(() => [] as string[]);
        for (const entry of entries) {
          if (entry !== fileName) {
            await fs.promises.rm(path.join(TMP_KAGGLE_DIR, entry), { force: true });
          }
        }
      }

      const tmpZip = path.join('/tmp', `kaggle_xauusd_${Date.now()}.zip`);
      try {
        const resp = await fetch(KAGGLE_XAUUSD_DOWNLOAD_URL, {
          headers: { 'User-Agent': 'TuxTrade/1.0' },
          signal: AbortSignal.timeout(55_000),
        });
        if (!resp.ok || !resp.body) {
          throw new Error(`Kaggle dataset download failed (HTTP ${resp.status})`);
        }
        await pipeline(
          Readable.fromWeb(resp.body as unknown as import('node:stream/web').ReadableStream),
          fs.createWriteStream(tmpZip, { highWaterMark: 256 * 1024 })
        );
        const onlyEntry = targetDir === TMP_KAGGLE_DIR ? fileName : undefined;
        await extractZipFileEntries(tmpZip, targetDir, onlyEntry);
      } finally {
        await fs.promises.rm(tmpZip, { force: true });
      }
    };

    while (kaggleDownloadPromise) {
      await kaggleDownloadPromise;
    }
    const afterWait = await resolveExistingKagglePath(fileName);
    if (afterWait) return afterWait;

    kaggleDownloadPromise = downloadOnce().finally(() => {
      kaggleDownloadPromise = null;
    });
    await kaggleDownloadPromise;

    const finalPath = path.join(targetDir, fileName);
    const st = await fs.promises.stat(finalPath).catch(() => null);
    if (!st || !st.isFile() || st.size === 0) {
      throw new Error(`Kaggle XAUUSD file ${fileName} could not be prepared.`);
    }
    return finalPath;
  };

  interface HistoricalBarTuple extends Array<number> {
    0: number;
    1: number;
    2: number;
    3: number;
    4: number;
    5: number;
  }

  interface HistoricalPayload {
    bars?: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }>;
    barsCompact?: HistoricalBarTuple[];
    source: string;
    dataset: string;
    symbol: string;
    timeframe: string;
    coverageStart: string;
    coverageEnd: string;
    totalMatched: number;
    truncated: boolean;
    note: string;
  }

  const historicalCache = new Map<string, { ts: number; payload: HistoricalPayload }>();
  const dateMidnightCache = new Map<string, number>();

  const parseKaggleCsvLine = (
    rawLine: string
  ): { time: number; open: number; high: number; low: number; close: number; volume: number } | null => {
    const p1 = rawLine.indexOf(';');
    if (p1 < 10) return null;
    const p2 = rawLine.indexOf(';', p1 + 1);
    const p3 = p2 >= 0 ? rawLine.indexOf(';', p2 + 1) : -1;
    const p4 = p3 >= 0 ? rawLine.indexOf(';', p3 + 1) : -1;
    const p5 = p4 >= 0 ? rawLine.indexOf(';', p4 + 1) : -1;
    if (p2 < 0 || p3 < 0 || p4 < 0) return null;

    const dateKey = rawLine.slice(0, 10);
    let dayMidnightSec = dateMidnightCache.get(dateKey);
    if (dayMidnightSec === undefined) {
      const y = Number(dateKey.slice(0, 4));
      const m = Number(dateKey.slice(5, 7));
      const d = Number(dateKey.slice(8, 10));
      if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
      dayMidnightSec = Math.floor(Date.UTC(y, m - 1, d, 0, 0, 0) / 1000);
      if (dateMidnightCache.size > 12000) dateMidnightCache.clear();
      dateMidnightCache.set(dateKey, dayMidnightSec);
    }

    let hr = 0;
    let min = 0;
    if (p1 >= 16) {
      hr = Number(rawLine.slice(11, 13)) || 0;
      min = Number(rawLine.slice(14, 16)) || 0;
    }

    const o = Number(rawLine.slice(p1 + 1, p2));
    const h = Number(rawLine.slice(p2 + 1, p3));
    const l = Number(rawLine.slice(p3 + 1, p4));
    const c = Number(p5 >= 0 ? rawLine.slice(p4 + 1, p5) : rawLine.slice(p4 + 1));
    const vRaw = p5 >= 0 ? Number(rawLine.slice(p5 + 1)) : 1;

    if (
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c) ||
      h < l
    ) {
      return null;
    }

    return {
      time: dayMidnightSec + hr * 3600 + min * 60,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: Number.isFinite(vRaw) && vRaw > 0 ? vRaw : 1,
    };
  };

  async function scanKaggleCsvRange(
    csvPath: string,
    fromDot: string,
    toDot: string,
    onMatch: (line: string) => void | false,
    shouldAbort?: () => boolean,
    onChunkProgress?: (bytesRead: number) => void
  ): Promise<void> {
    const stream = fs.createReadStream(csvPath, { highWaterMark: 1024 * 1024 });
    let leftover: Buffer | null = null;
    let isHeader = true;
    let bytesRead = 0;
    const fromBuf = Buffer.from(fromDot, 'ascii');
    const toBuf = Buffer.from(toDot, 'ascii');

    try {
      for await (const rawChunk of stream) {
        if (shouldAbort?.()) {
          stream.destroy();
          return;
        }
        const chunk = rawChunk as Buffer;
        bytesRead += chunk.length;
        const buf: Buffer = leftover ? Buffer.concat([leftover, chunk]) : chunk;
        let start = 0;
        let nl = buf.indexOf(10, start);
        while (nl !== -1) {
          let end = nl;
          if (end > start && buf[end - 1] === 13) end--;
          if (isHeader) {
            isHeader = false;
            if (end - start >= 4 && (buf[start] === 68 || buf[start] === 100)) {
              start = nl + 1;
              nl = buf.indexOf(10, start);
              continue;
            }
          }
          if (end - start >= 18) {
            if (buf.compare(fromBuf, 0, 10, start, start + 10) >= 0) {
              if (buf.compare(toBuf, 0, 10, start, start + 10) > 0) {
                onChunkProgress?.(bytesRead);
                stream.destroy();
                return;
              }
              if (onMatch(buf.toString('ascii', start, end)) === false) {
                stream.destroy();
                return;
              }
            }
          }
          start = nl + 1;
          nl = buf.indexOf(10, start);
        }
        leftover = start < buf.length ? Buffer.from(buf.subarray(start)) : null;
        onChunkProgress?.(bytesRead);
      }

      if (leftover && leftover.length >= 18 && !shouldAbort?.()) {
        let end = leftover.length;
        if (end > 0 && leftover[end - 1] === 13) end--;
        if (!isHeader && end >= 18) {
          if (
            leftover.compare(fromBuf, 0, 10, 0, 10) >= 0 &&
            leftover.compare(toBuf, 0, 10, 0, 10) <= 0
          ) {
            onMatch(leftover.toString('ascii', 0, end));
          }
        }
      }
    } finally {
      if (!stream.destroyed) stream.destroy();
    }
  }

  app.get('/api/market/historical/meta', async (_req: Request, res: Response) => {
    const intervals: Record<string, { file: string; sizeBytes: number; available: boolean }> = {};
    for (const [tfKey, fileName] of Object.entries(KAGGLE_TF_FILES)) {
      const existing = await resolveExistingKagglePath(fileName);
      if (existing) {
        const st = await fs.promises.stat(existing).catch(() => null);
        intervals[tfKey] = { file: fileName, sizeBytes: st?.size ?? 0, available: Boolean(st && st.size > 0) };
      } else {
        intervals[tfKey] = { file: fileName, sizeBytes: 0, available: false };
      }
    }
    res.json({
      symbol: 'XAUUSD',
      dataset: KAGGLE_XAUUSD_SLUG,
      downloadUrl: KAGGLE_XAUUSD_DOWNLOAD_URL,
      intervals,
    });
  });

  app.get('/api/market/historical', async (req: Request, res: Response) => {
    const rawSym = String(req.query.symbol || 'XAUUSD').toUpperCase().trim();
    if (rawSym !== 'XAUUSD') {
      res.status(404).json({
        error: `No historical dataset installed for ${rawSym}. Only real Kaggle XAUUSD historical data (2004–2026) is active; switch to Live Real-Time or upload a CSV.`,
      });
      return;
    }

    const tf = normalizeMarketTf(req.query.tf, '1h');
    const rawFrom = String(req.query.from || '2004-01-01').trim();
    const rawTo = String(req.query.to || '2026-12-31').trim();
    const fromIso = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : '2004-01-01';
    const toIso = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : '2026-12-31';
    const maxClientLimit = isVercel ? 85000 : 350000;
    const defaultLimit = isVercel ? 85000 : 300000;
    const rawLimit = Number(req.query.limit || defaultLimit);
    const limit = Math.min(maxClientLimit, Math.max(50, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : defaultLimit));
    const compact = String(req.query.compact || '') === '1';

    const cacheKey = `${rawSym}|${tf}|${fromIso}|${toIso}|${limit}|${compact ? 1 : 0}`;
    const cached = historicalCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 15 * 60 * 1000) {
      res.json(cached.payload);
      return;
    }

    try {
      const csvPath = await ensureKaggleXauusdFile(tf);
      const fromDot = fromIso.replace(/-/g, '.');
      const toDot = toIso.replace(/-/g, '.');

      // Keep raw lines in a ring so we only float-parse the final <= limit bars kept for the chart
      const keptLines: string[] = [];
      let totalMatched = 0;

      await scanKaggleCsvRange(csvPath, fromDot, toDot, (line) => {
        totalMatched += 1;
        keptLines.push(line);
        if (keptLines.length > limit * 1.5) {
          keptLines.splice(0, keptLines.length - limit);
        }
      });

      const tailLines = keptLines.length > limit ? keptLines.slice(keptLines.length - limit) : keptLines;
      const bars: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }> = [];
      for (let idx = 0; idx < tailLines.length; idx++) {
        const parsed = parseKaggleCsvLine(tailLines[idx]);
        if (parsed) bars.push(parsed);
      }

      if (bars.length === 0) {
        res.status(404).json({
          error: `No XAUUSD Kaggle bars found between ${fromIso} and ${toIso} on ${tf}.`,
        });
        return;
      }

      const coverageStart = new Date(bars[0].time * 1000).toISOString().slice(0, 10);
      const coverageEnd = new Date(bars[bars.length - 1].time * 1000).toISOString().slice(0, 10);
      const truncated = totalMatched > bars.length;

      const payload: HistoricalPayload = {
        ...(compact
          ? {
              barsCompact: bars.map(
                (b) => [b.time, b.open, b.high, b.low, b.close, b.volume] as HistoricalBarTuple
              ),
            }
          : { bars }),
        source: `Kaggle XAUUSD (${tf})`,
        dataset: KAGGLE_XAUUSD_SLUG,
        symbol: 'XAUUSD',
        timeframe: tf,
        coverageStart,
        coverageEnd,
        totalMatched,
        truncated,
        note: truncated
          ? `Full ${tf} dataset has ${totalMatched.toLocaleString()} real XAUUSD bars; chart displays latest ${bars.length.toLocaleString()} bars (${coverageStart} → ${coverageEnd}).`
          : `Full real Kaggle XAUUSD ${tf} history (${coverageStart} → ${coverageEnd}, ${bars.length.toLocaleString()} bars).`,
      };

      if (historicalCache.size >= 4) {
        const oldest = historicalCache.keys().next().value;
        if (oldest) historicalCache.delete(oldest);
      }
      historicalCache.set(cacheKey, { ts: Date.now(), payload });
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Kaggle XAUUSD historical dataset error.',
      });
    }
  });

  app.get('/api/market/historical/window', async (req: Request, res: Response) => {
    const rawSym = String(req.query.symbol || 'XAUUSD').toUpperCase().trim();
    if (rawSym !== 'XAUUSD') {
      res.status(404).json({ error: `No historical dataset installed for ${rawSym}.` });
      return;
    }

    const tf = normalizeMarketTf(req.query.tf, '1h');
    const centerTime = Number(req.query.centerTime || 0);
    const count = Math.min(12000, Math.max(200, Math.floor(Number(req.query.count || 3000) || 3000)));
    if (!Number.isFinite(centerTime) || centerTime <= 0) {
      res.status(400).json({ error: 'Valid centerTime unix timestamp required.' });
      return;
    }

    try {
      const csvPath = await ensureKaggleXauusdFile(tf);
      const tfSecMap: Record<string, number> = {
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
      const stepSec = tfSecMap[tf] || 3600;
      const halfSpanSec = Math.ceil(count * 0.65 * stepSec);
      const endTarget = centerTime + halfSpanSec;
      const endDot = new Date((endTarget + 86400 * 3) * 1000).toISOString().slice(0, 10).replace(/-/g, '.');

      const beforeRing: string[] = [];
      const afterLines: string[] = [];
      const halfCount = Math.floor(count / 2);
      const centerDot = new Date(centerTime * 1000).toISOString().slice(0, 10).replace(/-/g, '.');

      await scanKaggleCsvRange(csvPath, '2004.01.01', endDot, (line) => {
        const datePrefix = line.slice(0, 10);
        if (datePrefix < centerDot) {
          beforeRing.push(line);
          if (beforeRing.length > halfCount * 2) {
            beforeRing.splice(0, beforeRing.length - halfCount);
          }
          return;
        }
        const parsed = parseKaggleCsvLine(line);
        if (!parsed) return;
        if (parsed.time <= centerTime) {
          beforeRing.push(line);
          if (beforeRing.length > halfCount * 2) {
            beforeRing.splice(0, beforeRing.length - halfCount);
          }
        } else {
          afterLines.push(line);
          if (afterLines.length >= halfCount || parsed.time > endTarget) {
            return false;
          }
        }
      });

      const tailBefore = beforeRing.length > halfCount ? beforeRing.slice(-halfCount) : beforeRing;
      const combined: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }> = [];
      for (const ln of tailBefore) {
        const p = parseKaggleCsvLine(ln);
        if (p) combined.push(p);
      }
      for (const ln of afterLines) {
        const p = parseKaggleCsvLine(ln);
        if (p) combined.push(p);
      }

      if (combined.length === 0) {
        res.status(404).json({ error: 'No historical bars found around that timestamp.' });
        return;
      }

      res.json({
        barsCompact: combined.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]),
        firstTime: combined[0].time,
        lastTime: combined[combined.length - 1].time,
        source: `Kaggle XAUUSD (${tf})`,
        symbol: 'XAUUSD',
        timeframe: tf,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Historical window lookup error.',
      });
    }
  });

  const backtestCache = new Map<
    string,
    { ts: number; payload: Record<string, unknown> }
  >();

  app.post('/api/market/historical/backtest', async (req: Request, res: Response) => {
    const t0 = Date.now();
    let clientAborted = false;
    res.on('close', () => {
      if (!res.writableFinished) clientAborted = true;
    });

    const body = (req.body || {}) as {
      symbol?: string;
      timeframe?: string;
      from?: string;
      to?: string;
      strategyId?: VPBotStrategyId;
      vpSettings?: Partial<VPZonesSRSettings>;
      strategyParams?: Partial<StrategyParams>;
      pineCode?: string;
      stream?: boolean;
    };

    const wantsStream = Boolean(body.stream);
    const rawSym = String(body.symbol || 'XAUUSD').toUpperCase().trim();
    if (rawSym !== 'XAUUSD') {
      res.status(404).json({
        error: `No full-dataset historical engine for ${rawSym}. Only Kaggle XAUUSD is stored locally.`,
      });
      return;
    }

    const tf = normalizeMarketTf(body.timeframe, '1m') as Timeframe;
    const rawFrom = String(body.from || '2004-01-01').trim();
    const rawTo = String(body.to || '2026-12-31').trim();
    const fromIso = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : '2004-01-01';
    const toIso = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : '2026-12-31';
    const validStrategies = new Set<string>([
      'vp_zones',
      'gold_sweep_delta',
      'gold_asian_sweep',
      'gold_trend_breakout',
      'gold_vol_pullback',
      'gold_overnight_drift',
      'mss_retest',
      'mss_momentum',
      'ict',
      'crt',
      'sr',
      'session',
    ]);
    const rawStrat = typeof body.strategyId === 'string' ? body.strategyId.trim() : '';
    const pineCode =
      typeof body.pineCode === 'string' ? body.pineCode.slice(0, 120000) : undefined;
    const isPine = rawStrat.startsWith('pine:') && Boolean(pineCode?.trim());
    const strategyId: VPBotStrategyId = isPine
      ? (rawStrat as VPBotStrategyId)
      : validStrategies.has(rawStrat)
      ? (rawStrat as VPBotStrategyId)
      : 'vp_zones';

    const vpSettings: VPZonesSRSettings = {
      ...DEFAULT_VP_ZONES_SETTINGS,
      pointValue: 100,
      tickSize: 0.01,
      allowFractionalQty: true,
      ...(body.vpSettings && typeof body.vpSettings === 'object' ? body.vpSettings : {}),
    };
    const strategyParams =
      body.strategyParams && typeof body.strategyParams === 'object'
        ? body.strategyParams
        : undefined;

    const writeStreamLine = (obj: Record<string, unknown>) => {
      if (!wantsStream || clientAborted || res.writableEnded) return;
      res.write(`${JSON.stringify(obj)}\n`);
    };

    const cacheKey = JSON.stringify({
      tf,
      fromIso,
      toIso,
      strategyId,
      vpSettings,
      strategyParams,
      pineCode: isPine ? pineCode : undefined,
    });
    const cached = backtestCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
      if (wantsStream) {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
        const cPayload = cached.payload;
        const cSum = (cPayload.summary || {}) as Record<string, number>;
        writeStreamLine({
          type: 'progress',
          phase: 'cached',
          progressPct: 100,
          barsProcessed: Number(cPayload.totalBarsProcessed || 0),
          tradesCount: Number(cSum.totalTrades || 0),
          netPnL: Number(cSum.netPnL || 0),
          finalEquity: Number(cSum.finalEquity || vpSettings.initialCapital),
          winRatePct: Number(cSum.winRatePct || 0),
          currentDate: String(cPayload.coverageEnd || toIso),
        });
        writeStreamLine({ type: 'done', result: cPayload });
        res.end();
        return;
      }
      res.json(cached.payload);
      return;
    }

    if (wantsStream) {
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
    }

    try {
      const fromDot = fromIso.replace(/-/g, '.');
      const toDot = toIso.replace(/-/g, '.');
      const fromTs = Math.floor(Date.parse(`${fromIso}T00:00:00Z`) / 1000) || 1072915200;
      const rawToTs = Math.floor(Date.parse(`${toIso}T23:59:59Z`) / 1000) || 1798761599;
      const effectiveToTs = Math.max(
        fromTs + 86400,
        Math.min(rawToTs, Math.floor(Date.now() / 1000))
      );

      // Load higher-timeframe bias bars if HTF > execution timeframe
      const htfMins = Math.max(1, Number(vpSettings.htfTimeframeMinutes || 15));
      const biasTf: Timeframe =
        htfMins >= 43200
          ? '1M'
          : htfMins >= 10080
          ? '1w'
          : htfMins >= 1440
          ? '1d'
          : htfMins >= 240
          ? '4h'
          : htfMins >= 60
          ? '1h'
          : htfMins >= 30
          ? '30m'
          : htfMins >= 15
          ? '15m'
          : htfMins >= 5
          ? '5m'
          : '1m';

      const tfSecMap: Record<string, number> = {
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
      const execSec = tfSecMap[tf] || 60;
      const biasSec = tfSecMap[biasTf] || 900;

      if (wantsStream) {
        writeStreamLine({
          type: 'progress',
          phase: biasSec > execSec ? 'bias' : 'scanning',
          progressPct: 1,
          barsProcessed: 0,
          tradesCount: 0,
          netPnL: 0,
          finalEquity: vpSettings.initialCapital,
          winRatePct: 0,
          currentDate: fromIso,
        });
      }

      const biasBars: VPCandle[] = [];
      if (biasSec > execSec) {
        const biasPath = await ensureKaggleXauusdFile(biasTf);
        await scanKaggleCsvRange(
          biasPath,
          fromDot,
          toDot,
          (line) => {
            const parsed = parseKaggleCsvLine(line);
            if (parsed) biasBars.push(parsed);
          },
          () => clientAborted
        );
      }

      if (clientAborted) return;

      const engine = createStreamingVPBotEngine({
        strategyId,
        biasBars,
        timeframe: tf,
        vpSettings,
        strategyParams,
        pineCode: isPine ? pineCode : undefined,
        maxStoredTrades: 2500,
      });

      const useMagnifier = Boolean(
        vpSettings.useSubBar1m && tf !== '1m' && typeof engine.stepSubBar1m === 'function'
      );
      const sourceTf = useMagnifier ? '1m' : tf;
      const csvPath = await ensureKaggleXauusdFile(sourceTf);
      const csvSizeBytes = Math.max(1, (await fs.promises.stat(csvPath).catch(() => null))?.size ?? 1);
      let barsProcessed = 0;
      let subBarsProcessed = 0;
      let lastBarTime = 0;
      let lastProgressAt = 0;
      let lastSnapshotAt = 0;

      const getBucketStartSec = (tSec: number): number => {
        if (tf === '1M') {
          const d = new Date(tSec * 1000);
          return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0) / 1000);
        }
        if (tf === '1w') {
          return Math.floor((tSec + 259200) / 604800) * 604800 - 259200;
        }
        return Math.floor(tSec / execSec) * execSec;
      };

      let curHtfBucket = -1;
      let curHtfBar: VPCandle | null = null;

      await scanKaggleCsvRange(
        csvPath,
        fromDot,
        toDot,
        (line) => {
          const parsed = parseKaggleCsvLine(line);
          if (!parsed) return;
          if (useMagnifier) {
            const bucketStart = getBucketStartSec(parsed.time);
            if (curHtfBar && bucketStart > curHtfBucket) {
              engine.pushBar(curHtfBar);
              barsProcessed += 1;
              curHtfBar = null;
            }
            if (!curHtfBar || bucketStart > curHtfBucket) {
              curHtfBucket = bucketStart;
              curHtfBar = {
                time: bucketStart,
                open: parsed.open,
                high: parsed.high,
                low: parsed.low,
                close: parsed.close,
                volume: parsed.volume,
              };
            } else {
              curHtfBar.high = Math.max(curHtfBar.high, parsed.high);
              curHtfBar.low = Math.min(curHtfBar.low, parsed.low);
              curHtfBar.close = parsed.close;
              curHtfBar.volume += parsed.volume;
            }
            engine.stepSubBar1m?.(parsed);
            subBarsProcessed += 1;
            lastBarTime = parsed.time;
          } else {
            engine.pushBar(parsed);
            barsProcessed += 1;
            lastBarTime = parsed.time;
          }
        },
        () => clientAborted,
        (bytesRead) => {
          if (!wantsStream || clientAborted) return;
          const now = Date.now();
          if (now - lastProgressAt < 120) return;
          lastProgressAt = now;

          const activeBars = useMagnifier ? Math.max(barsProcessed, subBarsProcessed > 0 ? 1 : 0) : barsProcessed;
          let progressPct: number;
          if (activeBars === 0) {
            progressPct = Math.min(8, Math.max(2, Math.round((bytesRead / csvSizeBytes) * 8)));
          } else {
            const spanRatio = Math.max(
              0,
              Math.min(1, (lastBarTime - fromTs) / Math.max(86400, effectiveToTs - fromTs))
            );
            progressPct = Math.min(99, Math.max(8, Math.round(8 + spanRatio * 91)));
          }

          const shouldAttachSnapshot =
            barsProcessed > 0 && now - lastSnapshotAt >= 280 && typeof engine.getSnapshot === 'function';
          if (shouldAttachSnapshot) lastSnapshotAt = now;
          const snap = shouldAttachSnapshot ? engine.getSnapshot?.() : null;

          writeStreamLine({
            type: 'progress',
            phase: activeBars === 0 ? 'scanning' : 'backtesting',
            progressPct,
            barsProcessed,
            tradesCount: snap?.totalTradesRecorded ?? 0,
            netPnL: snap?.summary.netPnL ?? 0,
            finalEquity: snap?.summary.finalEquity ?? vpSettings.initialCapital,
            winRatePct: snap?.summary.winRatePct ?? 0,
            currentDate:
              lastBarTime > 0
                ? new Date(lastBarTime * 1000).toISOString().slice(0, 10)
                : fromIso,
            ...(snap ? { partialResult: { symbol: 'XAUUSD', timeframe: tf, ...snap } } : {}),
          });
        }
      );

      if (clientAborted) return;

      if (useMagnifier && curHtfBar) {
        engine.pushBar(curHtfBar);
        barsProcessed += 1;
        curHtfBar = null;
      }

      const result = engine.finalize();
      if (result.totalBarsProcessed === 0) {
        const errMsg = `No XAUUSD Kaggle bars found between ${fromIso} and ${toIso} on ${tf}.`;
        if (wantsStream) {
          writeStreamLine({ type: 'error', error: errMsg });
          res.end();
        } else {
          res.status(404).json({ error: errMsg });
        }
        return;
      }

      const payload: Record<string, unknown> = {
        symbol: 'XAUUSD',
        timeframe: tf,
        ...result,
        elapsedMs: Date.now() - t0,
      };

      if (backtestCache.size >= 6) {
        const oldest = backtestCache.keys().next().value;
        if (oldest) backtestCache.delete(oldest);
      }
      backtestCache.set(cacheKey, { ts: Date.now(), payload });

      if (wantsStream) {
        writeStreamLine({
          type: 'progress',
          phase: 'finalizing',
          progressPct: 100,
          barsProcessed: result.totalBarsProcessed,
          tradesCount: result.totalTradesRecorded,
          netPnL: result.summary.netPnL,
          finalEquity: result.summary.finalEquity,
          winRatePct: result.summary.winRatePct,
          currentDate: result.coverageEnd || toIso,
        });
        writeStreamLine({ type: 'done', result: payload });
        res.end();
      } else {
        res.json(payload);
      }
    } catch (err) {
      if (!clientAborted) {
        const errMsg = err instanceof Error ? err.message : 'Full-dataset backtest engine error.';
        if (wantsStream && res.headersSent) {
          writeStreamLine({ type: 'error', error: errMsg });
          res.end();
        } else if (!res.headersSent) {
          res.status(502).json({ error: errMsg });
        }
      }
    }
  });

  app.post('/api/analyze-strategy', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured yet. Add GEMINI_API_KEY in Settings > Secrets to enable AI Strategy Audits.',
      });
      return;
    }

    const body = req.body as AnalyzeRequestBody | null;
    if (!body || typeof body !== 'object' || !body.strategyParams || !body.activeChallenge) {
      res.status(400).json({ error: 'Invalid backtest payload.' });
      return;
    }

    const safeSymbol = String(body.symbol || 'XAUUSD').slice(0, 24);
    const safeTF = String(body.timeframe || '5m').slice(0, 12);
    const userQuestion =
      typeof body.question === 'string' ? body.question.trim().slice(0, 600) : '';

    const systemInstruction = [
      'You are an institutional quantitative strategy auditor for TuxTrade, modeled on TradeRank auditable prompt engineering rules.',
      'Rules you must obey strictly:',
      '1. Use ONLY the pre-computed backtest statistics, optimizer grid results, and challenge rules provided in the prompt. Never invent numbers or prices.',
      '2. Evaluate in strict order: (a) Prop challenge drawdown & consistency survivability, (b) Long vs Short and UTC Session (Asia/London/NY) edge, (c) Optimizer comparison vs baseline, (d) Devil’s Advocate failure path.',
      '3. Be blunt and specific. Cite exact win rates, profit factors, pass/breach counts, and session PnLs from the JSON.',
      '4. Only recommend parameter values in recommendedPatch that align with the valid strategy fields and best verified optimizer findings.',
      '5. Keep recommendedPatch concise and realistic for FundingPips prop accounts (riskPct between 0.25 and 1.5, minRR between 1.5 and 3.5, maxDayTrades between 1 and 8).',
    ].join('\n');

    const promptPayload = {
      instrument: safeSymbol,
      timeframe: safeTF,
      activeChallenge: body.activeChallenge,
      currentStrategyParams: body.strategyParams,
      executionSettings: body.executionSettings || null,
      liveTradesDigest: body.tradesDigest || null,
      optimizerTopCandidates: Array.isArray(body.optimizerTop) ? body.optimizerTop.slice(0, 6) : [],
      allStrategiesBenchmark: Array.isArray(body.benchmarkSummary)
        ? body.benchmarkSummary.slice(0, 6)
        : [],
      userQuestion: userQuestion || 'Analyze my current strategy and find the strongest settings and entry filters to maximize FundingPips pass rate while minimizing breach risk.',
    };

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: JSON.stringify(promptPayload),
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              verdict: {
                type: Type.STRING,
                description: 'Must be PASS_READY, NEEDS_TUNING, or HIGH_BREACH_RISK.',
              },
              headline: {
                type: Type.STRING,
                description: 'Concise 1-sentence executive assessment of the strategy.',
              },
              directAnswer: {
                type: Type.STRING,
                description:
                  'Direct, grounded answer to userQuestion citing observed backtest metrics.',
              },
              rootCauseDiagnosis: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3-4 concrete findings backed by numbers from the payload.',
              },
              entryImprovements: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 actionable entry filter, session, or direction refinements.',
              },
              riskAndExitFixes: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2-3 Stop-Loss, Partial TP, Break-Even, and Risk% fixes.',
              },
              bearCaseWarnings: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2-3 Devil’s Advocate failure risks for FundingPips rules.',
              },
              recommendedPatch: {
                type: Type.OBJECT,
                properties: {
                  direction: { type: Type.STRING, description: 'both, long, or short' },
                  riskPct: { type: Type.NUMBER },
                  minRR: { type: Type.NUMBER },
                  autoBE: { type: Type.BOOLEAN },
                  partialTP: { type: Type.BOOLEAN },
                  htfBiasFilter: { type: Type.BOOLEAN },
                  atrRegimeGuard: { type: Type.BOOLEAN },
                  maxDayTrades: { type: Type.INTEGER },
                  ictLookback: { type: Type.INTEGER },
                  ictKillzone: { type: Type.BOOLEAN },
                  mssLookback: { type: Type.INTEGER },
                  mssConfirmBars: { type: Type.INTEGER },
                  crtBars: { type: Type.INTEGER },
                  srPivot: { type: Type.INTEGER },
                },
                required: [
                  'direction',
                  'riskPct',
                  'minRR',
                  'autoBE',
                  'partialTP',
                  'htfBiasFilter',
                  'atrRegimeGuard',
                  'maxDayTrades',
                ],
              },
            },
            required: [
              'verdict',
              'headline',
              'directAnswer',
              'rootCauseDiagnosis',
              'entryImprovements',
              'riskAndExitFixes',
              'bearCaseWarnings',
              'recommendedPatch',
            ],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Empty response returned from Gemini API.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({ analysis: parsed });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to analyze strategy with Gemini.';
      const status = msg.includes('403') || msg.includes('API_KEY') ? 403 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // BacktestStudio-style Quant Robustness Fixer (Gemini primary via GEMINI_API_KEY, deterministic quant fallback)
  const sanitizeRecommendedVpPatch = (raw: unknown): Partial<VPZonesSRSettings> => {
    if (!raw || typeof raw !== 'object') return {};
    const obj = raw as Record<string, unknown>;
    const patch: Partial<VPZonesSRSettings> = {};
    if (typeof obj.rr === 'number' && Number.isFinite(obj.rr)) {
      patch.rr = Math.min(6, Math.max(1, +obj.rr.toFixed(2)));
    }
    if (typeof obj.beR === 'number' && Number.isFinite(obj.beR)) {
      patch.beR = Math.min(3, Math.max(0, +obj.beR.toFixed(2)));
    }
    if (typeof obj.slBufferATR === 'number' && Number.isFinite(obj.slBufferATR)) {
      patch.slBufferATR = Math.min(2, Math.max(0.05, +obj.slBufferATR.toFixed(2)));
    }
    if (typeof obj.rvolMin === 'number' && Number.isFinite(obj.rvolMin)) {
      patch.rvolMin = Math.min(4, Math.max(0.5, +obj.rvolMin.toFixed(2)));
    }
    if (typeof obj.maxTradesPerDay === 'number' && Number.isFinite(obj.maxTradesPerDay)) {
      patch.maxTradesPerDay = Math.min(12, Math.max(1, Math.round(obj.maxTradesPerDay)));
    }
    if (typeof obj.useTrend === 'boolean') {
      patch.useTrend = obj.useTrend;
    }
    if (typeof obj.direction === 'string' && ['both', 'long', 'short'].includes(obj.direction)) {
      patch.direction = obj.direction as 'both' | 'long' | 'short';
    }
    return patch;
  };

  app.post('/api/audit-robustness', async (req: Request, res: Response) => {
    const body = req.body as {
      symbol?: string;
      timeframe?: string;
      strategyId?: string;
      strategyLabel?: string;
      verdict?: string;
      checks?: Array<Record<string, unknown>>;
      summary?: Record<string, unknown>;
      efficiency?: Record<string, unknown>;
      walkForward?: Record<string, unknown> | null;
      twoXFeeStress?: Record<string, unknown>;
      vpSettings?: Partial<VPZonesSRSettings>;
      pineCode?: string;
      question?: string;
    } | null;

    if (!body || typeof body !== 'object' || !Array.isArray(body.checks) || !body.summary) {
      res.status(400).json({ error: 'Invalid robustness audit payload.' });
      return;
    }

    const safeSymbol = String(body.symbol || 'XAUUSD').slice(0, 24);
    const safeTF = String(body.timeframe || '15m').slice(0, 12);
    const safeStratLabel = String(body.strategyLabel || body.strategyId || 'Strategy').slice(0, 80);
    const safePine = typeof body.pineCode === 'string' ? body.pineCode.slice(0, 80000) : '';
    const userQuestion =
      typeof body.question === 'string' && body.question.trim()
        ? body.question.trim().slice(0, 800)
        : 'Diagnose why failed or warned robustness checks occurred and recommend exact rule/risk/Pine fixes so all 5 deal-breakers pass without overfitting.';

    const buildDeterministicAudit = () => {
      const checks = body.checks || [];
      const failed = checks.filter((c) => c.status === 'FAIL' || c.status === 'WARN');
      const eff = (body.efficiency || {}) as Record<string, number>;
      const vp = (body.vpSettings || {}) as Partial<VPZonesSRSettings>;
      const patch: Partial<VPZonesSRSettings> = {};
      const rootCauses: string[] = [];
      const fixes: string[] = [];

      for (const c of failed) {
        rootCauses.push(`${String(c.title || c.id)}: ${String(c.observed || '')} — ${String(c.detail || '')}`);
      }
      if (rootCauses.length === 0) {
        rootCauses.push('All core deal-breakers and stability checks are holding on the audited window.');
      }

      if ((eff.reversedFrom1RCount ?? 0) >= 2 && (vp.beR ?? 1) === 0) {
        patch.beR = 1.0;
        fixes.push('Enable Break-Even @ 1.0R to lock entries that already reached +1.0R MFE before reversing.');
      }
      if ((eff.avgMaeR ?? 0) > 0.7 && (vp.slBufferATR ?? 0.25) < 0.35) {
        patch.slBufferATR = 0.35;
        fixes.push('Widen stop buffer slightly (0.35 ATR) to avoid tight stop sweeps before trend continuation.');
      }
      if (failed.some((c) => c.id === 'fees_doubled' || c.id === 'after_fees')) {
        patch.rr = Math.min(3.5, Math.max(2.2, Number(((vp.rr ?? 2) + 0.4).toFixed(2))));
        patch.maxTradesPerDay = Math.min(vp.maxTradesPerDay ?? 3, 2);
        fixes.push('Raise minimum target R:R and restrict daily trades to reduce commission/spread turnover drag.');
      }
      if (failed.some((c) => c.id === 'unseen_periods' || c.id === 'another_era')) {
        patch.useTrend = true;
        fixes.push('Enable HTF EMA bias alignment to filter counter-regime trades in unseen periods.');
      }
      if (fixes.length === 0) {
        fixes.push('Validate this configuration across at least two additional historical Kaggle year blocks with Dynamic Spread Stress enabled.');
      }

      return {
        provider: 'quant_engine',
        headline: `${safeStratLabel} audited as ${String(body.verdict || 'DIG_DEEPER')} on ${safeSymbol} ${safeTF}.`,
        diagnosis: userQuestion.includes('why')
          ? rootCauses.slice(0, 3).join(' ')
          : `Deterministic audit inspected ${checks.length} robustness checks, MAE/MFE edge ratio (${Number(eff.edgeRatio ?? 0).toFixed(2)}x), and fee stress sensitivity.`,
        rootCauses: rootCauses.slice(0, 5),
        fixes,
        recommendedSettingsPatch: patch,
        improvedPineCode: null as string | null,
        note: 'Add GEMINI_API_KEY in Settings > Secrets for AI Pine rewriting.',
      };
    };

    const auditPayload = JSON.stringify({
      instrument: safeSymbol,
      timeframe: safeTF,
      strategyLabel: safeStratLabel,
      verdict: body.verdict,
      summary: body.summary,
      twoXFeeStress: body.twoXFeeStress || null,
      walkForward: body.walkForward || null,
      efficiency: body.efficiency || null,
      checks: (body.checks || []).slice(0, 12),
      vpSettings: body.vpSettings || null,
      pineCode: safePine || null,
      question: userQuestion,
    });

    const systemPrompt = [
      'You are a senior quantitative systematic trader & Pine Script v5 architect.',
      'Analyze the BacktestStudio-style 11-check robustness report strictly using observed metrics.',
      'Return valid JSON ONLY (no markdown fences) with exact keys:',
      '{ "headline": string, "diagnosis": string, "rootCauses": string[], "fixes": string[], "recommendedSettingsPatch": { "rr"?: number, "beR"?: number, "slBufferATR"?: number, "rvolMin"?: number, "maxTradesPerDay"?: number, "useTrend"?: boolean, "direction"?: "both"|"long"|"short" }, "improvedPineCode": string | null }',
      'Only populate improvedPineCode if valid Pine Script v5 source was provided in pineCode and needs structural rule improvements.',
    ].join('\n');

    const ai = getGeminiClient();
    if (ai) {
      try {
        const geminiResp = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: auditPayload,
          config: {
            systemInstruction: systemPrompt,
            responseMimeType: 'application/json',
          },
        });
        const rawText = (geminiResp.text ?? '').trim();
        if (rawText) {
          const parsed = JSON.parse(rawText) as Record<string, unknown>;
          res.json({
            audit: {
              provider: 'gemini',
              headline: String(parsed.headline || ''),
              diagnosis: String(parsed.diagnosis || ''),
              rootCauses: Array.isArray(parsed.rootCauses) ? parsed.rootCauses.map(String) : [],
              fixes: Array.isArray(parsed.fixes) ? parsed.fixes.map(String) : [],
              recommendedSettingsPatch: sanitizeRecommendedVpPatch(parsed.recommendedSettingsPatch),
              improvedPineCode:
                typeof parsed.improvedPineCode === 'string' && parsed.improvedPineCode.trim()
                  ? parsed.improvedPineCode.slice(0, 80000)
                  : null,
            },
          });
          return;
        }
      } catch {
        // Fall through cleanly to deterministic quant diagnosis
      }
    }

    res.json({ audit: buildDeterministicAudit() });
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(
    (
      err: unknown,
      _req: Request,
      res: Response,
      next: (err?: unknown) => void
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const message = err instanceof Error ? err.message : 'Internal server error.';
      res.status(500).json({ error: message });
    }
  );

  return app;
}

async function startServer() {
  const app = createApiApp();

  if (!isProd) {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = (await import(vitePkg)) as typeof import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TuxTrade server listening on http://0.0.0.0:${PORT}`);
  });
}

if (!isVercel && process.env.TUXTRADE_NO_LISTEN !== '1') {
  void startServer();
}
