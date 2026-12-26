import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileLocal, type LocalCompileOptions, type LocalDocument, type LocalNode } from '@rhemlet/engine';
import { createReactHost } from '@rhemlet/engine/react';
import { createLocalConfig } from '@rhemlet/engine/sdk';
import game2048Package from '../plugin/game-2048';
import tetrisPackage from '../plugin/tetris';
import {
  componentStateStorageKey,
  createSavedComponentStateStorage,
  hasSavableComponents,
  savableComponentNodes,
} from '../src/compilation/component-state-storage';
import { PreviewStateSession } from '../src/compilation/preview-state';
import {
  DocumentLibrary,
  LIBRARY_STORAGE_KEY,
  documentFileStem,
  normalizeDocumentName,
  uniqueDocumentName,
  type LibraryStorage,
} from '../src/documents/document-library';
import { parseLibraryText } from '../src/documents/document-library-codec';
import { documentOutline, flattenOutline, outlineHeadingAt } from '../src/documents/document-outline-model';
import {
  MAX_IMAGE_BYTES,
  MAX_IMAGE_TOTAL_BYTES,
  createImageAsset,
  documentImageKey,
  resolveDocumentImages,
  validateImageManifest,
  type ImageAsset,
} from '../src/images/image-assets';

function compileDoc(source: string, options?: LocalCompileOptions): LocalDocument {
  const result = compileLocal(source, options);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.document;
}

describe('document library', () => {
  class MemoryStorage implements LibraryStorage {
    readonly values = new Map<string, string>();
    failReads = false;
    failWrites = false;

    getItem(key: string): string | null {
      if (this.failReads) throw new Error('read blocked');
      return this.values.get(key) ?? null;
    }

    setItem(key: string, value: string): void {
      if (this.failWrites) throw new Error('quota exceeded');
      this.values.set(key, value);
    }
  }

  class JournalStorage extends MemoryStorage {
    beforeWrite?: () => void;
    afterWrite?: () => void;

    get length() { return this.values.size; }
    key(index: number) { return [...this.values.keys()][index] ?? null; }
    removeItem(key: string) { this.values.delete(key); }

    override setItem(key: string, value: string) {
      this.beforeWrite?.();
      super.setItem(key, value);
      this.afterWrite?.();
    }
  }

  function manualTimers() {
    let callback: (() => void) | null = null;
    return {
      setTimer(next: () => void, _delay: number): ReturnType<typeof setTimeout> {
        callback = next;
        return 0 as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer(_handle: ReturnType<typeof setTimeout>): void {
        callback = null;
      },
      run(): void {
        const pending = callback;
        callback = null;
        pending?.();
      },
      get pending(): boolean {
        return callback !== null;
      },
    };
  }

  function setup(options: { storage?: MemoryStorage; now?: number } = {}) {
    const storage = options.storage ?? new MemoryStorage();
    const timers = manualTimers();
    let clock = options.now ?? 1_000;
    let nextId = 0;
    const library = new DocumentLibrary({
      storage: () => storage,
      now: () => clock,
      createId: () => `doc-${++nextId}`,
      saveDelay: 10,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    });
    return {
      library,
      storage,
      timers,
      setClock(value: number) { clock = value; },
    };
  }

  function reopen(storage: MemoryStorage) {
    return new DocumentLibrary({
      storage: () => storage,
      now: () => 9_000,
      createId: () => 'unused',
    });
  }

  describe('persistence', () => {
    it('saves a document and reopens it with the same id, name and source', () => {
      const { library, storage, timers } = setup();
      const created = library.createDocument({ name: 'Project notes', source: '# Notes' });
      expect(created).not.toBeNull();
      const id = created!.id;
      expect(library.getSnapshot().selectedId).toBe(id);
      expect(library.getSnapshot().saveStatus).toBe('saved');
      expect(storage.values.has(LIBRARY_STORAGE_KEY)).toBe(true);

      library.updateSource(id, '# Notes\n\nEdited');
      expect(library.getSnapshot().saveStatus).toBe('saving');
      expect(timers.pending).toBe(true);
      timers.run();
      expect(library.getSnapshot().saveStatus).toBe('saved');

      const reopened = reopen(storage);
      expect(reopened.getSnapshot().selectedId).toBe(id);
      expect(reopened.getSnapshot().documents).toEqual([
        expect.objectContaining({ id, name: 'Project notes', source: '# Notes\n\nEdited' }),
      ]);
    });

    it('flushes the latest edit before switching documents', () => {
      const { library, storage, timers } = setup();
      const first = library.createDocument({ name: 'First', source: 'one' })!;
      const second = library.createDocument({ name: 'Second', source: 'two' })!;
      expect(library.select(first.id)).not.toBeNull();

      library.updateSource(first.id, 'one edited');
      expect(timers.pending).toBe(true);

      library.select(second.id);
      expect(timers.pending).toBe(false);

      const reopened = reopen(storage);
      expect(reopened.getSnapshot().documents.find(item => item.id === first.id)?.source).toBe('one edited');
      expect(reopened.getSnapshot().selectedId).toBe(second.id);
    });

    it('keeps a duplicate independent from the original', () => {
      const { library } = setup();
      const original = library.createDocument({ name: 'Original', source: 'shared' })!;
      const copy = library.duplicate(original.id, 'Original copy');
      expect(copy).not.toBeNull();
      expect(copy!.id).not.toBe(original.id);
      expect(library.getSnapshot().selectedId).toBe(copy!.id);

      library.updateSource(copy!.id, 'changed');
      const snapshot = library.getSnapshot();
      expect(snapshot.documents.find(item => item.id === original.id)?.source).toBe('shared');
      expect(snapshot.documents.find(item => item.id === copy!.id)?.source).toBe('changed');
    });

    it('renames without changing the source or the stable id', () => {
      const { library } = setup();
      const created = library.createDocument({ name: 'Before', source: 'body' })!;
      expect(library.rename(created.id, '  After  ')).toBe(true);
      const document = library.getSnapshot().documents.find(item => item.id === created.id);
      expect(document).toMatchObject({ id: created.id, name: 'After', source: 'body' });
      expect(library.rename(created.id, '   ')).toBe(false);
    });

    it('deletes a document and selects the next one in list order', () => {
      const { library, storage } = setup();
      const first = library.createDocument({ name: 'First', source: 'one' })!;
      const second = library.createDocument({ name: 'Second', source: 'two' })!;
      const third = library.createDocument({ name: 'Third', source: 'three' })!;
      library.select(second.id);

      expect(library.remove(second.id)).toBe(true);
      expect(library.getSnapshot().documents.map(item => item.name)).toEqual(['First', 'Third']);
      expect(library.getSnapshot().selectedId).toBe(third.id);
      expect(reopen(storage).getSnapshot().documents.map(item => item.name)).toEqual(['First', 'Third']);

      // Deleting an unselected document keeps the current selection.
      expect(library.remove(first.id)).toBe(true);
      expect(library.getSnapshot().selectedId).toBe(third.id);

      // Deleting the last document leaves an empty library.
      expect(library.remove(third.id)).toBe(true);
      expect(library.getSnapshot().documents).toEqual([]);
      expect(library.getSnapshot().selectedId).toBeNull();
      expect(library.remove('missing')).toBe(false);
    });
  });

  describe('concurrent saves', () => {
    it('keeps edits to separate documents from two already-open libraries', () => {
      const { library, storage } = setup();
      const first = library.createDocument({ name: 'First', source: 'one' })!;
      const second = library.createDocument({ name: 'Second', source: 'two' })!;
      const other = reopen(storage);

      library.updateSource(first.id, 'first tab');
      other.updateSource(second.id, 'second tab');
      expect(library.flush()).toBe(true);
      expect(other.flush()).toBe(true);

      const saved = reopen(storage);
      expect(saved.getDocument(first.id)?.source).toBe('first tab');
      expect(saved.getDocument(second.id)?.source).toBe('second tab');
    });

    it('preserves simultaneous edits to the same document as separate drafts', () => {
      const { library, storage } = setup();
      const original = library.createDocument({ name: 'Draft', source: 'original' })!;
      const other = reopen(storage);

      library.updateSource(original.id, 'first edit');
      other.updateSource(original.id, 'second edit');
      expect(library.flush()).toBe(true);
      expect(other.flush()).toBe(true);

      const copy = other.getSnapshot().documents.find(document => document.id !== original.id)!;
      expect(copy).toMatchObject({ source: 'second edit' });
      expect(copy.name).toContain('Draft');
      expect(other.getSnapshot().selectedId).toBe(copy.id);
      other.updateSource(copy.id, 'second edit continued');
      expect(other.flush()).toBe(true);

      const saved = reopen(storage);
      expect(saved.getDocument(original.id)?.source).toBe('first edit');
      expect(saved.getDocument(copy.id)?.source).toBe('second edit continued');
    });

    it.each(['edit', 'delete'])('preserves an edited copy when a permanent delete follows or precedes the save (%s first)', first => {
      const { library, storage } = setup();
      const original = library.createDocument({ name: 'Draft', source: 'original' })!;
      const other = reopen(storage);

      library.updateSource(original.id, 'changed concurrently');
      if (first === 'edit') expect(library.flush()).toBe(true);
      expect(other.deleteDocument(original.id)).toBe(true);
      if (first === 'delete') expect(library.flush()).toBe(true);

      const saved = reopen(storage);
      expect(saved.getDocument(original.id)).toBeNull();
      expect(saved.getSnapshot().documents).toEqual([
        expect.objectContaining({ source: 'changed concurrently' }),
      ]);
    });

    it('merges a rename and a source edit to the same document', () => {
      const { library, storage } = setup();
      const original = library.createDocument({ name: 'Draft', source: 'original' })!;
      const other = reopen(storage);

      library.rename(original.id, 'New name');
      other.updateSource(original.id, 'new source');
      expect(library.flush()).toBe(true);
      expect(other.flush()).toBe(true);

      const saved = reopen(storage);
      expect(saved.getSnapshot().documents).toEqual([
        expect.objectContaining({ id: original.id, name: 'New name', source: 'new source' }),
      ]);
    });

    it('recovers two writes that overlap and were left uncheckpointed at page close', () => {
      const storage = new JournalStorage();
      const { library } = setup({ storage });
      const first = library.createDocument({ name: 'First', source: 'one' })!;
      const second = library.createDocument({ name: 'Second', source: 'two' })!;
      const other = reopen(storage);

      library.updateSource(first.id, 'first tab');
      other.updateSource(second.id, 'second tab');
      storage.beforeWrite = () => {
        storage.beforeWrite = undefined;
        expect(other.flush()).toBe(true);
      };
      expect(library.flush()).toBe(true);
      library.dispose();
      other.dispose();

      const saved = reopen(storage);
      expect(saved.getDocument(first.id)?.source).toBe('first tab');
      expect(saved.getDocument(second.id)?.source).toBe('second tab');
    });

    it('reopens a conflict exactly once while its checkpoint and journal coexist', () => {
      const storage = new JournalStorage();
      const compactions: Array<() => void> = [];
      const library = new DocumentLibrary({ storage: () => storage, scheduleCompaction: compact => compactions.push(compact) });
      const original = library.createDocument({ name: 'Draft', source: 'original' })!;
      const other = reopen(storage);
      library.updateSource(original.id, 'first tab');
      other.updateSource(original.id, 'second tab');
      expect(library.flush()).toBe(true);
      expect(other.flush()).toBe(true);
      const expected = ['first tab', 'second tab'];

      storage.afterWrite = () => {
        const reopeningDuringCompaction = reopen(storage).getSnapshot().documents;
        expect(reopeningDuringCompaction.map(document => document.source)).toEqual(expected);
      };
      for (const compact of compactions) compact();
      expect(reopen(storage).getSnapshot().documents.map(document => document.source)).toEqual(expected);
      expect([...storage.values.keys()]).toEqual([LIBRARY_STORAGE_KEY]);
    });
  });

  describe('recovery and storage failures', () => {
    it('drops corrupted entries but keeps the valid remainder', () => {
      const storage = new MemoryStorage();
      storage.values.set(LIBRARY_STORAGE_KEY, JSON.stringify({
        version: 1,
        selectedId: 'missing',
        documents: [
          { id: 'valid', name: ' Valid name ', source: 'ok', createdAt: 1, updatedAt: 2 },
          { id: 'valid', name: 'Duplicate id', source: 'dropped' },
          { id: '', name: 'No id', source: 'dropped' },
          { id: 'blank', name: '   ', source: 'dropped' },
          { id: 'source-less', name: 'No source' },
          null,
        ],
      }));
      const library = new DocumentLibrary({ storage: () => storage, now: () => 50, createId: () => 'new' });
      const snapshot = library.getSnapshot();
      expect(snapshot.documents).toEqual([
        { id: 'valid', name: 'Valid name', source: 'ok', folderId: null, trashedAt: null, createdAt: 1, updatedAt: 2 },
      ]);
      expect(snapshot.selectedId).toBe('valid');
      expect(snapshot.problem).toBe('corrupt');
      expect(snapshot.saveStatus).toBe('saved');
    });

    it('starts empty when the stored JSON is unreadable', () => {
      const storage = new MemoryStorage();
      storage.values.set(LIBRARY_STORAGE_KEY, '{not json');
      const library = new DocumentLibrary({ storage: () => storage, now: () => 0, createId: () => 'doc' });
      expect(library.getSnapshot().documents).toEqual([]);
      expect(library.getSnapshot().selectedId).toBeNull();
      expect(library.getSnapshot().problem).toBe('corrupt');
    });

    it('rejects an unknown envelope version instead of guessing', () => {
      const storage = new MemoryStorage();
      storage.values.set(LIBRARY_STORAGE_KEY, JSON.stringify({
        version: 99,
        selectedId: null,
        documents: [{ id: 'kept', name: 'Kept', source: 'x' }],
      }));
      const library = new DocumentLibrary({ storage: () => storage, now: () => 0, createId: () => 'doc' });
      expect(library.getSnapshot().documents).toEqual([]);
      expect(library.getSnapshot().problem).toBe('corrupt');
      expect(parseLibraryText(storage.getItem(LIBRARY_STORAGE_KEY)).problem).toBe('corrupt');
    });

    it('keeps the library in memory after a failed write and recovers on retry', () => {
      const storage = new MemoryStorage();
      storage.failWrites = true;
      const { library } = setup({ storage });
      const created = library.createDocument({ name: 'Kept', source: 'draft' });
      expect(created).not.toBeNull();
      expect(library.getSnapshot().saveStatus).toBe('failed');
      expect(library.getSnapshot().documents).toHaveLength(1);
      expect(storage.values.size).toBe(0);

      storage.failWrites = false;
      expect(library.retry()).toBe(true);
      expect(library.getSnapshot().saveStatus).toBe('saved');
      const reopened = reopen(storage);
      expect(reopened.getSnapshot().documents[0]).toMatchObject({ name: 'Kept', source: 'draft' });
    });

    it('never reports saved when the storage backend is blocked', () => {
      const library = new DocumentLibrary({
        storage: () => { throw new Error('blocked'); },
        now: () => 0,
        createId: () => 'doc',
      });
      expect(library.getSnapshot().problem).toBe('unavailable');
      expect(library.getSnapshot().saveStatus).toBe('failed');
      const created = library.createDocument({ name: 'In memory', source: 'text' });
      expect(created).not.toBeNull();
      expect(library.getSnapshot().documents[0]).toMatchObject({ name: 'In memory', source: 'text' });
      expect(library.getSnapshot().saveStatus).toBe('failed');
      expect(library.retry()).toBe(false);
    });

    it('does not treat a blocked read as an empty saved library', () => {
      const storage = new MemoryStorage();
      storage.failReads = true;
      const library = new DocumentLibrary({ storage: () => storage, now: () => 0, createId: () => 'doc' });
      expect(library.getSnapshot().problem).toBe('unavailable');
      expect(library.getSnapshot().saveStatus).toBe('failed');
    });
  });

  describe('naming', () => {
    it('normalizes names and rejects empty ones', () => {
      expect(normalizeDocumentName('   ')).toBeNull();
      expect(normalizeDocumentName('  Project   notes  ')).toBe('Project notes');
      expect(normalizeDocumentName('x'.repeat(200))).toHaveLength(80);
    });

    it('makes duplicated names unique', () => {
      expect(uniqueDocumentName([], 'Notes')).toBe('Notes');
      expect(uniqueDocumentName(['Notes'], 'Notes')).toBe('Notes (2)');
      expect(uniqueDocumentName(['Notes', 'Notes (2)'], 'Notes')).toBe('Notes (3)');
    });

    it('derives a safe export stem while keeping the document language', () => {
      expect(documentFileStem('Quarter/Plan: Q1?')).toBe('Quarter-Plan- Q1');
      expect(documentFileStem('季度计划')).toBe('季度计划');
      expect(documentFileStem('   ')).toBe('document');
    });
  });

  describe('folders and trash', () => {
    it('creates nested folders, moves documents and makes sibling names unique', () => {
      const { library, storage } = setup();
      const folder = library.createFolder({ name: 'Projects' })!;
      expect(folder.parentId).toBeNull();
      const child = library.createFolder({ name: 'Nested', parentId: folder.id })!;
      expect(child.parentId).toBe(folder.id);
      expect(library.createFolder({ name: 'Projects' })!.name).toBe('Projects (2)');

      const document = library.createDocument({ name: 'Plan', source: 'body', folderId: child.id })!;
      expect(document.folderId).toBe(child.id);
      expect(library.getSnapshot().documents[0].folderId).toBe(child.id);

      expect(library.moveDocument(document.id, folder.id)).toBe(true);
      expect(library.getSnapshot().documents[0].folderId).toBe(folder.id);
      expect(library.moveDocument(document.id, 'missing')).toBe(false);

      const reopened = reopen(storage);
      expect(reopened.getSnapshot().folders.map(item => item.name).sort()).toEqual(['Nested', 'Projects', 'Projects (2)']);
      expect(reopened.getSnapshot().documents[0].folderId).toBe(folder.id);
    });

    it('trashes and restores documents without losing their folder', () => {
      const { library } = setup();
      const folder = library.createFolder({ name: 'Work' })!;
      const first = library.createDocument({ name: 'First', source: 'one', folderId: folder.id })!;
      const second = library.createDocument({ name: 'Second', source: 'two' })!;
      expect(library.getSnapshot().selectedId).toBe(second.id);

      expect(library.trashDocument(first.id)).toBe(true);
      expect(library.getSnapshot().documents.find(item => item.id === first.id)?.trashedAt).not.toBeNull();
      expect(library.restoreDocument(first.id)).toBe(true);
      expect(library.getSnapshot().documents.find(item => item.id === first.id)).toMatchObject({
        folderId: folder.id,
        trashedAt: null,
      });
    });

    it('hides a trashed folder subtree and restores it as a unit', () => {
      const { library } = setup();
      const folder = library.createFolder({ name: 'Work' })!;
      const child = library.createFolder({ name: 'Child', parentId: folder.id })!;
      const document = library.createDocument({ name: 'Inside', source: 'body', folderId: child.id })!;
      library.select(document.id);

      expect(library.trashFolder(folder.id)).toBe(true);
      expect(library.getSnapshot().selectedId).not.toBe(document.id);
      expect(library.getSnapshot().folders.find(item => item.id === folder.id)?.trashedAt).not.toBeNull();

      expect(library.restoreFolder(folder.id)).toBe(true);
      expect(library.getSnapshot().folders.find(item => item.id === folder.id)?.trashedAt).toBeNull();
      expect(library.getSnapshot().documents.find(item => item.id === document.id)?.folderId).toBe(child.id);
    });

    it('deletes a folder recursively and empties the trash', () => {
      const { library } = setup();
      const folder = library.createFolder({ name: 'Work' })!;
      const child = library.createFolder({ name: 'Child', parentId: folder.id })!;
      library.createDocument({ name: 'Inside', source: 'body', folderId: child.id });
      const rootDocument = library.createDocument({ name: 'Root', source: 'root' })!;

      expect(library.deleteFolder(folder.id)).toBe(true);
      expect(library.getSnapshot().folders).toEqual([]);
      expect(library.getSnapshot().documents.map(item => item.name)).toEqual(['Root']);
      expect(library.getSnapshot().selectedId).toBe(rootDocument.id);

      const trashed = library.createDocument({ name: 'Trashed', source: 'x' })!;
      library.trashDocument(trashed.id);
      expect(library.emptyTrash()).toBe(true);
      expect(library.getSnapshot().documents.map(item => item.name)).toEqual(['Root']);
      expect(library.emptyTrash()).toBe(false);
    });

    it('migrates a version 1 library into the root without folders or trash', () => {
      const storage = new MemoryStorage();
      storage.values.set(LIBRARY_STORAGE_KEY, JSON.stringify({
        version: 1,
        selectedId: 'old',
        documents: [{ id: 'old', name: 'Old', source: 'body', createdAt: 1, updatedAt: 2 }],
      }));
      const library = new DocumentLibrary({ storage: () => storage, now: () => 0, createId: () => 'new' });
      const snapshot = library.getSnapshot();
      expect(snapshot.problem).toBeNull();
      expect(snapshot.folders).toEqual([]);
      expect(snapshot.documents).toEqual([
        { id: 'old', name: 'Old', source: 'body', folderId: null, trashedAt: null, createdAt: 1, updatedAt: 2 },
      ]);
      expect(snapshot.selectedId).toBe('old');
    });
  });
});

describe('document outline', () => {
  const outline = (source: string) => documentOutline(compileDoc(source));

  it('builds the heading hierarchy, including skipped levels and multiple roots', () => {
    const roots = outline('# Root\n\n### Child\n\n#### Grandchild\n\n## Sibling\n\n# Next');
    expect(roots.map(item => item.title)).toEqual(['Root', 'Next']);
    expect(roots[0].children.map(item => item.title)).toEqual(['Child', 'Sibling']);
    expect(roots[0].children[0].children[0].title).toBe('Grandchild');
    expect(flattenOutline(roots).map(item => item.depth)).toEqual([1, 3, 4, 2, 1]);
  });

  it('uses parsed headings and readable inline text, including Setext and nested headings', () => {
    const roots = outline('# **Bold** and `code` [link](https://example.com)\n\nSetext\n------\n\n> ### Quoted\n\n```md\n# Code\n```\n\n\\# Escaped');
    expect(flattenOutline(roots).map(item => item.title)).toEqual(['Bold and code link', 'Setext', 'Quoted']);
  });

  it('keeps duplicate titles distinct and preserves their source ranges', () => {
    const source = '# Same\r\n\r\n## Same\r\n\r\n## Same';
    const headings = flattenOutline(outline(source));
    expect(new Set(headings.map(item => item.key)).size).toBe(3);
    expect(headings.map(item => source.slice(item.range.start, item.range.end))).toEqual(['# Same', '## Same', '## Same']);
  });

  it('tracks the enclosing section and handles documents without headings', () => {
    const headings = flattenOutline(outline('Intro\n\n# First\n\nText\n\n## Second\n\nMore'));
    expect(outlineHeadingAt(headings, 0)).toBeNull();
    expect(outlineHeadingAt(headings, headings[1].range.start - 1)?.title).toBe('First');
    expect(outlineHeadingAt(headings, 1000)?.title).toBe('Second');
    expect(outline('Just text.')).toEqual([]);
    expect(documentOutline(null)).toEqual([]);
  });

  it('keeps collapse keys stable when prose before a heading changes', () => {
    const before = flattenOutline(outline('# Root\n\nText\n\n## Child'));
    const after = flattenOutline(outline('New intro\n\n# Root\n\nMore text\n\n## Child'));
    expect(after.map(item => item.key)).toEqual(before.map(item => item.key));
  });

  it('lists the headings for each macro call under their rendered titles', () => {
    const calls = ['<use macro="card" title="North">', '<use macro="card" title="South">'];
    const source = [
      '<!-- rhemlet: local-draft-4 + macros -->', '# Rooms', '',
      ...calls, '<macro name="card" params="title">', '## {{ title }}', '</macro>',
    ].join('\n');
    const headings = flattenOutline(outline(source)).slice(1);
    expect(headings.map(heading => heading.title)).toEqual(['North', 'South']);
    expect(new Set(headings.map(heading => heading.nodeId)).size).toBe(2);
    expect(headings.map(({ range }) => source.slice(range.start, range.end))).toEqual(calls);
  });

  it('extracts identical outline headings when htmlIslands is enabled', () => {
    const source = '# Root\n\nIntro.\n\n## **Bold** section\n\n### Leaf\n\n```md\n# Fenced\n```\n\n## Same\n\n## Same';
    const islandDoc = compileDoc(source, { htmlIslands: true });
    expect(islandDoc.nodes.some(node => node.type === 'htmlIsland')).toBe(true);

    const standard = flattenOutline(outline(source));
    const fromIslands = flattenOutline(documentOutline(islandDoc));
    expect(fromIslands.map(({ key, title, depth, range }) => ({ key, title, depth, range })))
      .toEqual(standard.map(({ key, title, depth, range }) => ({ key, title, depth, range })));
  });
});

describe('authored game progress policy', () => {
  const host = createReactHost({ packages: [tetrisPackage, game2048Package] });

  afterEach(() => vi.unstubAllGlobals());

  it('uses the existing document-scoped storage key', () => {
    const saved = '{"format":"rhemlet-component-state/v1","records":{}}';
    const getItem = vi.fn(() => saved);
    vi.stubGlobal('localStorage', { getItem, setItem: vi.fn(), removeItem: vi.fn() });
    const storage = createSavedComponentStateStorage('document-a');
    expect(storage?.key).toBe(componentStateStorageKey('document-a'));
    expect(storage?.read()).toBe(saved);
    expect(getItem).toHaveBeenCalledWith('rhemlet:component-state:document-a');
  });

  it('keeps progress in memory when browser storage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(createSavedComponentStateStorage('document-a')).toBeUndefined();
  });

  it('restores a pre-rename 2048 snapshot only for the matching component configuration', () => {
    const config = createLocalConfig({ components: [game2048Package.definition] });
    const document = compileDoc('<game-2048>', { config });
    const key = 'doc:test:node:local-0';
    // Captured from reactive-md@0.12.2 with the original 2048 manifest.
    const saved = {
      format: 'reactive-md-component-state-document/v1',
      configKey: 'rmd-2ec3d7ebf3fcab59',
      records: {
        [key]: {
          format: 'reactive-md-component-state/v1', component: 'example/game-2048',
          componentVersion: '1.0.0', stateVersion: 0, key, documentId: 'test', data: { score: 120 },
        },
      },
    };
    const lease = new PreviewStateSession().open(document, { documentId: 'test', componentState: saved });
    const state = lease.runtime.services!.state;
    expect(state.snapshot().records[key]?.data).toEqual({ score: 120 });
    expect(state.restore({ ...saved, configKey: 'rmd-0000000000000000' }).accepted).toEqual([]);
    lease.release();
  });

  it('saves progress by default for both games', () => {
    for (const pkg of [tetrisPackage, game2048Package]) {
      expect(pkg.definition.props['save-progress']?.default).toBe(true);
    }
    const document = compileDoc('<tetris>\n\n<game-2048>', host.compileOptions);
    expect(savableComponentNodes(document).map(node => node.name)).toEqual(['tetris', 'game-2048']);
  });

  it('lets the author disable saving per game', () => {
    const document = compileDoc('<tetris save-progress="false">\n\n<game-2048 save-progress="true">', host.compileOptions);
    expect(savableComponentNodes(document).map(node => node.name)).toEqual(['game-2048']);
  });

  it('stops at the first savable component inside a nested document', () => {
    const disabled = compileDoc('<card>\n\n<tetris save-progress="false">\n\n</card>', host.compileOptions);
    expect(hasSavableComponents(disabled)).toBe(false);
    const nested = compileDoc('<card>\n\n<tetris>\n\n</card>\n\n<game-2048>', host.compileOptions);
    expect(savableComponentNodes(nested).map(node => node.name)).toEqual(['tetris', 'game-2048']);
    const nodes = [...nested.nodes];
    const readLaterNode = vi.fn(() => nested.nodes[1]);
    Object.defineProperty(nodes, 1, { get: readLaterNode });
    expect(hasSavableComponents({ ...nested, nodes })).toBe(true);
    expect(readLaterNode).not.toHaveBeenCalled();
  });
});

describe('Playground preview state session', () => {
  const number = '<number label="Amount" bind="amount" initial="2" min="0" max="20">';

  function nodes(document: LocalDocument): LocalNode[] {
    const flatten = (items: LocalNode[]): LocalNode[] => items.flatMap(node => [node, ...flatten(node.children ?? [])]);
    return flatten(document.nodes);
  }

  function control(document: LocalDocument, bind: string) {
    const node = nodes(document).find(item => item.attrs?.bind === bind);
    if (!node) throw new Error(`Missing binding ${bind}`);
    return node;
  }

  it('adopts edited documents in the active lease without replacing the runtime', () => {
    const session = new PreviewStateSession();
    const first = compileDoc(`${number}\n\nBefore`);
    const active = session.open(first);
    active.runtime.set(control(first, 'amount'), 13);
    const next = compileDoc(`${number}\n\nAfter`);
    expect(active.update(next)).toBe(true);
    expect(active.runtime.document).toBe(next);
    expect(active.runtime.getParameter('amount')).toBe(13);
    expect(session.currentState(next)?.amount).toBe(13);
    expect(session.currentState(first)).toBeNull();
    const reset = compileDoc(`${number.replace('initial="2"', 'initial="3"')}\n\nReset`);
    expect(active.update(reset)).toBe(true);
    expect(active.runtime.getParameter('amount')).toBe(3);
    active.release();
    expect(active.update(next)).toBe(false);
  });

  it('does not adopt a stale lease or retain values after retention is disabled', () => {
    const session = new PreviewStateSession();
    const first = compileDoc(number);
    const active = session.open(first);
    const current = session.open(compileDoc(`${number}\n\nCurrent`));
    expect(active.update(compileDoc(`${number}\n\nStale`))).toBe(false);
    session.setRetention(false);
    expect(current.update(compileDoc(`${number}\n\nReset`))).toBe(false);
    active.release();
    current.release();
  });

  it('retains the latest trial values across prose and formula edits and repeated compiles', () => {
    const session = new PreviewStateSession();
    const first = compileDoc(`${number}\n\nTotal: {{ amount * 2 }}`);
    const active = session.open(first);
    active.runtime.set(control(first, 'amount'), 8);
    active.runtime.set(control(first, 'amount'), 11);
    active.release();

    const next = compileDoc(`# Revised prose\n\n${number}\n\nResult: {{ amount * 3 }}`);
    const updated = session.open(next);
    expect(updated.runtime.evaluate('amount * 3')).toBe(33);
    updated.runtime.set(control(next, 'amount'), 7);
    updated.release();
    const repeated = session.open(compileDoc(`${number}\n\nAnother edit`));
    expect(repeated.runtime.snapshot().state.amount).toBe(7);
    repeated.release();
  });

  it('keeps the last valid session through a temporary compile error and unmount', () => {
    const session = new PreviewStateSession();
    const first = compileDoc(number);
    const active = session.open(first);
    active.runtime.set(control(first, 'amount'), 9);
    active.release();
    expect(compileLocal('<number label="Anonymous" initial="oops">').ok).toBe(false);
    const repaired = session.open(compileDoc(`# Repaired\n\n${number}`));
    expect(repaired.runtime.snapshot().state.amount).toBe(9);
    repaired.release();
  });

  it('gates stale worker previews after an explicit reset until the current source compiles', () => {
    const oldDocument = compileDoc(number);
    const newSource = `# New document\n\n${number}`;
    const session = new PreviewStateSession();
    expect(session.canPreview(oldDocument, newSource)).toBe(false);
    const nextDocument = compileDoc(newSource);
    expect(session.canPreview(nextDocument, newSource)).toBe(true);
    const active = session.open(nextDocument);
    expect(session.canPreview(nextDocument, `${newSource}\n\nPending edit`)).toBe(true);
    active.release();
    expect(new PreviewStateSession().canPreview(oldDocument, newSource)).toBe(false);
  });

  it('uses the current runtime values even if the next compile arrives before release', () => {
    const session = new PreviewStateSession();
    const first = compileDoc(number);
    const active = session.open(first);
    active.runtime.set(control(first, 'amount'), 12);
    const next = session.open(compileDoc(`${number}\n\nLatest worker result`));
    expect(next.runtime.snapshot().state.amount).toBe(12);
    active.runtime.set(control(first, 'amount'), 19);
    active.release();
    next.runtime.set(control(next.runtime.document, 'amount'), 5);
    next.release();
    const repeated = session.open(compileDoc(`${number}\n\nFinal edit`));
    expect(repeated.runtime.snapshot().state.amount).toBe(5);
    repeated.release();
  });

  it('resets changed initial definitions, removed bindings, renamed bindings and types', () => {
    for (const replacement of [
      number.replace('initial="2"', 'initial="4"'),
      number.replace('initial="2"', ''),
      number.replace('amount', 'renamed'),
      '<input label="Name" bind="amount" initial="text">',
      'Removed control',
    ]) {
      const session = new PreviewStateSession();
      const first = compileDoc(number);
      const active = session.open(first);
      active.runtime.set(control(first, 'amount'), 13);
      active.release();
      const document = compileDoc(replacement);
      const next = session.open(document);
      expect(next.runtime.snapshot().state).toEqual(document.initialState);
      next.release();
      const restored = session.open(compileDoc(number));
      expect(restored.runtime.snapshot().state.amount).toBe(2);
      restored.release();
    }
  });

  it('treats adding an explicit initial as an author reset even when its effective value is unchanged', () => {
    const session = new PreviewStateSession();
    const first = compileDoc('<number label="Amount" bind="amount" min="0">');
    const active = session.open(first);
    active.runtime.set(control(first, 'amount'), 8);
    active.release();
    const next = session.open(compileDoc('<number label="Amount" bind="amount" min="0" initial="0">'));
    expect(next.runtime.snapshot().state.amount).toBe(0);
    next.release();
  });

  it('validates retained candidates against changed bounds and every shared string control', () => {
    const session = new PreviewStateSession();
    const first = compileDoc(`${number}\n\n<input label="Name" bind="name" initial="Ann">`);
    const active = session.open(first);
    active.runtime.set(control(first, 'amount'), 15);
    active.runtime.set(control(first, 'name'), 'Long name');
    active.release();
    const next = session.open(compileDoc(`${number.replace('max="20"', 'max="10"')}\n\n<input label="Name" bind="name" initial="Ann">\n\n<textarea label="Name again" bind="name" max-length="4">`));
    expect(next.runtime.snapshot().state.amount).toBe(2);
    expect(next.runtime.snapshot().state.name).toBe('Ann');
    next.release();
  });

  it('rechecks step, email and date constraints while retaining still-valid numeric and boolean values', () => {
    const firstSource = `${number}\n\n<number label="Step" bind="stepAmount" initial="2" step="1">\n\n<input label="Email" bind="email">\n\n<date label="Day" bind="day" initial="2026-10-22">\n\n<toggle label="Enabled" bind="enabled">`;
    const session = new PreviewStateSession();
    const first = compileDoc(firstSource);
    const active = session.open(first);
    active.runtime.set(control(first, 'amount'), 8);
    active.runtime.set(control(first, 'stepAmount'), 3);
    active.runtime.set(control(first, 'email'), 'not-an-email');
    active.runtime.set(control(first, 'day'), '2026-11-01');
    active.runtime.set(control(first, 'enabled'), true);
    active.release();
    const nextSource = firstSource
      .replace('max="20"', 'max="10"')
      .replace('step="1"', 'step="2"')
      .replace('label="Email"', 'label="Email" type="email"')
      .replace('label="Day"', 'label="Day" max="2026-10-31"');
    const next = session.open(compileDoc(nextSource));
    expect(next.runtime.snapshot().state).toMatchObject({
      amount: 8, stepAmount: 2, email: '', day: '2026-10-22', enabled: true,
    });
    next.release();
  });

  it('preserves labels and valid select values but resets removed choices', () => {
    const firstSource = '<select bind="flavour" initial="a" label="Before"><option value="a">A</option><option value="b">B</option></select>';
    const session = new PreviewStateSession();
    const first = compileDoc(firstSource);
    const active = session.open(first);
    active.runtime.set(control(first, 'flavour'), 'b');
    active.release();
    const renamedLabel = session.open(compileDoc(firstSource.replace('Before', 'After').replace('>B<', '>Better<')));
    expect(renamedLabel.runtime.snapshot().state.flavour).toBe('b');
    renamedLabel.release();
    const removed = session.open(compileDoc(firstSource.replace('<option value="b">B</option>', '')));
    expect(removed.runtime.snapshot().state.flavour).toBe('a');
    removed.release();
  });

  it('never transfers anonymous controls, timers or positional checklist items', () => {
    const source = `${number}\n\n<number label="Anonymous" initial="3">\n\n<timer label="Timer" bind="seconds" duration="60">\n\n<checklist label="Checklist" bind="done">\n- [ ] First\n- [ ] Second\n</checklist>`;
    const session = new PreviewStateSession();
    const first = compileDoc(source);
    const active = session.open(first);
    active.runtime.set(control(first, 'amount'), 9);
    const anonymous = nodes(first).find(node => node.name === 'number' && !node.attrs?.bind)!;
    active.runtime.set(anonymous, 7);
    active.runtime.set(control(first, 'seconds'), 27);
    active.runtime.set(control(first, 'done'), ['item-2']);
    active.release();
    const nextDocument = compileDoc(`# New heading\n\n${source}`);
    const next = session.open(nextDocument);
    expect(next.runtime.snapshot().state.amount).toBe(9);
    expect(next.runtime.get(nodes(nextDocument).find(node => node.name === 'number' && !node.attrs?.bind)!)).toBe(3);
    expect(next.runtime.snapshot().state.seconds).toBe(60);
    expect(next.runtime.snapshot().state.done).toEqual([]);
    next.release();
  });

  it('disables retention for following edits and isolates fresh sessions for reset actions', () => {
    const session = new PreviewStateSession();
    const first = compileDoc(number);
    const active = session.open(first);
    active.runtime.set(control(first, 'amount'), 10);
    session.setRetention(false);
    expect(active.runtime.snapshot().state.amount).toBe(10);
    active.release();
    const reset = session.open(compileDoc(`${number}\n\nEdit while disabled`));
    expect(reset.runtime.snapshot().state.amount).toBe(2);
    reset.runtime.set(control(reset.runtime.document, 'amount'), 6);
    session.setRetention(true);
    reset.release();
    const retained = session.open(compileDoc(`${number}\n\nEnabled again`));
    expect(retained.runtime.snapshot().state.amount).toBe(6);
    retained.release();
    const fresh = new PreviewStateSession().open(first);
    expect(fresh.runtime.snapshot().state.amount).toBe(2);
    fresh.release();
  });

  it('supports StrictMode cleanup replay, idempotent disposal and immutable initial documents', () => {
    const session = new PreviewStateSession();
    const document = compileDoc(number);
    const before = JSON.stringify(document);
    const first = session.open(document);
    first.release();
    first.release();
    expect(() => first.runtime.snapshot()).toThrow();
    const replayed = session.open(document);
    replayed.runtime.set(control(document, 'amount'), 8);
    replayed.release();
    const afterEdit = session.open(compileDoc(`${number}\n\nNext`));
    expect(afterEdit.runtime.snapshot().state.amount).toBe(8);
    expect(JSON.stringify(document)).toBe(before);
    afterEdit.release();
  });

  it('exposes current export state only while the exact source is active', () => {
    const session = new PreviewStateSession();
    const first = compileDoc(number);
    expect(session.currentState(first)).toBeNull();

    const active = session.open(first);
    const initial = session.currentState(first);
    expect(initial).not.toBeNull();
    expect(initial?.amount).toBe(2);

    active.runtime.set(control(first, 'amount'), 9);
    expect(session.currentState(first)?.amount).toBe(9);

    const other = compileDoc(`# Another document\n\n${number}`);
    expect(session.currentState(other)).toBeNull();

    active.release();
    expect(session.currentState(first)).toBeNull();
    expect(session.currentState(other)).toBeNull();
  });

  it('retains values for compatible recompiles without exposing a stale source', () => {
    const session = new PreviewStateSession();
    const first = compileDoc(number);
    const active = session.open(first);
    active.runtime.set(control(first, 'amount'), 14);
    active.release();

    const nextSource = `# Compatible revision\n\n${number}`;
    const next = compileDoc(nextSource);
    const reopened = session.open(next);
    expect(reopened.runtime.snapshot().state.amount).toBe(14);
    expect(session.currentState(next)?.amount).toBe(14);
    // The retained snapshot is still available for compatible recompiles, but
    // it is reported only for the source that is currently running.
    expect(session.currentState(first)).toBeNull();
    expect(session.currentState(compileDoc(nextSource))?.amount).toBe(14);

    const replacement = compileDoc(number.replace('initial="2"', 'initial="5"'));
    const switched = session.open(replacement);
    expect(switched.runtime.snapshot().state.amount).toBe(5);
    expect(session.currentState(replacement)?.amount).toBe(5);
    expect(session.currentState(next)).toBeNull();
    expect(session.currentState(first)).toBeNull();

    switched.release();
    reopened.release();
    expect(session.currentState(replacement)).toBeNull();
  });
});

describe('browser document images', () => {
  const png = Uint8Array.from(
    atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='),
    char => char.charCodeAt(0),
  );
  const file = (bytes = png, type = 'image/png') => new File([bytes], 'photo.png', { type });

  it('reads raster content and records its exact source URL and metadata', async () => {
    const asset = await createImageAsset(file(), 'images/photo.png');
    expect(asset).toMatchObject({ url: 'images/photo.png', name: 'photo.png', mime: 'image/png', size: png.length });
    expect(asset.dataUrl).toBe(`data:image/png;base64,${btoa(String.fromCharCode(...png))}`);
    expect(validateImageManifest([asset])).toEqual([asset]);
  });

  it('rejects empty, unsupported, spoofed and oversized files before exporting', async () => {
    await expect(createImageAsset(file(new Uint8Array()), 'a')).rejects.toMatchObject({ code: 'empty' });
    await expect(createImageAsset(file(new TextEncoder().encode('<svg onload="alert(1)"/>')), 'a')).rejects.toMatchObject({ code: 'type' });
    await expect(createImageAsset(file(png, 'image/jpeg'), 'a')).rejects.toMatchObject({ code: 'type' });
    await expect(createImageAsset(file(new Uint8Array(MAX_IMAGE_BYTES + 1)), 'a')).rejects.toMatchObject({ code: 'size' });
  });

  it('ignores file extensions and accepts supported signatures', async () => {
    for (const [bytes, mime] of [
      [png, 'image/png'],
      [new Uint8Array([255, 216, 255, 224]), 'image/jpeg'],
      [new TextEncoder().encode('GIF89a123'), 'image/gif'],
      [new TextEncoder().encode('RIFF0000WEBP'), 'image/webp'],
    ] as const) {
      const asset = await createImageAsset(new File([bytes], 'unknown', { type: '' }), 'assets/file');
      expect(asset.mime).toBe(mime);
    }
  });

  it('revalidates saved data and rejects duplicate or unsafe keys', async () => {
    const asset = await createImageAsset(file(), 'photo.png');
    expect(() => validateImageManifest([{ ...asset, size: 1 }])).toThrow();
    expect(() => validateImageManifest([{ ...asset, dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+' }])).toThrow();
    expect(() => validateImageManifest([{ ...asset, dataUrl: 'data:image/png;base64,bm90IGFuIGltYWdl' }])).toThrow();
    expect(() => validateImageManifest([asset, asset])).toThrow();
    for (const url of ['__proto__', '', 'a\u0000b', 'a'.repeat(4097)]) {
      expect(() => validateImageManifest([{ ...asset, url }])).toThrow();
    }
  });

  it('enforces aggregate bytes and entry count', async () => {
    const large = new Uint8Array(MAX_IMAGE_BYTES);
    large.set(png);
    const asset = await createImageAsset(file(large), 'large.png');
    expect(MAX_IMAGE_TOTAL_BYTES).toBe(3 * MAX_IMAGE_BYTES);
    expect(() => validateImageManifest(Array.from({ length: 4 }, (_, i) => ({ ...asset, url: `${i}.png` })))).toThrow();
    const small = await createImageAsset(file(), 'small.png');
    expect(() => validateImageManifest(Array.from({ length: 65 }, (_, i) => ({ ...small, url: `${i}.png` })))).toThrow();
  });

  it('exports only referenced assets and reports all missing URLs without fetching', async () => {
    const document = compileDoc('![a](images/a.png)\n\n![again](images/a.png)\n\n![b](https://example.com/b.png)');
    const a = await createImageAsset(file(), 'images/a.png');
    const unused = { ...a, url: 'unused.png' } satisfies ImageAsset;
    const resolved = resolveDocumentImages(document, [a, unused]);
    expect(resolved.missing).toEqual(['https://example.com/b.png']);
    expect(Object.keys(resolved.images)).toEqual(['images/a.png']);
    expect(resolved.references).toEqual(['images/a.png', 'https://example.com/b.png']);
  });

  it('isolates personal document image keys from examples and from each other', () => {
    expect(documentImageKey('documents', 'en', 'intro', 'doc-1')).toBe('document:doc-1');
    expect(documentImageKey('documents', 'zh', 'other', 'doc-1')).toBe('document:doc-1');
    expect(documentImageKey('documents', 'en', 'intro', 'doc-2')).toBe('document:doc-2');
    expect(documentImageKey('documents', 'en', 'intro', null)).toBe('document:none');
    expect(documentImageKey('documents', 'en', 'intro', undefined)).toBe('document:none');
    expect(documentImageKey('example', 'en', 'intro', 'doc-1')).toBe('en:intro');
    expect(documentImageKey('example', 'zh', 'intro', null)).toBe('zh:intro');
  });
});
