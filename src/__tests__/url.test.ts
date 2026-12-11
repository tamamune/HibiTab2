import { describe, expect, it } from 'vitest';
import { extractDomain, isDomainExcluded, isTrackableUrl, normalizeUrl } from '../utils/url';

describe('url ユーティリティ', () => {
  it('http と https のみ追跡対象と判定する', () => {
    expect(isTrackableUrl('https://example.com/path')).toBe(true);
    expect(isTrackableUrl('http://localhost:3000')).toBe(true);
    expect(isTrackableUrl('chrome://extensions')).toBe(false);
    expect(isTrackableUrl('chrome-extension://abcdef/popup.html')).toBe(false);
    expect(isTrackableUrl('about:blank')).toBe(false);
    expect(isTrackableUrl(undefined)).toBe(false);
  });

  it('ドメインを正しく抽出する', () => {
    expect(extractDomain('https://docs.github.com/ja/get-started')).toBe('docs.github.com');
    expect(extractDomain('invalid-url')).toBe('');
  });

  it('除外ドメイン判定がサブドメインにも対応する', () => {
    const excluded = ['github.com', 'https://docs.google.com/'];
    expect(isDomainExcluded('https://github.com/user/repo', excluded)).toBe(true);
    expect(isDomainExcluded('https://gist.github.com/abc', excluded)).toBe(true);
    expect(isDomainExcluded('https://docs.google.com/document/d/1', excluded)).toBe(true);
    expect(isDomainExcluded('https://example.com', excluded)).toBe(false);
  });

  it('URL 正規化でハッシュと末尾スラッシュを揃える', () => {
    expect(normalizeUrl('https://example.com/foo/#section')).toBe('https://example.com/foo');
    expect(normalizeUrl('https://example.com/')).toBe('https://example.com/');
  });
});
