# Dependency inventory

**English** · [中文](README-ch.md)

The Demo currently pins content-addressed candidate archives for the engine and editor in `vendor/`. The editor analysis Worker was built against the same engine archive.

These candidates use @rhemlet/engine 0.12.2 and @rhemlet/editor 0.5.2 (Rhemlet rebrand). Build and pack the engine first, update the editor’s dependency and lockfile, then install and pack the editor.

- `rhemlet-engine-0.12.2-c6d718a3184e.tgz` · @rhemlet/engine@0.12.2: `c6d718a3184e215bdbf9ae37113e50a35478454f6af80307f744d8dda39c06c8`
- `rhemlet-editor-0.5.2-c186596fff53.tgz` · @rhemlet/editor@0.5.2: `c186596fff53d67afca3cc9149448a6abb316195be2611e29e5aec5c5b232aba`

## Private fixtures

These content-addressed archives cover the installed discount selector and the example theme and games. The production site discovers local extension source under [plugin/](../plugin/README.md) and [theme/](../theme/README.md). The fixture archives are for checks, not distribution as npm packages.

- `rhemlet-discount-selector-0.1.0-507c8d2d038a.tgz` · rhemlet-discount-selector@0.1.0: `507c8d2d038a78594753ed5b13e1832a04092057abd57b94d58ab37e7fa2db83`
- `rhemlet-game-2048-package-0.1.1-9958c8aaf2f8.tgz` · rhemlet-game-2048-package@0.1.1: `9958c8aaf2f858104f02b328061b35da022169d4efcf2b0de6c222cdfb89ab78`
- `rhemlet-tetris-package-0.1.1-48b1678d8dfc.tgz` · rhemlet-tetris-package@0.1.1: `48b1678d8dfcdcc49fa3354f0321b5b47afaa504aa0f7429bf99b17c1836ae4f`
- `rhemlet-sci-fi-theme-1.0.1-a112f2869a5f.tgz` · rhemlet-sci-fi-theme@1.0.1: `a112f2869a5fef419a73bbc9a64c233d083ce222f3018c5a1063c8842670a449`

See the [dependency update guide](../docs/candidate-package-updates-en.md).
