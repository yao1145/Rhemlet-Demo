import type { ChannelValidator, Json, SubscribeAdapter, SubscribeAdapterContext } from '@rhemlet/engine/runtime';
import { isBitcoinQuote, type BitcoinQuote } from '../src/quote';

const TICKER_EVENT = '24hrTicker';
const DEFAULT_ENDPOINT = 'wss://data-stream.binance.vision/ws';
const INITIAL_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;
const CONNECT_TIMEOUT_MS = 15_000;

export interface BinanceTickerOptions {
  /** Lowercase or uppercase pair; defaults to `btcusdt`. */
  readonly symbol?: string;
  /** Market-data endpoint base; override for a regional mirror or a local test server. */
  readonly endpoint?: string;
}

function normalizeSymbol(value: string): string {
  const symbol = value.trim().toLowerCase();
  if (!/^[a-z0-9]{5,32}$/.test(symbol)) throw new TypeError('A Binance symbol must be 5–32 lowercase letters or digits.');
  return symbol;
}

function normalizeEndpoint(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') throw new TypeError('The Binance endpoint must use ws: or wss:.');
  return url.toString().replace(/\/$/, '');
}

function numberField(record: { readonly [key: string]: unknown }, key: string): number | null {
  const raw = record[key];
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Map one raw `24hrTicker` payload to the channel's public quote shape. */
export function parseBinanceTicker(raw: unknown, symbol: string): BitcoinQuote | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const record = raw as { readonly [key: string]: unknown };
  if (record.e !== TICKER_EVENT || typeof record.s !== 'string' || record.s.toUpperCase() !== symbol.toUpperCase()) return null;

  const [price, high, low, quoteVolume, eventTime, reportedPercent, open] =
    ['c', 'h', 'l', 'q', 'E', 'P', 'o'].map(key => numberField(record, key));
  const changePercent = reportedPercent ?? (open !== null && open > 0 && price !== null ? ((price - open) / open) * 100 : null);
  if (price === null || high === null || low === null || quoteVolume === null || eventTime === null || changePercent === null) return null;

  const quote: BitcoinQuote = { symbol: record.s, price, changePercent, high, low, quoteVolume, eventTime };
  return isBitcoinQuote(quote) ? quote : null;
}

const validate: ChannelValidator<Json> = value => isBitcoinQuote(value) ? true : 'Binance 行情消息格式无效。';
const retryDelay = (attempt: number) => Math.min(INITIAL_RETRY_MS * 2 ** Math.max(0, attempt - 1), MAX_RETRY_MS);

function openTickerStream(url: string, symbol: string, context: SubscribeAdapterContext): () => void {
  let socket: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  let attempts = 0, disposed = false, failureReported = false;

  const clear = (timer: ReturnType<typeof setTimeout> | null): null => { if (timer !== null) clearTimeout(timer); return null; };
  const reportFailure = () => {
    if (failureReported) return;
    failureReported = true;
    context.error({ code: 'transport', message: '与 Binance 的行情连接中断，正在重试。' });
  };
  const detach = (current: WebSocket) => {
    current.onopen = current.onmessage = current.onerror = current.onclose = null;
    try { current.close(); } catch { /* Socket may already be closed. */ }
  };
  const schedule = () => {
    if (disposed || context.signal.aborted) return;
    attempts += 1;
    context.status('connecting');
    retry = clear(retry);
    retry = setTimeout(connect, retryDelay(attempts));
  };
  const lost = (current: WebSocket) => {
    if (disposed || current !== socket) return;
    socket = null;
    connectTimer = clear(connectTimer);
    detach(current);
    if (!context.signal.aborted) { reportFailure(); schedule(); }
  };
  const connect = () => {
    retry = null;
    if (disposed || context.signal.aborted) return;
    context.status('connecting');
    let next: WebSocket;
    try { next = new WebSocket(url); } catch { reportFailure(); schedule(); return; }
    socket = next;
    connectTimer = clear(connectTimer);
    connectTimer = setTimeout(() => { if (!disposed && next === socket) lost(next); }, CONNECT_TIMEOUT_MS);

    next.onopen = () => {
      if (disposed || next !== socket) return;
      connectTimer = clear(connectTimer);
      attempts = 0;
      failureReported = false;
      context.status('open');
    };
    next.onmessage = event => {
      if (disposed || next !== socket || typeof event.data !== 'string') return;
      try {
        const quote = parseBinanceTicker(JSON.parse(event.data), symbol);
        if (quote !== null) context.data(quote);
      } catch { /* Ignore malformed frames. */ }
    };
    next.onerror = next.onclose = () => lost(next);
  };
  const release = () => {
    if (disposed) return;
    disposed = true;
    context.signal.removeEventListener('abort', release);
    retry = clear(retry);
    connectTimer = clear(connectTimer);
    if (socket !== null) { const current = socket; socket = null; detach(current); }
  };

  context.status('connecting');
  context.signal.addEventListener('abort', release, { once: true });
  connect();
  return release;
}

/** Host channel for `<bitcoin>`: endpoint, pair and reconnect policy stay in host code. */
export function binanceTickerChannel(options: BinanceTickerOptions = {}): SubscribeAdapter {
  const symbol = normalizeSymbol(options.symbol ?? 'btcusdt');
  const url = `${normalizeEndpoint(options.endpoint ?? DEFAULT_ENDPOINT)}/${symbol}@ticker`;
  return { validate, open: context => openTickerStream(url, symbol, context) };
}
