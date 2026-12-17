import type {
  VPBacktestTrade,
  VPBarOutput,
  VPCandle,
  VPEquityPoint,
  VPSignal,
  VPTradeExitReason,
  VPZone,
  VPZonesSRRunResult,
  VPZonesSRSettings,
} from './vpZonesSR';
import {
  calcRolloverSwapUnits,
  calcTradeExcursions,
  calcVPPositionQty,
  checkBrokerMarginQty,
  computeATRSeries,
  computeEMASeries,
  DEFAULT_VP_ZONES_SETTINGS,
  getEffectiveExecutionCostPts,
  getNYDateTimeParts,
  getNYFastDayAndMinutes,
  inferBarIntervalSec,
  isFridayPreCloseNY,
  isMinutesInParsedSession,
  isMinutesInSession,
  parseSessionRangeMinutes,
  roundToTick,
  StreamingTradeStatsCollector,
} from './vpZonesSR';
import { isNearMajorNewsNY } from './newsCalendar';

export interface PineInputDef {
  varName: string;
  title: string;
  kind: 'int' | 'float' | 'bool' | 'string';
  defaultValue: number | boolean | string;
}

export interface PinePlotOutput {
  id: string;
  title: string;
  color: string;
  values: Array<number | null>;
}

export interface PineScriptDiagnostic {
  line: number;
  message: string;
}

export interface CompiledPineScript {
  title: string;
  shortTitle: string;
  detectedType: 'strategy' | 'indicator';
  overlay: boolean;
  inputs: PineInputDef[];
  statements: PineStmt[];
  warnings: PineScriptDiagnostic[];
  hasExplicitStrategyCalls: boolean;
  hasDynamicExitManagement: boolean;
}

export interface SavedPineScript {
  id: string;
  name: string;
  code: string;
  detectedType: 'strategy' | 'indicator';
  inputs: PineInputDef[];
  createdAt: number;
  updatedAt: number;
}

export interface PineScriptTemplate {
  id: string;
  name: string;
  category: 'gold_part1' | 'pro_starter';
  description: string;
  code: string;
}

export interface PineSignalEvent {
  side: 'LONG' | 'SHORT';
  reason: string;
  stopPrice: number | null;
  targetPrice: number | null;
  hasExplicitLimit?: boolean;
  trailPoints?: number | null;
  trailOffset?: number | null;
  fromEntry?: string;
  action: 'entry' | 'close' | 'close_all' | 'modify';
  entryId: string;
}

export interface PineRunExtras {
  plots: PinePlotOutput[];
  warnings: PineScriptDiagnostic[];
}

export const PINE_SCRIPTS_STORAGE_KEY = 'tuxtrade_pine_scripts_v1';

export const PINE_SCRIPT_TEMPLATES: PineScriptTemplate[] = [
  {
    id: 'tpl_gold_sweep_delta',
    name: 'TuxTrade Gold Sweep + Delta (FTM 5K)',
    category: 'pro_starter',
    description:
      'PDH/PDL + Asia (18:00-03:00 NY) sweep with 1m CVD divergence, 3-bar 5m confirmation, 03:00-06:00 & 08:20-11:00 NY windows, 2R TP, and 15:50 NY flatten.',
    code: `//@version=6
strategy("TuxTrade Gold Sweep + Delta", overlay=true, initial_capital=5000,
     default_qty_type=strategy.fixed, default_qty_value=1,
     commission_type=strategy.commission.cash_per_contract, commission_value=1.0,
     slippage=2, pyramiding=0)

// Gold: use on GC1! or MGC1!, 5-minute chart. Execute on XAUUSD.
londonSess = input.session("0300-0600", "London window (New York time)")
nySess     = input.session("0820-1100", "New York window")
look       = input.int(20, "Divergence lookback (bars)", minval=5)
confirmMax = input.int(3, "Bars allowed for confirmation", minval=1)
bufTicks   = input.int(10, "Stop buffer (ticks)", minval=0)
rr         = input.float(2.0, "Reward / risk", minval=1.5, step=0.1)
maxTrades  = input.int(3, "Max trades per day", minval=1)
maxStreak  = input.int(2, "Stop after consecutive losses", minval=1)
tz         = "America/New_York"

// Levels (previous day, no repaint)
pdh = request.security(syminfo.tickerid, "D", high[1], lookahead=barmerge.lookahead_on)
pdl = request.security(syminfo.tickerid, "D", low[1], lookahead=barmerge.lookahead_on)

inON = not na(time(timeframe.period, "1800-0300", tz))
var float onh = na
var float onl = na
if inON
    onh := inON[1] ? math.max(onh, high) : high
    onl := inON[1] ? math.min(onl, low) : low

// Approximate delta from 1-minute candles (not true bid/ask order flow)
ltf = request.security_lower_tf(syminfo.tickerid, "1", close > open ? volume : close < open ? -volume : 0.0)
delta = array.size(ltf) > 0 ? array.sum(ltf) : 0.0
cvd = ta.cum(delta)

prevHigh = ta.highest(high, look)[1]
prevLow  = ta.lowest(low, look)[1]
prevCvdH = ta.highest(cvd, look)[1]
prevCvdL = ta.lowest(cvd, look)[1]

// Sweep + divergence
sweepH = (high > pdh and close < pdh) or (not inON and high > onh and close < onh)
sweepL = (low < pdl and close > pdl) or (not inON and low < onl and close > onl)
bearDiv = high > prevHigh and cvd <= prevCvdH
bullDiv = low < prevLow and cvd >= prevCvdL

var int dir = 0
var int setupBar = 0
var float trigger = na
var float stopLvl = na

if barstate.isconfirmed and sweepH and bearDiv
    dir := -1
    setupBar := bar_index
    trigger := low
    stopLvl := high + bufTicks * syminfo.mintick
if barstate.isconfirmed and sweepL and bullDiv
    dir := 1
    setupBar := bar_index
    trigger := high
    stopLvl := low - bufTicks * syminfo.mintick

// Cancel stale or invalidated setups
if dir != 0 and (bar_index - setupBar > confirmMax or (dir == 1 and low < stopLvl) or (dir == -1 and high > stopLvl))
    dir := 0

// Daily limits
var int trades = 0
var int streak = 0
if ta.change(time("D")) != 0
    trades := 0
    streak := 0
if strategy.closedtrades > nz(strategy.closedtrades[1])
    streak := strategy.closedtrades.profit(strategy.closedtrades - 1) < 0 ? streak + 1 : 0

inWindow = not na(time(timeframe.period, londonSess, tz)) or not na(time(timeframe.period, nySess, tz))
canTrade = inWindow and strategy.position_size == 0 and trades < maxTrades and streak < maxStreak

// Confirmation: close beyond the sweep candle
longSig  = barstate.isconfirmed and canTrade and dir == 1 and bar_index > setupBar and close > trigger
shortSig = barstate.isconfirmed and canTrade and dir == -1 and bar_index > setupBar and close < trigger

if longSig
    strategy.entry("L", strategy.long, alert_message="BUY XAUUSD dist=" + str.tostring(close - stopLvl))
    strategy.exit("XL", "L", stop=stopLvl, limit=close + (close - stopLvl) * rr)
    trades += 1
    dir := 0
if shortSig
    strategy.entry("S", strategy.short, alert_message="SELL XAUUSD dist=" + str.tostring(stopLvl - close))
    strategy.exit("XS", "S", stop=stopLvl, limit=close - (stopLvl - close) * rr)
    trades += 1
    dir := 0

// Flat before the 5PM ET reset
if hour(time, tz) == 15 and minute(time, tz) >= 50
    strategy.close_all(comment="EOD")

plot(pdh, "PDH", color.new(color.teal, 20), style=plot.style_linebr)
plot(pdl, "PDL", color.new(color.orange, 20), style=plot.style_linebr)
plot(inON ? na : onh, "Asia H", color.new(color.gray, 30), style=plot.style_linebr)
plot(inON ? na : onl, "Asia L", color.new(color.gray, 30), style=plot.style_linebr)
plotshape(longSig, "Long", shape.triangleup, location.belowbar, color.teal, size=size.small)
plotshape(shortSig, "Short", shape.triangledown, location.abovebar, color.orange, size=size.small)`,
  },
  {
    id: 'tpl_gold_asian_sweep',
    name: 'Gold Part 1 · Asian Sweep (Judas Swing)',
    category: 'gold_part1',
    description:
      'Marks Asian High/Low (00:00-07:00 UTC), fades London/NY liquidity sweeps closing back inside with wick + volume confirmation & 2.5R exit.',
    code: `//@version=5
strategy("Gold Part 1 · Asian Sweep (Judas)", shorttitle="AsiaSweep", overlay=true)

rrTarget = input.float(2.5, "R:R Target")
atrMult = input.float(0.35, "Sweep Wick SL Buffer (ATR)")
volMult = input.float(1.10, "Min RVOL Confirmation")

atrVal = ta.atr(14)
volAvg = ta.sma(volume, 20)
ema200 = ta.ema(close, 200)

inAsia = in_session("0000-0700", "UTC")
inKillzone = in_session("0700-1600", "UTC")

var float asiaHi = na
var float asiaLo = na
var bool asiaReady = false
var int tradedDay = 0

if inAsia and not inAsia[1]
    asiaHi := high
    asiaLo := low
    asiaReady := true
    tradedDay := 0
else if inAsia
    asiaHi := math.max(nz(asiaHi, high), high)
    asiaLo := math.min(nz(asiaLo, low), low)

candleRange = math.max(high - low, syminfo.mintick)
upperWick = high - math.max(open, close)
lowerWick = math.min(open, close) - low
rvolOk = volume >= nz(volAvg, volume) * volMult

// Sweep above Asian High & reclaim back inside with bearish rejection
sweepHighShort = inKillzone and asiaReady and tradedDay == 0 and not na(asiaHi) and high > asiaHi and close < asiaHi and close < open and upperWick >= candleRange * 0.25 and rvolOk
// Sweep below Asian Low & reclaim back inside with bullish rejection
sweepLowLong = inKillzone and asiaReady and tradedDay == 0 and not na(asiaLo) and low < asiaLo and close > asiaLo and close > open and lowerWick >= candleRange * 0.25 and rvolOk

if sweepLowLong and strategy.position_size == 0
    slPx = low - atrVal * atrMult
    tpPx = close + (close - slPx) * rrTarget
    strategy.entry("Asia Sweep Long", strategy.long, stop=slPx, limit=tpPx)
    tradedDay := 1

if sweepHighShort and strategy.position_size == 0
    slPx = high + atrVal * atrMult
    tpPx = close - (slPx - close) * rrTarget
    strategy.entry("Asia Sweep Short", strategy.short, stop=slPx, limit=tpPx)
    tradedDay := 1

plot(asiaHi, title="Asian High", color=#dd9138)
plot(asiaLo, title="Asian Low", color=#5d94e8)
plot(ema200, title="EMA 200", color=#84ceff)`,
  },
  {
    id: 'tpl_gold_trend_breakout',
    name: 'Gold Part 1 · Trend Breakout (ATR Trail)',
    category: 'gold_part1',
    description:
      'Macro EMA 50/200 + ADX > 20 + MACD momentum + 20-bar Donchian breakout with pure 3.0x ATR Chandelier trailing stop.',
    code: `//@version=5
strategy("Gold Part 1 · Trend Breakout (ATR Trail)", shorttitle="GoldTrendTrail", overlay=true)

donLen = input.int(20, "Donchian Lookback")
adxMin = input.float(20.0, "Min ADX Trend")
trailAtr = input.float(3.0, "Trailing Stop ATR Mult")

ema50 = ta.ema(close, 50)
ema200 = ta.ema(close, 200)
atrVal = ta.atr(14)
[plusDI, minusDI, adxVal] = ta.dmi(14, 14)
[macdLine, sigLine, macdHist] = ta.macd(close, 12, 26, 9)

hiChan = ta.highest(high, donLen)[1]
loChan = ta.lowest(low, donLen)[1]

bullRegime = ema50 > ema200 and adxVal >= adxMin and macdHist > 0 and plusDI > minusDI
bearRegime = ema50 < ema200 and adxVal >= adxMin and macdHist < 0 and minusDI > plusDI

longBreak = bullRegime and close > hiChan and strategy.position_size == 0
shortBreak = bearRegime and close < loChan and strategy.position_size == 0

var float longTrail = na
var float shortTrail = na

if longBreak
    initSL = close - atrVal * trailAtr
    longTrail := initSL
    strategy.entry("Trend Long", strategy.long, stop=initSL)

if shortBreak
    initSL = close + atrVal * trailAtr
    shortTrail := initSL
    strategy.entry("Trend Short", strategy.short, stop=initSL)

// Dynamic Chandelier trailing stop (tightens only, lets runners compound)
if strategy.position_size > 0
    candLong = ta.highest(high, 10) - atrVal * trailAtr
    longTrail := math.max(nz(longTrail, candLong), candLong)
    strategy.exit("Trail Long", from_entry="Trend Long", stop=longTrail)

if strategy.position_size < 0
    candShort = ta.lowest(low, 10) + atrVal * trailAtr
    shortTrail := math.min(nz(shortTrail, candShort), candShort)
    strategy.exit("Trail Short", from_entry="Trend Short", stop=shortTrail)

plot(hiChan, title="Donchian High", color=#4fdf8f)
plot(loChan, title="Donchian Low", color=#e5404a)
plot(ema50, title="EMA 50", color=#84ceff)
plot(ema200, title="EMA 200", color=#dd9138)`,
  },
  {
    id: 'tpl_gold_vol_pullback',
    name: 'Gold Part 1 · Vol Expansion Pullback',
    category: 'gold_part1',
    description:
      'State machine: spots ATR expansion impulse aligned with EMA trend, waits 1-3 counter-trend pullback bars, enters continuation breakout.',
    code: `//@version=5
strategy("Gold Part 1 · Vol Expansion Pullback", shorttitle="VolPullback", overlay=true)

impulseMult = input.float(1.30, "Impulse TR / ATR Mult")
slAtrMult = input.float(1.40, "Stop ATR Mult")
rrTarget = input.float(2.4, "R:R Target")

ema21 = ta.ema(close, 21)
ema50 = ta.ema(close, 50)
atrVal = ta.atr(14)
[pdi, mdi, adxVal] = ta.dmi(14, 14)

bullImpulse = close > ema21 and ema21 > ema50 and adxVal >= 18 and tr > atrVal * impulseMult and close > open
bearImpulse = close < ema21 and ema21 < ema50 and adxVal >= 18 and tr > atrVal * impulseMult and close < open

var int armDir = 0
var int pullBars = 0
var float pbHigh = na
var float pbLow = na

if strategy.position_size != 0
    armDir := 0
    pullBars := 0
else
    if bullImpulse
        armDir := 1
        pullBars := 0
        pbHigh := high
        pbLow := low
    else if bearImpulse
        armDir := -1
        pullBars := 0
        pbHigh := high
        pbLow := low
    else if armDir == 1
        if close < ema50
            armDir := 0
        else if close < open and pullBars < 3
            pullBars := pullBars + 1
            pbHigh := high
            pbLow := math.min(nz(pbLow, low), low)
        else if pullBars >= 1 and close > pbHigh and close > open
            slPx = nz(pbLow, low) - atrVal * 0.4
            minSL = close - atrVal * slAtrMult
            finalSL = math.min(slPx, minSL)
            tpPx = close + (close - finalSL) * rrTarget
            strategy.entry("PB Long", strategy.long, stop=finalSL, limit=tpPx)
            armDir := 0
    else if armDir == -1
        if close > ema50
            armDir := 0
        else if close > open and pullBars < 3
            pullBars := pullBars + 1
            pbLow := low
            pbHigh := math.max(nz(pbHigh, high), high)
        else if pullBars >= 1 and close < pbLow and close < open
            slPx = nz(pbHigh, high) + atrVal * 0.4
            minSL = close + atrVal * slAtrMult
            finalSL = math.max(slPx, minSL)
            tpPx = close - (finalSL - close) * rrTarget
            strategy.entry("PB Short", strategy.short, stop=finalSL, limit=tpPx)
            armDir := 0

plot(ema21, title="EMA 21", color=#4fdf8f)
plot(ema50, title="EMA 50", color=#dd9138)`,
  },
  {
    id: 'tpl_gold_overnight_drift',
    name: 'Gold Part 1 · Overnight / Session Drift',
    category: 'gold_part1',
    description:
      'Captures US-close -> Asia/London drift aligned with EMA 200 + volatility spike guard, trailing via EMA21 & ATR until NY open.',
    code: `//@version=5
strategy("Gold Part 1 · Overnight Drift", shorttitle="OvernightDrift", overlay=true)

trailMult = input.float(1.8, "ATR Stop Mult")
maxVolPct = input.float(0.012, "Max ATR/Price Guard")

ema50 = ta.ema(close, 50)
ema200 = ta.ema(close, 200)
atrVal = ta.atr(14)
vwapPx = ta.vwap

inDriftEntry = in_session("2200-0700", "UTC")
exitWindow = in_session("1300-1400", "UTC")
volRegimeOk = (atrVal / math.max(close, 1)) < maxVolPct

longBias = close > ema200 and ema50 > ema200 and close >= vwapPx
shortBias = close < ema200 and ema50 < ema200 and close <= vwapPx

var float driftTrail = na

if inDriftEntry and volRegimeOk and strategy.position_size == 0
    if longBias and close > open
        slPx = close - atrVal * trailMult
        driftTrail := slPx
        strategy.entry("Drift Long", strategy.long, stop=slPx)
    else if shortBias and close < open
        slPx = close + atrVal * trailMult
        driftTrail := slPx
        strategy.entry("Drift Short", strategy.short, stop=slPx)

if strategy.position_size > 0
    candSL = close - atrVal * trailMult
    driftTrail := math.max(nz(driftTrail, candSL), candSL)
    strategy.exit("Drift Trail L", from_entry="Drift Long", stop=driftTrail)

if strategy.position_size < 0
    candSL = close + atrVal * trailMult
    driftTrail := math.min(nz(driftTrail, candSL), candSL)
    strategy.exit("Drift Trail S", from_entry="Drift Short", stop=driftTrail)

if exitWindow and strategy.position_size != 0
    strategy.close_all("Pre-NY Flat")

plot(vwapPx, title="Session VWAP", color=#84ceff)
plot(ema200, title="EMA 200", color=#dd9138)`,
  },
  {
    id: 'tpl_ema_cross',
    name: 'EMA Cross + Trend & ADX Guard',
    category: 'pro_starter',
    description: 'Fast/Slow EMA crossover gated by EMA 200 macro bias & ADX > 18 with ATR SL + 2.2R TP.',
    code: `//@version=5
strategy("EMA Cross + Trend & ADX Guard", shorttitle="EMAPro", overlay=true)

fastLen = input.int(9, "Fast EMA")
slowLen = input.int(21, "Slow EMA")
atrMult = input.float(1.5, "ATR Stop Mult")
rrTarget = input.float(2.2, "R:R Target")

fastEma = ta.ema(close, fastLen)
slowEma = ta.ema(close, slowLen)
macroEma = ta.ema(close, 200)
atrVal = ta.atr(14)
[pdi, mdi, adxVal] = ta.dmi(14, 14)

longCond = ta.crossover(fastEma, slowEma) and close > macroEma and adxVal >= 18
shortCond = ta.crossunder(fastEma, slowEma) and close < macroEma and adxVal >= 18

if longCond
    slPx = close - atrVal * atrMult
    tpPx = close + (close - slPx) * rrTarget
    strategy.entry("Long", strategy.long, stop=slPx, limit=tpPx)
if shortCond
    slPx = close + atrVal * atrMult
    tpPx = close - (slPx - close) * rrTarget
    strategy.entry("Short", strategy.short, stop=slPx, limit=tpPx)

plot(fastEma, title="Fast EMA", color=#4fdf8f)
plot(slowEma, title="Slow EMA", color=#dd9138)
plot(macroEma, title="EMA 200", color=#84ceff)`,
  },
  {
    id: 'tpl_rsi_bb',
    name: 'RSI + Bollinger + VWAP Reversion',
    category: 'pro_starter',
    description: 'Range-gated (ADX < 32) mean reversion off Bollinger outer band + RSI extreme + reversal candle targeting VWAP / 2.0R.',
    code: `//@version=5
strategy("RSI + Bollinger + VWAP Reversion", shorttitle="BB_VWAP", overlay=true)

rsiLen = input.int(14, "RSI Length")
bbLen = input.int(20, "BB Length")
bbMult = input.float(2.2, "BB StdDev")
atrMult = input.float(1.5, "SL ATR Mult")

rsiVal = ta.rsi(close, rsiLen)
[bbMid, bbUpper, bbLower] = ta.bb(close, bbLen, bbMult)
atrVal = ta.atr(14)
[pdi, mdi, adxVal] = ta.dmi(14, 14)
vwapPx = ta.vwap

rangeRegime = adxVal < 32
longCond = rangeRegime and low <= bbLower and rsiVal < 30 and close > open
shortCond = rangeRegime and high >= bbUpper and rsiVal > 70 and close < open

if longCond and strategy.position_size == 0
    slPx = math.min(low, bbLower) - atrVal * atrMult
    tpPx = math.max(bbMid, close + (close - slPx) * 2.0)
    strategy.entry("BB Long", strategy.long, stop=slPx, limit=tpPx)
if shortCond and strategy.position_size == 0
    slPx = math.max(high, bbUpper) + atrVal * atrMult
    tpPx = math.min(bbMid, close - (slPx - close) * 2.0)
    strategy.entry("BB Short", strategy.short, stop=slPx, limit=tpPx)

plot(bbUpper, title="BB Upper", color=#5d94e8)
plot(vwapPx, title="Session VWAP", color=#84ceff)
plot(bbLower, title="BB Lower", color=#5d94e8)`,
  },
  {
    id: 'tpl_supertrend',
    name: 'Supertrend + EMA200 Momentum Trail',
    category: 'pro_starter',
    description: 'Supertrend flips aligned with EMA 200 & ADX >= 18, trailing stops dynamically along Supertrend line.',
    code: `//@version=5
strategy("Supertrend + EMA200 Trail", shorttitle="ST_Pro", overlay=true)

factor = input.float(3.0, "Supertrend Factor")
atrPeriod = input.int(10, "ATR Period")

[stVal, stDir] = ta.supertrend(factor, atrPeriod)
ema200 = ta.ema(close, 200)
[pdi, mdi, adxVal] = ta.dmi(14, 14)

buySig = stDir < 0 and stDir[1] > 0 and close > ema200 and adxVal >= 18
sellSig = stDir > 0 and stDir[1] < 0 and close < ema200 and adxVal >= 18

if buySig
    strategy.entry("ST Long", strategy.long, stop=stVal)
if sellSig
    strategy.entry("ST Short", strategy.short, stop=stVal)

if strategy.position_size > 0
    strategy.exit("ST Trail L", from_entry="ST Long", stop=stVal)
if strategy.position_size < 0
    strategy.exit("ST Trail S", from_entry="ST Short", stop=stVal)

plot(stVal, title="Supertrend", color=#4fdf8f)
plot(ema200, title="EMA 200", color=#dd9138)`,
  },
  {
    id: 'tpl_donchian',
    name: 'Donchian Breakout + RVOL + ATR Trail',
    category: 'pro_starter',
    description: 'Donchian 20 breakout confirmed by RVOL >= 1.25x + EMA 50 trend and dynamic 2.5x ATR trailing stop.',
    code: `//@version=5
strategy("Donchian + RVOL + ATR Trail", shorttitle="DonchTrail", overlay=true)

lookback = input.int(20, "Breakout Lookback")
volMult = input.float(1.25, "Volume Mult")
trailAtr = input.float(2.5, "Trailing ATR Mult")

hiLevel = ta.highest(high, lookback)[1]
loLevel = ta.lowest(low, lookback)[1]
volAvg = ta.sma(volume, 20)
ema50 = ta.ema(close, 50)
atrVal = ta.atr(14)

longBreak = close > hiLevel and close > ema50 and volume > volAvg * volMult and strategy.position_size == 0
shortBreak = close < loLevel and close < ema50 and volume > volAvg * volMult and strategy.position_size == 0

var float activeStop = na

if longBreak
    initSL = math.max(loLevel, close - atrVal * trailAtr)
    activeStop := initSL
    strategy.entry("Break Long", strategy.long, stop=initSL)
if shortBreak
    initSL = math.min(hiLevel, close + atrVal * trailAtr)
    activeStop := initSL
    strategy.entry("Break Short", strategy.short, stop=initSL)

if strategy.position_size > 0
    candSL = close - atrVal * trailAtr
    activeStop := math.max(nz(activeStop, candSL), candSL)
    strategy.exit("Break Trail L", from_entry="Break Long", stop=activeStop)
if strategy.position_size < 0
    candSL = close + atrVal * trailAtr
    activeStop := math.min(nz(activeStop, candSL), candSL)
    strategy.exit("Break Trail S", from_entry="Break Short", stop=activeStop)

plot(hiLevel, title="Range High", color=#4fdf8f)
plot(loLevel, title="Range Low", color=#e5404a)
plot(ema50, title="EMA 50", color=#84ceff)`,
  },
];

export function loadSavedPineScripts(): SavedPineScript[] {
  try {
    const raw = localStorage.getItem(PINE_SCRIPTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedPineScript =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            typeof item.name === 'string' &&
            typeof item.code === 'string'
        )
    );
  } catch {
    return [];
  }
}

export function savePineScriptsToStorage(items: SavedPineScript[]): void {
  try {
    localStorage.setItem(PINE_SCRIPTS_STORAGE_KEY, JSON.stringify(items.slice(0, 40)));
  } catch {
    // ignore storage quota errors
  }
}

// ============================================================================
// Lexical Tokenizer & Recursive-Descent Parser
// ============================================================================

type TokKind =
  | 'num'
  | 'str'
  | 'color'
  | 'ident'
  | 'op'
  | 'punct'
  | 'newline'
  | 'indent'
  | 'dedent'
  | 'eof';

interface Token {
  kind: TokKind;
  value: string;
  line: number;
}

const COLOR_LITERALS: Record<string, string> = {
  'color.green': '#4fdf8f',
  'color.lime': '#4fdf8f',
  'color.teal': '#2fa89a',
  'color.red': '#e5404a',
  'color.maroon': '#d1584f',
  'color.blue': '#5d94e8',
  'color.aqua': '#84ceff',
  'color.orange': '#dd9138',
  'color.yellow': '#facc15',
  'color.purple': '#a855f7',
  'color.fuchsia': '#ec4899',
  'color.white': '#e8eef7',
  'color.silver': '#94a3b8',
  'color.gray': '#64748b',
};

function tokenizePine(source: string): Token[] {
  const lines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const tokens: Token[] = [];
  const indentStack: number[] = [0];
  let inBlockComment = false;
  let parenDepth = 0;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const lineNum = lineIdx + 1;
    let raw = lines[lineIdx];

    // Strip block comments cleanly
    if (inBlockComment) {
      const endIdx = raw.indexOf('*/');
      if (endIdx < 0) continue;
      raw = raw.slice(endIdx + 2);
      inBlockComment = false;
    }

    // Measure leading spaces (tabs -> 4 spaces)
    let ws = 0;
    let scanStart = 0;
    while (scanStart < raw.length && (raw[scanStart] === ' ' || raw[scanStart] === '\t')) {
      ws += raw[scanStart] === '\t' ? 4 : 1;
      scanStart++;
    }

    const trimmed = raw.slice(scanStart).trim();
    if (!trimmed || trimmed.startsWith('//')) continue;

    if (parenDepth === 0) {
      const topIndent = indentStack[indentStack.length - 1];
      if (ws > topIndent) {
        indentStack.push(ws);
        tokens.push({ kind: 'indent', value: '', line: lineNum });
      } else if (ws < topIndent) {
        while (indentStack.length > 1 && ws < indentStack[indentStack.length - 1]) {
          indentStack.pop();
          tokens.push({ kind: 'dedent', value: '', line: lineNum });
        }
      }
    }

    let i = scanStart;
    while (i < raw.length) {
      const ch = raw[i];
      if (ch === ' ' || ch === '\t') {
        i++;
        continue;
      }
      if (ch === '/' && raw[i + 1] === '/') {
        break;
      }
      if (ch === '/' && raw[i + 1] === '*') {
        const closePos = raw.indexOf('*/', i + 2);
        if (closePos >= 0) {
          i = closePos + 2;
          continue;
        }
        inBlockComment = true;
        break;
      }

      // String literal
      if (ch === '"' || ch === "'") {
        const quote = ch;
        i++;
        let str = '';
        while (i < raw.length && raw[i] !== quote) {
          if (raw[i] === '\\' && i + 1 < raw.length) {
            str += raw[i + 1];
            i += 2;
          } else {
            str += raw[i++];
          }
        }
        if (raw[i] === quote) i++;
        tokens.push({ kind: 'str', value: str, line: lineNum });
        continue;
      }

      // Hex color literal #RRGGBB or #RRGGBBAA
      if (ch === '#') {
        let j = i + 1;
        while (j < raw.length && /[0-9a-fA-F]/.test(raw[j])) j++;
        const hex = raw.slice(i, j);
        tokens.push({ kind: 'color', value: hex.slice(0, 7), line: lineNum });
        i = j;
        continue;
      }

      // Number
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(raw[i + 1] || ''))) {
        let j = i;
        while (j < raw.length && /[0-9.]/.test(raw[j])) j++;
        if (raw[j] === 'e' || raw[j] === 'E') {
          j++;
          if (raw[j] === '+' || raw[j] === '-') j++;
          while (j < raw.length && /[0-9]/.test(raw[j])) j++;
        }
        tokens.push({ kind: 'num', value: raw.slice(i, j), line: lineNum });
        i = j;
        continue;
      }

      // Identifier (allow dotted names like ta.ema or strategy.entry)
      if (/[a-zA-Z_]/.test(ch)) {
        let j = i + 1;
        while (j < raw.length && /[a-zA-Z0-9_.]/.test(raw[j])) j++;
        const word = raw.slice(i, j);
        tokens.push({ kind: 'ident', value: word, line: lineNum });
        i = j;
        continue;
      }

      // Multi-char operators
      const two = raw.slice(i, i + 2);
      if (
        two === ':=' ||
        two === '==' ||
        two === '!=' ||
        two === '>=' ||
        two === '<=' ||
        two === '=>'
      ) {
        tokens.push({ kind: 'op', value: two, line: lineNum });
        i += 2;
        continue;
      }

      // Punctuation & single operators
      if (ch === '(' || ch === '[') {
        parenDepth++;
        tokens.push({ kind: 'punct', value: ch, line: lineNum });
        i++;
        continue;
      }
      if (ch === ')' || ch === ']') {
        parenDepth = Math.max(0, parenDepth - 1);
        tokens.push({ kind: 'punct', value: ch, line: lineNum });
        i++;
        continue;
      }
      if (ch === ',' || ch === '?' || ch === ':') {
        tokens.push({ kind: 'punct', value: ch, line: lineNum });
        i++;
        continue;
      }
      if ('+-*/%><='.includes(ch)) {
        tokens.push({ kind: 'op', value: ch, line: lineNum });
        i++;
        continue;
      }
      i++;
    }

    if (parenDepth === 0) {
      tokens.push({ kind: 'newline', value: '\n', line: lineNum });
    }
  }

  while (indentStack.length > 1) {
    indentStack.pop();
    tokens.push({ kind: 'dedent', value: '', line: lines.length });
  }
  tokens.push({ kind: 'eof', value: '', line: lines.length });
  return tokens;
}

export type PineExpr =
  | { type: 'lit'; value: number | boolean | string | null }
  | { type: 'ident'; name: string }
  | { type: 'index'; target: PineExpr; offset: PineExpr }
  | { type: 'unary'; op: string; arg: PineExpr }
  | { type: 'binary'; op: string; left: PineExpr; right: PineExpr }
  | { type: 'ternary'; cond: PineExpr; thenExpr: PineExpr; elseExpr: PineExpr }
  | { type: 'call'; callee: string; args: PineCallArg[]; id: number };

export interface PineCallArg {
  name?: string;
  value: PineExpr;
}

export type PineStmt =
  | { type: 'assign'; name: string; isVar: boolean; isReassign: boolean; expr: PineExpr; line: number }
  | { type: 'tuple_assign'; names: string[]; expr: PineExpr; line: number }
  | { type: 'if'; cond: PineExpr; thenBody: PineStmt[]; elseBody: PineStmt[]; line: number }
  | { type: 'expr'; expr: PineExpr; line: number };

const PINE_TYPE_PREFIXES = new Set(['int', 'float', 'bool', 'string', 'color', 'series', 'simple', 'const']);

class PineParser {
  private pos = 0;
  private callCounter = 1;
  private warnings: PineScriptDiagnostic[] = [];
  private inputs: PineInputDef[] = [];
  private title = 'Custom Pine Script';
  private shortTitle = 'Pine Script';
  private detectedType: 'strategy' | 'indicator' = 'indicator';
  private overlay = true;
  private hasExplicitStrategyCalls = false;
  private hasDynamicExitManagement = false;

  constructor(private readonly tokens: Token[]) {}

  private peek(offset = 0): Token {
    const idx = Math.min(this.tokens.length - 1, this.pos + offset);
    return this.tokens[idx];
  }

  private next(): Token {
    const t = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return t;
  }

  private skipNewlines(): void {
    while (this.peek().kind === 'newline') this.next();
  }

  private match(kind: TokKind, val?: string): boolean {
    const t = this.peek();
    if (t.kind !== kind) return false;
    if (val !== undefined && t.value !== val) return false;
    this.next();
    return true;
  }

  parse(): CompiledPineScript {
    const stmts = this.parseBlock(false);
    return {
      title: this.title,
      shortTitle: this.shortTitle,
      detectedType: this.detectedType,
      overlay: this.overlay,
      inputs: this.inputs,
      statements: stmts,
      warnings: this.warnings,
      hasExplicitStrategyCalls: this.hasExplicitStrategyCalls,
      hasDynamicExitManagement: this.hasDynamicExitManagement,
    };
  }

  private parseBlock(stopAtDedent: boolean): PineStmt[] {
    const stmts: PineStmt[] = [];
    while (this.peek().kind !== 'eof') {
      this.skipNewlines();
      const t = this.peek();
      if (t.kind === 'eof') break;
      if (stopAtDedent && t.kind === 'dedent') {
        this.next();
        break;
      }
      if (!stopAtDedent && t.kind === 'dedent') {
        this.next();
        continue;
      }
      if (t.kind === 'indent') {
        this.next();
        continue;
      }
      const stmt = this.parseStatement();
      if (stmt) stmts.push(stmt);
      while (this.peek().kind === 'newline') this.next();
    }
    return stmts;
  }

  private parseStatement(): PineStmt | null {
    const tok = this.peek();
    if (tok.kind === 'ident' && tok.value === 'if') {
      return this.parseIfStatement();
    }

    // Tuple destructuring: [a, b, c] = expr
    if (tok.kind === 'punct' && tok.value === '[') {
      const savePos = this.pos;
      this.next();
      const names: string[] = [];
      while (this.peek().kind !== 'eof' && !(this.peek().kind === 'punct' && this.peek().value === ']')) {
        if (this.peek().kind === 'ident') {
          names.push(this.next().value);
        } else {
          this.next();
        }
        this.match('punct', ',');
      }
      if (this.match('punct', ']') && this.match('op', '=')) {
        const expr = this.parseExpr();
        return { type: 'tuple_assign', names, expr, line: tok.line };
      }
      this.pos = savePos;
    }

    // Check variable declaration/assignment: [var] [type] name (= | :=) expr
    let isVar = false;
    const savePos = this.pos;
    if (tok.kind === 'ident' && (tok.value === 'var' || tok.value === 'varip')) {
      isVar = true;
      this.next();
    }
    if (this.peek().kind === 'ident' && PINE_TYPE_PREFIXES.has(this.peek().value)) {
      // Only treat as type qualifier if followed by another ident
      if (this.peek(1).kind === 'ident') {
        this.next();
      }
    }
    if (
      this.peek().kind === 'ident' &&
      this.peek(1).kind === 'op' &&
      (this.peek(1).value === '=' || this.peek(1).value === ':=')
    ) {
      const nameTok = this.next();
      const opTok = this.next();
      const isReassign = opTok.value === ':=';
      const expr = this.parseExpr();
      this.inspectStatementMeta(nameTok.value, expr);
      return {
        type: 'assign',
        name: nameTok.value,
        isVar,
        isReassign,
        expr,
        line: tok.line,
      };
    }
    this.pos = savePos;

    // Expression statement
    const expr = this.parseExpr();
    this.inspectStatementMeta(null, expr);
    return { type: 'expr', expr, line: tok.line };
  }

  private parseIfStatement(): PineStmt {
    const ifTok = this.next();
    const cond = this.parseExpr();
    this.skipNewlines();

    let thenBody: PineStmt[] = [];
    if (this.match('indent')) {
      thenBody = this.parseBlock(true);
    } else if (this.peek().kind !== 'eof' && this.peek().kind !== 'dedent') {
      const single = this.parseStatement();
      if (single) thenBody = [single];
    }

    this.skipNewlines();
    let elseBody: PineStmt[] = [];
    if (this.peek().kind === 'ident' && this.peek().value === 'else') {
      this.next();
      if (this.peek().kind === 'ident' && this.peek().value === 'if') {
        elseBody = [this.parseIfStatement()];
      } else {
        this.skipNewlines();
        if (this.match('indent')) {
          elseBody = this.parseBlock(true);
        } else if (this.peek().kind !== 'eof' && this.peek().kind !== 'dedent') {
          const single = this.parseStatement();
          if (single) elseBody = [single];
        }
      }
    }

    return { type: 'if', cond, thenBody, elseBody, line: ifTok.line };
  }

  private inspectStatementMeta(assignedName: string | null, expr: PineExpr): void {
    if (expr.type !== 'call') return;
    const fn = expr.callee;
    if (fn === 'strategy' || fn === 'indicator' || fn === 'study') {
      this.detectedType = fn === 'strategy' ? 'strategy' : 'indicator';
      const firstArg = expr.args.find((a) => !a.name || a.name === 'title');
      if (firstArg?.value.type === 'lit' && typeof firstArg.value.value === 'string') {
        this.title = firstArg.value.value;
        this.shortTitle = firstArg.value.value.slice(0, 28);
      }
      const shortArg = expr.args.find((a) => a.name === 'shorttitle');
      if (shortArg?.value.type === 'lit' && typeof shortArg.value.value === 'string') {
        this.shortTitle = shortArg.value.value.slice(0, 28);
      }
      const ovArg = expr.args.find((a) => a.name === 'overlay');
      if (ovArg?.value.type === 'lit' && typeof ovArg.value.value === 'boolean') {
        this.overlay = ovArg.value.value;
      }
    } else if (fn.startsWith('strategy.')) {
      this.hasExplicitStrategyCalls = true;
      this.detectedType = 'strategy';
      if (fn === 'strategy.close' || fn === 'strategy.close_all') {
        this.hasDynamicExitManagement = true;
      } else if (fn === 'strategy.exit') {
        const hasLimit = expr.args.some((a) => a.name === 'limit');
        if (!hasLimit) {
          this.hasDynamicExitManagement = true;
        }
      }
    } else if (
      assignedName &&
      (fn === 'input' ||
        fn === 'input.int' ||
        fn === 'input.float' ||
        fn === 'input.bool' ||
        fn === 'input.string')
    ) {
      const defArg = expr.args.find((a) => a.name === 'defval') ?? expr.args[0];
      const titleArg = expr.args.find((a) => a.name === 'title') ?? expr.args[1];
      const title =
        titleArg?.value.type === 'lit' && typeof titleArg.value.value === 'string'
          ? titleArg.value.value
          : assignedName;
      let defVal: number | boolean | string = 0;
      if (defArg?.value.type === 'lit' && defArg.value.value !== null) {
        defVal = defArg.value.value;
      } else if (defArg?.value.type === 'unary' && defArg.value.op === '-' && defArg.value.arg.type === 'lit' && typeof defArg.value.arg.value === 'number') {
        defVal = -defArg.value.arg.value;
      }
      const kind: PineInputDef['kind'] =
        fn === 'input.bool' || typeof defVal === 'boolean'
          ? 'bool'
          : fn === 'input.string' || typeof defVal === 'string'
          ? 'string'
          : fn === 'input.int'
          ? 'int'
          : 'float';
      this.inputs.push({
        varName: assignedName,
        title,
        kind,
        defaultValue: defVal,
      });
    }
  }

  private parseExpr(): PineExpr {
    return this.parseTernary();
  }

  private parseTernary(): PineExpr {
    const cond = this.parseOr();
    if (this.match('punct', '?')) {
      const thenExpr = this.parseExpr();
      this.match('punct', ':');
      const elseExpr = this.parseExpr();
      return { type: 'ternary', cond, thenExpr, elseExpr };
    }
    return cond;
  }

  private parseOr(): PineExpr {
    let left = this.parseAnd();
    while (this.peek().kind === 'ident' && this.peek().value === 'or') {
      this.next();
      const right = this.parseAnd();
      left = { type: 'binary', op: 'or', left, right };
    }
    return left;
  }

  private parseAnd(): PineExpr {
    let left = this.parseEquality();
    while (this.peek().kind === 'ident' && this.peek().value === 'and') {
      this.next();
      const right = this.parseEquality();
      left = { type: 'binary', op: 'and', left, right };
    }
    return left;
  }

  private parseEquality(): PineExpr {
    let left = this.parseComparison();
    while (
      this.peek().kind === 'op' &&
      (this.peek().value === '==' || this.peek().value === '!=')
    ) {
      const op = this.next().value;
      const right = this.parseComparison();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseComparison(): PineExpr {
    let left = this.parseAdd();
    while (
      this.peek().kind === 'op' &&
      ['>', '<', '>=', '<='].includes(this.peek().value)
    ) {
      const op = this.next().value;
      const right = this.parseAdd();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseAdd(): PineExpr {
    let left = this.parseMul();
    while (
      this.peek().kind === 'op' &&
      (this.peek().value === '+' || this.peek().value === '-')
    ) {
      const op = this.next().value;
      const right = this.parseMul();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseMul(): PineExpr {
    let left = this.parseUnary();
    while (
      this.peek().kind === 'op' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const op = this.next().value;
      const right = this.parseUnary();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): PineExpr {
    if (this.peek().kind === 'op' && (this.peek().value === '-' || this.peek().value === '+')) {
      const op = this.next().value;
      return { type: 'unary', op, arg: this.parseUnary() };
    }
    if (this.peek().kind === 'ident' && this.peek().value === 'not') {
      this.next();
      return { type: 'unary', op: 'not', arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): PineExpr {
    let expr = this.parsePrimary();
    while (this.peek().kind === 'punct' && this.peek().value === '[') {
      this.next();
      const offset = this.parseExpr();
      this.match('punct', ']');
      expr = { type: 'index', target: expr, offset };
    }
    return expr;
  }

  private parsePrimary(): PineExpr {
    const t = this.peek();
    if (t.kind === 'num') {
      this.next();
      const num = parseFloat(t.value);
      return { type: 'lit', value: Number.isFinite(num) ? num : 0 };
    }
    if (t.kind === 'str' || t.kind === 'color') {
      this.next();
      return { type: 'lit', value: t.value };
    }
    if (t.kind === 'punct' && t.value === '(') {
      this.next();
      const inner = this.parseExpr();
      this.match('punct', ')');
      return inner;
    }
    if (t.kind === 'ident') {
      this.next();
      if (t.value === 'true') return { type: 'lit', value: true };
      if (t.value === 'false') return { type: 'lit', value: false };
      if (t.value === 'na') return { type: 'lit', value: null };
      if (t.value in COLOR_LITERALS) {
        return { type: 'lit', value: COLOR_LITERALS[t.value] };
      }

      if (this.match('punct', '(')) {
        const args: PineCallArg[] = [];
        while (
          this.peek().kind !== 'eof' &&
          !(this.peek().kind === 'punct' && this.peek().value === ')')
        ) {
          if (
            this.peek().kind === 'ident' &&
            this.peek(1).kind === 'op' &&
            this.peek(1).value === '='
          ) {
            const argName = this.next().value;
            this.next();
            const val = this.parseExpr();
            args.push({ name: argName, value: val });
          } else {
            const val = this.parseExpr();
            args.push({ value: val });
          }
          if (!this.match('punct', ',')) break;
        }
        this.match('punct', ')');
        return { type: 'call', callee: t.value, args, id: this.callCounter++ };
      }
      return { type: 'ident', name: t.value };
    }

    this.next();
    return { type: 'lit', value: null };
  }
}

export function compilePineScript(source: string): CompiledPineScript {
  const tokens = tokenizePine(source);
  const parser = new PineParser(tokens);
  return parser.parse();
}

// ============================================================================
// Stateful Bar-by-Bar Execution Runtime
// ============================================================================

type PineVal = number | boolean | string | null | PineVal[];

interface CallState {
  hist: number[];
  aux1?: number;
  aux2?: number;
  aux3?: number;
  aux4?: number;
  boolHist?: boolean[];
}

export interface PineBarEvaluation {
  signals: PineSignalEvent[];
  plots: Array<{ id: string; title: string; color: string; value: number | null }>;
}

export interface PineEvaluatorRuntimeMeta {
  positionAvgPrice?: number;
  equity?: number;
  netProfit?: number;
  closedTrades?: number;
}

export interface PineEvaluatorOptions {
  timezone?: string;
  tickSize?: number;
  pointValue?: number;
  timeframe?: string;
}

function fastClockInTimezone(
  unixSec: number,
  tz: string
): { minutesOfDay: number; hour: number; minute: number; dayInt: number; dayOfWeek: number } {
  const norm = tz.trim().toUpperCase();
  if (norm === 'UTC' || norm === 'ETC/UTC' || norm === 'GMT') {
    const secInDay = ((unixSec % 86400) + 86400) % 86400;
    const minutesOfDay = (secInDay / 60) | 0;
    const dayInt = Math.floor(unixSec / 86400);
    // 1970-01-01 was Thursday (JS getUTCDay = 4). TradingView dayofweek: 1=Sun .. 7=Sat
    const dowZero = (((dayInt + 4) % 7) + 7) % 7;
    return {
      minutesOfDay,
      hour: (minutesOfDay / 60) | 0,
      minute: minutesOfDay % 60,
      dayInt,
      dayOfWeek: dowZero + 1,
    };
  }
  const fast = getNYFastDayAndMinutes(unixSec, tz);
  const dowZero = new Date(unixSec * 1000).getUTCDay();
  return {
    minutesOfDay: fast.minutesOfDay,
    hour: (fast.minutesOfDay / 60) | 0,
    minute: fast.minutesOfDay % 60,
    dayInt: fast.futuresDayInt,
    dayOfWeek: dowZero + 1,
  };
}

export class PineScriptEvaluator {
  private readonly bars: VPCandle[] = [];
  private totalBarsSeen = 0;
  private readonly persistentVars = new Map<string, PineVal>();
  private readonly varHist = new Map<string, PineVal[]>();
  private readonly callStates = new Map<number, CallState>();
  private readonly plotMeta = new Map<string, { title: string; color: string }>();
  private readonly vwapHist: number[] = [];
  private vwapDayInt = Number.MIN_SAFE_INTEGER;
  private vwapPVSum = 0;
  private vwapVolSum = 0;
  private readonly timezone: string;
  private readonly tickSize: number;
  private readonly pointValue: number;
  private readonly timeframe: string;

  constructor(private readonly compiled: CompiledPineScript, opts: PineEvaluatorOptions = {}) {
    this.timezone = opts.timezone || 'America/New_York';
    this.tickSize = opts.tickSize && opts.tickSize > 0 ? opts.tickSize : 0.01;
    this.pointValue = opts.pointValue && opts.pointValue > 0 ? opts.pointValue : 100;
    this.timeframe = opts.timeframe || '5m';
  }

  getPlotTitles(): Array<{ id: string; title: string; color: string }> {
    return Array.from(this.plotMeta.entries()).map(([id, m]) => ({ id, ...m }));
  }

  stepBar(bar: VPCandle, positionSize: number, meta: PineEvaluatorRuntimeMeta = {}): PineBarEvaluation {
    this.totalBarsSeen += 1;
    this.bars.push(bar);
    if (this.bars.length > 1000) {
      this.bars.shift();
    }
    const barIdx = this.bars.length - 1;
    const globalBarIdx = this.totalBarsSeen - 1;

    // Update true cumulative session-reset VWAP (NY Futures Day 18:00 rollover)
    const clock = fastClockInTimezone(bar.time, this.timezone);
    if (clock.dayInt !== this.vwapDayInt) {
      this.vwapDayInt = clock.dayInt;
      this.vwapPVSum = 0;
      this.vwapVolSum = 0;
    }
    const hlc3Now = (bar.high + bar.low + bar.close) / 3;
    const volNow = Math.max(bar.volume, 1);
    this.vwapPVSum += hlc3Now * volNow;
    this.vwapVolSum += volNow;
    const vwapVal = this.vwapVolSum > 0 ? this.vwapPVSum / this.vwapVolSum : hlc3Now;
    this.vwapHist.push(vwapVal);
    if (this.vwapHist.length > 1000) this.vwapHist.shift();

    let nyPartsCache: ReturnType<typeof getNYDateTimeParts> | null = null;
    const getNyParts = () => {
      if (!nyPartsCache) {
        nyPartsCache = getNYDateTimeParts(bar.time, this.timezone);
      }
      return nyPartsCache;
    };

    const locals = new Map<string, PineVal>();
    const varWrittenThisBar = new Set<string>();
    const signals: PineSignalEvent[] = [];
    const barPlots: Array<{ id: string; title: string; color: string; value: number | null }> = [];
    const indicatorLongVars: boolean[] = [];
    const indicatorShortVars: boolean[] = [];

    const readVar = (name: string, offset = 0): PineVal => {
      if (offset === 0) {
        switch (name) {
          case 'open':
            return bar.open;
          case 'high':
            return bar.high;
          case 'low':
            return bar.low;
          case 'close':
            return bar.close;
          case 'volume':
            return bar.volume;
          case 'hl2':
            return (bar.high + bar.low) / 2;
          case 'hlc3':
            return hlc3Now;
          case 'ohlc4':
            return (bar.open + bar.high + bar.low + bar.close) / 4;
          case 'bar_index':
            return globalBarIdx;
          case 'time':
            return bar.time * 1000;
          case 'hour':
            return clock.hour;
          case 'minute':
            return clock.minute;
          case 'dayofweek':
            return clock.dayOfWeek;
          case 'year':
            return getNyParts().year;
          case 'month':
            return getNyParts().month;
          case 'dayofmonth':
            return getNyParts().day;
          case 'timeframe.period':
            return this.timeframe;
          case 'syminfo.mintick':
            return this.tickSize;
          case 'syminfo.pointvalue':
            return this.pointValue;
          case 'ta.tr':
          case 'tr':
            return this.calcTrueRange(barIdx);
          case 'ta.vwap':
          case 'vwap':
            return vwapVal;
          case 'strategy.long':
            return 'LONG';
          case 'strategy.short':
            return 'SHORT';
          case 'strategy.position_size':
            return positionSize;
          case 'strategy.position_avg_price':
            return meta.positionAvgPrice ?? (positionSize !== 0 ? bar.close : 0);
          case 'strategy.opentrades':
            return positionSize !== 0 ? 1 : 0;
          case 'strategy.equity':
            return meta.equity ?? 0;
          case 'strategy.netprofit':
            return meta.netProfit ?? 0;
          case 'strategy.closedtrades':
            return meta.closedTrades ?? 0;
          default:
            break;
        }
        if (locals.has(name)) return locals.get(name)!;
        if (this.persistentVars.has(name)) return this.persistentVars.get(name)!;
        return null;
      }

      const targetIdx = barIdx - offset;
      if (targetIdx < 0) return null;
      const b = this.bars[targetIdx];
      switch (name) {
        case 'open':
          return b.open;
        case 'high':
          return b.high;
        case 'low':
          return b.low;
        case 'close':
          return b.close;
        case 'volume':
          return b.volume;
        case 'hl2':
          return (b.high + b.low) / 2;
        case 'hlc3':
          return (b.high + b.low + b.close) / 3;
        case 'ohlc4':
          return (b.open + b.high + b.low + b.close) / 4;
        case 'bar_index':
          return Math.max(0, globalBarIdx - offset);
        case 'time':
          return b.time * 1000;
        case 'hour':
          return fastClockInTimezone(b.time, this.timezone).hour;
        case 'minute':
          return fastClockInTimezone(b.time, this.timezone).minute;
        case 'dayofweek':
          return fastClockInTimezone(b.time, this.timezone).dayOfWeek;
        case 'ta.tr':
        case 'tr':
          return this.calcTrueRange(targetIdx);
        case 'ta.vwap':
        case 'vwap': {
          const vIdx = this.vwapHist.length - 1 - offset;
          return vIdx >= 0 ? this.vwapHist[vIdx] : null;
        }
        default: {
          const hist = this.varHist.get(name);
          if (!hist || offset >= hist.length) return null;
          return hist[hist.length - 1 - offset];
        }
      }
    };

    const writeVar = (name: string, val: PineVal, isVar: boolean) => {
      if (isVar) {
        this.persistentVars.set(name, val);
      } else {
        locals.set(name, val);
      }
      if (!Array.isArray(val)) {
        let hist = this.varHist.get(name);
        if (!hist) {
          hist = [];
          this.varHist.set(name, hist);
        }
        if (varWrittenThisBar.has(name) && hist.length > 0) {
          hist[hist.length - 1] = val;
        } else {
          hist.push(val);
          if (hist.length > 600) hist.shift();
          varWrittenThisBar.add(name);
        }
      }
    };

    const toNum = (v: PineVal): number | null => {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (typeof v === 'boolean') return v ? 1 : 0;
      return null;
    };

    const toBool = (v: PineVal): boolean => {
      if (typeof v === 'boolean') return v;
      if (typeof v === 'number') return Number.isFinite(v) && v !== 0;
      if (typeof v === 'string') return v.length > 0;
      return false;
    };

    const evalExpr = (expr: PineExpr, historyOffset = 0): PineVal => {
      switch (expr.type) {
        case 'lit':
          return expr.value;
        case 'ident':
          return readVar(expr.name, historyOffset);
        case 'index': {
          const offNum = toNum(evalExpr(expr.offset, 0));
          const off = offNum !== null ? Math.max(0, Math.round(offNum)) : 0;
          return evalExpr(expr.target, historyOffset + off);
        }
        case 'unary': {
          const v = evalExpr(expr.arg, historyOffset);
          if (expr.op === 'not') return !toBool(v);
          const n = toNum(v);
          if (n === null) return null;
          return expr.op === '-' ? -n : n;
        }
        case 'ternary': {
          const c = toBool(evalExpr(expr.cond, historyOffset));
          return c ? evalExpr(expr.thenExpr, historyOffset) : evalExpr(expr.elseExpr, historyOffset);
        }
        case 'binary': {
          if (expr.op === 'and') {
            return toBool(evalExpr(expr.left, historyOffset)) && toBool(evalExpr(expr.right, historyOffset));
          }
          if (expr.op === 'or') {
            return toBool(evalExpr(expr.left, historyOffset)) || toBool(evalExpr(expr.right, historyOffset));
          }
          const lv = evalExpr(expr.left, historyOffset);
          const rv = evalExpr(expr.right, historyOffset);
          if (expr.op === '==') return lv === rv;
          if (expr.op === '!=') return lv !== rv;
          const ln = toNum(lv);
          const rn = toNum(rv);
          if (ln === null || rn === null) return null;
          switch (expr.op) {
            case '+':
              return ln + rn;
            case '-':
              return ln - rn;
            case '*':
              return ln * rn;
            case '/':
              return rn === 0 ? null : ln / rn;
            case '%':
              return rn === 0 ? null : ln % rn;
            case '>':
              return ln > rn;
            case '>=':
              return ln >= rn;
            case '<':
              return ln < rn;
            case '<=':
              return ln <= rn;
            default:
              return null;
          }
        }
        case 'call':
          return this.evalCall(
            expr,
            historyOffset,
            evalExpr,
            toNum,
            toBool,
            signals,
            barPlots,
            barIdx,
            positionSize,
            indicatorLongVars,
            indicatorShortVars
          );
      }
    };

    const execStmts = (stmts: PineStmt[]) => {
      for (const st of stmts) {
        if (st.type === 'assign') {
          if (st.isVar && this.persistentVars.has(st.name) && !st.isReassign) {
            const existing = this.persistentVars.get(st.name)!;
            writeVar(st.name, existing, true);
            continue;
          }
          const val = evalExpr(st.expr, 0);
          const isPersistent = st.isVar || (st.isReassign && this.persistentVars.has(st.name));
          writeVar(st.name, val, isPersistent);

          const lower = st.name.toLowerCase();
          if (
            !this.compiled.hasExplicitStrategyCalls &&
            typeof val === 'boolean' &&
            val === true
          ) {
            if (/(long|buy|bull)_?(sig|cond|entry|signal)?$/.test(lower) || lower === 'long' || lower === 'buy') {
              indicatorLongVars.push(true);
            } else if (/(short|sell|bear)_?(sig|cond|entry|signal)?$/.test(lower) || lower === 'short' || lower === 'sell') {
              indicatorShortVars.push(true);
            }
          }
        } else if (st.type === 'tuple_assign') {
          const val = evalExpr(st.expr, 0);
          const arr = Array.isArray(val) ? val : [val];
          st.names.forEach((n, idx) => {
            if (n !== '_') writeVar(n, arr[idx] ?? null, false);
          });
        } else if (st.type === 'if') {
          if (toBool(evalExpr(st.cond, 0))) {
            execStmts(st.thenBody);
          } else if (st.elseBody.length > 0) {
            execStmts(st.elseBody);
          }
        } else {
          evalExpr(st.expr, 0);
        }
      }
    };

    execStmts(this.compiled.statements);

    // If user pasted an indicator (no strategy.entry), promote boolean buy/sell conditions cleanly
    if (!this.compiled.hasExplicitStrategyCalls && signals.length === 0) {
      if (indicatorLongVars.length > 0) {
        signals.push({
          side: 'LONG',
          reason: `${this.compiled.shortTitle} Long`,
          stopPrice: null,
          targetPrice: null,
          action: 'entry',
          entryId: 'Long',
        });
      } else if (indicatorShortVars.length > 0) {
        signals.push({
          side: 'SHORT',
          reason: `${this.compiled.shortTitle} Short`,
          stopPrice: null,
          targetPrice: null,
          action: 'entry',
          entryId: 'Short',
        });
      }
    }

    return { signals, plots: barPlots };
  }

  private calcTrueRange(idx: number): number {
    const b = this.bars[idx];
    if (!b) return 0;
    if (idx <= 0) return b.high - b.low;
    const pc = this.bars[idx - 1].close;
    return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
  }

  private getOrCreateCallState(id: number): CallState {
    let cs = this.callStates.get(id);
    if (!cs) {
      cs = { hist: [] };
      this.callStates.set(id, cs);
    }
    return cs;
  }

  private evalCall(
    call: Extract<PineExpr, { type: 'call' }>,
    historyOffset: number,
    evalExpr: (e: PineExpr, off?: number) => PineVal,
    toNum: (v: PineVal) => number | null,
    toBool: (v: PineVal) => boolean,
    signals: PineSignalEvent[],
    barPlots: Array<{ id: string; title: string; color: string; value: number | null }>,
    barIdx: number,
    positionSize: number,
    indicatorLongVars: boolean[],
    indicatorShortVars: boolean[]
  ): PineVal {
    const rawName = call.callee;
    const fn =
      rawName.startsWith('ta.') ||
      rawName.startsWith('math.') ||
      rawName.startsWith('strategy.') ||
      rawName.startsWith('input.')
        ? rawName
        : [
            'sma',
            'ema',
            'rma',
            'wma',
            'rsi',
            'atr',
            'macd',
            'bb',
            'supertrend',
            'highest',
            'lowest',
            'stdev',
            'crossover',
            'crossunder',
            'cross',
            'rising',
            'falling',
            'change',
            'valuewhen',
            'barssince',
            'dmi',
            'adx',
            'cum',
            'pivothigh',
            'pivotlow',
            'vwap',
          ].includes(rawName)
        ? `ta.${rawName}`
        : [
            'abs',
            'max',
            'min',
            'round',
            'floor',
            'ceil',
            'sqrt',
            'pow',
            'log',
            'sign',
            'avg',
            'round_to_mintick',
          ].includes(rawName)
        ? `math.${rawName}`
        : rawName;

    const posArgs = call.args.filter((a) => !a.name);
    const getArg = (idx?: number, named?: string): PineExpr | undefined => {
      if (named) {
        const byName = call.args.find((a) => a.name === named);
        if (byName) return byName.value;
      }
      if (idx === undefined) return undefined;
      return posArgs[idx]?.value ?? call.args[idx]?.value;
    };

    // Metadata / inputs / visual no-ops
    if (fn === 'strategy' || fn === 'indicator' || fn === 'study' || fn === 'bgcolor' || fn === 'fill' || fn === 'barcolor') {
      return null;
    }
    if (fn === 'input' || fn.startsWith('input.')) {
      const def = getArg(0, 'defval');
      return def ? evalExpr(def, historyOffset) : 0;
    }

    // Time & Session built-ins
    if (fn === 'in_session' || fn === 'time') {
      const targetIdx = barIdx - historyOffset;
      if (targetIdx < 0 || !this.bars[targetIdx]) return fn === 'in_session' ? false : null;
      const b = this.bars[targetIdx];
      if (fn === 'in_session') {
        const sessRaw = String((getArg(0, 'session') ? evalExpr(getArg(0, 'session')!, 0) : '') ?? '');
        const tzRaw = String((getArg(1, 'timezone') ? evalExpr(getArg(1, 'timezone')!, 0) : this.timezone) ?? this.timezone);
        if (!sessRaw) return false;
        const clk = fastClockInTimezone(b.time, tzRaw);
        return isMinutesInSession(clk.minutesOfDay, sessRaw.replace(/:/g, ''));
      }
      // time(timeframe, session[, timezone])
      const sessArg = getArg(1, 'session');
      if (!sessArg) return b.time * 1000;
      const sessRaw = String(evalExpr(sessArg, 0) ?? '');
      const tzArg = getArg(2, 'timezone');
      const tzRaw = String((tzArg ? evalExpr(tzArg, 0) : this.timezone) ?? this.timezone);
      const clk = fastClockInTimezone(b.time, tzRaw);
      return isMinutesInSession(clk.minutesOfDay, sessRaw.replace(/:/g, '')) ? b.time * 1000 : null;
    }

    if (fn === 'hour' || fn === 'minute' || fn === 'dayofweek') {
      const targetIdx = barIdx - historyOffset;
      if (targetIdx < 0 || !this.bars[targetIdx]) return null;
      const tzArg = getArg(1, 'timezone');
      const tzRaw = String((tzArg ? evalExpr(tzArg, 0) : this.timezone) ?? this.timezone);
      const clk = fastClockInTimezone(this.bars[targetIdx].time, tzRaw);
      return fn === 'hour' ? clk.hour : fn === 'minute' ? clk.minute : clk.dayOfWeek;
    }

    // Null / NZ helpers
    if (fn === 'na') {
      const a = getArg(0);
      return a ? evalExpr(a, historyOffset) === null : true;
    }
    if (fn === 'nz') {
      const a = getArg(0);
      const rep = getArg(1);
      const val = a ? evalExpr(a, historyOffset) : null;
      if (val !== null) return val;
      return rep ? evalExpr(rep, historyOffset) : 0;
    }

    // Math helpers
    if (fn.startsWith('math.')) {
      const vals = call.args.map((a) => toNum(evalExpr(a.value, historyOffset))).filter((n): n is number => n !== null);
      if (vals.length === 0) return null;
      switch (fn) {
        case 'math.abs':
          return Math.abs(vals[0]);
        case 'math.max':
          return Math.max(...vals);
        case 'math.min':
          return Math.min(...vals);
        case 'math.round':
          return Math.round(vals[0]);
        case 'math.round_to_mintick':
          return roundToTick(vals[0], this.tickSize);
        case 'math.floor':
          return Math.floor(vals[0]);
        case 'math.ceil':
          return Math.ceil(vals[0]);
        case 'math.sqrt':
          return vals[0] >= 0 ? Math.sqrt(vals[0]) : null;
        case 'math.pow':
          return vals.length >= 2 ? Math.pow(vals[0], vals[1]) : null;
        case 'math.log':
          return vals[0] > 0 ? Math.log(vals[0]) : null;
        case 'math.sign':
          return Math.sign(vals[0]);
        case 'math.avg':
          return vals.reduce((a, b) => a + b, 0) / vals.length;
      }
    }

    // Plotting / Alerts
    if (fn === 'plot' || fn === 'hline') {
      if (historyOffset > 0) return null;
      const srcExpr = getArg(0, fn === 'hline' ? 'price' : 'series');
      const val = srcExpr ? toNum(evalExpr(srcExpr, 0)) : null;
      const titleExpr = getArg(1, 'title');
      const colExpr = getArg(2, 'color');
      const titleRaw = titleExpr ? evalExpr(titleExpr, 0) : null;
      const colRaw = colExpr ? evalExpr(colExpr, 0) : null;
      const plotId = `plot_${call.id}`;
      const title = typeof titleRaw === 'string' && titleRaw ? titleRaw : `Plot ${call.id}`;
      const color = typeof colRaw === 'string' && colRaw.startsWith('#') ? colRaw : '#84ceff';
      this.plotMeta.set(plotId, { title, color });
      barPlots.push({ id: plotId, title, color, value: val });
      return val;
    }

    if (fn === 'plotshape' || fn === 'alertcondition') {
      if (historyOffset > 0) return null;
      const condExpr = getArg(0, fn === 'plotshape' ? 'series' : 'condition');
      const condVal = condExpr ? toBool(evalExpr(condExpr, 0)) : false;
      if (condVal && !this.compiled.hasExplicitStrategyCalls) {
        const titleExpr = getArg(1, 'title');
        const textExpr = getArg(undefined, 'text');
        const msg = String(
          (textExpr ? evalExpr(textExpr, 0) : null) ??
            (titleExpr ? evalExpr(titleExpr, 0) : null) ??
            ''
        ).toLowerCase();
        if (/(buy|long|bull)/.test(msg)) indicatorLongVars.push(true);
        else if (/(sell|short|bear)/.test(msg)) indicatorShortVars.push(true);
      }
      return null;
    }

    // Strategy Actions
    if (fn === 'strategy.entry' || fn === 'strategy.order') {
      if (historyOffset > 0) return null;
      const whenExpr = getArg(undefined, 'when');
      if (whenExpr && !toBool(evalExpr(whenExpr, 0))) return null;
      const idVal = String((getArg(0, 'id') ? evalExpr(getArg(0, 'id')!, 0) : null) ?? 'Entry');
      const dirExpr = getArg(1, 'direction');
      const dirRaw = String((dirExpr ? evalExpr(dirExpr, 0) : null) ?? '').toUpperCase();
      const side: 'LONG' | 'SHORT' =
        dirRaw === 'SHORT' || dirRaw.includes('SHORT') || dirRaw.includes('SELL') ? 'SHORT' : 'LONG';
      const stopExpr = getArg(undefined, 'stop');
      const limitExpr = getArg(undefined, 'limit');
      const stopVal = stopExpr ? toNum(evalExpr(stopExpr, 0)) : null;
      const targetVal = limitExpr ? toNum(evalExpr(limitExpr, 0)) : null;
      signals.push({
        side,
        reason: `${this.compiled.shortTitle}: ${idVal}`,
        stopPrice: stopVal,
        targetPrice: targetVal,
        hasExplicitLimit: targetVal !== null,
        action: 'entry',
        entryId: idVal,
      });
      return null;
    }

    if (fn === 'strategy.close' || fn === 'strategy.close_all') {
      if (historyOffset > 0) return null;
      const whenExpr = getArg(undefined, 'when');
      if (whenExpr && !toBool(evalExpr(whenExpr, 0))) return null;
      const idVal = String((getArg(0, 'id') ? evalExpr(getArg(0, 'id')!, 0) : null) ?? 'Close');
      signals.push({
        side: positionSize < 0 ? 'SHORT' : 'LONG',
        reason: `${this.compiled.shortTitle}: Close ${idVal}`,
        stopPrice: null,
        targetPrice: null,
        action: fn === 'strategy.close_all' ? 'close_all' : 'close',
        entryId: idVal,
      });
      return null;
    }

    if (fn === 'strategy.exit') {
      if (historyOffset > 0) return null;
      const whenExpr = getArg(undefined, 'when');
      if (whenExpr && !toBool(evalExpr(whenExpr, 0))) return null;
      const idVal = String((getArg(0, 'id') ? evalExpr(getArg(0, 'id')!, 0) : null) ?? 'Exit');
      const fromExpr = getArg(1, 'from_entry');
      const fromVal = fromExpr ? String(evalExpr(fromExpr, 0) ?? '') : '';
      const stopExpr = getArg(undefined, 'stop');
      const limitExpr = getArg(undefined, 'limit');
      const trailPtsExpr = getArg(undefined, 'trail_points');
      const trailOffExpr = getArg(undefined, 'trail_offset');
      const stopVal = stopExpr ? toNum(evalExpr(stopExpr, 0)) : null;
      const limitVal = limitExpr ? toNum(evalExpr(limitExpr, 0)) : null;
      const trailPts = trailPtsExpr ? toNum(evalExpr(trailPtsExpr, 0)) : null;
      const trailOff = trailOffExpr ? toNum(evalExpr(trailOffExpr, 0)) : null;

      if (stopVal !== null || limitVal !== null || (trailPts !== null && trailOff !== null)) {
        const lastSig = [...signals].reverse().find((s) => s.action === 'entry');
        if (lastSig) {
          if (stopVal !== null) lastSig.stopPrice = stopVal;
          if (limitVal !== null) {
            lastSig.targetPrice = limitVal;
            lastSig.hasExplicitLimit = true;
          }
          if (trailPts !== null) lastSig.trailPoints = trailPts;
          if (trailOff !== null) lastSig.trailOffset = trailOff;
        } else if (positionSize !== 0) {
          signals.push({
            side: positionSize > 0 ? 'LONG' : 'SHORT',
            reason: `${this.compiled.shortTitle}: Trail ${idVal}`,
            stopPrice: stopVal,
            targetPrice: limitVal,
            hasExplicitLimit: limitVal !== null,
            trailPoints: trailPts,
            trailOffset: trailOff,
            fromEntry: fromVal || undefined,
            action: 'modify',
            entryId: idVal,
          });
        }
      }
      return null;
    }

    if (fn === 'ta.vwap') {
      const targetIdx = barIdx - historyOffset;
      if (targetIdx < 0) return null;
      const vIdx = this.vwapHist.length - 1 - historyOffset;
      return vIdx >= 0 ? this.vwapHist[vIdx] : null;
    }

    // =========================================================================
    // Technical Analysis Functions (stateful O(1) per bar)
    // =========================================================================
    const cs = this.getOrCreateCallState(call.id);

    // If looking back in call history via `[historyOffset]`
    if (historyOffset > 0) {
      if (historyOffset < cs.hist.length) {
        return cs.hist[cs.hist.length - 1 - historyOffset];
      }
      return null;
    }

    const pushHist = (val: number | null): number | null => {
      cs.hist.push(val === null ? Number.NaN : val);
      if (cs.hist.length > 600) cs.hist.shift();
      return val;
    };

    if (fn === 'ta.sma' || fn === 'ta.wma') {
      const srcExpr = getArg(0, 'source');
      const lenExpr = getArg(1, 'length');
      const len = Math.max(1, Math.round(toNum(lenExpr ? evalExpr(lenExpr, 0) : 14) ?? 14));
      const vals: number[] = [];
      for (let off = 0; off < len; off++) {
        const v = srcExpr ? toNum(evalExpr(srcExpr, off)) : null;
        if (v === null) return pushHist(null);
        vals.push(v);
      }
      if (fn === 'ta.sma') {
        return pushHist(vals.reduce((a, b) => a + b, 0) / len);
      }
      let num = 0;
      let den = 0;
      for (let i = 0; i < len; i++) {
        const w = len - i;
        num += vals[i] * w;
        den += w;
      }
      return pushHist(den > 0 ? num / den : null);
    }

    if (fn === 'ta.ema' || fn === 'ta.rma') {
      const srcExpr = getArg(0, 'source');
      const lenExpr = getArg(1, 'length');
      const len = Math.max(1, Math.round(toNum(lenExpr ? evalExpr(lenExpr, 0) : 14) ?? 14));
      const x = srcExpr ? toNum(evalExpr(srcExpr, 0)) : null;
      if (x === null) return pushHist(cs.aux1 ?? null);
      const alpha = fn === 'ta.ema' ? 2 / (len + 1) : 1 / len;
      if (cs.aux1 === undefined) {
        cs.aux1 = x;
      } else {
        cs.aux1 = alpha * x + (1 - alpha) * cs.aux1;
      }
      return pushHist(cs.aux1);
    }

    if (fn === 'ta.cum') {
      const srcExpr = getArg(0, 'source');
      const x = srcExpr ? toNum(evalExpr(srcExpr, 0)) : null;
      if (x !== null) cs.aux1 = (cs.aux1 ?? 0) + x;
      return pushHist(cs.aux1 ?? null);
    }

    if (fn === 'ta.atr') {
      const lenExpr = getArg(0, 'length');
      const len = Math.max(1, Math.round(toNum(lenExpr ? evalExpr(lenExpr, 0) : 14) ?? 14));
      const tr = this.calcTrueRange(barIdx);
      if (cs.aux1 === undefined) {
        cs.aux1 = tr;
      } else {
        cs.aux1 = ((len - 1) * cs.aux1 + tr) / len;
      }
      return pushHist(cs.aux1);
    }

    if (fn === 'ta.dmi' || fn === 'ta.adx') {
      const diLen = Math.max(1, Math.round(toNum(getArg(0) ? evalExpr(getArg(0)!, 0) : 14) ?? 14));
      const adxLen = Math.max(
        1,
        Math.round(toNum(fn === 'ta.adx' ? diLen : getArg(1) ? evalExpr(getArg(1)!, 0) : diLen) ?? diLen)
      );
      if (barIdx <= 0) {
        return fn === 'ta.adx' ? pushHist(0) : [0, 0, 0];
      }
      const cur = this.bars[barIdx];
      const prev = this.bars[barIdx - 1];
      const upMove = cur.high - prev.high;
      const downMove = prev.low - cur.low;
      const plusDM = upMove > downMove && upMove > 0 ? upMove : 0;
      const minusDM = downMove > upMove && downMove > 0 ? downMove : 0;
      const tr = this.calcTrueRange(barIdx);

      // aux1 = smoothedTR, aux2 = smoothed +DM, aux3 = smoothed -DM, aux4 = smoothed ADX
      cs.aux1 = cs.aux1 === undefined ? tr : ((diLen - 1) * cs.aux1 + tr) / diLen;
      cs.aux2 = cs.aux2 === undefined ? plusDM : ((diLen - 1) * cs.aux2 + plusDM) / diLen;
      cs.aux3 = cs.aux3 === undefined ? minusDM : ((diLen - 1) * cs.aux3 + minusDM) / diLen;

      const plusDI = cs.aux1 > 0 ? (100 * cs.aux2) / cs.aux1 : 0;
      const minusDI = cs.aux1 > 0 ? (100 * cs.aux3) / cs.aux1 : 0;
      const diSum = plusDI + minusDI;
      const dx = diSum > 0 ? (100 * Math.abs(plusDI - minusDI)) / diSum : 0;
      cs.aux4 = cs.aux4 === undefined ? dx : ((adxLen - 1) * cs.aux4 + dx) / adxLen;

      pushHist(cs.aux4);
      return fn === 'ta.adx' ? cs.aux4 : [plusDI, minusDI, cs.aux4];
    }

    if (fn === 'ta.rsi') {
      const srcExpr = getArg(0, 'source');
      const lenExpr = getArg(1, 'length');
      const len = Math.max(1, Math.round(toNum(lenExpr ? evalExpr(lenExpr, 0) : 14) ?? 14));
      const cur = srcExpr ? toNum(evalExpr(srcExpr, 0)) : null;
      const prev = srcExpr ? toNum(evalExpr(srcExpr, 1)) : null;
      if (cur === null || prev === null) return pushHist(null);
      const ch = cur - prev;
      const gain = ch > 0 ? ch : 0;
      const loss = ch < 0 ? -ch : 0;
      cs.aux1 = cs.aux1 === undefined ? gain : ((len - 1) * cs.aux1 + gain) / len;
      cs.aux2 = cs.aux2 === undefined ? loss : ((len - 1) * cs.aux2 + loss) / len;
      if (cs.aux2 === 0) return pushHist(100);
      const rs = cs.aux1 / cs.aux2;
      return pushHist(100 - 100 / (1 + rs));
    }

    if (fn === 'ta.macd') {
      const srcExpr = getArg(0, 'source');
      const fastLen = Math.max(1, Math.round(toNum(getArg(1) ? evalExpr(getArg(1)!, 0) : 12) ?? 12));
      const slowLen = Math.max(1, Math.round(toNum(getArg(2) ? evalExpr(getArg(2)!, 0) : 26) ?? 26));
      const sigLen = Math.max(1, Math.round(toNum(getArg(3) ? evalExpr(getArg(3)!, 0) : 9) ?? 9));
      const x = srcExpr ? toNum(evalExpr(srcExpr, 0)) : null;
      if (x === null) return [null, null, null];
      const kf = 2 / (fastLen + 1);
      const ks = 2 / (slowLen + 1);
      const ksig = 2 / (sigLen + 1);
      cs.aux1 = cs.aux1 === undefined ? x : kf * x + (1 - kf) * cs.aux1;
      cs.aux2 = cs.aux2 === undefined ? x : ks * x + (1 - ks) * cs.aux2;
      const macdLine = cs.aux1 - cs.aux2;
      cs.aux3 = cs.aux3 === undefined ? macdLine : ksig * macdLine + (1 - ksig) * cs.aux3;
      const histLine = macdLine - cs.aux3;
      pushHist(macdLine);
      return [macdLine, cs.aux3, histLine];
    }

    if (fn === 'ta.bb') {
      const srcExpr = getArg(0, 'series');
      const len = Math.max(1, Math.round(toNum(getArg(1, 'length') ? evalExpr(getArg(1, 'length')!, 0) : 20) ?? 20));
      const mult = toNum(getArg(2, 'mult') ? evalExpr(getArg(2, 'mult')!, 0) : 2) ?? 2;
      const vals: number[] = [];
      for (let off = 0; off < len; off++) {
        const v = srcExpr ? toNum(evalExpr(srcExpr, off)) : null;
        if (v === null) return [null, null, null];
        vals.push(v);
      }
      const mean = vals.reduce((a, b) => a + b, 0) / len;
      const variance = vals.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / len;
      const dev = Math.sqrt(variance) * mult;
      pushHist(mean);
      return [mean, mean + dev, mean - dev];
    }

    if (fn === 'ta.supertrend') {
      const factor = toNum(getArg(0, 'factor') ? evalExpr(getArg(0, 'factor')!, 0) : 3) ?? 3;
      const atrLen = Math.max(1, Math.round(toNum(getArg(1, 'atrPeriod') ? evalExpr(getArg(1, 'atrPeriod')!, 0) : 10) ?? 10));
      const curBar = this.bars[barIdx];
      const tr = this.calcTrueRange(barIdx);
      cs.aux1 = cs.aux1 === undefined ? tr : ((atrLen - 1) * cs.aux1 + tr) / atrLen;
      const hl2 = (curBar.high + curBar.low) / 2;
      const basicUpper = hl2 + factor * cs.aux1;
      const basicLower = hl2 - factor * cs.aux1;
      const prevFinalUpper = cs.aux2 ?? basicUpper;
      const prevFinalLower = cs.aux3 ?? basicLower;
      const prevDir = cs.aux4 ?? 1;
      const prevClose = barIdx > 0 ? this.bars[barIdx - 1].close : curBar.close;

      const finalUpper = basicUpper < prevFinalUpper || prevClose > prevFinalUpper ? basicUpper : prevFinalUpper;
      const finalLower = basicLower > prevFinalLower || prevClose < prevFinalLower ? basicLower : prevFinalLower;

      let dir = prevDir;
      if (prevDir > 0 && curBar.close > finalUpper) dir = -1;
      else if (prevDir < 0 && curBar.close < finalLower) dir = 1;

      cs.aux2 = finalUpper;
      cs.aux3 = finalLower;
      cs.aux4 = dir;
      const stVal = dir < 0 ? finalLower : finalUpper;
      pushHist(dir);
      return [stVal, dir];
    }

    if (fn === 'ta.pivothigh' || fn === 'ta.pivotlow') {
      const is3Arg = call.args.length >= 3;
      const srcExpr = is3Arg
        ? getArg(0, 'source')
        : ({ type: 'ident', name: fn === 'ta.pivothigh' ? 'high' : 'low' } as PineExpr);
      const leftLen = Math.max(1, Math.round(toNum(getArg(is3Arg ? 1 : 0, 'leftbars') ? evalExpr(getArg(is3Arg ? 1 : 0, 'leftbars')!, 0) : 5) ?? 5));
      const rightLen = Math.max(1, Math.round(toNum(getArg(is3Arg ? 2 : 1, 'rightbars') ? evalExpr(getArg(is3Arg ? 2 : 1, 'rightbars')!, 0) : leftLen) ?? leftLen));
      if (barIdx < leftLen + rightLen) return pushHist(null);
      const candVal = srcExpr ? toNum(evalExpr(srcExpr, rightLen)) : null;
      if (candVal === null) return pushHist(null);
      for (let k = 0; k <= leftLen + rightLen; k++) {
        if (k === rightLen) continue;
        const v = srcExpr ? toNum(evalExpr(srcExpr, k)) : null;
        if (v === null) return pushHist(null);
        if (fn === 'ta.pivothigh' && (k > rightLen ? v > candVal : v >= candVal)) return pushHist(null);
        if (fn === 'ta.pivotlow' && (k > rightLen ? v < candVal : v <= candVal)) return pushHist(null);
      }
      return pushHist(candVal);
    }

    if (fn === 'ta.highest' || fn === 'ta.lowest' || fn === 'ta.stdev') {
      const hasOneArg = call.args.length === 1;
      const srcExpr = hasOneArg
        ? ({ type: 'ident', name: fn === 'ta.highest' ? 'high' : fn === 'ta.lowest' ? 'low' : 'close' } as PineExpr)
        : getArg(0, 'source');
      const lenExpr = hasOneArg ? getArg(0, 'length') : getArg(1, 'length');
      const len = Math.max(1, Math.round(toNum(lenExpr ? evalExpr(lenExpr, 0) : 14) ?? 14));
      const vals: number[] = [];
      for (let off = 0; off < len; off++) {
        const v = srcExpr ? toNum(evalExpr(srcExpr, off)) : null;
        if (v === null) return pushHist(null);
        vals.push(v);
      }
      if (fn === 'ta.highest') return pushHist(Math.max(...vals));
      if (fn === 'ta.lowest') return pushHist(Math.min(...vals));
      const mean = vals.reduce((a, b) => a + b, 0) / len;
      const varr = vals.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / len;
      return pushHist(Math.sqrt(varr));
    }

    if (fn === 'ta.crossover' || fn === 'ta.crossunder' || fn === 'ta.cross') {
      const aExpr = getArg(0);
      const bExpr = getArg(1);
      if (!aExpr || !bExpr) return false;
      const a0 = toNum(evalExpr(aExpr, 0));
      const b0 = toNum(evalExpr(bExpr, 0));
      const a1 = toNum(evalExpr(aExpr, 1));
      const b1 = toNum(evalExpr(bExpr, 1));
      if (a0 === null || b0 === null || a1 === null || b1 === null) return false;
      if (fn === 'ta.crossover') return a0 > b0 && a1 <= b1;
      if (fn === 'ta.crossunder') return a0 < b0 && a1 >= b1;
      return (a0 > b0 && a1 <= b1) || (a0 < b0 && a1 >= b1);
    }

    if (fn === 'ta.change') {
      const srcExpr = getArg(0);
      const len = Math.max(1, Math.round(toNum(getArg(1) ? evalExpr(getArg(1)!, 0) : 1) ?? 1));
      if (!srcExpr) return null;
      const cur = toNum(evalExpr(srcExpr, 0));
      const prev = toNum(evalExpr(srcExpr, len));
      return cur !== null && prev !== null ? pushHist(cur - prev) : pushHist(null);
    }

    if (fn === 'ta.rising' || fn === 'ta.falling') {
      const srcExpr = getArg(0);
      const len = Math.max(1, Math.round(toNum(getArg(1) ? evalExpr(getArg(1)!, 0) : 1) ?? 1));
      if (!srcExpr) return false;
      const cur = toNum(evalExpr(srcExpr, 0));
      if (cur === null) return false;
      for (let off = 1; off <= len; off++) {
        const prev = toNum(evalExpr(srcExpr, off));
        if (prev === null) return false;
        if (fn === 'ta.rising' && cur <= prev) return false;
        if (fn === 'ta.falling' && cur >= prev) return false;
      }
      return true;
    }

    if (fn === 'ta.barssince') {
      const condExpr = getArg(0);
      const c = condExpr ? toBool(evalExpr(condExpr, 0)) : false;
      cs.aux1 = c ? 0 : cs.aux1 === undefined ? undefined : cs.aux1 + 1;
      return cs.aux1 ?? null;
    }

    if (fn === 'ta.valuewhen') {
      const condExpr = getArg(0);
      const srcExpr = getArg(1);
      const occ = Math.max(0, Math.round(toNum(getArg(2) ? evalExpr(getArg(2)!, 0) : 0) ?? 0));
      const c = condExpr ? toBool(evalExpr(condExpr, 0)) : false;
      if (c && srcExpr) {
        const v = toNum(evalExpr(srcExpr, 0));
        if (v !== null) {
          cs.hist.push(v);
          if (cs.hist.length > 32) cs.hist.shift();
        }
      }
      const idx = cs.hist.length - 1 - occ;
      return idx >= 0 ? cs.hist[idx] : null;
    }

    return null;
  }
}

// ============================================================================
// Backtest Runner for Pine Scripts (Compatible with VPZonesSRRunResult)
// ============================================================================

interface InternalPinePos {
  id: number;
  side: 'LONG' | 'SHORT';
  signalIndex: number;
  entryIndex: number;
  entryTime: number;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  noFixedTp: boolean;
  trailPoints: number | null;
  trailOffset: number | null;
  bestExtreme: number;
  riskPts: number;
  qty: number;
  score: number;
  movedBE: boolean;
  minLow: number;
  maxHigh: number;
  entryCostPts: number;
  entrySpreadPts: number;
  swapPaid: number;
}

interface PendingPineOrder {
  side: 'LONG' | 'SHORT';
  signalIndex: number;
  stopPrice: number;
  targetPrice: number;
  hasExplicitLimit: boolean;
  noFixedTp: boolean;
  trailPoints: number | null;
  trailOffset: number | null;
  qty: number;
  reason: string;
}

export function runPineScriptBacktest(params: {
  code: string;
  bars: readonly VPCandle[];
  biasBars: readonly VPCandle[];
  timeframe: string;
  vpSettings: VPZonesSRSettings;
  subBars1m?: readonly VPCandle[];
}): { result: VPZonesSRRunResult; extras: PineRunExtras } {
  const { code, bars, biasBars, timeframe, vpSettings, subBars1m } = params;
  const s: VPZonesSRSettings = { ...DEFAULT_VP_ZONES_SETTINGS, ...vpSettings };
  const compiled = compilePineScript(code);
  const evaluator = new PineScriptEvaluator(compiled, {
    timezone: s.timezone,
    tickSize: s.tickSize,
    pointValue: s.pointValue,
    timeframe,
  });

  const n = bars.length;
  const atrArr = computeATRSeries(bars, 14);
  const biasEmaArr = computeEMASeries(biasBars, s.htfEmaLen);
  const biasPeriodSec = Math.max(60, s.htfTimeframeMinutes * 60);
  let biasCursor = -1;

  const flatSessionParsed = parseSessionRangeMinutes(s.flattenWindow);
  const sess1Parsed = parseSessionRangeMinutes(s.session1);
  const sess2Parsed = parseSessionRangeMinutes(s.session2);

  let currentFuturesDayInt = Number.MIN_SAFE_INTEGER;
  let prevSwapDayInt = Number.MIN_SAFE_INTEGER;
  let realizedEquity = s.initialCapital;
  let dayStartEquity = s.initialCapital;
  let tradesToday = 0;
  let closedTradesCount = 0;
  let lossStreak = 0;
  let locked = false;
  let reviewHalted = false;

  let openPos: InternalPinePos | null = null;
  const getOpenPos = (): InternalPinePos | null => openPos;
  let pendingOrder: PendingPineOrder | null = null;
  let pendingCloseAll = false;
  let nextTradeId = 1;

  const slippagePts = Math.max(0, s.slippageTicks) * Math.max(0, s.tickSize);
  const perSideCommPerUnit = Math.max(0, s.commissionPerContract);
  const swapRatePerLot = Math.max(0, s.overnightSwapPerLot ?? 0);
  const allowGapStop = Boolean(s.gapThroughStop);
  const execIntervalSec = inferBarIntervalSec(bars);
  const hasSubBars = Boolean(s.useSubBar1m && subBars1m && subBars1m.length > 0 && execIntervalSec > 60);
  let subCursor = 0;

  const stats = new StreamingTradeStatsCollector(s.initialCapital, s.timezone, Math.max(2500, n));

  const barOutputs: VPBarOutput[] = new Array(n);
  const allSignals: VPSignal[] = [];
  const plotSeriesMap = new Map<string, { id: string; title: string; color: string; values: Array<number | null> }>();

  const isIntraday = timeframe === '1m' || timeframe === '5m' || timeframe === '15m';
  const checkFlatten = s.useSessionFilter && timeframe !== '1d' && timeframe !== '4h';
  const emptyZones: VPZone[] = [];

  const closeOpenPosition = (
    pos: InternalPinePos,
    exitIndex: number,
    exitTime: number,
    exitPrice: number,
    exitReason: VPTradeExitReason,
    exitCostPts = 0,
    gapFill = false
  ) => {
    const priceDiff = pos.side === 'LONG' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
    const grossPnL = priceDiff * pos.qty * s.pointValue;
    const exitCommission = perSideCommPerUnit * pos.qty;
    const entryCommission = perSideCommPerUnit * pos.qty;
    const commission = entryCommission + exitCommission;
    const spreadCost = (pos.entryCostPts + exitCostPts) * pos.qty * s.pointValue;
    const netPnL = grossPnL - commission - pos.swapPaid;

    realizedEquity += grossPnL - exitCommission;
    closedTradesCount += 1;
    if (netPnL < 0) lossStreak += 1;
    else if (netPnL > 0) lossStreak = 0;

    const riskDollars = pos.riskPts * pos.qty * s.pointValue;
    const rMultiple = riskDollars > 0 ? netPnL / riskDollars : 0;
    const { maeR, mfeR } = calcTradeExcursions(
      pos.side,
      pos.entryPrice,
      pos.riskPts,
      exitPrice,
      pos.minLow,
      pos.maxHigh
    );

    stats.recordTrade({
      id: pos.id,
      side: pos.side,
      signalIndex: pos.signalIndex,
      entryIndex: pos.entryIndex,
      exitIndex,
      entryTime: pos.entryTime,
      exitTime,
      entryPrice: pos.entryPrice,
      stopPrice: pos.stopPrice,
      targetPrice: pos.targetPrice,
      exitPrice,
      qty: pos.qty,
      score: pos.score,
      movedBE: pos.movedBE,
      exitReason,
      grossPnL,
      commission,
      swapPaid: pos.swapPaid,
      spreadCost,
      gapFill,
      netPnL,
      rMultiple,
      maeR,
      mfeR,
      barsHeld: Math.max(1, exitIndex - pos.entryIndex + 1),
      entrySpreadPts: pos.entrySpreadPts,
    });
  };

  const executePineStep = (
    stepBar: VPCandle,
    htfIdx: number,
    refAtr: number | null,
    fastNy: { minutesOfDay: number; futuresDayInt: number; swapDayInt: number; nyWeekday: number },
    stepDurationSec: number
  ) => {
    if (fastNy.futuresDayInt !== currentFuturesDayInt) {
      currentFuturesDayInt = fastNy.futuresDayInt;
      tradesToday = 0;
      dayStartEquity = realizedEquity;
      lossStreak = 0;
      locked = reviewHalted;
    }

    if (openPos && swapRatePerLot > 0) {
      const swapUnits = calcRolloverSwapUnits(prevSwapDayInt, fastNy.swapDayInt);
      if (swapUnits > 0) {
        const swapCharge = swapRatePerLot * openPos.qty * swapUnits;
        realizedEquity -= swapCharge;
        openPos.swapPaid += swapCharge;
        stats.recordSwap(swapCharge);
      }
    }
    prevSwapDayInt = fastNy.swapDayInt;

    if (s.reviewEquityFloor && s.reviewEquityFloor > 0 && realizedEquity <= s.reviewEquityFloor) {
      reviewHalted = true;
      locked = true;
      stats.markReviewHalted();
    }

    const inFridayCloseStep = isFridayPreCloseNY(fastNy.nyWeekday, fastNy.minutesOfDay, s.fridayFlatten);
    const execCost = getEffectiveExecutionCostPts(slippagePts, stepBar, refAtr, s);
    const currentSpreadPts = execCost.halfSpreadPts * 2;
    const currentSpreadTicks = currentSpreadPts / Math.max(1e-6, s.tickSize);
    const spreadTooWide = Boolean(s.maxSpreadTicks && s.maxSpreadTicks > 0 && currentSpreadTicks > s.maxSpreadTicks);

    if (pendingCloseAll && openPos) {
      const flatPx = roundToTick(
        openPos.side === 'LONG' ? stepBar.open - execCost.totalPts : stepBar.open + execCost.totalPts,
        s.tickSize
      );
      closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'EOD_FLAT', execCost.totalPts, false);
      openPos = null;
    }
    pendingCloseAll = false;

    if (pendingOrder && !locked && !reviewHalted && !inFridayCloseStep) {
      if (openPos && openPos.side !== pendingOrder.side) {
        const revPx = roundToTick(
          openPos.side === 'LONG' ? stepBar.open - execCost.totalPts : stepBar.open + execCost.totalPts,
          s.tickSize
        );
        closeOpenPosition(openPos, htfIdx, stepBar.time, revPx, 'EOD_FLAT', execCost.totalPts, false);
        openPos = null;
      }

      if (!openPos) {
        if (spreadTooWide) {
          stats.recordSpreadReject();
        } else {
          const rawOpen = stepBar.open;
          const gapped =
            pendingOrder.side === 'LONG'
              ? rawOpen <= pendingOrder.stopPrice
              : rawOpen >= pendingOrder.stopPrice;

          if (!gapped) {
            const entryPx = roundToTick(
              pendingOrder.side === 'LONG' ? rawOpen + execCost.totalPts : rawOpen - execCost.totalPts,
              s.tickSize
            );
            const riskPts =
              pendingOrder.side === 'LONG'
                ? entryPx - pendingOrder.stopPrice
                : pendingOrder.stopPrice - entryPx;
            if (riskPts > 0) {
              const desiredQty = calcVPPositionQty(riskPts, s, realizedEquity);
              const marginCheck = checkBrokerMarginQty(desiredQty, entryPx, realizedEquity, s);
              if (marginCheck.marginRejected) {
                stats.recordMarginReject();
              } else if (marginCheck.qty > 0) {
                const targetPx = roundToTick(
                  pendingOrder.hasExplicitLimit
                    ? pendingOrder.side === 'LONG'
                      ? Math.max(pendingOrder.targetPrice, entryPx + s.tickSize)
                      : Math.min(pendingOrder.targetPrice, entryPx - s.tickSize)
                    : pendingOrder.noFixedTp
                    ? pendingOrder.side === 'LONG'
                      ? entryPx + Math.max(8, s.rr * 4) * riskPts
                      : entryPx - Math.max(8, s.rr * 4) * riskPts
                    : pendingOrder.side === 'LONG'
                    ? entryPx + s.rr * riskPts
                    : entryPx - s.rr * riskPts,
                  s.tickSize
                );
                const entryComm = perSideCommPerUnit * marginCheck.qty;
                realizedEquity -= entryComm;
                tradesToday += 1;
                openPos = {
                  id: nextTradeId++,
                  side: pendingOrder.side,
                  signalIndex: pendingOrder.signalIndex,
                  entryIndex: htfIdx,
                  entryTime: stepBar.time,
                  entryPrice: entryPx,
                  stopPrice: pendingOrder.stopPrice,
                  targetPrice: targetPx,
                  noFixedTp: pendingOrder.noFixedTp,
                  trailPoints: pendingOrder.trailPoints,
                  trailOffset: pendingOrder.trailOffset,
                  bestExtreme: entryPx,
                  riskPts,
                  qty: marginCheck.qty,
                  score: 4,
                  movedBE: false,
                  minLow: entryPx,
                  maxHigh: entryPx,
                  entryCostPts: execCost.totalPts,
                  entrySpreadPts: currentSpreadPts,
                  swapPaid: 0,
                };
              }
            }
          }
        }
      }
      pendingOrder = null;
    } else {
      pendingOrder = null;
    }

    if (openPos) {
      const isFlattenWindow = checkFlatten && isMinutesInParsedSession(fastNy.minutesOfDay, flatSessionParsed);
      if (inFridayCloseStep) {
        const flatPx = roundToTick(
          openPos.side === 'LONG' ? stepBar.close - execCost.totalPts : stepBar.close + execCost.totalPts,
          s.tickSize
        );
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'FRIDAY_FLAT', execCost.totalPts, false);
        openPos = null;
      } else if (isFlattenWindow) {
        const flatPx = roundToTick(
          openPos.side === 'LONG' ? stepBar.close - execCost.totalPts : stepBar.close + execCost.totalPts,
          s.tickSize
        );
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'EOD_FLAT', execCost.totalPts, false);
        openPos = null;
      } else {
        const stopBeforeBar = openPos.stopPrice;
        const wasBE = openPos.movedBE;
        const floatLimitPts =
          s.floatingLossLimit && s.floatingLossLimit > 0 && openPos.qty * s.pointValue > 0
            ? s.floatingLossLimit / (openPos.qty * s.pointValue)
            : 0;
        const tpUnlocked =
          !(s.tpMinHoldSec && s.tpMinHoldSec > 0) ||
          stepBar.time + stepDurationSec - openPos.entryTime >= s.tpMinHoldSec;

        if (openPos.side === 'LONG') {
          if (stepBar.high > openPos.bestExtreme) openPos.bestExtreme = stepBar.high;
          const floatStopPx =
            floatLimitPts > 0 ? roundToTick(openPos.entryPrice - floatLimitPts, s.tickSize) : -Infinity;
          const hitFloatStop = floatLimitPts > 0 && floatStopPx > stopBeforeBar && stepBar.low <= floatStopPx;
          if (hitFloatStop) {
            const isGap = stepBar.open <= floatStopPx;
            const rawTrig = allowGapStop && isGap ? stepBar.open : floatStopPx;
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              roundToTick(rawTrig - execCost.totalPts, s.tickSize),
              'FLOAT_STOP',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (stepBar.low <= stopBeforeBar) {
            const isGap = stepBar.open <= stopBeforeBar;
            const rawTrig = allowGapStop && isGap ? stepBar.open : stopBeforeBar;
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              roundToTick(rawTrig - execCost.totalPts, s.tickSize),
              wasBE ? 'BE' : 'SL',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (tpUnlocked && !openPos.noFixedTp && stepBar.high >= openPos.targetPrice) {
            closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
            openPos = null;
          } else {
            if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
            if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
            if (s.beR > 0 && !openPos.movedBE && stepBar.high >= openPos.entryPrice + s.beR * openPos.riskPts) {
              if (openPos.entryPrice > openPos.stopPrice) {
                openPos.stopPrice = openPos.entryPrice;
              }
              openPos.movedBE = true;
            }
            if (
              openPos.trailPoints !== null &&
              openPos.trailOffset !== null &&
              openPos.bestExtreme - openPos.entryPrice >= openPos.trailPoints * s.tickSize
            ) {
              const tStop = roundToTick(openPos.bestExtreme - openPos.trailOffset * s.tickSize, s.tickSize);
              if (tStop > openPos.stopPrice && tStop < stepBar.close) {
                openPos.stopPrice = tStop;
                if (tStop >= openPos.entryPrice) openPos.movedBE = true;
              }
            }
          }
        } else {
          if (stepBar.low < openPos.bestExtreme) openPos.bestExtreme = stepBar.low;
          const floatStopPx =
            floatLimitPts > 0 ? roundToTick(openPos.entryPrice + floatLimitPts, s.tickSize) : Infinity;
          const hitFloatStop = floatLimitPts > 0 && floatStopPx < stopBeforeBar && stepBar.high >= floatStopPx;
          if (hitFloatStop) {
            const isGap = stepBar.open >= floatStopPx;
            const rawTrig = allowGapStop && isGap ? stepBar.open : floatStopPx;
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              roundToTick(rawTrig + execCost.totalPts, s.tickSize),
              'FLOAT_STOP',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (stepBar.high >= stopBeforeBar) {
            const isGap = stepBar.open >= stopBeforeBar;
            const rawTrig = allowGapStop && isGap ? stepBar.open : stopBeforeBar;
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              roundToTick(rawTrig + execCost.totalPts, s.tickSize),
              wasBE ? 'BE' : 'SL',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (tpUnlocked && !openPos.noFixedTp && stepBar.low <= openPos.targetPrice) {
            closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
            openPos = null;
          } else {
            if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
            if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
            if (s.beR > 0 && !openPos.movedBE && stepBar.low <= openPos.entryPrice - s.beR * openPos.riskPts) {
              if (openPos.entryPrice < openPos.stopPrice) {
                openPos.stopPrice = openPos.entryPrice;
              }
              openPos.movedBE = true;
            }
            if (
              openPos.trailPoints !== null &&
              openPos.trailOffset !== null &&
              openPos.entryPrice - openPos.bestExtreme >= openPos.trailPoints * s.tickSize
            ) {
              const tStop = roundToTick(openPos.bestExtreme + openPos.trailOffset * s.tickSize, s.tickSize);
              if (tStop < openPos.stopPrice && tStop > stepBar.close) {
                openPos.stopPrice = tStop;
                if (tStop <= openPos.entryPrice) openPos.movedBE = true;
              }
            }
          }
        }
      }
    }
  };

  for (let i = 0; i < n; i++) {
    const bar = bars[i];
    const atr = atrArr[i];
    const refAtr = i > 0 ? atrArr[i - 1] : atr;
    const nyFast = getNYFastDayAndMinutes(bar.time, s.timezone);
    const { minutesOfDay, futuresDayInt, nyWeekday } = nyFast;

    while (
      biasCursor + 1 < biasBars.length &&
      biasBars[biasCursor + 1].time + biasPeriodSec <= bar.time
    ) {
      biasCursor += 1;
    }
    const biasEma = biasCursor >= 0 ? biasEmaArr[biasCursor] : null;
    const bias: 'LONG' | 'SHORT' | 'NEUTRAL' =
      biasEma === null ? 'NEUTRAL' : bar.close > biasEma ? 'LONG' : bar.close < biasEma ? 'SHORT' : 'NEUTRAL';

    let ranSubBars = false;
    if (hasSubBars && subBars1m) {
      const barEnd = i + 1 < n ? Math.min(bars[i + 1].time, bar.time + execIntervalSec) : bar.time + execIntervalSec;
      while (subCursor < subBars1m.length && subBars1m[subCursor].time < bar.time) {
        subCursor += 1;
      }
      while (subCursor < subBars1m.length && subBars1m[subCursor].time < barEnd) {
        const sub = subBars1m[subCursor];
        const subNyFast = getNYFastDayAndMinutes(sub.time, s.timezone);
        stats.markSubBar1mUsed();
        executePineStep(sub, i, refAtr, subNyFast, 60);
        ranSubBars = true;
        subCursor += 1;
      }
    }
    if (!ranSubBars) {
      executePineStep(bar, i, atr, nyFast, execIntervalSec);
    }

    // Daily lock & review halt check
    if (s.reviewEquityFloor && s.reviewEquityFloor > 0 && realizedEquity <= s.reviewEquityFloor) {
      reviewHalted = true;
      stats.markReviewHalted();
    }
    const dayPnL = realizedEquity - dayStartEquity;
    if (
      reviewHalted ||
      tradesToday >= s.maxTradesPerDay ||
      dayPnL <= -Math.abs(s.dailyLossLimit) ||
      lossStreak >= s.maxLossStreak
    ) {
      locked = true;
    }

    // Step Pine Script on bar
    const curOpenPos = getOpenPos();
    const posSigned = curOpenPos ? (curOpenPos.side === 'LONG' ? curOpenPos.qty : -curOpenPos.qty) : 0;
    const pineEval = evaluator.stepBar(bar, posSigned, {
      positionAvgPrice: curOpenPos?.entryPrice ?? 0,
      equity: realizedEquity,
      netProfit: realizedEquity - s.initialCapital,
      closedTrades: closedTradesCount,
    });

    for (const p of pineEval.plots) {
      let entry = plotSeriesMap.get(p.id);
      if (!entry) {
        entry = { id: p.id, title: p.title, color: p.color, values: new Array(n).fill(null) };
        plotSeriesMap.set(p.id, entry);
      }
      entry.values[i] = p.value;
    }

    const inFridayClose = isFridayPreCloseNY(nyWeekday, minutesOfDay, s.fridayFlatten);
    const inSession =
      !inFridayClose &&
      (!s.useSessionFilter ||
        !isIntraday ||
        isMinutesInParsedSession(minutesOfDay, sess1Parsed) ||
        isMinutesInParsedSession(minutesOfDay, sess2Parsed));

    const barSignals: VPSignal[] = [];
    for (const sig of pineEval.signals) {
      if (sig.action === 'close' || sig.action === 'close_all') {
        if (curOpenPos) pendingCloseAll = true;
        continue;
      }

      if (sig.action === 'modify') {
        if (curOpenPos) {
          if (sig.stopPrice !== null && Number.isFinite(sig.stopPrice)) {
            const candStop = roundToTick(sig.stopPrice, s.tickSize);
            if (curOpenPos.side === 'LONG') {
              if (candStop >= bar.close) {
                pendingCloseAll = true;
              } else if (candStop > curOpenPos.stopPrice) {
                curOpenPos.stopPrice = candStop;
                if (candStop >= curOpenPos.entryPrice) curOpenPos.movedBE = true;
              }
            } else {
              if (candStop <= bar.close) {
                pendingCloseAll = true;
              } else if (candStop < curOpenPos.stopPrice) {
                curOpenPos.stopPrice = candStop;
                if (candStop <= curOpenPos.entryPrice) curOpenPos.movedBE = true;
              }
            }
          }
          if (sig.hasExplicitLimit && sig.targetPrice !== null && Number.isFinite(sig.targetPrice)) {
            curOpenPos.targetPrice = roundToTick(sig.targetPrice, s.tickSize);
            curOpenPos.noFixedTp = false;
          }
          if (sig.trailPoints !== undefined && sig.trailPoints !== null) {
            curOpenPos.trailPoints = sig.trailPoints;
          }
          if (sig.trailOffset !== undefined && sig.trailOffset !== null) {
            curOpenPos.trailOffset = sig.trailOffset;
          }
        }
        continue;
      }

      if (locked || reviewHalted || !inSession) continue;
      if (s.newsFilterEnabled && isNearMajorNewsNY(bar.time, s.newsBufferMinutes ?? 5, s.timezone).blocked) {
        stats.recordNewsBlock();
        continue;
      }
      if (s.direction === 'long' && sig.side !== 'LONG') continue;
      if (s.direction === 'short' && sig.side !== 'SHORT') continue;
      if (curOpenPos && curOpenPos.side === sig.side) continue;
      if (s.useTrend && biasEma !== null) {
        if (sig.side === 'LONG' && bar.close <= biasEma) continue;
        if (sig.side === 'SHORT' && bar.close >= biasEma) continue;
      }

      const atrSafe = atr !== null && atr > 0 ? atr : bar.high - bar.low || bar.close * 0.002;
      const fallbackStopDist = Math.max(s.tickSize * 4, atrSafe * 1.5);
      const rawStop =
        sig.stopPrice !== null && Number.isFinite(sig.stopPrice)
          ? sig.stopPrice
          : sig.side === 'LONG'
          ? bar.close - fallbackStopDist
          : bar.close + fallbackStopDist;
      const stopPx = roundToTick(rawStop, s.tickSize);
      const riskPts: number = sig.side === 'LONG' ? bar.close - stopPx : stopPx - bar.close;
      if (riskPts <= s.tickSize) continue;

      const hasExplicitLimit = Boolean(
        sig.hasExplicitLimit && sig.targetPrice !== null && Number.isFinite(sig.targetPrice)
      );
      const noFixedTp = !hasExplicitLimit && compiled.hasDynamicExitManagement;
      const targetPx = roundToTick(
        hasExplicitLimit
          ? sig.targetPrice!
          : noFixedTp
          ? sig.side === 'LONG'
            ? bar.close + Math.max(8, s.rr * 4) * riskPts
            : bar.close - Math.max(8, s.rr * 4) * riskPts
          : sig.side === 'LONG'
          ? bar.close + s.rr * riskPts
          : bar.close - s.rr * riskPts,
        s.tickSize
      );
      const qty = calcVPPositionQty(riskPts, s, realizedEquity);
      if (qty <= 0) continue;

      pendingOrder = {
        side: sig.side,
        signalIndex: i,
        stopPrice: stopPx,
        targetPrice: targetPx,
        hasExplicitLimit,
        noFixedTp,
        trailPoints: sig.trailPoints ?? null,
        trailOffset: sig.trailOffset ?? null,
        qty,
        reason: sig.reason,
      };
      const vpSig: VPSignal = {
        index: i,
        time: bar.time,
        side: sig.side,
        entry: bar.close,
        stop: stopPx,
        target: targetPx,
        qty,
        score: 4,
        atr: atr ?? atrSafe,
        rvol: 1,
        zoneHit: false,
        levelHits: [sig.reason],
      };
      barSignals.push(vpSig);
      allSignals.push(vpSig);
    }

    let openUnrealized = 0;
    if (curOpenPos) {
      const diff =
        curOpenPos.side === 'LONG' ? bar.close - curOpenPos.entryPrice : curOpenPos.entryPrice - bar.close;
      openUnrealized = diff * curOpenPos.qty * s.pointValue;
    }
    const mtmEquity = realizedEquity + openUnrealized;
    stats.recordEquity(i, bar.time, mtmEquity, false);

    barOutputs[i] = {
      index: i,
      time: bar.time,
      profile: null,
      levels: { pdh: null, pdl: null, onh: null, onl: null },
      zones: emptyZones,
      biasEma,
      bias,
      atr,
      rvol: 1,
      signals: barSignals,
      daily: {
        tradingDayKey: String(futuresDayInt),
        tradesToday,
        dayPnL,
        lossStreak,
        locked,
      },
    };
  }

  pendingOrder = null;
  if (openPos && n > 0) {
    const lastBar = bars[n - 1];
    closeOpenPosition(openPos, n - 1, lastBar.time, lastBar.close, 'OPEN_END');
    openPos = null;
  }
  if (n > 0) {
    stats.recordEquity(n - 1, bars[n - 1].time, realizedEquity, true);
  }

  const built = stats.buildResult(n, n > 0 ? bars[0].time : 0, n > 0 ? bars[n - 1].time : 0, realizedEquity);
  const trades: VPBacktestTrade[] = built.trades;
  const equityCurve: VPEquityPoint[] = built.equityCurve;
  const summary = built.summary;

  const plots = Array.from(plotSeriesMap.values());
  return {
    result: {
      bars: barOutputs,
      signals: allSignals,
      trades,
      equityCurve,
      summary,
      lastBar: n > 0 ? barOutputs[n - 1] : null,
      pinePlots: plots,
    },
    extras: {
      plots,
      warnings: compiled.warnings,
    },
  };
}

export function createStreamingPineScriptEngine(params: {
  code: string;
  biasBars: readonly VPCandle[];
  timeframe: string;
  vpSettings: VPZonesSRSettings;
  maxStoredTrades?: number;
}) {
  const { code, biasBars, timeframe, vpSettings, maxStoredTrades = 2500 } = params;
  const s: VPZonesSRSettings = { ...DEFAULT_VP_ZONES_SETTINGS, ...vpSettings };
  const compiled = compilePineScript(code);
  const evaluator = new PineScriptEvaluator(compiled, {
    timezone: s.timezone,
    tickSize: s.tickSize,
    pointValue: s.pointValue,
    timeframe,
  });

  const biasEmaArr = computeEMASeries(biasBars, s.htfEmaLen);
  const biasPeriodSec = Math.max(60, s.htfTimeframeMinutes * 60);
  let biasCursor = -1;

  const flatSessionParsed = parseSessionRangeMinutes(s.flattenWindow);
  const sess1Parsed = parseSessionRangeMinutes(s.session1);
  const sess2Parsed = parseSessionRangeMinutes(s.session2);

  let currentFuturesDayInt = Number.MIN_SAFE_INTEGER;
  let prevSwapDayInt = Number.MIN_SAFE_INTEGER;
  let realizedEquity = s.initialCapital;
  let dayStartEquity = s.initialCapital;
  let tradesToday = 0;
  let closedTradesCount = 0;
  let lossStreak = 0;
  let locked = false;
  let reviewHalted = false;

  let openPos: InternalPinePos | null = null;
  let pendingOrder: PendingPineOrder | null = null;
  let pendingCloseAll = false;
  let nextTradeId = 1;
  let subBarManagedThisBar = false;

  const slippagePts = Math.max(0, s.slippageTicks) * Math.max(0, s.tickSize);
  const perSideCommPerUnit = Math.max(0, s.commissionPerContract);
  const swapRatePerLot = Math.max(0, s.overnightSwapPerLot ?? 0);
  const allowGapStop = Boolean(s.gapThroughStop);
  const stats = new StreamingTradeStatsCollector(s.initialCapital, s.timezone, maxStoredTrades);

  let barCount = 0;
  let firstBarTime = 0;
  let lastBar: VPCandle | null = null;
  let prevClose = 0;
  let atrSmoothed = 0;

  const isIntraday = timeframe === '1m' || timeframe === '5m' || timeframe === '15m';
  const checkFlatten = s.useSessionFilter && timeframe !== '1d' && timeframe !== '4h';

  const closeOpenPosition = (
    pos: InternalPinePos,
    exitIndex: number,
    exitTime: number,
    exitPrice: number,
    exitReason: VPTradeExitReason,
    exitCostPts = 0,
    gapFill = false
  ) => {
    const priceDiff = pos.side === 'LONG' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
    const grossPnL = priceDiff * pos.qty * s.pointValue;
    const exitCommission = perSideCommPerUnit * pos.qty;
    const entryCommission = perSideCommPerUnit * pos.qty;
    const commission = entryCommission + exitCommission;
    const spreadCost = (pos.entryCostPts + exitCostPts) * pos.qty * s.pointValue;
    const netPnL = grossPnL - commission - pos.swapPaid;

    realizedEquity += grossPnL - exitCommission;
    closedTradesCount += 1;
    if (netPnL < 0) lossStreak += 1;
    else if (netPnL > 0) lossStreak = 0;

    const riskDollars = pos.riskPts * pos.qty * s.pointValue;
    const rMultiple = riskDollars > 0 ? netPnL / riskDollars : 0;
    const { maeR, mfeR } = calcTradeExcursions(
      pos.side,
      pos.entryPrice,
      pos.riskPts,
      exitPrice,
      pos.minLow,
      pos.maxHigh
    );

    stats.recordTrade({
      id: pos.id,
      side: pos.side,
      signalIndex: pos.signalIndex,
      entryIndex: pos.entryIndex,
      exitIndex,
      entryTime: pos.entryTime,
      exitTime,
      entryPrice: pos.entryPrice,
      stopPrice: pos.stopPrice,
      targetPrice: pos.targetPrice,
      exitPrice,
      qty: pos.qty,
      score: pos.score,
      movedBE: pos.movedBE,
      exitReason,
      grossPnL,
      commission,
      swapPaid: pos.swapPaid,
      spreadCost,
      gapFill,
      netPnL,
      rMultiple,
      maeR,
      mfeR,
      barsHeld: Math.max(1, exitIndex - pos.entryIndex + 1),
      entrySpreadPts: pos.entrySpreadPts,
    });
  };

  const executePineStep = (
    stepBar: VPCandle,
    htfIdx: number,
    refAtr: number | null,
    fastNy: { minutesOfDay: number; futuresDayInt: number; swapDayInt: number; nyWeekday: number },
    stepDurationSec: number
  ) => {
    if (fastNy.futuresDayInt !== currentFuturesDayInt) {
      currentFuturesDayInt = fastNy.futuresDayInt;
      tradesToday = 0;
      dayStartEquity = realizedEquity;
      lossStreak = 0;
      locked = reviewHalted;
    }

    if (openPos && swapRatePerLot > 0) {
      const swapUnits = calcRolloverSwapUnits(prevSwapDayInt, fastNy.swapDayInt);
      if (swapUnits > 0) {
        const swapCharge = swapRatePerLot * openPos.qty * swapUnits;
        realizedEquity -= swapCharge;
        openPos.swapPaid += swapCharge;
        stats.recordSwap(swapCharge);
      }
    }
    prevSwapDayInt = fastNy.swapDayInt;

    if (s.reviewEquityFloor && s.reviewEquityFloor > 0 && realizedEquity <= s.reviewEquityFloor) {
      reviewHalted = true;
      locked = true;
      stats.markReviewHalted();
    }

    const inFridayCloseStep = isFridayPreCloseNY(fastNy.nyWeekday, fastNy.minutesOfDay, s.fridayFlatten);
    const execCost = getEffectiveExecutionCostPts(slippagePts, stepBar, refAtr, s);
    const currentSpreadPts = execCost.halfSpreadPts * 2;
    const currentSpreadTicks = currentSpreadPts / Math.max(1e-6, s.tickSize);
    const spreadTooWide = Boolean(s.maxSpreadTicks && s.maxSpreadTicks > 0 && currentSpreadTicks > s.maxSpreadTicks);

    if (pendingCloseAll && openPos) {
      const flatPx = roundToTick(
        openPos.side === 'LONG' ? stepBar.open - execCost.totalPts : stepBar.open + execCost.totalPts,
        s.tickSize
      );
      closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'EOD_FLAT', execCost.totalPts, false);
      openPos = null;
    }
    pendingCloseAll = false;

    if (pendingOrder && !locked && !reviewHalted && !inFridayCloseStep) {
      if (openPos && openPos.side !== pendingOrder.side) {
        const revPx = roundToTick(
          openPos.side === 'LONG' ? stepBar.open - execCost.totalPts : stepBar.open + execCost.totalPts,
          s.tickSize
        );
        closeOpenPosition(openPos, htfIdx, stepBar.time, revPx, 'EOD_FLAT', execCost.totalPts, false);
        openPos = null;
      }

      if (!openPos) {
        if (spreadTooWide) {
          stats.recordSpreadReject();
        } else {
          const rawOpen = stepBar.open;
          const gapped =
            pendingOrder.side === 'LONG'
              ? rawOpen <= pendingOrder.stopPrice
              : rawOpen >= pendingOrder.stopPrice;

          if (!gapped) {
            const entryPx = roundToTick(
              pendingOrder.side === 'LONG' ? rawOpen + execCost.totalPts : rawOpen - execCost.totalPts,
              s.tickSize
            );
            const riskPts =
              pendingOrder.side === 'LONG'
                ? entryPx - pendingOrder.stopPrice
                : pendingOrder.stopPrice - entryPx;
            if (riskPts > 0) {
              const desiredQty = calcVPPositionQty(riskPts, s, realizedEquity);
              const marginCheck = checkBrokerMarginQty(desiredQty, entryPx, realizedEquity, s);
              if (marginCheck.marginRejected) {
                stats.recordMarginReject();
              } else if (marginCheck.qty > 0) {
                const targetPx = roundToTick(
                  pendingOrder.hasExplicitLimit
                    ? pendingOrder.side === 'LONG'
                      ? Math.max(pendingOrder.targetPrice, entryPx + s.tickSize)
                      : Math.min(pendingOrder.targetPrice, entryPx - s.tickSize)
                    : pendingOrder.noFixedTp
                    ? pendingOrder.side === 'LONG'
                      ? entryPx + Math.max(8, s.rr * 4) * riskPts
                      : entryPx - Math.max(8, s.rr * 4) * riskPts
                    : pendingOrder.side === 'LONG'
                    ? entryPx + s.rr * riskPts
                    : entryPx - s.rr * riskPts,
                  s.tickSize
                );
                const entryComm = perSideCommPerUnit * marginCheck.qty;
                realizedEquity -= entryComm;
                tradesToday += 1;
                openPos = {
                  id: nextTradeId++,
                  side: pendingOrder.side,
                  signalIndex: pendingOrder.signalIndex,
                  entryIndex: htfIdx,
                  entryTime: stepBar.time,
                  entryPrice: entryPx,
                  stopPrice: pendingOrder.stopPrice,
                  targetPrice: targetPx,
                  noFixedTp: pendingOrder.noFixedTp,
                  trailPoints: pendingOrder.trailPoints,
                  trailOffset: pendingOrder.trailOffset,
                  bestExtreme: entryPx,
                  riskPts,
                  qty: marginCheck.qty,
                  score: 4,
                  movedBE: false,
                  minLow: entryPx,
                  maxHigh: entryPx,
                  entryCostPts: execCost.totalPts,
                  entrySpreadPts: currentSpreadPts,
                  swapPaid: 0,
                };
              }
            }
          }
        }
      }
      pendingOrder = null;
    } else {
      pendingOrder = null;
    }

    if (openPos) {
      const isFlattenWindow = checkFlatten && isMinutesInParsedSession(fastNy.minutesOfDay, flatSessionParsed);
      if (inFridayCloseStep) {
        const flatPx = roundToTick(
          openPos.side === 'LONG' ? stepBar.close - execCost.totalPts : stepBar.close + execCost.totalPts,
          s.tickSize
        );
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'FRIDAY_FLAT', execCost.totalPts, false);
        openPos = null;
      } else if (isFlattenWindow) {
        const flatPx = roundToTick(
          openPos.side === 'LONG' ? stepBar.close - execCost.totalPts : stepBar.close + execCost.totalPts,
          s.tickSize
        );
        closeOpenPosition(openPos, htfIdx, stepBar.time, flatPx, 'EOD_FLAT', execCost.totalPts, false);
        openPos = null;
      } else {
        const stopBeforeBar = openPos.stopPrice;
        const wasBE = openPos.movedBE;
        const floatLimitPts =
          s.floatingLossLimit && s.floatingLossLimit > 0 && openPos.qty * s.pointValue > 0
            ? s.floatingLossLimit / (openPos.qty * s.pointValue)
            : 0;
        const tpUnlocked =
          !(s.tpMinHoldSec && s.tpMinHoldSec > 0) ||
          stepBar.time + stepDurationSec - openPos.entryTime >= s.tpMinHoldSec;

        if (openPos.side === 'LONG') {
          if (stepBar.high > openPos.bestExtreme) openPos.bestExtreme = stepBar.high;
          const floatStopPx =
            floatLimitPts > 0 ? roundToTick(openPos.entryPrice - floatLimitPts, s.tickSize) : -Infinity;
          const hitFloatStop = floatLimitPts > 0 && floatStopPx > stopBeforeBar && stepBar.low <= floatStopPx;
          if (hitFloatStop) {
            const isGap = stepBar.open <= floatStopPx;
            const rawTrig = allowGapStop && isGap ? stepBar.open : floatStopPx;
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              roundToTick(rawTrig - execCost.totalPts, s.tickSize),
              'FLOAT_STOP',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (stepBar.low <= stopBeforeBar) {
            const isGap = stepBar.open <= stopBeforeBar;
            const rawTrig = allowGapStop && isGap ? stepBar.open : stopBeforeBar;
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              roundToTick(rawTrig - execCost.totalPts, s.tickSize),
              wasBE ? 'BE' : 'SL',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (tpUnlocked && !openPos.noFixedTp && stepBar.high >= openPos.targetPrice) {
            closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
            openPos = null;
          } else {
            if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
            if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
            if (s.beR > 0 && !openPos.movedBE && stepBar.high >= openPos.entryPrice + s.beR * openPos.riskPts) {
              if (openPos.entryPrice > openPos.stopPrice) {
                openPos.stopPrice = openPos.entryPrice;
              }
              openPos.movedBE = true;
            }
            if (
              openPos.trailPoints !== null &&
              openPos.trailOffset !== null &&
              openPos.bestExtreme - openPos.entryPrice >= openPos.trailPoints * s.tickSize
            ) {
              const tStop = roundToTick(openPos.bestExtreme - openPos.trailOffset * s.tickSize, s.tickSize);
              if (tStop > openPos.stopPrice && tStop < stepBar.close) {
                openPos.stopPrice = tStop;
                if (tStop >= openPos.entryPrice) openPos.movedBE = true;
              }
            }
          }
        } else {
          if (stepBar.low < openPos.bestExtreme) openPos.bestExtreme = stepBar.low;
          const floatStopPx =
            floatLimitPts > 0 ? roundToTick(openPos.entryPrice + floatLimitPts, s.tickSize) : Infinity;
          const hitFloatStop = floatLimitPts > 0 && floatStopPx < stopBeforeBar && stepBar.high >= floatStopPx;
          if (hitFloatStop) {
            const isGap = stepBar.open >= floatStopPx;
            const rawTrig = allowGapStop && isGap ? stepBar.open : floatStopPx;
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              roundToTick(rawTrig + execCost.totalPts, s.tickSize),
              'FLOAT_STOP',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (stepBar.high >= stopBeforeBar) {
            const isGap = stepBar.open >= stopBeforeBar;
            const rawTrig = allowGapStop && isGap ? stepBar.open : stopBeforeBar;
            closeOpenPosition(
              openPos,
              htfIdx,
              stepBar.time,
              roundToTick(rawTrig + execCost.totalPts, s.tickSize),
              wasBE ? 'BE' : 'SL',
              execCost.totalPts,
              allowGapStop && isGap
            );
            openPos = null;
          } else if (tpUnlocked && !openPos.noFixedTp && stepBar.low <= openPos.targetPrice) {
            closeOpenPosition(openPos, htfIdx, stepBar.time, openPos.targetPrice, 'TP', 0, false);
            openPos = null;
          } else {
            if (stepBar.low < openPos.minLow) openPos.minLow = stepBar.low;
            if (stepBar.high > openPos.maxHigh) openPos.maxHigh = stepBar.high;
            if (s.beR > 0 && !openPos.movedBE && stepBar.low <= openPos.entryPrice - s.beR * openPos.riskPts) {
              if (openPos.entryPrice < openPos.stopPrice) {
                openPos.stopPrice = openPos.entryPrice;
              }
              openPos.movedBE = true;
            }
            if (
              openPos.trailPoints !== null &&
              openPos.trailOffset !== null &&
              openPos.entryPrice - openPos.bestExtreme >= openPos.trailPoints * s.tickSize
            ) {
              const tStop = roundToTick(openPos.bestExtreme + openPos.trailOffset * s.tickSize, s.tickSize);
              if (tStop < openPos.stopPrice && tStop > stepBar.close) {
                openPos.stopPrice = tStop;
                if (tStop <= openPos.entryPrice) openPos.movedBE = true;
              }
            }
          }
        }
      }
    }
  };

  const stepSubBar1m = (bar1m: VPCandle) => {
    stats.markSubBar1mUsed();
    subBarManagedThisBar = true;
    const nyFastSub = getNYFastDayAndMinutes(bar1m.time, s.timezone);
    executePineStep(bar1m, barCount, atrSmoothed > 0 ? atrSmoothed : null, nyFastSub, 60);
  };

  const pushBar = (bar: VPCandle) => {
    const globalIdx = barCount;
    barCount += 1;
    if (globalIdx === 0) {
      firstBarTime = bar.time;
      prevClose = bar.close;
      atrSmoothed = bar.high - bar.low;
    } else {
      const tr = Math.max(
        bar.high - bar.low,
        Math.abs(bar.high - prevClose),
        Math.abs(bar.low - prevClose)
      );
      atrSmoothed = (13 * atrSmoothed + tr) / 14;
      prevClose = bar.close;
    }
    lastBar = bar;

    const nyFast = getNYFastDayAndMinutes(bar.time, s.timezone);
    const { minutesOfDay, nyWeekday } = nyFast;

    while (
      biasCursor + 1 < biasBars.length &&
      biasBars[biasCursor + 1].time + biasPeriodSec <= bar.time
    ) {
      biasCursor += 1;
    }
    const biasEma = biasCursor >= 0 ? biasEmaArr[biasCursor] : null;

    if (!subBarManagedThisBar) {
      executePineStep(bar, globalIdx, atrSmoothed > 0 ? atrSmoothed : null, nyFast, timeframe === '1m' ? 60 : timeframe === '5m' ? 300 : timeframe === '15m' ? 900 : 3600);
    }
    subBarManagedThisBar = false;

    if (s.reviewEquityFloor && s.reviewEquityFloor > 0 && realizedEquity <= s.reviewEquityFloor) {
      reviewHalted = true;
      stats.markReviewHalted();
    }
    const dayPnL = realizedEquity - dayStartEquity;
    if (
      reviewHalted ||
      tradesToday >= s.maxTradesPerDay ||
      dayPnL <= -Math.abs(s.dailyLossLimit) ||
      lossStreak >= s.maxLossStreak
    ) {
      locked = true;
    }

    const posSigned = openPos ? (openPos.side === 'LONG' ? openPos.qty : -openPos.qty) : 0;
    const pineEval = evaluator.stepBar(bar, posSigned, {
      positionAvgPrice: openPos?.entryPrice ?? 0,
      equity: realizedEquity,
      netProfit: realizedEquity - s.initialCapital,
      closedTrades: closedTradesCount,
    });

    const inFridayClose = isFridayPreCloseNY(nyWeekday, minutesOfDay, s.fridayFlatten);
    const inSession =
      !inFridayClose &&
      (!s.useSessionFilter ||
        !isIntraday ||
        isMinutesInParsedSession(minutesOfDay, sess1Parsed) ||
        isMinutesInParsedSession(minutesOfDay, sess2Parsed));

    for (const sig of pineEval.signals) {
      if (sig.action === 'close' || sig.action === 'close_all') {
        if (openPos) pendingCloseAll = true;
        continue;
      }

      if (sig.action === 'modify') {
        if (openPos) {
          if (sig.stopPrice !== null && Number.isFinite(sig.stopPrice)) {
            const candStop = roundToTick(sig.stopPrice, s.tickSize);
            if (openPos.side === 'LONG') {
              if (candStop >= bar.close) {
                pendingCloseAll = true;
              } else if (candStop > openPos.stopPrice) {
                openPos.stopPrice = candStop;
                if (candStop >= openPos.entryPrice) openPos.movedBE = true;
              }
            } else {
              if (candStop <= bar.close) {
                pendingCloseAll = true;
              } else if (candStop < openPos.stopPrice) {
                openPos.stopPrice = candStop;
                if (candStop <= openPos.entryPrice) openPos.movedBE = true;
              }
            }
          }
          if (sig.hasExplicitLimit && sig.targetPrice !== null && Number.isFinite(sig.targetPrice)) {
            openPos.targetPrice = roundToTick(sig.targetPrice, s.tickSize);
            openPos.noFixedTp = false;
          }
          if (sig.trailPoints !== undefined && sig.trailPoints !== null) {
            openPos.trailPoints = sig.trailPoints;
          }
          if (sig.trailOffset !== undefined && sig.trailOffset !== null) {
            openPos.trailOffset = sig.trailOffset;
          }
        }
        continue;
      }

      if (locked || reviewHalted || !inSession) continue;
      if (s.newsFilterEnabled && isNearMajorNewsNY(bar.time, s.newsBufferMinutes ?? 5, s.timezone).blocked) {
        stats.recordNewsBlock();
        continue;
      }
      if (s.direction === 'long' && sig.side !== 'LONG') continue;
      if (s.direction === 'short' && sig.side !== 'SHORT') continue;
      if (openPos && openPos.side === sig.side) continue;
      if (s.useTrend && biasEma !== null) {
        if (sig.side === 'LONG' && bar.close <= biasEma) continue;
        if (sig.side === 'SHORT' && bar.close >= biasEma) continue;
      }

      const fallbackStopDist = Math.max(s.tickSize * 4, (atrSmoothed > 0 ? atrSmoothed : bar.high - bar.low || bar.close * 0.002) * 1.5);
      const rawStop =
        sig.stopPrice !== null && Number.isFinite(sig.stopPrice)
          ? sig.stopPrice
          : sig.side === 'LONG'
          ? bar.close - fallbackStopDist
          : bar.close + fallbackStopDist;
      const stopPx = roundToTick(rawStop, s.tickSize);
      const riskPts = sig.side === 'LONG' ? bar.close - stopPx : stopPx - bar.close;
      if (riskPts <= s.tickSize) continue;

      const hasExplicitLimit = Boolean(
        sig.hasExplicitLimit && sig.targetPrice !== null && Number.isFinite(sig.targetPrice)
      );
      const noFixedTp = !hasExplicitLimit && compiled.hasDynamicExitManagement;
      const targetPx = roundToTick(
        hasExplicitLimit
          ? sig.targetPrice!
          : noFixedTp
          ? sig.side === 'LONG'
            ? bar.close + Math.max(8, s.rr * 4) * riskPts
            : bar.close - Math.max(8, s.rr * 4) * riskPts
          : sig.side === 'LONG'
          ? bar.close + s.rr * riskPts
          : bar.close - s.rr * riskPts,
        s.tickSize
      );
      const qty = calcVPPositionQty(riskPts, s, realizedEquity);
      if (qty <= 0) continue;

      pendingOrder = {
        side: sig.side,
        signalIndex: globalIdx,
        stopPrice: stopPx,
        targetPrice: targetPx,
        hasExplicitLimit,
        noFixedTp,
        trailPoints: sig.trailPoints ?? null,
        trailOffset: sig.trailOffset ?? null,
        qty,
        reason: sig.reason,
      };
    }

    let openUnrealized = 0;
    if (openPos) {
      const diff =
        openPos.side === 'LONG' ? bar.close - openPos.entryPrice : openPos.entryPrice - bar.close;
      openUnrealized = diff * openPos.qty * s.pointValue;
    }
    stats.recordEquity(globalIdx, bar.time, realizedEquity + openUnrealized, false);
  };

  const getSnapshot = () => {
    let openUnrealized = 0;
    if (openPos && lastBar) {
      const diff =
        openPos.side === 'LONG'
          ? lastBar.close - openPos.entryPrice
          : openPos.entryPrice - lastBar.close;
      openUnrealized = diff * openPos.qty * s.pointValue;
    }
    return stats.buildSnapshot(barCount, firstBarTime, lastBar?.time ?? 0, realizedEquity + openUnrealized);
  };

  const finalize = () => {
    pendingOrder = null;
    if (openPos && lastBar && barCount > 0) {
      closeOpenPosition(openPos, barCount - 1, lastBar.time, lastBar.close, 'OPEN_END');
      openPos = null;
    }
    if (lastBar && barCount > 0) {
      stats.recordEquity(barCount - 1, lastBar.time, realizedEquity, true);
    }
    return stats.buildResult(barCount, firstBarTime, lastBar?.time ?? 0, realizedEquity);
  };

  return { pushBar, stepSubBar1m, getSnapshot, finalize };
}
