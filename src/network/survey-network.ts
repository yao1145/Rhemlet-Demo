import type { NetworkConfig } from '@rhemlet/engine/runtime';
import { httpSubmit, sseStream } from '@rhemlet/engine/runtime/browser';
import { isSurveyAnswer, isSurveyCounts, SURVEY_ANSWERS_PATH, SURVEY_PARTICIPANT_HEADER, SURVEY_RESULTS_PATH } from './survey-contract';

let network: NetworkConfig | undefined;

/** Dev-only local service scoped to the Playground survey example. */
export function getSurveyNetwork(): NetworkConfig | undefined {
  if (!import.meta.env.DEV) return undefined;
  return network ??= {
    channels: {
      answers: { submit: httpSubmit({
        endpoint: SURVEY_ANSWERS_PATH,
        validate: isSurveyAnswer,
        headers: { [SURVEY_PARTICIPANT_HEADER]: crypto.randomUUID().replaceAll('-', '') },
      }) },
      results: { subscribe: sseStream({ endpoint: SURVEY_RESULTS_PATH, validate: isSurveyCounts }) },
    },
  };
}
