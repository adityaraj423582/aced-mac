import type { VendorId } from './vendors';

/** What one request used, in tokens at the full price. */
export interface Usage {
  input: number;
  output: number;
  /** What the company itself says it cost. */
  dollars?: number;
}

/** A request that was paid for: which model, and what it used. */
export interface ModelUse extends Usage {
  vendor: VendorId;
  model: string;
  /** The company did not say, or the reply was cut short: a careful guess. */
  estimated: boolean;
}

/**
 * Dollars for a million tokens in and out, as the companies published them on 2026-12-26. Where a
 * price depends on the hour or is about to rise, the higher one stands here: this is what the daily
 * spending limit counts with, and it must never count too little.
 */
const PRICES: Array<[RegExp, number, number]> = [
  // Claude
  [/claude-(fable|mythos)-5[.-]2/, 8, 40],
  [/claude-(fable|mythos)/, 10, 50],
  [/claude-opus-5[.-][5-9]/, 4, 20],
  [/claude-opus/, 5, 25],
  [/claude-sonnet-5/, 2, 10],
  [/claude-sonnet/, 3, 15],
  [/claude-haiku-5/, 0.1, 0.5],
  [/claude-haiku/, 1, 5],
  // ChatGPT
  [/gpt-6\.[1-9]-astra/, 8, 40],
  [/gpt-[6-9][\d.]*-astra/, 10, 50],
  [/gpt-[6-9][\d.]*-sol/, 2, 10],
  [/gpt-[6-9][\d.]*-terra/, 1, 5],
  [/gpt-[6-9][\d.]*-luna/, 0.1, 0.5],
  [/gpt-5\.6-terra/, 2, 12],
  [/gpt-5\.6-luna/, 0.2, 1.2],
  [/gpt-5\.4-mini/, 0.75, 4.5],
  [/gpt-5\.4-nano/, 0.2, 1.25],
  [/gpt-5/, 5, 30],
  [/gpt-4\.1-mini/, 0.4, 1.6],
  [/gpt-4\.1/, 2, 8],
  [/gpt-4o-mini/, 0.15, 0.6],
  [/gpt-4o/, 2.5, 10],
  // Gemini
  [/gemini-[\d.]+-carbon/, 4, 20],
  [/gemini-[\d.]+-neon/, 3, 15],
  [/gemini-([\d.]+-)?(hydrogen|helium)/, 1.5, 7.5],
  [/gemini-.*lite/, 0.3, 2.5],
  [/gemini-.*flash/, 1.5, 7.5],
  [/gemini-.*pro/, 4, 18],
  // The open models, on Groq and elsewhere
  [/gpt-oss-120b/i, 0.33, 0.71],
  [/gpt-oss-20b/i, 0.17, 0.36],
  [/qwen/i, 0.8, 4],
  // Grok
  [/grok-4\.[5-9]/, 4, 12],
  [/grok-4/, 1.25, 2.5],
  // DeepSeek
  [/deepseek-.*pro/, 1.32, 3.96],
  [/deepseek/, 0.3, 1.2],
];
/** A model nobody has written down here counts as the dearest there is. */
const DEAREST: [number, number] = [10, 50];

interface Price {
  input: number;
  output: number;
}
/** Prices that a company gives with its list of models, which go before the ones above. */
const stated = new Map<string, Price>();
export function statePrice(vendor: VendorId, model: string, price: Price): void {
  if (price.input >= 0 && price.output >= 0) stated.set(`${vendor}|${model}`, price);
}

function knownPrice(model: string, vendor?: VendorId): Price | undefined {
  const own = vendor && stated.get(`${vendor}|${model}`);
  if (own) return own;
  const row = PRICES.find(([name]) => name.test(model));
  return row && { input: row[1], output: row[2] };
}

export const priceOf = (model: string, vendor?: VendorId): Price =>
  knownPrice(model, vendor) ?? { input: DEAREST[0], output: DEAREST[1] };

/** An ordinary spoken answer: the question with its instructions, then some thought and a few points. */
const ONE_ANSWER: Usage = { input: 2_400, output: 700 };

/** About what one answer costs with a model, in dollars. Null: nobody has said its price. */
export function answerPrice(model: string, vendor?: VendorId): number | null {
  if (!knownPrice(model, vendor)) return null;
  return Number((costMicro({ model, vendor, ...ONE_ANSWER }) / 1e6).toPrecision(1));
}

/** What a use cost in millionths of a dollar, which is what a token costs at a dollar a million. */
export function costMicro(use: { model: string; vendor?: VendorId } & Usage): number {
  if (use.dollars !== undefined) return Math.ceil(use.dollars * 1e6);
  const price = priceOf(use.model, use.vendor);
  return Math.ceil(use.input * price.input + use.output * price.output);
}
