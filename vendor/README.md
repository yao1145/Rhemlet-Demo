# Dependency inventory

**English** · [中文](README-ch.md)

These engine and editor candidates support both `v1` and `local-draft-4`. The [lockfile](../package-lock.json) records their paths and SHA-512 integrity values.

- `rhemlet-engine-0.13.0-d2c02cd9cf35.tgz` · @rhemlet/engine@0.13.0: `d2c02cd9cf35cb109b2db18726069e6b93582059e68e93ce3d32ec5d4db8c47a`
- `rhemlet-editor-0.6.0-f6d6960f31ff.tgz` · @rhemlet/editor@0.6.0: `f6d6960f31ff18262c2d189640634cda8077b9fad7c95bed8e0ee42abfba11c7`

## Private fixtures

These content-addressed archives cover the installed discount selector and the example theme and games. The production site discovers local extension source under [plugin/](../plugin/README.md) and [theme/](../theme/README.md). The fixture archives are for checks, not distribution as npm packages.

- `rhemlet-discount-selector-0.1.0-5d8e35804e20.tgz` · rhemlet-discount-selector@0.1.0: `5d8e35804e20b589cc437ed3daa904d558a53eb9a348f81295e15d5c9cecdda1`
- `rhemlet-game-2048-package-0.1.1-48693dc474bc.tgz` · rhemlet-game-2048-package@0.1.1: `48693dc474bcd75c6d975c1ce88eb6f229ef84e0a5ac368bf9340e0ac0ec10b4`
- `rhemlet-tetris-package-0.1.1-647950511bce.tgz` · rhemlet-tetris-package@0.1.1: `647950511bcec2b2c85827b1560fbf536bda4771d4f86ddaf87bebaf311d8127`
- `rhemlet-sci-fi-theme-1.0.1-855dd9f68cbf.tgz` · rhemlet-sci-fi-theme@1.0.1: `855dd9f68cbf4e641cafd0a1b1f6fb1df2e093c12bc3e54491a949e59211bddf`

See the [dependency update guide](../docs/candidate-package-updates-en.md).
