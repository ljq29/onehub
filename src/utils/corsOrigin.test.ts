import { resolveCorsOrigin } from './corsOrigin.js';

describe('resolveCorsOrigin', () => {
  it('denies requests without an Origin header', () => {
    expect(resolveCorsOrigin(undefined, 'onehub.local:3000', undefined)).toBe(false);
  });

  it('reflects origins listed in ALLOWED_ORIGINS', () => {
    const env = 'https://app.example.com, https://admin.example.com';
    expect(resolveCorsOrigin('https://admin.example.com', 'other.host', env)).toBe(
      'https://admin.example.com',
    );
    expect(resolveCorsOrigin('https://evil.example.net', 'other.host', env)).toBe(false);
  });

  it('allows same-host origins without explicit configuration', () => {
    expect(resolveCorsOrigin('http://localhost:3000', 'localhost:3000', undefined)).toBe(
      'http://localhost:3000',
    );
  });

  it('matches the Host header case-insensitively and without the default port', () => {
    expect(resolveCorsOrigin('https://onehub.example.com', 'OneHub.Example.com', undefined)).toBe(
      'https://onehub.example.com',
    );
    expect(
      resolveCorsOrigin('https://onehub.example.com', 'onehub.example.com:443', undefined),
    ).toBe('https://onehub.example.com');
    expect(resolveCorsOrigin('http://onehub.example.com', 'onehub.example.com:80', undefined)).toBe(
      'http://onehub.example.com',
    );
  });

  it('still rejects a same-name host on a different port', () => {
    expect(
      resolveCorsOrigin('http://onehub.example.com', 'onehub.example.com:443', undefined),
    ).toBe(false);
    expect(
      resolveCorsOrigin('https://onehub.example.com', 'onehub.example.com:8443', undefined),
    ).toBe(false);
  });

  it('rejects cross-host origins without configuration', () => {
    expect(resolveCorsOrigin('http://evil.example.net', 'onehub.local:3000', undefined)).toBe(
      false,
    );
  });

  it('handles malformed origins safely', () => {
    expect(resolveCorsOrigin('not-a-url', 'localhost:3000', undefined)).toBe(false);
  });

  it('rejects non-HTTP(S) schemes, credentials, and paths in Origin or malformed Host headers', () => {
    for (const badOrigin of [
      'ftp://onehub.example.com',
      'custom://onehub.example.com',
      'https://evil@onehub.example.com',
      'https://user:pass@onehub.example.com',
      'https://onehub.example.com/path',
      'https://onehub.example.com/.',
      'https://onehub.example.com?query=1',
      'https://onehub.example.com?',
      'https://onehub.example.com#frag',
      'https://onehub.example.com#',
      'https://@onehub.example.com',
      'https://onehub.example.com:',
      'https://onehub.example.com/',
    ]) {
      expect(resolveCorsOrigin(badOrigin, 'onehub.example.com', undefined)).toBe(false);
    }

    for (const badHost of [
      'evil@onehub.example.com',
      'onehub.example.com/path',
      'onehub.example.com?x=1',
      'onehub.example.com#frag',
      'onehub.example.com\\evil',
      'onehub.example.com evil',
    ]) {
      expect(resolveCorsOrigin('https://onehub.example.com', badHost, undefined)).toBe(false);
    }
  });
});
