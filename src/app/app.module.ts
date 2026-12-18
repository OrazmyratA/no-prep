import { NgModule, inject, provideAppInitializer, provideBrowserGlobalErrorListeners, provideZoneChangeDetection } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';

import { AppRoutingModule } from './app-routing.module';  // note the .module
import { AppComponent } from './app';           // should be AppComponent
import { CoreModule } from './core/core.module';          // core.module
import { SharedModule } from './shared/shared.module';
import { LicenseComponent } from './features/license';
import { LanguageService } from './core/language';
import { TranslatePipe } from "./shared/translate-pipe";    // shared.module
import { WelcomeVideoComponent } from './shared/welcome-video';



@NgModule({
  declarations: [
    AppComponent,
    LicenseComponent,
  ],
  imports: [
    BrowserModule,
    AppRoutingModule,
    CoreModule,
    SharedModule,
    TranslatePipe,
    WelcomeVideoComponent
],
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideAppInitializer(() => inject(LanguageService).restoreSavedLanguage()),
  ],
  bootstrap: [AppComponent]
})
export class AppModule { }