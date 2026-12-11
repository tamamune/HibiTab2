import { describe, expect, it } from 'vitest';
import { shouldArchiveTab } from '../background/autoArchiver';
import { DEFAULT_SETTINGS } from '../storage/storage';
import type { ExtensionSettings, TabActivity } from '../types';

describe('shouldArchiveTab 放置判定', () => {
  const now = 1_700_000_000_000;
  const staleActivity: TabActivity = {
    tabId: 1,
    url: 'https://example.com',
    title: 'Example',
    lastActiveAt: now - 61 * 60_000,
    createdAt: now - 120 * 60_000,
  };
  const baseTab = {
    id: 1,
    windowId: 1,
    url: 'https://example.com',
    active: false,
    pinned: false,
    audible: false,
  };

  it('放置時間を超えた通常タブはアーカイブ対象になる', () => {
    const res = shouldArchiveTab(baseTab, staleActivity, DEFAULT_SETTINGS, new Set(), now);
    expect(res.shouldArchive).toBe(true);
  });

  it('放置時間未満のタブは対象外', () => {
    const fresh: TabActivity = { ...staleActivity, lastActiveAt: now - 10 * 60_000 };
    const res = shouldArchiveTab(baseTab, fresh, DEFAULT_SETTINGS, new Set(), now);
    expect(res.shouldArchive).toBe(false);
  });

  it('アクティブ・ピン留め・音声再生中・お気に入り・除外ドメインは対象外', () => {
    expect(
      shouldArchiveTab({ ...baseTab, active: true }, staleActivity, DEFAULT_SETTINGS, new Set(), now)
        .shouldArchive
    ).toBe(false);

    expect(
      shouldArchiveTab({ ...baseTab, pinned: true }, staleActivity, DEFAULT_SETTINGS, new Set(), now)
        .shouldArchive
    ).toBe(false);

    expect(
      shouldArchiveTab({ ...baseTab, audible: true }, staleActivity, DEFAULT_SETTINGS, new Set(), now)
        .shouldArchive
    ).toBe(false);

    expect(
      shouldArchiveTab(
        baseTab,
        staleActivity,
        DEFAULT_SETTINGS,
        new Set(['https://example.com/']),
        now
      ).shouldArchive
    ).toBe(false);

    const domainSettings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      excludedDomains: ['example.com'],
    };
    expect(
      shouldArchiveTab(baseTab, staleActivity, domainSettings, new Set(), now).shouldArchive
    ).toBe(false);
  });

  it('タブ保護・ウィンドウ保護・最後の1タブ保護が有効な場合は対象外になる', () => {
    const tabWithWin = { ...baseTab, windowId: 10 };

    expect(
      shouldArchiveTab(tabWithWin, staleActivity, DEFAULT_SETTINGS, new Set(), now, {
        protectedTabIds: new Set([1]),
      }).shouldArchive
    ).toBe(false);

    expect(
      shouldArchiveTab(tabWithWin, staleActivity, DEFAULT_SETTINGS, new Set(), now, {
        protectedWindowIds: new Set([10]),
      }).shouldArchive
    ).toBe(false);

    expect(
      shouldArchiveTab(tabWithWin, staleActivity, DEFAULT_SETTINGS, new Set(), now, {
        isLastTabInWindow: true,
      }).shouldArchive
    ).toBe(false);

    const allowCloseLastSettings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      keepLastTabInWindow: false,
    };
    expect(
      shouldArchiveTab(tabWithWin, staleActivity, allowCloseLastSettings, new Set(), now, {
        isLastTabInWindow: true,
      }).shouldArchive
    ).toBe(true);
  });
});
