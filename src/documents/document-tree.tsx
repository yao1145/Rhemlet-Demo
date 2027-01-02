import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { localizeMessages, type Language, type Localized } from '../ui/i18n';
import {
  MAX_DOCUMENT_NAME_LENGTH, MAX_FOLDER_NAME_LENGTH,
  activeFolders, documentInTrash, folderInTrash, trashedRoots,
  type LibraryDocument, type LibraryFolder,
} from './document-library-codec';
import type { LibraryMode, LibrarySnapshot } from './document-library';
import {
  ChevronRightIcon, FileIcon, FilePlusIcon, FilesIcon, FolderDownloadIcon, FolderIcon,
  FolderPlusIcon, FolderUploadIcon, PencilIcon, RestoreIcon, TrashIcon,
} from '../ui/icons';
import {
  countExportableDocuments, type FolderImportResult, type ImportFileLike,
  type PlannedFolderImport, type SourceExportFormat,
} from './document-transfer';
import { EXAMPLE_SECTIONS, type LocalizedExample } from '../content/examples';
import { useScrollContainer } from '../ui/use-scroll-container';
import './document-tree.css';

const MESSAGES = {
  region: ['Document manager', '文档管理'],
  newFile: ['New document', '新建文档'],
  newFolder: ['New folder', '新建文件夹'],
  importFolder: ['Import folder', '导入文件夹'],
  exportZip: ['Batch export (ZIP)', '批量导出 (ZIP)'],
  exportRmdZip: ['Export .rmd (ZIP)', '导出 .rmd (ZIP)'],
  exportMdZip: ['Export .md (ZIP)', '导出 .md (ZIP)'],
  importEmpty: ['No .md or .rmd files found.', '未找到 .md 或 .rmd 文件。'],
  importFailed: ['Could not import folder.', '导入文件夹失败。'],
  importDone: [
    (count: number, skipped: number) => skipped > 0
      ? `Imported ${count} document${count === 1 ? '' : 's'} (${skipped} skipped by size or limit).`
      : `Imported ${count} document${count === 1 ? '' : 's'}.`,
    (count: number, skipped: number) => skipped > 0
      ? `已导入 ${count} 份文档（跳过 ${skipped} 个超限文件）。`
      : `已导入 ${count} 份文档。`,
  ],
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

export type TreeContextTarget =
  | { kind: 'root'; hasDocuments?: boolean }
  | { kind: 'trash'; hasItems: boolean }
  | { kind: 'document'; id: string; name: string; folderId: string | null; trashed: boolean }
  | { kind: 'folder'; id: string; name: string; trashed: boolean; hasDocuments?: boolean }
  | { kind: 'export-picker'; folderId: string | null };

export type TreeContextActionId =
  | 'new-file' | 'new-folder' | 'import-folder' | 'export-rmd' | 'export-md'
  | 'rename' | 'trash' | 'restore' | 'delete' | 'empty-trash';

export function treeContextActionIds(target: TreeContextTarget): TreeContextActionId[] {
  if (target.kind === 'export-picker') return ['export-rmd', 'export-md'];
  if (target.kind === 'root') {
    return target.hasDocuments
      ? ['new-file', 'new-folder', 'import-folder', 'export-rmd', 'export-md']
      : ['new-file', 'new-folder', 'import-folder'];
  }
  if (target.kind === 'trash') return target.hasItems ? ['empty-trash'] : [];
  if (target.trashed) return ['restore', 'delete'];
  if (target.kind === 'folder') {
    return target.hasDocuments
      ? ['new-file', 'new-folder', 'import-folder', 'export-rmd', 'export-md', 'rename', 'trash']
      : ['new-file', 'new-folder', 'import-folder', 'rename', 'trash'];
  }
  return ['new-file', 'new-folder', 'rename', 'trash'];
}

interface ContextMenuState {
  x: number;
  y: number;
  target: TreeContextTarget;
}

function TreeContextMenu({ menu, copy, onAction, onClose }: {
  menu: ContextMenuState;
  copy: DocumentTreeCopy;
  onAction(action: TreeContextActionId): void;
  onClose(): void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  const actions = useMemo(() => treeContextActionIds(menu.target), [menu.target]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const pad = 8;
    const maxLeft = Math.max(pad, window.innerWidth - el.offsetWidth - pad);
    const maxTop = Math.max(pad, window.innerHeight - el.offsetHeight - pad);
    setPos({
      left: Math.min(Math.max(pad, menu.x), maxLeft),
      top: Math.min(Math.max(pad, menu.y), maxTop),
    });
  }, [menu.x, menu.y, actions.length]);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  if (!actions.length || typeof document === 'undefined') return null;

  const meta: Record<TreeContextActionId, { label: string; icon: ReactNode; danger?: boolean }> = {
    'new-file': { label: copy.newFile, icon: <FilePlusIcon size={15} /> },
    'new-folder': { label: copy.newFolder, icon: <FolderPlusIcon size={15} /> },
    'import-folder': { label: copy.importFolder, icon: <FolderUploadIcon size={15} /> },
    'export-rmd': { label: copy.exportRmdZip, icon: <FolderDownloadIcon size={15} /> },
    'export-md': { label: copy.exportMdZip, icon: <FolderDownloadIcon size={15} /> },
    rename: { label: copy.rename, icon: <PencilIcon size={15} /> },
    trash: { label: copy.moveToTrash, icon: <TrashIcon size={15} />, danger: true },
    restore: { label: copy.restore, icon: <RestoreIcon size={15} /> },
    delete: { label: copy.deleteForever, icon: <TrashIcon size={15} />, danger: true },
    'empty-trash': { label: copy.emptyTrash, icon: <TrashIcon size={15} />, danger: true },
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(current + 1 + items.length) % items.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(current - 1 + items.length) % items.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      className="tree-context-menu"
      role="menu"
      aria-label={copy.region}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={event => event.preventDefault()}
      onKeyDown={handleMenuKeyDown}
    >
      {actions.map((action, index) => {
        const item = meta[action];
        const needsDivider = index > 0 && (action === 'import-folder' || action === 'rename');
        return <div key={action} role="none">
          {needsDivider && <div className="tree-context-divider" role="separator" />}
          <button
            type="button"
            role="menuitem"
            data-tree-context-action={action}
            className={`tree-context-item${item.danger ? ' is-danger' : ''}`}
            onClick={() => onAction(action)}
          >
            <span className="tree-context-icon" aria-hidden="true">{item.icon}</span>
            <span>{item.label}</span>
          </button>
        </div>;
      })}
    </div>,
    document.body,
  );
}

interface RowProps {
  depth: number;
  icon: ReactNode;
  label: string;
  expanded?: boolean;
  hasChildren?: boolean;
  active?: boolean;
  contextActive?: boolean;
  muted?: boolean;
  dropActive?: boolean;
  draggable?: boolean;
  nodeId?: string;
  nodeKind?: ItemKind | 'example' | 'root' | 'trash';
  trailing?: ReactNode;
  onClick(): void;
  onContextMenu?(event: MouseEvent<HTMLDivElement>): void;
  onToggle?(): void;
  onDragStart?(event: DragEvent<HTMLDivElement>): void;
  onDragOver?(event: DragEvent<HTMLDivElement>): void;
  onDragLeave?(event: DragEvent<HTMLDivElement>): void;
  onDrop?(event: DragEvent<HTMLDivElement>): void;
  renaming?: { value: string; maxLength: number; onChange(value: string): void; onCommit(): void; onCancel(): void } | null;
  labels: DocumentTreeCopy;
}

function TreeRow(props: RowProps) {
  const { icon, label, expanded, hasChildren, active, contextActive, muted, trailing, renaming } = props;
  return (
    <div
      className={`tree-row${active ? ' is-active' : ''}${contextActive ? ' is-context-target' : ''}${muted ? ' is-muted' : ''}${props.dropActive ? ' is-drop-target' : ''}${hasChildren ? ' has-children' : ''}`}
      role="treeitem"
      data-tree-id={props.nodeId} data-tree-kind={props.nodeKind}
      aria-selected={active || undefined} aria-expanded={hasChildren ? expanded : undefined}
      draggable={props.draggable} onDragStart={props.onDragStart}
      onDragOver={props.onDragOver} onDragLeave={props.onDragLeave} onDrop={props.onDrop}
      onContextMenu={props.onContextMenu}>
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
      {hasChildren && (
        <button type="button" className={`tree-disclosure${expanded ? ' is-open' : ''}`}
          aria-label={expanded ? props.labels.collapse(label) : props.labels.expand(label)}
          onClick={event => { event.stopPropagation(); props.onToggle?.(); }}>
          <ChevronRightIcon size={15} />
        </button>
      )}
    </div>
  );
}

function ToolButton({ label, danger, disabled, onClick, icon, testId }: {
  label: string; danger?: boolean; disabled?: boolean; onClick(event: MouseEvent<HTMLButtonElement>): void; icon: ReactNode; testId?: string;
}) {
  return <button type="button" className={`icon-button${danger ? ' is-danger' : ''}`}
    data-testid={testId} title={label} aria-label={label} disabled={disabled} onClick={onClick}>{icon}</button>;
}

export type BatchImportFeedback = FolderImportResult & Omit<PlannedFolderImport, 'entries'>;

export interface DocumentTreeProps {
  snapshot: LibrarySnapshot;
  examples: readonly LocalizedExample[];
  language: Language;
  activeMode: LibraryMode;
  activeExampleId: string | null;
  onCreateDocument(folderId: string | null): string | null;
  onCreateFolder(parentId: string | null): { id: string; name: string } | null;
  onImportFolder?(files: readonly ImportFileLike[], targetFolderId: string | null): Promise<BatchImportFeedback>;
  onExportFolder?(format: SourceExportFormat, folderId: string | null): number;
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

const TREE_MIME = 'application/x-rhemlet-tree';

export const DocumentTree = memo(function DocumentTree(props: DocumentTreeProps) {
  const { snapshot, examples, activeMode, activeExampleId } = props;
  const copy = TREE_COPY[props.language];
  const scrollRef = useScrollContainer<HTMLDivElement>();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(['examples']));
  const [selected, setSelected] = useState<TreeSelection>(null);
  const [renaming, setRenaming] = useState<RenameState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [transferNotice, setTransferNotice] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);
  const folderPickerRef = useRef<HTMLInputElement | null>(null);
  const importTargetRef = useRef<string | null>(null);

  const attachFolderPicker = (node: HTMLInputElement | null) => {
    folderPickerRef.current = node;
    if (node) {
      node.setAttribute('webkitdirectory', '');
      node.setAttribute('directory', '');
    }
  };

  useEffect(() => {
    if (!transferNotice) return;
    const timer = window.setTimeout(() => setTransferNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [transferNotice]);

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

  const createNewDocument = (parent: string | null) => {
    if (parent) openFolder(`folder:${parent}`);
    const id = props.onCreateDocument(parent);
    if (id) setSelected({ kind: 'document', id });
  };

  const createNewFolder = (parent: string | null) => {
    const folder = props.onCreateFolder(parent);
    if (!folder) return;
    if (parent) openFolder(`folder:${parent}`);
    openFolder(`folder:${folder.id}`);
    setSelected({ kind: 'folder', id: folder.id });
    setRenaming({ kind: 'folder', id: folder.id, value: folder.name });
  };

  const openContextMenu = (event: MouseEvent, menuTarget: TreeContextTarget) => {
    if (event.target instanceof HTMLInputElement) return;
    if (treeContextActionIds(menuTarget).length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, target: menuTarget });
  };

  const triggerFolderImport = (targetFolderId: string | null) => {
    if (!props.onImportFolder) return;
    importTargetRef.current = targetFolderId;
    folderPickerRef.current?.click();
  };

  const handleFolderPicked = async (files: FileList | null) => {
    if (!files?.length || !props.onImportFolder) return;
    const targetFolderId = importTargetRef.current;
    try {
      const result = await props.onImportFolder(Array.from(files), targetFolderId);
      if (result.importedCount === 0) {
        setTransferNotice({ text: copy.importEmpty, tone: 'error' });
        return;
      }
      if (targetFolderId) openFolder(`folder:${targetFolderId}`);
      for (const id of result.rootFolderIds) openFolder(`folder:${id}`);
      if (result.firstDocumentId) setSelected({ kind: 'document', id: result.firstDocumentId });
      const skipped = result.skippedLarge + result.skippedOverLimit;
      setTransferNotice({ text: copy.importDone(result.importedCount, skipped), tone: 'info' });
    } catch {
      setTransferNotice({ text: copy.importFailed, tone: 'error' });
    }
  };

  const runContextAction = (action: TreeContextActionId) => {
    const activeMenu = contextMenu;
    setContextMenu(null);
    if (!activeMenu) return;
    const { target: menuTarget } = activeMenu;
    if (action === 'new-file') {
      const parent = menuTarget.kind === 'folder' ? menuTarget.id : menuTarget.kind === 'document' ? menuTarget.folderId : null;
      createNewDocument(parent);
    } else if (action === 'new-folder') {
      const parent = menuTarget.kind === 'folder' ? menuTarget.id : menuTarget.kind === 'document' ? menuTarget.folderId : null;
      createNewFolder(parent);
    } else if (action === 'import-folder') {
      const parent = menuTarget.kind === 'folder' ? menuTarget.id : menuTarget.kind === 'document' ? menuTarget.folderId : null;
      triggerFolderImport(parent);
    } else if (action === 'export-rmd' || action === 'export-md') {
      const format: SourceExportFormat = action === 'export-rmd' ? 'rmd' : 'md';
      const folderId = menuTarget.kind === 'folder'
        ? menuTarget.id
        : menuTarget.kind === 'export-picker' ? menuTarget.folderId : null;
      props.onExportFolder?.(format, folderId);
    } else if (action === 'rename' && (menuTarget.kind === 'document' || menuTarget.kind === 'folder')) {
      setSelected({ kind: menuTarget.kind, id: menuTarget.id });
      setRenaming({ kind: menuTarget.kind, id: menuTarget.id, value: menuTarget.name });
    } else if (action === 'trash' && (menuTarget.kind === 'document' || menuTarget.kind === 'folder')) {
      props.onTrash(menuTarget.kind, menuTarget.id);
    } else if (action === 'restore' && (menuTarget.kind === 'document' || menuTarget.kind === 'folder')) {
      props.onRestore(menuTarget.kind, menuTarget.id);
    } else if (action === 'delete' && (menuTarget.kind === 'document' || menuTarget.kind === 'folder')) {
      setConfirm({ kind: 'delete', target: { kind: menuTarget.kind, id: menuTarget.id, name: menuTarget.name } });
    } else if (action === 'empty-trash') {
      setConfirm({ kind: 'empty-trash' });
    }
  };

  const isContextTarget = (kind: TreeContextTarget['kind'], id?: string) => {
    if (!contextMenu || contextMenu.target.kind !== kind) return false;
    if (kind === 'document' || kind === 'folder') return contextMenu.target.kind === kind && contextMenu.target.id === id;
    return true;
  };

  const documentRow = (doc: LibraryDocument, depth: number, withinTrash = false): ReactNode => {
    const trashed = withinTrash || documentInTrash(doc, snapshot.folders);
    return (
      <TreeRow key={doc.id} depth={depth} icon={<FileIcon />} label={doc.name} nodeId={doc.id} nodeKind="document"
        active={selected?.kind === 'document' && selected.id === doc.id}
        contextActive={isContextTarget('document', doc.id)}
        muted={trashed}
        draggable={!withinTrash} onDragStart={dragStart('document', doc.id)}
        onClick={() => { setSelected({ kind: 'document', id: doc.id }); props.onSelectDocument(doc.id); }}
        onContextMenu={event => openContextMenu(event, { kind: 'document', id: doc.id, name: doc.name, folderId: doc.folderId, trashed })}
        renaming={renameProps('document', doc.id)} labels={copy} />
    );
  };

  const folderRow = (folder: LibraryFolder, depth: number, withinTrash = false): ReactNode => {
    const key = `${withinTrash ? 'trash:' : ''}folder:${folder.id}`;
    const open = expanded.has(key);
    const children = (withinTrash ? snapshot.folders : activeFolderList).filter(item => item.parentId === folder.id);
    const documents = snapshot.documents.filter(doc => doc.folderId === folder.id && (withinTrash || !documentInTrash(doc, snapshot.folders)));
    return <div key={folder.id} className="tree-branch" role="group">
      <TreeRow depth={depth} icon={<FolderIcon />} label={folder.name} nodeId={folder.id} nodeKind="folder"
        expanded={open} hasChildren={children.length > 0 || documents.length > 0}
        active={selected?.kind === 'folder' && selected.id === folder.id}
        contextActive={isContextTarget('folder', folder.id)}
        muted={withinTrash} dropActive={!withinTrash && dropTarget === folder.id}
        onClick={() => { setSelected({ kind: 'folder', id: folder.id }); toggle(key); }}
        onContextMenu={event => openContextMenu(event, {
          kind: 'folder', id: folder.id, name: folder.name, trashed: withinTrash,
          hasDocuments: !withinTrash && countExportableDocuments(snapshot, folder.id) > 0,
        })}
        onToggle={() => toggle(key)}
        {...(withinTrash ? {} : dragHandlers(folder.id, folder.id))}
        renaming={withinTrash ? null : renameProps('folder', folder.id)} labels={copy} />
      {open && (children.length > 0 || documents.length > 0) && <div className="tree-children">
        {children.map(child => folderRow(child, depth + 1, withinTrash))}
        {documents.map(doc => documentRow(doc, depth + 1, withinTrash))}
      </div>}
    </div>;
  };

  const trashCount = trash.documents.length + trash.folders.length;
  const activeDocCount = countExportableDocuments(snapshot, null);
  const newItemDisabled = selected?.kind === 'trash' || (target?.trashed ?? false);
  const exampleGroups = EXAMPLE_SECTIONS
    .map(section => ({ section, items: examples.filter(example => example.section === section) }))
    .filter(group => group.items.length > 0);

  return <section className="document-tree" aria-label={copy.region}>
    <div className="tree-toolbar" role="toolbar" aria-label={copy.region}>
      <ToolButton label={copy.newFile} disabled={newItemDisabled} icon={<FilePlusIcon />} onClick={() => {
        createNewDocument(parentFolderForNewItem());
      }} />
      <ToolButton label={copy.newFolder} disabled={newItemDisabled} icon={<FolderPlusIcon />} onClick={() => {
        createNewFolder(parentFolderForNewItem());
      }} />
      {target?.trashed ? <>
        <ToolButton label={copy.restore} onClick={() => props.onRestore(target.kind, target.id)} icon={<RestoreIcon />} />
        <ToolButton label={copy.deleteForever} danger
          onClick={() => setConfirm({ kind: 'delete', target: { kind: target.kind, id: target.id, name: target.name } })} icon={<TrashIcon />} />
      </> : <ToolButton label={copy.moveToTrash} disabled={!target}
        onClick={() => target && props.onTrash(target.kind, target.id)} icon={<TrashIcon />} />}
      <ToolButton label={copy.rename} disabled={!target || target.trashed}
        onClick={() => target && setRenaming({ kind: target.kind, id: target.id, value: target.name })} icon={<PencilIcon />} />
      {(props.onImportFolder || props.onExportFolder) && <span className="tree-toolbar-divider" aria-hidden="true" />}
      {props.onImportFolder && (
        <ToolButton label={copy.importFolder} testId="tree-import-folder" disabled={newItemDisabled}
          onClick={() => triggerFolderImport(parentFolderForNewItem())} icon={<FolderUploadIcon />} />
      )}
      {props.onExportFolder && (
        <ToolButton label={copy.exportZip} testId="tree-export-zip" disabled={activeDocCount === 0}
          onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect();
            const exportFolderId = target && !target.trashed && target.kind === 'folder'
              && countExportableDocuments(snapshot, target.id) > 0 ? target.id : null;
            setContextMenu({ x: rect.left, y: rect.bottom + 4, target: { kind: 'export-picker', folderId: exportFolderId } });
          }} icon={<FolderDownloadIcon />} />
      )}
    </div>

    <input ref={attachFolderPicker} type="file" multiple hidden data-testid="tree-folder-input"
      onChange={event => {
        const files = event.currentTarget.files;
        void handleFolderPicked(files).finally(() => { event.target.value = ''; });
      }} />

    <div className="tree-scroll" role="tree" aria-label={copy.region} ref={scrollRef}
      onScroll={() => { if (contextMenu) setContextMenu(null); }}
      onContextMenu={event => {
        if ((event.target as Element | null)?.closest('.tree-row')) return;
        openContextMenu(event, { kind: 'root', hasDocuments: activeDocCount > 0 });
      }}>
      <div className="tree-branch" role="group">
        <TreeRow depth={0} icon={<FilesIcon />} label={copy.examples} expanded={expanded.has('examples')}
          hasChildren={exampleGroups.length > 0} onClick={() => toggle('examples')} onToggle={() => toggle('examples')} labels={copy} />
        {expanded.has('examples') && <div className="tree-children">
          {exampleGroups.map(group => {
            const key = `examples:${group.section}`;
            const open = expanded.has(key);
            return <div key={group.section} className="tree-branch" role="group">
              <TreeRow depth={1} icon={<FolderIcon />} label={copy.sections[group.section]} expanded={open}
                hasChildren onClick={() => toggle(key)} onToggle={() => toggle(key)} labels={copy} />
              {open && <div className="tree-children">
                {group.items.map(example => <TreeRow key={example.id} depth={2} icon={<FileIcon />}
                  label={example.title} nodeId={example.id} nodeKind="example"
                  active={activeMode === 'example' && activeExampleId === example.id}
                  onClick={() => { setSelected({ kind: 'example', id: example.id }); props.onSelectExample(example.id); }} labels={copy} />)}
              </div>}
            </div>;
          })}
        </div>}
      </div>

      <div className="tree-divider" role="separator" />

      <div className={`tree-branch${dropTarget === 'root' ? ' is-drop-root' : ''}`} role="group" {...dragHandlers('root', null, false)}>
        <TreeRow depth={0} icon={<FilesIcon />} label={copy.documents} nodeId="documents" nodeKind="root"
          active={selected?.kind === 'root'} contextActive={isContextTarget('root')}
          onClick={() => setSelected({ kind: 'root' })}
          onContextMenu={event => openContextMenu(event, { kind: 'root', hasDocuments: activeDocCount > 0 })} labels={copy} />
        {rootFolders.length > 0 || rootDocuments.length > 0 ? (
          <div className="tree-children">
            {rootFolders.map(folder => folderRow(folder, 1))}
            {rootDocuments.map(doc => documentRow(doc, 1))}
          </div>
        ) : <p className="tree-empty">{copy.noDocuments}</p>}
      </div>

      <div className="tree-divider" role="separator" />

      <div className="tree-branch" role="group">
        <TreeRow depth={0} icon={<TrashIcon />} label={copy.trash} nodeId="trash" nodeKind="trash"
          expanded={expanded.has('trash')} hasChildren={trashCount > 0} active={selected?.kind === 'trash'}
          contextActive={isContextTarget('trash')}
          onClick={() => { setSelected({ kind: 'trash' }); toggle('trash'); }}
          onContextMenu={event => openContextMenu(event, { kind: 'trash', hasItems: trashCount > 0 })}
          onToggle={() => toggle('trash')}
          trailing={trashCount > 0 && expanded.has('trash') ? (
            <button type="button" className="icon-button is-small is-danger" title={copy.emptyTrash} aria-label={copy.emptyTrash}
              onClick={event => { event.stopPropagation(); setConfirm({ kind: 'empty-trash' }); }}>
              <TrashIcon size={14} />
            </button>
          ) : null} labels={copy} />
        {expanded.has('trash') && (trashCount > 0 ? (
          <div className="tree-children">
            {trash.folders.map(folder => folderRow(folder, 1, true))}
            {trash.documents.map(doc => documentRow(doc, 1, true))}
          </div>
        ) : <p className="tree-empty">{copy.trashEmpty}</p>)}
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

    {transferNotice && (
      <p className={`tree-notice is-${transferNotice.tone}`} role="status" aria-live="polite">{transferNotice.text}</p>
    )}
    <div className={`tree-status is-${snapshot.saveStatus}`} role="status" aria-live="polite">
      <span className="tree-status-dot" aria-hidden="true" />
      <span>{copy[snapshot.saveStatus]}</span>
      {snapshot.saveStatus === 'failed' && <button type="button" className="button button-quiet" onClick={props.onRetry}>{copy.retry}</button>}
    </div>
    {snapshot.problem && <p className="tree-problem" role="alert">{copy[snapshot.problem]}</p>}
    {contextMenu && (
      <TreeContextMenu menu={contextMenu} copy={copy} onAction={runContextAction} onClose={() => setContextMenu(null)} />
    )}
  </section>;
});
