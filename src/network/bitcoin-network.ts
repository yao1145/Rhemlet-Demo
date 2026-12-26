import type { NetworkConfig } from '@rhemlet/engine/runtime';
import { binanceTickerChannel } from '../../plugin/bitcoin/host/binance';

let network: NetworkConfig | undefined;

/** Grant Binance's public spot mirror channel to the Bitcoin questionnaire example. */
export const getBitcoinNetwork = (): NetworkConfig =>
  (network ??= { channels: { binance: { subscribe: binanceTickerChannel() } } });
