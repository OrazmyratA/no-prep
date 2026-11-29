import { Component, HostListener, OnDestroy, Type, signal } from '@angular/core';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router } from '@angular/router';
import { LicenseService } from './core/license';
import { Observable, Subscription, filter } from 'rxjs';
import { ResizeService } from './core/resize';
import { ThemeService } from './core/theme';
import { SeasonThemeId } from './core/db.model';
import { seasonTheme } from './core/season-themes';
import { OpenedFilesService } from './core/opened-files';

@Component({
  selector: 'app-root',
  standalone: false,
  templateUrl: './app.html',
  styleUrls: ['./app.css']
})
export class AppComponent implements OnDestroy {
  licenseFull$: Observable<boolean>;
  themeRender$;
  fullscreenButtonActive = false;
  themeExcluded = false;
  routeLoadingVisible = false;
  // A signal, not a field: the pack arrives from a native dynamic import() that zone.js does not
  // track, so only a signal reliably schedules the view update.
  readonly seasonAmbient = signal<Type<unknown> | null>(null);
  inGame = false;
  private seasonAmbientRequest = 0;
  private overlayHidden = false;
  private currentThemeActive = false;
  private routeLoadingDelayHandle?: ReturnType<typeof setTimeout>;
  private routeLoadingHideHandle?: ReturnType<typeof setTimeout>;
  private routeLoadingShownAt = 0;
  private routeLoadingNavigationId = 0;
  private readonly routeLoadingDelayMs = 180;
  private readonly routeLoadingMinimumMs = 350;
  private readonly subscriptions = new Subscription();

  constructor(
    private licenseService: LicenseService,
    private router: Router,
    private resizeService: ResizeService,
    private themeService: ThemeService,
    openedFiles: OpenedFilesService
  ) {
    // A double-clicked topic file (.noprep) that started the app, and ones opened later.
    openedFiles.start();
    this.licenseFull$ = this.licenseService.fullAccess$;
    this.themeRender$ = this.themeService.render$;

    this.subscriptions.add(this.themeService.render$.subscribe(theme => {
      this.currentThemeActive = theme.active;
      this.updateThemeBodyClasses();
      this.applySeasonTokens(theme.season);
      void this.loadSeasonAmbient(theme.season);
    }));

    // Listen for reopen requests from any component
    this.subscriptions.add(this.licenseService.reopen$.subscribe(() => {
      this.overlayHidden = false;
      this.resizeService.requestLayoutRefresh();
    }));

    this.subscriptions.add(this.router.events
      .pipe(filter((event): event is NavigationStart => event instanceof NavigationStart))
      .subscribe(() => this.startRouteLoading()));

    this.subscriptions.add(this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe(event => {
        this.themeExcluded = this.isThemeExcludedRoute(event.urlAfterRedirects);
        this.inGame = this.isGameRoute(event.urlAfterRedirects);
        this.updateThemeBodyClasses();
        this.resizeService.requestLayoutRefresh();
        this.finishRouteLoading();
        this.revealAfterStartup();
      }));

    this.subscriptions.add(this.router.events
      .pipe(filter((event): event is NavigationCancel | NavigationError => event instanceof NavigationCancel || event instanceof NavigationError))
      .subscribe(() => {
        this.finishRouteLoading();
        this.revealAfterStartup();
      }));

    this.themeExcluded = this.isThemeExcludedRoute(this.router.url);
    this.inGame = this.isGameRoute(this.router.url);
    this.updateThemeBodyClasses();
  }

  // Season packs restyle the UI through CSS tokens keyed off html[data-season] (src/styles/seasons).
  private applySeasonTokens(season: SeasonThemeId | undefined): void {
    const root = document.documentElement;
    if (season) root.dataset['season'] = season;
    else delete root.dataset['season'];
  }

  // Seasonal decorations are a lazy chunk per pack; only the latest request wins so fast
  // preview clicks in the theme picker can't leave an old pack on screen.
  private async loadSeasonAmbient(season: SeasonThemeId | undefined): Promise<void> {
    const requestId = ++this.seasonAmbientRequest;
    const pack = seasonTheme(season);
    if (!pack) {
      this.seasonAmbient.set(null);
      return;
    }
    try {
      const component = await pack.loadAmbient();
      if (requestId === this.seasonAmbientRequest) this.seasonAmbient.set(component);
    } catch (error) {
      console.warn('Unable to load seasonal decorations', error);
    }
  }

  private startupRevealed = false;

  // Fades out the startup splash from index.html. Called when the first navigation settles (the
  // first real screen exists), then waits for the license check and saved theme so the app is
  // never revealed half-configured; capped so a slow disk can't keep the splash up forever.
  private revealAfterStartup(): void {
    if (this.startupRevealed) return;
    this.startupRevealed = true;
    const cap = new Promise<void>((resolve) => setTimeout(resolve, 4000));
    void Promise.race([Promise.all([this.licenseService.ready, this.themeService.ready]), cap]).then(() => {
      // Two frames, so the first real screen has been painted underneath before the splash fades.
      requestAnimationFrame(() => requestAnimationFrame(() => (window as any).__hideAppSplash?.()));
    });
  }

  ngOnDestroy(): void {
    this.clearRouteLoadingTimers();
    this.subscriptions.unsubscribe();
  }

  get showLicenseOverlay(): boolean {
    return !this.licenseService.fullAccess && !this.overlayHidden;
  }

hideLicenseOverlay() {
  this.overlayHidden = true;
  // Force focus to the body
  document.body.focus();
  this.resizeService.requestLayoutRefresh();
}

  @HostListener('document:click')
  softenFullscreenButton() {
    this.fullscreenButtonActive = false;
  }

  async toggleFullscreen(event: MouseEvent) {
    event.stopPropagation();
    this.fullscreenButtonActive = true;

    try {
      const api = (window as any)?.electronAPI;
      if (typeof api?.toggleAppFullscreen === 'function') {
        await api.toggleAppFullscreen();
        this.resizeService.requestLayoutRefresh();
        return;
      }

      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
      this.resizeService.requestLayoutRefresh();
    } catch (error) {
      console.warn('Unable to toggle fullscreen mode', error);
    }
  }

  private isGameRoute(url: string): boolean {
    return url.includes('/play');
  }

  private isThemeExcludedRoute(url: string): boolean {
    return url.includes('/team-sentence') || url.includes('/pop-balloon') || url.includes('/flashcard-hunt') || url.includes('/shuffle-cups') || url.includes('/word-trail');
  }

  private updateThemeBodyClasses() {
    document.body.classList.toggle('app-theme-active', this.currentThemeActive);
    document.body.classList.toggle('app-theme-excluded', this.themeExcluded);
  }

  private startRouteLoading(): void {
    this.routeLoadingNavigationId++;
    const navigationId = this.routeLoadingNavigationId;
    this.clearRouteLoadingTimers();
    this.routeLoadingDelayHandle = setTimeout(() => {
      if (navigationId !== this.routeLoadingNavigationId) return;
      this.routeLoadingVisible = true;
      this.routeLoadingShownAt = Date.now();
    }, this.routeLoadingDelayMs);
  }

  private finishRouteLoading(): void {
    this.routeLoadingNavigationId++;
    if (this.routeLoadingDelayHandle) {
      clearTimeout(this.routeLoadingDelayHandle);
      this.routeLoadingDelayHandle = undefined;
    }

    if (!this.routeLoadingVisible) {
      return;
    }

    const elapsed = Date.now() - this.routeLoadingShownAt;
    const remaining = Math.max(0, this.routeLoadingMinimumMs - elapsed);
    this.routeLoadingHideHandle = setTimeout(() => {
      this.routeLoadingVisible = false;
      this.routeLoadingHideHandle = undefined;
    }, remaining);
  }

  private clearRouteLoadingTimers(): void {
    if (this.routeLoadingDelayHandle) {
      clearTimeout(this.routeLoadingDelayHandle);
      this.routeLoadingDelayHandle = undefined;
    }
    if (this.routeLoadingHideHandle) {
      clearTimeout(this.routeLoadingHideHandle);
      this.routeLoadingHideHandle = undefined;
    }
  }
}
