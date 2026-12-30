/**
 * Expert notes attached to an answer only when the question is about that topic AND the user is
 * interviewing in that field.
 *
 * Measured need: the answer model is fast but unreliable on specialist trading knowledge. It
 * priced a perpetual with "time to expiry", described loss-versus-rebalancing as an inventory
 * trade-off, and said to raise the bid after being hit on it. Longer reasoning doubled the delay
 * and fixed none of these. A short correct note does. Outside trading the same words mean other
 * things ("memory leak", "outage", "regime"), so the role has to say it is that kind of interview.
 */
const FIELD =
  /\b(quant\w*|trad(er|ers|ing)|market.?mak\w*|crypto\w*|defi|derivativ\w*|hedge fund|treasury|financial engineer\w*)\b/i;

interface Note {
  match: RegExp;
  note: string;
}

const NOTES: Note[] = [
  {
    match:
      /\b(leak\w*|look.?ahead|cross.?validat\w*|k.?fold|walk.?forward|purg\w*|embargo\w*|train.{0,12}test split)\b/i,
    note:
      'VALIDATION: ordinary k-fold leaks because labels overlap in time and samples are autocorrelated. Purge ' +
      'training samples whose label window overlaps the test, embargo after it, split by time, keep one ' +
      'untouched final period. Walk-forward is the honest track record; purged CV compares models ' +
      'efficiently. Other leaks: scaling or selecting features on all data, revised or late timestamps, ' +
      'exchange time versus receive time, survivorship, tuning on the test.',
  },
  {
    match:
      /\b(signal.to.noise|low signal|noisy|R.?squared|information coefficient|\bIC\b|predictive power|weak signals?|regulari[sz]\w*|overfit\w*.{0,30}(net|model))\b/i,
    note:
      'LOW SIGNAL-TO-NOISE: out-of-sample R squared well under 1% can be valuable at short horizons with enough ' +
      'independent bets: information ratio is about IC x sqrt(breadth). Scale targets by volatility, use ' +
      'robust loss, strong shrinkage, few well-motivated features, seed and window ensembles, time-decayed ' +
      'weights. Judge by stable rank IC by day and asset and P&L after costs, not training loss.',
  },
  {
    match:
      /\b(order ?book|LOB|level.?2|microstructure|tick data|high.?frequency data)\b.{0,120}\b(model\w*|featur\w*|predict\w*|forecast\w*|deep|learn\w*|neural|network|transformer|architect\w*|signal\w*)|\b(featur\w*|model\w*|predict\w*|forecast\w*|neural|deep learning|transformer)\b.{0,120}\b(order ?book|LOB|tick data|high.?frequency|microstructure|short.?horizon)/i,
    note:
      'ORDER-BOOK ML: features are order-flow imbalance, queue imbalance, microprice gap, signed trade flow, ' +
      'spread, cancels, cross-venue and perp-spot lead-lag, all relative to mid in ticks or volatility units, ' +
      'in event time as well as clock time. Target: mid or microprice move at several horizons, scaled by ' +
      'volatility, compared with cost. Baselines first: ridge, then boosted trees; then CNN plus LSTM ' +
      '(DeepLOB style), TCN, state-space or small causal transformer. Accuracy on mid moves is not P&L: fills are ' +
      'selected adversely, so evaluate conditional on being filled.',
  },
  {
    match:
      /\b(non.?stationar\w*|regime\w*|concept drift|drift\w*|retrain\w*|online learning|adapt\w* (to|model)|model decay|degrad\w*)\b/i,
    note:
      'NON-STATIONARITY: make inputs relative and volatility-scaled, weight recent data, retrain on rolling windows, ' +
      'adapt only the last layer or an intercept online with a slow rate. Monitor input drift, calibration, live IC ' +
      'versus expected band, markouts. Champion-challenger in shadow; cut size automatically when live IC ' +
      'leaves its band. Too-fast adaptation fits noise; too slow misses structural breaks such as fee changes.',
  },
  {
    match:
      /\b(inference|serving|latency.{0,30}model|model.{0,30}latency|quanti[sz]ation|distill\w*|deploy\w*.{0,30}(model|network)|(model|network).{0,40}(production|live|deploy\w*)|CUDA|GPU|FPGA|ONNX|TensorRT)\b/i,
    note:
      'LIVE INFERENCE: budget the whole path, feed to features to model to order, and optimise p99 not the mean. ' +
      'Incremental features, batch size one, no allocation on the hot path, distil or quantise, compile to C++; ' +
      'CPU often beats GPU for small models because of transfer cost. Safety: staleness and NaN checks, clamp ' +
      'outputs, bound the quote shift, fall back to a simple model, kill switch. Same feature code in ' +
      'research and live, with deterministic replay to prove no train-serve skew.',
  },
  {
    match: /\b(reinforcement learning|\bRL\b|q.?learning|policy gradient|bandit\w*)\b/i,
    note:
      'RL FOR TRADING: attractive because quoting is sequential with inventory, but hard because the simulator must ' +
      "get fills, queue and others' reactions right, rewards are noisy and exploration costs money. Practical: " +
      'supervised alpha plus an analytic inventory controller, with bandits or offline RL tuning a few bounded ' +
      'parameters; reward is P&L minus inventory penalty; validate with off-policy evaluation and tiny pilots.',
  },
  {
    match:
      /\b(gradient boost\w*|boosted trees?|xgboost|lightgbm|random forests?)\b|\b(deep learning|neural net\w*|transformers?|LSTMs?)\b.{0,60}\b(versus|vs\.?|or|over|instead|compare\w*|when)\b|\bwhen (not|would you not)\b.{0,40}\b(deep|neural)/i,
    note:
      'MODEL CHOICE: linear for strong priors, tiny signal, microsecond budget and easy monitoring; boosted trees for ' +
      'tabular interactions with moderate data; deep nets when raw sequences, many assets and cross-learning give ' +
      'enough data. Transformer attention is quadratic in length and needs causal masking; state-space and TCN models ' +
      'are cheaper on long streams. Pick by out-of-sample P&L after costs and latency; stacking a net on a linear ' +
      "model's residual is a safe path.",
  },
  {
    match:
      /\b(alpha|forecast|signal|prediction)s?\b.{0,60}\b(quot\w*|trad(e|ing)|execution|monetis\w*|moneti[sz]\w*|position|P&L|pnl|capacity|decay|turnover|horizon)\b/i,
    note:
      'FROM FORECAST TO P&L: shift the reservation price by the alpha at the holding horizon, then inventory skew, then ' +
      'spread for adverse selection and fees; take only when alpha exceeds crossing cost. Measure the decay curve, ' +
      'turnover, capacity and correlation with existing signals; value is the marginal contribution. Check markouts ' +
      'of filled quotes, because good forecasts pulled too late become adverse fills.',
  },
  {
    match:
      /\b(MLOps|ML infrastructure|ML pipeline|feature store|experiment track\w*|reproducib\w*|train.?serve|data pipeline|tick pipeline|data quality)\b/i,
    note:
      'ML INFRASTRUCTURE: raw immutable capture with exchange and receive timestamps, sequence-gap and book-crossing ' +
      'checks, point-in-time features, one feature library for research and live, versioned data, code, config ' +
      'and model in a registry, tracked experiments with the trial count, deterministic replay, staged rollout ' +
      '(shadow, tiny size, scale) with automatic rollback.',
  },
  {
    match:
      /\bperp(s|etual\w*)?\b|\bfunding (rate|payment|risk|arb\w*)|\bcash.and.carry\b|\bbasis trade\b/i,
    note:
      'PERPETUALS: no expiry, so NEVER say time to expiry. Funding anchors price to the index: when the ' +
      'perp trades above the index, longs pay shorts (clamped average premium plus an interest term). ' +
      'Fair value = index + expected basis; the sustainable premium is about carry divided by how ' +
      "strongly funding pulls. Linear perp is delta one, no vega: hedge with spot, another venue's perp " +
      'or dated futures. Inverse (coin-margined) perps are convex in price. Long spot plus short perp ' +
      'earns positive funding; risks are funding flipping, basis blow-out, margin and liquidation on one ' +
      'leg, index composition, auto-deleveraging and venue credit.',
  },
  {
    match:
      /\b(bids?|offers?|asks?|quotes?)\b.{0,40}\b(hit|lifted|taken|run over)|\b(hit|lifted)\b.{0,30}\b(bid|offer|ask|times)|\binventory (risk|skew|management)|\bskew\w* (your|the|my) quot|\badverse selection\b|\btoxic\w*/i,
    note:
      'INVENTORY AND ADVERSE SELECTION: bid hit = I BOUGHT and am getting long. Skew BOTH quotes DOWN: lower ' +
      'bid AND lower ask, smaller bid size; never leave the ask unchanged, never raise the bid. Ask lifted is the mirror: ' +
      'I am short, skew both UP. Then ask if the flow is informed using markouts, who is trading and ' +
      'other venues. Informed: move fair value and hedge fast. Uninformed: fair value stays, only skew. ' +
      'Widening alone does not reduce a position; it also discourages the trades that would.',
  },
  {
    match:
      /\bloss.?(versus|vs\.?|against).?rebalancing\b|\bLVR\b|\blever\b.{0,20}\brebalanc|\bimpermanent loss\b|\bAMMs?\b|\bautomated market maker|\buniswap\b|\bliquidity (pool|provider)/i,
    note:
      'AMM / LVR: loss-versus-rebalancing is what an AMM LP loses to arbitrageurs trading against the stale ' +
      'pool price, measured against a portfolio making the same trades at the market price. Constant ' +
      'product: sigma squared over 8 times pool value per unit time (5% daily vol is about 3 bp a day). ' +
      'It only accumulates; impermanent loss compares with holding and depends only on end points: ' +
      '2 sqrt(r)/(1+r) - 1, so a 2x move is -5.7% and 4x is -20%. Delta-hedged LP profit = fees - LVR. ' +
      'Concentrating liquidity scales both. Mitigate with dynamic fees, faster blocks, auctioning the ' +
      'arbitrage, oracle quoting, or pulling around volatility.',
  },
  {
    match:
      /\bavellaneda\b|\bstoikov\b|\boptimal (market making|quot\w*)|\breservation price\b|\bmarket.?making model/i,
    note:
      'AVELLANEDA-STOIKOV: reservation price = mid - q gamma sigma squared (T - t); total optimal spread = ' +
      'gamma sigma squared (T - t) + (2/gamma) ln(1 + gamma/k). q inventory, gamma risk aversion, k decay ' +
      'of fill intensity. Limits: driftless Brownian mid, no adverse selection, exponential fills, no ' +
      'queue or ticks, finite horizon. For 24/7 use the stationary Gueant-Lehalle-Fernandez-Tapia form, add ' +
      'alpha to the mid and markout-based toxicity to the spread.',
  },
  {
    match: /\bglosten\b|\bmilgrom\b|\bkyle\b|\binformed (trad\w*|flow)|\basymmetric information\b/i,
    note:
      'INFORMATION MODELS: Glosten-Milgrom sets bid = E[value given a sell], ask = E[value given a buy], so the ' +
      'spread exists with zero inventory cost. Value 0 or 100 at even odds with informed share mu: bid ' +
      '50(1-mu), ask 50(1+mu), spread 100 mu. Kyle: price impact lambda = sigma_v / (2 sigma_u), informed ' +
      'demand beta = sigma_u / sigma_v, half the information revealed in one period.',
  },
  {
    match:
      /\bmarkouts?\b|\brealis?z?ed spread\b|\bflow (quality|toxicity)|\bclient (tier|segment)|\binternalis?z?/i,
    note:
      'MARKOUTS: for my buy, mid at t+tau minus trade price (sign flipped for a sell), by client, venue, size, ' +
      'regime. Half-spread earned minus adverse move = realised spread. Toxic flow has a markout that ' +
      'falls fast through zero net of fees. Act with tiered pricing, width, size, speed of hedging; ' +
      'internalise flow whose markout stays positive. Beware overlapping-sample error bars, and markouts ' +
      'that only reflect my own hedging impact.',
  },
  {
    match:
      /\bmake (me )?a market\b|\btwo.?way (price|market)|\bdice\b|\bdie\b.{0,40}\b(roll|shows)|\bexpected value of (the|a) (game|roll)/i,
    note:
      'MARKET GAMES: one die mean 3.5 sd 1.71; two dice 7, sd 2.42; three dice 10.5, sd 2.96. Three dice: open ' +
      '9.5 at 11.5; after a first 6, fair is 13, quote 12 at 14; width shrinks as information arrives. If ' +
      'several stages are asked, quote EVERY stage. Optimal stopping on a die: 1 roll 3.5, 2 rolls 4.25 ' +
      '(keep 4+), 3 rolls 14/3 = 4.67 (first roll keep 5+, second keep 4+). Bid, ask and size in the first point.',
  },
  {
    match:
      /\bprediction market|\bevent contract|\bpolymarket\b|\bkalshi\b|\bbinary (option|contract|market)/i,
    note:
      'PREDICTION MARKETS: price is a probability in 0 to 1, per-contract variance p(1-p), Yes + No should be 1 ' +
      'after fees, and related events must be consistent. Risk is jump information, not diffusion, with no ' +
      'continuous hedge, so size by worst-case loss and correlation across events, widen or pull around news, ' +
      'fade size near resolution. Also capital lock-up, resolution and oracle disputes, and insider flow.',
  },
  {
    match:
      /\b(venue|exchange|feed|connection|socket|gateway)\b.{0,50}\b(stall\w*|drop\w*|disconnect\w*|down|outage|stale|fail\w*|dies)|\breconcil\w*|\boutage\b/i,
    note:
      'VENUE FAILURE: treat the feed as stale by age and sequence gap, stop quoting it, cancel-all through an ' +
      'independent path or cancel-on-disconnect. Mark open orders unknown and assume worst-case fills in risk. ' +
      'Hedge elsewhere within limits. On reconnect take snapshot plus deltas, query orders, fills and ' +
      'balances, reconcile against my own ledger with idempotent order ids, resume small.',
  },
  {
    match:
      /\b(election|political|geopolitic\w*|referendum|central bank|rate decision|non.?farm|payrolls|CPI|FOMC|scheduled event|news (event|release)|announcement)\b/i,
    note:
      'EVENT RISK: WIDEN spreads, CUT size, LOWER inventory limits and flatten before the event, the opposite of a ' +
      'calm market. Event risk is jump risk: implied vol concentrates in the tenor that spans it, skew moves ' +
      'to the feared side, depth thins, correlations jump. Keep quoting only at a price that pays for the ' +
      'jump, slow automatic hedging in gaps, then tighten in steps as depth returns.',
  },
  {
    match:
      /\b(losing money|drawdown|stopped working|underperform\w*|alpha decay|strateg\w+ .{0,30}(fail\w*|losing|lost|decay\w*))\b/i,
    note:
      'STRATEGY IN DRAWDOWN: cut SIZE to the pre-agreed level at once, do not switch off blindly. Attribute P&L into ' +
      'spread, alpha, inventory, fees, funding, execution. Compare with the drawdown its own Sharpe implies, ' +
      'check data, fills, latency, fee tier, competitors, regime and capacity. Within expected range: keep it ' +
      'small with a dated review. Edge gone: stop. Never refit parameters to the losing window.',
  },
  {
    match:
      /\b(number of|how many)\b.{0,60}\b(building|city|country|london|world|room|people|windows|piano|taxis|petrol)\b|\bfermi\b|\bback of the envelope\b/i,
    note:
      'ESTIMATION MARKET: state the factors out loud (never claim to have counted or seen anything), give a point ' +
      'estimate, then a market wide enough for real uncertainty, typically 30-50% of the estimate, in small ' +
      'size, and wider still if the other side may know the answer.',
  },
  {
    match:
      /\b(flash crash|crash|kill switch\w*|incident|3 ?am|off.?hours|black swan|depeg\w*|liquidation cascade|tail (risk|event))\b/i,
    note:
      'STRESS: pre-agreed triggers, not debate: widen, cut size, cap net and gross, stop one-sided quoting, then ' +
      'kill. Re-enter small when feeds, hedges and collateral are verified. Watch liquidations, ' +
      'auto-deleveraging, borrow recalls, trapped collateral and withdrawals. Stablecoin depeg: quote the ' +
      'stablecoin as its own asset, never assume one dollar; re-mark collateral and cross-quoted books.',
  },
  {
    match:
      /\boverfit\w*|\bbacktest\w*|\bout.of.sample\b|\bmultiple testing\b|\bdata snooping\b|\bsharpe\b/i,
    note:
      'EVIDENCE: Sharpe standard error is about sqrt((1 + SR^2/2)/T); the best of N useless trials is about ' +
      'sqrt(2 ln N) standard errors, so deflate for trials. Use purged and embargoed or walk-forward tests, ' +
      'point-in-time data, fees and funding. Market-making backtests fail on fills: model queue, latency, own ' +
      'impact and adverse fills, then reconcile live fills with the simulator in a small pilot.',
  },
  {
    match:
      /\bqueue (position|priority|value)|\btick size\b|\bmaker rebate|\bmicro.?price\b|\blead.?lag\b|\bfair (value|price)\b|\bfragment\w*/i,
    note:
      'FAIR VALUE AND QUEUE: microprice = (ask x bid size + bid x ask size)/(bid size + ask size), leaning towards ' +
      'the thinner side. Across venues weight by information share, adjusting for fees, latency, quote ' +
      'currency and stale books; estimate lead-lag on asynchronous ticks (Hayashi-Yoshida). Large tick: queue ' +
      'position carries the edge and cancel/replace forfeits it; back of queue fills are the most adverse.',
  },
  {
    match:
      /\b(implied|realis?z?ed) vol\w*|\bvol(atility)? (surface|smile|skew|smirk)|\bgamma\b|\bvega\b|\bstraddle\b|\bdelta.?hedg\w*|\boptions? (book|desk|market mak\w*|pricing)|\bblack.?scholes\b/i,
    note:
      'OPTIONS: delta-hedged P&L per step is about 0.5 gamma S^2 (realised var - implied var) dt. Long gamma pays ' +
      'theta. ATM call about 0.4 S sigma sqrt(T), straddle about 0.8. Crypto: vol of vol, jumps, weekend ' +
      'effects, inverse contracts, discrete strikes, forward set by perp and futures basis. Quote an ' +
      'arbitrage-free surface (no calendar or butterfly arbitrage), manage vega by tenor, skew and wings apart.',
  },
  {
    match:
      /\bMEV\b|\bsandwich\w*|\bCEX.{0,5}DEX\b|\bon.?chain\b|\bre.?orgs?\b|\bgas (cost|price|fee)|\bblock builder/i,
    note:
      'ON-CHAIN: CEX-DEX arbitrage is worth doing when the gap beats pool fee, gas, builder tip and hedge cost, ' +
      'times inclusion probability. Most of the edge is bid away to builders. Risks: failed or late inclusion, ' +
      'reorgs and finality, unhedged leg, smart-contract and bridge risk, stuck nonces. Private order flow ' +
      'reduces sandwiching; simulate the bundle against pending state before sending.',
  },
  {
    match:
      /\balmgren\b|\bmarket impact\b|\bTCA\b|\btransaction cost|\bTWAP\b|\bVWAP\b|\bimplementation shortfall\b|\boptimal execution\b/i,
    note:
      'EXECUTION: Almgren-Chriss trades impact against variance; urgency kappa is sqrt(risk aversion x sigma^2 / ' +
      'temporary impact), trajectory is sinh, risk-neutral gives TWAP. Empirical impact is about Y sigma ' +
      'sqrt(Q/V), concave, then decays. Measure versus arrival price, split spread, timing and impact, and ' +
      'control for alpha and selection.',
  },
  {
    match:
      /\bkelly\b|\b(capital|risk) allocation\b|\ballocate (capital|risk)|\bposition siz\w*|\brisk limits?\b|\bhow (do|would) you (set|size) (risk|limits|positions)/i,
    note:
      'ALLOCATION: Kelly fraction is edge over odds, or mu/sigma^2 when Gaussian; use a fraction because the edge is ' +
      'estimated. Give capital by marginal contribution: net P&L per unit of stress loss, capacity, decay, ' +
      'correlation in stress, and collateral used by venue. Limits per strategy, venue, asset and factor, with ' +
      'stop rules agreed beforehand, separating bad luck from a broken edge by attribution.',
  },
  {
    match:
      /\b(FX|foreign exchange|eFX)\b.{0,80}\bcrypto|\bcrypto\b.{0,80}\b(FX|foreign exchange|eFX)\b|\blast look\b|\bfrom (a )?bank\b.{0,40}\bcrypto/i,
    note:
      'FX VERSUS CRYPTO: same problem of streaming prices, fragmentation, internalisation, skew and toxicity. FX ' +
      'is bilateral credit, last look, disclosed clients, primary venues as reference, weekends off. Crypto is ' +
      'anonymous central books, pre-funded margin, 24/7, retail and liquidation flow, perps as the main ' +
      'price-discovery instrument, exchange credit and custody as first-order risks, plus on-chain execution.',
  },
];

/** Up to three expert notes for this question in this role, or an empty string. */
export function expertNotes(turn: string, role: string): string {
  if (!FIELD.test(role)) return '';
  const hits = NOTES.filter((entry) => entry.match.test(turn))
    .slice(0, 3)
    .map((entry) => entry.note);
  if (hits.length === 0) return '';
  return (
    'EXPERT NOTES (correct reference knowledge for this question. Use only what answers it, in my own ' +
    'spoken words, never contradict it, never present it as my history):\n- ' +
    hits.join('\n- ')
  );
}
