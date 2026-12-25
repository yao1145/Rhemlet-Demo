import type { Language } from './src/ui/i18n.tsx';

export type FirstDocument = { markup: string; source: string };

/** The checked-in welcome article contains no controls. Its actual compiled
 * markup is readable before React, the compiler Worker or a document registry. */
export function firstDocumentTemplates(records: Partial<Record<Language, FirstDocument>>): string {
  return (['en', 'zh'] as const).map(lang => {
    const record = records[lang];
    if (!record) return '';
    const source = JSON.stringify(record.source).replace(/</g, '\\u003c');
    return '<template id="rmd-first-' + lang + '">' + record.markup
      + '<script type="application/json" data-source>' + source + '</script></template>';
  }).join('');
}

type PrefixRun = string | { tag: string; children: PrefixRun[] };
export type StaticOpening = { blocks: PrefixRun[]; title: string };

/** Use only first, contiguous, non-interactive H1 + prose already published by
 * the actual compiler. Never parse the user's Markdown a second way. If any
 * markup, attributes or component semantics are uncertain, don't guess. */
export async function staticOpening(html: string, title: string): Promise<StaticOpening | undefined> {
  const { parseFragment } = await import('parse5');
  const nodes = parseFragment(html).childNodes;
  type Node = typeof nodes[number];
  const inline = new Set(['strong','em','b','i','code','s','sub','sup','br']);
  function read(node: Node, top: boolean): PrefixRun | undefined {
    if (node.nodeName === '#text' && 'value' in node) return node.value;
    if (!('tagName' in node)) return;
    if (top ? !['h1','h2','h3','p'].includes(node.tagName) : !inline.has(node.tagName)) return;
    // Live headings get their own document-global namespace during takeover.
    if (node.attrs.some(a => !(node.tagName.startsWith('h') && a.name === 'id' && a.value.startsWith('__RMD_NS__')))) return;
    const children: PrefixRun[] = [];
    for (const child of node.childNodes) {
      const result = read(child, false);
      if (result === undefined) return;
      children.push(result);
    }
    return { tag: node.tagName, children };
  }
  const blocks: PrefixRun[] = [];
  for (const node of nodes) {
    if (node.nodeName === '#text' && 'value' in node && !node.value.trim()) continue;
    const block = read(node, true);
    if (!block || typeof block === 'string' || (!blocks.length && block.tag !== 'h1')) break;
    blocks.push(block);
    if (blocks.length >= 4) break;
  }
  return blocks.length ? { blocks, title } : undefined;
}
