/** Wire shape published by the host's Binance ticker channel. */
export interface BitcoinQuote {
  readonly symbol: string;
  readonly price: number;
  readonly changePercent: number;
  readonly high: number;
  readonly low: number;
  readonly quoteVolume: number;
  readonly eventTime: number;
}

const finiteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function isBitcoinQuote(value: unknown): value is BitcoinQuote {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const q = value as { readonly [key: string]: unknown };
  return typeof q.symbol === 'string' && q.symbol.length > 0
    && finiteNumber(q.price) && q.price > 0
    && finiteNumber(q.changePercent)
    && finiteNumber(q.high) && q.high > 0
    && finiteNumber(q.low) && q.low > 0
    && finiteNumber(q.quoteVolume) && q.quoteVolume >= 0
    && finiteNumber(q.eventTime) && q.eventTime > 0;
}
