import { useEffect, useState } from 'react';
import { defineReactComponentPackage, type LocalComponentContext } from 'reactive-md/react';
import { bitcoin } from './manifests';
import { isBitcoinQuote, type BitcoinQuote } from './quote';

type FeedPhase = 'connecting' | 'open' | 'closed';
type StatusTone = 'open' | 'connecting' | 'closed' | 'paused' | 'unavailable';
interface BitcoinFeed { readonly supported: boolean; readonly quote: BitcoinQuote | null; readonly phase: FeedPhase; readonly problem: string | null; }

const labelOf = (ctx: LocalComponentContext): string =>
  typeof ctx.props.label === 'string' && ctx.props.label.trim() !== '' ? ctx.props.label.trim() : 'BTC/USDT';
const localeTag = (ctx: LocalComponentContext): string => (ctx.locale.locale === 'zh' ? 'zh-CN' : 'en-US');

function useBitcoinFeed(context: LocalComponentContext, channel: string): BitcoinFeed {
  const network = context.services.network;
  const supported = network !== undefined && channel !== '' && network.supports(channel, 'subscribe');
  const active = supported && context.visible && !context.disabled;
  const [state, setState] = useState<{ quote: BitcoinQuote | null; phase: FeedPhase; problem: string | null }>({
    quote: null, phase: 'connecting', problem: null,
  });

  useEffect(() => { setState({ quote: null, phase: 'connecting', problem: null }); }, [channel]);

  useEffect(() => {
    if (!active || network === undefined) return;
    return network.subscribe(channel, event => {
      if (event.type === 'status') {
        setState(s => ({ ...s, phase: event.state, problem: event.state === 'open' ? null : s.problem }));
      } else if (event.type === 'data') {
        if (isBitcoinQuote(event.value)) setState(s => ({ ...s, quote: event.value as unknown as BitcoinQuote, problem: null }));
      } else {
        setState(s => ({ ...s, problem: event.error.message }));
      }
    });
  }, [active, channel, network]);

  return { supported, ...state };
}

const statusTone = (feed: BitcoinFeed, ctx: LocalComponentContext): StatusTone =>
  !feed.supported ? 'unavailable'
    : !ctx.visible || ctx.disabled ? 'paused'
    : feed.phase === 'open' ? 'open' : feed.phase === 'closed' ? 'closed' : 'connecting';

const fmt = (value: number, tag: string, opts: Intl.NumberFormatOptions): string =>
  new Intl.NumberFormat(tag, opts).format(value);
const formatPrice = (v: number, tag: string) => fmt(v, tag, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatPercent = (v: number, tag: string) => `${fmt(v, tag, { signDisplay: 'always', minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const formatVolume = (v: number, tag: string) => fmt(v, tag, { notation: 'compact', maximumFractionDigits: 2 });

function BitcoinHead({ label, source, status, live }: { readonly label: string; readonly source: string; readonly status: string; readonly live?: boolean }) {
  return (
    <header className="rmd-bitcoin-head" data-rmd-part="head">
      <span className="rmd-bitcoin-badge" aria-hidden="true">₿</span>
      <span className="rmd-bitcoin-ident">
        <span className="rmd-bitcoin-pair">{label}</span>
        <span className="rmd-bitcoin-source">{source}</span>
      </span>
      <span className="rmd-bitcoin-status" data-rmd-part="status" role={live ? 'status' : undefined}>{status}</span>
    </header>
  );
}

function BitcoinStatic({ context }: { readonly context: LocalComponentContext }) {
  const t = context.locale.t;
  const label = labelOf(context);
  return (
    <div className="rmd-bitcoin rmd-bitcoin-static" data-rmd-component="bitcoin" data-status="static"
      role="group" aria-label={label} hidden={!context.visible || undefined}>
      <BitcoinHead label={label} source={t('Binance · Spot', 'Binance · 现货')} status={t('Static', '静态')} />
      <div className="rmd-bitcoin-price-row" data-rmd-part="price-row">
        <span className="rmd-bitcoin-price" data-rmd-part="price">—<span className="rmd-bitcoin-unit" aria-hidden="true">USDT</span></span>
      </div>
      <p className="rmd-bitcoin-note">{t('Live prices appear in interactive mode.', '实时价格在交互模式中显示。')}</p>
    </div>
  );
}

function BitcoinLive({ context }: { readonly context: LocalComponentContext }) {
  const t = context.locale.t;
  const label = labelOf(context);
  const tag = localeTag(context);
  const channel = typeof context.props.channel === 'string' ? context.props.channel.trim() : '';
  const feed = useBitcoinFeed(context, channel);
  const status = statusTone(feed, context);
  const { quote } = feed;
  const trend = quote === null || quote.changePercent === 0 ? 'flat' : quote.changePercent > 0 ? 'up' : 'down';
  const price = quote === null ? '—' : formatPrice(quote.price, tag);
  const change = quote === null ? null : formatPercent(quote.changePercent, tag);
  const eventTime = quote?.eventTime ?? null;
  const time = eventTime === null ? null : new Date(eventTime).toLocaleTimeString(tag, { hour12: false });
  const statusText: Record<StatusTone, string> = {
    open: t('Live', '实时'),
    connecting: feed.problem === null ? t('Connecting…', '连接中…') : t('Reconnecting…', '重连中…'),
    closed: t('Disconnected', '已断开'),
    paused: t('Paused', '已暂停'),
    unavailable: t('No live channel', '实时通道未启用'),
  };
  const stats = [
    [t('24h high', '24h 最高'), quote === null ? '—' : formatPrice(quote.high, tag)],
    [t('24h low', '24h 最低'), quote === null ? '—' : formatPrice(quote.low, tag)],
    [t('24h turnover', '24h 成交额'), quote === null ? '—' : formatVolume(quote.quoteVolume, tag)],
  ] as const;

  return (
    <div className="rmd-bitcoin" data-rmd-component="bitcoin" data-rmd-part="frame"
      data-status={status} data-trend={trend} data-has-quote={quote === null ? 'false' : 'true'}
      role="group" aria-label={label} aria-disabled={context.disabled || undefined}
      aria-busy={status === 'connecting' || undefined} hidden={!context.visible || undefined}>
      <BitcoinHead label={label} source={t('Binance · Spot', 'Binance · 现货')} status={statusText[status]} live />
      <div className="rmd-bitcoin-price-row" data-rmd-part="price-row">
        <output className="rmd-bitcoin-price" data-rmd-part="price" aria-label={quote === null ? label : `${label} ${price} USDT`}>
          {price}<span className="rmd-bitcoin-unit" aria-hidden="true">USDT</span>
        </output>
        {change !== null && (
          <span className="rmd-bitcoin-change" data-rmd-part="change">
            <span aria-hidden="true">{trend === 'up' ? '▲' : trend === 'down' ? '▼' : '·'}</span>{change}
          </span>
        )}
      </div>
      {status === 'unavailable' ? (
        <p className="rmd-bitcoin-note" data-rmd-part="note">{t('This page has not enabled a live quote channel.', '此页面未启用实时行情通道。')}</p>
      ) : feed.problem !== null && (
        <p className="rmd-bitcoin-note" data-rmd-part="note" data-tone="warning">{feed.problem}</p>
      )}
      <dl className="rmd-bitcoin-stats" data-rmd-part="stats">
        {stats.map(([dt, dd]) => <div key={dt}><dt>{dt}</dt><dd>{dd}</dd></div>)}
      </dl>
      <footer className="rmd-bitcoin-foot" data-rmd-part="foot">
        <span>
          {time === null || eventTime === null ? t('Waiting for the first tick…', '等待首条行情…')
            : <>{t('Updated', '更新')} <time dateTime={new Date(eventTime).toISOString()}>{time}</time></>}
        </span>
        <span>Binance · WebSocket</span>
      </footer>
    </div>
  );
}

export const Bitcoin = (context: LocalComponentContext) =>
  context.mode === 'static' ? <BitcoinStatic context={context} /> : <BitcoinLive context={context} />;

export default defineReactComponentPackage({ ...bitcoin, render: Bitcoin, renderStatic: ctx => <BitcoinStatic context={ctx} /> });
