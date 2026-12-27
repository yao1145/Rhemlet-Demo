# Dependency inventory

**English** · [中文](README-ch.md)

The Demo currently pins content-addressed candidate archives for the engine and editor in `vendor/`. The editor analysis Worker was built against the same engine archive.

These candidates use @rhemlet/engine 0.12.2 and @rhemlet/editor 0.5.2 (Rhemlet rebrand). Build and pack the engine first, update the editor’s dependency and lockfile, then install and pack the editor.

- `rhemlet-engine-0.12.2-8843d8e069e1.tgz` · @rhemlet/engine@0.12.2: `8843d8e069e1c3dea9a1467aa8d2b1009ad9e0642d7801469203530085d5a957`
- `rhemlet-editor-0.5.2-e099b2ef63ea.tgz` · @rhemlet/editor@0.5.2: `e099b2ef63ea6b9b90b036c1aae18abd06a16a8bd03aea882d24f1f8e90f4f2d`

## Private fixtures

These content-addressed archives cover the installed discount selector and the example theme and games. The production site discovers local extension source under [plugin/](../plugin/README.md) and [theme/](../theme/README.md). The fixture archives are for checks, not distribution as npm packages.

- `rhemlet-discount-selector-0.1.0-507c8d2d038a.tgz` · rhemlet-discount-selector@0.1.0: `507c8d2d038a78594753ed5b13e1832a04092057abd57b94d58ab37e7fa2db83`
- `rhemlet-game-2048-package-0.1.1-1c1982c8af38.tgz` · rhemlet-game-2048-package@0.1.1: `1c1982c8af387a4f03a16fbaebe1c659eac9bab23a6136da148a00b710c3af97`
- `rhemlet-tetris-package-0.1.1-65b912c370a7.tgz` · rhemlet-tetris-package@0.1.1: `65b912c370a7db42f83e0768c277ace7b9bf4e05d58eb088c6438f08d9ef99c9`
- `rhemlet-sci-fi-theme-1.0.1-f2b0870a5cdc.tgz` · rhemlet-sci-fi-theme@1.0.1: `f2b0870a5cdc8e5c08773a3ac8ffd82878ad10b0816340442467c1277bb9d6ef`

See the [dependency update guide](../docs/candidate-package-updates-en.md).
