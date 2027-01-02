import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditorImageInsertRequest, ReactiveMarkdownEditorHandle } from '@rhemlet/editor';
import { documentImageKey, ImageAssetError, prepareImageUploads, validateImageManifest } from '../images/image-assets';
import { IMAGE_COPY } from '../images/image-copy';
import { useDocumentImages } from '../images/use-document-images';
import type { LibraryMode } from '../documents/document-library';
import type { Language } from '../ui/i18n';

export function useWorkbenchImages({
  libraryMode, language, selectedExample, activeDocumentId, runInEditor,
}: {
  libraryMode: LibraryMode;
  language: Language;
  selectedExample: string;
  activeDocumentId: string | null;
  runInEditor(action: (editor: ReactiveMarkdownEditorHandle) => void, mode?: 'edit'): void;
}) {
  const imageKey = documentImageKey(libraryMode, language, selectedExample, activeDocumentId);
  const documentImages = useDocumentImages(imageKey);
  const imageContext = useRef({ key: imageKey, assets: documentImages.assets, ready: documentImages.ready });
  imageContext.current = { key: imageKey, assets: documentImages.assets, ready: documentImages.ready };
  const imageBusyRef = useRef(false);
  const imageTask = useRef(0);
  const imagePicker = useRef<HTMLInputElement>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  useEffect(() => { setImageError(null); }, [imageKey]);

  const addImages = useCallback(async (files: File[], target?: string) => {
    if (imageBusyRef.current || !imageContext.current.ready) return;
    const context = imageContext.current;
    const task = ++imageTask.current;
    imageBusyRef.current = true;
    setImageBusy(true);
    setImageError(null);
    try {
      const added = await prepareImageUploads(files, context.assets, target);
      if (imageContext.current.key !== context.key || imageTask.current !== task) return;
      const merged = new Map(imageContext.current.assets.map(a => [a.url, a]));
      for (const asset of added) merged.set(asset.url, asset);
      documentImages.replace(validateImageManifest([...merged.values()]));
      if (!target) {
        const markdown = added.map(a => `![${a.name.replace(/[\[\]\\\r\n]/g, '')}](${a.url})`).join('\n\n');
        runInEditor(editor => {
          if (imageContext.current.key === context.key && imageTask.current === task) editor.insertText(`\n\n${markdown}\n\n`);
        });
      }
    } catch (error) {
      if (imageContext.current.key !== context.key || imageTask.current !== task) return;
      const code = error instanceof ImageAssetError ? error.code : error instanceof Error && error.message === 'decode' ? 'decode' : 'read';
      setImageError(IMAGE_COPY[language].errors[code]);
    } finally {
      imageBusyRef.current = false;
      setImageBusy(false);
    }
  }, [documentImages.replace, language, runInEditor]);

  const removeImage = useCallback((url: string) => {
    if (imageBusyRef.current) return;
    documentImages.replace(imageContext.current.assets.filter(a => a.url !== url));
    setImageError(null);
  }, [documentImages.replace]);

  const handleInsertImage = useCallback((request: EditorImageInsertRequest) => {
    if (request.source === 'toolbar') imagePicker.current?.click();
    else if (request.files.length > 0) void addImages([...request.files]);
  }, [addImages]);

  return {
    assets: documentImages.assets,
    ready: documentImages.ready,
    storageError: documentImages.storageError,
    seedEmpty: documentImages.seedEmpty,
    imageBusy,
    imageError,
    imageTask,
    imagePicker,
    addImages,
    removeImage,
    handleInsertImage,
  };
}
