import type {
  ArchivedTab,
  DailyLog,
  DeviceTabSnapshot,
  ExtensionSettings,
  FavoriteItem,
  FrequentSite,
  LocalDeviceMeta,
  SyncPayload,
  TabActivity,
} from '../types';
import { getLocalDateKey } from '../utils/date';
import { extractDomain, normalizeUrl } from '../utils/url';

export const DEFAULT_SETTINGS: ExtensionSettings = {
  autoArchiveEnabled: true,
  staleThresholdMinutes: 60,
  excludePinned: true,
  excludeAudible: true,
  excludeFavorites: true,
  excludedDomains: [],
  notifyOnArchive: false,
  driveFolderName: 'HibiTab2',
  autoSyncDriveEnabled: false,
  autoSyncTime: '23:00',
  reportGroupByDomain: false,
  theme: 'system',
  keepLastTabInWindow: true,
  autoSyncAllDataToDrive: true,
  autoSyncIntervalMinutes: 5,
  ollamaBaseUrl: 'http://localhost:11434',
  ollamaModel: '',
  vipDomains: [],
  reportSeparateByDevice: false,
  useCalendarAutoSyncTime: false,
  calendarOffsetMinutes: 20,
};

const STORAGE_KEYS = {
  SETTINGS: 'hibitab_settings',
  TAB_ACTIVITY: 'hibitab_tab_activity',
  ARCHIVED_TABS: 'hibitab_archived_tabs',
  FAVORITES: 'hibitab_favorites',
  FREQUENT_SITES: 'hibitab_frequent_sites',
  DAILY_LOGS: 'hibitab_daily_logs',
  PROTECTED_TABS: 'hibitab_protected_tabs',
  PROTECTED_WINDOWS: 'hibitab_protected_windows',
  DEVICE_META: 'hibitab_device_meta',
  DELETED_FAVORITES: 'hibitab_deleted_favorites',
  DEVICE_TABS: 'hibitab_device_tabs',
} as const;

/**
 * 複数の非同期イベントが同時に storage を書き換えてデータ消失するのを防ぐための簡易ミューテックス。
 */
let storageLockChain: Promise<unknown> = Promise.resolve();

export function withStorageLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = storageLockChain.then(fn, fn);
  storageLockChain = next.catch(() => undefined);
  return next;
}

async function getRaw<T>(key: string, fallback: T): Promise<T> {
  const result = await chrome.storage.local.get(key);
  return (result[key] as T | undefined) ?? fallback;
}

async function setRaw<T>(key: string, value: T): Promise<void> {
  await chrome.storage.local.set({ [key]: value });
}

// ==================== 設定 ====================

export async function getSettings(): Promise<ExtensionSettings> {
  const saved = await getRaw<Partial<ExtensionSettings>>(STORAGE_KEYS.SETTINGS, {});
  return { ...DEFAULT_SETTINGS, ...saved };
}

export async function saveSettings(partial: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  return withStorageLock(async () => {
    const current = await getSettings();
    const updated = { ...current, ...partial };
    await setRaw(STORAGE_KEYS.SETTINGS, updated);
    const meta = await getDeviceMeta();
    await setRaw(STORAGE_KEYS.DEVICE_META, { ...meta, settingsUpdatedAt: Date.now() });
    return updated;
  });
}

// ==================== タブアクティビティ ====================

export async function getTabActivityMap(): Promise<Record<number, TabActivity>> {
  return getRaw<Record<number, TabActivity>>(STORAGE_KEYS.TAB_ACTIVITY, {});
}

export async function updateTabActivityMap(
  updater: (map: Record<number, TabActivity>) => Record<number, TabActivity>
): Promise<Record<number, TabActivity>> {
  return withStorageLock(async () => {
    const current = await getTabActivityMap();
    const next = updater({ ...current });
    await setRaw(STORAGE_KEYS.TAB_ACTIVITY, next);
    return next;
  });
}

// ==================== アーカイブ ====================

export async function getArchivedTabs(): Promise<ArchivedTab[]> {
  return getRaw<ArchivedTab[]>(STORAGE_KEYS.ARCHIVED_TABS, []);
}

export async function addArchivedTab(
  item: Omit<ArchivedTab, 'id' | 'domain'>
): Promise<ArchivedTab> {
  return withStorageLock(async () => {
    const [list, meta] = await Promise.all([getArchivedTabs(), getDeviceMeta()]);
    const newItem: ArchivedTab = {
      ...item,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      domain: extractDomain(item.url),
      deviceId: item.deviceId ?? meta.deviceId,
    };
    // 最新を先頭に保持（最大 2000 件）
    const next = [newItem, ...list].slice(0, 2000);
    await setRaw(STORAGE_KEYS.ARCHIVED_TABS, next);
    return newItem;
  });
}

export async function removeArchivedTab(id: string): Promise<void> {
  return withStorageLock(async () => {
    const list = await getArchivedTabs();
    await setRaw(
      STORAGE_KEYS.ARCHIVED_TABS,
      list.filter((item) => item.id !== id)
    );
  });
}

export async function clearArchivedTabs(): Promise<void> {
  return withStorageLock(async () => {
    await setRaw(STORAGE_KEYS.ARCHIVED_TABS, []);
  });
}

// ==================== お気に入り ====================

export async function getFavorites(): Promise<FavoriteItem[]> {
  return getRaw<FavoriteItem[]>(STORAGE_KEYS.FAVORITES, []);
}

export async function toggleFavorite(input: {
  url: string;
  title: string;
  favIconUrl?: string;
}): Promise<{ added: boolean; favorites: FavoriteItem[] }> {
  return withStorageLock(async () => {
    const list = await getFavorites();
    const deletedMap = await getRaw<Record<string, number>>(STORAGE_KEYS.DELETED_FAVORITES, {});
    const norm = normalizeUrl(input.url);
    const existingIdx = list.findIndex((f) => normalizeUrl(f.url) === norm);
    if (existingIdx >= 0) {
      const next = list.filter((_, i) => i !== existingIdx);
      deletedMap[norm] = Date.now();
      await setRaw(STORAGE_KEYS.FAVORITES, next);
      await setRaw(STORAGE_KEYS.DELETED_FAVORITES, deletedMap);
      return { added: false, favorites: next };
    }
    const meta = await getDeviceMeta();
    const newItem: FavoriteItem = {
      id: `fav-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      url: input.url,
      title: input.title || input.url,
      favIconUrl: input.favIconUrl,
      domain: extractDomain(input.url),
      tags: [],
      note: '',
      createdAt: Date.now(),
      deviceId: meta.deviceId,
    };
    const next = [newItem, ...list].map((item, idx) => ({ ...item, order: idx }));
    delete deletedMap[norm];
    await setRaw(STORAGE_KEYS.FAVORITES, next);
    await setRaw(STORAGE_KEYS.DELETED_FAVORITES, deletedMap);
    return { added: true, favorites: next };
  });
}

export async function reorderFavorites(orderedIds: string[]): Promise<FavoriteItem[]> {
  return withStorageLock(async () => {
    const list = await getFavorites();
    const map = new Map(list.map((item) => [item.id, item]));
    const reordered: FavoriteItem[] = [];
    for (const id of orderedIds) {
      const item = map.get(id);
      if (item) {
        reordered.push(item);
        map.delete(id);
      }
    }
    for (const rest of map.values()) {
      reordered.push(rest);
    }
    const next = reordered.map((item, idx) => ({ ...item, order: idx }));
    await setRaw(STORAGE_KEYS.FAVORITES, next);
    return next;
  });
}

export async function updateFavorite(
  id: string,
  patch: Partial<Pick<FavoriteItem, 'title' | 'tags' | 'note'>>
): Promise<FavoriteItem[]> {
  return withStorageLock(async () => {
    const list = await getFavorites();
    const next = list.map((item) => (item.id === id ? { ...item, ...patch } : item));
    await setRaw(STORAGE_KEYS.FAVORITES, next);
    return next;
  });
}

export async function removeFavorite(id: string): Promise<FavoriteItem[]> {
  return withStorageLock(async () => {
    const list = await getFavorites();
    const target = list.find((item) => item.id === id);
    const next = list.filter((item) => item.id !== id);
    await setRaw(STORAGE_KEYS.FAVORITES, next);
    if (target) {
      const deletedMap = await getRaw<Record<string, number>>(STORAGE_KEYS.DELETED_FAVORITES, {});
      deletedMap[normalizeUrl(target.url)] = Date.now();
      await setRaw(STORAGE_KEYS.DELETED_FAVORITES, deletedMap);
    }
    return next;
  });
}

// ==================== よく見るサイト ====================

export async function getFrequentSites(): Promise<FrequentSite[]> {
  return getRaw<FrequentSite[]>(STORAGE_KEYS.FREQUENT_SITES, []);
}

export async function recordVisitToFrequent(input: {
  url: string;
  title: string;
  favIconUrl?: string;
}): Promise<void> {
  return withStorageLock(async () => {
    const [list, meta] = await Promise.all([getFrequentSites(), getDeviceMeta()]);
    const norm = normalizeUrl(input.url);
    const now = Date.now();
    const idx = list.findIndex((s) => normalizeUrl(s.url) === norm);
    if (idx >= 0) {
      const current = list[idx];
      list[idx] = {
        ...current,
        title: input.title || current.title,
        favIconUrl: input.favIconUrl || current.favIconUrl,
        visitCount: current.visitCount + 1,
        lastVisitedAt: now,
        deviceId: current.deviceId ?? meta.deviceId,
      };
    } else {
      list.push({
        url: input.url,
        title: input.title || input.url,
        favIconUrl: input.favIconUrl,
        domain: extractDomain(input.url),
        visitCount: 1,
        lastVisitedAt: now,
        deviceId: meta.deviceId,
      });
    }
    // 訪問回数順で最大 500 件保持
    const sorted = list.sort((a, b) => b.visitCount - a.visitCount).slice(0, 500);
    await setRaw(STORAGE_KEYS.FREQUENT_SITES, sorted);
  });
}

export async function hideFrequentSite(url: string): Promise<void> {
  return withStorageLock(async () => {
    const list = await getFrequentSites();
    const norm = normalizeUrl(url);
    const next = list.map((s) => (normalizeUrl(s.url) === norm ? { ...s, hidden: true } : s));
    await setRaw(STORAGE_KEYS.FREQUENT_SITES, next);
  });
}

export async function clearFrequentSites(): Promise<void> {
  return withStorageLock(async () => {
    await setRaw(STORAGE_KEYS.FREQUENT_SITES, []);
  });
}

// ==================== 日報ログ ====================

export async function getDailyLogs(): Promise<Record<string, DailyLog>> {
  return getRaw<Record<string, DailyLog>>(STORAGE_KEYS.DAILY_LOGS, {});
}

export async function getDailyLog(date: string = getLocalDateKey()): Promise<DailyLog> {
  const logs = await getDailyLogs();
  return (
    logs[date] ?? {
      date,
      visits: [],
      archivedCount: 0,
      note: '',
    }
  );
}

export async function saveDailyLog(log: DailyLog): Promise<void> {
  return withStorageLock(async () => {
    const logs = await getDailyLogs();
    logs[log.date] = log;
    await setRaw(STORAGE_KEYS.DAILY_LOGS, logs);
  });
}

export async function recordVisitToDailyLog(input: {
  url: string;
  title: string;
  favIconUrl?: string;
}): Promise<void> {
  return withStorageLock(async () => {
    const logs = await getDailyLogs();
    const today = getLocalDateKey();
    const now = Date.now();
    const current: DailyLog = logs[today] ?? {
      date: today,
      visits: [],
      archivedCount: 0,
      note: '',
    };
    const norm = normalizeUrl(input.url);
    const idx = current.visits.findIndex((v) => normalizeUrl(v.url) === norm);
    if (idx >= 0) {
      const existing = current.visits[idx];
      // 同一ページへの短時間連続イベント（30秒以内）はカウントを増やさずタイトルだけ更新
      const shouldIncrement = now - existing.lastVisitedAt > 30_000;
      current.visits[idx] = {
        ...existing,
        title: input.title || existing.title,
        favIconUrl: input.favIconUrl || existing.favIconUrl,
        lastVisitedAt: now,
        visitCount: shouldIncrement ? existing.visitCount + 1 : existing.visitCount,
      };
    } else {
      current.visits.push({
        url: input.url,
        title: input.title || input.url,
        favIconUrl: input.favIconUrl,
        domain: extractDomain(input.url),
        firstVisitedAt: now,
        lastVisitedAt: now,
        visitCount: 1,
      });
    }
    logs[today] = current;
    await setRaw(STORAGE_KEYS.DAILY_LOGS, logs);
  });
}

export async function incrementDailyArchivedCount(count: number = 1): Promise<void> {
  return withStorageLock(async () => {
    const logs = await getDailyLogs();
    const today = getLocalDateKey();
    const current: DailyLog = logs[today] ?? {
      date: today,
      visits: [],
      archivedCount: 0,
      note: '',
    };
    current.archivedCount += count;
    logs[today] = current;
    await setRaw(STORAGE_KEYS.DAILY_LOGS, logs);
  });
}

// ==================== エクスポート / インポート ====================

export async function exportAllData(): Promise<string> {
  const [settings, archivedTabs, favorites, frequentSites, dailyLogs] = await Promise.all([
    getSettings(),
    getArchivedTabs(),
    getFavorites(),
    getFrequentSites(),
    getDailyLogs(),
  ]);
  return JSON.stringify(
    {
      version: 1,
      exportedAt: Date.now(),
      settings,
      archivedTabs,
      favorites,
      frequentSites,
      dailyLogs,
    },
    null,
    2
  );
}

export async function importAllData(jsonText: string): Promise<void> {
  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  return withStorageLock(async () => {
    if (parsed.settings && typeof parsed.settings === 'object') {
      await setRaw(STORAGE_KEYS.SETTINGS, { ...DEFAULT_SETTINGS, ...parsed.settings });
    }
    if (Array.isArray(parsed.archivedTabs)) {
      await setRaw(STORAGE_KEYS.ARCHIVED_TABS, parsed.archivedTabs);
    }
    if (Array.isArray(parsed.favorites)) {
      await setRaw(STORAGE_KEYS.FAVORITES, parsed.favorites);
    }
    if (Array.isArray(parsed.frequentSites)) {
      await setRaw(STORAGE_KEYS.FREQUENT_SITES, parsed.frequentSites);
    }
    if (parsed.dailyLogs && typeof parsed.dailyLogs === 'object') {
      await setRaw(STORAGE_KEYS.DAILY_LOGS, parsed.dailyLogs);
    }
  });
}

// ==================== タブ保護・ウィンドウ保護 ====================

export async function getProtectedTabIds(): Promise<number[]> {
  return getRaw<number[]>(STORAGE_KEYS.PROTECTED_TABS, []);
}

export async function toggleProtectedTabId(tabId: number): Promise<boolean> {
  return withStorageLock(async () => {
    const ids = await getProtectedTabIds();
    const exists = ids.includes(tabId);
    const next = exists ? ids.filter((id) => id !== tabId) : [...ids, tabId];
    await setRaw(STORAGE_KEYS.PROTECTED_TABS, next);
    return !exists;
  });
}

export async function removeProtectedTabId(tabId: number): Promise<void> {
  return withStorageLock(async () => {
    const ids = await getProtectedTabIds();
    if (!ids.includes(tabId)) return;
    await setRaw(
      STORAGE_KEYS.PROTECTED_TABS,
      ids.filter((id) => id !== tabId)
    );
  });
}

export async function getProtectedWindowIds(): Promise<number[]> {
  return getRaw<number[]>(STORAGE_KEYS.PROTECTED_WINDOWS, []);
}

export async function toggleProtectedWindowId(windowId: number): Promise<boolean> {
  return withStorageLock(async () => {
    const ids = await getProtectedWindowIds();
    const exists = ids.includes(windowId);
    const next = exists ? ids.filter((id) => id !== windowId) : [...ids, windowId];
    await setRaw(STORAGE_KEYS.PROTECTED_WINDOWS, next);
    return !exists;
  });
}

export async function removeProtectedWindowId(windowId: number): Promise<void> {
  return withStorageLock(async () => {
    const ids = await getProtectedWindowIds();
    if (!ids.includes(windowId)) return;
    await setRaw(
      STORAGE_KEYS.PROTECTED_WINDOWS,
      ids.filter((id) => id !== windowId)
    );
  });
}

// ==================== デバイス情報・同期用メタ ====================

export async function getDeviceMeta(): Promise<LocalDeviceMeta> {
  const saved = await getRaw<LocalDeviceMeta | undefined>(STORAGE_KEYS.DEVICE_META, undefined);
  if (saved?.deviceId) return saved;

  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const created: LocalDeviceMeta = {
    deviceId: `dev-${Date.now()}-${suffix}`,
    deviceName: '',
    settingsUpdatedAt: 0,
  };
  await setRaw(STORAGE_KEYS.DEVICE_META, created);
  return created;
}

export async function updateDeviceMeta(patch: Partial<LocalDeviceMeta>): Promise<LocalDeviceMeta> {
  return withStorageLock(async () => {
    const current = await getDeviceMeta();
    const next = { ...current, ...patch };
    await setRaw(STORAGE_KEYS.DEVICE_META, next);
    return next;
  });
}

export async function getDeletedFavoriteUrls(): Promise<Record<string, number>> {
  return getRaw<Record<string, number>>(STORAGE_KEYS.DELETED_FAVORITES, {});
}

export async function getDeviceTabs(): Promise<Record<string, DeviceTabSnapshot>> {
  return getRaw<Record<string, DeviceTabSnapshot>>(STORAGE_KEYS.DEVICE_TABS, {});
}

export async function applySyncedPayload(payload: SyncPayload): Promise<void> {
  return withStorageLock(async () => {
    await setRaw(STORAGE_KEYS.SETTINGS, { ...DEFAULT_SETTINGS, ...payload.settings });
    await setRaw(STORAGE_KEYS.FAVORITES, payload.favorites);
    await setRaw(STORAGE_KEYS.DELETED_FAVORITES, payload.deletedFavoriteUrls);
    await setRaw(STORAGE_KEYS.ARCHIVED_TABS, payload.archivedTabs);
    await setRaw(STORAGE_KEYS.FREQUENT_SITES, payload.frequentSites);
    await setRaw(STORAGE_KEYS.DAILY_LOGS, payload.dailyLogs);
    await setRaw(STORAGE_KEYS.DEVICE_TABS, payload.deviceTabs);
    const meta = await getDeviceMeta();
    await setRaw(STORAGE_KEYS.DEVICE_META, {
      ...meta,
      settingsUpdatedAt: payload.settingsUpdatedAt,
    });
  });
}
