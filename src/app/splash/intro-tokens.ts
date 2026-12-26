/** Minimal syntax colouring for the typed source, in the editor's token palette. */

export type IntroTokenKind = 'text' | 'marker' | 'tag' | 'attr' | 'string' | 'expr' | 'strong';

export interface IntroToken {
  kind: IntroTokenKind;
  text: string;
  /** Inside a `**bold**` span. */
  strong?: boolean;
}

const PATTERN = /\{\{[^}]*\}\}|<\/?[a-zA-Z][\w-]*|(?<=\s)[\w-]+=|"[^"]*"|\*\*|^#{1,6}\s/g;
const PREFIX_KINDS: readonly [string, IntroTokenKind][] = [
  ['{{', 'expr'], ['<', 'tag'], ['"', 'string'], ['**', 'strong'], ['#', 'marker'],
];

/**
 * Split one source line into coloured tokens. Unfinished syntax stays plain,
 * and `**` markers keep the tokens between them bold without hiding them.
 */
export function tokenizeIntroLine(line: string): IntroToken[] {
  const tokens: IntroToken[] = [];
  let index = 0;
  let strong = false;
  for (const match of line.matchAll(PATTERN)) {
    const start = match.index!;
    if (start > index) tokens.push({ kind: 'text', text: line.slice(index, start), strong });
    const text = match[0];
    if (text === '**') {
      tokens.push({ kind: 'strong', text });
      strong = !strong;
    } else {
      const kind = PREFIX_KINDS.find(([prefix]) => text.startsWith(prefix))?.[1] ?? 'attr';
      tokens.push({ kind, text, strong });
    }
    index = start + text.length;
  }
  if (index < line.length) tokens.push({ kind: 'text', text: line.slice(index), strong });
  return tokens;
}
