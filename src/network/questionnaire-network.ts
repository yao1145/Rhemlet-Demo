import type { NetworkConfig } from '@rhemlet/engine/runtime';
import { getBitcoinNetwork } from './bitcoin-network';
import { getSurveyNetwork } from './survey-network';

let network: NetworkConfig | undefined;

/** Combine Binance quotes with the dev-only local survey channels. */
export function getQuestionnaireNetwork(): NetworkConfig | undefined {
  const bitcoin = getBitcoinNetwork();
  const survey = getSurveyNetwork();
  return survey ? (network ??= { channels: { ...survey.channels, ...bitcoin.channels } }) : bitcoin;
}
