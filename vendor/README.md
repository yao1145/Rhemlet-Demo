# Dependency inventory

**English** · [中文](README-ch.md)

The production Demo installs the engine and editor from npm using exact versions and lockfile integrity. The editor analysis Worker was built against the same engine archive. The two registry dependencies do not use a vendor path.

- reactive-md@0.11.3 SHA-256: `368bbd1d5de4438d18577c2a32c080ddf64a74713f6d1c59657763a448a85297`
- reactive-md@0.11.3 npm SRI: `sha512-9Vv4hv+hIZ3Vtc2p+uGD1n55kK84QivRC7yg1uJc7DeyGqG686DCLQeaJNXeoV+/mASyW7FrrQB7JS7XO1D/GA==`
- reactive-md-editor@0.4.2 SHA-256: `8f79f48cfd285ee3a9483ee83c4331d7a13ecae02f730bac63d725bda3523601`
- reactive-md-editor@0.4.2 npm SRI: `sha512-/TyQO9PuzBMBFfNFxo5gQ7HAZJ9j7cpZhfADwHkI1qP/nojlwCsBu4iRUR41WazqtaQyb/26h2B+W1Xwn8lpqA==`

## Private fixtures

These content-addressed archives cover the installed discount selector and the example theme and games. The production site discovers local extension source under [plugin/](../plugin/README.md) and [theme/](../theme/README.md). The fixture archives are for checks, not distribution as npm packages.

- `reactive-md-discount-selector-0.1.0-42af97726eba.tgz` · reactive-md-discount-selector@0.1.0: `42af97726eba1574ba9eb593bfd3dc8483ed98b977c248326a91c4056efb76d1`
- `reactive-md-game-2048-package-0.1.1-d0c97c8bcdca.tgz` · reactive-md-game-2048-package@0.1.1: `d0c97c8bcdca8dcc32a047e12c18440ab66478713bb11a332533346fa41b6bdb`
- `reactive-md-tetris-package-0.1.1-92e7f8e27636.tgz` · reactive-md-tetris-package@0.1.1: `92e7f8e27636e7f453b469fbb342e7259c31b17078677da81b237939270249e1`
- `reactive-md-sci-fi-theme-1.0.1-b7a465cfa77e.tgz` · reactive-md-sci-fi-theme@1.0.1: `b7a465cfa77eea31e9afb93e3ac5298296ac16548aa32b9e6548e1232fca3b4c`

See the [dependency update guide](../docs/candidate-package-updates-en.md).
