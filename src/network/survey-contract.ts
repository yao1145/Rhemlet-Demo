export const SURVEY_EXAMPLE_ID = 'network-questionnaire';
export const SURVEY_ANSWERS_PATH = '/__reactive-md/survey/answers';
export const SURVEY_RESULTS_PATH = '/__reactive-md/survey/results';
export const SURVEY_PARTICIPANT_HEADER = 'X-Survey-Participant';

export interface SurveyAnswer { readonly choice: 'yes' | 'no'; readonly comment: string; }
export interface SurveyCounts { readonly yes: number; readonly no: number; }

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

export function isSurveyAnswer(value: unknown): value is SurveyAnswer {
  if (!isRecord(value) || Object.keys(value).length !== 2) return false;
  return (value.choice === 'yes' || value.choice === 'no')
    && typeof value.comment === 'string' && value.comment.length <= 2000;
}

export const isSurveyCounts = (value: unknown): value is SurveyCounts =>
  isRecord(value) && isCount(value.yes) && isCount(value.no);
