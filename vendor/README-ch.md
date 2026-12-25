# 依赖包清单

**中文** · [English](README.md)

当前 Demo 在 `vendor/` 中固定按内容寻址的引擎与编辑器候选归档。编辑器分析 Worker 使用同一份引擎归档构建。

引擎对应提交 `ae1a5cc`，编辑器对应提交 `440945e`。先构建并打包引擎，更新编辑器的依赖和锁文件，再安装依赖并打包编辑器。

- `reactive-md-0.12.1-bfb57f6013ca.tgz` · reactive-md@0.12.1: `bfb57f6013ca28511c7fa8bedde7edeadb482e74de6e08c9b802ae49e1100f84`
- `reactive-md-editor-0.5.1-efefa08f8278.tgz` · reactive-md-editor@0.5.1: `efefa08f827896377d3607ee63cbdf30b660928591daf1bf74f2551662de6e33`

## 私有夹具

这些按内容寻址的归档用于验证已安装的折扣选择器、示例主题与游戏。生产站点从 [plugin/](../plugin/README-ch.md) 与 [theme/](../theme/README-ch.md) 发现本地扩展源码。夹具归档用于检查，不发布为 npm 包。

- `reactive-md-discount-selector-0.1.0-5111ec823c01.tgz` · reactive-md-discount-selector@0.1.0: `5111ec823c012c2e4d1d64b63744f9304b52ee712271f3710fd7c3bb0bdc91a8`
- `reactive-md-game-2048-package-0.1.1-865bc9784b57.tgz` · reactive-md-game-2048-package@0.1.1: `865bc9784b572e888cb0237b021f68150cd72b56986e5061b6b770867518b365`
- `reactive-md-tetris-package-0.1.1-5383b287b42b.tgz` · reactive-md-tetris-package@0.1.1: `5383b287b42b41b0b309db6626893f15dc70a2eedcec86f07453302cac432edd`
- `reactive-md-sci-fi-theme-1.0.1-c36361bcaae8.tgz` · reactive-md-sci-fi-theme@1.0.1: `c36361bcaae806dfc23cd38e5d6f51ed9c751537611e7d4d0470c65e9c145291`

另见[依赖更新指南](../docs/candidate-package-updates-ch.md)。
