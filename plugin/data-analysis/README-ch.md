# Rhemlet 数据分析组件包

[English](README.md) · **中文**

基于公开 `@rhemlet/engine` 扩展 SDK（`>=0.12.2`）的按需数据分析组件预设包（`rhemlet-market/data-analysis`）。与薄内核新增的数据变换与统计内建函数（`select`、`derive`、`variance`、`stddev`、`median`、`quantile`）及只读 `kind: 'table'` 属性配合，提供标准曲线校准、科学绘图与 RFC 4180 CSV 导出能力。

## 预设与组件

| 标签 | ID | 用途 |
| --- | --- | --- |
| `<calibration-report>` | `rhemlet-market/calibration-report` | 等权最小二乘线性回归（`y = mx + b`）、未知读数反算与外推警示、退化状态显式降级、残差表、SVG 图形与 CSV 导出。 |
| `<scientific-chart>` | `rhemlet-market/scientific-chart` | 支持非负对称误差棒、线性/对数坐标轴（含非正值诊断）以及 `none` / `linear` / `poly2` / `poly3` 拟合的 SVG 散点图。 |
| `<table-export>` | `rhemlet-market/table-export` | RFC 4180 UTF-8 CSV 导出，可选电子表格公式防护（仅改写风险字符串单元格，负数等数值保持原样）。 |

三个组件均使用 `as const` 声明类型化属性，支持 `{ interactive: true, static: true, ssr: true, offline: true }`、中英文创作元数据与完整的 `renderStatic` 静态输出，满足 SSR、静态 HTML 与打印要求。

## 使用

```tsx
import { createReactHost } from '@rhemlet/engine/react';
import dataAnalysisReactPreset from 'rhemlet-data-analysis-package/react';

export const host = createReactHost({ presets: ['default', dataAnalysisReactPreset] });
export const { config, reactConfig, resources } = host;
```

`host.config`（纯数据）用于 Worker、编辑器工具和 `compileLocal`；`host.reactConfig` 与 `host.resources` 用于 React 渲染、SSR 和导出。

不依赖 React 的纯计算 API 也从 `rhemlet-data-analysis-package/react` 导出：

- `computeLinearFit(table, xCol, yCol, idCol?)`
- `predictLinearFit(fit, x)`
- `invertLinearFit(fit, reading, minAbsSlope?)`
- `computePolynomialFit(table, xCol, yCol, degree, idCol?)`
- `evaluatePolynomialFit(fit, x)`
- `prepareScientificSeries(table, options)`
- `serializeTableToCsv(table, options?)`
- `countSpreadsheetProtectedCells(table)`
- `buildResidualsTable(fit, xCol, yCol, idCol?)`

## 开发

```sh
npm run typecheck
npm run build   # 生成 dist/node、dist/types、dist/sample.rmdc、dist/harness.html 与 dist/offline-export.html
npm test        # 构建并运行 node --test test/analysis.test.mjs
```

`src/component.css` 样式严格限定在 `.local-document .rhm-da-*` 作用域内，使用 Rhemlet 语义主题 token 并通过 `dataAnalysisReactPreset` 内联注册，兼容明暗主题、375px 窄屏与打印模式。
