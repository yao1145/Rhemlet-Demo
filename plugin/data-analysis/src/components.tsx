import { useId, useMemo, useState } from 'react';
import {
  defineReactComponent,
  defineReactPreset,
  type LocalComponentContext,
} from '@rhemlet/engine/react';
import type { LocalComponentPropsOf, LocalTable } from '@rhemlet/engine/sdk';
import componentCssText from './component.css?raw';
import {
  buildResidualsTable,
  computeAxisTicks,
  computeLinearFit,
  computePolynomialFit,
  countSpreadsheetProtectedCells,
  evaluatePolynomialFit,
  formatNumberValue,
  invertLinearFit,
  padDomain,
  predictLinearFit,
  prepareScientificSeries,
  serializeTableToCsv,
  type AxisScale,
  type LinearFitResult,
  type LinearInverseResult,
  type PolynomialFitResult,
  type ScientificSeriesResult,
} from './analysis-engine';
import {
  calibrationReport,
  DATA_ANALYSIS_CSS_ID,
  dataAnalysisPreset,
  scientificChart,
  tableExport,
} from './manifests';

/** Component CSS as text; the build inlines it for the SSR harness and export bundle. */
export const componentCss = componentCssText;

export type CalibrationReportContext = LocalComponentContext & {
  readonly props: LocalComponentPropsOf<typeof calibrationReport>;
};

export type ScientificChartContext = LocalComponentContext & {
  readonly props: LocalComponentPropsOf<typeof scientificChart>;
};

export type TableExportContext = LocalComponentContext & {
  readonly props: LocalComponentPropsOf<typeof tableExport>;
};

const SVG_WIDTH = 560;
const SVG_HEIGHT = 310;
const PAD_LEFT = 64;
const PAD_RIGHT = 24;
const PAD_TOP = 24;
const PAD_BOTTOM = 50;
const PLOT_W = SVG_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = SVG_HEIGHT - PAD_TOP - PAD_BOTTOM;

function sanitizeFilename(raw: string | null | undefined): string {
  const cleaned = (raw ?? '').trim().replace(/[\\/:\*\?"<>\|]+/g, '_');
  if (!cleaned) return 'export.csv';
  return cleaned;
}

function triggerCsvDownload(csv: string, filename: string): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return;
  }
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = sanitizeFilename(filename);
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatAxisTick(value: number, scale: AxisScale): string {
  if (!Number.isFinite(value)) return '';
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (scale === 'log' && (abs >= 1000 || abs < 0.01)) {
    return value.toExponential(0);
  }
  if (abs >= 10000 || abs < 0.001) {
    return value.toExponential(1);
  }
  return Number(value.toPrecision(4)).toString();
}

function mapLinear(val: number, min: number, max: number, outMin: number, outMax: number): number {
  if (max === min) return (outMin + outMax) / 2;
  return outMin + ((val - min) / (max - min)) * (outMax - outMin);
}

function mapScale(
  val: number,
  domain: readonly [number, number],
  scale: AxisScale,
  outMin: number,
  outMax: number,
): number {
  if (scale === 'log') {
    if (val <= 0 || domain[0] <= 0 || domain[1] <= 0) return Number.NaN;
    return mapLinear(Math.log10(val), Math.log10(domain[0]), Math.log10(domain[1]), outMin, outMax);
  }
  return mapLinear(val, domain[0], domain[1], outMin, outMax);
}

function formatUnitSuffix(unit: string | null | undefined): string {
  const trimmed = (unit ?? '').trim();
  return trimmed ? ` (${trimmed})` : '';
}

function formatLinearEquation(fit: LinearFitResult, digits: number): string {
  if (!fit.ok || fit.slope === null || fit.intercept === null) return '—';
  const m = formatNumberValue(fit.slope, digits);
  const absB = formatNumberValue(Math.abs(fit.intercept), digits);
  const sign = fit.intercept < 0 ? '−' : '+';
  return `y = ${m}x ${sign} ${absB}`;
}

function formatPolynomialEquation(fit: PolynomialFitResult, digits: number): string {
  if (!fit.ok || !fit.coefficients) return '—';
  const parts: string[] = [];
  for (let p = fit.coefficients.length - 1; p >= 0; p -= 1) {
    const c = fit.coefficients[p];
    const mag = formatNumberValue(Math.abs(c), digits);
    const term = p === 0 ? mag : p === 1 ? `${mag}x` : `${mag}x^${p}`;
    if (parts.length === 0) {
      parts.push(c < 0 ? `−${term}` : term);
    } else {
      parts.push(c < 0 ? `− ${term}` : `+ ${term}`);
    }
  }
  return `y = ${parts.join(' ')}`;
}

function statusMessage(
  status: LinearFitResult['status'],
  locale: LocalComponentContext['locale'],
): string {
  const t = locale.t;
  switch (status) {
    case 'tooFewPairs':
      return t(
        'At least two valid (x, y) pairs are required to fit a line. Valid points are still shown.',
        '至少需要两个有效数据对才能拟合直线；当前仍保留有效散点。',
      );
    case 'constantX':
      return t(
        'All valid X values are identical. Linear regression is undefined; valid points are still shown.',
        '所有有效横坐标相同，无法建立线性回归；当前仍保留有效散点。',
      );
    case 'constantY':
      return t(
        'All valid Y values are identical (horizontal line). Inverse calibration is disabled.',
        '所有有效纵坐标相同（水平拟合线），已禁用反算。',
      );
    case 'zeroSlope':
      return t(
        'Fitted slope is zero. Inverse calibration is disabled.',
        '拟合斜率为 0，已禁用反算。',
      );
    case 'missingColumn':
      return t('One or more specified columns are missing from the table.', '输入表缺少指定列。');
    case 'invalidColumnType':
      return t('Both X and Y columns must be numeric.', '横纵坐标列都必须是数值类型。');
    case 'overflow':
      return t('Numerical overflow detected during linear regression.', '线性回归计算出现数值溢出。');
    default:
      return '';
  }
}

function skippedReasonText(reason: string, locale: LocalComponentContext['locale']): string {
  const t = locale.t;
  switch (reason) {
    case 'missingX':
      return t('missing X', '缺少横坐标');
    case 'missingY':
      return t('missing Y', '缺少纵坐标');
    case 'missingBoth':
      return t('missing X and Y', '缺少横纵坐标');
    case 'nonFinite':
      return t('non-finite value', '非有限数值');
    default:
      return reason;
  }
}

function deterministicClipId(prefix: string, seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${prefix}-${(hash >>> 0).toString(36)}`;
}

interface CalibrationBodyProps {
  readonly context: CalibrationReportContext;
  readonly table: LocalTable | null;
  readonly fit: LinearFitResult | null;
  readonly inverse: LinearInverseResult | null;
  readonly isStatic: boolean;
  readonly clipId: string;
  readonly protectCsv: boolean;
  readonly onToggleProtect?: (next: boolean) => void;
}

function CalibrationBody({
  context,
  table,
  fit,
  inverse,
  isStatic,
  clipId,
  protectCsv,
  onToggleProtect,
}: CalibrationBodyProps) {
  const { locale, props } = context;
  const t = locale.t;
  const xCol = props.x ?? 'x';
  const yCol = props.y ?? 'y';
  const idCol = props['id-col'] ?? 'id';
  const xUnit = props['x-unit'] ?? '';
  const yUnit = props['y-unit'] ?? '';
  const xLabel = (props['x-label'] ?? xCol) + formatUnitSuffix(xUnit);
  const yLabel = (props['y-label'] ?? yCol) + formatUnitSuffix(yUnit);
  const title = props.title ?? t('Linear Calibration Report', '线性校准报告');
  const digits = props.digits ?? 4;
  const reading = props.reading;
  const minSlope = props['min-slope'];
  const showResiduals = props['show-residuals'] !== false;
  const showExport = props['show-export'] !== false;
  const unitSuffix = xUnit.trim() ? ` ${xUnit.trim()}` : '';

  if (!table || !fit) {
    return (
      <section className="rhm-da-card" data-calibration-report data-status="unavailable">
        <header className="rhm-da-header">
          <h3 className="rhm-da-title">{title}</h3>
        </header>
        <p className="rhm-da-empty">{t('No table data available.', '暂无可用表格数据。')}</p>
      </section>
    );
  }

  const equation = formatLinearEquation(fit, digits);
  const hasPoints = fit.points.length > 0;
  const xValues = fit.points.map((p) => p.x);
  const yValues = fit.points.map((p) => p.y);
  const showReadingMarker =
    inverse !== null &&
    inverse.usable &&
    inverse.value !== null &&
    typeof reading === 'number' &&
    Number.isFinite(reading);

  if (showReadingMarker && inverse.value !== null && typeof reading === 'number') {
    xValues.push(inverse.value);
    yValues.push(reading);
  }

  const xRawMin = hasPoints ? Math.min(...xValues) : 0;
  const xRawMax = hasPoints ? Math.max(...xValues) : 1;
  const yRawMin = hasPoints ? Math.min(...yValues) : 0;
  const yRawMax = hasPoints ? Math.max(...yValues) : 1;
  const xDomain = padDomain(xRawMin, xRawMax, 'linear', 0.08);
  const yDomain = padDomain(yRawMin, yRawMax, 'linear', 0.1);
  const xTicks = computeAxisTicks(xDomain[0], xDomain[1], 'linear', 5);
  const yTicks = computeAxisTicks(yDomain[0], yDomain[1], 'linear', 5);

  const lineStartY = fit.ok && fit.xMin !== null ? predictLinearFit(fit, fit.xMin) : null;
  const lineEndY = fit.ok && fit.xMax !== null ? predictLinearFit(fit, fit.xMax) : null;

  const residualsTable = showExport && !isStatic ? buildResidualsTable(fit, xCol, yCol, idCol) : null;
  const protectedCount = residualsTable ? countSpreadsheetProtectedCells(residualsTable) : 0;

  const handleDownload = (): void => {
    if (!residualsTable) return;
    const { csv } = serializeTableToCsv(residualsTable, { spreadsheetProtect: protectCsv });
    triggerCsvDownload(csv, `${sanitizeFilename(title).toLowerCase().replace(/\s+/g, '-')}-residuals.csv`);
  };

  const rangeText =
    fit.xMin !== null && fit.xMax !== null
      ? `${formatNumberValue(fit.xMin, digits)}–${formatNumberValue(fit.xMax, digits)}${unitSuffix}`
      : '—';

  const accessibleSummary = fit.ok
    ? `${title}: ${equation}, R² = ${formatNumberValue(fit.r2, digits)}, n = ${fit.n}, range ${rangeText}.`
    : `${title}: ${statusMessage(fit.status, locale)} n = ${fit.n}.`;

  return (
    <section
      className="rhm-da-card"
      data-calibration-report
      data-status={fit.status}
      data-fit-ok={fit.ok ? 'true' : 'false'}
      data-invertible={fit.invertible ? 'true' : 'false'}
      data-n={String(fit.n)}
      data-skipped={String(fit.skipped)}
      data-extrapolated={inverse?.extrapolated ? 'true' : 'false'}
    >
      <header className="rhm-da-header">
        <h3 className="rhm-da-title">{title}</h3>
        <span className="rhm-da-meta">
          n = {fit.n} · {t('skipped', '跳过')} = {fit.skipped}
        </span>
      </header>

      {!fit.ok ? (
        <p className="rhm-da-banner rhm-da-banner-danger" role="status">
          {statusMessage(fit.status, locale)}
        </p>
      ) : !fit.invertible ? (
        <p className="rhm-da-banner rhm-da-banner-warning" role="status">
          {statusMessage(fit.status, locale)}
        </p>
      ) : null}

      {hasPoints ? (
        <figure className="rhm-da-figure">
          <div className="rhm-da-plot-wrap">
            <svg
              className="rhm-da-svg"
              viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
              role="img"
              aria-label={accessibleSummary}
            >
              <title>{title}</title>
              <desc>{accessibleSummary}</desc>
              <defs>
                <clipPath id={clipId}>
                  <rect x={PAD_LEFT} y={PAD_TOP} width={PLOT_W} height={PLOT_H} />
                </clipPath>
              </defs>

              {yTicks.map((tick, idx) => {
                const py = mapScale(tick, yDomain, 'linear', PAD_TOP + PLOT_H, PAD_TOP);
                return (
                  <g key={`yg-${idx}`}>
                    <line
                      className="rhm-da-grid"
                      x1={PAD_LEFT}
                      x2={PAD_LEFT + PLOT_W}
                      y1={py}
                      y2={py}
                    />
                    <text
                      className="rhm-da-tick-text"
                      x={PAD_LEFT - 8}
                      y={py + 4}
                      textAnchor="end"
                    >
                      {formatAxisTick(tick, 'linear')}
                    </text>
                  </g>
                );
              })}

              {xTicks.map((tick, idx) => {
                const px = mapScale(tick, xDomain, 'linear', PAD_LEFT, PAD_LEFT + PLOT_W);
                return (
                  <g key={`xg-${idx}`}>
                    <line
                      className="rhm-da-grid"
                      x1={px}
                      x2={px}
                      y1={PAD_TOP}
                      y2={PAD_TOP + PLOT_H}
                    />
                    <text
                      className="rhm-da-tick-text"
                      x={px}
                      y={PAD_TOP + PLOT_H + 18}
                      textAnchor="middle"
                    >
                      {formatAxisTick(tick, 'linear')}
                    </text>
                  </g>
                );
              })}

              <line
                className="rhm-da-axis"
                x1={PAD_LEFT}
                x2={PAD_LEFT}
                y1={PAD_TOP}
                y2={PAD_TOP + PLOT_H}
              />
              <line
                className="rhm-da-axis"
                x1={PAD_LEFT}
                x2={PAD_LEFT + PLOT_W}
                y1={PAD_TOP + PLOT_H}
                y2={PAD_TOP + PLOT_H}
              />

              <text
                className="rhm-da-axis-label"
                x={PAD_LEFT + PLOT_W / 2}
                y={SVG_HEIGHT - 10}
                textAnchor="middle"
              >
                {xLabel}
              </text>
              <text
                className="rhm-da-axis-label"
                transform={`translate(16 ${PAD_TOP + PLOT_H / 2}) rotate(-90)`}
                textAnchor="middle"
              >
                {yLabel}
              </text>

              <g clipPath={`url(#${clipId})`}>
                {fit.ok &&
                fit.xMin !== null &&
                fit.xMax !== null &&
                lineStartY !== null &&
                lineEndY !== null ? (
                  <line
                    className="rhm-da-fit-line"
                    data-fit-line
                    x1={mapScale(fit.xMin, xDomain, 'linear', PAD_LEFT, PAD_LEFT + PLOT_W)}
                    y1={mapScale(lineStartY, yDomain, 'linear', PAD_TOP + PLOT_H, PAD_TOP)}
                    x2={mapScale(fit.xMax, xDomain, 'linear', PAD_LEFT, PAD_LEFT + PLOT_W)}
                    y2={mapScale(lineEndY, yDomain, 'linear', PAD_TOP + PLOT_H, PAD_TOP)}
                  />
                ) : null}

                {showReadingMarker && inverse.value !== null && typeof reading === 'number' ? (
                  <>
                    <line
                      className="rhm-da-reading-guide"
                      x1={PAD_LEFT}
                      x2={mapScale(inverse.value, xDomain, 'linear', PAD_LEFT, PAD_LEFT + PLOT_W)}
                      y1={mapScale(reading, yDomain, 'linear', PAD_TOP + PLOT_H, PAD_TOP)}
                      y2={mapScale(reading, yDomain, 'linear', PAD_TOP + PLOT_H, PAD_TOP)}
                    />
                    <line
                      className="rhm-da-reading-guide"
                      x1={mapScale(inverse.value, xDomain, 'linear', PAD_LEFT, PAD_LEFT + PLOT_W)}
                      x2={mapScale(inverse.value, xDomain, 'linear', PAD_LEFT, PAD_LEFT + PLOT_W)}
                      y1={mapScale(reading, yDomain, 'linear', PAD_TOP + PLOT_H, PAD_TOP)}
                      y2={PAD_TOP + PLOT_H}
                    />
                    <circle
                      className="rhm-da-reading-marker"
                      cx={mapScale(inverse.value, xDomain, 'linear', PAD_LEFT, PAD_LEFT + PLOT_W)}
                      cy={mapScale(reading, yDomain, 'linear', PAD_TOP + PLOT_H, PAD_TOP)}
                      r={5.5}
                    >
                      <title>{`${t('Inverse estimate', '反算值')}: ${formatNumberValue(inverse.value, digits)}${unitSuffix}`}</title>
                    </circle>
                  </>
                ) : null}

                {fit.points.map((pt) => {
                  const cx = mapScale(pt.x, xDomain, 'linear', PAD_LEFT, PAD_LEFT + PLOT_W);
                  const cy = mapScale(pt.y, yDomain, 'linear', PAD_TOP + PLOT_H, PAD_TOP);
                  return (
                    <circle
                      key={`${pt.index}-${pt.id}`}
                      className="rhm-da-point"
                      cx={cx}
                      cy={cy}
                      r={4.5}
                    >
                      <title>{`${pt.id}: (${formatNumberValue(pt.x, digits)}, ${formatNumberValue(pt.y, digits)})`}</title>
                    </circle>
                  );
                })}
              </g>
            </svg>
          </div>
          <figcaption className="rhm-da-caption">{accessibleSummary}</figcaption>
        </figure>
      ) : (
        <p className="rhm-da-empty">
          {t(
            'No active data points remain. Restore excluded samples to compute a calibration curve.',
            '当前无有效数据点。请取消排除样品以恢复校准曲线计算。',
          )}
        </p>
      )}

      <p className="rhm-da-equation">
        {fit.ok
          ? equation
          : t('Model cleared: insufficient valid data for regression.', '已清空拟合模型：当前数据不足以计算回归。')}
      </p>

      <dl className="rhm-da-metrics">
        <div className="rhm-da-metric">
          <dt>{t('Slope (m)', '斜率 (m)')}</dt>
          <dd>{formatNumberValue(fit.slope, digits)}</dd>
        </div>
        <div className="rhm-da-metric">
          <dt>{t('Intercept (b)', '截距 (b)')}</dt>
          <dd>{formatNumberValue(fit.intercept, digits)}</dd>
        </div>
        <div className="rhm-da-metric">
          <dt>R²</dt>
          <dd>{formatNumberValue(fit.r2, digits)}</dd>
        </div>
        <div className="rhm-da-metric">
          <dt>SSE</dt>
          <dd>{formatNumberValue(fit.sse, digits)}</dd>
        </div>
        <div className="rhm-da-metric">
          <dt>{t('Active pairs (n)', '有效对数 (n)')}</dt>
          <dd>{fit.n}</dd>
        </div>
        <div className="rhm-da-metric">
          <dt>{t('Calibration range', '校准范围')}</dt>
          <dd>{rangeText}</dd>
        </div>
      </dl>

      {reading !== null || minSlope !== null ? (
        <div className="rhm-da-inverse" data-inverse-panel>
          <div>
            <span>
              {t('Unknown reading', '未知读数')}: <strong>{formatNumberValue(reading, digits)}</strong>
              {yUnit.trim() ? ` ${yUnit.trim()}` : ''} →{' '}
            </span>
            <span className="rhm-da-inverse-value">
              {inverse?.usable && inverse.value !== null
                ? `${formatNumberValue(inverse.value, digits)}${unitSuffix}`
                : '—'}
            </span>
            {minSlope !== null ? (
              <span className="rhm-da-meta">
                {' '}({t('min |slope|', '最小 |斜率|')}: {formatNumberValue(minSlope, digits)})
              </span>
            ) : null}
          </div>
          {inverse?.usable ? (
            inverse.extrapolated ? (
              <span className="rhm-da-badge rhm-da-badge-warning" data-extrapolation-badge>
                {t(
                  `Extrapolated (${inverse.direction === 'below' ? 'below' : 'above'} ${rangeText})`,
                  `外推（${inverse.direction === 'below' ? '低于' : '高于'}校准范围 ${rangeText}）`,
                )}
              </span>
            ) : (
              <span className="rhm-da-badge rhm-da-badge-ok">
                {t('In range', '在校准范围内')}
              </span>
            )
          ) : inverse?.reason === 'slopeBelowMinimum' ? (
            <span className="rhm-da-badge rhm-da-badge-warning">
              {t('Slope below threshold', '斜率低于最小阈值')}
            </span>
          ) : (
            <span className="rhm-da-badge">
              {t('Inverse unavailable', '反算不可用')}
            </span>
          )}
        </div>
      ) : null}

      {fit.skippedRows.length > 0 ? (
        <ul className="rhm-da-diag-list" aria-label={t('Skipped rows', '跳过的数据行')}>
          {fit.skippedRows.map((row) => (
            <li key={`${row.index}-${row.id}`}>
              {t('Skipped', '跳过')} <strong>{row.id}</strong>: {skippedReasonText(row.reason, locale)}
            </li>
          ))}
        </ul>
      ) : null}

      {showResiduals && hasPoints ? (
        <div className="rhm-da-table-wrap">
          <table className="rhm-da-table" aria-label={t('Residuals table', '残差表')}>
            <thead>
              <tr>
                <th>{idCol}</th>
                <th>{xCol}</th>
                <th>{yCol}</th>
                <th>{t('Predicted', '预测值')}</th>
                <th>{t('Residual', '残差')}</th>
              </tr>
            </thead>
            <tbody>
              {fit.points.map((pt) => (
                <tr key={`${pt.index}-${pt.id}`}>
                  <td>{pt.id}</td>
                  <td>{formatNumberValue(pt.x, digits)}</td>
                  <td>{formatNumberValue(pt.y, digits)}</td>
                  <td>{formatNumberValue(pt.predicted, digits)}</td>
                  <td>{formatNumberValue(pt.residual, digits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {showExport && !isStatic && hasPoints ? (
        <div className="rhm-da-controls">
          <label className="rhm-da-check">
            <input
              type="checkbox"
              checked={protectCsv}
              onChange={(event) => onToggleProtect?.(event.target.checked)}
            />
            <span>
              {t('Protect spreadsheet formula cells', '启用电子表格公式防护')}
              {protectCsv && protectedCount > 0 ? ` (${protectedCount})` : ''}
            </span>
          </label>
          <button type="button" className="rhm-da-button" onClick={handleDownload}>
            {t('Download residuals CSV', '下载残差 CSV')}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function CalibrationReportView(context: CalibrationReportContext) {
  const { props } = context;
  const table = props.rows;
  const xCol = props.x ?? 'x';
  const yCol = props.y ?? 'y';
  const idCol = props['id-col'] ?? 'id';
  const reading = props.reading;
  const minSlope = props['min-slope'];
  const clipId = useId();
  const [protectCsv, setProtectCsv] = useState(false);

  // Separate fit computation from reading updates so adjusting unknown reading reuses fit.
  const fit = useMemo(
    () => (table ? computeLinearFit(table, xCol, yCol, idCol) : null),
    [table, xCol, yCol, idCol],
  );
  const inverse = useMemo(
    () => (fit ? invertLinearFit(fit, reading, minSlope) : null),
    [fit, reading, minSlope],
  );

  return (
    <CalibrationBody
      context={context}
      table={table}
      fit={fit}
      inverse={inverse}
      isStatic={context.mode === 'static'}
      clipId={`da-cal-${clipId.replace(/[^a-zA-Z0-9_-]/g, '')}`}
      protectCsv={protectCsv}
      onToggleProtect={setProtectCsv}
    />
  );
}

interface ScientificChartBodyProps {
  readonly context: ScientificChartContext;
  readonly table: LocalTable | null;
  readonly series: ScientificSeriesResult | null;
  readonly linearFit: LinearFitResult | null;
  readonly polyFit: PolynomialFitResult | null;
  readonly clipId: string;
}

function ScientificChartBody({
  context,
  table,
  series,
  linearFit,
  polyFit,
  clipId,
}: ScientificChartBodyProps) {
  const { locale, props } = context;
  const t = locale.t;
  const xCol = props.x ?? 'x';
  const yCol = props.y ?? 'y';
  const fitMode = props.fit ?? 'linear';
  const xScale: AxisScale = props['x-scale'] ?? 'linear';
  const yScale: AxisScale = props['y-scale'] ?? 'linear';
  const xLabel = props['x-label'] ?? xCol;
  const yLabel = props['y-label'] ?? yCol;
  const title = props.title ?? t('Scientific Chart', '科学绘图');
  const digits = props.digits ?? 4;

  if (!table || !series) {
    return (
      <section className="rhm-da-card" data-scientific-chart data-status="unavailable">
        <header className="rhm-da-header">
          <h3 className="rhm-da-title">{title}</h3>
        </header>
        <p className="rhm-da-empty">{t('No table data available.', '暂无可用表格数据。')}</p>
      </section>
    );
  }

  if (!series.ok) {
    return (
      <section className="rhm-da-card" data-scientific-chart data-status={series.status}>
        <header className="rhm-da-header">
          <h3 className="rhm-da-title">{title}</h3>
        </header>
        <p className="rhm-da-banner rhm-da-banner-danger" role="status">
          {series.message ?? t('Invalid chart configuration.', '图表配置无效。')}
        </p>
      </section>
    );
  }

  const hasPoints = series.points.length > 0 && series.xBounds !== null && series.yBounds !== null;
  const xDomain = hasPoints
    ? padDomain(series.xBounds[0], series.xBounds[1], xScale, 0.08)
    : padDomain(xScale === 'log' ? 1 : 0, 10, xScale, 0);
  const yDomain = hasPoints
    ? padDomain(series.yBounds[0], series.yBounds[1], yScale, 0.1)
    : padDomain(yScale === 'log' ? 1 : 0, 10, yScale, 0);
  const xTicks = computeAxisTicks(xDomain[0], xDomain[1], xScale, 5);
  const yTicks = computeAxisTicks(yDomain[0], yDomain[1], yScale, 5);

  const activeFitOk =
    fitMode === 'linear' ? Boolean(linearFit?.ok) : fitMode === 'poly2' || fitMode === 'poly3' ? Boolean(polyFit?.ok) : false;

  const fitEquation =
    fitMode === 'linear' && linearFit?.ok
      ? `${formatLinearEquation(linearFit, digits)} · R² = ${formatNumberValue(linearFit.r2, digits)}`
      : (fitMode === 'poly2' || fitMode === 'poly3') && polyFit?.ok
        ? `${formatPolynomialEquation(polyFit, digits)} · R² = ${formatNumberValue(polyFit.r2, digits)}`
        : null;

  const fitWarning =
    fitMode === 'linear' && linearFit && !linearFit.ok
      ? statusMessage(linearFit.status, locale)
      : (fitMode === 'poly2' || fitMode === 'poly3') && polyFit && !polyFit.ok
        ? (polyFit.message ?? t('Polynomial fit unavailable.', '多项式拟合不可用。'))
        : null;

  let curvePoints = '';
  if (
    fitMode === 'linear' &&
    linearFit?.ok &&
    linearFit.xMin !== null &&
    linearFit.xMax !== null
  ) {
    const samples = 48;
    const coords: string[] = [];
    for (let i = 0; i <= samples; i += 1) {
      const frac = i / samples;
      const vx =
        xScale === 'log' && linearFit.xMin > 0 && linearFit.xMax > 0
          ? Math.pow(10, Math.log10(linearFit.xMin) + frac * (Math.log10(linearFit.xMax) - Math.log10(linearFit.xMin)))
          : linearFit.xMin + frac * (linearFit.xMax - linearFit.xMin);
      const vy = predictLinearFit(linearFit, vx);
      if (vy === null) continue;
      if (yScale === 'log' && vy <= 0) continue;
      const px = mapScale(vx, xDomain, xScale, PAD_LEFT, PAD_LEFT + PLOT_W);
      const py = mapScale(vy, yDomain, yScale, PAD_TOP + PLOT_H, PAD_TOP);
      if (Number.isFinite(px) && Number.isFinite(py)) coords.push(`${px.toFixed(2)},${py.toFixed(2)}`);
    }
    curvePoints = coords.join(' ');
  } else if (
    (fitMode === 'poly2' || fitMode === 'poly3') &&
    polyFit?.ok &&
    polyFit.xMin !== null &&
    polyFit.xMax !== null
  ) {
    const samples = 64;
    const coords: string[] = [];
    for (let i = 0; i <= samples; i += 1) {
      const frac = i / samples;
      const vx =
        xScale === 'log' && polyFit.xMin > 0 && polyFit.xMax > 0
          ? Math.pow(10, Math.log10(polyFit.xMin) + frac * (Math.log10(polyFit.xMax) - Math.log10(polyFit.xMin)))
          : polyFit.xMin + frac * (polyFit.xMax - polyFit.xMin);
      const vy = evaluatePolynomialFit(polyFit, vx);
      if (vy === null) continue;
      if (yScale === 'log' && vy <= 0) continue;
      const px = mapScale(vx, xDomain, xScale, PAD_LEFT, PAD_LEFT + PLOT_W);
      const py = mapScale(vy, yDomain, yScale, PAD_TOP + PLOT_H, PAD_TOP);
      if (Number.isFinite(px) && Number.isFinite(py)) coords.push(`${px.toFixed(2)},${py.toFixed(2)}`);
    }
    curvePoints = coords.join(' ');
  }

  const summary = fitEquation
    ? `${title} (${fitMode}, x:${xScale}, y:${yScale}, n=${series.points.length}): ${fitEquation}.`
    : `${title} (${fitMode}, x:${xScale}, y:${yScale}, n=${series.points.length}).`;

  return (
    <section
      className="rhm-da-card"
      data-scientific-chart
      data-fit={fitMode}
      data-fit-ok={activeFitOk ? 'true' : 'false'}
      data-x-scale={xScale}
      data-y-scale={yScale}
      data-n={String(series.points.length)}
      data-log-excluded={String(series.logExcludedRows.length)}
      data-error-warnings={String(series.errorWarnings.length)}
    >
      <header className="rhm-da-header">
        <h3 className="rhm-da-title">{title}</h3>
        <span className="rhm-da-meta">
          {fitMode} · x:{xScale} / y:{yScale} · n = {series.points.length}
        </span>
      </header>

      {fitWarning ? (
        <p className="rhm-da-banner rhm-da-banner-warning" role="status">
          {fitWarning}
        </p>
      ) : null}

      {hasPoints ? (
        <figure className="rhm-da-figure">
          <div className="rhm-da-plot-wrap">
            <svg
              className="rhm-da-svg"
              viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
              role="img"
              aria-label={summary}
            >
              <title>{title}</title>
              <desc>{summary}</desc>
              <defs>
                <clipPath id={clipId}>
                  <rect x={PAD_LEFT} y={PAD_TOP} width={PLOT_W} height={PLOT_H} />
                </clipPath>
              </defs>

              {yTicks.map((tick, idx) => {
                const py = mapScale(tick, yDomain, yScale, PAD_TOP + PLOT_H, PAD_TOP);
                if (!Number.isFinite(py)) return null;
                return (
                  <g key={`yg-${idx}`}>
                    <line
                      className="rhm-da-grid"
                      x1={PAD_LEFT}
                      x2={PAD_LEFT + PLOT_W}
                      y1={py}
                      y2={py}
                    />
                    <text
                      className="rhm-da-tick-text"
                      x={PAD_LEFT - 8}
                      y={py + 4}
                      textAnchor="end"
                    >
                      {formatAxisTick(tick, yScale)}
                    </text>
                  </g>
                );
              })}

              {xTicks.map((tick, idx) => {
                const px = mapScale(tick, xDomain, xScale, PAD_LEFT, PAD_LEFT + PLOT_W);
                if (!Number.isFinite(px)) return null;
                return (
                  <g key={`xg-${idx}`}>
                    <line
                      className="rhm-da-grid"
                      x1={px}
                      x2={px}
                      y1={PAD_TOP}
                      y2={PAD_TOP + PLOT_H}
                    />
                    <text
                      className="rhm-da-tick-text"
                      x={px}
                      y={PAD_TOP + PLOT_H + 18}
                      textAnchor="middle"
                    >
                      {formatAxisTick(tick, xScale)}
                    </text>
                  </g>
                );
              })}

              <line
                className="rhm-da-axis"
                x1={PAD_LEFT}
                x2={PAD_LEFT}
                y1={PAD_TOP}
                y2={PAD_TOP + PLOT_H}
              />
              <line
                className="rhm-da-axis"
                x1={PAD_LEFT}
                x2={PAD_LEFT + PLOT_W}
                y1={PAD_TOP + PLOT_H}
                y2={PAD_TOP + PLOT_H}
              />

              <text
                className="rhm-da-axis-label"
                x={PAD_LEFT + PLOT_W / 2}
                y={SVG_HEIGHT - 10}
                textAnchor="middle"
              >
                {xLabel}
              </text>
              <text
                className="rhm-da-axis-label"
                transform={`translate(16 ${PAD_TOP + PLOT_H / 2}) rotate(-90)`}
                textAnchor="middle"
              >
                {yLabel}
              </text>

              <g clipPath={`url(#${clipId})`}>
                {curvePoints ? (
                  <polyline className="rhm-da-fit-line" data-fit-curve points={curvePoints} />
                ) : null}

                {series.points.map((pt) => {
                  const px = mapScale(pt.x, xDomain, xScale, PAD_LEFT, PAD_LEFT + PLOT_W);
                  const py = mapScale(pt.y, yDomain, yScale, PAD_TOP + PLOT_H, PAD_TOP);
                  if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
                  const errHi =
                    pt.error !== null ? mapScale(pt.y + pt.error, yDomain, yScale, PAD_TOP + PLOT_H, PAD_TOP) : null;
                  const errLo =
                    pt.error !== null && !pt.errorCrossesZero
                      ? mapScale(pt.y - pt.error, yDomain, yScale, PAD_TOP + PLOT_H, PAD_TOP)
                      : PAD_TOP + PLOT_H;
                  return (
                    <g key={`${pt.index}-${pt.id}`}>
                      {pt.error !== null && errHi !== null && Number.isFinite(errHi) && Number.isFinite(errLo) ? (
                        <g className="rhm-da-error-bar" data-error-bar>
                          <line x1={px} x2={px} y1={errLo} y2={errHi} />
                          <line x1={px - 4} x2={px + 4} y1={errHi} y2={errHi} />
                          {!pt.errorCrossesZero ? (
                            <line x1={px - 4} x2={px + 4} y1={errLo} y2={errLo} />
                          ) : null}
                        </g>
                      ) : null}
                      <circle className="rhm-da-point" cx={px} cy={py} r={4.2}>
                        <title>
                          {`${pt.id}: (${formatNumberValue(pt.x, digits)}, ${formatNumberValue(pt.y, digits)})` +
                            (pt.error !== null ? ` ± ${formatNumberValue(pt.error, digits)}` : '')}
                        </title>
                      </circle>
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>
          <figcaption className="rhm-da-caption">{summary}</figcaption>
        </figure>
      ) : (
        <p className="rhm-da-empty">
          {t('No plottable points under the current scale settings.', '当前坐标轴设置下没有可绘制的数据点。')}
        </p>
      )}

      {fitEquation ? <p className="rhm-da-equation">{fitEquation}</p> : null}

      {series.logExcludedRows.length > 0 ? (
        <ul className="rhm-da-diag-list" data-log-diagnostics aria-label={t('Non-positive log-scale rows', '对数轴跳过的非正数行')}>
          {series.logExcludedRows.map((row) => (
            <li key={`${row.index}-${row.id}`}>
              {t('Excluded by log scale', '对数轴已跳过')} <strong>{row.id}</strong> ({row.x}, {row.y}):{' '}
              {row.reason === 'nonPositiveBoth'
                ? t('X and Y must be > 0', 'X 与 Y 必须大于 0')
                : row.reason === 'nonPositiveX'
                  ? t('X must be > 0', 'X 必须大于 0')
                  : t('Y must be > 0', 'Y 必须大于 0')}
            </li>
          ))}
        </ul>
      ) : null}

      {series.errorWarnings.length > 0 ? (
        <ul className="rhm-da-diag-list" data-error-diagnostics aria-label={t('Error bar warnings', '误差棒警告')}>
          {series.errorWarnings.map((warn) => (
            <li key={`${warn.index}-${warn.id}-${warn.reason}`}>
              {t('Row', '行')} <strong>{warn.id}</strong>:{' '}
              {warn.reason === 'negativeError'
                ? t(`negative error (${warn.value}) ignored`, `负误差值（${warn.value}）已忽略`)
                : warn.reason === 'errorCrossesZero'
                  ? t('lower error bar crosses zero on log scale', '对数轴下误差棒下端小于等于 0')
                  : t('non-finite error ignored', '非有限误差值已忽略')}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function ScientificChartView(context: ScientificChartContext) {
  const { props } = context;
  const table = props.rows;
  const xCol = props.x ?? 'x';
  const yCol = props.y ?? 'y';
  const idCol = props['id-col'] ?? 'id';
  const errorCol = props['error-col'] ?? undefined;
  const fitMode = props.fit ?? 'linear';
  const xScale: AxisScale = props['x-scale'] ?? 'linear';
  const yScale: AxisScale = props['y-scale'] ?? 'linear';
  const clipId = useId();

  const series = useMemo(
    () =>
      table
        ? prepareScientificSeries(table, { xCol, yCol, idCol, errorCol, xScale, yScale })
        : null,
    [table, xCol, yCol, idCol, errorCol, xScale, yScale],
  );
  const linearFit = useMemo(
    () => (table && fitMode === 'linear' ? computeLinearFit(table, xCol, yCol, idCol) : null),
    [table, fitMode, xCol, yCol, idCol],
  );
  const polyFit = useMemo(
    () =>
      table && (fitMode === 'poly2' || fitMode === 'poly3')
        ? computePolynomialFit(table, xCol, yCol, fitMode === 'poly2' ? 2 : 3, idCol)
        : null,
    [table, fitMode, xCol, yCol, idCol],
  );

  return (
    <ScientificChartBody
      context={context}
      table={table}
      series={series}
      linearFit={linearFit}
      polyFit={polyFit}
      clipId={`da-sci-${clipId.replace(/[^a-zA-Z0-9_-]/g, '')}`}
    />
  );
}

function TableExportView(context: TableExportContext) {
  const { locale, props } = context;
  const t = locale.t;
  const table = props.rows;
  const filename = sanitizeFilename(props.filename);
  const label = props.label ?? t('Export CSV', '导出 CSV');
  const [protectCsv, setProtectCsv] = useState(props['spreadsheet-protect'] === true);

  const rowCount = table?.rows.length ?? 0;
  const colCount = table?.fields.length ?? 0;
  const protectedCount = useMemo(
    () => (table ? countSpreadsheetProtectedCells(table) : 0),
    [table],
  );

  const handleExport = (): void => {
    if (!table || context.mode === 'static' || context.disabled) return;
    const { csv } = serializeTableToCsv(table, { spreadsheetProtect: protectCsv });
    triggerCsvDownload(csv, filename);
  };

  return (
    <section
      className="rhm-da-card"
      data-table-export
      data-rows={String(rowCount)}
      data-cols={String(colCount)}
    >
      <div className="rhm-da-export-row">
        <div>
          <strong className="rhm-da-title">{filename}</strong>
          <div className="rhm-da-meta">
            {rowCount} {t('rows', '行')} × {colCount} {t('columns', '列')}
            {protectCsv && protectedCount > 0
              ? ` · ${protectedCount} ${t('cell(s) formula-protected', '个文本单元格启用防护')}`
              : ''}
          </div>
        </div>
        <div className="rhm-da-controls">
          <label className="rhm-da-check">
            <input
              type="checkbox"
              checked={protectCsv}
              disabled={!table || context.disabled}
              onChange={(event) => setProtectCsv(event.target.checked)}
            />
            <span>{t('Spreadsheet protection', '电子表格防护')}</span>
          </label>
          <button
            type="button"
            className="rhm-da-button"
            disabled={!table || context.disabled || context.mode === 'static'}
            onClick={handleExport}
          >
            {label}
          </button>
        </div>
      </div>
    </section>
  );
}

export const calibrationReportReactComponent = defineReactComponent(calibrationReport, {
  render: CalibrationReportView,
  renderStatic(context) {
    const { props } = context;
    const table = props.rows;
    const xCol = props.x ?? 'x';
    const yCol = props.y ?? 'y';
    const idCol = props['id-col'] ?? 'id';
    const fit = table ? computeLinearFit(table, xCol, yCol, idCol) : null;
    const inverse = fit ? invertLinearFit(fit, props.reading, props['min-slope']) : null;
    const clipId = deterministicClipId(
      'da-cal-static',
      `${props.title ?? ''}|${xCol}|${yCol}|${fit?.n ?? 0}|${fit?.xMin ?? ''}|${fit?.xMax ?? ''}`,
    );
    return (
      <CalibrationBody
        context={context}
        table={table}
        fit={fit}
        inverse={inverse}
        isStatic
        clipId={clipId}
        protectCsv={false}
      />
    );
  },
});

export const scientificChartReactComponent = defineReactComponent(scientificChart, {
  render: ScientificChartView,
  renderStatic(context) {
    const { props } = context;
    const table = props.rows;
    const xCol = props.x ?? 'x';
    const yCol = props.y ?? 'y';
    const idCol = props['id-col'] ?? 'id';
    const errorCol = props['error-col'] ?? undefined;
    const fitMode = props.fit ?? 'linear';
    const xScale: AxisScale = props['x-scale'] ?? 'linear';
    const yScale: AxisScale = props['y-scale'] ?? 'linear';
    const series = table
      ? prepareScientificSeries(table, { xCol, yCol, idCol, errorCol, xScale, yScale })
      : null;
    const linearFit = table && fitMode === 'linear' ? computeLinearFit(table, xCol, yCol, idCol) : null;
    const polyFit =
      table && (fitMode === 'poly2' || fitMode === 'poly3')
        ? computePolynomialFit(table, xCol, yCol, fitMode === 'poly2' ? 2 : 3, idCol)
        : null;
    const clipId = deterministicClipId(
      'da-sci-static',
      `${props.title ?? ''}|${xCol}|${yCol}|${fitMode}|${xScale}|${yScale}|${series?.points.length ?? 0}`,
    );
    return (
      <ScientificChartBody
        context={context}
        table={table}
        series={series}
        linearFit={linearFit}
        polyFit={polyFit}
        clipId={clipId}
      />
    );
  },
});

export const tableExportReactComponent = defineReactComponent(tableExport, {
  render: TableExportView,
  renderStatic(context) {
    const { locale, props } = context;
    const t = locale.t;
    const table = props.rows;
    const filename = sanitizeFilename(props.filename);
    const rowCount = table?.rows.length ?? 0;
    const colCount = table?.fields.length ?? 0;
    const protectedCount = table ? countSpreadsheetProtectedCells(table) : 0;
    return (
      <section
        className="rhm-da-card"
        data-table-export
        data-rows={String(rowCount)}
        data-cols={String(colCount)}
      >
        <div className="rhm-da-export-row">
          <div>
            <strong className="rhm-da-title">{filename}</strong>
            <div className="rhm-da-meta">
              {rowCount} {t('rows', '行')} × {colCount} {t('columns', '列')}
              {props['spreadsheet-protect'] === true && protectedCount > 0
                ? ` · ${protectedCount} ${t('cell(s) formula-protected', '个文本单元格启用防护')}`
                : ''}
            </div>
          </div>
          <span className="rhm-da-badge">{t('CSV snapshot metadata', 'CSV 快照信息')}</span>
        </div>
      </section>
    );
  },
});

/** React preset pairing the semantic preset with implementations and inline CSS. */
export const dataAnalysisReactPreset = defineReactPreset({
  protocol: 'rhemlet-react-preset/v1',
  preset: dataAnalysisPreset,
  components: [
    calibrationReportReactComponent,
    scientificChartReactComponent,
    tableExportReactComponent,
  ],
  resources: [{ id: DATA_ANALYSIS_CSS_ID, css: componentCssText }],
});
