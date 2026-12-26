# 依赖包清单

**中文** · [English](README.md)

当前 Demo 在 `vendor/` 中固定按内容寻址的引擎与编辑器候选归档。编辑器分析 Worker 使用同一份引擎归档构建。

引擎候选包基于 reactive-md 0.12.2 的提交 `5827d55`，编辑器候选包基于 reactive-md-editor 0.5.2 的提交 `db442d2`。先构建并打包引擎，更新编辑器的依赖和锁文件，再安装依赖并打包编辑器。

- `reactive-md-0.12.2-5580eb1a3d5c.tgz` · reactive-md@0.12.2: `5580eb1a3d5c55d75882d1e0a849d8a044cbc7e43186907e7678ad309567b6b9`
- `reactive-md-editor-0.5.2-03faaa47878e.tgz` · reactive-md-editor@0.5.2: `03faaa47878e663dd6ed3069a9e19c41ffc9749111ef4644aa51c93c18429002`

## 私有夹具

这些按内容寻址的归档用于验证已安装的折扣选择器、示例主题与游戏。生产站点从 [plugin/](../plugin/README-ch.md) 与 [theme/](../theme/README-ch.md) 发现本地扩展源码。夹具归档用于检查，不发布为 npm 包。

- `reactive-md-discount-selector-0.1.0-86e6a0819daf.tgz` · reactive-md-discount-selector@0.1.0: `86e6a0819daf290dd1ef66ce6130605c84017f8db22925596f02c3626187a179`
- `reactive-md-game-2048-package-0.1.1-865bc9784b57.tgz` · reactive-md-game-2048-package@0.1.1: `865bc9784b572e888cb0237b021f68150cd72b56986e5061b6b770867518b365`
- `reactive-md-tetris-package-0.1.1-5383b287b42b.tgz` · reactive-md-tetris-package@0.1.1: `5383b287b42b41b0b309db6626893f15dc70a2eedcec86f07453302cac432edd`
- `reactive-md-sci-fi-theme-1.0.1-c36361bcaae8.tgz` · reactive-md-sci-fi-theme@1.0.1: `c36361bcaae806dfc23cd38e5d6f51ed9c751537611e7d4d0470c65e9c145291`

另见[依赖更新指南](../docs/candidate-package-updates-ch.md)。
