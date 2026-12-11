import { isDriveSyncInProgress, syncAllDataWithDrive } from '../services/driveSync';
import { fetchTodayCalendarSyncTime } from '../services/googleCalendar';
import { checkDriveConnection, uploadDailyReportToDrive } from '../services/googleDrive';
import { fetchOllamaModels, generateReflectionWithOllama } from '../services/ollama';
import {
  getArchivedTabs,
  getDailyLog,
  getDeviceMeta,
  getFavorites,
  getProtectedTabIds,
  getProtectedWindowIds,
  getSettings,
  getTabActivityMap,
  removeProtectedTabId,
  removeProtectedWindowId,
  saveDailyLog,
  toggleProtectedTabId,
  toggleProtectedWindowId,
} from '../storage/storage';
import type {
  BackgroundMessage,
  BackgroundResponse,
  OpenTabWithActivity,
} from '../types';
import { getLocalDateKey } from '../utils/date';
import { generateDailyReportMarkdown } from '../utils/markdown';
import { isTrackableUrl, normalizeUrl } from '../utils/url';
import {
  archiveTabNow,
  checkAndRunAutoDriveSync,
  runAutoArchiveCheck,
  shouldArchiveTab,
} from './autoArchiver';
import {
  markTabActive,
  recordTabVisit,
  removeTabActivity,
  syncOpenTabs,
} from './tabTracker';

const ALARM_NAME = 'hibitab-tick';
const SYNC_ALARM_NAME = 'hibitab-drive-sync';

function ensureAlarm(): void {
  chrome.alarms.get(ALARM_NAME, (existing) => {
    if (!existing) {
      chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
    }
  });
  void getSettings().then((s) => ensureSyncAlarm(s.autoSyncIntervalMinutes));
}

function ensureSyncAlarm(intervalMinutes: number): void {
  const period = Math.max(1, intervalMinutes || 5);
  chrome.alarms.create(SYNC_ALARM_NAME, { periodInMinutes: period });
}

async function runBackgroundFullSyncIfEnabled(): Promise<void> {
  try {
    const settings = await getSettings();
    if (!settings.autoSyncAllDataToDrive) return;
    const connected = await checkDriveConnection();
    if (!connected) return;
    await syncAllDataWithDrive(false);
  } catch {
    // バックグラウンド同期失敗はサイレントに次回へ委ねる
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void syncOpenTabs();
  ensureAlarm();
});

chrome.runtime.onStartup.addListener(() => {
  void syncOpenTabs();
  ensureAlarm();
  void runBackgroundFullSyncIfEnabled();
});

chrome.tabs.onCreated.addListener((tab) => {
  if (tab.id !== undefined) {
    void markTabActive(tab.id);
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void markTabActive(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url) {
    void markTabActive(tabId);
    void recordTabVisit(tab);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void removeTabActivity(tabId);
  void removeProtectedTabId(tabId);
});

chrome.windows.onRemoved.addListener((windowId) => {
  void removeProtectedWindowId(windowId);
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  chrome.tabs.query({ active: true, windowId }, (tabs) => {
    const activeTab = tabs[0];
    if (activeTab?.id !== undefined) {
      void markTabActive(activeTab.id);
    }
  });
});

let syncDebounceTimer: ReturnType<typeof setTimeout> | undefined;

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if ('hibitab_settings' in changes) {
    const nextSettings = changes.hibitab_settings.newValue as { autoSyncIntervalMinutes?: number } | undefined;
    if (nextSettings?.autoSyncIntervalMinutes !== undefined) {
      ensureSyncAlarm(nextSettings.autoSyncIntervalMinutes);
    }
  }
  if (isDriveSyncInProgress()) return;
  const watchKeys = ['hibitab_settings', 'hibitab_favorites', 'hibitab_archived_tabs'];
  if (!watchKeys.some((k) => k in changes)) return;

  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(() => {
    void runBackgroundFullSyncIfEnabled();
  }, 3000);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    void runAutoArchiveCheck();
    void checkAndRunAutoDriveSync();
  } else if (alarm.name === SYNC_ALARM_NAME) {
    void runBackgroundFullSyncIfEnabled();
  }
});

chrome.runtime.onMessage.addListener(
  (
    message: BackgroundMessage,
    _sender,
    sendResponse: (res: BackgroundResponse) => void
  ) => {
    void handleMessage(message)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : '不明なエラーが発生しました';
        sendResponse({ ok: false, error: msg });
      });
    return true;
  }
);

async function handleMessage(message: BackgroundMessage): Promise<unknown> {
  switch (message.type) {
    case 'ARCHIVE_TAB':
      return archiveTabNow(message.tabId, 'manual');

    case 'ARCHIVE_STALE_NOW':
      return runAutoArchiveCheck();

    case 'RESET_TAB_TIMER':
      await markTabActive(message.tabId);
      return true;

    case 'TOGGLE_PROTECT_TAB':
      return toggleProtectedTabId(message.tabId);

    case 'TOGGLE_PROTECT_WINDOW':
      return toggleProtectedWindowId(message.windowId);

    case 'SYNC_ALL_DRIVE':
      return syncAllDataWithDrive(message.interactive ?? true, {
        adoptDeviceId: message.adoptDeviceId,
        deviceName: message.deviceName,
      });

    case 'FOCUS_TAB':
      await chrome.windows.update(message.windowId, { focused: true });
      await chrome.tabs.update(message.tabId, { active: true });
      return true;

    case 'FETCH_OLLAMA_MODELS': {
      const settings = await getSettings();
      return fetchOllamaModels(message.baseUrl ?? settings.ollamaBaseUrl);
    }

    case 'GENERATE_OLLAMA_REFLECTION': {
      const [settings, log, allArchived] = await Promise.all([
        getSettings(),
        getDailyLog(message.date),
        getArchivedTabs(),
      ]);
      const archivedForDay = allArchived.filter(
        (a) => getLocalDateKey(a.archivedAt) === message.date
      );
      const generatedNote = await generateReflectionWithOllama(
        settings.ollamaBaseUrl,
        settings.ollamaModel,
        log,
        archivedForDay
      );
      const updated = { ...log, note: generatedNote };
      await saveDailyLog(updated);
      return updated;
    }

    case 'RUN_AUTO_REPORT_NOW': {
      const today = getLocalDateKey();
      const preSettings = await getSettings();
      if (preSettings.autoSyncAllDataToDrive) {
        await syncAllDataWithDrive(false).catch(() => undefined);
      }
      const [settings, log, allArchived, deviceMeta] = await Promise.all([
        getSettings(),
        getDailyLog(today),
        getArchivedTabs(),
        getDeviceMeta(),
      ]);
      if (!settings.ollamaModel.trim()) {
        throw new Error(
          'Ollama のモデルが未選択です。下の Ollama 設定から「モデル取得」してモデルを選択してください。'
        );
      }
      const archivedForDay = allArchived.filter((a) => getLocalDateKey(a.archivedAt) === today);

      const generatedNote = await generateReflectionWithOllama(
        settings.ollamaBaseUrl,
        settings.ollamaModel,
        log,
        archivedForDay
      );
      const updatedLog = { ...log, note: generatedNote };
      await saveDailyLog(updatedLog);

      const md = generateDailyReportMarkdown(updatedLog, archivedForDay, {
        groupByDomain: settings.reportGroupByDomain,
      });
      const safeDeviceName = deviceMeta.deviceName.trim().replace(/[\\/:*?"<>|]/g, '_');
      const fileNameOverride =
        settings.reportSeparateByDevice && safeDeviceName
          ? `${today}_${safeDeviceName}.md`
          : undefined;
      const result = await uploadDailyReportToDrive(
        today,
        md,
        settings.driveFolderName,
        true,
        fileNameOverride
      );
      const finalLog = {
        ...updatedLog,
        syncedToDriveAt: result.syncedAt,
        driveFileId: result.fileId,
        driveWebViewLink: result.webViewLink,
      };
      await saveDailyLog(finalLog);

      if (settings.autoSyncAllDataToDrive) {
        await syncAllDataWithDrive(false).catch(() => undefined);
      }
      return finalLog;
    }

    case 'GET_CALENDAR_SYNC_TIME': {
      const settings = await getSettings();
      return fetchTodayCalendarSyncTime(
        settings.calendarOffsetMinutes,
        message.interactive ?? true
      );
    }

    case 'SYNC_DAILY_REPORT': {
      const preSettings = await getSettings();
      if (preSettings.autoSyncAllDataToDrive) {
        await syncAllDataWithDrive(false).catch(() => undefined);
      }
      const [settings, log, allArchived, deviceMeta] = await Promise.all([
        getSettings(),
        getDailyLog(message.date),
        getArchivedTabs(),
        getDeviceMeta(),
      ]);
      const archivedForDay = allArchived.filter(
        (a) => getLocalDateKey(a.archivedAt) === message.date
      );
      const md = generateDailyReportMarkdown(log, archivedForDay, {
        groupByDomain: settings.reportGroupByDomain,
      });
      const safeDeviceName = deviceMeta.deviceName.trim().replace(/[\\/:*?"<>|]/g, '_');
      const fileNameOverride =
        settings.reportSeparateByDevice && safeDeviceName
          ? `${message.date}_${safeDeviceName}.md`
          : undefined;
      const result = await uploadDailyReportToDrive(
        message.date,
        md,
        settings.driveFolderName,
        message.interactive ?? true,
        fileNameOverride
      );
      const updated = {
        ...log,
        syncedToDriveAt: result.syncedAt,
        driveFileId: result.fileId,
        driveWebViewLink: result.webViewLink,
      };
      await saveDailyLog(updated);
      if (settings.autoSyncAllDataToDrive) {
        await syncAllDataWithDrive(false).catch(() => undefined);
      }
      return updated;
    }

    case 'GET_OPEN_TABS_WITH_ACTIVITY': {
      const [tabs, activityMap, settings, favorites, protectedTabs, protectedWindows, currentWin] =
        await Promise.all([
          chrome.tabs.query({}),
          getTabActivityMap(),
          getSettings(),
          getFavorites(),
          getProtectedTabIds(),
          getProtectedWindowIds(),
          chrome.windows.getCurrent().catch(() => undefined),
        ]);
      const favoriteUrls = new Set(favorites.map((f) => normalizeUrl(f.url)));
      const protectedTabSet = new Set(protectedTabs);
      const protectedWindowSet = new Set(protectedWindows);
      const windowTabCounts = new Map<number, number>();
      for (const t of tabs) {
        if (t.windowId !== undefined) {
          windowTabCounts.set(t.windowId, (windowTabCounts.get(t.windowId) ?? 0) + 1);
        }
      }
      const now = Date.now();

      const result: OpenTabWithActivity[] = tabs
        .filter((t) => t.id !== undefined && isTrackableUrl(t.url))
        .map((t) => {
          const tabId = t.id as number;
          const act = activityMap[tabId];
          const isLastInWindow = (windowTabCounts.get(t.windowId) ?? 1) <= 1;
          const decision = shouldArchiveTab(t, act, settings, favoriteUrls, now, {
            protectedTabIds: protectedTabSet,
            protectedWindowIds: protectedWindowSet,
            isLastTabInWindow: isLastInWindow,
          });
          return {
            tabId,
            windowId: t.windowId,
            index: t.index,
            url: t.url || '',
            title: t.title || t.url || '',
            favIconUrl: t.favIconUrl,
            active: Boolean(t.active),
            pinned: Boolean(t.pinned),
            audible: Boolean(t.audible),
            lastActiveAt: act?.lastActiveAt ?? now,
            isExcluded: Boolean(decision.excludeReason),
            excludeReason: decision.excludeReason,
            isProtectedTab: protectedTabSet.has(tabId),
            isProtectedWindow: protectedWindowSet.has(t.windowId),
            isCurrentWindow: currentWin?.id === t.windowId,
          };
        });

      return result;
    }
  }
}
