import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Subscription, filter, take } from 'rxjs';
import { TranslatePipe } from './translate-pipe';

const SEEN_KEY = 'noprep.welcomeVideoSeen';
/** Half volume: a sudden full-volume jingle on a classroom projector startles the class. */
const START_VOLUME = 0.5;

/** "1.28.3" → "1.28": the video comes back after a new version, not after every small fix. */
export function welcomeVersionKey(version: string): string {
  const [major, minor] = String(version || '').trim().split('.');
  return major && minor ? `${major}.${minor}` : '';
}

/** Show it when this version has not been welcomed yet (first launch included). */
export function shouldShowWelcome(version: string, seen: string | null): boolean {
  const key = welcomeVersionKey(version);
  return !!key && seen !== key;
}

/**
 * The welcome video (assets/welcome): on first launch and after each new version, over the
 * library while it loads behind. The teacher is in charge: any key, a click anywhere or Skip closes
 * it, and it closes itself when it ends. It starts at half volume; where sound may not start on
 * its own (browsers, some Android phones) it plays muted with a 🔊 button.
 */
@Component({
  selector: 'app-welcome-video',
  standalone: true,
  imports: [TranslatePipe],
  templateUrl: './welcome-video.html',
  styleUrls: ['./welcome-video.css'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class WelcomeVideoComponent implements OnInit, OnDestroy {
  visible = false;
  closing = false;
  muted = false;
  progress = 0;

  @ViewChild('video') private videoRef?: ElementRef<HTMLVideoElement>;
  private subscription?: Subscription;
  private closeTimer?: ReturnType<typeof setTimeout>;

  constructor(private router: Router, private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    // Only when the app opens on the library: not over a game, a presentation or a shared link.
    this.subscription = this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      take(1)
    ).subscribe((event) => {
      if (/^\/(topics)?(\?|$)/.test(event.urlAfterRedirects)) void this.maybeShow();
    });
  }

  ngOnDestroy(): void {
    this.subscription?.unsubscribe();
    clearTimeout(this.closeTimer);
  }

  private async maybeShow(): Promise<void> {
    let version = '';
    try {
      version = (await (await fetch('assets/version.json', { cache: 'no-store' })).json())?.version || '';
    } catch {
      return;
    }
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(SEEN_KEY);
    } catch {
      // No storage (private window): welcome every time would be worse than never.
      return;
    }
    if (!shouldShowWelcome(version, seen)) return;
    // Remembered at once: if the app is closed during the video it does not come back next time.
    try {
      localStorage.setItem(SEEN_KEY, welcomeVersionKey(version));
    } catch {
      return;
    }
    this.visible = true;
    this.cdr.detectChanges();
    void this.start();
  }

  private async start(): Promise<void> {
    const video = this.videoRef?.nativeElement;
    if (!video) return;
    video.volume = START_VOLUME;
    video.muted = false;
    try {
      await video.play();
    } catch {
      // Sound may not start without a click here: play muted, the 🔊 button turns it on.
      video.muted = true;
      this.muted = true;
      this.cdr.markForCheck();
      try {
        await video.play();
      } catch {
        this.close();
      }
    }
  }

  onTimeUpdate(video: HTMLVideoElement): void {
    this.progress = video.duration ? Math.min(1, video.currentTime / video.duration) : 0;
    this.cdr.markForCheck();
  }

  toggleSound(event: Event): void {
    event.stopPropagation();
    const video = this.videoRef?.nativeElement;
    if (!video) return;
    video.muted = !video.muted;
    if (!video.muted) video.volume = START_VOLUME;
    this.muted = video.muted;
    this.cdr.markForCheck();
  }

  /** Any key closes it (Esc, Space, Enter...): the teacher never waits for it. */
  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (!this.visible || this.closing) return;
    event.preventDefault();
    event.stopPropagation();
    this.close();
  }

  close(): void {
    if (!this.visible || this.closing) return;
    this.closing = true;
    this.videoRef?.nativeElement.pause();
    this.cdr.markForCheck();
    this.closeTimer = setTimeout(() => {
      this.visible = false;
      this.closing = false;
      this.cdr.markForCheck();
    }, 260);
  }
}
