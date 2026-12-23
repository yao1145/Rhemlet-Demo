import type { PlaygroundExample } from './examples';

/** Navigation metadata is intentionally independent of React host assembly.
 * Registration and full host resources remain in the plugin directory. */
export const extensionExamples: readonly PlaygroundExample[] = [{
  id: 'games', section: 'integration',
  title: 'Games', titleZh: '小游戏',
  async loadSource(language) {
    const { gamesSource } = await import('./games-source');
    return gamesSource(language === 'zh');
  },
}];
