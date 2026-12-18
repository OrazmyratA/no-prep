import { Injectable, NgZone } from '@angular/core';
import { Router } from '@angular/router';
import { BookLibraryService } from './book-library';
import { db, Item, Topic } from './db.model';

/** A topic as a book keeps it, so its game icon also works on another computer. */
export async function bookTopicSnapshot(topic: Topic, items: readonly Item[]): Promise<Record<string, unknown>> {
  return {
    version: '1.0',
    topic: {
      id: topic.id,
      name: topic.name,
      ...(topic.level ? { level: topic.level } : {}),
      ...(topic.exam ? { exam: topic.exam } : {}),
      createdAt: topic.createdAt,
      updatedAt: topic.updatedAt
    },
    items: await Promise.all(items.map(async item => ({
      text: item.text || '',
      image: item.image ? await blobToDataUrl(item.image) : null,
      audio: item.audio ? await blobToDataUrl(item.audio) : null,
      ...(item.bubble ? { bubble: item.bubble } : {}),
      order: item.order
    })))
  };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('Could not read media.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

/** Gives a saved topic to the book icon it was made for, and goes back to the book creator. */
@Injectable({ providedIn: 'root' })
export class BookTopicLinkService {
  constructor(private bookLibrary: BookLibraryService, private router: Router, private zone: NgZone) {}

  async linkAndReturn(topicId: number, bookId: string, elementId: string): Promise<void> {
    const topic = await db.topics.get(topicId);
    let relativePath: string | null = null;
    if (topic && this.bookLibrary.isAvailable) {
      const items = await db.items.where('topicId').equals(topicId).sortBy('order');
      const copy = await this.bookLibrary.saveTopicSnapshot(bookId, elementId, await bookTopicSnapshot(topic, items), topic.name);
      relativePath = copy?.relativePath || null;
    }
    await this.zone.run(() => this.router.navigate(['/books', bookId, 'edit'], {
      queryParams: {
        linkedElementId: elementId,
        linkedTopicId: topicId,
        linkedTopicTitle: topic?.name,
        bookTopicPath: relativePath
      }
    }));
  }
}
