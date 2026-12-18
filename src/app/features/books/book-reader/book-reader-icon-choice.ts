import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output } from '@angular/core';
import { TranslatePipe } from '../../../shared/translate-pipe';

export interface IconChoiceOption {
  name: string;
  /** 🎮 for a topic; 📽️ or the link's source mark for a presentation. */
  icon: string;
}

/** Where the menu opens: next to the clicked icon, on whichever side has room. */
export interface IconChoice {
  kind: 'game' | 'presentation';
  options: IconChoiceOption[];
  left: number;
  top: number;
}

const MENU_WIDTH = 300;
const ROW_HEIGHT = 52;

/** Places the menu beside the icon's box (screen pixels), kept on screen. */
export function placeIconChoice(box: { left: number; top: number; right: number; bottom: number }, count: number,
  view: { width: number; height: number }): { left: number; top: number } {
  const gap = 10;
  const height = 56 + count * ROW_HEIGHT;
  const fitsRight = box.right + gap + MENU_WIDTH <= view.width - 8;
  const left = fitsRight ? box.right + gap : Math.max(8, box.left - gap - MENU_WIDTH);
  const top = Math.min(Math.max(8, box.top + (box.bottom - box.top) / 2 - height / 2), Math.max(8, view.height - height - 8));
  return { left, top };
}

/**
 * The reader's menu for a game or PPT icon that holds more than one topic / presentation: one big
 * row each. A tap (or its number key) opens it; Esc or a click outside closes the menu.
 */
@Component({
  selector: 'app-book-reader-icon-choice',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ic-backdrop" (click)="closed.emit()" (contextmenu)="$event.preventDefault(); closed.emit()"></div>
    <div class="ic-menu" role="menu" [style.left.px]="choice.left" [style.top.px]="choice.top"
         [attr.aria-label]="(choice.kind === 'game' ? 'readerChooseTopic' : 'readerChoosePresentation') | translate"
         (keydown)="onKey($event)">
      <p class="ic-title">{{ (choice.kind === 'game' ? 'readerChooseTopic' : 'readerChoosePresentation') | translate }}</p>
      @for (option of choice.options; track $index; let i = $index) {
        <button type="button" role="menuitem" class="ic-row" [class.is-ppt]="choice.kind === 'presentation'" (click)="picked.emit(i)">
          <span class="ic-number" aria-hidden="true">{{ i + 1 }}</span>
          <span class="ic-icon" aria-hidden="true">{{ option.icon }}</span>
          <span class="ic-name">{{ option.name }}</span>
        </button>
      }
    </div>
  `,
  styles: [`
    :host { position: fixed; inset: 0; z-index: 1200; }
    .ic-backdrop { position: absolute; inset: 0; background: rgb(15 23 42 / 0.18); animation: ic-fade 160ms ease-out both; }
    .ic-menu {
      position: absolute; width: ${MENU_WIDTH}px; max-width: calc(100vw - 16px); box-sizing: border-box;
      padding: 0.55rem; border-radius: 1rem; background: #ffffff;
      box-shadow: 0 18px 50px rgb(15 23 42 / 0.32), 0 0 0 1px rgb(15 23 42 / 0.06);
      animation: ic-pop 200ms cubic-bezier(0.2, 0.9, 0.25, 1.2) both;
    }
    .ic-title { margin: 0.1rem 0.35rem 0.45rem; color: #64748b; font-size: 0.78rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.03em; }
    .ic-row {
      display: flex; align-items: center; gap: 0.6rem; width: 100%; min-height: ${ROW_HEIGHT - 6}px; margin-top: 0.3rem;
      padding: 0.45rem 0.6rem; border: 2px solid #dbeafe; border-radius: 0.75rem; background: #f8fbff;
      color: #0f172a; font: inherit; font-size: 1.02rem; font-weight: 800; text-align: left; cursor: pointer;
      transition: transform 120ms ease, border-color 120ms ease, background 120ms ease;
    }
    .ic-row.is-ppt { border-color: #fed7aa; background: #fffaf5; }
    .ic-row:hover, .ic-row:focus-visible { border-color: #2563eb; background: #eff6ff; transform: translateX(2px); outline: none; }
    .ic-row.is-ppt:hover, .ic-row.is-ppt:focus-visible { border-color: #ea580c; background: #fff7ed; }
    .ic-number {
      flex: none; display: grid; place-items: center; width: 1.6rem; height: 1.6rem; border-radius: 9999px;
      background: #2563eb; color: #ffffff; font-size: 0.85rem;
    }
    .ic-row.is-ppt .ic-number { background: #ea580c; }
    .ic-icon { flex: none; font-size: 1.15rem; }
    .ic-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    @keyframes ic-fade { from { opacity: 0; } to { opacity: 1; } }
    @keyframes ic-pop { from { opacity: 0; transform: scale(0.94); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) { .ic-backdrop, .ic-menu { animation: none; } }
  `]
})
export class BookReaderIconChoiceComponent implements AfterViewInit {
  @Input({ required: true }) choice!: IconChoice;
  @Output() picked = new EventEmitter<number>();
  @Output() closed = new EventEmitter<void>();

  constructor(private host: ElementRef<HTMLElement>) {}

  ngAfterViewInit(): void {
    this.host.nativeElement.querySelector<HTMLButtonElement>('.ic-row')?.focus({ preventScroll: true });
  }

  /** Esc closes, 1-8 open, ↑/↓ move; the reader's own shortcuts don't see these keys. */
  onKey(event: KeyboardEvent): void {
    const rows = Array.from(this.host.nativeElement.querySelectorAll<HTMLButtonElement>('.ic-row'));
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    let handled = true;
    if (event.key === 'Escape') this.closed.emit();
    else if (/^[1-9]$/.test(event.key) && Number(event.key) <= rows.length) this.picked.emit(Number(event.key) - 1);
    else if (event.key === 'ArrowDown') rows[(at + 1) % rows.length]?.focus();
    else if (event.key === 'ArrowUp') rows[(at - 1 + rows.length) % rows.length]?.focus();
    else if (event.key === 'Tab') handled = false;
    else if (event.key !== 'Enter' && event.key !== ' ') handled = true;
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
}
