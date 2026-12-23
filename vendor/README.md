# Dependency inventory

**English** · [中文](README-ch.md)

The Demo currently pins content-addressed candidate archives for the engine and editor in `vendor/`. The editor analysis Worker was built against the same engine archive.

For this cloud candidate, the engine source is `7bc4a8e`; the editor source is `4e32034`. Build and pack the engine first. Point the editor’s vendored development dependency and lockfile at the resulting archive, install with `npm ci --strict-peer-deps`, then run `npm pack` in the editor. The two SHA-256 values below identify the exact bytes used by the Demo; this is not an npm release.

- `reactive-md-0.12.1-ea4da553ea04.tgz` · reactive-md@0.12.1: `ea4da553ea04eacc962402cf65e071623dc8ffd2c635858a5b0e4cb12eac888b`
- `reactive-md-editor-0.5.1-53ae3c79db7e.tgz` · reactive-md-editor@0.5.1: `53ae3c79db7ef809cb3f4fb60847e049af8ffd2c3c6a6892d99ac19f32323516`

## Private fixtures

These content-addressed archives cover the installed discount selector and the example theme and games. The production site discovers local extension source under [plugin/](../plugin/README.md) and [theme/](../theme/README.md). The fixture archives are for checks, not distribution as npm packages.

- `reactive-md-discount-selector-0.1.0-5111ec823c01.tgz` · reactive-md-discount-selector@0.1.0: `5111ec823c012c2e4d1d64b63744f9304b52ee712271f3710fd7c3bb0bdc91a8`
- `reactive-md-game-2048-package-0.1.1-865bc9784b57.tgz` · reactive-md-game-2048-package@0.1.1: `865bc9784b572e888cb0237b021f68150cd72b56986e5061b6b770867518b365`
- `reactive-md-tetris-package-0.1.1-5383b287b42b.tgz` · reactive-md-tetris-package@0.1.1: `5383b287b42b41b0b309db6626893f15dc70a2eedcec86f07453302cac432edd`
- `reactive-md-sci-fi-theme-1.0.1-c36361bcaae8.tgz` · reactive-md-sci-fi-theme@1.0.1: `c36361bcaae806dfc23cd38e5d6f51ed9c751537611e7d4d0470c65e9c145291`

See the [dependency update guide](../docs/candidate-package-updates-en.md).
