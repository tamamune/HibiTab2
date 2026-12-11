import {
  applySyncedPayload,
  DEFAULT_SETTINGS,
  getArchivedTabs,
  getDailyLogs,
  getDeletedFavoriteUrls,
  getDeviceMeta,
  getDeviceTabs,
  getFavorites,
  getFrequentSites,
  getSettings,
  updateDeviceMeta,
} from '../storage/storage';
import type {
  ArchivedTab,
  DailyLog,
  DailyVisit,
  DeviceTabSnapshot,
  FavoriteItem,
  FrequentSite,
  SyncAllResult,
  SyncPayload,
} from '../types';
import { isTrackableUrl, normalizeUrl } from '../utils/url';
import { downloadSyncDataFromDrive, uploadSyncDataToDrive } from './googleDrive';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60_000;

let applyingSync = false;

export function isDriveSyncInProgress(): boolean {
  return applyingSync;
}

/**
 * ローカルとリモートの全データペイロードを競合なくマージする純粋関数。
 */
export function mergeSyncPayloads(local: SyncPayload, remote: SyncPayload): SyncPayload {
  const useRemoteSettings =
    remote.settingsUpdatedAt > local.settingsUpdatedAt ||
    (local.settingsUpdatedAt === 0 && remote.settingsUpdatedAt >= 0);
  const settings = {
    ...DEFAULT_SETTINGS,
    ...(useRemoteSettings ? remote.settings : local.settings),
  };
  const settingsUpdatedAt = Math.max(local.settingsUpdatedAt, remote.settingsUpdatedAt);

  // 削除済みお気に入りマップを最新時刻で統合
  const deletedFavoriteUrls: Record<string, number> = { ...local.deletedFavoriteUrls };
  for (const [url, ts] of Object.entries(remote.deletedFavoriteUrls ?? {})) {
    deletedFavoriteUrls[url] = Math.max(deletedFavoriteUrls[url] ?? 0, ts);
  }

  // お気に入りを正規化 URL 単位で統合（削除時刻が createdAt より新しい場合は除外）
  const favMap = new Map<string, FavoriteItem>();
  for (const fav of [...local.favorites, ...(remote.favorites ?? [])]) {
    const norm = normalizeUrl(fav.url);
    const deletedAt = deletedFavoriteUrls[norm] ?? 0;
    if (deletedAt > fav.createdAt) continue;

    const existing = favMap.get(norm);
    if (!existing) {
      favMap.set(norm, fav);
    } else {
      const newer = fav.createdAt >= existing.createdAt ? fav : existing;
      const older = newer === fav ? existing : fav;
      favMap.set(norm, {
        ...newer,
        note: newer.note || older.note,
        tags: newer.tags.length > 0 ? newer.tags : older.tags,
      });
    }
  }
  const favorites = Array.from(favMap.values()).sort((a, b) => {
    if (a.order !== undefined && b.order !== undefined) return a.order - b.order;
    if (a.order !== undefined) return -1;
    if (b.order !== undefined) return 1;
    return b.createdAt - a.createdAt;
  });

  // アーカイブを重複排除して最新順に統合（最大 2000 件）
  const archMap = new Map<string, ArchivedTab>();
  for (const item of [...local.archivedTabs, ...(remote.archivedTabs ?? [])]) {
    const key = `${normalizeUrl(item.url)}::${item.archivedAt}`;
    if (!archMap.has(key)) {
      archMap.set(key, item);
    }
  }
  const archivedTabs = Array.from(archMap.values())
    .sort((a, b) => b.archivedAt - a.archivedAt)
    .slice(0, 2000);

  // よく見るサイトを統合
  const freqMap = new Map<string, FrequentSite>();
  for (const site of [...local.frequentSites, ...(remote.frequentSites ?? [])]) {
    const norm = normalizeUrl(site.url);
    const existing = freqMap.get(norm);
    if (!existing) {
      freqMap.set(norm, site);
    } else {
      const newer = site.lastVisitedAt >= existing.lastVisitedAt ? site : existing;
      freqMap.set(norm, {
        ...newer,
        visitCount: Math.max(existing.visitCount, site.visitCount),
        lastVisitedAt: Math.max(existing.lastVisitedAt, site.lastVisitedAt),
        hidden: Boolean(existing.hidden || site.hidden),
      });
    }
  }
  const frequentSites = Array.from(freqMap.values())
    .sort((a, b) => b.visitCount - a.visitCount)
    .slice(0, 500);

  // 日報ログを日付ごとに統合
  const dailyLogs: Record<string, DailyLog> = {};
  const allDates = new Set([
    ...Object.keys(local.dailyLogs),
    ...Object.keys(remote.dailyLogs ?? {}),
  ]);
  for (const date of allDates) {
    const a = local.dailyLogs[date];
    const b = remote.dailyLogs?.[date];
    if (!a) {
      dailyLogs[date] = b;
      continue;
    }
    if (!b) {
      dailyLogs[date] = a;
      continue;
    }
    const visitMap = new Map<string, DailyVisit>();
    for (const v of [...a.visits, ...b.visits]) {
      const norm = normalizeUrl(v.url);
      const ex = visitMap.get(norm);
      if (!ex) {
        visitMap.set(norm, v);
      } else {
        visitMap.set(norm, {
          ...ex,
          title: v.lastVisitedAt >= ex.lastVisitedAt ? v.title : ex.title,
          favIconUrl: v.favIconUrl || ex.favIconUrl,
          firstVisitedAt: Math.min(ex.firstVisitedAt, v.firstVisitedAt),
          lastVisitedAt: Math.max(ex.lastVisitedAt, v.lastVisitedAt),
          visitCount: Math.max(ex.visitCount, v.visitCount),
        });
      }
    }
    const syncedA = a.syncedToDriveAt ?? 0;
    const syncedB = b.syncedToDriveAt ?? 0;
    const newerSync = syncedB > syncedA ? b : a;
    dailyLogs[date] = {
      date,
      visits: Array.from(visitMap.values()),
      archivedCount: Math.max(a.archivedCount, b.archivedCount),
      note: (a.note?.length ?? 0) >= (b.note?.length ?? 0) ? a.note : b.note,
      syncedToDriveAt: newerSync.syncedToDriveAt,
      driveFileId: newerSync.driveFileId,
      driveWebViewLink: newerSync.driveWebViewLink,
    };
  }

  // デバイスごとの開いているタブスナップショットを統合（30日以内のもののみ保持）
  const now = Date.now();
  const deviceTabs: Record<string, DeviceTabSnapshot> = {};
  for (const [devId, snap] of Object.entries({
    ...(remote.deviceTabs ?? {}),
    ...local.deviceTabs,
  })) {
    if (now - snap.updatedAt > THIRTY_DAYS_MS) continue;
    const existing = deviceTabs[devId];
    if (!existing || snap.updatedAt >= existing.updatedAt) {
      deviceTabs[devId] = snap;
    }
  }

  return {
    version: 2,
    updatedAt: now,
    settings,
    settingsUpdatedAt,
    favorites,
    deletedFavoriteUrls,
    archivedTabs,
    frequentSites,
    dailyLogs,
    deviceTabs,
  };
}

/**
 * ローカルの全データと現在開いているタブを収集し、Google Drive と双方向同期する。
 * PC 名が未設定の場合は、Drive 上の既存 PC 一覧を返して選択・新規登録を促す。
 */
export async function syncAllDataWithDrive(
  interactive: boolean = false,
  options?: { adoptDeviceId?: string; deviceName?: string }
): Promise<SyncAllResult> {
  const settings = await getSettings();
  let deviceMeta = await getDeviceMeta();

  if (options?.deviceName && options.deviceName.trim().length > 0) {
    const trimmed = options.deviceName.trim();
    deviceMeta = await updateDeviceMeta(
      options.adoptDeviceId
        ? { deviceId: options.adoptDeviceId, deviceName: trimmed }
        : { deviceName: trimmed }
    );
  }

  const remote = await downloadSyncDataFromDrive(settings.driveFolderName, interactive);

  if (!deviceMeta.deviceName.trim()) {
    const existingDevices = Object.values(remote?.deviceTabs ?? {})
      .filter((d) => d.deviceName && d.deviceName.trim().length > 0)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((d) => ({
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        updatedAt: d.updatedAt,
        tabCount: d.tabs.length,
      }));
    return { status: 'NEED_DEVICE_NAME', existingDevices };
  }

  const [
    favorites,
    deletedFavoriteUrls,
    archivedTabs,
    frequentSites,
    dailyLogs,
    existingDeviceTabs,
    openTabs,
  ] = await Promise.all([
    getFavorites(),
    getDeletedFavoriteUrls(),
    getArchivedTabs(),
    getFrequentSites(),
    getDailyLogs(),
    getDeviceTabs(),
    chrome.tabs.query({}),
  ]);

  const now = Date.now();
  const currentSnapshot: DeviceTabSnapshot = {
    deviceId: deviceMeta.deviceId,
    deviceName: deviceMeta.deviceName,
    updatedAt: now,
    tabs: openTabs
      .filter((t) => isTrackableUrl(t.url))
      .sort((a, b) => a.windowId - b.windowId || a.index - b.index)
      .map((t) => ({
        url: t.url as string,
        title: t.title || (t.url as string),
        favIconUrl: t.favIconUrl,
        windowId: t.windowId,
        pinned: Boolean(t.pinned),
      })),
  };

  const localPayload: SyncPayload = {
    version: 2,
    updatedAt: now,
    settings,
    settingsUpdatedAt: deviceMeta.settingsUpdatedAt,
    favorites,
    deletedFavoriteUrls,
    archivedTabs,
    frequentSites,
    dailyLogs,
    deviceTabs: {
      ...existingDeviceTabs,
      [deviceMeta.deviceId]: currentSnapshot,
    },
  };

  const merged = remote ? mergeSyncPayloads(localPayload, remote) : localPayload;

  applyingSync = true;
  try {
    await applySyncedPayload(merged);
  } finally {
    applyingSync = false;
  }
  const uploadResult = await uploadSyncDataToDrive(
    merged,
    merged.settings.driveFolderName,
    interactive
  );
  await updateDeviceMeta({ lastFullSyncAt: uploadResult.syncedAt });

  return {
    status: 'SYNCED',
    syncedAt: uploadResult.syncedAt,
    deviceCount: Object.keys(merged.deviceTabs).length,
  };
}
