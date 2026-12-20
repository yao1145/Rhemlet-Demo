# Dependency inventory

**English** · [中文](README-ch.md)

The Demo currently pins content-addressed candidate archives for the engine and editor in `vendor/`. The editor analysis Worker was built against the same engine archive.

- `reactive-md-0.11.3-8f3504abc914.tgz` · reactive-md@0.11.3: `8f3504abc914bfcc972ec5edd8a8cabf8a4ed1ba1cc22a19942bfde0e0e57250`
- `reactive-md-editor-0.4.2-556a8c281212.tgz` · reactive-md-editor@0.4.2: `556a8c2812124ea12b97cc9e94e38acc81817272fefbd6f6147d65f6378417e1`

## Private fixtures

These content-addressed archives cover the installed discount selector and the example theme and games. The production site discovers local extension source under [plugin/](../plugin/README.md) and [theme/](../theme/README.md). The fixture archives are for checks, not distribution as npm packages.

- `reactive-md-discount-selector-0.1.0-42af97726eba.tgz` · reactive-md-discount-selector@0.1.0: `42af97726eba1574ba9eb593bfd3dc8483ed98b977c248326a91c4056efb76d1`
- `reactive-md-game-2048-package-0.1.1-d0c97c8bcdca.tgz` · reactive-md-game-2048-package@0.1.1: `d0c97c8bcdca8dcc32a047e12c18440ab66478713bb11a332533346fa41b6bdb`
- `reactive-md-tetris-package-0.1.1-92e7f8e27636.tgz` · reactive-md-tetris-package@0.1.1: `92e7f8e27636e7f453b469fbb342e7259c31b17078677da81b237939270249e1`
- `reactive-md-sci-fi-theme-1.0.1-b7a465cfa77e.tgz` · reactive-md-sci-fi-theme@1.0.1: `b7a465cfa77eea31e9afb93e3ac5298296ac16548aa32b9e6548e1232fca3b4c`

See the [dependency update guide](../docs/candidate-package-updates-en.md).
