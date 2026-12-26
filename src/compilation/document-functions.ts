import type { LocalCompileOptions } from '@rhemlet/engine';
import {
  LOCAL_DOCUMENT_EXPRESSIONS_PROTOCOL_V2,
  negotiateLocalDocumentExpressions,
  type LocalDocumentExpressionContractV2,
} from '@rhemlet/engine/sdk';

export const DISCOUNT_FUNCTIONS_EXAMPLE = 'discount-functions';
let discount: LocalDocumentExpressionContractV2 | undefined;

/** Only this built-in example opts into the host-owned `discount` function. */
export const exampleDocumentFunctions = (exampleId: string | undefined) =>
  exampleId !== DISCOUNT_FUNCTIONS_EXAMPLE ? undefined : (discount ??= negotiateLocalDocumentExpressions({
    target: 'document',
    protocols: [LOCAL_DOCUMENT_EXPRESSIONS_PROTOCOL_V2],
    sdkRange: '^0.7.0',
    functions: [{
      name: 'discount', version: '1.0.0', result: 'number', dependencies: [],
      parameters: [{ name: 'price', kind: 'number' }, { name: 'rate', kind: 'number' }],
      body: 'price * (1 - rate / 100)',
    }],
  }));

/** Keep build and preview cache keys aligned on the declaration slot. */
export const exampleExpressionOptions = (
  declaration?: LocalDocumentExpressionContractV2,
): Pick<LocalCompileOptions, 'documentExpressionsV2'> => (declaration ? { documentExpressionsV2: declaration } : {});
