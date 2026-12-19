// Covers for books without one, drawn from the first PDF page. The desktop app asks Windows for a
// picture when a book is made, but Windows only has one on PCs with a PDF program that offers
// thumbnails; on other laptops every book stayed without a cover.
import { Injectable, NgZone } from '@angular/core';
import { BookRegistryItem } from './book.model';
import { BookLibraryService } from './book-library';

const COVER_LONG_SIDE = 560;

@Injectable({ providedIn: 'root' })
export class BookCoversService {
  /** Tried since the app started: a PDF that can't be drawn is not tried again and again. */
  private readonly tried = new Set<string>();
  private running = false;

  constructor(private library: BookLibraryService, private zone: NgZone) {}

  /** Draws the missing covers one after another, as long as `wanted` says so. */
  async fill(books: () => BookRegistryItem[], wanted: () => boolean): Promise<void> {
    if (this.running || !this.library.canSaveCovers) return;
    this.running = true;
    try {
      for (;;) {
        const book = wanted() ? books().find((item) => !item.coverPath && !this.tried.has(item.id)) : undefined;
        if (!book) return;
        this.tried.add(book.id);
        try {
          const pdfUrl = await this.library.firstPdfUrl(book.id);
          if (!pdfUrl) continue;
          const dataUrl = await this.zone.runOutsideAngular(() => drawFirstPage(pdfUrl.url, pdfUrl.page));
          await this.library.saveCover(book.id, dataUrl);
        } catch (error) {
          console.debug('Could not draw a book cover', book.title, error);
        }
      }
    } finally {
      this.running = false;
    }
  }
}

async function drawFirstPage(url: string, pageNumber: number): Promise<string> {
  const pdfjsLib: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'assets/pdfjs/pdf.worker.mjs';
  const response = await fetch(url);
  if (!response.ok) throw new Error(`PDF fetch failed: ${response.status}`);
  const data = new Uint8Array(await response.arrayBuffer());
  const doc = await pdfjsLib.getDocument({ data, wasmUrl: 'assets/pdfjs/wasm/' }).promise;
  try {
    const page = await doc.getPage(Math.min(Math.max(1, pageNumber), doc.numPages));
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: COVER_LONG_SIDE / Math.max(base.width, base.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not draw the PDF page.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, canvas, viewport }).promise;
    return canvas.toDataURL('image/jpeg', 0.86);
  } finally {
    await Promise.resolve(doc.destroy?.()).catch(() => {});
  }
}
