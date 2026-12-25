# Dependency inventory

**English** · [中文](README-ch.md)

The Demo currently pins content-addressed candidate archives for the engine and editor in `vendor/`. The editor analysis Worker was built against the same engine archive.

- `reactive-md-0.12.1-669828aac2bd.tgz` · reactive-md@0.12.1: `669828aac2bdc04934d959706acad90fefe61a63d5f3dcd8759af3c95aa2ea88`
- `reactive-md-editor-0.5.1-148d8b48d8b5.tgz` · reactive-md-editor@0.5.1: `148d8b48d8b581033e5e33bc2a01d8bf13671d25870f9a3e1759a0590f35509e`

## Private fixtures

These content-addressed archives cover the installed discount selector and the example theme and games. The production site discovers local extension source under [plugin/](../plugin/README.md) and [theme/](../theme/README.md). The fixture archives are for checks, not distribution as npm packages.

- `reactive-md-discount-selector-0.1.0-5111ec823c01.tgz` · reactive-md-discount-selector@0.1.0: `5111ec823c012c2e4d1d64b63744f9304b52ee712271f3710fd7c3bb0bdc91a8`
- `reactive-md-game-2048-package-0.1.1-865bc9784b57.tgz` · reactive-md-game-2048-package@0.1.1: `865bc9784b572e888cb0237b021f68150cd72b56986e5061b6b770867518b365`
- `reactive-md-tetris-package-0.1.1-5383b287b42b.tgz` · reactive-md-tetris-package@0.1.1: `5383b287b42b41b0b309db6626893f15dc70a2eedcec86f07453302cac432edd`
- `reactive-md-sci-fi-theme-1.0.1-c36361bcaae8.tgz` · reactive-md-sci-fi-theme@1.0.1: `c36361bcaae806dfc23cd38e5d6f51ed9c751537611e7d4d0470c65e9c145291`

See the [dependency update guide](../docs/candidate-package-updates-en.md).
