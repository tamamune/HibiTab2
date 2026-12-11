/** タブのアクティブ状態と経過時間を追跡する情報 */
export interface TabActivity {
  tabId: number;
  url: string;
  title: string;
  favIconUrl?: string;
  lastActiveAt: number;
  createdAt: number;
}

/** アーカイブされたタブ情報 */
export interface ArchivedTab {
  id: string;
  url: string;
  title: string;
  favIconUrl?: string;
  domain: string;
  archivedAt: number;
  reason: 'auto' | 'manual';
  deviceId?: string;
}

/** お気に入り登録アイテム */
export interface FavoriteItem {
  id: string;
  url: string;
  title: string;
  favIconUrl?: string;
  domain: string;
  tags: string[];
  note: string;
  createdAt: number;
  order?: number;
  deviceId?: string;
}

/** よく見るサイト情報 */
export interface FrequentSite {
  url: string;
  title: string;
  favIconUrl?: string;
  domain: string;
  visitCount: number;
  lastVisitedAt: number;
  hidden?: boolean;
  deviceId?: string;
}

/** 日報内の1ページ訪問記録 */
export interface DailyVisit {
  url: string;
  title: string;
  favIconUrl?: string;
  domain: string;
  firstVisitedAt: number;
  lastVisitedAt: number;
  visitCount: number;
}

/** 日付ごとの日報データ */
export interface DailyLog {
  /** YYYY-MM-DD 形式（ローカル日付） */
  date: string;
  visits: DailyVisit[];
  archivedCount: number;
  note: string;
  syncedToDriveAt?: number;
  driveFileId?: string;
  driveWebViewLink?: string;
}

/** 拡張機能の設定 */
export interface ExtensionSettings {
  autoArchiveEnabled: boolean;
  staleThresholdMinutes: number;
  excludePinned: boolean;
  excludeAudible: boolean;
  excludeFavorites: boolean;
  excludedDomains: string[];
  notifyOnArchive: boolean;
  driveFolderName: string;
  autoSyncDriveEnabled: boolean;
  /** HH:mm 形式 */
  autoSyncTime: string;
  reportGroupByDomain: boolean;
  theme: 'system' | 'light' | 'dark';
  /** ウィンドウの最後の1タブを自動アーカイブせずウィンドウ自体が閉じるのを防ぐ */
  keepLastTabInWindow: boolean;
  /** Google Drive 接続中、設定・タブ・お気に入り・アーカイブ・日報をすべて自動同期する */
  autoSyncAllDataToDrive: boolean;
  /** 自動同期間隔（分） */
  autoSyncIntervalMinutes: number;
  /** Ollama API のベース URL */
  ollamaBaseUrl: string;
  /** 使用する Ollama モデル名 */
  ollamaModel: string;
  /** アーカイブ時に VIP フォルダへ分類するドメイン一覧 */
  vipDomains: string[];
  /** 日報を PC ごとに別ファイル (YYYY-MM-DD_PC名.md) で保存する */
  reportSeparateByDevice: boolean;
  /** Google カレンダーの最終予定終了時刻に合わせて自動保存する */
  useCalendarAutoSyncTime: boolean;
  /** 最終予定終了の何分前に自動保存するか */
  calendarOffsetMinutes: number;
}

/** Google カレンダーから算出した自動保存スケジュール */
export interface CalendarSyncSchedule {
  targetTimeMs: number;
  targetTimeText: string;
  eventTitle: string;
  eventEndText: string;
}

/** 開いているタブとアクティビティ情報を結合した表示用型 */
export interface OpenTabWithActivity {
  tabId: number;
  windowId: number;
  index: number;
  url: string;
  title: string;
  favIconUrl?: string;
  active: boolean;
  pinned: boolean;
  audible: boolean;
  lastActiveAt: number;
  isExcluded: boolean;
  excludeReason?: string;
  isProtectedTab: boolean;
  isProtectedWindow: boolean;
  isCurrentWindow: boolean;
}

/** 各 PC（デバイス）で開いているタブのスナップショット */
export interface DeviceTabSnapshot {
  deviceId: string;
  deviceName: string;
  updatedAt: number;
  tabs: Array<{
    url: string;
    title: string;
    favIconUrl?: string;
    windowId: number;
    pinned: boolean;
  }>;
}

/** Google Drive に保存・同期する全データペイロード */
export interface SyncPayload {
  version: 2;
  updatedAt: number;
  settings: ExtensionSettings;
  settingsUpdatedAt: number;
  favorites: FavoriteItem[];
  deletedFavoriteUrls: Record<string, number>;
  archivedTabs: ArchivedTab[];
  frequentSites: FrequentSite[];
  dailyLogs: Record<string, DailyLog>;
  deviceTabs: Record<string, DeviceTabSnapshot>;
}

/** ローカル端末のメタ情報 */
export interface LocalDeviceMeta {
  deviceId: string;
  deviceName: string;
  lastFullSyncAt?: number;
  settingsUpdatedAt: number;
}

/** Google Drive 全データ同期の結果 */
export type SyncAllResult =
  | { status: 'SYNCED'; syncedAt: number; deviceCount: number }
  | {
      status: 'NEED_DEVICE_NAME';
      existingDevices: Array<{
        deviceId: string;
        deviceName: string;
        updatedAt: number;
        tabCount: number;
      }>;
    };

/** ポップアップ / ダッシュボード ⇔ Service Worker 間のメッセージ */
export type BackgroundMessage =
  | { type: 'ARCHIVE_TAB'; tabId: number }
  | { type: 'ARCHIVE_STALE_NOW' }
  | { type: 'RESET_TAB_TIMER'; tabId: number }
  | { type: 'SYNC_DAILY_REPORT'; date: string; interactive?: boolean }
  | { type: 'GET_OPEN_TABS_WITH_ACTIVITY' }
  | { type: 'TOGGLE_PROTECT_TAB'; tabId: number }
  | { type: 'TOGGLE_PROTECT_WINDOW'; windowId: number }
  | { type: 'SYNC_ALL_DRIVE'; interactive?: boolean; adoptDeviceId?: string; deviceName?: string }
  | { type: 'FOCUS_TAB'; tabId: number; windowId: number }
  | { type: 'FETCH_OLLAMA_MODELS'; baseUrl?: string }
  | { type: 'GENERATE_OLLAMA_REFLECTION'; date: string }
  | { type: 'RUN_AUTO_REPORT_NOW' }
  | { type: 'GET_CALENDAR_SYNC_TIME'; interactive?: boolean };

/** Service Worker からのレスポンス */
export interface BackgroundResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}
