import type { LocalDocument, LocalNode, LocalRuntime, SourceRange } from 'reactive-md';
import { createLocalRuntime } from 'reactive-md/react/worker-render';

export interface OutlineHeading {
  key: string;
  nodeId: string;
  title: string;
  depth: number;
  range: SourceRange;
  children: OutlineHeading[];
}

function headingText(node: LocalNode, runtime?: LocalRuntime): string {
  if (node.type === 'image') return node.alt ?? '';
  if (node.type === 'break') return ' ';
  if (node.type === 'interpolation' && runtime) {
    try {
      const value = runtime.evaluate(node.value ?? '');
      return value === null || Array.isArray(value) ? '' : String(value);
    } catch {
      return runtime.document.source.slice(node.range.start, node.range.end);
    }
  }
  return (node.value ?? '') + (node.children ?? []).map(child => headingText(child, runtime)).join('');
}

/** Use the compiled syntax tree so code, escaped headings and fallback text stay out. */
export function documentOutline(document: LocalDocument | null): OutlineHeading[] {
  const runtime = document?.macroConfigKey ? createLocalRuntime(document) : undefined;
  try {
    return collectHeadings(document?.nodes ?? [], runtime);
  } finally {
    runtime?.dispose();
  }
}

function collectHeadings(nodes: readonly LocalNode[], runtime?: LocalRuntime): OutlineHeading[] {
  const roots: OutlineHeading[] = [];
  const parents: OutlineHeading[] = [];
  const occurrences = new Map<string, number>();
  const pushHeading = (nodeId: string, title: string, depth: number, range: SourceRange) => {
    while (parents.length && parents[parents.length - 1].depth >= depth) parents.pop();
    const parent = parents[parents.length - 1];
    const base = `${parent?.key ?? ''}/${encodeURIComponent(title)}`;
    const occurrence = occurrences.get(base) ?? 0;
    occurrences.set(base, occurrence + 1);
    const heading: OutlineHeading = {
      key: `${base}:${occurrence}`, nodeId, title, depth, range, children: [],
    };
    (parent?.children ?? roots).push(heading);
    parents.push(heading);
  };
  const pending = [...nodes].reverse();
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === 'htmlIsland' && node.islandMeta?.headings?.length) {
      for (const item of node.islandMeta.headings) {
        pushHeading(item.id, item.title.replace(/\s+/g, ' ').trim(), item.depth, item.range);
      }
      continue;
    }
    if (node.type === 'heading') {
      const depth = node.depth ?? 1;
      const title = headingText(node, node.macroUseRange ? runtime : undefined).replace(/\s+/g, ' ').trim();
      pushHeading(node.id, title, depth, node.macroUseRange ?? node.range);
    }
    if (node.children) pending.push(...[...node.children].reverse());
  }
  return roots;
}

export function flattenOutline(headings: readonly OutlineHeading[]): OutlineHeading[] {
  const result: OutlineHeading[] = [];
  const pending = [...headings].reverse();
  while (pending.length) {
    const heading = pending.pop()!;
    result.push(heading);
    pending.push(...[...heading.children].reverse());
  }
  return result;
}

export function outlineHeadingAt(headings: readonly OutlineHeading[], offset: number): OutlineHeading | null {
  let active: OutlineHeading | null = null;
  for (const heading of headings) {
    if (heading.range.start > offset) break;
    active = heading;
  }
  return active;
}
