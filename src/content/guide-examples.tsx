import { useMemo } from 'react';
import { compileLocal, type LocalCompileOptions } from '@rhemlet/engine';
import { LocalReactiveDocument, type LocalHostRenderer } from '@rhemlet/engine/react';
import { documentOutline, type OutlineHeading } from '../documents/document-outline-model';
import type { Language } from '../ui/i18n';

export const GUIDE_COMPILE_OPTIONS: LocalCompileOptions = {
  hostComponents: [{
    name: 'guide-example',
    form: 'leaf',
    props: {
      kind: { kind: 'string', required: true, static: true },
      ref: { kind: 'string', required: true, static: true },
    },
  }],
};

export interface PreparedGuide {
  source: string;
  examples: Record<string, string>;
  headings: OutlineHeading[];
}

/** Insert independent live examples after each code block in the guide. */
export function prepareGuide(source: string): PreparedGuide {
  const result = compileLocal(source);
  if (!result.ok) throw new Error('The user guide must compile before adding live examples.');
  const examples: Record<string, string> = {};
  let cursor = 0;
  let enriched = '';
  for (const node of result.document.nodes) {
    if (node.type !== 'code') continue;
    const ref = String(Object.keys(examples).length + 1);
    examples[`guide:${ref}`] = node.value ?? '';
    enriched += `${source.slice(cursor, node.range.end)}\n\n<guide-example kind="guide" ref="${ref}" />\n\n`;
    cursor = node.range.end;
  }
  return { source: enriched + source.slice(cursor), examples, headings: documentOutline(result.document) };
}

export function buildGuideExamples(source: string) {
  const { source: prepared, examples } = prepareGuide(source);
  return { source: prepared, examples };
}

export function GuideDocument({ source, language, prepared, colorScheme }: {
  source: string;
  language: Language;
  prepared?: PreparedGuide;
  colorScheme?: 'light' | 'dark';
}) {
  const guide = useMemo(() => prepared ?? prepareGuide(source), [prepared, source]);
  const title = language === 'zh' ? '实际效果' : 'Live example';
  const renderExample: LocalHostRenderer = (node, data) => node.name === 'guide-example' && typeof data === 'string'
    ? <section className="guide-example" aria-label={`${title} ${node.attrs?.ref}`}>
      <div className="guide-example-label">{title}</div>
      <LocalReactiveDocument key={`${language}:${node.attrs?.ref}`} source={data} locale={language} colorScheme={colorScheme} />
    </section>
    : null;
  return <LocalReactiveDocument key={language} source={guide.source} locale={language} colorScheme={colorScheme}
    compileOptions={GUIDE_COMPILE_OPTIONS} hostData={guide.examples} hostRenderer={renderExample} />;
}
