/**
 * 追跡・日報記録の対象となる URL かどうかを判定する。
 * http:// と https:// のみを許可し、ブラウザ内部ページ等を除外する。
 */
export function isTrackableUrl(url?: string): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * URL からホスト名（ドメイン）を抽出する。
 */
export function extractDomain(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/**
 * URL を軽く正規化する（末尾スラッシュの統一、ハッシュ除去など）。
 */
export function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    if (parsed.pathname !== '/' && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * 指定された URL のドメインが除外リストに含まれるか判定する（サブドメイン一致対応）。
 */
export function isDomainExcluded(url: string, excludedDomains: string[]): boolean {
  if (excludedDomains.length === 0) return false;
  const domain = extractDomain(url).toLowerCase();
  if (!domain) return false;

  return excludedDomains.some((raw) => {
    const pattern = raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!pattern) return false;
    return domain === pattern || domain.endsWith(`.${pattern}`);
  });
}
