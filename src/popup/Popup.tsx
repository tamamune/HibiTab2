import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Copy,
  Crown,
  Download,
  ExternalLink,
  EyeOff,
  FileText,
  Flame,
  FolderArchive,
  GripVertical,
  Laptop,
  RefreshCw,
  RotateCcw,
  Settings,
  Shield,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { DeviceNameModal, type ExistingDeviceOption } from '../components/DeviceNameModal';
import { EmptyState } from '../components/EmptyState';
import { StatusBadge } from '../components/StatusBadge';
import { TabFavicon } from '../components/TabFavicon';
import { downloadMarkdownLocally } from '../services/googleDrive';
import {
  DEFAULT_SETTINGS,
  getArchivedTabs,
  getDailyLogs,
  getDeviceMeta,
  getDeviceTabs,
  getFavorites,
  getFrequentSites,
  getSettings,
  hideFrequentSite,
  removeArchivedTab,
  removeFavorite,
  reorderFavorites,
  saveDailyLog,
  saveSettings,
  toggleFavorite,
} from '../storage/storage';
import type {
  ArchivedTab,
  BackgroundMessage,
  BackgroundResponse,
  DailyLog,
  DeviceTabSnapshot,
  ExtensionSettings,
  FavoriteItem,
  FrequentSite,
  OpenTabWithActivity,
  SyncAllResult,
} from '../types';
import {
  formatRelativeDuration,
  formatRemainingTime,
  formatTime,
  getLocalDateKey,
} from '../utils/date';
import { generateDailyReportMarkdown } from '../utils/markdown';
import { extractDomain, isDomainExcluded, normalizeUrl } from '../utils/url';
import { SettingsPanel } from './SettingsPanel';

type PopupTab = 'open' | 'favorites' | 'frequent' | 'archive' | 'report' | 'settings';
type OpenSortMode = 'window' | 'stale';

function sendBgMessage<T = unknown>(msg: BackgroundMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res: BackgroundResponse<T>) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!res?.ok) {
        reject(new Error(res?.error || '処理に失敗しました'));
        return;
      }
      resolve(res.data as T);
    });
  });
}

export function Popup() {
  const [activeTab, setActiveTab] = useState<PopupTab>('open');
  const [openSortMode, setOpenSortMode] = useState<OpenSortMode>('window');
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [openTabs, setOpenTabs] = useState<OpenTabWithActivity[]>([]);
  const [archivedTabs, setArchivedTabs] = useState<ArchivedTab[]>([]);
  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);
  const [frequentSites, setFrequentSites] = useState<FrequentSite[]>([]);
  const [dailyLogs, setDailyLogs] = useState<Record<string, DailyLog>>({});
  const [selectedReportDate, setSelectedReportDate] = useState<string>(() => getLocalDateKey());
  const [noteDraft, setNoteDraft] = useState('');
  const [search, setSearch] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [generatingReflection, setGeneratingReflection] = useState(false);
  const [fullSyncing, setFullSyncing] = useState(false);
  const [localDeviceId, setLocalDeviceId] = useState('');
  const [localDeviceName, setLocalDeviceName] = useState('');
  const [otherDevices, setOtherDevices] = useState<DeviceTabSnapshot[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('local');
  const [vipArchiveOpen, setVipArchiveOpen] = useState(false);
  const [draggingFavId, setDraggingFavId] = useState<string | null>(null);
  const [deviceModalOptions, setDeviceModalOptions] = useState<ExistingDeviceOption[] | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  }, []);

  const loadAll = useCallback(async () => {
    const [s, archived, favs, freq, logs, tabs, meta, devTabs] = await Promise.all([
      getSettings(),
      getArchivedTabs(),
      getFavorites(),
      getFrequentSites(),
      getDailyLogs(),
      sendBgMessage<OpenTabWithActivity[]>({ type: 'GET_OPEN_TABS_WITH_ACTIVITY' }).catch(
        () => [] as OpenTabWithActivity[]
      ),
      getDeviceMeta(),
      getDeviceTabs(),
    ]);
    setSettings(s);
    setArchivedTabs(archived);
    setFavorites(favs);
    setFrequentSites(freq);
    setDailyLogs(logs);
    setOpenTabs(tabs);
    setLocalDeviceId(meta.deviceId);
    setLocalDeviceName(meta.deviceName);
    setOtherDevices(
      Object.values(devTabs)
        .filter((d) => d.deviceId !== meta.deviceId && d.tabs.length > 0)
        .sort((a, b) => b.updatedAt - a.updatedAt)
    );

    if (s.theme === 'dark' || s.theme === 'light') {
      document.documentElement.setAttribute('data-theme', s.theme);
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    setVipArchiveOpen(false);
  }, [activeTab]);

  const favoriteUrlSet = useMemo(
    () => new Set(favorites.map((f) => normalizeUrl(f.url))),
    [favorites]
  );

  const handleToggleAutoArchive = async () => {
    const next = await saveSettings({ autoArchiveEnabled: !settings.autoArchiveEnabled });
    setSettings(next);
    showToast(next.autoArchiveEnabled ? '自動アーカイブを ON にしました' : '自動アーカイブを OFF にしました');
  };

  const handleArchiveStaleNow = async () => {
    const count = await sendBgMessage<number>({ type: 'ARCHIVE_STALE_NOW' });
    await loadAll();
    showToast(count > 0 ? `${count} 件の放置タブをアーカイブしました` : '放置タブはありませんでした');
  };

  const handleArchiveTab = async (tabId: number) => {
    await sendBgMessage({ type: 'ARCHIVE_TAB', tabId });
    await loadAll();
    showToast('タブをアーカイブしました');
  };

  const handleResetTimer = async (tabId: number) => {
    await sendBgMessage({ type: 'RESET_TAB_TIMER', tabId });
    await loadAll();
    showToast('放置タイマーをリセットしました');
  };

  const handleToggleProtectTab = async (tabId: number) => {
    const protectedNow = await sendBgMessage<boolean>({ type: 'TOGGLE_PROTECT_TAB', tabId });
    await loadAll();
    showToast(protectedNow ? 'このタブを閉じないように保護しました' : 'タブの保護を解除しました');
  };

  const handleToggleProtectWindow = async (windowId: number) => {
    const protectedNow = await sendBgMessage<boolean>({
      type: 'TOGGLE_PROTECT_WINDOW',
      windowId,
    });
    await loadAll();
    showToast(
      protectedNow ? 'このウィンドウを閉じないように保護しました' : 'ウィンドウの保護を解除しました'
    );
  };

  const handleFullSyncDrive = async (extra?: { adoptDeviceId?: string; deviceName?: string }) => {
    setFullSyncing(true);
    try {
      const res = await sendBgMessage<SyncAllResult>({
        type: 'SYNC_ALL_DRIVE',
        interactive: true,
        ...extra,
      });
      if (res.status === 'NEED_DEVICE_NAME') {
        setDeviceModalOptions(res.existingDevices);
        return;
      }
      setDeviceModalOptions(null);
      await loadAll();
      showToast('Google ドライブと全データを同期しました');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '同期に失敗しました');
    } finally {
      setFullSyncing(false);
    }
  };

  const handleToggleFavForTab = async (tab: { url: string; title: string; favIconUrl?: string }) => {
    const res = await toggleFavorite(tab);
    setFavorites(res.favorites);
    showToast(res.added ? 'お気に入りに追加しました' : 'お気に入りから削除しました');
  };

  const handleRestoreArchived = async (item: ArchivedTab) => {
    await chrome.tabs.create({ url: item.url, active: true });
    await removeArchivedTab(item.id);
    await loadAll();
  };

  const handleDeleteArchived = async (id: string) => {
    await removeArchivedTab(id);
    await loadAll();
  };

  const handleOpenFavorite = async (url: string) => {
    await chrome.tabs.create({ url, active: true });
  };

  const handleRemoveFavorite = async (id: string) => {
    const next = await removeFavorite(id);
    setFavorites(next);
    showToast('お気に入りを解除しました');
  };

  const handleDropFavorite = async (targetId: string) => {
    if (!draggingFavId || draggingFavId === targetId) {
      setDraggingFavId(null);
      return;
    }
    const ids = favorites.map((f) => f.id);
    const fromIdx = ids.indexOf(draggingFavId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) {
      setDraggingFavId(null);
      return;
    }
    ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, draggingFavId);
    setDraggingFavId(null);
    const next = await reorderFavorites(ids);
    setFavorites(next);
  };

  const todayKey = getLocalDateKey();
  const todayLog: DailyLog = dailyLogs[todayKey] ?? {
    date: todayKey,
    visits: [],
    archivedCount: 0,
    note: '',
  };

  const reportDates = useMemo(() => {
    const keys = new Set<string>([todayKey, ...Object.keys(dailyLogs)]);
    for (const a of archivedTabs) {
      keys.add(getLocalDateKey(a.archivedAt));
    }
    return Array.from(keys).sort((a, b) => b.localeCompare(a));
  }, [dailyLogs, archivedTabs, todayKey]);

  const selectedLog: DailyLog = dailyLogs[selectedReportDate] ?? {
    date: selectedReportDate,
    visits: [],
    archivedCount: 0,
    note: '',
  };

  useEffect(() => {
    setNoteDraft(selectedLog.note);
  }, [selectedReportDate, selectedLog.note]);

  const selectedDayArchived = useMemo(
    () => archivedTabs.filter((a) => getLocalDateKey(a.archivedAt) === selectedReportDate),
    [archivedTabs, selectedReportDate]
  );

  const selectedMarkdown = useMemo(
    () =>
      generateDailyReportMarkdown({ ...selectedLog, note: noteDraft }, selectedDayArchived, {
        groupByDomain: settings.reportGroupByDomain,
      }),
    [selectedLog, noteDraft, selectedDayArchived, settings.reportGroupByDomain]
  );

  const handleSyncDrive = async () => {
    setSyncing(true);
    try {
      if (noteDraft !== selectedLog.note) {
        await saveDailyLog({ ...selectedLog, note: noteDraft });
      }
      const updated = await sendBgMessage<DailyLog>({
        type: 'SYNC_DAILY_REPORT',
        date: selectedReportDate,
        interactive: true,
      });
      setDailyLogs((prev) => ({ ...prev, [selectedReportDate]: updated }));
      showToast('Google ドライブに日報を保存しました');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Google ドライブ保存に失敗しました');
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyMarkdown = async () => {
    await navigator.clipboard.writeText(selectedMarkdown);
    showToast('Markdown をコピーしました');
  };

  const handleGenerateReflection = async () => {
    setGeneratingReflection(true);
    try {
      const updated = await sendBgMessage<DailyLog>({
        type: 'GENERATE_OLLAMA_REFLECTION',
        date: selectedReportDate,
      });
      setDailyLogs((prev) => ({ ...prev, [selectedReportDate]: updated }));
      setNoteDraft(updated.note);
      showToast('Ollama で振り返りメモを作成しました');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '振り返りメモの作成に失敗しました');
    } finally {
      setGeneratingReflection(false);
    }
  };

  const matchesDevice = useCallback(
    (itemDeviceId?: string) => {
      if (selectedDeviceId === 'all') return true;
      if (selectedDeviceId === 'local') {
        return !itemDeviceId || itemDeviceId === localDeviceId;
      }
      return itemDeviceId === selectedDeviceId;
    },
    [selectedDeviceId, localDeviceId]
  );

  const filteredOpenTabs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? openTabs.filter(
          (t) => t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q)
        )
      : openTabs;
    if (openSortMode === 'stale') {
      return [...list].sort((a, b) => a.lastActiveAt - b.lastActiveAt);
    }
    return [...list].sort((a, b) => a.index - b.index);
  }, [openTabs, search, openSortMode]);

  const windowGroups = useMemo(() => {
    const map = new Map<number, OpenTabWithActivity[]>();
    for (const tab of filteredOpenTabs) {
      const list = map.get(tab.windowId) ?? [];
      list.push(tab);
      map.set(tab.windowId, list);
    }
    return Array.from(map.entries()).sort((a, b) => {
      const aCur = a[1][0]?.isCurrentWindow ? 0 : 1;
      const bCur = b[1][0]?.isCurrentWindow ? 0 : 1;
      return aCur - bCur;
    });
  }, [filteredOpenTabs]);

  const filteredArchived = useMemo(() => {
    const q = search.trim().toLowerCase();
    return archivedTabs.filter((a) => {
      if (!matchesDevice(a.deviceId)) return false;
      if (!q) return true;
      return a.title.toLowerCase().includes(q) || a.url.toLowerCase().includes(q);
    });
  }, [archivedTabs, search, matchesDevice]);

  const { vipArchived, normalArchived } = useMemo(() => {
    const vip: ArchivedTab[] = [];
    const normal: ArchivedTab[] = [];
    for (const item of filteredArchived) {
      if (isDomainExcluded(item.url, settings.vipDomains)) {
        vip.push(item);
      } else {
        normal.push(item);
      }
    }
    return { vipArchived: vip, normalArchived: normal };
  }, [filteredArchived, settings.vipDomains]);

  const archivedDateGroups = useMemo(() => {
    const map = new Map<string, ArchivedTab[]>();
    for (const item of normalArchived.slice(0, 100)) {
      const dateKey = getLocalDateKey(item.archivedAt);
      const list = map.get(dateKey) ?? [];
      list.push(item);
      map.set(dateKey, list);
    }
    return Array.from(map.entries());
  }, [normalArchived]);

  const filteredFavorites = useMemo(() => {
    const q = search.trim().toLowerCase();
    return favorites.filter((f) => {
      if (!matchesDevice(f.deviceId)) return false;
      if (!q) return true;
      return f.title.toLowerCase().includes(q) || f.url.toLowerCase().includes(q);
    });
  }, [favorites, search, matchesDevice]);

  const filteredFrequent = useMemo(() => {
    const q = search.trim().toLowerCase();
    return frequentSites
      .filter((s) => !s.hidden && matchesDevice(s.deviceId))
      .filter(
        (s) =>
          !q ||
          s.title.toLowerCase().includes(q) ||
          s.url.toLowerCase().includes(q) ||
          s.domain.toLowerCase().includes(q)
      );
  }, [frequentSites, search, matchesDevice]);

  const effectiveOpenDeviceId =
    selectedDeviceId === 'all' ? 'local' : selectedDeviceId;

  const selectedRemoteDevice = useMemo(
    () => otherDevices.find((d) => d.deviceId === effectiveOpenDeviceId),
    [otherDevices, effectiveOpenDeviceId]
  );

  const selectedRemoteWindowGroups = useMemo(() => {
    if (!selectedRemoteDevice) return [];
    const q = search.trim().toLowerCase();
    const list = q
      ? selectedRemoteDevice.tabs.filter(
          (t) => t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q)
        )
      : selectedRemoteDevice.tabs;
    const map = new Map<number, typeof list>();
    for (const t of list) {
      const arr = map.get(t.windowId) ?? [];
      arr.push(t);
      map.set(t.windowId, arr);
    }
    return Array.from(map.entries());
  }, [selectedRemoteDevice, search]);

  const now = Date.now();
  const thresholdMs = settings.staleThresholdMinutes * 60_000;
  const showDeviceBar =
    activeTab === 'open' ||
    activeTab === 'favorites' ||
    activeTab === 'frequent' ||
    activeTab === 'archive';

  return (
    <div className="popup-root">
      <header className="popup-header">
        <div className="popup-brand">
          <div className="popup-brand-logo">h</div>
          <span>HibiTab2</span>
        </div>
        <input
          className="popup-header-search"
          type="search"
          placeholder="タイトルや URL で検索..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="popup-header-actions">
          <button
            className="btn-icon"
            title="Google ドライブと全データ同期"
            onClick={() => void handleFullSyncDrive()}
            disabled={fullSyncing}
          >
            <RefreshCw size={15} className={fullSyncing ? 'spin' : ''} />
          </button>
        </div>
      </header>

      <div className="popup-status-bar">
        <button
          onClick={() => void handleToggleAutoArchive()}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: settings.autoArchiveEnabled ? 'var(--success)' : 'var(--text-muted)',
            }}
          />
          自動整理: {settings.autoArchiveEnabled ? `ON (${settings.staleThresholdMinutes}分)` : 'OFF'}
        </button>
        <span>
          今日: 閲覧 {todayLog.visits.length} / 整理 {todayLog.archivedCount}
        </span>
      </div>

      <nav className="popup-tabs">
        <button
          className={`popup-tab-btn ${activeTab === 'open' ? 'active' : ''}`}
          onClick={() => setActiveTab('open')}
        >
          <Sparkles size={13} />
          <span>開いている</span>
        </button>
        <button
          className={`popup-tab-btn ${activeTab === 'favorites' ? 'active' : ''}`}
          onClick={() => setActiveTab('favorites')}
        >
          <Star size={13} />
          <span>お気に入り</span>
        </button>
        <button
          className={`popup-tab-btn ${activeTab === 'frequent' ? 'active' : ''}`}
          onClick={() => setActiveTab('frequent')}
        >
          <Flame size={13} />
          <span>よく見る</span>
        </button>
        <button
          className={`popup-tab-btn ${activeTab === 'archive' ? 'active' : ''}`}
          onClick={() => setActiveTab('archive')}
        >
          <Archive size={13} />
          <span>アーカイブ</span>
        </button>
        <button
          className={`popup-tab-btn ${activeTab === 'report' ? 'active' : ''}`}
          onClick={() => setActiveTab('report')}
        >
          <FileText size={13} />
          <span>日報</span>
        </button>
        <button
          className={`popup-tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
          onClick={() => setActiveTab('settings')}
        >
          <Settings size={13} />
          <span>設定</span>
        </button>
      </nav>

      <main className="popup-content">
        {showDeviceBar && (
          <div className="popup-toolbar">
            {activeTab === 'open' && effectiveOpenDeviceId === 'local' && (
              <>
                <select
                  value={openSortMode}
                  onChange={(e) => setOpenSortMode(e.target.value as OpenSortMode)}
                  style={{ fontSize: 12, padding: '5px 8px' }}
                  title="並び順を切り替え"
                >
                  <option value="window">ウィンドウ順</option>
                  <option value="stale">放置が長い順</option>
                </select>
                <button
                  className="btn btn-primary"
                  style={{ padding: '6px 10px' }}
                  onClick={() => void handleArchiveStaleNow()}
                  title="放置閾値を超えたタブを今すぐ整理"
                >
                  <FolderArchive size={13} />
                  一括整理
                </button>
              </>
            )}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                marginLeft: 'auto',
                width: 185,
                maxWidth: 185,
              }}
            >
              <Laptop size={14} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
              <select
                value={activeTab === 'open' ? effectiveOpenDeviceId : selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                style={{ flex: 1, minWidth: 0, fontSize: 12, padding: '5px 8px' }}
                title="表示する PC を切り替え"
              >
                {activeTab !== 'open' && <option value="all">すべての PC</option>}
                <option value="local">
                  {localDeviceName ? `${localDeviceName}（この PC）` : 'この PC'}
                  {activeTab === 'open' ? ` (${openTabs.length})` : ''}
                </option>
                {otherDevices.length === 0 ? (
                  <option value="__none__" disabled>
                    他の PC はまだ同期されていません
                  </option>
                ) : (
                  otherDevices.map((dev) => (
                    <option key={dev.deviceId} value={dev.deviceId}>
                      {dev.deviceName}
                      {activeTab === 'open' ? ` (${dev.tabs.length})` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>
        )}

        {activeTab === 'open' && (
          <>

            {effectiveOpenDeviceId !== 'local' && selectedRemoteDevice ? (
              selectedRemoteWindowGroups.length === 0 ? (
                <EmptyState icon={<Laptop size={28} />} title="該当するタブがありません" />
              ) : (
                selectedRemoteWindowGroups.map(([winId, winTabs], winIdx) => (
                  <div key={winId} className="popup-window-group">
                    <div className="popup-window-header">
                      <span>ウィンドウ {winIdx + 1} ({winTabs.length})</span>
                    </div>
                    {winTabs.map((t, idx) => (
                      <div key={`${t.url}-${idx}`} className="card tab-row">
                        <div className="tab-row-main">
                          <TabFavicon src={t.favIconUrl} />
                          <div
                            className="tab-row-info"
                            style={{ cursor: 'pointer' }}
                            onClick={() => void chrome.tabs.create({ url: t.url, active: true })}
                          >
                            <div className="tab-row-title">{t.title}</div>
                            <div className="tab-row-meta">
                              <span>{extractDomain(t.url)}</span>
                            </div>
                          </div>
                          <button
                            className="btn-icon"
                            title="このPCで開く"
                            onClick={() => void chrome.tabs.create({ url: t.url, active: true })}
                          >
                            <ExternalLink size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ))
              )
            ) : filteredOpenTabs.length === 0 ? (
              <EmptyState
                icon={<Sparkles size={28} />}
                title="対象タブがありません"
                description="開いている通常ページがここに表示されます。"
              />
            ) : openSortMode === 'stale' ? (
              filteredOpenTabs.map((tab) => {
                const elapsed = Math.max(0, now - tab.lastActiveAt);
                const remaining = thresholdMs - elapsed;
                const progress = Math.min(100, Math.round((elapsed / thresholdMs) * 100));
                const isFav = favoriteUrlSet.has(normalizeUrl(tab.url));

                return (
                  <div key={tab.tabId} className="card tab-row">
                    <div className="tab-row-main">
                      <TabFavicon src={tab.favIconUrl} />
                      <div
                        className="tab-row-info"
                        style={{ cursor: 'pointer' }}
                        onClick={() =>
                          void sendBgMessage({
                            type: 'FOCUS_TAB',
                            tabId: tab.tabId,
                            windowId: tab.windowId,
                          })
                        }
                      >
                        <div className="tab-row-title">{tab.title}</div>
                        <div className="tab-row-meta">
                          <span>{extractDomain(tab.url)}</span>
                          {tab.isExcluded ? (
                            tab.excludeReason !== 'お気に入り' &&
                            tab.excludeReason !== 'アクティブ' && (
                              <>
                                <span>•</span>
                                <StatusBadge
                                  variant={
                                    tab.isProtectedTab || tab.isProtectedWindow
                                      ? 'accent'
                                      : 'muted'
                                  }
                                  label={tab.excludeReason || '除外'}
                                />
                              </>
                            )
                          ) : (
                            <>
                              <span>•</span>
                              <span>
                                {formatRelativeDuration(elapsed)} ({formatRemainingTime(remaining)})
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="tab-row-actions">
                        <button
                          className="btn-icon"
                          title={tab.isProtectedTab ? '保護を解除' : 'このタブを閉じない'}
                          onClick={() => void handleToggleProtectTab(tab.tabId)}
                        >
                          <Shield
                            size={13}
                            fill={tab.isProtectedTab ? 'var(--accent)' : 'none'}
                            color={tab.isProtectedTab ? 'var(--accent)' : 'currentColor'}
                          />
                        </button>
                        <button
                          className="btn-icon"
                          title="お気に入り"
                          onClick={() => void handleToggleFavForTab(tab)}
                        >
                          <Star
                            size={13}
                            fill={isFav ? '#f59e0b' : 'none'}
                            color={isFav ? '#f59e0b' : 'currentColor'}
                          />
                        </button>
                        <button
                          className="btn-icon"
                          title="タイマーリセット"
                          onClick={() => void handleResetTimer(tab.tabId)}
                        >
                          <RotateCcw size={13} />
                        </button>
                        <button
                          className="btn-icon"
                          title="今すぐアーカイブして閉じる"
                          onClick={() => void handleArchiveTab(tab.tabId)}
                        >
                          <Archive size={13} />
                        </button>
                      </div>
                    </div>
                    {!tab.isExcluded && settings.autoArchiveEnabled && (
                      <div className="progress-track">
                        <div
                          className={`progress-fill ${progress >= 80 ? 'warning' : ''}`}
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })
            ) : (
              windowGroups.map(([winId, winTabs], winIdx) => {
                const isCur = winTabs[0]?.isCurrentWindow;
                const isWinProtected = winTabs[0]?.isProtectedWindow;
                return (
                  <div key={winId} className="popup-window-group">
                    <div className="popup-window-header">
                      <span>
                        {isCur ? '現在のウィンドウ' : `ウィンドウ ${winIdx + 1}`} ({winTabs.length})
                      </span>
                      <button
                        className={`window-protect-btn ${isWinProtected ? 'protected' : ''}`}
                        onClick={() => void handleToggleProtectWindow(winId)}
                        title="このウィンドウのタブを自動で閉じない"
                      >
                        <Shield size={11} fill={isWinProtected ? 'currentColor' : 'none'} />
                        <span>{isWinProtected ? '保護中' : '閉じない'}</span>
                      </button>
                    </div>
                    {winTabs.map((tab) => {
                      const elapsed = Math.max(0, now - tab.lastActiveAt);
                      const remaining = thresholdMs - elapsed;
                      const progress = Math.min(100, Math.round((elapsed / thresholdMs) * 100));
                      const isFav = favoriteUrlSet.has(normalizeUrl(tab.url));

                      return (
                        <div key={tab.tabId} className="card tab-row">
                          <div className="tab-row-main">
                            <TabFavicon src={tab.favIconUrl} />
                            <div
                              className="tab-row-info"
                              style={{ cursor: 'pointer' }}
                              onClick={() =>
                                void sendBgMessage({
                                  type: 'FOCUS_TAB',
                                  tabId: tab.tabId,
                                  windowId: tab.windowId,
                                })
                              }
                            >
                              <div className="tab-row-title">{tab.title}</div>
                              <div className="tab-row-meta">
                                <span>{extractDomain(tab.url)}</span>
                                {tab.isExcluded ? (
                                  tab.excludeReason !== 'お気に入り' &&
                                  tab.excludeReason !== 'アクティブ' && (
                                    <>
                                      <span>•</span>
                                      <StatusBadge
                                        variant={
                                          tab.isProtectedTab || tab.isProtectedWindow
                                            ? 'accent'
                                            : 'muted'
                                        }
                                        label={tab.excludeReason || '除外'}
                                      />
                                    </>
                                  )
                                ) : (
                                  <>
                                    <span>•</span>
                                    <span>
                                      {formatRelativeDuration(elapsed)} ({formatRemainingTime(remaining)})
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="tab-row-actions">
                              <button
                                className="btn-icon"
                                title={tab.isProtectedTab ? '保護を解除' : 'このタブを閉じない'}
                                onClick={() => void handleToggleProtectTab(tab.tabId)}
                              >
                                <Shield
                                  size={13}
                                  fill={tab.isProtectedTab ? 'var(--accent)' : 'none'}
                                  color={tab.isProtectedTab ? 'var(--accent)' : 'currentColor'}
                                />
                              </button>
                              <button
                                className="btn-icon"
                                title="お気に入り"
                                onClick={() => void handleToggleFavForTab(tab)}
                              >
                                <Star
                                  size={13}
                                  fill={isFav ? '#f59e0b' : 'none'}
                                  color={isFav ? '#f59e0b' : 'currentColor'}
                                />
                              </button>
                              <button
                                className="btn-icon"
                                title="タイマーリセット"
                                onClick={() => void handleResetTimer(tab.tabId)}
                              >
                                <RotateCcw size={13} />
                              </button>
                              <button
                                className="btn-icon"
                                title="今すぐアーカイブして閉じる"
                                onClick={() => void handleArchiveTab(tab.tabId)}
                              >
                                <Archive size={13} />
                              </button>
                            </div>
                          </div>
                          {!tab.isExcluded && settings.autoArchiveEnabled && (
                            <div className="progress-track">
                              <div
                                className={`progress-fill ${progress >= 80 ? 'warning' : ''}`}
                                style={{ width: `${progress}%` }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
          </>
        )}

        {activeTab === 'favorites' && (
          <>
            {filteredFavorites.length === 0 ? (
              <EmptyState
                icon={<Star size={28} />}
                title="お気に入りはまだありません"
                description="タブ一覧の星アイコンから登録できます。"
              />
            ) : (
              filteredFavorites.map((fav) => {
                const canDrag = search.trim().length === 0 && selectedDeviceId === 'all';
                return (
                  <div
                    key={fav.id}
                    className="card tab-row"
                    draggable={canDrag}
                    onDragStart={() => setDraggingFavId(fav.id)}
                    onDragOver={(e) => {
                      if (canDrag) e.preventDefault();
                    }}
                    onDrop={() => {
                      if (canDrag) void handleDropFavorite(fav.id);
                    }}
                    style={{
                      opacity: draggingFavId === fav.id ? 0.5 : 1,
                      cursor: canDrag ? 'grab' : 'default',
                    }}
                  >
                    <div className="tab-row-main">
                      {canDrag && (
                        <GripVertical
                          size={14}
                          color="var(--text-muted)"
                          style={{ flexShrink: 0 }}
                        />
                      )}
                      <TabFavicon src={fav.favIconUrl} />
                      <div
                        className="tab-row-info"
                        style={{ cursor: 'pointer' }}
                        onClick={() => void handleOpenFavorite(fav.url)}
                      >
                        <div className="tab-row-title">{fav.title}</div>
                        <div className="tab-row-meta">
                          <span>{fav.domain}</span>
                        </div>
                      </div>
                      <div className="tab-row-actions">
                        <button
                          className="btn-icon"
                          title="新しいタブで開く"
                          onClick={() => void handleOpenFavorite(fav.url)}
                        >
                          <ExternalLink size={14} />
                        </button>
                        <button
                          className="btn-icon"
                          title="お気に入りを解除"
                          onClick={() => void handleRemoveFavorite(fav.id)}
                        >
                          <Star size={14} fill="#f59e0b" color="#f59e0b" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}

        {activeTab === 'frequent' && (
          <>
            {filteredFrequent.length === 0 ? (
              <EmptyState
                icon={<Flame size={28} />}
                title="よく見るサイトはまだありません"
                description="普段よく開くページが自動でここに集計されます。"
              />
            ) : (
              filteredFrequent.slice(0, 60).map((site, idx) => {
                const isFav = favoriteUrlSet.has(normalizeUrl(site.url));
                return (
                  <div key={site.url} className="card tab-row">
                    <div className="tab-row-main">
                      <span
                        style={{
                          width: 16,
                          textAlign: 'center',
                          fontSize: 11,
                          fontWeight: 700,
                          color: idx < 3 ? 'var(--accent)' : 'var(--text-muted)',
                        }}
                      >
                        {idx + 1}
                      </span>
                      <TabFavicon src={site.favIconUrl} />
                      <div className="tab-row-info">
                        <div className="tab-row-title">{site.title}</div>
                        <div className="tab-row-meta">
                          <span>{site.domain}</span>
                          <span>•</span>
                          <span>{site.visitCount} 回</span>
                        </div>
                      </div>
                      <div className="tab-row-actions">
                        <button
                          className="btn-icon"
                          title="お気に入り"
                          onClick={() => void handleToggleFavForTab(site)}
                        >
                          <Star
                            size={13}
                            fill={isFav ? '#f59e0b' : 'none'}
                            color={isFav ? '#f59e0b' : 'currentColor'}
                          />
                        </button>
                        <button
                          className="btn-icon"
                          title="非表示"
                          onClick={() => void hideFrequentSite(site.url).then(() => loadAll())}
                        >
                          <EyeOff size={13} />
                        </button>
                        <button
                          className="btn-icon"
                          title="開く"
                          onClick={() => void chrome.tabs.create({ url: site.url, active: true })}
                        >
                          <ExternalLink size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}

        {activeTab === 'archive' && (
          <>
            {vipArchived.length > 0 && (
              <div className="popup-window-group">
                <button
                  type="button"
                  className="popup-window-header"
                  onClick={() => setVipArchiveOpen((v) => !v)}
                  style={{ width: '100%', textAlign: 'left' }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--accent)' }}>
                    {vipArchiveOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <Crown size={13} />
                    <span>VIP フォルダ ({vipArchived.length})</span>
                  </span>
                </button>
                {vipArchiveOpen &&
                  vipArchived.map((item) => (
                    <div key={item.id} className="card tab-row">
                      <div className="tab-row-main">
                        <TabFavicon src={item.favIconUrl} />
                        <div
                          className="tab-row-info"
                          style={{ cursor: 'pointer' }}
                          onClick={() => void handleRestoreArchived(item)}
                        >
                          <div className="tab-row-title">{item.title}</div>
                          <div className="tab-row-meta">
                            <span>{item.domain}</span>
                            <span>•</span>
                            <span>{getLocalDateKey(item.archivedAt)} {formatTime(item.archivedAt)}</span>
                            <StatusBadge
                              variant={item.reason === 'auto' ? 'accent' : 'muted'}
                              label={item.reason === 'auto' ? '自動' : '手動'}
                            />
                          </div>
                        </div>
                        <div className="tab-row-actions">
                          <button
                            className="btn-icon"
                            title="タブを復元"
                            onClick={() => void handleRestoreArchived(item)}
                          >
                            <ExternalLink size={14} />
                          </button>
                          <button
                            className="btn-icon"
                            title="削除"
                            onClick={() => void handleDeleteArchived(item.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            )}

            {archivedDateGroups.length === 0 && vipArchived.length === 0 ? (
              <EmptyState
                icon={<Archive size={28} />}
                title="アーカイブは空です"
                description="放置されたタブや手動アーカイブしたタブがここに保存されます。"
              />
            ) : (
              archivedDateGroups.map(([dateKey, items]) => {
                const isToday = dateKey === todayLog.date;
                return (
                  <div key={dateKey} className="popup-window-group">
                    <div className="popup-window-header">
                      <span>
                        {dateKey}
                        {isToday ? '（今日）' : ''} ({items.length})
                      </span>
                    </div>
                    {items.map((item) => (
                      <div key={item.id} className="card tab-row">
                        <div className="tab-row-main">
                          <TabFavicon src={item.favIconUrl} />
                          <div
                            className="tab-row-info"
                            style={{ cursor: 'pointer' }}
                            onClick={() => void handleRestoreArchived(item)}
                          >
                            <div className="tab-row-title">{item.title}</div>
                            <div className="tab-row-meta">
                              <span>{item.domain}</span>
                              <span>•</span>
                              <span>{formatTime(item.archivedAt)}</span>
                              <StatusBadge
                                variant={item.reason === 'auto' ? 'accent' : 'muted'}
                                label={item.reason === 'auto' ? '自動' : '手動'}
                              />
                            </div>
                          </div>
                          <div className="tab-row-actions">
                            <button
                              className="btn-icon"
                              title="タブを復元"
                              onClick={() => void handleRestoreArchived(item)}
                            >
                              <ExternalLink size={14} />
                            </button>
                            <button
                              className="btn-icon"
                              title="削除"
                              onClick={() => void handleDeleteArchived(item.id)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })
            )}
          </>
        )}

        {activeTab === 'report' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button
                    className="btn-icon"
                    title="前の日"
                    disabled={reportDates.indexOf(selectedReportDate) >= reportDates.length - 1}
                    onClick={() => {
                      const idx = reportDates.indexOf(selectedReportDate);
                      if (idx >= 0 && idx + 1 < reportDates.length) {
                        setSelectedReportDate(reportDates[idx + 1]);
                      }
                    }}
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <select
                    value={selectedReportDate}
                    onChange={(e) => setSelectedReportDate(e.target.value)}
                    style={{ fontSize: 12, fontWeight: 700, padding: '3px 8px' }}
                  >
                    {reportDates.map((d) => {
                      const synced = Boolean(dailyLogs[d]?.syncedToDriveAt);
                      return (
                        <option key={d} value={d}>
                          {d}
                          {d === todayKey ? '（今日）' : ''}
                          {synced ? ' ✓' : ''}
                        </option>
                      );
                    })}
                  </select>
                  <button
                    className="btn-icon"
                    title="次の日"
                    disabled={reportDates.indexOf(selectedReportDate) <= 0}
                    onClick={() => {
                      const idx = reportDates.indexOf(selectedReportDate);
                      if (idx > 0) {
                        setSelectedReportDate(reportDates[idx - 1]);
                      }
                    }}
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
                {selectedLog.syncedToDriveAt ? (
                  <StatusBadge variant="success" label="Drive 同期済み" />
                ) : (
                  <StatusBadge variant="muted" label="未同期" />
                )}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                閲覧 {selectedLog.visits.length} 件 / アーカイブ {selectedLog.archivedCount} 件
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600 }}>
                  振り返りメモ
                </span>
                <button
                  className="btn btn-secondary"
                  style={{ padding: '3px 8px', fontSize: 11 }}
                  onClick={() => void handleGenerateReflection()}
                  disabled={generatingReflection}
                  title="Ollama でこの日の閲覧履歴から振り返りメモを自動作成"
                >
                  <Sparkles size={12} />
                  {generatingReflection ? '作成中...' : 'Ollama で作成'}
                </button>
              </div>
              <textarea
                rows={6}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                onBlur={() => {
                  if (noteDraft !== selectedLog.note) {
                    const updated = { ...selectedLog, note: noteDraft };
                    void saveDailyLog(updated).then(() =>
                      setDailyLogs((prev) => ({ ...prev, [selectedReportDate]: updated }))
                    );
                  }
                }}
                placeholder="振り返りメモを入力..."
                style={{ fontSize: 12, resize: 'vertical' }}
              />
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  onClick={() => void handleSyncDrive()}
                  disabled={syncing}
                >
                  <CloudUpload size={14} />
                  {syncing ? '保存中...' : 'Google ドライブに保存'}
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() => downloadMarkdownLocally(selectedReportDate, selectedMarkdown)}
                  title=".md ファイルをダウンロード"
                >
                  <Download size={14} />
                  .md
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() => void handleCopyMarkdown()}
                  title="Markdown をコピー"
                >
                  <Copy size={14} />
                </button>
              </div>
              {selectedLog.driveWebViewLink && (
                <a
                  href={selectedLog.driveWebViewLink}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    fontSize: 11,
                    color: 'var(--accent)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <CheckCircle2 size={12} />
                  Google ドライブで開く
                </a>
              )}
            </div>

            <div className="report-preview-box">{selectedMarkdown}</div>
          </div>
        )}

        {activeTab === 'settings' && (
          <SettingsPanel
            settings={settings}
            onUpdateSettings={(patch) => {
              void saveSettings(patch).then((updated) => {
                setSettings(updated);
                if (updated.theme === 'dark' || updated.theme === 'light') {
                  document.documentElement.setAttribute('data-theme', updated.theme);
                } else {
                  document.documentElement.removeAttribute('data-theme');
                }
              });
            }}
            onSyncAllDrive={() => handleFullSyncDrive()}
            onImportDone={() => void loadAll()}
            onToast={showToast}
          />
        )}
      </main>

      {deviceModalOptions && (
        <DeviceNameModal
          existingDevices={deviceModalOptions}
          onSelectExisting={(deviceId, deviceName) => {
            void handleFullSyncDrive({ adoptDeviceId: deviceId, deviceName });
          }}
          onCreateNew={(deviceName) => {
            void handleFullSyncDrive({ deviceName });
          }}
          onClose={() => setDeviceModalOptions(null)}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
