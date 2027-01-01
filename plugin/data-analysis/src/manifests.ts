import {
  defineLocalComponent,
  defineLocalPreset,
  type LocalComponentDefinition,
  type LocalDeclaredComponent,
} from '@rhemlet/engine/sdk';

export const DATA_ANALYSIS_CSS_ID = 'rhemlet-market/data-analysis.css';
export const DATA_ANALYSIS_PRESET_ID = 'rhemlet-market/data-analysis';
export const DATA_ANALYSIS_VERSION = '0.1.0';

export const calibrationReportProps = {
  rows: {
    kind: 'table',
    required: true,
    description: {
      en: 'Read-only dataset or derived table expression containing numeric X and Y columns.',
      zh: '包含数值型 X 与 Y 列的只读数据集或派生表表达式。',
    },
  },
  x: {
    kind: 'string',
    static: true,
    required: true,
    description: {
      en: 'Numeric X column name.',
      zh: '数值型横坐标列名。',
    },
  },
  y: {
    kind: 'string',
    static: true,
    required: true,
    description: {
      en: 'Numeric Y column name.',
      zh: '数值型纵坐标列名。',
    },
  },
  'id-col': {
    kind: 'string',
    static: true,
    default: 'id',
    description: {
      en: 'Sample identifier column name.',
      zh: '样品标识列名。',
    },
  },
  reading: {
    kind: 'number',
    dynamic: true,
    description: {
      en: 'Unknown sample Y reading used for inverse calibration.',
      zh: '用于反算浓度的未知样品读数。',
    },
  },
  title: {
    kind: 'string',
    description: {
      en: 'Optional report heading.',
      zh: '可选报告标题。',
    },
  },
  'x-label': {
    kind: 'string',
    description: {
      en: 'Optional X axis label.',
      zh: '可选横轴名称。',
    },
  },
  'y-label': {
    kind: 'string',
    description: {
      en: 'Optional Y axis label.',
      zh: '可选纵轴名称。',
    },
  },
  'x-unit': {
    kind: 'string',
    description: {
      en: 'Optional X axis unit (e.g. mg/L).',
      zh: '可选横轴单位（如 mg/L）。',
    },
  },
  'y-unit': {
    kind: 'string',
    description: {
      en: 'Optional Y axis unit.',
      zh: '可选纵轴单位。',
    },
  },
  digits: {
    kind: 'number',
    integer: true,
    min: 0,
    max: 8,
    default: 4,
    description: {
      en: 'Decimal digits used for display formatting (0–8).',
      zh: '显示格式化的小数位数（0–8）。',
    },
  },
  'min-slope': {
    kind: 'number',
    dynamic: true,
    positive: true,
    description: {
      en: 'Optional minimum absolute slope required for inverse calibration.',
      zh: '可选反算所需的最小绝对斜率阈值。',
    },
  },
  'show-residuals': {
    kind: 'boolean',
    default: true,
    description: {
      en: 'Display the fitted predictions and residuals table.',
      zh: '显示预测值与残差表。',
    },
  },
  'show-export': {
    kind: 'boolean',
    default: true,
    description: {
      en: 'Show interactive CSV export controls for the fitted/residual table.',
      zh: '显示拟合与残差表的交互式 CSV 导出控件。',
    },
  },
} as const satisfies LocalComponentDefinition['props'];

export const calibrationReport: LocalDeclaredComponent<typeof calibrationReportProps> =
  defineLocalComponent<typeof calibrationReportProps>({
    id: 'rhemlet-market/calibration-report',
    name: 'calibration-report',
    version: DATA_ANALYSIS_VERSION,
    protocol: 'rhemlet-component/v1',
    form: 'leaf',
    props: calibrationReportProps,
    capabilities: { interactive: true, static: true, ssr: true, offline: true },
    authoring: {
      title: { en: 'Calibration report', zh: '线性校准报告' },
      description: {
        en: 'Render an equal-weight linear regression scatter plot, fit metrics, inverse calibration reading, residuals table, and CSV export.',
        zh: '渲染等权线性回归散点图、拟合指标、未知读数反算、残差表与 CSV 导出。',
      },
      category: 'data',
      insertText:
        '<calibration-report rows="{{ used }}" x="浓度" y="吸光度" id-col="id" reading="{{ reading }}" x-label="Concentration" y-label="Absorbance" x-unit="mg/L">',
    },
    styles: [DATA_ANALYSIS_CSS_ID],
  });

export const scientificChartProps = {
  rows: {
    kind: 'table',
    required: true,
    description: {
      en: 'Read-only dataset or derived table expression containing numeric X and Y columns.',
      zh: '包含数值型 X 与 Y 列的只读数据集或派生表表达式。',
    },
  },
  x: {
    kind: 'string',
    static: true,
    required: true,
    description: {
      en: 'Numeric X column name.',
      zh: '数值型横坐标列名。',
    },
  },
  y: {
    kind: 'string',
    static: true,
    required: true,
    description: {
      en: 'Numeric Y column name.',
      zh: '数值型纵坐标列名。',
    },
  },
  'id-col': {
    kind: 'string',
    static: true,
    default: 'id',
    description: {
      en: 'Sample identifier column name.',
      zh: '样品标识列名。',
    },
  },
  'error-col': {
    kind: 'string',
    static: true,
    description: {
      en: 'Optional non-negative symmetric Y error bar column name.',
      zh: '可选的非负对称纵轴误差棒列名。',
    },
  },
  fit: {
    kind: 'enum',
    static: true,
    enum: ['none', 'linear', 'poly2', 'poly3'],
    default: 'linear',
    description: {
      en: 'Fitted curve mode.',
      zh: '拟合曲线模式。',
    },
  },
  'x-scale': {
    kind: 'enum',
    static: true,
    enum: ['linear', 'log'],
    default: 'linear',
    description: {
      en: 'Horizontal axis scale.',
      zh: '横轴刻度类型。',
    },
  },
  'y-scale': {
    kind: 'enum',
    static: true,
    enum: ['linear', 'log'],
    default: 'linear',
    description: {
      en: 'Vertical axis scale.',
      zh: '纵轴刻度类型。',
    },
  },
  title: {
    kind: 'string',
    description: {
      en: 'Optional chart title.',
      zh: '可选图表标题。',
    },
  },
  'x-label': {
    kind: 'string',
    description: {
      en: 'Optional X axis label.',
      zh: '可选横轴名称。',
    },
  },
  'y-label': {
    kind: 'string',
    description: {
      en: 'Optional Y axis label.',
      zh: '可选纵轴名称。',
    },
  },
  digits: {
    kind: 'number',
    integer: true,
    min: 0,
    max: 8,
    default: 4,
    description: {
      en: 'Decimal digits used for display formatting (0–8).',
      zh: '显示格式化的小数位数（0–8）。',
    },
  },
} as const satisfies LocalComponentDefinition['props'];

export const scientificChart: LocalDeclaredComponent<typeof scientificChartProps> =
  defineLocalComponent<typeof scientificChartProps>({
    id: 'rhemlet-market/scientific-chart',
    name: 'scientific-chart',
    version: DATA_ANALYSIS_VERSION,
    protocol: 'rhemlet-component/v1',
    form: 'leaf',
    props: scientificChartProps,
    capabilities: { interactive: true, static: true, ssr: true, offline: true },
    authoring: {
      title: { en: 'Scientific chart', zh: '科学绘图' },
      description: {
        en: 'Render an SVG scatter plot with optional symmetric error bars, linear/log axes, and linear or degree-2/3 polynomial regression.',
        zh: '渲染支持对称误差棒、线性/对数坐标轴及线性或 2/3 次多项式拟合的 SVG 散点图。',
      },
      category: 'data',
      insertText:
        '<scientific-chart rows="{{ used }}" x="浓度" y="吸光度" fit="linear" x-scale="linear" y-scale="linear">',
    },
    styles: [DATA_ANALYSIS_CSS_ID],
  });

export const tableExportProps = {
  rows: {
    kind: 'table',
    required: true,
    description: {
      en: 'Read-only table expression to serialize as UTF-8 CSV.',
      zh: '需要导出为 UTF-8 CSV 的只读表表达式。',
    },
  },
  filename: {
    kind: 'string',
    default: 'export.csv',
    description: {
      en: 'Suggested download filename.',
      zh: '建议下载文件名。',
    },
  },
  label: {
    kind: 'string',
    default: 'Export CSV',
    description: {
      en: 'Button label and accessible name.',
      zh: '按钮文本与无障碍名称。',
    },
  },
  'spreadsheet-protect': {
    kind: 'boolean',
    default: false,
    description: {
      en: 'Default state of spreadsheet formula-injection protection for string cells.',
      zh: '默认是否对字符串单元格启用电子表格公式防护。',
    },
  },
} as const satisfies LocalComponentDefinition['props'];

export const tableExport: LocalDeclaredComponent<typeof tableExportProps> =
  defineLocalComponent<typeof tableExportProps>({
    id: 'rhemlet-market/table-export',
    name: 'table-export',
    version: DATA_ANALYSIS_VERSION,
    protocol: 'rhemlet-component/v1',
    form: 'leaf',
    props: tableExportProps,
    capabilities: { interactive: true, static: true, ssr: true, offline: true },
    authoring: {
      title: { en: 'Table CSV export', zh: '表格 CSV 导出' },
      description: {
        en: 'Export a read-only table snapshot as RFC 4180 UTF-8 CSV with optional spreadsheet text protection.',
        zh: '将只读表快照导出为 RFC 4180 UTF-8 CSV，并支持可选电子表格文本防护。',
      },
      category: 'data',
      insertText:
        '<table-export rows="{{ export_table }}" filename="export.csv" label="Export CSV">',
    },
    styles: [DATA_ANALYSIS_CSS_ID],
  });

export const calibrationReportDefinition: LocalComponentDefinition = calibrationReport;
export const scientificChartDefinition: LocalComponentDefinition = scientificChart;
export const tableExportDefinition: LocalComponentDefinition = tableExport;

export const dataAnalysisPreset = defineLocalPreset({
  protocol: 'rhemlet-preset/v1',
  id: DATA_ANALYSIS_PRESET_ID,
  version: DATA_ANALYSIS_VERSION,
  components: [calibrationReportDefinition, scientificChartDefinition, tableExportDefinition],
});
