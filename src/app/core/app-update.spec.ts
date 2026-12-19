import { HttpClient } from '@angular/common/http';
import { NgZone } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppUpdateService, AppUpdateState } from './app-update';
import { PlatformService } from './platform';

describe('AppUpdateService on the desktop', () => {
  let send: (status: unknown) => void;
  let service: AppUpdateService;
  const page = window as any;

  beforeEach(() => {
    page.electronAPI = {
      checkForUpdates: () => Promise.resolve(),
      onUpdateStatus: (callback: (status: unknown) => void) => {
        send = callback;
        return () => undefined;
      }
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpClient, useValue: {} },
        { provide: PlatformService, useValue: { isElectron: () => true, isAndroid: () => false } }
      ]
    });
    service = TestBed.inject(AppUpdateService);
  });

  afterEach(() => {
    service.ngOnDestroy();
    delete page.electronAPI;
  });

  it('brings each progress message into the zone, so the percentage repaints by itself', () => {
    // Zone.js isn't loaded in the tests, so watch the service's own calls into the zone.
    let inside = false;
    vi.spyOn(TestBed.inject(NgZone), 'run').mockImplementation((fn: (...args: any[]) => any) => {
      inside = true;
      try {
        return fn();
      } finally {
        inside = false;
      }
    });
    const inZone: boolean[] = [];
    service.state$.subscribe(() => inZone.push(inside));
    inZone.length = 0;

    send({ status: 'downloading', progress: 10 });
    send({ status: 'downloading', progress: 20 });

    expect(inZone).toEqual([true, true]);
  });

  it('keeps the version while the percentage moves', () => {
    let state: AppUpdateState | undefined;
    service.state$.subscribe(value => (state = value));

    send({ status: 'downloading', version: '2.0.0' });
    send({ status: 'downloading', progress: 42 });

    expect(state).toEqual({ phase: 'downloading', version: '2.0.0', progress: 42 });
  });
});
