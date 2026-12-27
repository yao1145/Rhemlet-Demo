# 依赖包清单

**中文** · [English](README.md)

当前 Demo 在 `vendor/` 中固定按内容寻址的引擎与编辑器候选归档。编辑器分析 Worker 使用同一份引擎归档构建。

引擎候选包基于 @rhemlet/engine 0.12.2，编辑器候选包基于 @rhemlet/editor 0.5.2（Rhemlet 品牌更名构建）。先构建并打包引擎，更新编辑器的依赖和锁文件，再安装依赖并打包编辑器。

- `rhemlet-engine-0.12.2-8843d8e069e1.tgz` · @rhemlet/engine@0.12.2: `8843d8e069e1c3dea9a1467aa8d2b1009ad9e0642d7801469203530085d5a957`
- `rhemlet-editor-0.5.2-e099b2ef63ea.tgz` · @rhemlet/editor@0.5.2: `e099b2ef63ea6b9b90b036c1aae18abd06a16a8bd03aea882d24f1f8e90f4f2d`

## 私有夹具

这些按内容寻址的归档用于验证已安装的折扣选择器、示例主题与游戏。生产站点从 [plugin/](../plugin/README-ch.md) 与 [theme/](../theme/README-ch.md) 发现本地扩展源码。夹具归档用于检查，不发布为 npm 包。

- `rhemlet-discount-selector-0.1.0-507c8d2d038a.tgz` · rhemlet-discount-selector@0.1.0: `507c8d2d038a78594753ed5b13e1832a04092057abd57b94d58ab37e7fa2db83`
- `rhemlet-game-2048-package-0.1.1-1c1982c8af38.tgz` · rhemlet-game-2048-package@0.1.1: `1c1982c8af387a4f03a16fbaebe1c659eac9bab23a6136da148a00b710c3af97`
- `rhemlet-tetris-package-0.1.1-65b912c370a7.tgz` · rhemlet-tetris-package@0.1.1: `65b912c370a7db42f83e0768c277ace7b9bf4e05d58eb088c6438f08d9ef99c9`
- `rhemlet-sci-fi-theme-1.0.1-f2b0870a5cdc.tgz` · rhemlet-sci-fi-theme@1.0.1: `f2b0870a5cdc8e5c08773a3ac8ffd82878ad10b0816340442467c1277bb9d6ef`

另见[依赖更新指南](../docs/candidate-package-updates-ch.md)。
