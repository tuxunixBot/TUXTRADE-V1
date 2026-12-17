import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CrosshairMode,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';
import type {
  ClosedTrade,
  DrawingItem,
  DrawPoint,
  DrawTool,
  IndicatorFlags,
  OHLCBar,
  OpenPosition,
  StrategyOverlayLine,
  SubPaneMode,
  Timeframe,
} from '../types/trading';
import {
  calcATRAt,
  calcBBArray,
  calcEMAArray,
  calcMACDArray,
  calcRSIArray,
  calcSessionVWAP,
  getFPTradingDayKey,
} from '../utils/indicators';
import { formatUnixTime, tfSeconds } from '../utils/marketData';
import { detectCandlestickPatternAt, detectVisiblePatterns } from '../utils/patterns';
import {
  DRAW_COLOR_PALETTE,
  hitTestDrawingItems,
  renderUserDrawingsCanvas,
  resolvePositionStopPrice,
  snapPointToCandleOHLC,
} from '../utils/chartDrawings';
import { Eye, EyeOff } from 'lucide-react';

export interface ChartWorkspaceHandle {
  resetChartData: (bars: OHLCBar[], snapLatest?: boolean) => void;
  updateLatestBar: (bar: OHLCBar) => void;
  setMarkersAndLines: (
    trades: ClosedTrade[],
    openPos: OpenPosition | null,
    strategyLines: StrategyOverlayLine[]
  ) => void;
  snapToLatestCandle: (countOverride?: number) => void;
  jumpToBarWindow: (bars: OHLCBar[], trade: ClosedTrade) => void;
  fitChart: () => void;
  forceRedrawOverlays: () => void;
}

interface ChartWorkspaceProps {
  chartTitle: string;
  dataSourceLabel: string;
  activeTF: Timeframe;
  onSwitchTimeframe: (tf: Timeframe) => void;
  allBars: OHLCBar[];
  visibleCount: number;
  showSessions: boolean;
  indicators: IndicatorFlags;
  onToggleIndicator: (key: keyof IndicatorFlags) => void;
  subPaneMode: SubPaneMode;
  onSelectSubPane: (m: SubPaneMode) => void;
  drawTool: DrawTool;
  onChangeDrawTool: (tool: DrawTool) => void;
  drawings: DrawingItem[];
  onChangeDrawings: (next: DrawingItem[]) => void;
  selectedDrawIdx: number;
  onSelectDrawIdx: (idx: number) => void;
  magnetSnap?: boolean;
  drawColor?: string;
  onHideAllOverlays?: () => void;
  isPlaying: boolean;
  isInstantRunning?: boolean;
  onStepBars: (n: number) => void;
  onTogglePlay: () => void;
  onQuickTrade: (side: 'LONG' | 'SHORT') => void;
  onQuickClose: () => void;
  hasOpenPosition: boolean;
}

const TIMEFRAMES: { id: Timeframe; label: string }[] = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '30m', label: '30m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
  { id: '1w', label: '1W' },
  { id: '1M', label: '1M' },
];

const OVERLAY_CHIPS: { key: keyof IndicatorFlags; label: string }[] = [
  { key: 'fvg', label: 'FVGs' },
  { key: 'pdhl', label: 'PDH / PDL' },
  { key: 'swings', label: 'BSL / SSL' },
  { key: 'patterns', label: 'Patterns' },
  { key: 'ema20', label: 'EMA 20' },
  { key: 'ema50', label: 'EMA 50' },
  { key: 'ema200', label: 'EMA 200' },
  { key: 'bb', label: 'BB' },
  { key: 'vwap', label: 'VWAP' },
];

export const ChartWorkspace = forwardRef<ChartWorkspaceHandle, ChartWorkspaceProps>(function ChartWorkspace(
  {
    chartTitle,
    dataSourceLabel,
    activeTF,
    onSwitchTimeframe,
    allBars,
    visibleCount,
    showSessions,
    indicators,
    onToggleIndicator,
    subPaneMode,
    onSelectSubPane,
    drawTool,
    onChangeDrawTool,
    drawings,
    onChangeDrawings,
    selectedDrawIdx,
    onSelectDrawIdx,
    magnetSnap = false,
    drawColor = DRAW_COLOR_PALETTE[0],
    onHideAllOverlays,
    isPlaying,
    isInstantRunning = false,
    onStepBars,
    onTogglePlay,
    onQuickTrade,
    onQuickClose,
    hasOpenPosition,
  },
  ref
) {
  const stageRef = useRef<HTMLDivElement>(null);
  const priceChartElRef = useRef<HTMLDivElement>(null);
  const sessionCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const subWrapRef = useRef<HTMLDivElement>(null);
  const subChartElRef = useRef<HTMLDivElement>(null);

  const priceChartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const subChartRef = useRef<IChartApi | null>(null);

  const indSeriesRef = useRef<{
    ema20: ISeriesApi<'Line'>;
    ema50: ISeriesApi<'Line'>;
    ema200: ISeriesApi<'Line'>;
    bbUp: ISeriesApi<'Line'>;
    bbLow: ISeriesApi<'Line'>;
    vwap: ISeriesApi<'Line'>;
  } | null>(null);

  const subSeriesRef = useRef<{
    rsi: ISeriesApi<'Line'>;
    macdLine: ISeriesApi<'Line'>;
    macdSig: ISeriesApi<'Line'>;
    macdHist: ISeriesApi<'Histogram'>;
    volHist: ISeriesApi<'Histogram'>;
  } | null>(null);

  const posPriceLinesRef = useRef<IPriceLine[]>([]);
  const stratPriceLinesRef = useRef<IPriceLine[]>([]);

  const [chartHeight, setChartHeight] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth < 640 ? 340 : 440
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hollowCandles, setHollowCandles] = useState(false);
  const [isResizing, setIsResizing] = useState(false);

  const renderedBarsRef = useRef<OHLCBar[]>([]);
  const subLenRef = useRef<number>(0);

  const stateRef = useRef({
    allBars,
    visibleCount,
    activeTF,
    showSessions,
    indicators,
    subPaneMode,
    drawTool,
    drawings,
    selectedDrawIdx,
    isInstantRunning,
  });
  stateRef.current = {
    allBars,
    visibleCount,
    activeTF,
    showSessions,
    indicators,
    subPaneMode,
    drawTool,
    drawings,
    selectedDrawIdx,
    isInstantRunning,
  };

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
  const lastViewportSigRef = useRef('');
  const overlayRafRef = useRef(0);
  const prevStageSizeRef = useRef({ w: 0, h: 0 });
  const lastIndRecomputeAtRef = useRef(0);
  const lastSubPaneModeRef = useRef<SubPaneMode>(subPaneMode);
  const lastMarkersSigRef = useRef('');

  const { atrText, subReadout, latestPattern } = useMemo(() => {
    if (!visibleCount || !allBars.length) {
      return { atrText: 'ATR(14): —', subReadout: '—', latestPattern: null };
    }
    const vc = Math.min(visibleCount, allBars.length);
    const atr = calcATRAt(allBars, vc - 1, 14);
    const atrStr = `ATR(14): ${atr.toFixed(2)}`;
    const pat = indicators.patterns ? detectCandlestickPatternAt(allBars, vc - 1) : null;

    const tailStart = Math.max(0, vc - 250);
    const tail = allBars.slice(tailStart, vc);
    let subStr = '';
    if (subPaneMode === 'rsi') {
      const r = calcRSIArray(tail, 14);
      subStr = r.length ? `RSI: ${r[r.length - 1].value.toFixed(1)}` : 'RSI: —';
    } else if (subPaneMode === 'macd') {
      const m = calcMACDArray(tail);
      subStr = m.line.length ? `MACD: ${m.line[m.line.length - 1].value.toFixed(2)}` : 'MACD: —';
    } else if (subPaneMode === 'vol') {
      subStr = `Vol: ${tail[tail.length - 1].volume.toLocaleString()}`;
    }
    return { atrText: atrStr, subReadout: subStr, latestPattern: pat };
  }, [allBars, visibleCount, subPaneMode, indicators.patterns]);

  const findBarIndexByTime = useCallback((time: number): number => {
    const bars = renderedBarsRef.current;
    const vc = bars.length;
    const tf = stateRef.current.activeTF;
    if (!vc) return 0;
    let lo = 0;
    let hi = vc - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (bars[mid].time === time) return mid;
      if (bars[mid].time < time) lo = mid + 1;
      else hi = mid - 1;
    }
    const lastTime = bars[vc - 1].time;
    return time > lastTime ? vc - 1 + (time - lastTime) / tfSeconds(tf) : Math.max(0, lo);
  }, []);

  const snapToLatestCandle = useCallback((countOverride?: number) => {
    const chart = priceChartRef.current;
    if (!chart) return;
    const vc = countOverride ?? renderedBarsRef.current.length;
    if (vc <= 0) return;
    chart.priceScale('right').applyOptions({ autoScale: true });
    chart.timeScale().applyOptions({ rightOffset: 5 });
    const windowSize = Math.min(vc, 110);
    chart.timeScale().setVisibleLogicalRange({
      from: Math.max(0, vc - windowSize),
      to: vc + 5,
    });
    lastViewportSigRef.current = '';
  }, []);

  const drawSessionsAndOverlays = useCallback(() => {
    const canvas = sessionCanvasRef.current;
    const chart = priceChartRef.current;
    const series = candleSeriesRef.current;
    if (!canvas || !chart || !series) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const bars = renderedBarsRef.current;
    const vc = bars.length;
    const { activeTF: tf, showSessions: showS, indicators: ind } = stateRef.current;
    if (!vc) return;

    const plotW = chart.timeScale().width();
    const plotH = canvas.height - 28;
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range || plotW <= 0 || plotH <= 0) return;

    const fromIdx = Math.max(0, Math.floor(range.from));
    const toIdx = Math.min(vc - 1, Math.ceil(range.to));
    const visibleSpan = Math.max(1, range.to - range.from);
    const stepPx = plotW / visibleSpan;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, plotH);
    ctx.clip();

    // Only draw session bands when zoomed closely enough that candles are distinct (prevents solid wash when zoomed out)
    if (showS && tf !== '1d' && tf !== '1w' && tf !== '1M' && visibleSpan < 340 && stepPx >= 1.5) {
      const drawBand = (h1: number, h2: number, fill: string, textCol: string, lbl: string) => {
        let runS: number | null = null;
        for (let i = fromIdx; i <= toIdx; i++) {
          const hr = new Date(bars[i].time * 1000).getUTCHours();
          const inside = hr >= h1 && hr < h2;
          if (inside && runS === null) runS = i;
          if ((!inside || i === toIdx) && runS !== null) {
            const endI = inside ? i : i - 1;
            const x1 = chart.timeScale().logicalToCoordinate(runS as never) ?? 0;
            const x2 = (chart.timeScale().logicalToCoordinate(endI as never) ?? plotW) + stepPx;
            ctx.fillStyle = fill;
            ctx.fillRect(x1, 0, Math.max(2, x2 - x1), plotH);
            if (x2 - x1 > 34) {
              ctx.fillStyle = textCol;
              ctx.font = 'bold 10px "Plus Jakarta Sans", sans-serif';
              ctx.fillText(lbl, x1 + 5, 14);
            }
            runS = null;
          }
        }
      };

      drawBand(0, 7, 'rgba(99, 102, 241, 0.07)', 'rgba(129, 140, 248, 0.75)', 'ASIA');
      drawBand(7, 13, 'rgba(245, 158, 11, 0.07)', 'rgba(251, 191, 36, 0.75)', 'LONDON');
      drawBand(13, 21, 'rgba(16, 185, 129, 0.07)', 'rgba(52, 211, 153, 0.75)', 'NY');
    }

    if (ind.fvg && visibleSpan < 450) {
      const startFVG = Math.max(2, fromIdx - 40);
      const endFVG = Math.min(vc, toIdx + 5);
      for (let i = startFVG; i < endFVG; i++) {
        const b0 = bars[i - 2];
        const b2 = bars[i];
        const isBull = b2.low > b0.high;
        const isBear = b2.high < b0.low;
        if (!isBull && !isBear) continue;

        const top = isBull ? b2.low : b0.low;
        const bot = isBull ? b0.high : b2.high;
        let endIdx = Math.min(vc - 1, i + 120);
        for (let j = i + 1; j <= endIdx; j++) {
          if (isBull && bars[j].low <= bot) {
            endIdx = j;
            break;
          }
          if (isBear && bars[j].high >= top) {
            endIdx = j;
            break;
          }
        }
        if (endIdx < fromIdx || i - 2 > toIdx) continue;

        const x1 = chart.timeScale().logicalToCoordinate((i - 2) as never);
        const x2 = chart.timeScale().logicalToCoordinate(endIdx as never) ?? plotW;
        const y1 = series.priceToCoordinate(top);
        const y2 = series.priceToCoordinate(bot);

        if (x1 !== null && y1 !== null && y2 !== null) {
          ctx.fillStyle = isBull ? 'rgba(16,185,129,0.13)' : 'rgba(239,68,68,0.13)';
          ctx.fillRect(
            x1,
            Math.min(y1, y2),
            Math.max(6, (x2 || plotW) - x1),
            Math.max(2, Math.abs(y2 - y1))
          );
        }
      }
    }

    if (ind.pdhl && vc > 20) {
      const curDay = getFPTradingDayKey(bars[vc - 1].time);
      let pdh = -Infinity;
      let pdl = Infinity;
      let foundPrev = false;

      for (let i = vc - 1; i >= Math.max(0, vc - 600); i--) {
        const dk = getFPTradingDayKey(bars[i].time);
        if (dk === curDay - 1) {
          if (bars[i].high > pdh) pdh = bars[i].high;
          if (bars[i].low < pdl) pdl = bars[i].low;
          foundPrev = true;
        } else if (dk < curDay - 1 && foundPrev) {
          break;
        }
      }

      if (foundPrev) {
        const pairs: [number, string, string][] = [
          [pdh, '#f59e0b', 'PDH'],
          [pdl, '#38bdf8', 'PDL'],
        ];
        pairs.forEach(([px, col, lbl]) => {
          const y = series.priceToCoordinate(px);
          if (y !== null) {
            ctx.strokeStyle = col;
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(plotW, y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = col;
            ctx.font = 'bold 10px "JetBrains Mono", monospace';
            ctx.fillText(`${lbl} ${px.toFixed(2)}`, plotW - 96, y - 4);
          }
        });
      }
    }

    if (ind.swings && vc > 15 && visibleSpan < 450) {
      const p = 5;
      for (let i = Math.max(p, fromIdx); i <= Math.min(vc - 1 - p, toIdx); i++) {
        let isH = true;
        let isL = true;
        for (let k = 1; k <= p; k++) {
          if (bars[i].high <= bars[i - k].high || bars[i].high <= bars[i + k].high) isH = false;
          if (bars[i].low >= bars[i - k].low || bars[i].low >= bars[i + k].low) isL = false;
        }
        const x = chart.timeScale().logicalToCoordinate(i as never);
        if (x === null) continue;
        if (isH) {
          const y = series.priceToCoordinate(bars[i].high);
          if (y !== null) {
            ctx.fillStyle = '#ef4444';
            ctx.beginPath();
            ctx.arc(x, y - 6, 3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        if (isL) {
          const y = series.priceToCoordinate(bars[i].low);
          if (y !== null) {
            ctx.fillStyle = '#10b981';
            ctx.beginPath();
            ctx.arc(x, y + 6, 3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    if (ind.patterns && vc > 5 && visibleSpan < 220 && stepPx >= 3) {
      const hits = detectVisiblePatterns(bars, fromIdx, toIdx);
      ctx.font = 'bold 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      let lastDrawnX = -999;
      for (const hit of hits) {
        const x = chart.timeScale().logicalToCoordinate(hit.idx as never);
        if (x === null || Math.abs(x - lastDrawnX) < 34) continue;
        const bar = bars[hit.idx];
        const anchorPx = hit.bias === 'bear' ? bar.high : bar.low;
        const y = series.priceToCoordinate(anchorPx);
        if (y === null) continue;
        const labelY = hit.bias === 'bear' ? Math.max(14, y - 10) : Math.min(plotH - 6, y + 16);
        ctx.fillStyle =
          hit.bias === 'bull'
            ? 'rgba(52, 211, 153, 0.92)'
            : hit.bias === 'bear'
            ? 'rgba(248, 113, 113, 0.92)'
            : 'rgba(148, 163, 184, 0.85)';
        ctx.fillText(hit.shortLabel, x, labelY);
        lastDrawnX = x;
      }
      ctx.textAlign = 'left';
    }

    ctx.restore();
  }, []);

  const timePriceToScreen = useCallback(
    (pt: DrawPoint): { x: number; y: number } | null => {
      const chart = priceChartRef.current;
      const series = candleSeriesRef.current;
      if (!chart || !series) return null;
      const x = chart.timeScale().logicalToCoordinate(findBarIndexByTime(pt.time) as never);
      const y = series.priceToCoordinate(pt.price);
      return x === null || y === null ? null : { x, y };
    },
    [findBarIndexByTime]
  );

  const screenToTimePrice = useCallback((x: number, y: number): DrawPoint | null => {
    const chart = priceChartRef.current;
    const series = candleSeriesRef.current;
    const bars = renderedBarsRef.current;
    const vc = bars.length;
    const tf = stateRef.current.activeTF;
    if (!chart || !series || !vc) return null;

    const logical = chart.timeScale().coordinateToLogical(x);
    const price = series.coordinateToPrice(y);
    if (logical === null || price === null) return null;

    let time: number;
    if (logical >= vc - 1) {
      time = bars[vc - 1].time + Math.round((logical - (vc - 1)) * tfSeconds(tf));
    } else if (logical <= 0) {
      time = bars[0].time + Math.round(logical * tfSeconds(tf));
    } else {
      time = bars[Math.round(logical)].time;
    }
    const rawPt: DrawPoint = { time, price };
    if (magnetSnap) {
      return snapPointToCandleOHLC(rawPt, bars, (p) => series.priceToCoordinate(p), 36);
    }
    return rawPt;
  }, [magnetSnap]);

  const drawUserDrawings = useCallback(() => {
    const canvas = drawCanvasRef.current;
    const chart = priceChartRef.current;
    if (!canvas || !chart) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const plotW = chart.timeScale().width();
    const plotH = canvas.height - 28;
    if (plotW <= 0 || plotH <= 0) return;

    const { drawings: curDrawings, selectedDrawIdx: selIdx, drawTool: tool, activeTF: tf } = stateRef.current;
    renderUserDrawingsCanvas({
      ctx,
      plotW,
      plotH,
      drawings: curDrawings,
      pendingDrawing: pendingDrawRef.current,
      selectedDrawIdx: selIdx,
      drawTool: tool,
      touchCursor: touchCursorRef.current,
      toScreen: timePriceToScreen,
      bars: renderedBarsRef.current,
      stepSec: tfSeconds(tf),
    });
  }, [timePriceToScreen]);

  const recomputeIndicators = useCallback((barsOverride?: OHLCBar[]) => {
    const chartBars = barsOverride || renderedBarsRef.current;
    const { indicators: ind, subPaneMode: sp } = stateRef.current;
    const indS = indSeriesRef.current;
    const subS = subSeriesRef.current;
    const vc = chartBars.length;
    if (!indS || !subS || !vc) return;

    // Limit overlay & sub-pane indicator series to the last 2,500 visible bars so multi-year backtests stay instant and crisp
    const tailStart = Math.max(0, vc - 2500);
    const vis = chartBars.slice(tailStart, vc);
    subLenRef.current = vis.length;

    indS.ema20.applyOptions({ visible: ind.ema20 });
    if (ind.ema20) indS.ema20.setData(calcEMAArray(vis, 20) as never);

    indS.ema50.applyOptions({ visible: ind.ema50 });
    if (ind.ema50) indS.ema50.setData(calcEMAArray(vis, 50) as never);

    indS.ema200.applyOptions({ visible: ind.ema200 });
    if (ind.ema200) indS.ema200.setData(calcEMAArray(vis, 200) as never);

    indS.bbUp.applyOptions({ visible: ind.bb });
    indS.bbLow.applyOptions({ visible: ind.bb });
    if (ind.bb) {
      const bb = calcBBArray(vis);
      indS.bbUp.setData(bb.up as never);
      indS.bbLow.setData(bb.low as never);
    }

    indS.vwap.applyOptions({ visible: ind.vwap });
    if (ind.vwap) indS.vwap.setData(calcSessionVWAP(vis) as never);

    if (lastSubPaneModeRef.current !== sp) {
      subS.rsi.setData([]);
      subS.macdLine.setData([]);
      subS.macdSig.setData([]);
      subS.macdHist.setData([]);
      subS.volHist.setData([]);
      lastSubPaneModeRef.current = sp;
    }

    if (sp === 'rsi') {
      subS.rsi.setData(calcRSIArray(vis, 14) as never);
    } else if (sp === 'macd') {
      const m = calcMACDArray(vis);
      subS.macdLine.setData(m.line as never);
      subS.macdSig.setData(m.sig as never);
      subS.macdHist.setData(m.hist as never);
    } else if (sp === 'vol') {
      subS.volHist.setData(
        vis.map((b) => ({
          time: b.time as Time,
          value: b.volume,
          color: b.close >= b.open ? 'rgba(16,185,129,0.55)' : 'rgba(239,68,68,0.55)',
        }))
      );
    }

    const pRange = priceChartRef.current?.timeScale().getVisibleLogicalRange();
    if (pRange && sp !== 'none' && subChartRef.current) {
      const offset = Math.max(0, vc - vis.length);
      subChartRef.current.timeScale().setVisibleLogicalRange({
        from: pRange.from - offset,
        to: pRange.to - offset,
      });
    }
    lastIndRecomputeAtRef.current = performance.now();
  }, []);

  const scheduleOverlayRedraw = useCallback(() => {
    if (overlayRafRef.current) return;
    overlayRafRef.current = requestAnimationFrame(() => {
      overlayRafRef.current = 0;
      const stage = stageRef.current;
      const vc = renderedBarsRef.current.length;
      if (vc > 0 && stage && stage.clientWidth > 0 && stage.clientHeight > 0) {
        drawSessionsAndOverlays();
        drawUserDrawings();
      }
    });
  }, [drawSessionsAndOverlays, drawUserDrawings]);

  const resizeCharts = useCallback(() => {
    const stage = stageRef.current;
    const pChart = priceChartRef.current;
    const sChart = subChartRef.current;
    const sWrap = subWrapRef.current;
    if (!stage || !pChart) return;
    const rawW = stage.clientWidth || priceChartElRef.current?.parentElement?.clientWidth || 0;
    const rawH = stage.clientHeight || (typeof window !== 'undefined' && window.innerWidth < 768 ? 340 : 440);
    const w = Math.max(260, rawW);
    const h = Math.max(220, rawH);

    const prev = prevStageSizeRef.current;
    prevStageSizeRef.current = { w, h };

    pChart.resize(w, h);
    if (sessionCanvasRef.current) {
      sessionCanvasRef.current.width = w;
      sessionCanvasRef.current.height = h;
      sessionCanvasRef.current.style.width = `${w}px`;
      sessionCanvasRef.current.style.height = `${h}px`;
    }
    if (drawCanvasRef.current) {
      drawCanvasRef.current.width = w;
      drawCanvasRef.current.height = h;
      drawCanvasRef.current.style.width = `${w}px`;
      drawCanvasRef.current.style.height = `${h}px`;
    }
    if (sChart && sWrap) {
      const sw = Math.max(260, sWrap.clientWidth || w);
      sChart.resize(sw, 95);
    }
    lastViewportSigRef.current = '';
    if (prev.w === 0 && w > 0 && renderedBarsRef.current.length > 0) {
      snapToLatestCandle(renderedBarsRef.current.length);
    }
    scheduleOverlayRedraw();
  }, [scheduleOverlayRedraw, snapToLatestCandle]);

  useEffect(() => {
    const pEl = priceChartElRef.current;
    const sEl = subChartElRef.current;
    const stage = stageRef.current;
    if (!pEl || !sEl || !stage) return;

    const initW = Math.max(280, stage.clientWidth || (typeof window !== 'undefined' ? window.innerWidth - 32 : 720));
    const initH = Math.max(240, stage.clientHeight || (typeof window !== 'undefined' && window.innerWidth < 768 ? 340 : 440));

    const baseOpts = {
      width: initW,
      height: initH,
      layout: { background: { color: 'transparent' }, textColor: '#cbd5e1' },
      grid: {
        vertLines: { color: 'rgba(42, 53, 71, 0.35)' },
        horzLines: { color: 'rgba(42, 53, 71, 0.35)' },
      },
      crosshair: { mode: CrosshairMode.Normal },
      timeScale: {
        borderColor: '#1b2434',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 5,
        minBarSpacing: 1,
      },
      rightPriceScale: { borderColor: '#1b2434', autoScale: true },
    };

    const pChart = createChart(pEl, baseOpts);
    const candle = pChart.addCandlestickSeries({
      upColor: '#4fdf8f',
      downColor: '#e5404a',
      borderVisible: false,
      wickUpColor: '#4fdf8f',
      wickDownColor: '#e5404a',
    });

    const ema20 = pChart.addLineSeries({ color: '#84ceff', lineWidth: 2, visible: false, priceLineVisible: false });
    const ema50 = pChart.addLineSeries({ color: '#dd9138', lineWidth: 2, visible: false, priceLineVisible: false });
    const ema200 = pChart.addLineSeries({ color: '#c084fc', lineWidth: 2, visible: false, priceLineVisible: false });
    const bbUp = pChart.addLineSeries({ color: '#64748b', lineWidth: 1, lineStyle: 2, visible: false, priceLineVisible: false });
    const bbLow = pChart.addLineSeries({ color: '#64748b', lineWidth: 1, lineStyle: 2, visible: false, priceLineVisible: false });
    const vwap = pChart.addLineSeries({ color: '#ec4899', lineWidth: 2, visible: false, priceLineVisible: false });

    const sChart = createChart(sEl, {
      ...baseOpts,
      height: 95,
      layout: { background: { color: '#070a11' }, textColor: '#94a3b8' },
      timeScale: { visible: false, borderColor: '#1b2434', rightOffset: 5, minBarSpacing: 1 },
      rightPriceScale: { borderColor: '#1b2434' },
    });

    const rsi = sChart.addLineSeries({ color: '#a855f7', lineWidth: 2, priceLineVisible: false });
    const macdLine = sChart.addLineSeries({ color: '#38bdf8', lineWidth: 2, priceLineVisible: false });
    const macdSig = sChart.addLineSeries({ color: '#f59e0b', lineWidth: 2, priceLineVisible: false });
    const macdHist = sChart.addHistogramSeries({ priceLineVisible: false });
    const volHist = sChart.addHistogramSeries({ priceLineVisible: false });

    priceChartRef.current = pChart;
    candleSeriesRef.current = candle;
    indSeriesRef.current = { ema20, ema50, ema200, bbUp, bbLow, vwap };
    subChartRef.current = sChart;
    subSeriesRef.current = { rsi, macdLine, macdSig, macdHist, volHist };

    pChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (range && stateRef.current.subPaneMode !== 'none') {
        const offset = Math.max(0, renderedBarsRef.current.length - subLenRef.current);
        sChart.timeScale().setVisibleLogicalRange({
          from: range.from - offset,
          to: range.to - offset,
        });
      }
      scheduleOverlayRedraw();
    });

    const ro = new ResizeObserver(resizeCharts);
    ro.observe(stage);

    requestAnimationFrame(resizeCharts);

    return () => {
      if (overlayRafRef.current) {
        cancelAnimationFrame(overlayRafRef.current);
        overlayRafRef.current = 0;
      }
      ro.disconnect();
      pChart.remove();
      sChart.remove();
      priceChartRef.current = null;
      candleSeriesRef.current = null;
      subChartRef.current = null;
    };
  }, [resizeCharts, scheduleOverlayRedraw]);

  useEffect(() => {
    if (isInstantRunning) return;
    if (isPlaying && performance.now() - lastIndRecomputeAtRef.current < 260) {
      lastViewportSigRef.current = '';
      scheduleOverlayRedraw();
      return;
    }
    recomputeIndicators();
    lastViewportSigRef.current = '';
    scheduleOverlayRedraw();
  }, [visibleCount, indicators, subPaneMode, isInstantRunning, isPlaying, recomputeIndicators, scheduleOverlayRedraw]);

  useEffect(() => {
    if (subPaneMode !== 'none') {
      requestAnimationFrame(resizeCharts);
    }
  }, [subPaneMode, resizeCharts]);

  useEffect(() => {
    lastViewportSigRef.current = '';
    scheduleOverlayRedraw();
  }, [showSessions, drawings, selectedDrawIdx, drawTool, activeTF, scheduleOverlayRedraw]);

  useImperativeHandle(ref, () => ({
    resetChartData: (bars: OHLCBar[], snapLatest = true) => {
      if (!candleSeriesRef.current || !priceChartRef.current) return;
      // Keep chart series fast and responsive; use lighter cap on mobile browsers to preserve GPU/renderer memory
      const maxChartBars =
        typeof window !== 'undefined' && window.innerWidth < 768 ? 3500 : 12000;
      const chartBars =
        bars.length > maxChartBars ? bars.slice(bars.length - maxChartBars) : bars.slice();
      renderedBarsRef.current = chartBars;
      candleSeriesRef.current.setData(chartBars as never);
      candleSeriesRef.current.setMarkers([]);
      if (snapLatest) {
        snapToLatestCandle(chartBars.length);
        requestAnimationFrame(() => snapToLatestCandle(renderedBarsRef.current.length));
      }
      lastMarkersSigRef.current = '';
      recomputeIndicators(chartBars);
      lastViewportSigRef.current = '';
      scheduleOverlayRedraw();
    },
    updateLatestBar: (bar: OHLCBar) => {
      if (!candleSeriesRef.current) return;
      const cur = renderedBarsRef.current;
      const maxChartBars =
        typeof window !== 'undefined' && window.innerWidth < 768 ? 3500 : 12000;
      if (cur.length > 0 && cur[cur.length - 1].time === bar.time) {
        cur[cur.length - 1] = bar;
      } else {
        cur.push(bar);
        if (cur.length > maxChartBars + 400) {
          cur.splice(0, cur.length - maxChartBars);
        }
      }
      candleSeriesRef.current.update(bar as never);
      scheduleOverlayRedraw();
    },
    setMarkersAndLines: (
      trades: ClosedTrade[],
      openPos: OpenPosition | null,
      strategyLines: StrategyOverlayLine[]
    ) => {
      const series = candleSeriesRef.current;
      if (!series) return;

      const lastTrade = trades.length > 0 ? trades[trades.length - 1] : null;
      const sig = `${trades.length}|${lastTrade?.exitTime ?? 0}|${openPos ? `${openPos.side}:${openPos.entryTime}:${openPos.sl}:${openPos.tp}:${openPos.movedBE}` : 'flat'}|${strategyLines.map((s) => `${s.title}:${s.price}`).join(',')}`;
      if (sig === lastMarkersSigRef.current) return;
      lastMarkersSigRef.current = sig;

      const chartBars = renderedBarsRef.current;
      const minChartTime = chartBars.length > 0 ? chartBars[0].time : 0;

      const markers: SeriesMarker<Time>[] = [];
      trades.slice(-150).forEach((t) => {
        if (t.entryTime >= minChartTime) {
          markers.push({
            time: t.entryTime as Time,
            position: t.side === 'LONG' ? 'belowBar' : 'aboveBar',
            color: t.side === 'LONG' ? '#10b981' : '#ef4444',
            shape: t.side === 'LONG' ? 'arrowUp' : 'arrowDown',
            text: t.side,
          });
        }
        if (t.exitTime >= minChartTime) {
          markers.push({
            time: t.exitTime as Time,
            position: t.side === 'LONG' ? 'aboveBar' : 'belowBar',
            color: '#f59e0b',
            shape: 'circle',
            text: 'EXIT',
          });
        }
      });

      if (openPos && openPos.entryTime >= minChartTime) {
        markers.push({
          time: openPos.entryTime as Time,
          position: openPos.side === 'LONG' ? 'belowBar' : 'aboveBar',
          color: openPos.side === 'LONG' ? '#10b981' : '#ef4444',
          shape: openPos.side === 'LONG' ? 'arrowUp' : 'arrowDown',
          text: openPos.side,
        });
      }

      markers.sort((a, b) => Number(a.time) - Number(b.time));
      series.setMarkers(markers);

      posPriceLinesRef.current.forEach((l) => series.removePriceLine(l));
      posPriceLinesRef.current = [];
      if (openPos) {
        posPriceLinesRef.current.push(
          series.createPriceLine({
            price: openPos.entryPrice,
            color: '#3b82f6',
            lineWidth: 1,
            lineStyle: 2,
            axisLabelVisible: true,
            title: `${openPos.side} (${openPos.units})`,
          })
        );
        if (openPos.sl) {
          posPriceLinesRef.current.push(
            series.createPriceLine({
              price: openPos.sl,
              color: openPos.movedBE ? '#f59e0b' : '#ef4444',
              lineWidth: 1,
              lineStyle: 2,
              axisLabelVisible: true,
              title: openPos.movedBE ? 'BE' : 'SL',
            })
          );
        }
        if (openPos.tp) {
          posPriceLinesRef.current.push(
            series.createPriceLine({
              price: openPos.tp,
              color: '#10b981',
              lineWidth: 1,
              lineStyle: 2,
              axisLabelVisible: true,
              title: 'TP',
            })
          );
        }
      }

      stratPriceLinesRef.current.forEach((l) => series.removePriceLine(l));
      stratPriceLinesRef.current = [];
      strategyLines.forEach((sl) => {
        stratPriceLinesRef.current.push(
          series.createPriceLine({
            price: sl.price,
            color: sl.color,
            lineWidth: 1,
            lineStyle: 3,
            axisLabelVisible: true,
            title: sl.title,
          })
        );
      });
    },
    snapToLatestCandle: (countOverride?: number) => {
      const len = countOverride ?? renderedBarsRef.current.length;
      snapToLatestCandle(len);
      scheduleOverlayRedraw();
    },
    jumpToBarWindow: (bars: OHLCBar[], trade: ClosedTrade) => {
      const series = candleSeriesRef.current;
      const chart = priceChartRef.current;
      if (!series || !chart || bars.length === 0) return;

      let chartBars = renderedBarsRef.current;
      const minTime = chartBars.length > 0 ? chartBars[0].time : Infinity;
      const maxTime = chartBars.length > 0 ? chartBars[chartBars.length - 1].time : -Infinity;

      // Locate entry index in allBars so even trades outside latest visible window can be inspected
      let focusIdx = -1;
      for (let i = 0; i < bars.length; i++) {
        if (bars[i].time >= trade.entryTime) {
          focusIdx = i;
          break;
        }
      }
      if (focusIdx < 0) focusIdx = Math.max(0, bars.length - 1);

      if (trade.entryTime < minTime || trade.entryTime > maxTime) {
        const start = Math.max(0, focusIdx - 600);
        const end = Math.min(bars.length, focusIdx + 600);
        chartBars = bars.slice(start, end);
        renderedBarsRef.current = chartBars;
        series.setData(chartBars as never);
        recomputeIndicators(chartBars);
      }

      const relEntryIdx = chartBars.findIndex((b) => b.time >= trade.entryTime);
      const relExitIdx = chartBars.findIndex((b) => b.time >= trade.exitTime);
      const center =
        relEntryIdx >= 0
          ? relExitIdx >= relEntryIdx
            ? (relEntryIdx + relExitIdx) / 2
            : relEntryIdx
          : chartBars.length - 30;
      const span = Math.max(35, relExitIdx >= relEntryIdx ? (relExitIdx - relEntryIdx) * 1.8 + 30 : 60);

      series.setMarkers([
        {
          time: trade.entryTime as Time,
          position: trade.side === 'LONG' ? 'belowBar' : 'aboveBar',
          color: trade.side === 'LONG' ? '#10b981' : '#ef4444',
          shape: trade.side === 'LONG' ? 'arrowUp' : 'arrowDown',
          text: `${trade.side} @ ${trade.entryPrice.toFixed(2)}`,
        },
        {
          time: trade.exitTime as Time,
          position: trade.side === 'LONG' ? 'aboveBar' : 'belowBar',
          color: trade.pnl >= 0 ? '#10b981' : '#f59e0b',
          shape: 'circle',
          text: `EXIT ${trade.pnl >= 0 ? '+' : ''}$${trade.pnl.toFixed(0)}`,
        },
      ]);

      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, center - span / 2),
        to: Math.min(chartBars.length - 1, center + span / 2),
      });
      lastViewportSigRef.current = '';
      scheduleOverlayRedraw();
    },
    fitChart: () => {
      if (!priceChartRef.current) return;
      priceChartRef.current.priceScale('right').applyOptions({ autoScale: true });
      priceChartRef.current.timeScale().fitContent();
      scheduleOverlayRedraw();
    },
    forceRedrawOverlays: () => {
      lastViewportSigRef.current = '';
      scheduleOverlayRedraw();
    },
  }));

  const getEvtXY = (clientX: number, clientY: number, isTouch: boolean) => {
    const rect = drawCanvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: clientX - rect.left, y: clientY - rect.top + (isTouch ? -36 : 0) };
  };

  const handleDrawStart = (x: number, y: number, isTouch: boolean) => {
    if (!stateRef.current.visibleCount) return;
    if (isTouch && candleSeriesRef.current) {
      touchCursorRef.current = { x, y, price: candleSeriesRef.current.coordinateToPrice(y) };
    }

    if (drawTool === 'edit') {
      const hit = hitTestDrawingItems(stateRef.current.drawings, x, y, timePriceToScreen);
      if (hit) {
        onSelectDrawIdx(hit.idx);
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
        onSelectDrawIdx(-1);
      }
      drawUserDrawings();
      return;
    }

    const pt = screenToTimePrice(x, y);
    if (!pt) return;

    if (drawTool === 'hline' || drawTool === 'vline') {
      const next = [...drawings, { type: drawTool, p1: pt, color: drawColor }];
      onChangeDrawings(next);
      onSelectDrawIdx(next.length - 1);
      onChangeDrawTool('edit');
    } else if (!pendingDrawRef.current) {
      const initDraw: DrawingItem = {
        type: drawTool as DrawingItem['type'],
        p1: pt,
        p2: pt,
        color: drawColor,
        t0: Date.now(),
      };
      pendingDrawRef.current = initDraw;
    } else {
      const completed: DrawingItem = { ...pendingDrawRef.current, p2: pt };
      if (completed.type === 'long_rr' || completed.type === 'short_rr') {
        completed.slPrice = resolvePositionStopPrice(completed);
      }
      pendingDrawRef.current = null;
      const next = [...drawings, completed];
      onChangeDrawings(next);
      onSelectDrawIdx(next.length - 1);
      onChangeDrawTool('edit');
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
        const copy: DrawingItem = { ...item, p1: { ...item.p1 }, p2: item.p2 ? { ...item.p2 } : undefined };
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
      onChangeDrawings(next);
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
      onChangeDrawings(next);
      onSelectDrawIdx(next.length - 1);
      onChangeDrawTool('edit');
    }
    drawUserDrawings();
  };

  // Keyboard shortcuts for drawings (Delete/Backspace deletes selected; Escape cancels drawing tool)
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
          onSelectDrawIdx(-1);
          onChangeDrawTool('cursor');
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawIdx >= 0 && selectedDrawIdx < drawings.length) {
        onChangeDrawings(drawings.filter((_, i) => i !== selectedDrawIdx));
        onSelectDrawIdx(-1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawTool, drawings, selectedDrawIdx, onChangeDrawTool, onChangeDrawings, onSelectDrawIdx, drawUserDrawings]);

  const startResize = (startY: number) => {
    const startH = stageRef.current?.clientHeight || chartHeight;
    setIsResizing(true);

    const onMove = (clientY: number) => {
      const nextH = Math.min(920, Math.max(220, Math.round(startH + (clientY - startY))));
      setChartHeight(nextH);
    };

    const handleMouseMove = (e: MouseEvent) => onMove(e.clientY);
    const handleTouchMove = (e: TouchEvent) => {
      e.preventDefault();
      if (e.touches[0]) onMove(e.touches[0].clientY);
    };
    const cleanup = () => {
      setIsResizing(false);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', cleanup);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', cleanup);
  };

  const zoomChart = (factor: number) => {
    const chart = priceChartRef.current;
    if (!chart) return;
    const r = chart.timeScale().getVisibleLogicalRange();
    if (!r) return;
    const center = (r.from + r.to) / 2;
    const half = Math.max(5, ((r.to - r.from) / 2) * factor);
    chart.timeScale().setVisibleLogicalRange({ from: center - half, to: center + half });
  };

  const fitChart = () => {
    if (!priceChartRef.current) return;
    priceChartRef.current.priceScale('right').applyOptions({ autoScale: true });
    priceChartRef.current.timeScale().fitContent();
  };

  const handleResetToLatest = () => {
    snapToLatestCandle(renderedBarsRef.current.length);
  };

  const toggleCandleStyle = () => {
    const next = !hollowCandles;
    setHollowCandles(next);
    candleSeriesRef.current?.applyOptions({
      upColor: next ? 'transparent' : '#4fdf8f',
      borderVisible: next,
      borderUpColor: '#4fdf8f',
      borderDownColor: '#e5404a',
    });
  };

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
        setTimeout(resizeCharts, 30);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isFullscreen, resizeCharts]);

  const toggleFullscreen = () => {
    setIsFullscreen((prev) => !prev);
    setTimeout(resizeCharts, 30);
  };

  const latestBar = visibleCount > 0 ? allBars[visibleCount - 1] : null;

  return (
    <section
      className={`bg-[#0b0f18] border border-[#2a3547] rounded-xl p-3 flex flex-col gap-2 min-w-0 ${
        isFullscreen ? 'fixed inset-0 z-[1050] rounded-none h-screen w-screen' : ''
      }`}
    >
      {/* Top chart controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full">
          <h2 className="font-display text-xs font-bold tracking-wide text-slate-200 whitespace-nowrap">
            {chartTitle}
          </h2>

          <div className="grid grid-cols-5 sm:flex gap-0.5 bg-[#070a11] p-1 rounded-lg border border-[#1b2434] w-full sm:w-auto">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => onSwitchTimeframe(tf.id)}
                className={`min-h-[38px] sm:min-h-[32px] px-1.5 sm:px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTF === tf.id
                    ? 'bg-[#5d94e8] text-[#05080e]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>

          <span className="text-[11px] text-[#dd9138] font-medium whitespace-nowrap">
            {dataSourceLabel}
          </span>
          <span className="text-[11px] text-slate-600 hidden sm:inline" aria-hidden="true">
            ·
          </span>
          <span className="text-[11px] text-[#84ceff] font-mono-num tabular-nums font-semibold whitespace-nowrap hidden sm:inline">
            {atrText}
          </span>
        </div>

        <div className="grid grid-cols-5 sm:flex sm:items-center gap-1.5 w-full sm:w-auto">
          <div className="hidden sm:flex gap-0.5 bg-[#070a11] p-1 rounded-lg border border-[#1b2434]">
            {[
              { label: 'S', px: 300 },
              { label: 'M', px: 440 },
              { label: 'L', px: 580 },
              { label: 'XL', px: 720 },
            ].map((sz) => (
              <button
                key={sz.label}
                type="button"
                onClick={() => {
                  if (isFullscreen) setIsFullscreen(false);
                  setChartHeight(sz.px);
                  setTimeout(resizeCharts, 20);
                }}
                className={`px-2 py-1 text-[11px] font-bold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  !isFullscreen && chartHeight === sz.px
                    ? 'bg-[#5d94e8] text-[#05080e]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {sz.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => zoomChart(0.7)}
            title="Zoom In"
            aria-label="Zoom In"
            className="min-w-[36px] min-h-[40px] sm:min-h-[34px] px-2 py-1 text-xs font-semibold rounded-md bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8]/60 cursor-pointer whitespace-nowrap shrink-0"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => zoomChart(1.4)}
            title="Zoom Out"
            aria-label="Zoom Out"
            className="min-w-[36px] min-h-[40px] sm:min-h-[34px] px-2 py-1 text-xs font-semibold rounded-md bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8]/60 cursor-pointer whitespace-nowrap shrink-0"
          >
            −
          </button>
          <button
            type="button"
            onClick={fitChart}
            className="min-h-[40px] sm:min-h-[34px] px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8]/60 cursor-pointer whitespace-nowrap shrink-0"
          >
            Fit
          </button>
          <button
            type="button"
            onClick={handleResetToLatest}
            title="Reset view to latest candle"
            className="min-h-[40px] sm:min-h-[34px] px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#5d94e8]/15 border border-[#5d94e8]/55 text-[#84ceff] hover:bg-[#5d94e8]/25 cursor-pointer whitespace-nowrap shrink-0"
          >
            Latest
          </button>
          <button
            type="button"
            onClick={toggleCandleStyle}
            className="hidden sm:inline-flex min-h-[34px] items-center px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8]/60 cursor-pointer whitespace-nowrap shrink-0"
          >
            {hollowCandles ? 'Solid' : 'Hollow'}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen chart'}
            className="min-h-[40px] sm:min-h-[34px] px-2.5 py-1 text-[11px] font-bold rounded-md bg-[#5d94e8] border border-[#84ceff]/50 text-[#05080e] hover:bg-[#74a6f2] cursor-pointer whitespace-nowrap shrink-0"
          >
            {isFullscreen ? 'Exit Full' : 'Full'}
          </button>
        </div>
      </div>

      {/* Indicator toggles & OHLC readout */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-0.5 sm:pb-0">
          <span className="text-[11px] text-slate-400 font-semibold mr-0.5 shrink-0">Indicators:</span>
          {OVERLAY_CHIPS.map((c) => {
            const active = indicators[c.key];
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => onToggleIndicator(c.key)}
                title={active ? `Hide ${c.label}` : `Show ${c.label}`}
                className={`min-h-[30px] px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1 ${
                  active
                    ? 'border-[#84ceff]/60 text-[#84ceff] bg-[#5d94e8]/15'
                    : 'bg-[#070a11] border-[#1b2434] text-slate-500 hover:text-slate-200 hover:border-[#2a3547]'
                }`}
              >
                {active ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 opacity-60" />}
                <span>{c.label}</span>
              </button>
            );
          })}
          {onHideAllOverlays &&
            (OVERLAY_CHIPS.some((c) => indicators[c.key]) || subPaneMode !== 'none') && (
              <button
                type="button"
                onClick={onHideAllOverlays}
                title="Hide all running indicators on chart"
                className="min-h-[30px] px-2 py-1 rounded-md text-[11px] font-semibold border border-[#e5404a]/45 bg-[#e5404a]/10 text-[#e5404a] hover:bg-[#e5404a]/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1"
              >
                <EyeOff className="w-3 h-3" />
                <span>Hide All</span>
              </button>
            )}
        </div>

        <div className="text-[11px] text-slate-400 font-mono-num tabular-nums whitespace-nowrap flex items-center gap-2 overflow-x-auto no-scrollbar max-w-full">
          {latestPattern && (
            <span
              className={`font-sans font-semibold ${
                latestPattern.bias === 'bull'
                  ? 'text-[#4fdf8f]'
                  : latestPattern.bias === 'bear'
                  ? 'text-[#e5404a]'
                  : 'text-slate-300'
              }`}
            >
              {latestPattern.name} ·
            </span>
          )}
          <span>
            {latestBar
              ? `O:${latestBar.open} H:${latestBar.high} L:${latestBar.low} C:${latestBar.close} · ${formatUnixTime(
                  latestBar.time
                )}`
              : 'O: — H: — L: — C: —'}
          </span>
        </div>
      </div>

      {/* Main Chart Stage */}
      <div className={`flex flex-col ${isFullscreen ? 'flex-1 min-h-0' : ''}`}>
        <div
          ref={stageRef}
          style={{ height: isFullscreen ? 'auto' : `${chartHeight}px` }}
          className={`relative w-full bg-[#070a11] rounded-t-xl overflow-hidden border border-[#1b2434] ${
            isFullscreen ? 'flex-1' : ''
          }`}
        >
          <canvas ref={sessionCanvasRef} className="absolute inset-0 z-[1] pointer-events-none" />
          <div ref={priceChartElRef} className="absolute inset-0 z-[2]" />
          <canvas
            ref={drawCanvasRef}
            onMouseDown={(e) => {
              if (drawTool !== 'cursor') {
                const { x, y } = getEvtXY(e.clientX, e.clientY, false);
                handleDrawStart(x, y, false);
              }
            }}
            onMouseMove={(e) => {
              if (dragActionRef.current || pendingDrawRef.current) {
                const { x, y } = getEvtXY(e.clientX, e.clientY, false);
                handleDrawMove(x, y, false);
              }
            }}
            onMouseUp={(e) => {
              if (dragActionRef.current || pendingDrawRef.current) {
                const { x, y } = getEvtXY(e.clientX, e.clientY, false);
                handleDrawEnd(x, y);
              }
            }}
            onTouchStart={(e) => {
              if (drawTool !== 'cursor' && e.touches[0]) {
                const { x, y } = getEvtXY(e.touches[0].clientX, e.touches[0].clientY, true);
                handleDrawStart(x, y, true);
              }
            }}
            onTouchMove={(e) => {
              if (drawTool !== 'cursor' && (dragActionRef.current || pendingDrawRef.current) && e.touches[0]) {
                const { x, y } = getEvtXY(e.touches[0].clientX, e.touches[0].clientY, true);
                handleDrawMove(x, y, true);
              }
            }}
            onTouchEnd={(e) => {
              if (drawTool !== 'cursor' && e.changedTouches[0]) {
                const { x, y } = getEvtXY(e.changedTouches[0].clientX, e.changedTouches[0].clientY, true);
                handleDrawEnd(x, y);
              }
            }}
            className={`absolute inset-0 z-[3] touch-none ${
              drawTool !== 'cursor' ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'
            }`}
          />

          {isFullscreen && (
            <div className="absolute bottom-8 left-3.5 z-20 bg-[#0b0f18]/90 border border-[#2a3547] backdrop-blur-md px-2.5 py-1.5 rounded-lg flex gap-1.5 items-center flex-wrap">
              <button
                type="button"
                onClick={handleResetToLatest}
                className="px-2.5 py-1 text-[11px] font-bold rounded bg-[#5d94e8] text-[#05080e] cursor-pointer"
              >
                Latest
              </button>
              <button
                type="button"
                onClick={() => onStepBars(1)}
                className="px-2.5 py-1 text-[11px] font-semibold rounded bg-[#070a11] border border-[#2a3547] text-slate-100 cursor-pointer"
              >
                +1
              </button>
              <button
                type="button"
                onClick={() => onStepBars(5)}
                className="px-2.5 py-1 text-[11px] font-semibold rounded bg-[#070a11] border border-[#2a3547] text-slate-100 cursor-pointer"
              >
                +5
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                className="px-2.5 py-1 text-[11px] font-bold rounded bg-[#dd9138] text-[#05080e] cursor-pointer"
              >
                {isPlaying ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                onClick={() => onQuickTrade('LONG')}
                disabled={hasOpenPosition}
                className="px-2.5 py-1 text-[11px] font-bold rounded bg-[#4fdf8f] text-[#05080e] disabled:opacity-40 cursor-pointer"
              >
                Buy
              </button>
              <button
                type="button"
                onClick={() => onQuickTrade('SHORT')}
                disabled={hasOpenPosition}
                className="px-2.5 py-1 text-[11px] font-bold rounded bg-[#e5404a] text-white disabled:opacity-40 cursor-pointer"
              >
                Sell
              </button>
              <button
                type="button"
                onClick={onQuickClose}
                disabled={!hasOpenPosition}
                className="px-2.5 py-1 text-[11px] font-semibold rounded bg-[#070a11] border border-[#2a3547] text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={toggleFullscreen}
                className="px-2.5 py-1 text-[11px] font-bold rounded bg-[#5d94e8] text-[#05080e] cursor-pointer"
              >
                Exit Full
              </button>
            </div>
          )}
        </div>

        {/* Drag Resizer */}
        <div
          role="separator"
          aria-orientation="horizontal"
          title="Drag up or down to resize chart"
          onMouseDown={(e) => startResize(e.clientY)}
          onTouchStart={(e) => {
            if (e.touches[0]) startResize(e.touches[0].clientY);
          }}
          className={`h-6 bg-gradient-to-b from-[#10151f] to-[#070a11] border border-t-0 rounded-b-xl cursor-ns-resize flex items-center justify-center gap-2 select-none touch-none transition-colors ${
            isResizing ? 'border-[#5d94e8] bg-[#141c2c]' : 'border-[#1b2434] hover:border-[#5d94e8]/60'
          }`}
        >
          <div
            className={`h-1 rounded-full transition-all ${
              isResizing ? 'w-20 bg-[#84ceff]' : 'w-14 bg-[#2a3547]'
            }`}
          />
          {isResizing && (
            <span className="text-[10px] font-mono-num tabular-nums font-bold text-[#84ceff]">
              {chartHeight}px
            </span>
          )}
        </div>
      </div>

      {/* Lower Indicator Sub-Pane */}
      <div ref={subWrapRef} className="w-full border-t border-[#1b2434] pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-400 font-semibold">Lower Pane:</span>
            {[
              { id: 'rsi' as const, label: 'RSI (14)' },
              { id: 'macd' as const, label: 'MACD (12,26,9)' },
              { id: 'vol' as const, label: 'Volume' },
              { id: 'none' as const, label: 'Hide' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectSubPane(p.id)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                  subPaneMode === p.id
                    ? 'border-[#84ceff]/60 text-[#84ceff] bg-[#5d94e8]/15'
                    : 'bg-[#070a11] border-[#1b2434] text-slate-400 hover:text-slate-200 hover:border-[#2a3547]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-slate-400 font-mono-num tabular-nums">{subReadout}</span>
        </div>

        <div
          ref={subChartElRef}
          className={`w-full h-[95px] ${subPaneMode === 'none' ? 'hidden' : ''}`}
        />
      </div>
    </section>
  );
});
