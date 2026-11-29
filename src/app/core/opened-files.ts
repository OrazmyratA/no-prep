import { Injectable, NgZone } from '@angular/core';
import { Router } from '@angular/router';
import { registerPlugin } from '@capacitor/core';
import { Subject } from 'rxjs';
import { PlatformService } from './platform';

/** A topic file the teacher opened from outside the app (double-click, "Open with No-Prep"). */
export interface OpenedFile {
  name: string;
  /** Its contents; missing when it could not be read (see error). */
  text?: string;
  error?: 'TOO_LARGE' | 'READ_FAILED';
}

interface OpenedFilePlugin {
  take(): Promise<{ files: OpenedFile[] }>;
  addListener(event: 'filesOpened', listener: () => void): Promise<{ remove: () => Promise<void> }>;
}

const AndroidOpenedFile = registerPlugin<OpenedFilePlugin>('OpenedFile');

/**
 * Brings opened topic files in from Windows (electron/main/opened-files.js) and Android
 * (OpenedFilePlugin.java), takes the teacher to the library, and keeps them until the topics page
 * takes them (it shows "Add this topic?" with the usual import list).
 */
@Injectable({ providedIn: 'root' })
export class OpenedFilesService {
  /** Files are waiting: the topics page calls takeAll(). */
  readonly arrived$ = new Subject<void>();
  private queue: OpenedFile[] = [];
  private started = false;

  constructor(
    private platform: PlatformService,
    private router: Router,
    private zone: NgZone
  ) {}

  /** Once, at start-up: picks up a file that started the app and listens for later ones. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const desktop = (window as any)?.electronAPI;
    if (typeof desktop?.takeOpenedFiles === 'function') {
      desktop.onFilesOpened?.(() => void this.fetch());
      void this.fetch();
    } else if (this.platform.isAndroid()) {
      void AndroidOpenedFile.addListener('filesOpened', () => void this.fetch()).catch(() => undefined);
      void this.fetch();
    }
  }

  takeAll(): OpenedFile[] {
    return this.queue.splice(0);
  }

  private async fetch(): Promise<void> {
    let files: OpenedFile[] = [];
    try {
      const desktop = (window as any)?.electronAPI;
      if (typeof desktop?.takeOpenedFiles === 'function') {
        files = (await desktop.takeOpenedFiles()) ?? [];
      } else if (this.platform.isAndroid()) {
        files = (await AndroidOpenedFile.take())?.files ?? [];
      }
    } catch (error) {
      console.debug('Opened files could not be read:', error);
      return;
    }
    if (!Array.isArray(files) || !files.length) return;
    this.zone.run(() => {
      this.queue.push(...files);
      // The import list lives in the library; a teacher elsewhere in the app is taken there.
      if (!this.router.url.startsWith('/topics') || /^\/topics\/./.test(this.router.url.split('?')[0])) {
        void this.router.navigate(['/topics']);
      }
      this.arrived$.next();
    });
  }
}
