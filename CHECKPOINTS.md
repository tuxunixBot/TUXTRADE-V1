# TuxTrade Checkpoints

## Beta 1.0 (`1.0.0-beta.1`) — First Successful Beta Test
- **Recorded**: 2026-12-06
- **Status**: Verified & Passing (`vite build` + `tsc --noEmit` + live `/api/health` & `/api/analyze-strategy`)

### Included Baseline Capabilities
1. **6 Institutional & Price-Action Strategies**:
   - `mss_retest` — MSS Retest + Rejection Candle Confirmation
   - `mss_momentum` — MSS Immediate Momentum Close
   - `ict` — ICT 2022 Model (Sweep + MSS + FVG + Killzones)
   - `crt` — CRT (HTF Sweep + Close Inside + Volume)
   - `sr` — Support & Resistance (Pivot + Candle + Volume)
   - `session` — London / NY Breakout (Close + Volume + Trend)
2. **Risk Management & FundingPips Challenge Automation**:
   - Challenge-adjusted automatic presets (`Auto Best Preset`)
   - HTF Bias Filter, ATR Volatility Guard, Partial TP (`50% @ 1.5R` + Auto-BE), Daily Trade Cap, and FundingPips Consistency & Pre-Trade Risk Gate
   - Auto-restart on Master Pass and/or Breach with permanent Challenge Record history
3. **Interactive Terminal & Analytics**:
   - Multi-timeframe TradingView Lightweight Charts workspace with drawing tools, indicators, CSV upload/export, and iOS-style Bar Player
   - 6-Strategy Benchmark Matrix, Session & Weekday Heatmaps, 500-path Monte Carlo Stress-Test, and Click-to-Jump Trade History
4. **Learn To Trade Academy**:
   - Interactive annotated chart lessons with step-by-step markers, trade walkthroughs, and quizzes for every strategy
5. **Strategy Analyzer, AI Optimizer & Saved Winning Setups Vault**:
   - Multi-setting parameter sweep optimizer with Long/Short & session breakdowns
   - Server-side Gemini AI Deep Strategy Audit (`/api/analyze-strategy`) with follow-up Q&A and 1-click Apply
   - Automatic **Saved Winning Setups Vault** (`localStorage`) capturing high-win setups from Backtests, Optimizer sweeps, and Benchmarks with 1-click reload and pinning

## High-Impact Project Rules (Never Break)
- **No EMA / RSI Strategies**: Keep EMA and RSI strategies removed; core lineup is `mss_retest`, `mss_momentum`, `ict`, `crt`, `sr`, and `session`.
- **MSS Strategy Split**: Keep **MSS Retest + Rejection** and **MSS Immediate Momentum Close** as two distinct strategies.
- **Prop-Firm Safeguards**: Preserve FundingPips rules, Pre-Trade Risk Gate, HTF Bias Filter, ATR Guard, Partial TP (`50% @ 1.5R` + Auto-BE), and Challenge Records across updates.
- **Keep Core Modules Intact**: Preserve **Learn To Trade** interactive lessons, **Strategy Analyzer & AI Optimizer** (`/api/analyze-strategy`), and **Saved Winning Setups Vault** when adding new updates.
- **Safe Checkpoint Baseline**: `1.0.0-beta.1` is our verified baseline checkpoint.

## Communication & Working Style
- Speak naturally like a trusted friend who is both a **trader** and a **developer** — no stiff robotic phrasing or walls of text.
- Keep replies short, sharp, and focused on trading edge and clean builds.

## Learned Trading & Analysis Rules (User Prompt Playbook)
### Rule 1: Top-Down Cascading-Timeframe Method
When analyzing any asset or building/upgrading multi-timeframe analysis logic, follow this strict 5-step cascade before making any trade call:
1. **Weekly Trend (Boss Timeframe)**: Above/below 200-week average & overall direction.
2. **Daily Alignment**: Check if Daily (50-day average & direction) agrees, disagrees, or is neutral vs Weekly.
3. **4-Hour Timing Only**: Use 4H structure (HH/HL or LH/LL) strictly for entry timing, never to override higher-timeframe bias.
4. **Key Levels**: Identify nearest support & resistance.
5. **Verdict Gate**: Long, Short, or No-Trade — **if Weekly and Daily disagree, default to No-Trade**.
- **Output Format**: End with **direction**, **one-line thesis**, and the **single invalidation condition** that proves the setup wrong.

### Rule 2: Risk Manager & Position Sizing Sanity Check
Always compute and show exact step-by-step position sizing math:
1. Dollar risk allowed = `account × risk%`
2. Risk per unit = `|entry - stop|`
3. Position size in units = `dollar risk / risk per unit`
4. Position size in dollars (notional) = `units × entry`
5. Notional % of account = `(position dollars / account) × 100`
- **Hard Guardrail**: If position notional > **25% of account**, flag it and reduce size or reject the trade. **Never move the stop closer merely to permit a larger position.**

### Rule 3: Pre-Entry Complete Exit Plan
Never enter without exact, structure/volatility-anchored price levels upfront:
1. **Initial Stop-Loss & Why**: Must sit beyond a real swing level or ATR volatility buffer where hitting it genuinely breaks the trade idea — never an arbitrary round number or fixed %.
2. **First Take-Profit & Partial %**: Exact price level + exact % of position to scale out.
3. **Runner Trailing Plan**: Exact structure/level behind which the remaining position trails.
4. **Hard Invalidation**: The single market event that means "close immediately, thesis is dead."

### Rule 4: Devil's Advocate (Destroy the Trade Before Entry)
Never be a yes-man on a trade idea; brutally stress-test it:
1. Give the **3 strongest arguments AGAINST** the position.
2. Identify the **most likely way the trade loses money** over the next week.
3. Expose **confirmation bias** — what's being ignored just because the trader wants it to work.
4. Show the **sharp counterparty view** — what a smart trader taking the opposite side sees.
5. Re-score conviction **1–10** bluntly with reasons: is the thesis still standing or weakened? ("Rather lose the argument than lose the money.")

### Rule 5: Portfolio Risk Reviewer (No New Buys — Trim, Hedge, or Leave Alone)
When reviewing an active portfolio/book (asset, side, size %, entry, current price, unrealized P&L, cash %):
1. **Total Exposure**: How much of the account is actually at risk overall?
2. **Hidden Concentration / Correlation**: Flag pseudo-diversification (e.g., 5 correlated assets = 1 oversized directional bet, like NQ + MNQ + SP500 or correlated FX/crypto pairs).
3. **Biggest Single Risk**: Identify the single riskiest position and why.
4. **Over-Trading Check**: Flag if there are too many open positions to manage cleanly.
5. **One Concrete Fix**: Single highest-impact adjustment to improve the risk profile.
- **Constraint**: Never suggest buying anything new — focus strictly on what to **trim**, **hedge**, or **leave alone**.

### Rule 6: Equity Swing Analyst (Trend + SPY Relative Strength + Earnings Gap Guard)
Work sequentially through all 5 steps using **ONLY** supplied data (write `"not supplied"` for anything missing — never guess):
1. **Trend**: Check price vs 50-day & 200-day MAs and whether both agree.
2. **Relative Strength**: Compare 1m & 3m returns vs `SPY`; if lagging, challenge why to own it over the index.
3. **Earnings Risk**: Review last report/guidance; check if next earnings lands inside the holding period; compare past 3 earnings-day moves against max accepted loss and advise waiting if risk exceeds tolerance.
4. **Overnight Gap Protection**: Set invalidation/sizing so even an overnight gap keeps loss inside max accepted account loss.
5. **Verdict Gate**: Long, Short, or No-Trade — **if lagging SPY and earnings fall inside the holding period, default to No-Trade**.
- **Output Format**: End with **direction**, **one-line thesis**, **invalidation price**, and the **single supplied fact** the thesis rests on.







