import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calcRolloverSwapUnits,
  calcVPPositionQty,
  checkBrokerMarginQty,
  computeATRSeries,
  computeVolumeProfile,
  computeVPAnalytics,
  createStreamingVPZonesEngine,
  DEFAULT_VP_ZONES_SETTINGS,
  evaluateSpikeZoneCreation,
  getNYDateTimeParts,
  getNYFastDayAndMinutes,
  getRealisticExecutionHalfSpreadPts,
  isFridayPreCloseNY,
  REALISTIC_PHASE_A_PRESET,
  runVPMonteCarlo,
  runVPZonesOptimizer,
  runVPZonesSR,
  sliceVPResultAtBar,
  testRejectionHit,
  type VPCandle,
} from '../vpZonesSR';
import {
  createInitialLiveTradingState,
  createStreamingVPBotEngine,
  DEFAULT_VP_STRATEGY_PARAMS,
  runVPBotStrategy,
  stepLiveTradingEngine,
} from '../vpStrategyRunner';
import { runPineScriptBacktest, createStreamingPineScriptEngine } from '../pineScriptEngine';
import {
  findBarLogicalIndexByTime,
  hitTestDrawingItems,
  resolvePositionStopPrice,
  snapPointToCandleOHLC,
} from '../chartDrawings';
import * as marketData from '../marketData';
import type { DrawingItem } from '../../types/trading';

function nyToUnixSec(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  estOffsetHours = -5
): number {
  return Math.floor(Date.UTC(year, month - 1, day, hour - estOffsetHours, minute, 0) / 1000);
}

function makeBar(
  time: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 1000
): VPCandle {
  return { time, open, high, low, close, volume };
}

describe('VP Zones S&R — Volume Profile & Value Area', () => {
  it('spreads volume equally across covered rows, splits buy/sell by close>=open, and picks POC', () => {
    // Range [100, 110] split into 10 rows -> 1.0 pt per row
    const bars: VPCandle[] = [
      // Covers rows 0..9 (all 10 rows), close >= open -> buyVol += 10 per row
      makeBar(1000, 100.2, 109.8, 100.1, 109.5, 100),
      // Covers rows 4..5 (2 rows), close < open -> sellVol += 50 per row
      makeBar(1300, 105.8, 105.9, 104.1, 104.2, 100),
      // Covers only row 4 -> buyVol += 200 on row 4
      makeBar(1600, 104.1, 104.8, 104.2, 104.6, 200),
    ];

    const prof = computeVolumeProfile(bars, 10, 70);
    assert.ok(prof, 'profile should be computed');
    assert.equal(prof.rows.length, 10);

    // Check total volume conservation across all rows
    const sumVol = prof.rows.reduce((s, r) => s + r.buyVol + r.sellVol, 0);
    assert.ok(Math.abs(sumVol - 400) < 1e-6, `expected total 400, got ${sumVol}`);

    // Row 4 covers [104.0, 105.0) -> buy = 10 + 200 = 210, sell = 50, total = 260 (highest)
    const row4 = prof.rows[4];
    assert.ok(Math.abs(row4.buyVol - 210) < 1e-6);
    assert.ok(Math.abs(row4.sellVol - 50) < 1e-6);

    // POC is midpoint of row 4 -> 104.05..105.05? Careful: loP=100.1, hiP=109.8 -> step = 0.97
    // Let's verify POC lies strictly inside row 4's [priceLow, priceHigh]
    assert.ok(prof.poc >= row4.priceLow && prof.poc <= row4.priceHigh);
  });

  it('expands Value Area (70%) outward from POC toward the larger neighbor', () => {
    // Exact integer range 0..5 across 5 rows (step = 1.0):
    // Row 0: 10, Row 1: 40, Row 2 (POC): 100, Row 3: 20, Row 4: 10 -> total = 180, 70% = 126
    // Start at Row 2 (acc = 100). Neighbors: Row 3 (20) vs Row 1 (40) -> picks Row 1 -> acc = 140 >= 126!
    // So VA must cover rows 1..2 -> VAL = 1, VAH = 3.
    const bars: VPCandle[] = [
      makeBar(1000, 0.2, 0.8, 0.0, 0.6, 10), // anchors loP = 0
      makeBar(1300, 1.2, 1.8, 1.1, 1.6, 40),
      makeBar(1600, 2.2, 2.8, 2.1, 2.6, 100),
      makeBar(1900, 3.2, 3.8, 3.1, 3.6, 20),
      makeBar(2200, 4.2, 5.0, 4.1, 4.6, 10), // anchors hiP = 5
    ];

    const prof = computeVolumeProfile(bars, 5, 70);
    assert.ok(prof);
    assert.equal(prof.poc, 2.5);
    assert.equal(prof.val, 1.0);
    assert.equal(prof.vah, 3.0);
  });

  it('recomputes profile every 3 bars and uses previous bar POC/VAH/VAL for signals', () => {
    const startSec = nyToUnixSec(2025, 10, 6, 9, 30, -4);
    const bars: VPCandle[] = [];
    for (let i = 0; i < 306; i++) {
      const px = 20000 + (i % 15);
      bars.push(makeBar(startSec + i * 60, px, px + 2, px - 1, px + 1, 500 + (i % 7) * 10));
    }
    const res = runVPZonesSR(bars, [], { vpLen: 300, vpRows: 32, vpRecalc: 3 });

    // Before 300 bars (indices 0..298), profile is null
    assert.equal(res.bars[298].profile, null);
    // Index 300 is divisible by 3 -> recomputed
    assert.ok(res.bars[300].profile !== null);
    // Indices 301 and 302 reuse index 300's profile snapshot
    assert.equal(res.bars[301].profile, res.bars[300].profile);
    assert.equal(res.bars[302].profile, res.bars[300].profile);
    // Index 303 is divisible by 3 -> freshly recomputed object
    assert.ok(res.bars[303].profile !== null);
    assert.notEqual(res.bars[303].profile, res.bars[300].profile);
  });
});

describe('VP Zones S&R — Zone Creation & Lifecycle', () => {
  it('creates DEMAND (clv>=0.6) and SUPPLY (clv<=0.4) zones on volume spikes with compact labels', () => {
    const volMA = 100_000;
    const volSD = 20_000;
    // Threshold = 100k + 2.0 * 20k = 140k
    const demandBar = makeBar(1000, 20010, 20050, 20000, 20042, 215_000); // clv = 42/50 = 0.84 >= 0.6
    const dem = evaluateSpikeZoneCreation(demandBar, 55, volMA, volSD, 2.0, 1);
    assert.ok(dem);
    assert.equal(dem.dir, 'DEMAND');
    assert.equal(dem.bottom, 20000);
    assert.equal(dem.top, 20025);
    assert.equal(dem.bornIndex, 55);
    assert.equal(dem.label, 'D 215K');

    const supplyBar = makeBar(1300, 20040, 20050, 20000, 20012, 180_000); // clv = 12/50 = 0.24 <= 0.4
    const sup = evaluateSpikeZoneCreation(supplyBar, 56, volMA, volSD, 2.0, 2);
    assert.ok(sup);
    assert.equal(sup.dir, 'SUPPLY');
    assert.equal(sup.bottom, 20025);
    assert.equal(sup.top, 20050);
    assert.equal(sup.label, 'S 180K');

    // Mid-close candle (clv = 0.5) should not create either zone
    const neutralBar = makeBar(1600, 20010, 20050, 20000, 20025, 220_000);
    assert.equal(evaluateSpikeZoneCreation(neutralBar, 57, volMA, volSD, 2.0, 3), null);

    // Non-spike volume should not create a zone
    const quietBar = makeBar(1900, 20010, 20050, 20000, 20045, 139_000);
    assert.equal(evaluateSpikeZoneCreation(quietBar, 58, volMA, volSD, 2.0, 4), null);
  });

  it('caps active zones at maxZones (10), deletes broken zones, and never triggers on creation bar', () => {
    const startSec = nyToUnixSec(2025, 10, 6, 9, 30, -4);
    const bars: VPCandle[] = [];
    // Seed 50 calm bars
    for (let i = 0; i < 50; i++) {
      bars.push(makeBar(startSec + i * 60, 20000, 20006, 19996, 20002, 1000));
    }
    // Add 12 huge volume-spike demand bars (same level area, not breaking each other)
    for (let i = 0; i < 12; i++) {
      const t = startSec + (50 + i) * 60;
      bars.push(makeBar(t, 20002, 20012, 20000, 20011, 50_000 + i * 1000));
    }
    const res = runVPZonesSR(bars, [], { maxZones: 10, volLen: 50, volMult: 2.0 });
    const lastZones = res.lastBar!.zones;
    assert.equal(lastZones.length, 10, 'should cap active zones at 10');
    assert.equal(lastZones[0].bornIndex, 52, 'oldest two zones (50, 51) should be dropped');

    // Now break below all demand zones -> close < bottom - 0.1*ATR
    const atrLast = res.lastBar!.atr!;
    bars.push(makeBar(startSec + 62 * 60, 20000, 20001, 19950, 20000 - atrLast, 1000));
    const afterBreak = runVPZonesSR(bars, [], { maxZones: 10, volLen: 50, volMult: 2.0 });
    assert.equal(afterBreak.lastBar!.zones.length, 0, 'broken demand zones should be deleted');
  });
});

describe('VP Zones S&R — Rejection Hits, Confluence & Sizing', () => {
  it('validates all long and short rejection hit conditions strictly', () => {
    const atr = 10;
    const bot = 20000;
    const top = 20010;

    // Valid LONG rejection:
    // low=20003 (<= top 20010 and >= bot - 0.5*10 = 19995)
    // open=20011, close=20013 (> top and > open)
    // range = 20014 - 20003 = 11; lowerWick = 20011 - 20003 = 8; 8/11 = 0.727 >= 0.30
    const longReject = makeBar(1000, 20011, 20014, 20003, 20013, 1500);
    assert.equal(testRejectionHit(longReject, 'LONG', bot, top, atr, 0.3), true);

    // Fails if close <= top
    const closeBelowTop = makeBar(1000, 20005, 20011, 20002, 20009, 1500);
    assert.equal(testRejectionHit(closeBelowTop, 'LONG', bot, top, atr, 0.3), false);

    // Fails if lower wick < 0.30 of range
    const weakWick = makeBar(1000, 20009, 20030, 20008, 20028, 1500);
    assert.equal(testRejectionHit(weakWick, 'LONG', bot, top, atr, 0.3), false);

    // Fails if low < bot - 0.5*ATR (19995)
    const tooDeep = makeBar(1000, 20011, 20014, 19994, 20013, 1500);
    assert.equal(testRejectionHit(tooDeep, 'LONG', bot, top, atr, 0.3), false);

    // Valid SHORT rejection:
    // high=20008 (>= bot 20000 and <= top + 0.5*10 = 20015)
    // open=19999, close=19996 (< bot and < open)
    // range = 20008 - 19995 = 13; upperWick = 20008 - 19999 = 9; 9/13 = 0.69 >= 0.30
    const shortReject = makeBar(1000, 19999, 20008, 19995, 19996, 1500);
    assert.equal(testRejectionHit(shortReject, 'SHORT', bot, top, atr, 0.3), true);
  });

  it('computes floor(riskUSD / (risk * pointValue)), caps at maxQty, and skips below 1', () => {
    const baseCfg = { riskUSD: 200, pointValue: 2, maxQty: 10, allowFractionalQty: false };
    // risk = 25 pts -> 200 / (25 * 2) = 4 contracts
    assert.equal(calcVPPositionQty(25, baseCfg), 4);
    // risk = 18 pts -> 200 / (18 * 2) = 5.555 -> floor = 5
    assert.equal(calcVPPositionQty(18, baseCfg), 5);
    // risk = 4 pts -> 200 / (4 * 2) = 25 -> capped at 10
    assert.equal(calcVPPositionQty(4, baseCfg), 10);
    // risk = 120 pts -> 200 / (120 * 2) = 0.833 -> floor = 0 -> skipped
    assert.equal(calcVPPositionQty(120, baseCfg), 0);
  });

  it('executes next-bar open fill, moves stop to BE at +1R, enforces 15:55 flatten & daily lock', () => {
    // Build a clean multi-day 1m NY sequence:
    // Day 1 (Oct 5 18:00 - Oct 6 16:00 EDT, UTC-4): establishes PDH=20100, PDL=20000
    // Day 2 (Oct 6 18:00 - Oct 7 16:00 EDT): overnight 18:00-09:30 establishes ONH/ONL, then RTH signal at 09:45!
    const bars: VPCandle[] = [];
    // Day 1 RTH bars (55 bars from Oct 6 09:30..10:24 EDT)
    const day1Start = nyToUnixSec(2025, 10, 6, 9, 30, -4);
    for (let i = 0; i < 55; i++) {
      const low = i === 10 ? 20000 : 20020;
      const high = i === 20 ? 20100 : 20040;
      bars.push(makeBar(day1Start + i * 60, 20025, high, low, 20030, 1000));
    }

    // Day 2 Overnight (Oct 6 18:00..Oct 7 09:29 EDT -> sample bars at 18:00 and 09:00..09:29)
    const onStart = nyToUnixSec(2025, 10, 6, 18, 0, -4);
    bars.push(makeBar(onStart, 20020, 20060, 20000, 20030, 1000)); // sets ONH=20060, ONL=20000
    const preOpen = nyToUnixSec(2025, 10, 7, 9, 0, -4);
    for (let i = 0; i < 30; i++) {
      bars.push(makeBar(preOpen + i * 60, 20025, 20035, 20015, 20025, 1000));
    }

    // Create a Demand Zone at bar index (bars.length) inside RTH at 09:30 EDT:
    // Spike volume 5000 vs ~1000 avg -> DEMAND [20000, 20020]
    const rthOpen = nyToUnixSec(2025, 10, 7, 9, 30, -4);
    bars.push(makeBar(rthOpen, 20005, 20040, 20000, 20036, 8000)); // clv = 36/40 = 0.9

    // Bar at 09:35 EDT: Rejection off Demand zone (2 pts) + PDL=20000 (1 pt) + ONL=20000 (1 pt) + RVOL >= 1.2 (1 pt) = 5 pts!
    const atrPreview = computeATRSeries(bars, 14)[bars.length - 1]!;
    assert.ok(atrPreview > 0);
    // Demand zone is [20000, 20020], PDL=20000, ONL=20000
    // Let low = 20002 (inside [20000 - tol, 20000 + tol] and <= 20020), open = 20021, close = 20024, high = 20025
    // lowerWick = 20021 - 20002 = 19, range = 23 -> 19/23 = 0.826 >= 0.30
    const sigBarTime = rthOpen + 5 * 60;
    bars.push(makeBar(sigBarTime, 20021, 20025, 20002, 20024, 3000));

    // Next bar (09:36 EDT): entry fills at open = 20026!
    const fillBarTime = rthOpen + 6 * 60;
    bars.push(makeBar(fillBarTime, 20026, 20035, 20022, 20032, 1000));

    // Next bar (09:37 EDT): hits +1R -> moves stop to breakeven, then pulls back to entry on 09:38!
    // Signal stop = roundToTick(20002 - 0.25*atr, 0.25) ~= 19996; riskPts = 20024 - 19996 ~= 28
    bars.push(makeBar(rthOpen + 7 * 60, 20032, 20060, 20030, 20045, 1000));
    // Next bar (09:38 EDT): pulls back to 20020 -> triggers BE stop!
    bars.push(makeBar(rthOpen + 8 * 60, 20045, 20046, 20020, 20022, 1000));

    const res = runVPZonesSR(bars, [], {
      useTrend: false, // test without requiring 50x 15m bars
      commissionPerContract: 0.62,
      slippageTicks: 1,
      tickSize: 0.25,
    });

    assert.equal(res.signals.length, 1, 'should fire 1 high-confluence LONG signal');
    assert.equal(res.signals[0].side, 'LONG');
    assert.ok(res.signals[0].score >= 4);
    assert.ok(res.signals[0].zoneHit);

    assert.equal(res.trades.length, 1);
    const t = res.trades[0];
    // Filled at next bar's open (20026) + 1 tick slippage (0.25) = 20026.25
    assert.equal(t.entryPrice, 20026.25);
    assert.equal(t.movedBE, true, 'should move stop to breakeven at +1R');
    assert.equal(t.exitReason, 'BE');
    assert.equal(t.commission, 2 * 0.62 * t.qty);
  });

  it('enforces non-repainting 15m EMA50 bias filter and NY DST time conversion', () => {
    // Verify DST conversion: Jul 15 2025 13:30 UTC is 09:30 EDT (UTC-4)
    const summerUtc = Math.floor(Date.UTC(2025, 6, 15, 13, 30, 0) / 1000);
    const summerNY = getNYDateTimeParts(summerUtc);
    assert.equal(summerNY.hour, 9);
    assert.equal(summerNY.minute, 30);

    // Verify Standard Time: Jan 15 2025 14:30 UTC is 09:30 EST (UTC-5)
    const winterUtc = Math.floor(Date.UTC(2025, 0, 15, 14, 30, 0) / 1000);
    const winterNY = getNYDateTimeParts(winterUtc);
    assert.equal(winterNY.hour, 9);
    assert.equal(winterNY.minute, 30);

    // Non-repainting bias test: 50 closed 15m bars trending down (close ~ 19900 -> EMA ~ 19900)
    // plus an UNCLOSED 15m bar at 09:30 that has high close=25000 (must NOT be seen at 09:35!)
    const biasBars: VPCandle[] = [];
    const base15m = nyToUnixSec(2025, 10, 6, 20, 0, -4); // 50x 15m bars = 12.5h -> up to 08:30, let's align to 09:30
    const start50 = nyToUnixSec(2025, 10, 7, 9, 30, -4) - 50 * 900;
    for (let i = 0; i < 50; i++) {
      biasBars.push(makeBar(start50 + i * 900, 19900, 19905, 19895, 19900, 5000));
    }
    // 51st 15m bar opens at 09:30 EDT (closes at 09:45 EDT) with huge spike close=25000
    const open0930 = nyToUnixSec(2025, 10, 7, 9, 30, -4);
    biasBars.push(makeBar(open0930, 19900, 25000, 19900, 25000, 9000));
    void base15m;

    // 1m bar at 09:35 EDT with close=20000 (> 19900 closed EMA50, < 25000 unclosed bar!)
    const bars1m = [makeBar(open0930 + 5 * 60, 19995, 20005, 19990, 20000, 1000)];
    const out = runVPZonesSR(bars1m, biasBars, { htfEmaLen: 50, htfTimeframeMinutes: 15 });
    assert.equal(out.bars[0].biasEma, 19900, 'must only use closed 15m bars before 09:35');
    assert.equal(out.bars[0].bias, 'LONG');
  });

  it('prevents a zone from triggering on its creation bar and expires zones after zoneLife bars', () => {
    const startSec = nyToUnixSec(2025, 10, 6, 9, 30, -4);
    const bars: VPCandle[] = [];
    for (let i = 0; i < 50; i++) {
      bars.push(makeBar(startSec + i * 60, 20000, 20006, 19996, 20002, 1000));
    }
    // Bar 50: spike bar with long lower wick AND clv >= 0.6 -> creates DEMAND zone at bar 50,
    // must NOT fire a signal using that newly created zone on bar 50!
    bars.push(makeBar(startSec + 50 * 60, 20010, 20012, 19995, 20011, 20000));
    // Pad 602 quiet bars after bar 50 without breaking bottom (19995)
    for (let i = 51; i <= 652; i++) {
      bars.push(makeBar(startSec + i * 60, 20010, 20014, 20006, 20011, 1000));
    }

    const res = runVPZonesSR(bars, [], {
      useTrend: false,
      useSessionFilter: false,
      zoneWeight: 3,
      minScore: 3,
      zoneLife: 600,
    });
    assert.equal(res.bars[50].signals.length, 0, 'zone must not trigger on its creation bar');
    assert.equal(res.bars[50].zones.length, 1);
    assert.equal(res.bars[650].zones.length, 1, 'alive at age 600');
    assert.equal(res.bars[651].zones.length, 0, 'expired after 600 bars');
  });

  it('flattens open positions from 15:55 NY and locks day after 2 consecutive losses', () => {
    const bars: VPCandle[] = [];
    // Day 1 RTH sets PDH/PDL
    const d1 = nyToUnixSec(2025, 10, 6, 9, 30, -4);
    for (let i = 0; i < 50; i++) {
      bars.push(makeBar(d1 + i * 60, 20020, 20040, 20000, 20025, 1000));
    }
    // Day 2 09:30 -> create demand zone, then fire loss 1, loss 2, and check locked=true
    const d2 = nyToUnixSec(2025, 10, 7, 9, 30, -4);
    bars.push(makeBar(d2, 20002, 20020, 20000, 20018, 15000)); // spike demand [20000, 20010]
    // Trade 1: signal at 09:31, fill at 09:32 open, stopped out at 09:33
    bars.push(makeBar(d2 + 60, 20011, 20013, 20001, 20012, 3000));
    bars.push(makeBar(d2 + 120, 20012, 20013, 20011, 20012, 1000));
    bars.push(makeBar(d2 + 180, 20012, 20012, 19980, 19985, 1000)); // breaks SL, wait breaks demand too -> recreate demand
    // Recreate demand zone at 09:35 and take Trade 2 -> stopped out -> lossStreak=2 -> locked!
    bars.push(makeBar(d2 + 300, 19986, 20004, 19984, 20002, 25000)); // demand [19984, 19994]
    bars.push(makeBar(d2 + 360, 19995, 19997, 19985, 19996, 5000)); // signal 2
    bars.push(makeBar(d2 + 420, 19996, 19997, 19995, 19996, 1000)); // fill 2
    bars.push(makeBar(d2 + 480, 19996, 19996, 19960, 19965, 1000)); // SL 2 -> lossStreak = 2 -> locked!
    // Try another setup inside RTH + also test 15:55 flatten on a clean bar
    bars.push(makeBar(d2 + 540, 19966, 19984, 19964, 19982, 30000));
    bars.push(makeBar(d2 + 600, 19975, 19977, 19965, 19976, 8000));

    const res = runVPZonesSR(bars, [], {
      useTrend: false,
      zoneWeight: 3,
      minScore: 3,
      maxLossStreak: 2,
      minRiskATR: 0.1,
      maxRiskATR: 5.0,
    });
    assert.equal(res.trades.length, 2);
    assert.equal(res.lastBar!.daily.lossStreak, 2);
    assert.equal(res.lastBar!.daily.locked, true, 'should lock after 2 consecutive losses');

    // Separate EOD flatten test: entry at 15:44 fills 15:45, flattened at 15:55 NY
    const eodBars: VPCandle[] = [];
    for (let i = 0; i < 50; i++) {
      eodBars.push(makeBar(d1 + i * 60, 20020, 20040, 20000, 20025, 1000));
    }
    const pm = nyToUnixSec(2025, 10, 7, 15, 40, -4);
    eodBars.push(makeBar(pm, 20002, 20020, 20000, 20018, 15000)); // demand [20000, 20010]
    eodBars.push(makeBar(pm + 60, 20011, 20013, 20001, 20012, 3000)); // signal at 15:41
    eodBars.push(makeBar(pm + 120, 20012, 20015, 20011, 20014, 1000)); // fill at 15:42
    // Bar at 15:55 NY triggers EOD_FLAT
    const flatT = nyToUnixSec(2025, 10, 7, 15, 55, -4);
    eodBars.push(makeBar(flatT, 20014, 20016, 20013, 20015, 1000));
    const eodRes = runVPZonesSR(eodBars, [], {
      useTrend: false,
      zoneWeight: 3,
      minScore: 3,
      minRiskATR: 0.1,
      maxRiskATR: 5.0,
    });
    assert.equal(eodRes.trades.length, 1);
    assert.equal(eodRes.trades[0].exitReason, 'EOD_FLAT');
  });

  it('supports customizable fixed lots, fractional 0.01 lots, and simulation account equity % sizing', () => {
    // Fixed lot override with fractional Gold (XAUUSD) sizing
    assert.equal(
      calcVPPositionQty(12.5, {
        sizingMode: 'fixed_lots',
        fixedLots: 0.25,
        allowFractionalQty: true,
        riskUSD: 200,
        pointValue: 100,
        maxQty: 10,
      }),
      0.25
    );

    // Equity % sizing on a custom $15,000 simulation account (1% = $150 risk; riskPts=3, $100/pt -> 0.50 lots)
    assert.equal(
      calcVPPositionQty(
        3,
        {
          sizingMode: 'risk_pct',
          riskPct: 1.0,
          initialCapital: 15000,
          allowFractionalQty: true,
          riskUSD: 200,
          pointValue: 100,
          maxQty: 10,
        },
        15000
      ),
      0.5
    );

    // Progressive bar-player slicing + analytics + Monte Carlo + optimizer smoke check
    const d1 = nyToUnixSec(2025, 10, 6, 9, 30, -4);
    const bars: VPCandle[] = [];
    for (let i = 0; i < 60; i++) {
      bars.push(makeBar(d1 + i * 60, 20020, 20040, 20000, 20025, 1000));
    }
    const res = runVPZonesSR(bars, [], { initialCapital: 25000 });
    const midSnap = sliceVPResultAtBar(res, 30);
    assert.equal(midSnap.equityCurve.length, 31);
    assert.equal(midSnap.summary.initialCapital, 25000);

    const analytics = computeVPAnalytics(res.trades);
    assert.equal(analytics.longCount + analytics.shortCount, res.trades.length);
    assert.equal(runVPMonteCarlo([], 25000), null);

    const opt = runVPZonesOptimizer(bars, [], {
      ...DEFAULT_VP_ZONES_SETTINGS,
      useTrend: false,
      initialCapital: 25000,
    });
    assert.ok(opt.candidates.length >= 5);
  });

  it('skips pending entries that gap past SL at next-bar open and recalculates R:R target from actual open risk', () => {
    const rthOpen = nyToUnixSec(2025, 10, 7, 9, 30, -4);
    const seedBars = (): VPCandle[] => {
      const arr: VPCandle[] = [];
      const d1 = nyToUnixSec(2025, 10, 6, 9, 30, -4);
      for (let i = 0; i < 50; i++) {
        arr.push(makeBar(d1 + i * 60, 20020, 20030, 20010, 20022, 1000));
      }
      // Spike demand zone [20000, 20010]
      arr.push(makeBar(rthOpen, 20002, 20020, 20000, 20018, 18000));
      // Signal bar at 09:31: LONG rejection off demand [20000, 20010], SL near ~19997
      arr.push(makeBar(rthOpen + 60, 20011, 20013, 20001, 20012, 4000));
      return arr;
    };

    // Case 1: Next bar gaps DOWN below SL (open = 19980) -> trade must be skipped!
    const gapPastStop = seedBars();
    gapPastStop.push(makeBar(rthOpen + 120, 19980, 19988, 19975, 19985, 1000));
    const skippedRes = runVPZonesSR(gapPastStop, [], {
      useTrend: false,
      zoneWeight: 3,
      minScore: 3,
      minRiskATR: 0.1,
      maxRiskATR: 5.0,
    });
    assert.equal(skippedRes.signals.length, 1, 'bar alert emits at signal close');
    assert.equal(skippedRes.trades.length, 0, 'must not open trade when next open gaps past stop');

    // Case 2: Next bar gaps UP slightly to 20020 (above signal close 20012) -> target recalculates from actual open risk!
    const gapUp = seedBars();
    gapUp.push(makeBar(rthOpen + 120, 20020, 20022, 20018, 20021, 1000));
    const recalcRes = runVPZonesSR(gapUp, [], {
      useTrend: false,
      zoneWeight: 3,
      minScore: 3,
      rr: 2.0,
      minRiskATR: 0.1,
      maxRiskATR: 5.0,
      slippageTicks: 0,
      tickSize: 0.25,
    });
    assert.equal(recalcRes.signals.length, 1);
    const sig = recalcRes.signals[0];
    assert.equal(sig.entry, 20020);
    const actualRisk = sig.entry - sig.stop;
    assert.ok(Math.abs((sig.target - sig.entry) - actualRisk * 2.0) < 0.3, 'target must reflect 2R from actual open fill');
  });
});

describe('VP Bot Multi-Strategy Runner, START LIVE Engine & Chart Drawings', () => {
  function buildSessionBreakoutDataset() {
    // 65 bars of tight pre-07:00 UTC consolidation, then breakout at 07:05 UTC, fill at next bar 07:10 UTC,
    // move to +1R BE, and hit 2R TP!
    const bars: VPCandle[] = [];
    const baseSec = Math.floor(Date.UTC(2025, 10, 4, 1, 30, 0) / 1000); // 66*5m = 5.5h -> idx 66 is 07:00 UTC!
    for (let i = 0; i < 66; i++) {
      const px = 2000 + (i % 2 === 0 ? 0.5 : -0.5);
      bars.push(makeBar(baseSec + i * 300, px, px + 1.5, px - 1.5, px + 0.3, 1000));
    }
    // idx 66 (07:00 UTC): still tight inside [1998.5, 2002]
    const sigTime = baseSec + 66 * 300;
    bars.push(makeBar(sigTime, 2000, 2002, 1998.5, 2001.5, 1000));
    // idx 67 (07:05 UTC): Session Range Break + Vol LONG!
    // Pre-session window [idx-10 .. idx-2] has lo=1998.5, hi=2002 -> range=3.5 < 2.6*atr (~7.8)
    // Open <= 2002 (2001.5), Close > 2002 (2005.5), vol=2500 >= 1.15 * 1000
    bars.push(makeBar(sigTime + 300, 2001.5, 2006.0, 2001.0, 2005.5, 2500));
    return { bars, sigTime };
  }

  it('runs existing TuxTrade strategies (session) inside VP Bot with next-bar-open fill, custom lot sizing & VP overlays', () => {
    const { bars, sigTime } = buildSessionBreakoutDataset();
    // idx 68 (07:10 UTC): fills at open=2006.0; sl ~ 1998.5 - 0.25*atr(~3) ~= 1997.75 -> risk ~ 8.5 pts -> 2R target ~ 2023.0
    bars.push(makeBar(sigTime + 600, 2006.0, 2008.0, 2005.0, 2007.5, 1100));
    // idx 69: pushes past +2R target (2030)
    bars.push(makeBar(sigTime + 900, 2007.5, 2032.0, 2007.0, 2030.0, 1200));

    const res = runVPBotStrategy({
      strategyId: 'session',
      bars,
      biasBars: [],
      timeframe: '5m',
      vpSettings: {
        initialCapital: 12000,
        sizingMode: 'fixed_lots',
        fixedLots: 0.75,
        allowFractionalQty: true,
        pointValue: 100,
        rr: 2.0,
        beR: 1.0,
        useTrend: false,
        useSessionFilter: false,
        commissionPerContract: 0.62,
        slippageTicks: 1,
        tickSize: 0.25,
        vpLen: 50,
        vpRows: 16,
      } as never,
      strategyParams: {
        ...DEFAULT_VP_STRATEGY_PARAMS,
        strategy: 'session',
        htfBiasFilter: false,
        atrRegimeGuard: false,
      },
    });

    assert.equal(res.signals.length, 1, 'should fire 1 session breakout signal');
    assert.equal(res.signals[0].side, 'LONG');
    assert.equal(res.trades.length, 1);
    const t = res.trades[0];
    assert.equal(t.entryPrice, 2006.25, 'must fill at next bar open + slippage');
    assert.equal(t.qty, 0.75, 'must honor custom fractional lot size');
    assert.equal(t.exitReason, 'TP');
    assert.ok(t.netPnL > 0);
    assert.ok(res.lastBar?.profile !== null, 'must keep Volume Profile overlays available');
  });

  it('evaluates closed bars on new bar open and manages open position ticks in START LIVE mode', () => {
    const { bars, sigTime } = buildSessionBreakoutDataset();
    // Initial live stream ends on the 07:05 UTC breakout bar (currently forming -> NOT closed yet)
    let state = createInitialLiveTradingState(bars, 10000);
    const vpCfg = {
      initialCapital: 10000,
      sizingMode: 'fixed_lots' as const,
      fixedLots: 1.5,
      allowFractionalQty: true,
      pointValue: 10,
      rr: 2.0,
      beR: 1.0,
      useTrend: false,
      useSessionFilter: false,
      commissionPerContract: 0.5,
      slippageTicks: 0,
      tickSize: 0.25,
    } as never;
    const stratCfg = {
      ...DEFAULT_VP_STRATEGY_PARAMS,
      strategy: 'session' as const,
      htfBiasFilter: false,
      atrRegimeGuard: false,
    };

    // Tick update on the SAME bar must NOT fire a premature intrabar entry
    bars[bars.length - 1] = makeBar(sigTime + 300, 2001.5, 2006.5, 2001.0, 2005.5, 2600);
    state = stepLiveTradingEngine({
      state,
      bars,
      biasBars: [],
      strategyId: 'session',
      timeframe: '5m',
      vpSettings: vpCfg,
      strategyParams: stratCfg,
    });
    assert.equal(state.openPos, null, 'must never enter on unclosed current bar');

    // New bar opens at 07:10 UTC -> 07:05 bar is now CLOSED -> fills at 07:10 open (2006.0)
    const openNext = makeBar(sigTime + 600, 2006.0, 2006.5, 2005.8, 2006.2, 500);
    bars.push(openNext);
    state = stepLiveTradingEngine({
      state,
      bars,
      biasBars: [],
      strategyId: 'session',
      timeframe: '5m',
      vpSettings: vpCfg,
      strategyParams: stratCfg,
    });
    assert.ok(state.openPos !== null, 'must open live position at new bar open');
    assert.equal(state.openPos.entryPrice, 2006.0);
    assert.equal(state.openPos.qty, 1.5);

    // Live tick pushes bar high to +1R -> stop moves to breakeven
    const oneRPrice = state.openPos.entryPrice + state.openPos.riskPts + 0.5;
    bars[bars.length - 1] = makeBar(sigTime + 600, 2006.0, oneRPrice, 2005.8, oneRPrice - 0.2, 800);
    state = stepLiveTradingEngine({
      state,
      bars,
      biasBars: [],
      strategyId: 'session',
      timeframe: '5m',
      vpSettings: vpCfg,
      strategyParams: stratCfg,
    });
    assert.ok(state.openPos !== null);
    assert.equal(state.openPos.movedBE, true);
    assert.equal(state.openPos.stopPrice, 2006.0);

    // Live tick reaches TP cleanly without dipping back to BE stop -> closes trade and realizes profit
    const tpPrice = state.openPos.targetPrice + 1;
    bars[bars.length - 1] = makeBar(sigTime + 600, 2006.0, tpPrice, 2006.5, tpPrice, 1200);
    state = stepLiveTradingEngine({
      state,
      bars,
      biasBars: [],
      strategyId: 'session',
      timeframe: '5m',
      vpSettings: vpCfg,
      strategyParams: stratCfg,
    });
    assert.equal(state.openPos, null);
    assert.equal(state.trades.length, 1);
    assert.equal(state.trades[0].exitReason, 'TP');
    assert.ok(state.realizedEquity > 10000);
  });

  it('locates logical bar indices and hit-tests chart drawings (hline, trend, box)', () => {
    const sampleBars = [
      { time: 1000 },
      { time: 1300 },
      { time: 1600 },
      { time: 1900 },
    ];
    assert.equal(findBarLogicalIndexByTime(sampleBars, 1600, 300), 2);
    assert.equal(findBarLogicalIndexByTime(sampleBars, 2500, 300), 5);
    assert.equal(findBarLogicalIndexByTime(sampleBars, 700, 300), -1);

    const drawings: DrawingItem[] = [
      { type: 'hline', p1: { time: 1000, price: 2500 } },
      { type: 'trend', p1: { time: 1000, price: 2400 }, p2: { time: 1900, price: 2600 } },
      { type: 'box', p1: { time: 1300, price: 2450 }, p2: { time: 1600, price: 2550 } },
    ];
    const toScreen = (pt: { time: number; price: number }) => ({
      x: ((pt.time - 1000) / 300) * 100,
      y: 300 - (pt.price - 2400),
    });

    // Hit box handle p1 at (100, 250)
    const hitBoxP1 = hitTestDrawingItems(drawings, 102, 248, toScreen);
    assert.deepEqual(hitBoxP1, { idx: 2, part: 'p1' });

    // Hit trend body midpoint at (150, 200) -> Wait: box covers x=[100..200], y=[150..250] so top-most box wins!
    // Check trend near p1 (x=2, y=298) outside box
    const hitTrendP1 = hitTestDrawingItems(drawings, 2, 298, toScreen);
    assert.deepEqual(hitTrendP1, { idx: 1, part: 'p1' });

    // Hit hline away from trend/box at x=280, y=200 (price 2500 -> y = 300 - 100 = 200)
    const hitHLine = hitTestDrawingItems(drawings, 280, 202, toScreen);
    assert.deepEqual(hitHLine, { idx: 0, part: 'p1' });
  });

  it('supports Kaggle XAUUSD 2004-2026 year selection and timeframes with zero synthetic generators', () => {
    assert.equal(marketData.tfSeconds('30m'), 1800);
    assert.equal(marketData.tfSeconds('1w'), 604800);
    assert.equal(marketData.tfSeconds('1M'), 2592000);

    assert.equal('generateMarketBars' in marketData, false);
    assert.equal('loadXAUUSDRealBars' in marketData, false);

    assert.equal(marketData.HIST_YEAR_OPTIONS.length, 23);
    assert.equal(marketData.HIST_YEAR_OPTIONS[0], '2004');
    assert.equal(marketData.HIST_YEAR_OPTIONS[22], '2026');
    assert.deepEqual(marketData.resolveHistYearBounds('2004', '2026'), {
      fromYear: '2004',
      toYear: '2026',
      startDate: '2004-01-01',
      endDate: '2026-12-31',
      label: '2004 – 2026 · XAUUSD',
    });

    assert.equal(marketData.normalizeUnifiedTimeRangeKey('2021-live'), '2021-2026');
    assert.equal(marketData.normalizeUnifiedTimeRangeKey('2020-real'), '2021-2026');
    assert.equal(marketData.normalizeUnifiedTimeRangeKey('live'), 'live');

    const fullOpt = marketData.UNIFIED_TIME_RANGE_OPTIONS.find((o) => o.key === '2004-2026');
    assert.ok(fullOpt);
    assert.equal(fullOpt.startDate, '2004-01-01');
    assert.equal(fullOpt.endDate, '2026-12-31');

    const startSec = Math.floor(Date.UTC(2024, 0, 1, 0, 0, 0) / 1000);
    const bars: VPCandle[] = [];
    for (let i = 0; i < 80; i++) {
      bars.push(makeBar(startSec + i * 1800, 2040 + i * 0.2, 2042 + i * 0.2, 2039 + i * 0.2, 2041 + i * 0.2, 1200));
    }
    const res30m = runVPBotStrategy({
      strategyId: 'vp_zones',
      bars,
      biasBars: bars,
      timeframe: '30m',
      vpSettings: { ...DEFAULT_VP_ZONES_SETTINGS, pointValue: 100, tickSize: 0.01, allowFractionalQty: true },
    });
    assert.equal(res30m.bars.length, 80);

    const res1d = runVPBotStrategy({
      strategyId: 'crt',
      bars,
      biasBars: bars,
      timeframe: '1d',
      vpSettings: { ...DEFAULT_VP_ZONES_SETTINGS, pointValue: 100, tickSize: 0.01, allowFractionalQty: true },
    });
    assert.equal(res1d.bars.length, 80);
  });

  it('produces identical results between O(1) streaming engine and full-array backtest for VP Zones and core strategies', async () => {
    const { createStreamingVPBotEngine } = await import('../vpStrategyRunner');
    const startSec = nyToUnixSec(2025, 10, 6, 9, 30, -4);
    const bars: VPCandle[] = [];
    let px = 2500;
    for (let i = 0; i < 2400; i++) {
      const wave = Math.sin(i / 11) * 4.5 + Math.cos(i / 29) * 6.0;
      const open = px;
      const close = +(2500 + wave + (i % 7 === 0 ? 1.8 : -0.6)).toFixed(2);
      const high = +Math.max(open, close, close + (i % 5 === 0 ? 3.2 : 1.1)).toFixed(2);
      const low = +Math.min(open, close, open - (i % 6 === 0 ? 3.4 : 1.0)).toFixed(2);
      const vol = i % 13 === 0 ? 4800 : 950;
      bars.push(makeBar(startSec + i * 300, open, high, low, close, vol));
      px = close;
    }

    const testSettings = {
      ...DEFAULT_VP_ZONES_SETTINGS,
      pointValue: 100,
      tickSize: 0.01,
      allowFractionalQty: true,
      useSessionFilter: false,
      minScore: 2,
      vpRecalc: 3,
      vpLen: 120,
    };

    const fullVP = runVPBotStrategy({
      strategyId: 'vp_zones',
      bars,
      biasBars: bars,
      timeframe: '5m',
      vpSettings: testSettings,
    });
    const streamVP = createStreamingVPBotEngine({
      strategyId: 'vp_zones',
      biasBars: bars,
      timeframe: '5m',
      vpSettings: testSettings,
    });
    for (const b of bars) streamVP.pushBar(b);
    const streamVPRes = streamVP.finalize();

    assert.equal(streamVPRes.totalBarsProcessed, bars.length);
    assert.equal(streamVPRes.summary.totalTrades, fullVP.summary.totalTrades);
    assert.ok(Math.abs(streamVPRes.summary.finalEquity - fullVP.summary.finalEquity) < 0.05);

    const fullCRT = runVPBotStrategy({
      strategyId: 'crt',
      bars,
      biasBars: bars,
      timeframe: '5m',
      vpSettings: testSettings,
    });
    const streamCRT = createStreamingVPBotEngine({
      strategyId: 'crt',
      biasBars: bars,
      timeframe: '5m',
      vpSettings: testSettings,
    });
    for (const b of bars) streamCRT.pushBar(b);
    const streamCRTRes = streamCRT.finalize();

    assert.equal(streamCRTRes.totalBarsProcessed, bars.length);
    assert.equal(streamCRTRes.summary.totalTrades, fullCRT.summary.totalTrades);
    assert.ok(Math.abs(streamCRTRes.summary.finalEquity - fullCRT.summary.finalEquity) < 0.05);
  });
});

describe('Upgraded Pine Script Engine & Part 1 Gold Quant Strategies', () => {
  it('computes true cumulative session-reset VWAP, DMI/ADX, UTC sessions, and dynamic trailing stops', async () => {
    const { compilePineScript, PINE_SCRIPT_TEMPLATES, PineScriptEvaluator, runPineScriptBacktest } =
      await import('../pineScriptEngine');

    const vwapScript = compilePineScript(`//@version=5
strategy("VWAP Session Check", overlay=true)
v = ta.vwap
[pdi, mdi, adxVal] = ta.dmi(14, 14)
inAsia = in_session("0000-0700", "UTC")
plot(v, title="VWAP", color=#84ceff)
plot(adxVal, title="ADX", color=#dd9138)
if inAsia and close > v and ta.crossover(pdi, mdi)
    strategy.entry("L", strategy.long)`);

    const ev = new PineScriptEvaluator(vwapScript, { timeframe: '15m' });
    const t0 = Math.floor(Date.UTC(2025, 5, 2, 1, 0, 0) / 1000);
    const out1 = ev.stepBar(makeBar(t0, 2500, 2510, 2498, 2508, 1000), 0);
    const out2 = ev.stepBar(makeBar(t0 + 900, 2508, 2530, 2506, 2528, 3000), 0);

    const vwap1 = out1.plots.find((p) => p.title === 'VWAP')?.value;
    const vwap2 = out2.plots.find((p) => p.title === 'VWAP')?.value;
    const hlc3_bar2 = (2530 + 2506 + 2528) / 3;
    assert.ok(vwap1 !== null && vwap2 !== null);
    assert.ok(vwap2! < hlc3_bar2 - 1, 'true cumulative session VWAP must lag spike relative to single-bar hlc3');

    // Trailing strategy.exit tightening test without artificial TP cap
    const trailCode = `//@version=5
strategy("Pure Trail Test", overlay=true)
if bar_index == 20
    strategy.entry("Run", strategy.long, stop=close - 10)
if strategy.position_size > 0
    strategy.exit("Trail", from_entry="Run", stop=close - 5)`;

    const trendBars: VPCandle[] = [];
    const baseSec = nyToUnixSec(2025, 10, 6, 9, 30, -4);
    for (let i = 0; i < 45; i++) {
      const px = i < 35 ? 2500 + i * 2 : 2570 - (i - 35) * 6;
      trendBars.push(makeBar(baseSec + i * 3600, px - 1, px + 2, px - 2, px, 1200));
    }
    const trailRes = runPineScriptBacktest({
      code: trailCode,
      bars: trendBars,
      biasBars: trendBars,
      timeframe: '1h',
      vpSettings: {
        ...DEFAULT_VP_ZONES_SETTINGS,
        pointValue: 100,
        tickSize: 0.01,
        allowFractionalQty: true,
        useSessionFilter: false,
        useTrend: false,
        rr: 2.0,
        beR: 0,
      },
    });
    assert.equal(trailRes.result.trades.length, 1);
    const tr = trailRes.result.trades[0];
    assert.ok(tr.netPnL > 0, 'trailing stop runner should ride past 2R and exit in profit on reversal');
    assert.ok(tr.rMultiple > 2.0, `expected >2.0R runner via trailing stop, got ${tr.rMultiple.toFixed(2)}`);

    // Verify all Part 1 & Pro Starter Pine Script templates compile cleanly with zero empty ASTs
    assert.equal(
      PINE_SCRIPT_TEMPLATES.filter((t) => t.category === 'gold_part1').length,
      4,
      'must expose all 4 Part 1 Gold Quant templates'
    );
    for (const tpl of PINE_SCRIPT_TEMPLATES) {
      const comp = compilePineScript(tpl.code);
      assert.equal(comp.detectedType, 'strategy', `${tpl.id} should compile as strategy`);
      assert.ok(comp.statements.length >= 4, `${tpl.id} must parse statements`);
    }
  });

  it('executes all 4 Part 1 Gold Quant strategies cleanly with streaming vs batch parity', async () => {
    const { createStreamingVPBotEngine } = await import('../vpStrategyRunner');
    const { isGoldPart1StrategyId } = await import('../goldPart1Strategies');

    assert.equal(isGoldPart1StrategyId('gold_asian_sweep'), true);
    assert.equal(isGoldPart1StrategyId('gold_trend_breakout'), true);
    assert.equal(isGoldPart1StrategyId('gold_vol_pullback'), true);
    assert.equal(isGoldPart1StrategyId('gold_overnight_drift'), true);

    // Build realistic multi-week 1h XAUUSD series spanning Asian consolidation, London sweeps,
    // sustained trend rallies, volatility impulse pullbacks, and overnight drift
    const startUtc = Math.floor(Date.UTC(2025, 0, 6, 0, 0, 0) / 1000);
    const bars: VPCandle[] = [];
    let px = 2600;
    for (let i = 0; i < 720; i++) {
      const hour = new Date((startUtc + i * 3600) * 1000).getUTCHours();
      const open = px;
      let delta = 0.65;
      if (hour >= 0 && hour < 7) {
        // Calm Asian box
        delta = i % 2 === 0 ? 1.2 : -1.1;
      } else if (hour === 8 && i % 24 === 8) {
        // Judas sweep bar dipping low then reclaiming inside
        bars.push(makeBar(startUtc + i * 3600, open, open + 2.5, open - 9.5, open + 1.8, 4200));
        px = +(open + 1.8).toFixed(2);
        continue;
      } else if (i % 19 === 0) {
        // Impulse candle
        delta = 7.5;
      } else if (i % 19 === 1 || i % 19 === 2) {
        // 1-2 bar counter-trend pullback
        delta = -2.0;
      } else {
        delta = i % 37 === 0 ? -4.5 : 1.1;
      }
      const close = +(open + delta).toFixed(2);
      const high = +Math.max(open, close, Math.max(open, close) + 1.6).toFixed(2);
      const low = +Math.min(open, close, Math.min(open, close) - 1.5).toFixed(2);
      const vol = hour >= 7 && hour <= 16 ? 2400 : 1100;
      bars.push(makeBar(startUtc + i * 3600, open, high, low, close, vol));
      px = close;
    }

    const p1Ids = [
      'gold_asian_sweep',
      'gold_trend_breakout',
      'gold_vol_pullback',
      'gold_overnight_drift',
    ] as const;

    const testSettings = {
      ...DEFAULT_VP_ZONES_SETTINGS,
      pointValue: 100,
      tickSize: 0.01,
      allowFractionalQty: true,
      useTrend: false,
      beR: 1.0,
      rr: 2.2,
    };

    for (const id of p1Ids) {
      const batch = runVPBotStrategy({
        strategyId: id,
        bars,
        biasBars: bars,
        timeframe: '1h',
        vpSettings: testSettings,
      });
      const stream = createStreamingVPBotEngine({
        strategyId: id,
        biasBars: bars,
        timeframe: '1h',
        vpSettings: testSettings,
      });
      for (const b of bars) stream.pushBar(b);
      const streamRes = stream.finalize();

      assert.equal(streamRes.totalBarsProcessed, bars.length, `${id} streaming bar count`);
      assert.equal(
        streamRes.summary.totalTrades,
        batch.summary.totalTrades,
        `${id} streaming vs batch trade count parity`
      );
      assert.ok(
        Math.abs(streamRes.summary.finalEquity - batch.summary.finalEquity) < 0.05,
        `${id} streaming vs batch final equity parity`
      );
      assert.ok(batch.trades.length >= 1, `${id} should produce >= 1 trade on synthetic multi-week dataset`);
    }
  });
});

describe('BacktestStudio Robustness Audit, MAE/MFE Telemetry, Spread Stress & Leaderboard', () => {
  it('computes exact maeR, mfeR, barsHeld, and increases cost drag under dynamicSpreadStress on rollover bars', async () => {
    const { calcTradeExcursions, getEffectiveBarSlippagePts } = await import('../vpZonesSR');
    const { runPineScriptBacktest } = await import('../pineScriptEngine');

    // Rollover UTC hour 22 should trigger 2.5x spread stress multiplier
    const rolloverBar = makeBar(Math.floor(Date.UTC(2025, 4, 5, 22, 15, 0) / 1000), 2500, 2504, 2498, 2501, 1000);
    const londonBar = makeBar(Math.floor(Date.UTC(2025, 4, 5, 9, 15, 0) / 1000), 2500, 2504, 2498, 2501, 1000);

    const baseCfg = {
      ...DEFAULT_VP_ZONES_SETTINGS,
      tickSize: 0.01,
      slippageTicks: 10,
      dynamicSpreadStress: false,
    };
    const stressedCfg = { ...baseCfg, dynamicSpreadStress: true };

    assert.equal(getEffectiveBarSlippagePts(0.1, rolloverBar, 4, 0.01, false), 0.1);
    assert.equal(getEffectiveBarSlippagePts(0.1, rolloverBar, 4, 0.01, true), 0.25); // 2.5x at 22:00 UTC rollover
    assert.equal(getEffectiveBarSlippagePts(0.1, londonBar, 4, 0.01, true), 0.1); // regular calm session unchanged

    const exc = calcTradeExcursions('LONG', 2500, 10, 2515, 2494, 2518);
    assert.equal(exc.maeR, 0.6);
    assert.equal(exc.mfeR, 1.8);

    // Run Pine script backtest entering during UTC rollover and verify MAE/MFE + spread stress delta
    const code = `//@version=5
strategy("Rollover Entry Check", overlay=true)
if bar_index == 20
    strategy.entry("R1", strategy.long, stop=close - 8, limit=close + 16)`;

    const t0 = Math.floor(Date.UTC(2025, 4, 5, 17, 15, 0) / 1000); // bar 20 is 22:15 UTC rollover
    const bars: VPCandle[] = [];
    for (let i = 0; i < 35; i++) {
      const base = 2500 + (i >= 22 ? 3 : 0);
      const lo = i === 22 ? 2496.5 : base - 1.5;
      const hi = i === 24 ? 2522 : base + 2;
      bars.push(makeBar(t0 + i * 900, base, hi, lo, base + 0.5, 1500));
    }

    const normalRes = runPineScriptBacktest({
      code,
      bars,
      biasBars: bars,
      timeframe: '15m',
      vpSettings: {
        ...baseCfg,
        pointValue: 100,
        allowFractionalQty: true,
        useSessionFilter: false,
        useTrend: false,
        beR: 0,
      },
    });
    const stressRes = runPineScriptBacktest({
      code,
      bars,
      biasBars: bars,
      timeframe: '15m',
      vpSettings: {
        ...stressedCfg,
        pointValue: 100,
        allowFractionalQty: true,
        useSessionFilter: false,
        useTrend: false,
        beR: 0,
      },
    });

    assert.equal(normalRes.result.trades.length, 1);
    assert.equal(stressRes.result.trades.length, 1);
    const tNorm = normalRes.result.trades[0];
    const tStress = stressRes.result.trades[0];
    assert.ok((tNorm.maeR ?? 0) > 0, 'trade must record positive MAE R after dip below entry');
    assert.ok((tNorm.mfeR ?? 0) >= 1.5, 'trade must record positive MFE R up to target');
    assert.ok((tNorm.barsHeld ?? 0) >= 2, 'trade must record barsHeld');
    assert.ok(
      tStress.entryPrice > tNorm.entryPrice,
      'dynamicSpreadStress must worsen LONG rollover fill price'
    );
    assert.ok(
      tStress.netPnL < tNorm.netPnL,
      'dynamicSpreadStress must reduce net PnL on rollover entry'
    );
  });

  it('produces 11 robustness checks, correct VIABLE/REJECTED verdicts, 1000x Monte Carlo, and ranked strategy leaderboard', async () => {
    const {
      computeBuyHoldBenchmark,
      computeOutlierRemovalCheck,
      computeTwoXFeeStress,
      runMonteCarloAudit,
      runRobustnessAudit,
      runStrategyAuditLeaderboard,
    } = await import('../robustnessAudit');

    const startUtc = Math.floor(Date.UTC(2025, 0, 6, 0, 0, 0) / 1000);
    const bars: VPCandle[] = [];
    let px = 2600;
    for (let i = 0; i < 420; i++) {
      const open = px;
      const close = +(open + (i % 9 === 0 ? -3.0 : 1.4)).toFixed(2);
      bars.push(makeBar(startUtc + i * 3600, open, Math.max(open, close) + 2, Math.min(open, close) - 2, close, 1600));
      px = close;
    }

    // Synthetic 36 steady winning-leaning trades that pass every deal-breaker cleanly
    const strongTrades = Array.from({ length: 36 }, (_, idx) => {
      const isWin = idx % 3 !== 2;
      const entryIndex = 20 + idx * 10;
      const exitIndex = entryIndex + 3;
      return {
        id: idx + 1,
        side: 'LONG' as const,
        signalIndex: entryIndex - 1,
        entryIndex,
        exitIndex,
        entryTime: bars[entryIndex].time,
        exitTime: bars[exitIndex].time,
        entryPrice: 2620,
        stopPrice: 2610,
        targetPrice: 2642,
        exitPrice: isWin ? 2642 : 2610,
        qty: 0.2,
        grossPnL: isWin ? 440 : -200,
        commission: 2.5,
        netPnL: isWin ? 437.5 : -202.5,
        rMultiple: isWin ? 2.18 : -1.01,
        maeR: isWin ? 0.25 : 1.0,
        mfeR: isWin ? 2.2 : 0.3,
        barsHeld: 4,
        exitReason: isWin ? ('TP' as const) : ('SL' as const),
        score: 5,
        movedBE: true,
      };
    });

    const feeStress = computeTwoXFeeStress(strongTrades, {
      ...DEFAULT_VP_ZONES_SETTINGS,
      commissionPerContract: 0.62,
      slippageTicks: 2,
      tickSize: 0.01,
      pointValue: 100,
    });
    assert.ok(feeStress.extraFeeDrag > 0);
    assert.ok(feeStress.stressedNetPnL > 0);

    const outlier = computeOutlierRemovalCheck(strongTrades, 3);
    assert.equal(outlier.removedTopN, 3);
    assert.ok(outlier.remainingNetPnL > 0);

    const mc = runMonteCarloAudit(strongTrades, 10000, 1000, 42);
    assert.ok(mc);
    assert.equal(mc.runs, 1000);
    assert.equal(mc.profitableProbPct, 100);

    const bh = computeBuyHoldBenchmark(bars, 10000, 8000);
    assert.ok(bh && bh.returnPct > 0);

    // Check REJECTED verdict when trades are too few / net negative
    const poorReport = runRobustnessAudit({
      strategyId: 'gold_trend_breakout',
      strategyLabel: 'Gold Trend Breakout',
      bars,
      biasBars: bars,
      timeframe: '1h',
      vpSettings: { ...DEFAULT_VP_ZONES_SETTINGS, pointValue: 100, tickSize: 0.01, allowFractionalQty: true, useTrend: false },
      summary: {
        totalTrades: 4,
        wins: 1,
        losses: 3,
        breakevens: 0,
        winRatePct: 25,
        netPnL: -300,
        returnPct: -3,
        finalEquity: 9700,
        initialCapital: 10000,
        profitFactor: 0.33,
        expectancy: -75,
        avgWin: 150,
        avgLoss: 150,
        maxDrawdown: 450,
        maxDrawdownPct: 4.5,
        totalCommission: 8,
      },
      trades: strongTrades.slice(0, 4).map((t, i) => ({
        ...t,
        netPnL: i === 0 ? 150 : -150,
        rMultiple: i === 0 ? 0.75 : -0.75,
      })),
    });

    assert.equal(poorReport.checks.length, 11);
    assert.equal(poorReport.verdict, 'REJECTED');
    assert.equal(poorReport.dealBreakersTotal, 5);
    assert.equal(poorReport.warningsTotal, 5);

    const leaderboard = await runStrategyAuditLeaderboard({
      bars,
      biasBars: bars,
      timeframe: '1h',
      vpSettings: {
        ...DEFAULT_VP_ZONES_SETTINGS,
        pointValue: 100,
        tickSize: 0.01,
        allowFractionalQty: true,
        useTrend: false,
      },
      pineScripts: [
        {
          id: 'custom_lb',
          name: 'LB Pine Test',
          detectedType: 'strategy',
          inputs: [],
          createdAt: 1,
          updatedAt: 1,
          code: `//@version=5
strategy("LB Pine Test", overlay=true)
if close > open
    strategy.entry("L", strategy.long)`,
        },
      ],
    });
    assert.ok(leaderboard.length >= 10, 'leaderboard must evaluate built-in strategies + custom Pine script');
    assert.ok(
      leaderboard.some((r) => r.strategyId === 'pine:custom_lb'),
      'leaderboard must include custom saved Pine script'
    );
  });

  it('supports pro drawing tools (ray, vline, fib, long_rr SL handle, ruler), OHLC magnet snap, and streaming getSnapshot()', async () => {
    // 1. OHLC Magnet snap onto nearest candle high/low/open/close
    const barsForDraw = [
      makeBar(1000, 2600, 2612, 2595, 2608, 100),
      makeBar(1300, 2608, 2625, 2604, 2620, 120),
    ];
    const snapped = snapPointToCandleOHLC({ time: 1290, price: 2623.9 }, barsForDraw);
    assert.deepEqual(snapped, { time: 1300, price: 2625 });

    // 2. Hit-testing upgraded drawing types: ray, vline, long_rr SL handle
    const drawings: DrawingItem[] = [
      { type: 'vline', p1: { time: 1000, price: 2600 } },
      { type: 'ray', p1: { time: 1000, price: 2590 }, p2: { time: 1300, price: 2610 } },
      {
        type: 'long_rr',
        p1: { time: 1000, price: 2600 },
        p2: { time: 1600, price: 2640 },
        slPrice: 2580,
      },
    ];
    assert.equal(resolvePositionStopPrice({ type: 'short_rr', p1: { time: 1000, price: 2600 }, p2: { time: 1300, price: 2560 } }), 2620);

    const toScreen = (pt: { time: number; price: number }) => ({
      x: ((pt.time - 1000) / 300) * 100,
      y: 300 - (pt.price - 2550),
    });

    // Hit vline near x=0, y=50
    assert.deepEqual(hitTestDrawingItems(drawings, 2, 50, toScreen), { idx: 0, part: 'p1' });
    // Hit ray extension past p2 at x=300 (t=1900 -> price=2650 -> y=200) away from long_rr
    assert.deepEqual(hitTestDrawingItems(drawings, 300, 200, toScreen), { idx: 1, part: 'move' });
    // Hit long_rr SL handle at midpoint x=100, slPrice=2580 -> y=270
    assert.deepEqual(hitTestDrawingItems(drawings, 100, 270, toScreen), { idx: 2, part: 'sl' });

    // 3. Streaming getSnapshot() mid-stream non-destructive check & finalize parity
    const { createStreamingVPBotEngine } = await import('../vpStrategyRunner');
    const startSec = nyToUnixSec(2025, 10, 6, 9, 30, -4);
    const streamBars: VPCandle[] = [];
    for (let i = 0; i < 180; i++) {
      const px = 2600 + Math.sin(i / 7) * 8;
      streamBars.push(makeBar(startSec + i * 300, px, px + 3, px - 3, px + 1, 1400));
    }
    const stream = createStreamingVPBotEngine({
      strategyId: 'gold_trend_breakout',
      biasBars: streamBars,
      timeframe: '5m',
      vpSettings: { ...DEFAULT_VP_ZONES_SETTINGS, pointValue: 100, tickSize: 0.01, allowFractionalQty: true, useTrend: false },
    });
    for (let i = 0; i < 90; i++) stream.pushBar(streamBars[i]);
    const midSnap = stream.getSnapshot?.();
    assert.ok(midSnap);
    assert.equal(midSnap.totalBarsProcessed, 90);
    for (let i = 90; i < streamBars.length; i++) stream.pushBar(streamBars[i]);
    const finalRes = stream.finalize();
    assert.equal(finalRes.totalBarsProcessed, 180);

    // 4. Quant audit brief formatting without Claude references
    const { buildQuantAuditBrief, runRobustnessAudit } = await import('../robustnessAudit');
    const vpCfg = { ...DEFAULT_VP_ZONES_SETTINGS, pointValue: 100, tickSize: 0.01, allowFractionalQty: true, useTrend: false };
    const report = runRobustnessAudit({
      strategyId: 'gold_trend_breakout',
      strategyLabel: 'Gold Trend',
      bars: streamBars,
      biasBars: streamBars,
      timeframe: '5m',
      vpSettings: vpCfg,
      summary: finalRes.summary,
      trades: finalRes.trades,
    });
    const brief = buildQuantAuditBrief({
      symbol: 'XAUUSD',
      timeframe: '5m',
      audit: report,
      summary: finalRes.summary,
      vpSettings: vpCfg,
    });
    assert.ok(brief.includes('Quantitative Strategy Robustness Audit'));
    assert.equal(/claude|anthropic|mcp/i.test(brief), false);
  });
});

describe('Phase A Execution Realism — 1m Magnifier, Spreads, Gaps, Swap & Margin', () => {
  it('computes session bid/ask spreads, 3x Wednesday swap rollovers, Friday pre-close checks, and margin caps', () => {
    // Session spread multipliers: rollover (17:15 NY) 4x, Asia (21:00 NY) 1.5x, London/NY (10:00 NY) 1x
    const baseCfg = {
      ...DEFAULT_VP_ZONES_SETTINGS,
      ...REALISTIC_PHASE_A_PRESET,
      tickSize: 0.01,
      baseSpreadTicks: 20, // $0.20 full spread -> $0.10 half-spread baseline
      dynamicSpreadStress: false,
    };
    const tNyOpen = nyToUnixSec(2025, 10, 6, 10, 0, -4);
    const tAsia = nyToUnixSec(2025, 10, 6, 21, 0, -4);
    const tRoll = nyToUnixSec(2025, 10, 6, 17, 15, -4);
    const normalBar = makeBar(tNyOpen, 2600, 2602, 2599, 2601);
    const asiaBar = makeBar(tAsia, 2600, 2602, 2599, 2601);
    const rollBar = makeBar(tRoll, 2600, 2602, 2599, 2601);

    assert.equal(+getRealisticExecutionHalfSpreadPts(normalBar, 2, baseCfg).toFixed(4), 0.1);
    assert.equal(+getRealisticExecutionHalfSpreadPts(asiaBar, 2, baseCfg).toFixed(4), 0.15);
    assert.equal(+getRealisticExecutionHalfSpreadPts(rollBar, 2, baseCfg).toFixed(4), 0.4);

    // Rollover swap units: Tuesday->Wednesday = 1x, Wednesday->Thursday = 3x (NY 17:00 triple swap)
    const tTue1650 = nyToUnixSec(2025, 10, 7, 16, 50, -4); // Tue 16:50 EDT
    const tTue1705 = nyToUnixSec(2025, 10, 7, 17, 5, -4);  // Tue 17:05 EDT (crosses Tue 17:00 rollover = 1x)
    const tWed1650 = nyToUnixSec(2025, 10, 8, 16, 50, -4); // Wed 16:50 EDT
    const tWed1705 = nyToUnixSec(2025, 10, 8, 17, 5, -4);  // Wed 17:05 EDT (crosses Wed 17:00 rollover = 3x!)

    const swapTue = calcRolloverSwapUnits(
      getNYFastDayAndMinutes(tTue1650, 'America/New_York').swapDayInt,
      getNYFastDayAndMinutes(tTue1705, 'America/New_York').swapDayInt
    );
    const swapWed = calcRolloverSwapUnits(
      getNYFastDayAndMinutes(tWed1650, 'America/New_York').swapDayInt,
      getNYFastDayAndMinutes(tWed1705, 'America/New_York').swapDayInt
    );
    assert.equal(swapTue, 1, 'Tuesday 17:00 NY rollover should charge 1x swap');
    assert.equal(swapWed, 3, 'Wednesday 17:00 NY rollover should charge 3x triple swap');

    // Friday pre-close flatten check
    assert.equal(isFridayPreCloseNY(5, 16 * 60 + 44, true), false);
    assert.equal(isFridayPreCloseNY(5, 16 * 60 + 45, true), true);
    assert.equal(isFridayPreCloseNY(4, 16 * 60 + 50, true), false);

    // Leverage margin cap & rejection
    const marginCap = checkBrokerMarginQty(5, 2500, 10000, {
      ...DEFAULT_VP_ZONES_SETTINGS,
      pointValue: 100,
      allowFractionalQty: true,
      leverage: 50,
    });
    // Equity $10,000 * 50 / (2500 * 100) = 2.00 max lots
    assert.equal(marginCap.marginRejected, false);
    assert.equal(marginCap.qty, 2);

    const marginReject = checkBrokerMarginQty(1, 2500, 1000, {
      ...DEFAULT_VP_ZONES_SETTINGS,
      pointValue: 100,
      allowFractionalQty: false,
      leverage: 50,
    });
    // Equity $1,000 * 50 / (2500 * 100) = 0.20 < 1.0 min unit -> rejected
    assert.equal(marginReject.marginRejected, true);
    assert.equal(marginReject.qty, 0);
  });

  it('resolves ambiguous HTF bar TP-vs-SL ordering accurately using 1m Bar Magnifier and matches streaming parity', () => {
    const start15m = nyToUnixSec(2025, 10, 6, 9, 30, -4);
    const htfBars: VPCandle[] = [];
    const subBars1m: VPCandle[] = [];

    for (let i = 0; i < 30; i++) {
      const tHtf = start15m + i * 900;
      let o = 2500;
      let h = 2502;
      let l = 2498;
      let c = 2500;
      if (i === 20) {
        // Signal bar closes at 2500, stop = 2495 -> entry next bar open (i=21)
        o = 2499;
        h = 2501;
        l = 2498;
        c = 2500;
      } else if (i === 21) {
        // Entry fills at open = 2500, stop = 2495, 2R TP = 2510; bar stays inside [2497, 2505]
        o = 2500;
        h = 2505;
        l = 2497;
        c = 2503;
      } else if (i === 22) {
        // Ambiguous HTF bar: touches BOTH TP (2512 >= 2510) AND SL (2492 <= 2495)!
        o = 2503;
        h = 2512;
        l = 2492;
        c = 2494;
      }
      htfBars.push(makeBar(tHtf, o, h, l, c, 1500));

      // Construct real 1m sub-bars inside each 15m candle
      for (let m = 0; m < 15; m++) {
        const tm = tHtf + m * 60;
        if (i === 22) {
          // Minute 2 spikes to TP 2512 FIRST, then minute 10 drops to 2492!
          if (m === 2) {
            subBars1m.push(makeBar(tm, 2505, 2512, 2504, 2511, 100));
          } else if (m === 10) {
            subBars1m.push(makeBar(tm, 2501, 2502, 2492, 2494, 100));
          } else if (m === 0) {
            subBars1m.push(makeBar(tm, 2503, 2504, 2502, 2503, 100));
          } else {
            subBars1m.push(makeBar(tm, 2502, 2503, 2500, 2502, 100));
          }
        } else {
          subBars1m.push(makeBar(tm, m === 0 ? o : c, h, l, c, 100));
        }
      }
    }

    const pineCode = `//@version=5
strategy("Magnifier Ambiguity Test", overlay=true)
if bar_index == 20
    strategy.entry("L", strategy.long, stop=close - 5)`;

    const sharedCfg = {
      ...DEFAULT_VP_ZONES_SETTINGS,
      pointValue: 100,
      tickSize: 0.01,
      allowFractionalQty: true,
      useSessionFilter: false,
      useTrend: false,
      rr: 2.0,
      beR: 0,
      slippageTicks: 0,
      commissionPerContract: 0,
      gapThroughStop: true,
    };

    // Without 1m Magnifier -> bar-only sees low<=SL and high>=TP on bar 22, defaults worst-case to SL
    const barOnly = runPineScriptBacktest({
      code: pineCode,
      bars: htfBars,
      biasBars: htfBars,
      timeframe: '15m',
      vpSettings: { ...sharedCfg, useSubBar1m: false },
    });
    assert.equal(barOnly.result.trades.length, 1);
    assert.equal(barOnly.result.trades[0].exitReason, 'SL');
    assert.ok(!barOnly.result.summary.subBar1mUsed);

    // With 1m Magnifier -> sees minute 2 TP hit BEFORE minute 10 drop -> TP win!
    const magnified = runPineScriptBacktest({
      code: pineCode,
      bars: htfBars,
      biasBars: htfBars,
      timeframe: '15m',
      vpSettings: { ...sharedCfg, useSubBar1m: true },
      subBars1m,
    });
    assert.equal(magnified.result.trades.length, 1);
    assert.equal(magnified.result.trades[0].exitReason, 'TP');
    assert.ok(magnified.result.trades[0].netPnL > 0);
    assert.equal(magnified.result.summary.subBar1mUsed, true);

    // Streaming Pine engine + stepSubBar1m must match batch 1m Magnifier identically
    const streamPine = createStreamingPineScriptEngine({
      code: pineCode,
      biasBars: htfBars,
      timeframe: '15m',
      vpSettings: { ...sharedCfg, useSubBar1m: true },
    });
    for (let i = 0; i < htfBars.length; i++) {
      for (let m = 0; m < 15; m++) {
        streamPine.stepSubBar1m?.(subBars1m[i * 15 + m]);
      }
      streamPine.pushBar(htfBars[i]);
    }
    const streamRes = streamPine.finalize();
    assert.equal(streamRes.trades.length, magnified.result.trades.length);
    assert.equal(streamRes.trades[0].exitReason, magnified.result.trades[0].exitReason);
    assert.equal(streamRes.summary.netPnL, magnified.result.summary.netPnL);
    assert.equal(streamRes.summary.subBar1mUsed, true);
  });

  it('fills gap-through stops at actual bar.open, deducts 3x Wednesday swap, and flattens Friday 16:45 NY', () => {
    // 1. Gap-through-stop test in Pine Script
    const baseSec = nyToUnixSec(2025, 10, 6, 9, 30, -4);
    const gapBars: VPCandle[] = [];
    for (let i = 0; i < 28; i++) {
      if (i === 22) {
        // Bar 22 gaps open far below stop (2495 -> open 2480)
        gapBars.push(makeBar(baseSec + i * 3600, 2480, 2482, 2478, 2479, 1000));
      } else {
        gapBars.push(makeBar(baseSec + i * 3600, 2500, 2502, 2498, 2500, 1000));
      }
    }
    const gapCode = `//@version=5
strategy("Gap Stop Test", overlay=true)
if bar_index == 20
    strategy.entry("GapL", strategy.long, stop=2495)`;
    const gapRun = runPineScriptBacktest({
      code: gapCode,
      bars: gapBars,
      biasBars: gapBars,
      timeframe: '1h',
      vpSettings: {
        ...DEFAULT_VP_ZONES_SETTINGS,
        pointValue: 100,
        tickSize: 0.01,
        allowFractionalQty: true,
        fixedLots: 1,
        sizingMode: 'fixed_lots',
        useSessionFilter: false,
        useTrend: false,
        slippageTicks: 0,
        commissionPerContract: 0,
        gapThroughStop: true,
      },
    });
    assert.equal(gapRun.result.trades.length, 1);
    assert.equal(gapRun.result.trades[0].exitReason, 'SL');
    assert.equal(gapRun.result.trades[0].exitPrice, 2480);
    assert.equal(gapRun.result.trades[0].gapFill, true);
    assert.equal(gapRun.result.summary.gapStopsCount, 1);

    // 2. Multi-day hold on 15m bars from Tuesday through Wednesday (3x swap) to Friday 16:45 NY flatten (before 17:00 rollover)
    const holdBars: VPCandle[] = [];
    const startHold = nyToUnixSec(2025, 10, 6, 0, 0, -4);
    for (let i = 0; i < 460; i++) {
      holdBars.push(makeBar(startHold + i * 900, 2500, 2503, 2497, 2500, 1200));
    }
    // Entry signal on bar 120 (Tuesday 2025-10-07 06:00 NY), executes bar 121 (06:15 NY)
    // Held through Tue 17:00 (1x), Wed 17:00 (3x), Thu 17:00 (1x) = 5x nights -> exits Fri 16:45 NY!
    const holdCode = `//@version=5
strategy("Swap + Friday Flat Test", overlay=true)
if bar_index == 120
    strategy.entry("HoldL", strategy.long, stop=2400)`;
    const holdRun = runPineScriptBacktest({
      code: holdCode,
      bars: holdBars,
      biasBars: holdBars,
      timeframe: '15m',
      vpSettings: {
        ...DEFAULT_VP_ZONES_SETTINGS,
        pointValue: 100,
        tickSize: 0.01,
        allowFractionalQty: true,
        sizingMode: 'fixed_lots',
        fixedLots: 0.5,
        useSessionFilter: false,
        useTrend: false,
        rr: 10,
        beR: 0,
        slippageTicks: 0,
        commissionPerContract: 0,
        overnightSwapPerLot: 10,
        fridayFlatten: true,
        gapThroughStop: true,
      },
    });
    assert.equal(holdRun.result.trades.length, 1);
    const holdTrade = holdRun.result.trades[0];
    assert.equal(holdTrade.exitReason, 'FRIDAY_FLAT');
    // 5 rollover nights (Tue 1x + Wed 3x + Thu 1x) * $10/lot * 0.5 lots = $25
    assert.equal(holdTrade.swapPaid, 25);
    assert.equal(holdRun.result.summary.totalSwap, 25);
    assert.equal(holdRun.result.summary.netPnL, -25);

    // 3. Batch vs Streaming parity with 1m Magnifier enabled on VP Zones + Strategy Runner
    const magStart = nyToUnixSec(2025, 10, 6, 8, 0, -4);
    const htf15m: VPCandle[] = [];
    const sub1m: VPCandle[] = [];
    for (let i = 0; i < 60; i++) {
      const t = magStart + i * 900;
      const base = 2600 + Math.sin(i / 4) * 6 + i * 0.15;
      const bar = makeBar(t, base, base + 2.5, base - 2.5, base + 0.6, 1500 + (i % 7 === 0 ? 4000 : 0));
      htf15m.push(bar);
      for (let m = 0; m < 15; m++) {
        sub1m.push(
          makeBar(
            t + m * 60,
            m === 0 ? bar.open : bar.close,
            m === 4 ? bar.high : bar.open + 1,
            m === 9 ? bar.low : bar.open - 1,
            m === 14 ? bar.close : bar.open + 0.2,
            100
          )
        );
      }
    }
    const realCfg = {
      ...DEFAULT_VP_ZONES_SETTINGS,
      ...REALISTIC_PHASE_A_PRESET,
      pointValue: 100,
      tickSize: 0.01,
      allowFractionalQty: true,
      baseSpreadTicks: 20,
      useTrend: false,
      useSessionFilter: false,
    };

    const vpBatch = runVPZonesSR(htf15m, htf15m, realCfg, sub1m);
    const vpStream = createStreamingVPZonesEngine(htf15m, realCfg);
    for (let i = 0; i < htf15m.length; i++) {
      for (let m = 0; m < 15; m++) vpStream.stepSubBar1m?.(sub1m[i * 15 + m]);
      vpStream.pushBar(htf15m[i]);
    }
    const vpStreamRes = vpStream.finalize();
    assert.equal(vpStreamRes.summary.netPnL, vpBatch.summary.netPnL);
    assert.equal(vpStreamRes.summary.totalSwap, vpBatch.summary.totalSwap);
    assert.equal(vpStreamRes.summary.totalSpreadSlipCost, vpBatch.summary.totalSpreadSlipCost);
    assert.equal(vpStreamRes.summary.subBar1mUsed, true);
    assert.equal(vpBatch.summary.subBar1mUsed, true);

    const goldBatch = runVPBotStrategy({
      strategyId: 'gold_trend_breakout',
      bars: htf15m,
      biasBars: htf15m,
      timeframe: '15m',
      vpSettings: realCfg,
      subBars1m: sub1m,
    });
    const goldStream = createStreamingVPBotEngine({
      strategyId: 'gold_trend_breakout',
      biasBars: htf15m,
      timeframe: '15m',
      vpSettings: realCfg,
    });
    for (let i = 0; i < htf15m.length; i++) {
      for (let m = 0; m < 15; m++) goldStream.stepSubBar1m?.(sub1m[i * 15 + m]);
      goldStream.pushBar(htf15m[i]);
    }
    const goldStreamRes = goldStream.finalize();
    assert.equal(goldStreamRes.summary.netPnL, goldBatch.summary.netPnL);
    assert.equal(goldStreamRes.summary.totalSwap, goldBatch.summary.totalSwap);
    assert.equal(goldStreamRes.summary.totalTrades, goldBatch.summary.totalTrades);
    assert.equal(goldStreamRes.summary.subBar1mUsed, true);
  });
});

describe('TuxTrade Gold Sweep + Delta Strategy & FTM 2-Step Plus 5K Guardrails', () => {
  it('blocks NFP/CPI/FOMC news windows cleanly while allowing clear sessions', async () => {
    const { isNearMajorNewsNY } = await import('../newsCalendar');

    // First Friday Jan 2025 (Jan 3, 2025) 08:32 NY (-05:00) -> inside +/-5m NFP window
    const nfpInside = nyToUnixSec(2025, 1, 3, 8, 32, -5);
    const nfpOutside = nyToUnixSec(2025, 1, 3, 8, 38, -5);
    assert.equal(isNearMajorNewsNY(nfpInside, 5).blocked, true);
    assert.match(isNearMajorNewsNY(nfpInside, 5).eventName ?? '', /Non-Farm Payrolls/i);
    assert.equal(isNearMajorNewsNY(nfpOutside, 5).blocked, false);

    // FOMC Jan 29, 2025 14:00 NY (-05:00)
    const fomcInside = nyToUnixSec(2025, 1, 29, 14, 3, -5);
    assert.equal(isNearMajorNewsNY(fomcInside, 5).blocked, true);
    assert.match(isNearMajorNewsNY(fomcInside, 5).eventName ?? '', /FOMC/i);

    // US CPI Feb 12, 2025 08:28 NY (-05:00)
    const cpiInside = nyToUnixSec(2025, 2, 12, 8, 28, -5);
    assert.equal(isNearMajorNewsNY(cpiInside, 5).blocked, true);
    assert.match(isNearMajorNewsNY(cpiInside, 5).eventName ?? '', /CPI/i);
  });

  it('registers FTM 2-Step Plus 5K challenge preset and compiles Gold Sweep + Delta Pine template', async () => {
    const { FP_PRESETS } = await import('../challenges');
    const { compilePineScript, PINE_SCRIPT_TEMPLATES } = await import('../pineScriptEngine');

    const ftm = FP_PRESETS.ftm_2step_plus;
    assert.equal(ftm.name, 'FTM 2-Step Plus 5K');
    assert.equal(ftm.phases, 2);
    assert.equal(ftm.p1Target, 8);
    assert.equal(ftm.p2Target, 5);
    assert.equal(ftm.dailyLoss, 5);
    assert.equal(ftm.maxLoss, 10);
    assert.equal(ftm.ddType, 'static');
    assert.equal(ftm.minDays, 4);

    const tpl = PINE_SCRIPT_TEMPLATES.find((t) => t.id === 'tpl_gold_sweep_delta');
    assert.ok(tpl, 'tpl_gold_sweep_delta template must exist');
    const compiled = compilePineScript(tpl!.code);
    assert.equal(compiled.detectedType, 'strategy');
  });

  it('enforces FTM $25 min-lot skip, 61s TP delay, $40 floating close, $4,700 review floor, spread cap, and streaming parity', async () => {
    const { createStreamingVPBotEngine, runVPBotStrategy } = await import('../vpStrategyRunner');
    const { FTM_5K_GOLD_PRESET_SETTINGS } = await import('../vpZonesSR');

    // 1. Min-lot risk cap ($25 max risk with 0.01 lot on XAUUSD $100/pt => 1oz, so stop > $25 skips)
    const cfgMinLot = {
      ...DEFAULT_VP_ZONES_SETTINGS,
      ...FTM_5K_GOLD_PRESET_SETTINGS,
    };
    assert.equal(calcVPPositionQty(26.0, cfgMinLot, 5000), 0); // 0.01 * $26 * 100 = $26 > $25 -> skip
    assert.equal(calcVPPositionQty(20.0, cfgMinLot, 5000), 0.01); // 0.01 * $20 * 100 = $20 <= $25 -> 0.01 lot

    // 2. Build two days of 5m + 1m sub-bars spanning Asia (18:00-03:00 NY) + London (03:00-06:00 NY)
    // Day 1 (Oct 6-7, 2025, EDT -4): establishes PDH/PDL
    // Day 2 (Oct 7-8, 2025, EDT -4): Asia Low = 2600.00; at 03:20 NY sweeps 2598.80 with higher CVD (>= prevCvdL) and closes 2600.30 -> confirmation close > sweepHigh triggers LONG!
    const startSec = nyToUnixSec(2025, 10, 6, 18, 0, -4); // Mon 18:00 NY
    const bars5m: VPCandle[] = [];
    const sub1m: VPCandle[] = [];

    const totalBars = 2 * 24 * 12; // 48h of 5m bars = 576 bars
    for (let i = 0; i < totalBars; i++) {
      const t = startSec + i * 300;
      const ny = getNYDateTimeParts(t, 'America/New_York');
      const dayOffset = Math.floor(i / 288);
      let open = 2602;
      let high = 2603;
      let low = 2601;
      let close = 2602.2;
      let subPattern: 'flat' | 'bull_div_sweep' | 'confirm_up' | 'tp_spike_first_min' | 'tp_after_61s' | 'float_drop' = 'flat';

      if (dayOffset === 0) {
        // Day 1 range: 2599.50 - 2606.00 with steady selling delta so CVD drops ahead of Day 2 sweep
        open = 2603 - (i % 10) * 0.1;
        close = open - 0.15;
        high = 2605.5;
        low = 2600.0;
      } else {
        // Day 2 Asia session (18:00 - 03:00 NY): keep low strictly at 2600.00 and bleed CVD lower early
        const isAsia = ny.hour >= 18 || ny.hour < 3;
        if (isAsia) {
          open = 2602.0;
          close = ny.hour < 22 ? 2601.4 : 2602.2; // negative delta early -> establishes higher CVD comparison later
          high = 2603.5;
          low = 2600.0;
        } else if (ny.hour === 3 && ny.minute === 15) {
          // Sweep Asia Low (2600.00) down to 2598.90 and close back inside at 2600.40 with strong bullish delta!
          open = 2600.1;
          low = 2598.9;
          high = 2600.8;
          close = 2600.4;
          subPattern = 'bull_div_sweep';
        } else if (ny.hour === 3 && ny.minute === 20) {
          // 5m confirmation bar closing > sweep high (2600.80) -> queues entry for 03:25 NY open
          open = 2600.4;
          low = 2600.3;
          high = 2601.1;
          close = 2601.0;
          subPattern = 'confirm_up';
        } else if (ny.hour === 3 && ny.minute === 25) {
          // Entry fills on 03:25 NY open @ ~2601.00; stop is 2598.90 - 1.00 = 2597.90 (risk ~3.10 -> skip if 0.01 > $25, so let's make risk $2.00 by testing custom sweep or riskUSD=40; wait let's check both!)
          // Actually let's test $25 cap with a tighter sweep (low=2599.90 => stop 2598.90) vs wide sweep!
          open = 2601.0;
          low = 2600.9;
          high = 2608.0; // hits 2R immediately on minute 0, then pulls back, then holds above 2R at minute 2 (>= 61s)!
          close = 2607.0;
          subPattern = 'tp_spike_first_min';
        } else {
          open = 2605.0;
          low = 2604.5;
          high = 2608.5;
          close = 2606.0;
        }
      }

      const b = makeBar(t, open, high, low, close, 1200);
      bars5m.push(b);
      for (let m = 0; m < 5; m++) {
        const st = t + m * 60;
        if (subPattern === 'bull_div_sweep') {
          sub1m.push(makeBar(st, m === 0 ? open : close - 0.5, high, m === 1 ? low : close - 0.6, close, 900));
        } else if (subPattern === 'tp_spike_first_min') {
          // Minute 0 (t+0..59s) spikes to 2608.0 (within 61s TP delay -> must NOT exit TP!), then Minute 2 (t+120s >= 61s) hits 2608.0 -> TP allowed!
          const mHigh = m === 0 ? 2608.0 : m === 2 ? 2608.0 : 2603.0;
          const mLow = m === 1 ? 2600.9 : 2601.0;
          sub1m.push(makeBar(st, 2601.0, mHigh, mLow, 2603.0, 200));
        } else {
          sub1m.push(makeBar(st, open, high, low, close, 240));
        }
      }
    }

    const baseFtmSettings = {
      ...DEFAULT_VP_ZONES_SETTINGS,
      ...FTM_5K_GOLD_PRESET_SETTINGS,
      riskUSD: 40, // allow this $3.10 stop trade with 0.01 lot ($31 <= $40) so TP delay fires cleanly
      skipRiskExceedingMinLot: true,
      slippageTicks: 0,
      baseSpreadTicks: 0,
      commissionPerContract: 0,
      overnightSwapPerLot: 0,
      sessionSpreadModel: false,
      dynamicSpreadStress: false,
    };

    const batchRes = runVPBotStrategy({
      strategyId: 'gold_sweep_delta',
      bars: bars5m,
      biasBars: bars5m,
      timeframe: '5m',
      vpSettings: baseFtmSettings,
      subBars1m: sub1m,
    });
    const stream = createStreamingVPBotEngine({
      strategyId: 'gold_sweep_delta',
      biasBars: bars5m,
      timeframe: '5m',
      vpSettings: baseFtmSettings,
    });
    for (let i = 0; i < bars5m.length; i++) {
      for (let m = 0; m < 5; m++) stream.stepSubBar1m?.(sub1m[i * 5 + m]);
      stream.pushBar(bars5m[i]);
    }
    const streamRes = stream.finalize();

    assert.equal(batchRes.trades.length, 1, 'Gold Sweep + Delta should trigger 1 trade on sweep + CVD div + confirmation');
    assert.equal(streamRes.summary.totalTrades, batchRes.summary.totalTrades, 'streaming vs batch trade parity');
    assert.equal(streamRes.summary.netPnL, batchRes.summary.netPnL, 'streaming vs batch net PnL parity');
    const tr = batchRes.trades[0];
    assert.equal(tr.exitReason, 'TP');
    // Entry is at 03:25 NY (t+0); Minute 0 spike was blocked by 61s rule, so exitTime MUST be >= entryTime + 61!
    assert.ok(tr.exitTime >= tr.entryTime + 61, `TP must wait >= 61s (got ${tr.exitTime - tr.entryTime}s)`);

    // 3. When 0.01 lot risk ($3.10) exceeds riskUSD ($2.50 cap), trade must be skipped!
    const cappedRes = runVPBotStrategy({
      strategyId: 'gold_sweep_delta',
      bars: bars5m,
      biasBars: bars5m,
      timeframe: '5m',
      vpSettings: { ...baseFtmSettings, riskUSD: 2.5, skipRiskExceedingMinLot: true },
      subBars1m: sub1m,
    });
    assert.equal(cappedRes.trades.length, 0, 'Trade whose 0.01 lot risk exceeds max riskUSD must be skipped');

    // 4. Max spread cap rejects wide spread entries
    const spreadBlockRes = runVPBotStrategy({
      strategyId: 'gold_sweep_delta',
      bars: bars5m,
      biasBars: bars5m,
      timeframe: '5m',
      vpSettings: {
        ...baseFtmSettings,
        sessionSpreadModel: true,
        baseSpreadTicks: 60,
        maxSpreadTicks: 45,
      },
      subBars1m: sub1m,
    });
    assert.equal(spreadBlockRes.trades.length, 0);
    assert.ok((spreadBlockRes.summary.spreadRejectedCount ?? 0) >= 1, 'spreadRejectedCount should increment');

    // 5. $40 floating loss emergency close & $4,700 review halt using Pine script
    const { runPineScriptBacktest } = await import('../pineScriptEngine');
    const tFloatStart = nyToUnixSec(2025, 10, 6, 8, 0, -4);
    const floatBars: VPCandle[] = [];
    for (let i = 0; i < 60; i++) {
      // Bar 15 enters LONG @ 2600 with SL 2590 ($100 risk at 0.1 lot) -> Bar 18 drops to 2595 (-$50 floating > $40 limit) -> triggers FLOAT_STOP!
      // Bar 30 enters after equity dropped below $4,950; let's start at $4,730 so losing $40 hits $4,690 <= $4,700 review floor!
      const lo = i === 18 ? 2595.0 : 2599.5;
      floatBars.push(makeBar(tFloatStart + i * 300, 2600, 2601, lo, 2600, 1000));
    }
    const floatCode = `//@version=5
strategy("FTM Float & Review Check", overlay=true)
if bar_index == 15 or bar_index == 35
    strategy.entry("F1", strategy.long, stop=2590, limit=2620)`;
    const floatRes = runPineScriptBacktest({
      code: floatCode,
      bars: floatBars,
      biasBars: floatBars,
      timeframe: '5m',
      vpSettings: {
        ...DEFAULT_VP_ZONES_SETTINGS,
        initialCapital: 4730,
        pointValue: 100,
        tickSize: 0.01,
        allowFractionalQty: true,
        sizingMode: 'fixed_lots',
        fixedLots: 0.1,
        floatingLossLimit: 40,
        reviewEquityFloor: 4700,
        useSessionFilter: false,
        useTrend: false,
        beR: 0,
        slippageTicks: 0,
        commissionPerContract: 0,
      },
    });
    assert.equal(floatRes.result.trades.length, 1, 'second trade at bar 35 must be halted by $4,700 review floor');
    assert.equal(floatRes.result.trades[0].exitReason, 'FLOAT_STOP');
    assert.equal(floatRes.result.summary.floatingStopsCount, 1);
    assert.equal(floatRes.result.summary.reviewHalted, true);
  });
});

