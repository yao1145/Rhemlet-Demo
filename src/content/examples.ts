import type { Language } from '../ui/i18n';
import { SURVEY_EXAMPLE_ID } from '../network/survey-contract';
import { extensionExamples } from './extension-examples';

export type ExampleSection = 'scenario' | 'capability' | 'integration' | 'debug';

export interface PlaygroundExample {
  id: string;
  section: ExampleSection;
  title: string;
  titleZh: string;
  loadSource(language: Language): Promise<string>;
}

export type LocalizedExample = Pick<PlaygroundExample, 'id' | 'section' | 'title'>;

/** Sidebar group order matching directories under content/examples. */
export const EXAMPLE_SECTIONS: readonly ExampleSection[] = ['scenario', 'capability', 'integration', 'debug'];

const SECTION_BY_DIRECTORY: Record<string, ExampleSection> = {
  scenarios: 'scenario',
  capabilities: 'capability',
  integrations: 'integration',
  debug: 'debug',
};

interface ExampleMeta { order?: number; title?: string; titleZh?: string; }

const META_PATH = /^\.\.\/\.\.\/content\/examples\/([^/]+)\/([^/]+)\/meta\.json$/;
const SOURCE_PATH = /^\.\.\/\.\.\/content\/examples\/([^/]+)\/([^/]+)\/(en|zh)\.rmd$/;
const metaModules = import.meta.glob<ExampleMeta>('../../content/examples/*/*/meta.json', { eager: true, import: 'default' });
const sourceModules = import.meta.glob<string>('../../content/examples/*/*/*.rmd', { query: '?raw', import: 'default' });

function discoverBuiltinExamples(): PlaygroundExample[] {
  const sources = new Map<string, () => Promise<string>>();
  for (const [path, load] of Object.entries(sourceModules)) {
    const m = path.match(SOURCE_PATH);
    if (m) sources.set(`${m[1]}/${m[2]}/${m[3]}`, load);
  }
  const sectionRank = new Map(EXAMPLE_SECTIONS.map((s, i) => [s, i]));
  const discovered = Object.entries(metaModules).flatMap(([path, meta]) => {
    const m = path.match(META_PATH);
    if (!m) return [];
    const [, dir, id] = m;
    const section = SECTION_BY_DIRECTORY[dir];
    if (!section) throw new Error(`Unknown example directory “${dir}” (${path}).`);
    const en = sources.get(`${dir}/${id}/en`);
    const zh = sources.get(`${dir}/${id}/zh`);
    if (!en || !zh) throw new Error(`Example “${id}” needs en.rmd and zh.rmd beside its meta.json.`);
    if (!meta.title?.trim() || !meta.titleZh?.trim()) {
      throw new Error(`Example “${id}” must declare title and titleZh in meta.json.`);
    }
    return [{
      order: meta.order ?? Number.MAX_SAFE_INTEGER,
      example: {
        id, section, title: meta.title, titleZh: meta.titleZh,
        loadSource: async language => (await (language === 'zh' ? zh : en)()),
      } satisfies PlaygroundExample,
    }];
  });
  return discovered
    .sort((a, b) => sectionRank.get(a.example.section)! - sectionRank.get(b.example.section)!
      || a.order - b.order || a.example.id.localeCompare(b.example.id))
    .map(item => item.example);
}

export const EXAMPLES: readonly PlaygroundExample[] = [...discoverBuiltinExamples(), ...extensionExamples];

if (new Set(EXAMPLES.map(e => e.id)).size !== EXAMPLES.length) {
  throw new Error('Demo extensions conflict with a built-in example ID.');
}
if (!EXAMPLES.some(e => e.id === SURVEY_EXAMPLE_ID)) {
  throw new Error(`The survey contract expects an example with id “${SURVEY_EXAMPLE_ID}”.`);
}

export const DEFAULT_EXAMPLE_ID = 'welcome';
export const DEFAULT_EXAMPLE = EXAMPLES.find(e => e.id === DEFAULT_EXAMPLE_ID)!;

const EXAMPLE_ALIASES: Record<string, string> = {
  tetris: 'games',
  'game-2048': 'games',
  'network-survey': 'network-questionnaire',
  bitcoin: 'network-questionnaire',
  proposal: 'welcome',
  'minimal-budget': 'welcome',
  survey: 'controls-and-layout',
  inputs: 'controls-and-layout',
  actions: 'controls-and-layout',
  layout: 'controls-and-layout',
  data: 'data-analysis',
  'sci-fi-theme': 'author',
  'discount-selector': 'welcome',
  'discount-functions': 'welcome',
  'repair-desks': 'workshop-macros',
  blog: 'welcome',
  feedback: 'controls-and-layout',
  visuals: 'controls-and-layout',
  'author-css': 'author',
  'author-javascript': 'author',
  'extended-html': 'author',
};

/** Keep old bookmarks useful after examples move or merge. */
export function resolveExampleId(id: string | null | undefined): string | undefined {
  const resolved = id ? EXAMPLE_ALIASES[id] ?? id : id;
  return EXAMPLES.find(e => e.id === resolved)?.id;
}

export const localizedExample = (example: PlaygroundExample, language: Language): LocalizedExample =>
  ({ id: example.id, section: example.section, title: language === 'zh' ? example.titleZh : example.title });

export const localizedExamples = (language: Language): LocalizedExample[] =>
  EXAMPLES.map(example => localizedExample(example, language));

/** Normalize CRLF to LF so CodeMirror offsets match the compiled document. */
export const exampleSource = async (example: PlaygroundExample, language: Language): Promise<string> =>
  (await example.loadSource(language)).replace(/\r\n?/g, '\n');
