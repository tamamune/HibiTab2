import { syncAllDataWithDrive } from '../services/driveSync';
import { fetchTodayCalendarSyncTime } from '../services/googleCalendar';
import { uploadDailyReportToDrive } from '../services/googleDrive';
import { generateReflectionWithOllama } from '../services/ollama';
import {
  addArchivedTab,
  getArchivedTabs,
  getDailyLog,
  getDeviceMeta,
  getFavorites,
  getProtectedTabIds,
  getProtectedWindowIds,
  getSettings,
  getTabActivityMap,
  incrementDailyArchivedCount,
  saveDailyLog,
} from '../storage/storage';
import type { ExtensionSettings, TabActivity } from '../types';
import { getLocalDateKey } from '../utils/date';
import { generateDailyReportMarkdown } from '../utils/markdown';
import { isDomainExcluded, isTrackableUrl, normalizeUrl } from '../utils/url';

export interface ArchiveDecision {
  shouldArchive: boolean;
  excludeReason?: string;
}

export interface ArchiveExtraContext {
  protectedTabIds?: Set<number>;
  protectedWindowIds?: Set<number>;
  isLastTabInWindow?: boolean;
}

/**
 * タブを自動アーカイブすべきかどうかを判定する純粋関数（テスト可能）。
 */
export function shouldArchiveTab(
  tab: Pick<chrome.tabs.Tab, 'id' | 'windowId' | 'url' | 'active' | 'pinned' | 'audible'>,
  activity: TabActivity | undefined,
  settings: ExtensionSettings,
  favoriteUrls: Set<string>,
  now: number,
  extra: ArchiveExtraContext = {}
): ArchiveDecision {
  if (!settings.autoArchiveEnabled) {
    return { shouldArchive: false, excludeReason: '自動アーカイブ無効' };
  }
  if (tab.id === undefined) {
    return { shouldArchive: false, excludeReason: '無効なタブ' };
  }
  if (!isTrackableUrl(tab.url)) {
    return { shouldArchive: false, excludeReason: 'システムページ' };
  }
  if (tab.active) {
    return { shouldArchive: false, excludeReason: 'アクティブ' };
  }
  if (extra.protectedTabIds?.has(tab.id)) {
    return { shouldArchive: false, excludeReason: '保護中' };
  }
  if (tab.windowId !== undefined && extra.protectedWindowIds?.has(tab.windowId)) {
    return { shouldArchive: false, excludeReason: 'ウィンドウ保護' };
  }
  if (settings.keepLastTabInWindow && extra.isLastTabInWindow) {
    return { shouldArchive: false, excludeReason: '最後のタブ' };
  }
  if (settings.excludePinned && tab.pinned) {
    return { shouldArchive: false, excludeReason: 'ピン留め' };
  }
  if (settings.excludeAudible && tab.audible) {
    return { shouldArchive: false, excludeReason: '音声再生中' };
  }
  if (settings.excludeFavorites && favoriteUrls.has(normalizeUrl(tab.url))) {
    return { shouldArchive: false, excludeReason: 'お気に入り' };
  }
  if (isDomainExcluded(tab.url, settings.excludedDomains)) {
    return { shouldArchive: false, excludeReason: '除外ドメイン' };
  }

  const lastActive = activity?.lastActiveAt ?? now;
  const thresholdMs = settings.staleThresholdMinutes * 60_000;
  if (now - lastActive < thresholdMs) {
    return { shouldArchive: false };
  }

  return { shouldArchive: true };
}

/**
 * 指定タブをアーカイブに保存して閉じる。
 */
export async function archiveTabNow(
  tabId: number,
  reason: 'auto' | 'manual'
): Promise<boolean> {
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return false;
  }

  if (!isTrackableUrl(tab.url)) {
    return false;
  }

  await addArchivedTab({
    url: tab.url,
    title: tab.title || tab.url,
    favIconUrl: tab.favIconUrl,
    archivedAt: Date.now(),
    reason,
  });
  await incrementDailyArchivedCount(1);

  try {
    await chrome.tabs.remove(tabId);
  } catch {
    // すでに閉じられている場合は無視
  }
  return true;
}

/**
 * 全タブを走査し、放置時間閾値を超えたタブを自動アーカイブして閉じる。
 */
export async function runAutoArchiveCheck(): Promise<number> {
  const [settings, activityMap, favorites, protectedTabs, protectedWindows, tabs] =
    await Promise.all([
      getSettings(),
      getTabActivityMap(),
      getFavorites(),
      getProtectedTabIds(),
      getProtectedWindowIds(),
      chrome.tabs.query({}),
    ]);

  if (!settings.autoArchiveEnabled) return 0;

  const favoriteUrls = new Set(favorites.map((f) => normalizeUrl(f.url)));
  const protectedTabIds = new Set(protectedTabs);
  const protectedWindowIds = new Set(protectedWindows);

  // ウィンドウごとの残存タブ数をカウントし、最後の1タブを保護する
  const windowTabCounts = new Map<number, number>();
  for (const tab of tabs) {
    if (tab.windowId !== undefined) {
      windowTabCounts.set(tab.windowId, (windowTabCounts.get(tab.windowId) ?? 0) + 1);
    }
  }

  const now = Date.now();
  let archivedCount = 0;

  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    const countInWin = tab.windowId !== undefined ? (windowTabCounts.get(tab.windowId) ?? 1) : 1;
    const decision = shouldArchiveTab(tab, activityMap[tab.id], settings, favoriteUrls, now, {
      protectedTabIds,
      protectedWindowIds,
      isLastTabInWindow: countInWin <= 1,
    });
    if (decision.shouldArchive) {
      const ok = await archiveTabNow(tab.id, 'auto');
      if (ok) {
        archivedCount += 1;
        if (tab.windowId !== undefined) {
          windowTabCounts.set(tab.windowId, Math.max(0, countInWin - 1));
        }
      }
    }
  }

  if (archivedCount > 0 && settings.notifyOnArchive) {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'HibiTab2 - 放置タブを整理しました',
      message: `${archivedCount} 件の放置タブをアーカイブして閉じました。`,
    });
  }

  return archivedCount;
}

let calendarScheduleCache:
  | { date: string; fetchedAt: number; targetTimeMs: number | null; offsetMinutes: number }
  | undefined;

/**
 * 自動 Google ドライブ同期時刻を過ぎていて未同期であれば、非対話モードで当日日報を保存する。
 */
export async function checkAndRunAutoDriveSync(): Promise<void> {
  const settings = await getSettings();
  if (!settings.autoSyncDriveEnabled) return;

  const now = new Date();
  const today = getLocalDateKey(now.getTime());

  let shouldRunNow = false;
  if (settings.useCalendarAutoSyncTime) {
    const nowMs = now.getTime();
    const cacheValid =
      calendarScheduleCache &&
      calendarScheduleCache.date === today &&
      calendarScheduleCache.offsetMinutes === settings.calendarOffsetMinutes &&
      nowMs - calendarScheduleCache.fetchedAt < 15 * 60_000;

    if (!cacheValid) {
      try {
        const schedule = await fetchTodayCalendarSyncTime(settings.calendarOffsetMinutes, false);
        calendarScheduleCache = {
          date: today,
          fetchedAt: nowMs,
          targetTimeMs: schedule?.targetTimeMs ?? null,
          offsetMinutes: settings.calendarOffsetMinutes,
        };
      } catch {
        calendarScheduleCache = {
          date: today,
          fetchedAt: nowMs,
          targetTimeMs: null,
          offsetMinutes: settings.calendarOffsetMinutes,
        };
      }
    }

    if (calendarScheduleCache?.targetTimeMs !== null && calendarScheduleCache?.targetTimeMs !== undefined) {
      shouldRunNow = nowMs >= calendarScheduleCache.targetTimeMs;
    }
  }

  if (!shouldRunNow && (!settings.useCalendarAutoSyncTime || calendarScheduleCache?.targetTimeMs === null)) {
    const [targetHourStr, targetMinStr] = (settings.autoSyncTime || '23:00').split(':');
    const targetHour = Number(targetHourStr);
    const targetMin = Number(targetMinStr);
    if (Number.isNaN(targetHour) || Number.isNaN(targetMin)) return;

    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    const targetMinutes = targetHour * 60 + targetMin;
    if (currentMinutes < targetMinutes) return;
    shouldRunNow = true;
  }

  if (!shouldRunNow) return;

  try {
    // 事前に全データを同期し、他 PC の閲覧履歴や既存の同期状態を取り込む
    if (settings.autoSyncAllDataToDrive) {
      await syncAllDataWithDrive(false).catch(() => undefined);
    }

    const [latestSettings, log, allArchived, deviceMeta] = await Promise.all([
      getSettings(),
      getDailyLog(today),
      getArchivedTabs(),
      getDeviceMeta(),
    ]);
    if (log.visits.length === 0 && log.archivedCount === 0) return;

    // すでに同期済みかつ最終訪問より後に同期されていればスキップ（他 PC による同期済みを含む）
    const latestVisitAt = log.visits.reduce((max, v) => Math.max(max, v.lastVisitedAt), 0);
    if (log.syncedToDriveAt && log.syncedToDriveAt >= latestVisitAt) {
      return;
    }

    const archivedForDay = allArchived.filter((a) => getLocalDateKey(a.archivedAt) === today);

    let updatedLog = log;
    if (latestSettings.ollamaModel.trim() && !log.note.trim()) {
      try {
        const generatedNote = await generateReflectionWithOllama(
          latestSettings.ollamaBaseUrl,
          latestSettings.ollamaModel,
          log,
          archivedForDay
        );
        updatedLog = { ...log, note: generatedNote };
        await saveDailyLog(updatedLog);
      } catch {
        // Ollama 未起動・エラー時も日報保存自体は続行する
      }
    }

    const md = generateDailyReportMarkdown(updatedLog, archivedForDay, {
      groupByDomain: latestSettings.reportGroupByDomain,
    });
    const safeDeviceName = deviceMeta.deviceName.trim().replace(/[\\/:*?"<>|]/g, '_');
    const fileNameOverride =
      latestSettings.reportSeparateByDevice && safeDeviceName
        ? `${today}_${safeDeviceName}.md`
        : undefined;

    const result = await uploadDailyReportToDrive(
      today,
      md,
      latestSettings.driveFolderName,
      false,
      fileNameOverride
    );
    await saveDailyLog({
      ...updatedLog,
      syncedToDriveAt: result.syncedAt,
      driveFileId: result.fileId,
      driveWebViewLink: result.webViewLink,
    });

    if (latestSettings.autoSyncAllDataToDrive) {
      await syncAllDataWithDrive(false).catch(() => undefined);
    }
  } catch {
    // バックグラウンド自動同期の失敗はサイレントに無視（次回アラームで再試行）
  }
}
