import { shouldShowWelcome, welcomeVersionKey } from './welcome-video';

describe('welcome video', () => {
  it('plays on first launch', () => {
    expect(shouldShowWelcome('1.29.0', null)).toBe(true);
  });

  it('plays again after a new version, not after a small fix', () => {
    expect(welcomeVersionKey('1.29.3')).toBe('1.29');
    expect(shouldShowWelcome('1.29.3', '1.29')).toBe(false);
    expect(shouldShowWelcome('1.30.0', '1.29')).toBe(true);
  });

  it('stays away when the version is unknown', () => {
    expect(shouldShowWelcome('', null)).toBe(false);
  });
});
