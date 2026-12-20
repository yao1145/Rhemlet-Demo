# Dependency inventory

**English** · [中文](README-ch.md)

The Demo currently pins content-addressed candidate archives for the engine and editor in `vendor/`. The editor analysis Worker was built against the same engine archive.

- `reactive-md-0.12.0-38e121a86481.tgz` · reactive-md@0.12.0: `38e121a86481ba35d949b538eba44f3a856157365255fa307b8fdc778f5d3971`
- `reactive-md-editor-0.5.0-b1156b7d6dd3.tgz` · reactive-md-editor@0.5.0: `b1156b7d6dd3677172fb54f1e33ad72fc20864854f9604fcae302733dae5ad08`

## Private fixtures

These content-addressed archives cover the installed discount selector and the example theme and games. The production site discovers local extension source under [plugin/](../plugin/README.md) and [theme/](../theme/README.md). The fixture archives are for checks, not distribution as npm packages.

- `reactive-md-discount-selector-0.1.0-19538d67e2d6.tgz` · reactive-md-discount-selector@0.1.0: `19538d67e2d6db99dfb4b69fbfbae0865f8a663022e694bc87cd608a64f8111b`
- `reactive-md-game-2048-package-0.1.1-865bc9784b57.tgz` · reactive-md-game-2048-package@0.1.1: `865bc9784b572e888cb0237b021f68150cd72b56986e5061b6b770867518b365`
- `reactive-md-tetris-package-0.1.1-5383b287b42b.tgz` · reactive-md-tetris-package@0.1.1: `5383b287b42b41b0b309db6626893f15dc70a2eedcec86f07453302cac432edd`
- `reactive-md-sci-fi-theme-1.0.1-c36361bcaae8.tgz` · reactive-md-sci-fi-theme@1.0.1: `c36361bcaae806dfc23cd38e5d6f51ed9c751537611e7d4d0470c65e9c145291`

See the [dependency update guide](../docs/candidate-package-updates-en.md).
