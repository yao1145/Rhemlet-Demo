/**
 * Node/SSR entry. Built by `scripts/build.mjs`; uses only public
 * `@rhemlet/engine` entries.
 */
export {
  calibrationReportReactComponent,
  componentCss,
  dataAnalysisReactPreset,
  scientificChartReactComponent,
  tableExportReactComponent,
} from './components';
export type {
  CalibrationReportContext,
  ScientificChartContext,
  TableExportContext,
} from './components';
export { dataAnalysisReactPreset as default } from './components';
export {
  calibrationReport,
  calibrationReportDefinition,
  calibrationReportProps,
  DATA_ANALYSIS_CSS_ID,
  DATA_ANALYSIS_PRESET_ID,
  DATA_ANALYSIS_VERSION,
  dataAnalysisPreset,
  scientificChart,
  scientificChartDefinition,
  scientificChartProps,
  tableExport,
  tableExportDefinition,
  tableExportProps,
} from './manifests';
export {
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
} from './analysis-engine';
export type {
  AxisScale,
  CsvSerializeOptions,
  CsvSerializeResult,
  ErrorWarningRow,
  InverseReason,
  LinearFitPoint,
  LinearFitResult,
  LinearFitStatus,
  LinearInverseResult,
  LogExcludedRow,
  PolynomialFitPoint,
  PolynomialFitResult,
  PolynomialFitStatus,
  ScientificPoint,
  ScientificSeriesResult,
  SkippedRow,
} from './analysis-engine';
