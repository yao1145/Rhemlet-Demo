# Dependency inventory

**English** · [中文](README-ch.md)

The Demo currently pins content-addressed candidate archives for the engine and editor in `vendor/`. The editor analysis Worker was built against the same engine archive.

These candidates use reactive-md 0.12.2 at `505dae8` and reactive-md-editor 0.5.2 at `cb25425`. Build and pack the engine first, update the editor’s dependency and lockfile, then install and pack the editor.

- `reactive-md-0.12.2-e8c7d9319685.tgz` · reactive-md@0.12.2: `e8c7d93196859975951a0ebd53ff564d8f7d93e4409920ba1fe093d078f62d93`
- `reactive-md-editor-0.5.2-b9ad1875751d.tgz` · reactive-md-editor@0.5.2: `b9ad1875751de60ab716d1de971945ec6cf87ce21cef87b915cac6ac6b2796da`

## Private fixtures

These content-addressed archives cover the installed discount selector and the example theme and games. The production site discovers local extension source under [plugin/](../plugin/README.md) and [theme/](../theme/README.md). The fixture archives are for checks, not distribution as npm packages.

- `reactive-md-discount-selector-0.1.0-86e6a0819daf.tgz` · reactive-md-discount-selector@0.1.0: `86e6a0819daf290dd1ef66ce6130605c84017f8db22925596f02c3626187a179`
- `reactive-md-game-2048-package-0.1.1-865bc9784b57.tgz` · reactive-md-game-2048-package@0.1.1: `865bc9784b572e888cb0237b021f68150cd72b56986e5061b6b770867518b365`
- `reactive-md-tetris-package-0.1.1-5383b287b42b.tgz` · reactive-md-tetris-package@0.1.1: `5383b287b42b41b0b309db6626893f15dc70a2eedcec86f07453302cac432edd`
- `reactive-md-sci-fi-theme-1.0.1-c36361bcaae8.tgz` · reactive-md-sci-fi-theme@1.0.1: `c36361bcaae806dfc23cd38e5d6f51ed9c751537611e7d4d0470c65e9c145291`

See the [dependency update guide](../docs/candidate-package-updates-en.md).
