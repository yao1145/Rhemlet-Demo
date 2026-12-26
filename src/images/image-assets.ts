import type { LocalDocument, LocalNode } from '@rhemlet/engine';
import type { LocalUrlPolicy } from '@rhemlet/engine/react';
import field from './gallery/field.svg?raw';
import spectrum from './gallery/spectrum.svg?raw';
import structure from './gallery/structure.svg?raw';
import wave from './gallery/wave.svg?raw';

const EXAMPLE_IMAGES: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries({ spectrum, structure, field, wave }).map(([name, svg]) => [
    `/images/gallery/${name}.svg`,
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
  ])),
);

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGE_TOTAL_BYTES = 24 * 1024 * 1024;
export const MAX_IMAGES = 64;
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp';

export interface ImageAsset {
  url: string;
  name: string;
  mime: string;
  size: number;
  dataUrl: string;
}

export type ImageAssetErrorCode = 'empty' | 'type' | 'size' | 'total' | 'count' | 'invalid';
export class ImageAssetError extends Error {
  constructor(readonly code: ImageAssetErrorCode) {
    super(code);
    this.name = 'ImageAssetError';
  }
}

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const DATA_URL_RE = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const MAX_BASE64_LEN = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
const ascii = (bytes: Uint8Array, offset: number, text: string) =>
  [...text].every((ch, i) => bytes[offset + i] === ch.charCodeAt(0));

const imageMime = (b: Uint8Array): string | null =>
  PNG_SIG.every((v, i) => b[i] === v) ? 'image/png'
    : b[0] === 255 && b[1] === 216 && b[2] === 255 ? 'image/jpeg'
      : ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a') ? 'image/gif'
        : ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') ? 'image/webp'
          : null;

function checkUrl(url: string): void {
  if (!url || url.length > 4096 || /[\u0000-\u001f\u007f-\u009f]/.test(url) || url === '__proto__') {
    throw new ImageAssetError('invalid');
  }
}

/** Content determines the format; filename extensions never grant a MIME type. */
export async function createImageAsset(file: File, url: string): Promise<ImageAsset> {
  checkUrl(url);
  if (file.size === 0) throw new ImageAssetError('empty');
  if (file.size > MAX_IMAGE_BYTES) throw new ImageAssetError('size');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length !== file.size) throw new ImageAssetError('invalid');
  const mime = imageMime(bytes);
  if (!mime || (file.type && file.type !== mime && file.type !== 'application/octet-stream')) {
    throw new ImageAssetError('type');
  }
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  }
  return {
    url, name: file.name.slice(0, 255), mime, size: bytes.length,
    dataUrl: `data:${mime};base64,${btoa(chunks.join(''))}`,
  };
}

/** Recheck persisted entries and exported input, including the decoded-byte budget. */
export function validateImageManifest(value: unknown): ImageAsset[] {
  if (!Array.isArray(value)) throw new ImageAssetError('invalid');
  if (value.length > MAX_IMAGES) throw new ImageAssetError('count');
  let total = 0;
  const urls = new Set<string>();
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw new ImageAssetError('invalid');
    const { url, name, mime, size, dataUrl } = entry as ImageAsset;
    if (typeof url !== 'string' || typeof name !== 'string' || name.length > 255
      || typeof dataUrl !== 'string' || !Number.isSafeInteger(size) || size <= 0) {
      throw new ImageAssetError('invalid');
    }
    checkUrl(url);
    if (urls.has(url)) throw new ImageAssetError('invalid');
    urls.add(url);
    if (size > MAX_IMAGE_BYTES) throw new ImageAssetError('size');
    if ((total += size) > MAX_IMAGE_TOTAL_BYTES) throw new ImageAssetError('total');
    const match = DATA_URL_RE.exec(dataUrl);
    if (!match || match[1] !== mime || match[2].length > MAX_BASE64_LEN) throw new ImageAssetError('type');
    let binary: string;
    try { binary = atob(match[2]); } catch { throw new ImageAssetError('invalid'); }
    if (binary.length !== size || btoa(binary) !== match[2]
      || imageMime(Uint8Array.from(binary.slice(0, 12), c => c.charCodeAt(0))) !== mime) {
      throw new ImageAssetError('invalid');
    }
    return { url, name, mime, size, dataUrl };
  });
}

export function documentImageUrls(document: LocalDocument): string[] {
  const urls = new Set<string>();
  const walk = (nodes: readonly LocalNode[]) => {
    for (const node of nodes) {
      if (node.type === 'image' && typeof node.url === 'string') urls.add(node.url);
      if (node.children) walk(node.children);
    }
  };
  walk(document.nodes);
  return [...urls];
}

export function resolveDocumentImages(document: LocalDocument, manifest: readonly ImageAsset[]) {
  const byUrl = new Map([...Object.entries(EXAMPLE_IMAGES), ...manifest.map(a => [a.url, a.dataUrl] as const)]);
  const references = documentImageUrls(document);
  const missing = references.filter(url => !byUrl.has(url));
  const images: Record<string, string> = Object.create(null);
  for (const url of references) if (byUrl.has(url)) images[url] = byUrl.get(url)!;
  return { references, missing, images };
}

/** Isolate IndexedDB buckets per personal document while keeping example keys stable. */
export const documentImageKey = (
  libraryMode: 'example' | 'documents',
  language: string,
  selectedExample: string,
  activeDocumentId?: string | null,
): string => libraryMode === 'documents' ? `document:${activeDocumentId || 'none'}` : `${language}:${selectedExample}`;

/** Validate, decode, and assign content-addressed URLs for newly uploaded image files. */
export async function prepareImageUploads(
  files: readonly File[],
  existing: readonly ImageAsset[],
  target?: string,
): Promise<ImageAsset[]> {
  if (files.length > MAX_IMAGES) throw new ImageAssetError('count');
  const selected = target ? files.slice(0, 1) : files;
  let total = existing.filter(a => a.url !== target).reduce((sum, a) => sum + a.size, 0);
  for (const file of selected) {
    if (file.size > MAX_IMAGE_BYTES) throw new ImageAssetError('size');
    if ((total += file.size) > MAX_IMAGE_TOTAL_BYTES) throw new ImageAssetError('total');
  }
  const added: ImageAsset[] = [];
  for (const file of selected) {
    const asset = await createImageAsset(file, target ?? 'pending');
    let decoded: ImageBitmap;
    try { decoded = await createImageBitmap(file); } catch { throw new Error('decode'); }
    decoded.close();
    if (!target) {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
      const suffix = [...hash.subarray(0, 6)].map(b => b.toString(16).padStart(2, '0')).join('');
      const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60).replace(/[^a-zA-Z0-9_-]/g, '-') || 'image';
      asset.url = `assets/${name}-${suffix}.${asset.mime === 'image/jpeg' ? 'jpg' : asset.mime.slice(6)}`;
    }
    added.push(asset);
  }
  return added;
}

export function imagePolicy(images: Readonly<Record<string, string>>): {
  urlPolicy: LocalUrlPolicy;
  imageResolver: (url: string) => string | null;
} {
  const resolved = { ...EXAMPLE_IMAGES, ...images };
  return {
    urlPolicy: (url, kind) => kind === 'link' || /^data:image\//i.test(url) || Object.hasOwn(resolved, url),
    imageResolver: url => /^data:image\//i.test(url) ? url : Object.hasOwn(resolved, url) ? resolved[url] : null,
  };
}
