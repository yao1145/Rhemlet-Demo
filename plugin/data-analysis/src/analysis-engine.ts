/**
 * Pure TypeScript math, statistical fitting, scientific series preparation,
 * and RFC 4180 CSV serialization module.
 *
 * Deliberately free of React and DOM dependencies so it runs identically in
 * Node tests, SSR, Workers, and browser bundles. Never emits NaN or Infinity.
 */
import type { LocalField, LocalScalar, LocalTable } from '@rhemlet/engine/sdk';

export type LinearFitStatus =
  | 'ok'
  | 'tooFewPairs'
  | 'constantX'
  | 'constantY'
  | 'zeroSlope'
  | 'missingColumn'
  | 'invalidColumnType'
  | 'overflow';

export interface SkippedRow {
  readonly index: number;
  readonly id: string;
  readonly reason: 'missingX' | 'missingY' | 'missingBoth' | 'nonFinite';
}

export interface LinearFitPoint {
  readonly index: number;
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly predicted: number | null;
  readonly residual: number | null;
}

export interface LinearFitResult {
  readonly ok: boolean;
  readonly invertible: boolean;
  readonly status: LinearFitStatus;
  readonly message: string | null;
  readonly n: number;
  readonly skipped: number;
  readonly slope: number | null;
  readonly intercept: number | null;
  readonly r2: number | null;
  readonly sse: number | null;
  readonly xMin: number | null;
  readonly xMax: number | null;
  readonly xBar: number | null;
  readonly yBar: number | null;
  readonly points: readonly LinearFitPoint[];
  readonly skippedRows: readonly SkippedRow[];
}

export type InverseReason =
  | 'nullReading'
  | 'nonFiniteReading'
  | 'notInvertible'
  | 'slopeBelowMinimum'
  | 'overflow';

export interface LinearInverseResult {
  readonly value: number | null;
  readonly extrapolated: boolean;
  readonly direction: 'below' | 'above' | 'in-range' | null;
  readonly usable: boolean;
  readonly reason: InverseReason | null;
}

export type PolynomialFitStatus =
  | 'ok'
  | 'tooFewDistinctX'
  | 'rankDeficient'
  | 'missingColumn'
  | 'invalidColumnType'
  | 'invalidDegree'
  | 'overflow';

export interface PolynomialFitPoint {
  readonly index: number;
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly predicted: number | null;
  readonly residual: number | null;
}

export interface PolynomialFitResult {
  readonly ok: boolean;
  readonly status: PolynomialFitStatus;
  readonly message: string | null;
  readonly degree: 2 | 3;
  readonly n: number;
  readonly distinctX: number;
  readonly skipped: number;
  /** Coefficients in the original x basis: a0 + a1*x + a2*x^2 (+ a3*x^3). */
  readonly coefficients: readonly number[] | null;
  /** Coefficients in the scaled u = (x - xCenter) / xHalfRange basis. */
  readonly scaledCoefficients: readonly number[] | null;
  readonly xCenter: number | null;
  readonly xHalfRange: number | null;
  readonly r2: number | null;
  readonly sse: number | null;
  readonly xMin: number | null;
  readonly xMax: number | null;
  readonly points: readonly PolynomialFitPoint[];
  readonly skippedRows: readonly SkippedRow[];
}

export interface CsvSerializeOptions {
  readonly spreadsheetProtect?: boolean;
}

export interface CsvSerializeResult {
  readonly csv: string;
  readonly protectedCount: number;
}

export type AxisScale = 'linear' | 'log';

export interface ScientificPoint {
  readonly index: number;
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly error: number | null;
  readonly errorInvalid: boolean;
  readonly errorCrossesZero: boolean;
}

export interface LogExcludedRow {
  readonly index: number;
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly reason: 'nonPositiveX' | 'nonPositiveY' | 'nonPositiveBoth';
}

export interface ErrorWarningRow {
  readonly index: number;
  readonly id: string;
  readonly value: number;
  readonly reason: 'negativeError' | 'nonFiniteError' | 'errorCrossesZero';
}

export interface ScientificSeriesResult {
  readonly ok: boolean;
  readonly status: 'ok' | 'missingColumn' | 'invalidColumnType';
  readonly message: string | null;
  readonly points: readonly ScientificPoint[];
  readonly skippedRows: readonly SkippedRow[];
  readonly logExcludedRows: readonly LogExcludedRow[];
  readonly errorWarnings: readonly ErrorWarningRow[];
  readonly xBounds: readonly [number, number] | null;
  readonly yBounds: readonly [number, number] | null;
}

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function findColumnIndex(table: LocalTable, name: string): number {
  return table.fields.findIndex((field) => field.name === name);
}

function formatRowId(
  row: readonly LocalScalar[],
  idIndex: number,
  fallbackIndex: number,
): string {
  if (idIndex >= 0) {
    const cell = row[idIndex];
    if (cell !== null && cell !== undefined && String(cell).length > 0) {
      return String(cell);
    }
  }
  return String(fallbackIndex + 1);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function extractPairedRows(
  table: LocalTable,
  xCol: string,
  yCol: string,
  idCol?: string,
):
  | {
      readonly ok: true;
      readonly pairs: readonly { index: number; id: string; x: number; y: number }[];
      readonly skippedRows: readonly SkippedRow[];
    }
  | {
      readonly ok: false;
      readonly status: 'missingColumn' | 'invalidColumnType';
      readonly message: string;
    } {
  const xIndex = findColumnIndex(table, xCol);
  if (xIndex < 0) {
    return { ok: false, status: 'missingColumn', message: `Missing X column "${xCol}".` };
  }
  const yIndex = findColumnIndex(table, yCol);
  if (yIndex < 0) {
    return { ok: false, status: 'missingColumn', message: `Missing Y column "${yCol}".` };
  }
  if (table.fields[xIndex].type !== 'number') {
    return { ok: false, status: 'invalidColumnType', message: `Column "${xCol}" must be numeric.` };
  }
  if (table.fields[yIndex].type !== 'number') {
    return { ok: false, status: 'invalidColumnType', message: `Column "${yCol}" must be numeric.` };
  }

  const idIndex = idCol ? findColumnIndex(table, idCol) : -1;
  const pairs: { index: number; id: string; x: number; y: number }[] = [];
  const skippedRows: SkippedRow[] = [];

  for (let i = 0; i < table.rows.length; i += 1) {
    const row = table.rows[i];
    const id = formatRowId(row, idIndex, i);
    const rx = row[xIndex];
    const ry = row[yIndex];
    if (rx === null && ry === null) {
      skippedRows.push({ index: i, id, reason: 'missingBoth' });
      continue;
    }
    if (rx === null) {
      skippedRows.push({ index: i, id, reason: 'missingX' });
      continue;
    }
    if (ry === null) {
      skippedRows.push({ index: i, id, reason: 'missingY' });
      continue;
    }
    if (!isFiniteNumber(rx) || !isFiniteNumber(ry)) {
      skippedRows.push({ index: i, id, reason: 'nonFinite' });
      continue;
    }
    pairs.push({ index: i, id, x: rx, y: ry });
  }

  return { ok: true, pairs, skippedRows };
}

function refinedMean(values: readonly number[]): number {
  let mean = 0;
  for (let i = 0; i < values.length; i += 1) {
    mean += (values[i] - mean) / (i + 1);
  }
  let correction = 0;
  for (let i = 0; i < values.length; i += 1) {
    correction += values[i] - mean;
  }
  const result = mean + correction / values.length;
  return Number.isFinite(result) ? result : mean;
}

/**
 * Equal-weight ordinary least-squares linear regression `y = slope * x + intercept`.
 * Uses two-pass centered sums for numerical stability on extreme offsets.
 */
export function computeLinearFit(
  table: LocalTable,
  xCol: string,
  yCol: string,
  idCol?: string,
): LinearFitResult {
  const extracted = extractPairedRows(table, xCol, yCol, idCol);
  if (!extracted.ok) {
    return {
      ok: false,
      invertible: false,
      status: extracted.status,
      message: extracted.message,
      n: 0,
      skipped: table.rows.length,
      slope: null,
      intercept: null,
      r2: null,
      sse: null,
      xMin: null,
      xMax: null,
      xBar: null,
      yBar: null,
      points: [],
      skippedRows: [],
    };
  }

  const { pairs, skippedRows } = extracted;
  const n = pairs.length;
  const skipped = skippedRows.length;

  let xMin = n > 0 ? pairs[0].x : null;
  let xMax = n > 0 ? pairs[0].x : null;
  for (let i = 1; i < n; i += 1) {
    if (pairs[i].x < xMin!) xMin = pairs[i].x;
    if (pairs[i].x > xMax!) xMax = pairs[i].x;
  }

  const unpredictedPoints = (): LinearFitPoint[] =>
    pairs.map((p) => ({
      index: p.index,
      id: p.id,
      x: p.x,
      y: p.y,
      predicted: null,
      residual: null,
    }));

  if (n < 2) {
    return {
      ok: false,
      invertible: false,
      status: 'tooFewPairs',
      message: 'At least two valid (x, y) pairs are required to fit a line.',
      n,
      skipped,
      slope: null,
      intercept: null,
      r2: null,
      sse: null,
      xMin,
      xMax,
      xBar: n === 1 ? pairs[0].x : null,
      yBar: n === 1 ? pairs[0].y : null,
      points: unpredictedPoints(),
      skippedRows,
    };
  }

  const xBar = refinedMean(pairs.map((p) => p.x));
  const yBar = refinedMean(pairs.map((p) => p.y));

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = pairs[i].x - xBar;
    const dy = pairs[i].y - yBar;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (!Number.isFinite(sxx) || !Number.isFinite(sxy) || !Number.isFinite(syy)) {
    return {
      ok: false,
      invertible: false,
      status: 'overflow',
      message: 'Numerical overflow while accumulating regression sums.',
      n,
      skipped,
      slope: null,
      intercept: null,
      r2: null,
      sse: null,
      xMin,
      xMax,
      xBar: Number.isFinite(xBar) ? xBar : null,
      yBar: Number.isFinite(yBar) ? yBar : null,
      points: unpredictedPoints(),
      skippedRows,
    };
  }

  if (sxx === 0) {
    return {
      ok: false,
      invertible: false,
      status: 'constantX',
      message: 'All valid X values are identical; linear regression is undefined.',
      n,
      skipped,
      slope: null,
      intercept: null,
      r2: null,
      sse: null,
      xMin,
      xMax,
      xBar,
      yBar,
      points: unpredictedPoints(),
      skippedRows,
    };
  }

  if (syy === 0) {
    const intercept = normalizeZero(yBar);
    return {
      ok: true,
      invertible: false,
      status: 'constantY',
      message: 'All valid Y values are identical; slope is zero and inverse calibration is disabled.',
      n,
      skipped,
      slope: 0,
      intercept,
      r2: null,
      sse: 0,
      xMin,
      xMax,
      xBar,
      yBar,
      points: pairs.map((p) => ({
        index: p.index,
        id: p.id,
        x: p.x,
        y: p.y,
        predicted: intercept,
        residual: 0,
      })),
      skippedRows,
    };
  }

  const rawSlope = sxy / sxx;
  const slope = normalizeZero(rawSlope);
  const rawIntercept = slope === 0 ? yBar : yBar - slope * xBar;
  const intercept = normalizeZero(rawIntercept);

  if (!Number.isFinite(slope) || !Number.isFinite(intercept)) {
    return {
      ok: false,
      invertible: false,
      status: 'overflow',
      message: 'Regression coefficients overflowed floating-point range.',
      n,
      skipped,
      slope: null,
      intercept: null,
      r2: null,
      sse: null,
      xMin,
      xMax,
      xBar,
      yBar,
      points: unpredictedPoints(),
      skippedRows,
    };
  }

  let sse = 0;
  const points: LinearFitPoint[] = [];
  for (let i = 0; i < n; i += 1) {
    const p = pairs[i];
    // Centered form stays accurate even when x has a large offset.
    const predicted = normalizeZero(yBar + slope * (p.x - xBar));
    const residual = normalizeZero(p.y - predicted);
    if (!Number.isFinite(predicted) || !Number.isFinite(residual)) {
      return {
        ok: false,
        invertible: false,
        status: 'overflow',
        message: 'Residual computation overflowed floating-point range.',
        n,
        skipped,
        slope: null,
        intercept: null,
        r2: null,
        sse: null,
        xMin,
        xMax,
        xBar,
        yBar,
        points: unpredictedPoints(),
        skippedRows,
      };
    }
    sse += residual * residual;
    points.push({ index: p.index, id: p.id, x: p.x, y: p.y, predicted, residual });
  }

  sse = normalizeZero(sse);
  const rawR2 = 1 - sse / syy;
  if (!Number.isFinite(sse) || !Number.isFinite(rawR2)) {
    return {
      ok: false,
      invertible: false,
      status: 'overflow',
      message: 'Goodness-of-fit computation overflowed floating-point range.',
      n,
      skipped,
      slope: null,
      intercept: null,
      r2: null,
      sse: null,
      xMin,
      xMax,
      xBar,
      yBar,
      points: unpredictedPoints(),
      skippedRows,
    };
  }

  const r2 = normalizeZero(rawR2);
  if (slope === 0) {
    return {
      ok: true,
      invertible: false,
      status: 'zeroSlope',
      message: 'Fitted slope is zero; inverse calibration is disabled.',
      n,
      skipped,
      slope: 0,
      intercept: normalizeZero(yBar),
      r2,
      sse,
      xMin,
      xMax,
      xBar,
      yBar,
      points,
      skippedRows,
    };
  }

  return {
    ok: true,
    invertible: true,
    status: 'ok',
    message: null,
    n,
    skipped,
    slope,
    intercept,
    r2,
    sse,
    xMin,
    xMax,
    xBar,
    yBar,
    points,
    skippedRows,
  };
}

/**
 * Evaluates the fitted linear model at `x` without intermediate rounding.
 */
export function predictLinearFit(fit: LinearFitResult, x: number): number | null {
  if (!fit.ok || fit.slope === null || fit.intercept === null || !Number.isFinite(x)) {
    return null;
  }
  const value =
    fit.xBar !== null && fit.yBar !== null
      ? fit.yBar + fit.slope * (x - fit.xBar)
      : fit.slope * x + fit.intercept;
  return Number.isFinite(value) ? normalizeZero(value) : null;
}

/**
 * Inverse calibration `(reading - intercept) / slope` without intermediate rounding.
 * Uses the centered form when `xBar`/`yBar` are present to preserve precision on
 * large X offsets.
 */
export function invertLinearFit(
  fit: LinearFitResult,
  reading: number | null,
  minAbsSlope?: number | null,
): LinearInverseResult {
  if (
    !fit.ok ||
    !fit.invertible ||
    fit.slope === null ||
    fit.intercept === null ||
    fit.slope === 0 ||
    fit.xMin === null ||
    fit.xMax === null
  ) {
    return {
      value: null,
      extrapolated: false,
      direction: null,
      usable: false,
      reason: 'notInvertible',
    };
  }

  if (
    typeof minAbsSlope === 'number' &&
    Number.isFinite(minAbsSlope) &&
    minAbsSlope > 0 &&
    Math.abs(fit.slope) < minAbsSlope
  ) {
    return {
      value: null,
      extrapolated: false,
      direction: null,
      usable: false,
      reason: 'slopeBelowMinimum',
    };
  }

  if (reading === null) {
    return {
      value: null,
      extrapolated: false,
      direction: null,
      usable: false,
      reason: 'nullReading',
    };
  }

  if (!Number.isFinite(reading)) {
    return {
      value: null,
      extrapolated: false,
      direction: null,
      usable: false,
      reason: 'nonFiniteReading',
    };
  }

  const rawValue =
    fit.xBar !== null && fit.yBar !== null
      ? fit.xBar + (reading - fit.yBar) / fit.slope
      : (reading - fit.intercept) / fit.slope;

  if (!Number.isFinite(rawValue)) {
    return {
      value: null,
      extrapolated: false,
      direction: null,
      usable: false,
      reason: 'overflow',
    };
  }

  const value = normalizeZero(rawValue);
  const direction: 'below' | 'above' | 'in-range' =
    value < fit.xMin ? 'below' : value > fit.xMax ? 'above' : 'in-range';
  return {
    value,
    extrapolated: direction !== 'in-range',
    direction,
    usable: true,
    reason: null,
  };
}

/**
 * Evaluates a polynomial fit stably using Horner's rule in the scaled `u` basis.
 */
export function evaluatePolynomialFit(fit: PolynomialFitResult, x: number): number | null {
  if (
    !fit.ok ||
    !fit.scaledCoefficients ||
    fit.xCenter === null ||
    fit.xHalfRange === null ||
    fit.xHalfRange === 0 ||
    !Number.isFinite(x)
  ) {
    return null;
  }
  const u = (x - fit.xCenter) / fit.xHalfRange;
  let acc = 0;
  for (let i = fit.scaledCoefficients.length - 1; i >= 0; i -= 1) {
    acc = acc * u + fit.scaledCoefficients[i];
  }
  return Number.isFinite(acc) ? normalizeZero(acc) : null;
}

function scaledToOriginalCoefficients(
  scaled: readonly number[],
  xCenter: number,
  xHalfRange: number,
): readonly number[] | null {
  // Expand sum_k c_k * ((x - xCenter) / xHalfRange)^k into sum_j a_j * x^j.
  const degree = scaled.length - 1;
  const coeffs = new Array<number>(degree + 1).fill(0);
  const invH = 1 / xHalfRange;
  const shift = -xCenter * invH;

  // basis[j] represents ((x - xCenter) / xHalfRange)^k
  let basis: number[] = [1];
  for (let k = 0; k <= degree; k += 1) {
    const ck = scaled[k];
    for (let j = 0; j < basis.length; j += 1) {
      coeffs[j] += ck * basis[j];
    }
    if (k < degree) {
      const next = new Array<number>(basis.length + 1).fill(0);
      for (let j = 0; j < basis.length; j += 1) {
        next[j] += basis[j] * shift;
        next[j + 1] += basis[j] * invH;
      }
      basis = next;
    }
  }

  for (let j = 0; j < coeffs.length; j += 1) {
    if (!Number.isFinite(coeffs[j])) return null;
    coeffs[j] = normalizeZero(coeffs[j]);
  }
  return coeffs;
}

/**
 * Least-squares polynomial regression of degree 2 or 3.
 * Scales X to `[-1, 1]` and solves the Vandermonde system using Householder QR
 * decomposition with explicit rank checking.
 */
export function computePolynomialFit(
  table: LocalTable,
  xCol: string,
  yCol: string,
  degree: 2 | 3,
  idCol?: string,
): PolynomialFitResult {
  if (degree !== 2 && degree !== 3) {
    return {
      ok: false,
      status: 'invalidDegree',
      message: 'Polynomial degree must be 2 or 3.',
      degree,
      n: 0,
      distinctX: 0,
      skipped: table.rows.length,
      coefficients: null,
      scaledCoefficients: null,
      xCenter: null,
      xHalfRange: null,
      r2: null,
      sse: null,
      xMin: null,
      xMax: null,
      points: [],
      skippedRows: [],
    };
  }

  const extracted = extractPairedRows(table, xCol, yCol, idCol);
  if (!extracted.ok) {
    return {
      ok: false,
      status: extracted.status,
      message: extracted.message,
      degree,
      n: 0,
      distinctX: 0,
      skipped: table.rows.length,
      coefficients: null,
      scaledCoefficients: null,
      xCenter: null,
      xHalfRange: null,
      r2: null,
      sse: null,
      xMin: null,
      xMax: null,
      points: [],
      skippedRows: [],
    };
  }

  const { pairs, skippedRows } = extracted;
  const n = pairs.length;
  const skipped = skippedRows.length;
  const distinctValues = new Set<number>(pairs.map((p) => normalizeZero(p.x)));
  const distinctX = distinctValues.size;
  const xMin = n > 0 ? Math.min(...pairs.map((p) => p.x)) : null;
  const xMax = n > 0 ? Math.max(...pairs.map((p) => p.x)) : null;

  const emptyPoints = (): PolynomialFitPoint[] =>
    pairs.map((p) => ({
      index: p.index,
      id: p.id,
      x: p.x,
      y: p.y,
      predicted: null,
      residual: null,
    }));

  if (distinctX < degree + 1 || xMin === null || xMax === null) {
    return {
      ok: false,
      status: 'tooFewDistinctX',
      message: `Degree-${degree} polynomial fit requires at least ${degree + 1} distinct X values (found ${distinctX}).`,
      degree,
      n,
      distinctX,
      skipped,
      coefficients: null,
      scaledCoefficients: null,
      xCenter: null,
      xHalfRange: null,
      r2: null,
      sse: null,
      xMin,
      xMax,
      points: emptyPoints(),
      skippedRows,
    };
  }

  const xCenter = (xMin + xMax) / 2;
  const xHalfRange = (xMax - xMin) / 2;
  if (!Number.isFinite(xCenter) || !Number.isFinite(xHalfRange) || xHalfRange === 0) {
    return {
      ok: false,
      status: 'rankDeficient',
      message: 'X range cannot be scaled reliably for polynomial regression.',
      degree,
      n,
      distinctX,
      skipped,
      coefficients: null,
      scaledCoefficients: null,
      xCenter: null,
      xHalfRange: null,
      r2: null,
      sse: null,
      xMin,
      xMax,
      points: emptyPoints(),
      skippedRows,
    };
  }

  const cols = degree + 1;
  // Store matrix A (m x cols) and RHS vector b (m) as mutable arrays for QR.
  const A: number[][] = new Array(n);
  const b: number[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const u = (pairs[i].x - xCenter) / xHalfRange;
    const row = new Array<number>(cols);
    let power = 1;
    for (let j = 0; j < cols; j += 1) {
      row[j] = power;
      power *= u;
    }
    A[i] = row;
    b[i] = pairs[i].y;
  }

  // Householder QR decomposition in place.
  for (let k = 0; k < cols; k += 1) {
    let normSq = 0;
    for (let i = k; i < n; i += 1) {
      normSq += A[i][k] * A[i][k];
    }
    const norm = Math.sqrt(normSq);
    if (!Number.isFinite(norm) || norm === 0) {
      return {
        ok: false,
        status: 'rankDeficient',
        message: 'Design matrix is rank-deficient for this polynomial degree.',
        degree,
        n,
        distinctX,
        skipped,
        coefficients: null,
        scaledCoefficients: null,
        xCenter,
        xHalfRange,
        r2: null,
        sse: null,
        xMin,
        xMax,
        points: emptyPoints(),
        skippedRows,
      };
    }

    const sign = A[k][k] >= 0 ? 1 : -1;
    const alpha = -sign * norm;
    const v0 = A[k][k] - alpha;
    const v = new Array<number>(n - k);
    v[0] = v0;
    let vNormSq = v0 * v0;
    for (let i = k + 1; i < n; i += 1) {
      v[i - k] = A[i][k];
      vNormSq += v[i - k] * v[i - k];
    }

    if (vNormSq === 0) continue;
    const beta = 2 / vNormSq;

    A[k][k] = alpha;
    for (let i = k + 1; i < n; i += 1) A[i][k] = 0;

    for (let j = k + 1; j < cols; j += 1) {
      let dot = 0;
      for (let i = k; i < n; i += 1) {
        dot += v[i - k] * A[i][j];
      }
      const factor = beta * dot;
      for (let i = k; i < n; i += 1) {
        A[i][j] -= factor * v[i - k];
      }
    }

    let bDot = 0;
    for (let i = k; i < n; i += 1) {
      bDot += v[i - k] * b[i];
    }
    const bFactor = beta * bDot;
    for (let i = k; i < n; i += 1) {
      b[i] -= bFactor * v[i - k];
    }
  }

  let maxDiag = 0;
  for (let k = 0; k < cols; k += 1) {
    const diag = Math.abs(A[k][k]);
    if (!Number.isFinite(diag)) {
      return {
        ok: false,
        status: 'overflow',
        message: 'Polynomial QR factorization overflowed.',
        degree,
        n,
        distinctX,
        skipped,
        coefficients: null,
        scaledCoefficients: null,
        xCenter,
        xHalfRange,
        r2: null,
        sse: null,
        xMin,
        xMax,
        points: emptyPoints(),
        skippedRows,
      };
    }
    if (diag > maxDiag) maxDiag = diag;
  }

  const rankTol = maxDiag * 1e-12 * Math.sqrt(n);
  for (let k = 0; k < cols; k += 1) {
    if (maxDiag === 0 || Math.abs(A[k][k]) <= rankTol) {
      return {
        ok: false,
        status: 'rankDeficient',
        message: 'Design matrix is numerically rank-deficient.',
        degree,
        n,
        distinctX,
        skipped,
        coefficients: null,
        scaledCoefficients: null,
        xCenter,
        xHalfRange,
        r2: null,
        sse: null,
        xMin,
        xMax,
        points: emptyPoints(),
        skippedRows,
      };
    }
  }

  // Back substitution on R * c = Q^T b.
  const scaled = new Array<number>(cols).fill(0);
  for (let i = cols - 1; i >= 0; i -= 1) {
    let sum = b[i];
    for (let j = i + 1; j < cols; j += 1) {
      sum -= A[i][j] * scaled[j];
    }
    const val = sum / A[i][i];
    if (!Number.isFinite(val)) {
      return {
        ok: false,
        status: 'overflow',
        message: 'Polynomial coefficient solve overflowed.',
        degree,
        n,
        distinctX,
        skipped,
        coefficients: null,
        scaledCoefficients: null,
        xCenter,
        xHalfRange,
        r2: null,
        sse: null,
        xMin,
        xMax,
        points: emptyPoints(),
        skippedRows,
      };
    }
    scaled[i] = normalizeZero(val);
  }

  const coefficients = scaledToOriginalCoefficients(scaled, xCenter, xHalfRange);
  if (!coefficients) {
    return {
      ok: false,
      status: 'overflow',
      message: 'Failed to convert scaled polynomial coefficients to original X basis.',
      degree,
      n,
      distinctX,
      skipped,
      coefficients: null,
      scaledCoefficients: null,
      xCenter,
      xHalfRange,
      r2: null,
      sse: null,
      xMin,
      xMax,
      points: emptyPoints(),
      skippedRows,
    };
  }

  const yBar = refinedMean(pairs.map((p) => p.y));
  let syy = 0;
  let sse = 0;
  const points: PolynomialFitPoint[] = [];
  for (let i = 0; i < n; i += 1) {
    const p = pairs[i];
    const u = (p.x - xCenter) / xHalfRange;
    let pred = 0;
    for (let j = cols - 1; j >= 0; j -= 1) {
      pred = pred * u + scaled[j];
    }
    pred = normalizeZero(pred);
    const residual = normalizeZero(p.y - pred);
    if (!Number.isFinite(pred) || !Number.isFinite(residual)) {
      return {
        ok: false,
        status: 'overflow',
        message: 'Polynomial residual computation overflowed.',
        degree,
        n,
        distinctX,
        skipped,
        coefficients: null,
        scaledCoefficients: null,
        xCenter,
        xHalfRange,
        r2: null,
        sse: null,
        xMin,
        xMax,
        points: emptyPoints(),
        skippedRows,
      };
    }
    sse += residual * residual;
    const dy = p.y - yBar;
    syy += dy * dy;
    points.push({ index: p.index, id: p.id, x: p.x, y: p.y, predicted: pred, residual });
  }

  sse = normalizeZero(sse);
  const r2 =
    syy > 0 && Number.isFinite(1 - sse / syy) ? normalizeZero(1 - sse / syy) : null;

  return {
    ok: true,
    status: 'ok',
    message: null,
    degree,
    n,
    distinctX,
    skipped,
    coefficients,
    scaledCoefficients: scaled,
    xCenter,
    xHalfRange,
    r2: syy > 0 ? r2 : null,
    sse: Number.isFinite(sse) ? sse : null,
    xMin,
    xMax,
    points,
    skippedRows,
  };
}

const FORMULA_LEADING_PATTERN = /^[=+\-@\t\r]/;

function escapeCsvCell(text: string): string {
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Counts how many string cells in `table` would be prefixed with `'` when
 * `spreadsheetProtect` is enabled. Numeric cells are never modified.
 */
export function countSpreadsheetProtectedCells(table: LocalTable): number {
  let count = 0;
  for (let r = 0; r < table.rows.length; r += 1) {
    const row = table.rows[r];
    for (let c = 0; c < table.fields.length; c += 1) {
      const cell = row[c];
      if (typeof cell === 'string' && FORMULA_LEADING_PATTERN.test(cell)) {
        count += 1;
      }
    }
  }
  return count;
}

/**
 * Serializes a `LocalTable` to RFC 4180 UTF-8 CSV.
 * - `null` cells serialize as empty fields.
 * - Numbers serialize in shortest round-trip decimal form and are NEVER
 *   rewritten by `spreadsheetProtect` (negative numbers remain plain numbers).
 * - When `spreadsheetProtect` is true, string cells starting with `=`, `+`,
 *   `-`, `@`, `\t`, or `\r` are prefixed with `'`.
 */
export function serializeTableToCsv(
  table: LocalTable,
  options: CsvSerializeOptions = {},
): CsvSerializeResult {
  const protect = options.spreadsheetProtect === true;
  let protectedCount = 0;
  const lines: string[] = [];

  lines.push(table.fields.map((field) => escapeCsvCell(field.name)).join(','));

  for (let r = 0; r < table.rows.length; r += 1) {
    const row = table.rows[r];
    const encoded: string[] = new Array(table.fields.length);
    for (let c = 0; c < table.fields.length; c += 1) {
      const cell = row[c];
      if (cell === null || cell === undefined) {
        encoded[c] = '';
      } else if (typeof cell === 'number') {
        encoded[c] = Number.isFinite(cell) ? String(normalizeZero(cell)) : '';
      } else if (typeof cell === 'boolean') {
        encoded[c] = cell ? 'true' : 'false';
      } else {
        let text = String(cell);
        if (protect && FORMULA_LEADING_PATTERN.test(text)) {
          text = `'${text}`;
          protectedCount += 1;
        }
        encoded[c] = escapeCsvCell(text);
      }
    }
    lines.push(encoded.join(','));
  }

  return { csv: lines.join('\r\n'), protectedCount };
}

/**
 * Prepares points, diagnostics, and axis bounds (including symmetric error bar
 * endpoints) for `<scientific-chart>`.
 */
export function prepareScientificSeries(
  table: LocalTable,
  options: {
    readonly xCol: string;
    readonly yCol: string;
    readonly idCol?: string;
    readonly errorCol?: string;
    readonly xScale: AxisScale;
    readonly yScale: AxisScale;
  },
): ScientificSeriesResult {
  const { xCol, yCol, idCol, errorCol, xScale, yScale } = options;
  const xIndex = findColumnIndex(table, xCol);
  if (xIndex < 0) {
    return {
      ok: false,
      status: 'missingColumn',
      message: `Missing X column "${xCol}".`,
      points: [],
      skippedRows: [],
      logExcludedRows: [],
      errorWarnings: [],
      xBounds: null,
      yBounds: null,
    };
  }
  const yIndex = findColumnIndex(table, yCol);
  if (yIndex < 0) {
    return {
      ok: false,
      status: 'missingColumn',
      message: `Missing Y column "${yCol}".`,
      points: [],
      skippedRows: [],
      logExcludedRows: [],
      errorWarnings: [],
      xBounds: null,
      yBounds: null,
    };
  }
  if (table.fields[xIndex].type !== 'number') {
    return {
      ok: false,
      status: 'invalidColumnType',
      message: `Column "${xCol}" must be numeric.`,
      points: [],
      skippedRows: [],
      logExcludedRows: [],
      errorWarnings: [],
      xBounds: null,
      yBounds: null,
    };
  }
  if (table.fields[yIndex].type !== 'number') {
    return {
      ok: false,
      status: 'invalidColumnType',
      message: `Column "${yCol}" must be numeric.`,
      points: [],
      skippedRows: [],
      logExcludedRows: [],
      errorWarnings: [],
      xBounds: null,
      yBounds: null,
    };
  }

  const errorIndex = errorCol ? findColumnIndex(table, errorCol) : -1;
  if (errorCol && errorIndex < 0) {
    return {
      ok: false,
      status: 'missingColumn',
      message: `Missing error column "${errorCol}".`,
      points: [],
      skippedRows: [],
      logExcludedRows: [],
      errorWarnings: [],
      xBounds: null,
      yBounds: null,
    };
  }
  if (errorIndex >= 0 && table.fields[errorIndex].type !== 'number') {
    return {
      ok: false,
      status: 'invalidColumnType',
      message: `Error column "${errorCol}" must be numeric.`,
      points: [],
      skippedRows: [],
      logExcludedRows: [],
      errorWarnings: [],
      xBounds: null,
      yBounds: null,
    };
  }

  const idIndex = idCol ? findColumnIndex(table, idCol) : -1;
  const points: ScientificPoint[] = [];
  const skippedRows: SkippedRow[] = [];
  const logExcludedRows: LogExcludedRow[] = [];
  const errorWarnings: ErrorWarningRow[] = [];

  let xMin = Number.POSITIVE_INFINITY;
  let xMax = Number.NEGATIVE_INFINITY;
  let yMin = Number.POSITIVE_INFINITY;
  let yMax = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < table.rows.length; i += 1) {
    const row = table.rows[i];
    const id = formatRowId(row, idIndex, i);
    const rx = row[xIndex];
    const ry = row[yIndex];
    if (rx === null && ry === null) {
      skippedRows.push({ index: i, id, reason: 'missingBoth' });
      continue;
    }
    if (rx === null) {
      skippedRows.push({ index: i, id, reason: 'missingX' });
      continue;
    }
    if (ry === null) {
      skippedRows.push({ index: i, id, reason: 'missingY' });
      continue;
    }
    if (!isFiniteNumber(rx) || !isFiniteNumber(ry)) {
      skippedRows.push({ index: i, id, reason: 'nonFinite' });
      continue;
    }

    const badX = xScale === 'log' && rx <= 0;
    const badY = yScale === 'log' && ry <= 0;
    if (badX || badY) {
      logExcludedRows.push({
        index: i,
        id,
        x: rx,
        y: ry,
        reason: badX && badY ? 'nonPositiveBoth' : badX ? 'nonPositiveX' : 'nonPositiveY',
      });
      continue;
    }

    let err: number | null = null;
    let errorInvalid = false;
    let errorCrossesZero = false;
    if (errorIndex >= 0) {
      const re = row[errorIndex];
      if (re !== null) {
        if (!isFiniteNumber(re)) {
          errorInvalid = true;
          errorWarnings.push({ index: i, id, value: Number.NaN, reason: 'nonFiniteError' });
        } else if (re < 0) {
          errorInvalid = true;
          errorWarnings.push({ index: i, id, value: re, reason: 'negativeError' });
        } else {
          err = re;
          if (yScale === 'log' && ry - re <= 0) {
            errorCrossesZero = true;
            errorWarnings.push({ index: i, id, value: re, reason: 'errorCrossesZero' });
          }
        }
      }
    }

    if (rx < xMin) xMin = rx;
    if (rx > xMax) xMax = rx;

    const yLow = err !== null && !errorCrossesZero ? ry - err : ry;
    const yHigh = err !== null ? ry + err : ry;
    if (yLow < yMin) yMin = yLow;
    if (yHigh > yMax) yMax = yHigh;

    points.push({ index: i, id, x: rx, y: ry, error: err, errorInvalid, errorCrossesZero });
  }

  return {
    ok: true,
    status: 'ok',
    message: null,
    points,
    skippedRows,
    logExcludedRows,
    errorWarnings,
    xBounds: points.length > 0 && Number.isFinite(xMin) && Number.isFinite(xMax) ? [xMin, xMax] : null,
    yBounds: points.length > 0 && Number.isFinite(yMin) && Number.isFinite(yMax) ? [yMin, yMax] : null,
  };
}

/**
 * Builds a frozen `LocalTable` of fitted predictions and residuals suitable for
 * `serializeTableToCsv`.
 */
export function buildResidualsTable(
  fit: LinearFitResult,
  xCol: string,
  yCol: string,
  idCol = 'id',
): LocalTable {
  const fields: readonly LocalField[] = Object.freeze([
    Object.freeze({ name: idCol, type: 'string' as const }),
    Object.freeze({ name: xCol, type: 'number' as const }),
    Object.freeze({ name: yCol, type: 'number' as const }),
    Object.freeze({ name: 'predicted', type: 'number' as const }),
    Object.freeze({ name: 'residual', type: 'number' as const }),
  ]);
  const rows: readonly (readonly LocalScalar[])[] = Object.freeze(
    fit.points.map((pt) => Object.freeze([pt.id, pt.x, pt.y, pt.predicted, pt.residual])),
  );
  return Object.freeze({ kind: 'table' as const, fields, rows });
}

/**
 * Formats a nullable finite number to fixed decimal digits without leaking `-0` or `NaN`.
 */
export function formatNumberValue(value: number | null | undefined, digits = 4): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const clampedDigits = Math.max(0, Math.min(8, Math.round(digits)));
  const normalized = normalizeZero(value);
  const formatted = normalized.toFixed(clampedDigits);
  // Avoid displaying "-0.0000" for tiny negative rounding residuals.
  return /^-0(?:\.0+)?$/.test(formatted) ? formatted.slice(1) : formatted;
}

/**
 * Computes clean axis tick values for either linear or log10 scales.
 */
export function computeAxisTicks(
  min: number,
  max: number,
  scale: AxisScale,
  targetCount = 5,
): readonly number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return [];
  if (scale === 'log') {
    if (min <= 0 || max <= 0) return [];
    const expMin = Math.floor(Math.log10(min));
    const expMax = Math.ceil(Math.log10(max));
    const ticks: number[] = [];
    for (let e = expMin; e <= expMax; e += 1) {
      const val = Math.pow(10, e);
      if (val >= min * (1 - 1e-9) && val <= max * (1 + 1e-9) && Number.isFinite(val)) {
        ticks.push(val);
      }
    }
    if (ticks.length >= 2) return ticks;
    return [min, max];
  }

  if (min === max) return [min];
  const span = max - min;
  const roughStep = span / Math.max(1, targetCount - 1);
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const residual = roughStep / magnitude;
  const niceFactor = residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 5 ? 5 : 10;
  const step = niceFactor * magnitude;
  if (!Number.isFinite(step) || step <= 0) return [min, max];

  const start = Math.ceil(min / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let val = start; val <= max + step * 1e-9 && ticks.length < 12; val += step) {
    ticks.push(normalizeZero(val));
  }
  return ticks.length >= 2 ? ticks : [min, max];
}

/**
 * Pads a data domain slightly so markers and fit lines do not hug plot edges.
 */
export function padDomain(
  min: number,
  max: number,
  scale: AxisScale,
  fraction = 0.08,
): readonly [number, number] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return scale === 'log' ? [1, 10] : [0, 1];
  }
  if (scale === 'log') {
    const safeMin = min > 0 ? min : 1;
    const safeMax = max > 0 ? max : safeMin * 10;
    const lo = Math.log10(safeMin);
    const hi = Math.log10(safeMax);
    if (lo === hi) return [Math.pow(10, lo - 0.5), Math.pow(10, hi + 0.5)];
    const pad = (hi - lo) * fraction;
    return [Math.pow(10, lo - pad), Math.pow(10, hi + pad)];
  }
  if (min === max) {
    const delta = min === 0 ? 1 : Math.abs(min) * 0.25;
    return [min - delta, max + delta];
  }
  const pad = (max - min) * fraction;
  return [min - pad, max + pad];
}
