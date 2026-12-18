import {
  AfterViewInit, ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, Output, ViewChild
} from '@angular/core';
import { Item } from '../core/db.model';
import { TreeGeometry, apples, crownShare, leafPictures, paintLeaves, paintScene, treeGeometry, woodSign } from './leaderboard-tree-painter';

export interface FruitSlot {
  /** Centre of the fruit, in % of the canopy. */
  x: number;
  y: number;
}

const MAX_FRUIT = 108;

/**
 * Spreads `count` fruits over a canopy of width x height in the rows that allow the biggest fruit.
 * Each row is as wide as the treetop at that height.
 */
export function layoutFruits(count: number, width: number, height: number): { size: number; cell: number; slots: FruitSlot[] } {
  let best = { size: 0, cell: 0, slots: [] as FruitSlot[] };
  for (let rows = 1; rows <= Math.min(count, 12); rows++) {
    const shares = Array.from({ length: rows }, (_, r) => 0.96 * crownShare(0.14 + (0.8 * (r + 0.5)) / rows));
    const total = shares.reduce((a, b) => a + b, 0);
    const slots: FruitSlot[] = [];
    let cell = Infinity;
    let sum = 0;
    for (let r = 0; r < rows; r++) {
      const from = Math.round((count * sum) / total);
      sum += shares[r];
      const inRow = Math.round((count * sum) / total) - from;
      if (!inRow) continue;
      cell = Math.min(cell, (width * shares[r]) / inRow);
      for (let i = 0; i < inRow; i++) {
        // Every other fruit hangs a little lower, so the rows don't look like a table.
        const wave = (i + r) % 2 ? 0.05 : -0.05;
        slots.push({
          x: 50 + shares[r] * 100 * ((i + 0.5) / inRow - 0.5),
          y: (100 * (r + 0.5 + wave)) / rows
        });
      }
    }
    // Places are much wider than the fruit, so the name under it can be read: students look for it.
    const size = Math.min(MAX_FRUIT, cell / 1.7, height / rows / 1.48);
    if (size > best.size) best = { size, cell, slots };
  }
  return best;
}

/**
 * The class as apples on a tree, in an orchard that fills the whole window. It only draws and animates; who falls into which team is decided
 * by the team setup window. Animations run even with system animations off: the teacher asks for
 * each one with a tap, and without them the student would just vanish from the tree.
 */
@Component({
  selector: 'app-leaderboard-team-tree',
  standalone: false,
  templateUrl: './leaderboard-team-tree.html',
  styleUrls: ['./leaderboard-team-tree.css']
})
export class LeaderboardTeamTreeComponent implements AfterViewInit, OnChanges, OnDestroy {
  static readonly FALL_MS = 950;

  /** Still hanging or just falling. */
  @Input() students: Item[] = [];
  /** Who has which place on the tree. Places stay put while others fall. */
  @Input() order: number[] = [];
  /** How many are still waiting. */
  @Input() left = 0;
  /** Nothing left to shake: only the orchard is shown, behind the finished teams. */
  @Input() bare = false;
  @Input() avatarOf: (item: Item) => string | null = () => null;
  @Output() hit = new EventEmitter<void>();
  @Output() pick = new EventEmitter<Item>();

  @ViewChild('canopy') canopyRef?: ElementRef<HTMLElement>;
  @ViewChild('scene') sceneRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('back') backRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('front') frontRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('sign') signRef?: ElementRef<HTMLElement>;
  @ViewChild('birds') birdsRef?: ElementRef<HTMLElement>;

  fruitSize = 64;
  cellWidth = 90;
  geometry: TreeGeometry = treeGeometry(1300, 730);
  readonly apples = apples();
  readonly wood = woodSign();
  private paintTimer?: ReturnType<typeof setTimeout>;
  private paintedSize = '';
  private slots = new Map<number, FruitSlot>();
  private resizeObserver: ResizeObserver | null = null;
  private readonly falls = new Map<number, Animation>();

  constructor(private host: ElementRef<HTMLElement>, private cdr: ChangeDetectorRef) {}

  ngAfterViewInit() {
    this.layout();
    this.cdr.detectChanges();
    // After the window itself is on screen, so opening it feels instant.
    this.schedulePaint(30);
    if (typeof ResizeObserver === 'undefined') return;
    this.resizeObserver = new ResizeObserver(() => {
      this.layout();
      this.cdr.detectChanges();
      this.schedulePaint(150);
    });
    this.resizeObserver.observe(this.host.nativeElement);
  }

  ngOnChanges() {
    this.layout();
  }

  ngOnDestroy() {
    this.resizeObserver?.disconnect();
    clearTimeout(this.paintTimer);
  }

  slotOf(item: Item): FruitSlot {
    return this.slots.get(item.id!) ?? { x: 50, y: 50 };
  }

  appleOf(item: Item): string {
    return this.apples[item.id! % this.apples.length];
  }

  initial(item: Item): string {
    return (item.text || '?').charAt(0).toUpperCase();
  }

  trackById(_index: number, item: Item): number {
    return item.id!;
  }

  /** The sign is pulled down on its ropes, the treetop sways, leaves and birds come out of it. */
  shake(ms: number) {
    this.signRef?.nativeElement.animate?.(
      [0, 30, 24, -7, 4, 0].map((y, i) => ({ transform: `translateY(${y}px)`, offset: [0, 0.16, 0.3, 0.55, 0.78, 1][i] })),
      { duration: 620, easing: 'ease-out' }
    );
    const swings = Math.max(2, Math.round(ms / 170));
    const sway = (frame: (swing: number) => string): Keyframe[] =>
      Array.from({ length: swings * 2 + 1 }, (_, i) => ({ transform: frame(i ? (i % 2 ? 1 : -1) * (1 - i / (swings * 2)) : 0) }));
    const options = { duration: ms, delay: 110, easing: 'ease-in-out' };
    // The front leaves move further than the ones behind them, which gives the treetop depth.
    this.backRef?.nativeElement.animate?.(sway(s => `skewX(${s * 1.2}deg)`), options);
    this.frontRef?.nativeElement.animate?.(sway(s => `skewX(${s * 2.6}deg) scaleY(${1 - Math.abs(s) * 0.012})`), options);
    for (const fruit of this.fruitElements()) {
      if (!this.falls.has(Number(fruit.dataset['fruit']))) {
        fruit.animate?.(sway(s => `translate(-50%, -50%) translateX(${s * 9}px) rotate(${s * 15}deg)`), options);
      }
    }
    this.dropLeaves(Math.round(ms / 28));
    this.flyBirds();
  }

  /** Sends one fruit to the given spot on the screen (or just down). */
  drop(id: number, target: DOMRect | null) {
    const fruit = this.fruitElements().find(el => el.dataset['fruit'] === String(id));
    if (!fruit?.animate) return;
    const from = fruit.getBoundingClientRect();
    const dx = target ? target.left + target.width / 2 - (from.left + from.width / 2) : 0;
    const dy = target ? target.top + target.height * 0.3 - (from.top + from.height / 2) : 300;
    const spin = dx < 0 ? -300 : 300;
    const end = target ? Math.min(1, (target.width * 0.2) / from.width) : 0.6;
    const steps = 18;
    const frames: Keyframe[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      // Swings loose from its twig, then falls faster and faster while drifting over to its basket.
      const loose = Math.min(1, t / 0.18);
      const free = Math.max(0, (t - 0.18) / 0.82);
      const swing = free ? 0 : Math.sin(loose * Math.PI * 2) * 12;
      frames.push({
        offset: t,
        transform: `translate(-50%, -50%) translate(${dx * free}px, ${dy * free ** 2 + (free ? 0 : loose * 5)}px) rotate(${swing + spin * free}deg) scale(${1 + (end - 1) * free ** 1.6})`
      });
    }
    fruit.classList.add('tree-fruit-falling');
    this.falls.set(id, fruit.animate(frames, { duration: LeaderboardTeamTreeComponent.FALL_MS, fill: 'forwards' }));
  }

  /** The fall is over. If the student is back on the tree by now, the fruit hangs in its place again. */
  settle(id: number) {
    this.fruitElements().find(el => el.dataset['fruit'] === String(id))?.classList.remove('tree-fruit-falling');
    this.falls.get(id)?.cancel();
    this.falls.delete(id);
  }

  private fruitElements(): HTMLElement[] {
    return Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('[data-fruit]'));
  }

  private layout() {
    const host = this.host.nativeElement;
    this.geometry = treeGeometry(host.clientWidth || 1300, host.clientHeight || 730);
    const { canopy } = this.geometry;
    const { size, cell, slots } = layoutFruits(this.order.length, canopy.width, canopy.height);
    this.fruitSize = size;
    this.cellWidth = cell;
    this.slots = new Map(this.order.map((id, i) => [id, slots[i]]));
  }

  /** Paints layer by layer with a pause in between, so a slow PC stays responsive meanwhile. */
  private schedulePaint(ms: number) {
    clearTimeout(this.paintTimer);
    const g = this.geometry;
    const size = `${g.width}x${g.height}`;
    if (size === this.paintedSize) return;
    const steps = [
      () => paintScene(this.sceneRef!.nativeElement, g),
      () => paintLeaves(this.backRef!.nativeElement, g, 'back'),
      () => paintLeaves(this.frontRef!.nativeElement, g, 'front'),
      () => {
        leafPictures(); // ready before the first shake
        this.paintedSize = size;
        this.host.nativeElement.classList.add('tree-painted');
      }
    ];
    const next = (delay: number) => {
      this.paintTimer = setTimeout(() => {
        steps.shift()!();
        if (steps.length) next(0);
      }, delay);
    };
    next(ms);
  }

  private dropLeaves(count: number) {
    const canopy = this.canopyRef?.nativeElement;
    if (!canopy?.animate) return;
    const pictures = leafPictures();
    const height = this.geometry.height;
    for (let i = 0; i < count; i++) {
      const leaf = document.createElement('img');
      leaf.src = pictures[Math.floor(Math.random() * pictures.length)];
      leaf.alt = '';
      leaf.style.cssText = `position:absolute;pointer-events:none;width:${14 + Math.random() * 14}px;left:${6 + Math.random() * 88}%;top:${15 + Math.random() * 75}%`;
      canopy.appendChild(leaf);
      // Leaves glide from side to side on their way down, turning over as they go.
      const side = Math.random() < 0.5 ? -1 : 1;
      const wide = 30 + Math.random() * 60;
      const down = height * (0.3 + Math.random() * 0.25);
      const turn = Math.random() * 360;
      const frames = Array.from({ length: 7 }, (_, k) => ({
        transform: `translate(${side * wide * Math.sin(k * 1.25)}px, ${(down * k) / 6}px) rotate(${turn + side * k * 48}deg) rotateX(${k * 70}deg)`,
        opacity: k === 6 ? 0 : 1
      }));
      leaf.animate(frames, { duration: 1700 + Math.random() * 1600, delay: 120 + Math.random() * 350, easing: 'linear', fill: 'both' })
        .onfinish = () => leaf.remove();
    }
  }

  private flyBirds() {
    const { crown, width } = this.geometry;
    this.birdsRef?.nativeElement.querySelectorAll<HTMLElement>('.tree-bird').forEach((bird, i) => {
      if (!bird.animate || bird.getAnimations().length) return; // still flying from the last shake
      const side = i % 2 ? 1 : -1;
      const x = width / 2 + side * crown.width * (0.2 + Math.random() * 0.15);
      const y = crown.top + crown.height * (0.25 + Math.random() * 0.2);
      const away = side * width * 0.55;
      bird.animate(
        [0, 0.3, 0.65, 1].map(t => ({
          offset: t,
          opacity: t === 0 ? 0 : 1,
          transform: `translate(${x + away * t}px, ${y - crown.height * 0.75 * t ** 0.7}px) scale(${side * (1 - t * 0.4)}, ${1 - t * 0.4})`
        })),
        { duration: 1700 + i * 250, delay: 160 + i * 120, easing: 'ease-in' }
      );
    });
  }
}
