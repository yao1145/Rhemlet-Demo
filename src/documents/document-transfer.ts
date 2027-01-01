import {
  activeDocuments,
  activeFolders,
  documentFileStem,
  normalizeDocumentName,
  normalizeFolderName,
  uniqueDocumentName,
  type DocumentLibrary,
  type LibraryFolder,
  type LibraryState,
} from './document-library';

export type SourceExportFormat = 'rmd' | 'md';

export const MAX_BATCH_IMPORT_FILES = 100;
export const MAX_BATCH_IMPORT_FILE_BYTES = 512 * 1024;
export const MAX_BATCH_IMPORT_TOTAL_BYTES = 2 * 1024 * 1024;

const SOURCE_FILE_PATTERN = /\.(?:rmd|md|markdown)$/i;
const IGNORED_SEGMENTS = new Set(['node_modules', '__MACOSX']);

export interface ImportFileLike {
  name: string;
  size: number;
  webkitRelativePath?: string;
  text(): Promise<string>;
}

export interface PlannedImportEntry {
  folders: readonly string[];
  name: string;
  source: string;
}

export interface PlannedFolderImport {
  entries: readonly PlannedImportEntry[];
  skippedUnsupported: number;
  skippedLarge: number;
  skippedOverLimit: number;
}

export interface FolderImportResult {
  importedCount: number;
  folderCount: number;
  firstDocumentId: string | null;
  rootFolderIds: readonly string[];
}

export interface ExportArchiveEntry {
  path: string;
  content: string;
}

export const isSupportedSourceFileName = (name: string): boolean => SOURCE_FILE_PATTERN.test(name);

export const stripSourceExtension = (name: string): string => name.replace(SOURCE_FILE_PATTERN, '').trim() || 'Document';

export function shouldSkipImportSegment(segment: string): boolean {
  const trimmed = segment.trim();
  return !trimmed || trimmed === '.' || trimmed === '..' || trimmed.startsWith('.') || IGNORED_SEGMENTS.has(trimmed);
}

export async function planFolderImport(files: readonly ImportFileLike[]): Promise<PlannedFolderImport> {
  const candidates: { file: ImportFileLike; relativePath: string; folders: string[]; name: string }[] = [];
  let skippedUnsupported = 0;

  for (const file of files) {
    const rawPath = (file.webkitRelativePath || file.name).replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = rawPath.split('/').filter(Boolean);
    if (parts.length === 0 || parts.some(shouldSkipImportSegment)) {
      skippedUnsupported += 1;
      continue;
    }
    const fileName = parts[parts.length - 1];
    if (!isSupportedSourceFileName(fileName)) {
      skippedUnsupported += 1;
      continue;
    }
    const folders = parts.slice(0, -1).map(seg => normalizeFolderName(seg) ?? 'Folder');
    const name = normalizeDocumentName(stripSourceExtension(fileName)) ?? 'Document';
    candidates.push({ file, relativePath: rawPath, folders, name });
  }

  candidates.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  const entries: PlannedImportEntry[] = [];
  let totalBytes = 0;
  let skippedLarge = 0;
  let skippedOverLimit = 0;

  for (const candidate of candidates) {
    if (candidate.file.size > MAX_BATCH_IMPORT_FILE_BYTES) {
      skippedLarge += 1;
      continue;
    }
    if (entries.length >= MAX_BATCH_IMPORT_FILES || totalBytes + candidate.file.size > MAX_BATCH_IMPORT_TOTAL_BYTES) {
      skippedOverLimit += 1;
      continue;
    }
    const source = await candidate.file.text();
    const byteLength = new TextEncoder().encode(source).byteLength;
    if (byteLength > MAX_BATCH_IMPORT_FILE_BYTES) {
      skippedLarge += 1;
      continue;
    }
    if (totalBytes + byteLength > MAX_BATCH_IMPORT_TOTAL_BYTES) {
      skippedOverLimit += 1;
      continue;
    }
    totalBytes += byteLength;
    entries.push({ folders: candidate.folders, name: candidate.name, source });
  }

  return { entries, skippedUnsupported, skippedLarge, skippedOverLimit };
}

export function applyFolderImport(
  library: DocumentLibrary,
  entries: readonly PlannedImportEntry[],
  targetFolderId: string | null = null,
): FolderImportResult {
  const createdFolders = new Map<string, string>();
  const rootFolderIds: string[] = [];
  let folderCount = 0;
  let importedCount = 0;
  let firstDocumentId: string | null = null;

  for (const entry of entries) {
    let parentId = targetFolderId;
    let pathKey = parentId ?? '';
    for (const segment of entry.folders) {
      const nextKey = `${pathKey}/${segment}`;
      let folderId = createdFolders.get(nextKey);
      if (!folderId) {
        const created = library.createFolder({ name: segment, parentId });
        if (!created) break;
        folderId = created.id;
        createdFolders.set(nextKey, folderId);
        folderCount += 1;
        if (parentId === targetFolderId) rootFolderIds.push(folderId);
      }
      parentId = folderId;
      pathKey = nextKey;
    }
    const siblings = library.getSnapshot().documents
      .filter(doc => doc.folderId === parentId && doc.trashedAt === null)
      .map(doc => doc.name);
    const uniqueName = uniqueDocumentName(siblings, entry.name);
    const created = library.createDocument({ name: uniqueName, source: entry.source, folderId: parentId });
    if (created) {
      importedCount += 1;
      if (firstDocumentId === null) firstDocumentId = created.id;
    }
  }

  return { importedCount, folderCount, firstDocumentId, rootFolderIds };
}

function collectDescendantFolderIds(rootId: string, folders: readonly LibraryFolder[]): Set<string> {
  const result = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders) {
      if (folder.parentId && result.has(folder.parentId) && !result.has(folder.id)) {
        result.add(folder.id);
        grew = true;
      }
    }
  }
  return result;
}

export function countExportableDocuments(snapshot: LibraryState, folderId: string | null = null): number {
  const docs = activeDocuments(snapshot);
  if (!folderId) return docs.length;
  const folders = activeFolders(snapshot);
  const allowed = collectDescendantFolderIds(folderId, folders);
  return docs.filter(doc => doc.folderId !== null && allowed.has(doc.folderId)).length;
}

export function collectExportFiles(
  snapshot: LibraryState,
  format: SourceExportFormat,
  folderId: string | null = null,
): ExportArchiveEntry[] {
  const folders = activeFolders(snapshot);
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const docs = activeDocuments(snapshot);

  const allowedFolders = folderId ? collectDescendantFolderIds(folderId, folders) : null;
  const selectedDocs = allowedFolders
    ? docs.filter(doc => doc.folderId !== null && allowedFolders.has(doc.folderId))
    : docs;

  // Assign collision-free filesystem segment names per parent folder.
  const folderPathCache = new Map<string, string>();
  const usedDirPaths = new Set<string>();
  const resolveFolderPath = (id: string): string => {
    const cached = folderPathCache.get(id);
    if (cached !== undefined) return cached;
    const folder = byId.get(id);
    if (!folder) return '';
    const parentPrefix = folder.parentId && (!allowedFolders || allowedFolders.has(folder.parentId))
      ? resolveFolderPath(folder.parentId)
      : '';
    const baseStem = documentFileStem(folder.name);
    let candidate = parentPrefix ? `${parentPrefix}/${baseStem}` : baseStem;
    let suffix = 2;
    while (usedDirPaths.has(candidate.toLowerCase())) {
      candidate = parentPrefix ? `${parentPrefix}/${baseStem} (${suffix})` : `${baseStem} (${suffix})`;
      suffix += 1;
    }
    usedDirPaths.add(candidate.toLowerCase());
    folderPathCache.set(id, candidate);
    return candidate;
  };

  const usedFilePaths = new Set<string>();
  const result: ExportArchiveEntry[] = [];

  for (const doc of selectedDocs) {
    const dir = doc.folderId ? resolveFolderPath(doc.folderId) : '';
    const stem = documentFileStem(doc.name);
    let candidate = dir ? `${dir}/${stem}.${format}` : `${stem}.${format}`;
    let suffix = 2;
    while (usedFilePaths.has(candidate.toLowerCase())) {
      candidate = dir ? `${dir}/${stem} (${suffix}).${format}` : `${stem} (${suffix}).${format}`;
      suffix += 1;
    }
    usedFilePaths.add(candidate.toLowerCase());
    result.push({ path: candidate, content: doc.source });
  }

  return result.sort((a, b) => a.path.localeCompare(b.path));
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTimestamp(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { time: dosTime, date: dosDate };
}

/** Build a standard UTF-8 ZIP archive (Store method 0) with zero external dependencies. */
export function createZipArchive(files: readonly ExportArchiveEntry[], now = new Date()): Uint8Array {
  const encoder = new TextEncoder();
  const { time, date } = dosTimestamp(now);
  const UTF8_FLAG = 0x0800;

  const prepared = files.map(file => {
    const nameBytes = encoder.encode(file.path);
    const dataBytes = encoder.encode(file.content);
    return { nameBytes, dataBytes, crc: crc32(dataBytes) };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const item of prepared) {
    localSize += 30 + item.nameBytes.length + item.dataBytes.length;
    centralSize += 46 + item.nameBytes.length;
  }

  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  const offsets: number[] = [];
  let cursor = 0;

  for (const item of prepared) {
    offsets.push(cursor);
    view.setUint32(cursor, 0x04034b50, true); // Local file header signature
    view.setUint16(cursor + 4, 20, true); // Version needed: 2.0
    view.setUint16(cursor + 6, UTF8_FLAG, true);
    view.setUint16(cursor + 8, 0, true); // Compression: Store
    view.setUint16(cursor + 10, time, true);
    view.setUint16(cursor + 12, date, true);
    view.setUint32(cursor + 14, item.crc, true);
    view.setUint32(cursor + 18, item.dataBytes.length, true);
    view.setUint32(cursor + 22, item.dataBytes.length, true);
    view.setUint16(cursor + 26, item.nameBytes.length, true);
    view.setUint16(cursor + 28, 0, true);
    out.set(item.nameBytes, cursor + 30);
    out.set(item.dataBytes, cursor + 30 + item.nameBytes.length);
    cursor += 30 + item.nameBytes.length + item.dataBytes.length;
  }

  const centralOffset = cursor;
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i];
    view.setUint32(cursor, 0x02014b50, true); // Central directory header signature
    view.setUint16(cursor + 4, 20, true); // Version made by
    view.setUint16(cursor + 6, 20, true); // Version needed
    view.setUint16(cursor + 8, UTF8_FLAG, true);
    view.setUint16(cursor + 10, 0, true); // Store
    view.setUint16(cursor + 12, time, true);
    view.setUint16(cursor + 14, date, true);
    view.setUint32(cursor + 16, item.crc, true);
    view.setUint32(cursor + 20, item.dataBytes.length, true);
    view.setUint32(cursor + 24, item.dataBytes.length, true);
    view.setUint16(cursor + 28, item.nameBytes.length, true);
    view.setUint16(cursor + 30, 0, true);
    view.setUint16(cursor + 32, 0, true);
    view.setUint16(cursor + 34, 0, true);
    view.setUint16(cursor + 36, 0, true);
    view.setUint32(cursor + 38, 0, true);
    view.setUint32(cursor + 42, offsets[i], true);
    out.set(item.nameBytes, cursor + 46);
    cursor += 46 + item.nameBytes.length;
  }

  view.setUint32(cursor, 0x06054b50, true); // End of central directory signature
  view.setUint16(cursor + 4, 0, true);
  view.setUint16(cursor + 6, 0, true);
  view.setUint16(cursor + 8, prepared.length, true);
  view.setUint16(cursor + 10, prepared.length, true);
  view.setUint32(cursor + 12, centralSize, true);
  view.setUint32(cursor + 16, centralOffset, true);
  view.setUint16(cursor + 20, 0, true);

  return out;
}
