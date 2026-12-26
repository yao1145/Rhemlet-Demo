# Dependency inventory

**English** · [中文](README-ch.md)

The Demo currently pins content-addressed candidate archives for the engine and editor in `vendor/`. The editor analysis Worker was built against the same engine archive.

These candidates use reactive-md 0.12.2 at `5827d55` and reactive-md-editor 0.5.2 at `db442d2`. Build and pack the engine first, update the editor’s dependency and lockfile, then install and pack the editor.

- `reactive-md-0.12.2-5580eb1a3d5c.tgz` · reactive-md@0.12.2: `5580eb1a3d5c55d75882d1e0a849d8a044cbc7e43186907e7678ad309567b6b9`
- `reactive-md-editor-0.5.2-03faaa47878e.tgz` · reactive-md-editor@0.5.2: `03faaa47878e663dd6ed3069a9e19c41ffc9749111ef4644aa51c93c18429002`

## Private fixtures

These content-addressed archives cover the installed discount selector and the example theme and games. The production site discovers local extension source under [plugin/](../plugin/README.md) and [theme/](../theme/README.md). The fixture archives are for checks, not distribution as npm packages.

- `reactive-md-discount-selector-0.1.0-86e6a0819daf.tgz` · reactive-md-discount-selector@0.1.0: `86e6a0819daf290dd1ef66ce6130605c84017f8db22925596f02c3626187a179`
- `reactive-md-game-2048-package-0.1.1-865bc9784b57.tgz` · reactive-md-game-2048-package@0.1.1: `865bc9784b572e888cb0237b021f68150cd72b56986e5061b6b770867518b365`
- `reactive-md-tetris-package-0.1.1-5383b287b42b.tgz` · reactive-md-tetris-package@0.1.1: `5383b287b42b41b0b309db6626893f15dc70a2eedcec86f07453302cac432edd`
- `reactive-md-sci-fi-theme-1.0.1-c36361bcaae8.tgz` · reactive-md-sci-fi-theme@1.0.1: `c36361bcaae806dfc23cd38e5d6f51ed9c751537611e7d4d0470c65e9c145291`

See the [dependency update guide](../docs/candidate-package-updates-en.md).
