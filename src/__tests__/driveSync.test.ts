import { describe, expect, it } from 'vitest';
import { mergeSyncPayloads } from '../services/driveSync';
import { DEFAULT_SETTINGS } from '../storage/storage';
import type { SyncPayload } from '../types';

describe('mergeSyncPayloads', () => {
  const basePayload = (overrides: Partial<SyncPayload> = {}): SyncPayload => ({
    version: 2,
    updatedAt: 1000,
    settings: { ...DEFAULT_SETTINGS },
    settingsUpdatedAt: 1000,
    favorites: [],
    deletedFavoriteUrls: {},
    archivedTabs: [],
    frequentSites: [],
    dailyLogs: {},
    deviceTabs: {},
    ...overrides,
  });

  it('設定は settingsUpdatedAt が新しい方を採用する', () => {
    const local = basePayload({
      settings: { ...DEFAULT_SETTINGS, staleThresholdMinutes: 30 },
      settingsUpdatedAt: 1000,
    });
    const remote = basePayload({
      settings: { ...DEFAULT_SETTINGS, staleThresholdMinutes: 180 },
      settingsUpdatedAt: 2000,
    });

    const merged = mergeSyncPayloads(local, remote);
    expect(merged.settings.staleThresholdMinutes).toBe(180);
  });

  it('お気に入りの追加と削除を時刻ベースで正しくマージする', () => {
    const local = basePayload({
      favorites: [
        {
          id: '1',
          url: 'https://keep.example.com',
          title: 'Keep',
          domain: 'keep.example.com',
          tags: [],
          note: '',
          createdAt: 1000,
        },
        {
          id: '2',
          url: 'https://deleted.example.com',
          title: 'Deleted',
          domain: 'deleted.example.com',
          tags: [],
          note: '',
          createdAt: 1000,
        },
      ],
    });
    const remote = basePayload({
      deletedFavoriteUrls: {
        'https://deleted.example.com/': 2000,
      },
    });

    const merged = mergeSyncPayloads(local, remote);
    expect(merged.favorites.map((f) => f.url)).toEqual(['https://keep.example.com']);
  });

  it('複数 PC の deviceTabs を統合して保持する', () => {
    const now = Date.now();
    const local = basePayload({
      deviceTabs: {
        'pc-a': {
          deviceId: 'pc-a',
          deviceName: '自宅PC',
          updatedAt: now,
          tabs: [{ url: 'https://a.com', title: 'A', windowId: 1, pinned: false }],
        },
      },
    });
    const remote = basePayload({
      deviceTabs: {
        'pc-b': {
          deviceId: 'pc-b',
          deviceName: '会社PC',
          updatedAt: now,
          tabs: [{ url: 'https://b.com', title: 'B', windowId: 2, pinned: false }],
        },
      },
    });

    const merged = mergeSyncPayloads(local, remote);
    expect(Object.keys(merged.deviceTabs).sort()).toEqual(['pc-a', 'pc-b']);
  });

  it('デフォルトの Google ドライブフォルダ名は HibiTab2 である', () => {
    expect(DEFAULT_SETTINGS.driveFolderName).toBe('HibiTab2');
  });

  it('お気に入りの order 順を保持してマージする', () => {
    const local = basePayload({
      favorites: [
        {
          id: 'b',
          url: 'https://b.com',
          title: 'B',
          domain: 'b.com',
          tags: [],
          note: '',
          createdAt: 2000,
          order: 1,
        },
        {
          id: 'a',
          url: 'https://a.com',
          title: 'A',
          domain: 'a.com',
          tags: [],
          note: '',
          createdAt: 1000,
          order: 0,
        },
      ],
    });
    const merged = mergeSyncPayloads(local, basePayload());
    expect(merged.favorites.map((f) => f.id)).toEqual(['a', 'b']);
  });

  it('新規 PC（settingsUpdatedAt=0）の初回同期時はリモートの設定を引き継ぐ', () => {
    const local = basePayload({
      settings: { ...DEFAULT_SETTINGS, autoSyncDriveEnabled: false },
      settingsUpdatedAt: 0,
    });
    const remote = basePayload({
      settings: {
        ...DEFAULT_SETTINGS,
        autoSyncDriveEnabled: true,
        autoSyncTime: '22:30',
        staleThresholdMinutes: 180,
      },
      settingsUpdatedAt: 1000,
    });

    const merged = mergeSyncPayloads(local, remote);
    expect(merged.settings.autoSyncDriveEnabled).toBe(true);
    expect(merged.settings.autoSyncTime).toBe('22:30');
    expect(merged.settings.staleThresholdMinutes).toBe(180);
  });
});
