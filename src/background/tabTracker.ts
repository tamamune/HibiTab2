import {
  recordVisitToDailyLog,
  recordVisitToFrequent,
  updateTabActivityMap,
} from '../storage/storage';
import type { TabActivity } from '../types';
import { isTrackableUrl } from '../utils/url';

/**
 * 現在開いている全タブを取得し、tabActivity マップと同期する。
 */
export async function syncOpenTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({});
  const now = Date.now();
  await updateTabActivityMap((map) => {
    const next: Record<number, TabActivity> = {};
    for (const tab of tabs) {
      if (tab.id === undefined) continue;
      const existing = map[tab.id];
      next[tab.id] = {
        tabId: tab.id,
        url: tab.url || existing?.url || '',
        title: tab.title || existing?.title || '',
        favIconUrl: tab.favIconUrl || existing?.favIconUrl,
        lastActiveAt: tab.active ? now : existing?.lastActiveAt ?? now,
        createdAt: existing?.createdAt ?? now,
      };
    }
    return next;
  });
}

/**
 * 指定タブの最終アクティブ時刻を現在時刻に更新する。
 */
export async function markTabActive(tabId: number): Promise<void> {
  const now = Date.now();
  let tabInfo: chrome.tabs.Tab | undefined;
  try {
    tabInfo = await chrome.tabs.get(tabId);
  } catch {
    return;
  }

  await updateTabActivityMap((map) => {
    const existing = map[tabId];
    map[tabId] = {
      tabId,
      url: tabInfo?.url || existing?.url || '',
      title: tabInfo?.title || existing?.title || '',
      favIconUrl: tabInfo?.favIconUrl || existing?.favIconUrl,
      lastActiveAt: now,
      createdAt: existing?.createdAt ?? now,
    };
    return map;
  });
}

/**
 * タブのページ訪問を日報ログ・よく見るサイトへ記録する。
 */
export async function recordTabVisit(tab: chrome.tabs.Tab): Promise<void> {
  if (!isTrackableUrl(tab.url)) return;
  const input = {
    url: tab.url,
    title: tab.title || tab.url,
    favIconUrl: tab.favIconUrl,
  };
  await Promise.all([recordVisitToDailyLog(input), recordVisitToFrequent(input)]);
}

/**
 * 閉じられたタブのアクティビティ情報を削除する。
 */
export async function removeTabActivity(tabId: number): Promise<void> {
  await updateTabActivityMap((map) => {
    delete map[tabId];
    return map;
  });
}
