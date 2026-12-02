import { describe, it, expect } from 'vitest';
import { accountFromPath, accountToPath } from '@shared/bank';

const ACCOUNT = '1234/56789012/34';

describe('bank account path helpers', () => {
  it('replaces slashes with dashes', () => {
    expect(accountToPath(ACCOUNT)).toBe('1234-56789012-34');
  });

  it('restores slashes from dashes', () => {
    expect(accountFromPath('1234-56789012-34')).toBe(ACCOUNT);
  });

  it('round-trips', () => {
    expect(accountFromPath(accountToPath(ACCOUNT))).toBe(ACCOUNT);
  });

  it('accepts the legacy %2F form', () => {
    expect(accountFromPath('1234%2F56789012%2F34')).toBe(ACCOUNT);
  });

  it('accepts plain slashes', () => {
    expect(accountFromPath(ACCOUNT)).toBe(ACCOUNT);
  });

  it('does not throw on malformed escapes', () => {
    expect(accountFromPath('12%ZZ34-1')).toBe('12%ZZ34/1');
  });
});
