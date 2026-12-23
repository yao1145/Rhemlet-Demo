import { describe, expect, it } from 'vitest';
import { handoffEdit } from '../src/app/editor-handoff';

describe('rich editor handoff', () => {
  it.each([['', '新字'], ['x多行\nend', 'x🪶\nend'], ['α\r\nβ', 'α\r\n'], ['word', ''], ['ab🚲cd', 'ab🛼cd']])('replays a reversible edit', (a,b) => {
    const edit = handoffEdit(a,b)!;
    expect(a.slice(0,edit.selection.start) + edit.insert + a.slice(edit.selection.end)).toBe(b);
    expect(b.slice(0,edit.selection.start) + a.slice(edit.selection.start,edit.selection.end) +
      b.slice(edit.selection.start + edit.insert.length)).toBe(a);
  });
  it('does not create empty history', () => expect(handoffEdit('same', 'same')).toBeNull());
});
