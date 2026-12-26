import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { localizeMessages, type Language, type Localized } from '../ui/i18n';
import {
  MAX_DOCUMENT_NAME_LENGTH, MAX_FOLDER_NAME_LENGTH,
  activeFolders, documentInTrash, folderInTrash, trashedRoots,
  type LibraryDocument, type LibraryFolder,
} from './document-library-codec';
import type { LibraryMode, LibrarySnapshot } from './document-library';
import {
  ChevronRightIcon, FileIcon, FilePlusIcon, FilesIcon, FolderIcon,
  FolderPlusIcon, PencilIcon, RestoreIcon, TrashIcon,
} from '../ui/icons';
import { EXAMPLE_SECTIONS, type LocalizedExample } from '../content/examples';
import { useScrollContainer } from '../ui/use-scroll-container';
import './document-tree.css';

const MESSAGES = {
  region: ['Document manager', '文档管理'],
  newFile: ['New document', '新建文档'],
  newFolder: ['New folder', '新建文件夹'],
  rename: ['Rename', '重命名'],
  moveToTrash: ['Move to trash', '移到回收站'],
  restore: ['Restore', '恢复'],
  deleteForever: ['Delete permanently', '永久删除'],
  emptyTrash: ['Empty trash', '清空回收站'],
  emptyTrashConfirm: ['Delete everything in Trash permanently? This cannot be undone.', '永久删除回收站中的全部内容？此操作无法撤销。'],
  deleteConfirm: [(name: string) => `Delete “${name}” permanently? This cannot be undone.`, (name: string) => `永久删除“${name}”？此操作无法撤销。`],
  delete: ['Delete', '删除'],
  cancel: ['Cancel', '取消'],
  close: ['Close sidebar', '关闭侧栏'],
  examples: ['Examples', '示例'],
  documents: ['Documents', '文档'],
  trash: ['Trash', '回收站'],
  untitled: ['Untitled document', '未命名文档'],
  importedName: ['Imported document', '导入的文档'],
  copySuffix: [' copy', ' 副本'],
  newFolderName: ['New folder', '新建文件夹'],
  noDocuments: ['No documents yet', '还没有文档'],
  trashEmpty: ['Trash is empty', '回收站为空'],
  collapse: [(name: string) => `Collapse ${name}`, (name: string) => `收起 ${name}`],
  expand: [(name: string) => `Expand ${name}`, (name: string) => `展开 ${name}`],
  saving: ['Saving', '保存中'],
  saved: ['Saved', '已保存'],
  failed: ['Not saved', '未保存'],
  retry: ['Retry save', '重试保存'],
  corrupt: ['Saved documents could not be read completely. Valid entries were kept.', '已保存的文档未能完整读取，有效条目已保留。'],
  unavailable: ['Browser storage is unavailable. Documents stay in this tab only.', '浏览器存储不可用，文档只保存在当前标签页。'],
  sections: {
    scenario: ['Scenarios', '场景'],
    capability: ['Capabilities', '能力演示'],
    integration: ['Integrations', '集成'],
    debug: ['Diagnostics', '诊断'],
  },
} as const;

export type DocumentTreeCopy = Localized<typeof MESSAGES>;
export const TREE_COPY: Record<Language, DocumentTreeCopy> = localizeMessages(MESSAGES);

type ItemKind = 'document' | 'folder';
type TreeSelection = { kind: ItemKind | 'example'; id: string } | { kind: 'root' | 'trash' } | null;
type RenameState = { kind: ItemKind; id: string; value: string };
type ConfirmState = { kind: 'empty-trash' } | { kind: 'delete'; target: { kind: ItemKind; id: string; name: string } } | null;

interface RowProps {
  depth: number;
  icon: ReactNode;
  label: string;
  expanded?: boolean;
  hasChildren?: boolean;
  active?: boolean;
  muted?: boolean;
  dropActive?: boolean;
  draggable?: boolean;
  nodeId?: string;
  nodeKind?: ItemKind | 'example' | 'root' | 'trash';
  trailing?: ReactNode;
  onClick(): void;
  onToggle?(): void;
  onDragStart?(event: DragEvent<HTMLDivElement>): void;
  onDragOver?(event: DragEvent<HTMLDivElement>): void;
  onDragLeave?(event: DragEvent<HTMLDivElement>): void;
  onDrop?(event: DragEvent<HTMLDivElement>): void;
  renaming?: { value: string; maxLength: number; onChange(value: string): void; onCommit(): void; onCancel(): void } | null;
  labels: DocumentTreeCopy;
}

function TreeRow(props: RowProps) {
  const { depth, icon, label, expanded, hasChildren, active, muted, trailing, renaming } = props;
  return (
    <div
      className={`tree-row${active ? ' is-active' : ''}${muted ? ' is-muted' : ''}${props.dropActive ? ' is-drop-target' : ''}`}
      style={{ paddingLeft: 6 + depth * 14 }} role="treeitem"
      data-tree-id={props.nodeId} data-tree-kind={props.nodeKind}
      aria-selected={active || undefined} aria-expanded={hasChildren ? expanded : undefined}
      draggable={props.draggable} onDragStart={props.onDragStart}
      onDragOver={props.onDragOver} onDragLeave={props.onDragLeave} onDrop={props.onDrop}>
      {hasChildren ? (
        <button type="button" className={`tree-disclosure${expanded ? ' is-open' : ''}`}
          aria-label={expanded ? props.labels.collapse(label) : props.labels.expand(label)}
          onClick={event => { event.stopPropagation(); props.onToggle?.(); }}>
          <ChevronRightIcon size={14} />
        </button>
      ) : <span className="tree-disclosure-spacer" aria-hidden="true" />}
      <span className="tree-icon" aria-hidden="true">{icon}</span>
      {renaming ? (
        <input className="tree-rename" autoFocus value={renaming.value} maxLength={renaming.maxLength} aria-label={label}
          onChange={event => renaming.onChange(event.target.value)} onBlur={renaming.onCommit}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); renaming.onCommit(); }
            if (event.key === 'Escape') { event.preventDefault(); renaming.onCancel(); }
          }} />
      ) : <button type="button" className="tree-label" title={label} onClick={props.onClick}>{label}</button>}
      {trailing && <span className="tree-trailing">{trailing}</span>}
    </div>
  );
}

function ToolButton({ label, danger, disabled, onClick, icon }: {
  label: string; danger?: boolean; disabled?: boolean; onClick(): void; icon: ReactNode;
}) {
  return <button type="button" className={`icon-button${danger ? ' is-danger' : ''}`}
    title={label} aria-label={label} disabled={disabled} onClick={onClick}>{icon}</button>;
}

export interface DocumentTreeProps {
  snapshot: LibrarySnapshot;
  examples: readonly LocalizedExample[];
  language: Language;
  activeMode: LibraryMode;
  activeExampleId: string | null;
  onCreateDocument(folderId: string | null): string | null;
  onCreateFolder(parentId: string | null): { id: string; name: string } | null;
  onSelectDocument(id: string): void;
  onSelectExample(id: string): void;
  onRename(kind: ItemKind, id: string, name: string): void;
  onTrash(kind: ItemKind, id: string): void;
  onRestore(kind: ItemKind, id: string): void;
  onDelete(kind: ItemKind, id: string): void;
  onEmptyTrash(): void;
  onMoveDocument(id: string, folderId: string | null): void;
  onMoveFolder(id: string, parentId: string | null): void;
  onRetry(): void;
}

const TREE_MIME = 'application/x-reactive-md-tree';

export function DocumentTree(props: DocumentTreeProps) {
  const { snapshot, examples, activeMode, activeExampleId } = props;
  const copy = TREE_COPY[props.language];
  const scrollRef = useScrollContainer<HTMLDivElement>();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(['examples']));
  const [selected, setSelected] = useState<TreeSelection>(null);
  const [renaming, setRenaming] = useState<RenameState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const foldersById = useMemo(() => new Map(snapshot.folders.map(f => [f.id, f])), [snapshot.folders]);
  const documentsById = useMemo(() => new Map(snapshot.documents.map(d => [d.id, d])), [snapshot.documents]);
  const activeFolderList = useMemo(() => activeFolders(snapshot), [snapshot]);
  const trash = useMemo(() => trashedRoots(snapshot), [snapshot]);
  const rootFolders = activeFolderList.filter(f => f.parentId === null);
  const rootDocuments = snapshot.documents.filter(d => d.folderId === null && !documentInTrash(d, snapshot.folders));

  useEffect(() => {
    setSelected(prev => {
      if (prev?.kind === 'folder' && foldersById.has(prev.id)) return prev;
      if (activeMode === 'example' && activeExampleId) return { kind: 'example', id: activeExampleId };
      if (activeMode === 'documents' && snapshot.selectedId) return { kind: 'document', id: snapshot.selectedId };
      return null;
    });
  }, [activeMode, activeExampleId, snapshot.selectedId, foldersById]);

  const toggle = (key: string) => setExpanded(prev => { const next = new Set(prev); if (!next.delete(key)) next.add(key); return next; });
  const openFolder = (key: string) => setExpanded(prev => new Set(prev).add(key));

  const dragStart = (kind: ItemKind, id: string) => (event: DragEvent<HTMLDivElement>) => {
    event.dataTransfer.setData(TREE_MIME, JSON.stringify({ kind, id }));
    event.dataTransfer.effectAllowed = 'move';
  };

  const dragHandlers = (id: string, targetFolderId: string | null, stop = true) => ({
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (stop) event.stopPropagation();
      event.dataTransfer.dropEffect = 'move';
      setDropTarget(id);
    },
    onDragLeave: (event: DragEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(null);
    },
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (stop) event.stopPropagation();
      const raw = event.dataTransfer.getData(TREE_MIME);
      if (raw) {
        try {
          const item = JSON.parse(raw) as { kind?: string; id?: string };
          if (item.id && item.kind === 'document') props.onMoveDocument(item.id, targetFolderId);
          else if (item.id && item.kind === 'folder') props.onMoveFolder(item.id, targetFolderId);
        } catch { /* Ignore unrelated drops. */ }
      }
      setDropTarget(null);
    },
  });

  const target = useMemo(() => {
    if (selected?.kind === 'document') {
      const doc = documentsById.get(selected.id);
      return doc ? { kind: 'document' as const, id: doc.id, name: doc.name, folderId: doc.folderId, trashed: documentInTrash(doc, snapshot.folders) } : null;
    }
    if (selected?.kind === 'folder') {
      const folder = foldersById.get(selected.id);
      return folder ? { kind: 'folder' as const, id: folder.id, name: folder.name, folderId: folder.id, trashed: folderInTrash(folder, snapshot.folders) } : null;
    }
    return null;
  }, [selected, documentsById, foldersById, snapshot.folders]);

  const parentFolderForNewItem = (): string | null => {
    if (!target || target.trashed || !target.folderId) return null;
    const folder = foldersById.get(target.folderId);
    return folder && !folderInTrash(folder, snapshot.folders) ? folder.id : null;
  };

  const commitRename = () => {
    if (!renaming) return;
    const name = renaming.value.trim();
    const current = renaming;
    setRenaming(null);
    if (name) props.onRename(current.kind, current.id, name);
  };

  const renameProps = (kind: ItemKind, id: string) => (renaming?.kind === kind && renaming.id === id ? {
    value: renaming.value,
    maxLength: kind === 'folder' ? MAX_FOLDER_NAME_LENGTH : MAX_DOCUMENT_NAME_LENGTH,
    onChange: (value: string) => setRenaming(curr => curr ? { ...curr, value } : curr),
    onCommit: commitRename,
    onCancel: () => setRenaming(null),
  } : null);

  const documentRow = (doc: LibraryDocument, depth: number, withinTrash = false): ReactNode => (
    <TreeRow key={doc.id} depth={depth} icon={<FileIcon />} label={doc.name} nodeId={doc.id} nodeKind="document"
      active={selected?.kind === 'document' && selected.id === doc.id}
      muted={withinTrash || documentInTrash(doc, snapshot.folders)}
      draggable={!withinTrash} onDragStart={dragStart('document', doc.id)}
      onClick={() => { setSelected({ kind: 'document', id: doc.id }); props.onSelectDocument(doc.id); }}
      renaming={renameProps('document', doc.id)} labels={copy} />
  );

  const folderRow = (folder: LibraryFolder, depth: number, withinTrash = false): ReactNode => {
    const key = `${withinTrash ? 'trash:' : ''}folder:${folder.id}`;
    const open = expanded.has(key);
    const children = (withinTrash ? snapshot.folders : activeFolderList).filter(item => item.parentId === folder.id);
    const documents = snapshot.documents.filter(doc => doc.folderId === folder.id && (withinTrash || !documentInTrash(doc, snapshot.folders)));
    return <div key={folder.id} className="tree-branch" role="group">
      <TreeRow depth={depth} icon={<FolderIcon />} label={folder.name} nodeId={folder.id} nodeKind="folder"
        expanded={open} hasChildren={children.length > 0 || documents.length > 0}
        active={selected?.kind === 'folder' && selected.id === folder.id}
        muted={withinTrash} dropActive={!withinTrash && dropTarget === folder.id}
        onClick={() => { setSelected({ kind: 'folder', id: folder.id }); toggle(key); }}
        onToggle={() => toggle(key)}
        {...(withinTrash ? {} : dragHandlers(folder.id, folder.id))}
        renaming={withinTrash ? null : renameProps('folder', folder.id)} labels={copy} />
      {open && <>
        {children.map(child => folderRow(child, depth + 1, withinTrash))}
        {documents.map(doc => documentRow(doc, depth + 1, withinTrash))}
      </>}
    </div>;
  };

  const trashCount = trash.documents.length + trash.folders.length;
  const newItemDisabled = selected?.kind === 'trash' || (target?.trashed ?? false);
  const exampleGroups = EXAMPLE_SECTIONS
    .map(section => ({ section, items: examples.filter(example => example.section === section) }))
    .filter(group => group.items.length > 0);

  return <section className="document-tree" aria-label={copy.region}>
    <div className="tree-toolbar" role="toolbar" aria-label={copy.region}>
      <ToolButton label={copy.newFile} disabled={newItemDisabled} icon={<FilePlusIcon />} onClick={() => {
        const parent = parentFolderForNewItem();
        if (parent) openFolder(`folder:${parent}`);
        const id = props.onCreateDocument(parent);
        if (id) setSelected({ kind: 'document', id });
      }} />
      <ToolButton label={copy.newFolder} disabled={newItemDisabled} icon={<FolderPlusIcon />} onClick={() => {
        const parent = parentFolderForNewItem();
        const folder = props.onCreateFolder(parent);
        if (!folder) return;
        if (parent) openFolder(`folder:${parent}`);
        openFolder(`folder:${folder.id}`);
        setSelected({ kind: 'folder', id: folder.id });
        setRenaming({ kind: 'folder', id: folder.id, value: folder.name });
      }} />
      {target?.trashed ? <>
        <ToolButton label={copy.restore} onClick={() => props.onRestore(target.kind, target.id)} icon={<RestoreIcon />} />
        <ToolButton label={copy.deleteForever} danger
          onClick={() => setConfirm({ kind: 'delete', target: { kind: target.kind, id: target.id, name: target.name } })} icon={<TrashIcon />} />
      </> : <ToolButton label={copy.moveToTrash} disabled={!target}
        onClick={() => target && props.onTrash(target.kind, target.id)} icon={<TrashIcon />} />}
      <ToolButton label={copy.rename} disabled={!target || target.trashed}
        onClick={() => target && setRenaming({ kind: target.kind, id: target.id, value: target.name })} icon={<PencilIcon />} />
    </div>

    <div className="tree-scroll" role="tree" aria-label={copy.region} ref={scrollRef}>
      <div className="tree-branch" role="group">
        <TreeRow depth={0} icon={<FilesIcon />} label={copy.examples} expanded={expanded.has('examples')}
          hasChildren={exampleGroups.length > 0} onClick={() => toggle('examples')} onToggle={() => toggle('examples')} labels={copy} />
        {expanded.has('examples') && exampleGroups.map(group => {
          const key = `examples:${group.section}`;
          const open = expanded.has(key);
          return <div key={group.section} className="tree-branch" role="group">
            <TreeRow depth={1} icon={<FolderIcon />} label={copy.sections[group.section]} expanded={open}
              hasChildren onClick={() => toggle(key)} onToggle={() => toggle(key)} labels={copy} />
            {open && group.items.map(example => <TreeRow key={example.id} depth={2} icon={<FileIcon />}
              label={example.title} nodeId={example.id} nodeKind="example"
              active={activeMode === 'example' && activeExampleId === example.id}
              onClick={() => { setSelected({ kind: 'example', id: example.id }); props.onSelectExample(example.id); }} labels={copy} />)}
          </div>;
        })}
      </div>

      <div className="tree-divider" role="separator" />

      <div className={`tree-branch${dropTarget === 'root' ? ' is-drop-root' : ''}`} role="group" {...dragHandlers('root', null, false)}>
        <TreeRow depth={0} icon={<FilesIcon />} label={copy.documents} nodeId="documents" nodeKind="root"
          active={selected?.kind === 'root'} onClick={() => setSelected({ kind: 'root' })} labels={copy} />
        {rootFolders.map(folder => folderRow(folder, 1))}
        {rootDocuments.map(doc => documentRow(doc, 1))}
        {rootFolders.length === 0 && rootDocuments.length === 0 && <p className="tree-empty">{copy.noDocuments}</p>}
      </div>

      <div className="tree-divider" role="separator" />

      <div className="tree-branch" role="group">
        <TreeRow depth={0} icon={<TrashIcon />} label={copy.trash} nodeId="trash" nodeKind="trash"
          expanded={expanded.has('trash')} hasChildren={trashCount > 0} active={selected?.kind === 'trash'}
          onClick={() => { setSelected({ kind: 'trash' }); toggle('trash'); }} onToggle={() => toggle('trash')}
          trailing={trashCount > 0 && expanded.has('trash') ? (
            <button type="button" className="icon-button is-small is-danger" title={copy.emptyTrash} aria-label={copy.emptyTrash}
              onClick={event => { event.stopPropagation(); setConfirm({ kind: 'empty-trash' }); }}>
              <TrashIcon size={14} />
            </button>
          ) : null} labels={copy} />
        {expanded.has('trash') && <>
          {trash.folders.map(folder => folderRow(folder, 1, true))}
          {trash.documents.map(doc => documentRow(doc, 1, true))}
          {trashCount === 0 && <p className="tree-empty">{copy.trashEmpty}</p>}
        </>}
      </div>
    </div>

    {confirm && <div className="tree-confirm" role="alert">
      <p>{confirm.kind === 'empty-trash' ? copy.emptyTrashConfirm : copy.deleteConfirm(confirm.target.name)}</p>
      <div className="tree-confirm-actions">
        <button type="button" className="button button-danger" onClick={() => {
          if (confirm.kind === 'empty-trash') props.onEmptyTrash();
          else props.onDelete(confirm.target.kind, confirm.target.id);
          setConfirm(null);
        }}>{copy.delete}</button>
        <button type="button" className="button button-quiet" onClick={() => setConfirm(null)}>{copy.cancel}</button>
      </div>
    </div>}

    <div className={`tree-status is-${snapshot.saveStatus}`} role="status" aria-live="polite">
      <span className="tree-status-dot" aria-hidden="true" />
      <span>{copy[snapshot.saveStatus]}</span>
      {snapshot.saveStatus === 'failed' && <button type="button" className="button button-quiet" onClick={props.onRetry}>{copy.retry}</button>}
    </div>
    {snapshot.problem && <p className="tree-problem" role="alert">{copy[snapshot.problem]}</p>}
  </section>;
}
