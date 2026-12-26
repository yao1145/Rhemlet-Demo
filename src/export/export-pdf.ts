import { prepareLocalPrintHtml, waitForLocalPrintImages } from 'reactive-md/export';

/** Raised when printing would produce a document with missing images. */
export class PrintImageError extends Error {
  readonly images: readonly string[];

  constructor(images: readonly string[]) {
    super(
      `Printing stopped because these images could not be decoded: ${images.join(', ')}. `
      + 'Replace or remove them, then try again.',
    );
    this.name = 'PrintImageError';
    this.images = images;
  }
}

/** Ask the local Vite server to print the prepared static output. */
export async function createDemoPdf(html: string): Promise<Blob> {
  const response = await fetch('/__reactive-md/pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
    body: html,
  });
  if (!response.ok) throw new Error(await response.text());
  if (response.headers.get('content-type') !== 'application/pdf') {
    throw new Error('The PDF renderer returned an unexpected response.');
  }
  return response.blob();
}

/** Print static HTML via a scriptless same-origin iframe, aborting if any image fails to decode. */
export async function printStaticHtml(html: string, isCurrent: () => boolean): Promise<void> {
  if (!isCurrent()) return;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:100vh;border:0';
  frame.srcdoc = prepareLocalPrintHtml(html);
  const loaded = new Promise<void>((resolve) => frame.addEventListener('load', () => resolve(), { once: true }));
  document.body.append(frame);
  try {
    await loaded;
    const { contentWindow: view, contentDocument: printed } = frame;
    if (!view || !printed) throw new Error('The browser could not open the print preview.');
    const broken = await waitForLocalPrintImages(printed);
    if (!isCurrent()) { frame.remove(); return; }
    if (broken.length > 0) throw new PrintImageError(broken);
    // Strip title and engine metadata so browser print fallbacks never emit RMD markers.
    printed.title = '';
    for (const meta of printed.querySelectorAll('meta[name^="reactive-md-"], meta[name="generator"]')) meta.remove();
    view.addEventListener('afterprint', () => frame.remove(), { once: true });
    view.focus();
    view.print();
  } catch (error) {
    frame.remove();
    throw error;
  }
}
