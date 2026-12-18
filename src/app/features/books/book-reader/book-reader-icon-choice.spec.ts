import { placeIconChoice } from './book-reader-icon-choice';

describe('reader icon menu placement', () => {
  const view = { width: 1280, height: 720 };

  it('opens to the right of the icon when there is room', () => {
    const spot = placeIconChoice({ left: 100, right: 140, top: 300, bottom: 340 }, 3, view);
    expect(spot.left).toBe(150);
    expect(spot.top).toBeGreaterThan(200);
  });

  it('opens to the left of an icon near the right edge, and stays on screen', () => {
    const spot = placeIconChoice({ left: 1200, right: 1240, top: 690, bottom: 715 }, 8, view);
    expect(spot.left).toBeLessThan(1200 - 300);
    expect(spot.top + 56 + 8 * 52).toBeLessThanOrEqual(720);
  });
});
