import { Download, Play, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import {
  checkDriveConnection,
  getAuthToken,
  isOAuthConfigured,
  revokeAuthToken,
} from '../services/googleDrive';
import {
  exportAllData,
  getDeviceMeta,
  importAllData,
  updateDeviceMeta,
} from '../storage/storage';
import type { BackgroundMessage, BackgroundResponse, ExtensionSettings } from '../types';
import { formatDateTime } from '../utils/date';

interface SettingsPanelProps {
  settings: ExtensionSettings;
  onUpdateSettings: (patch: Partial<ExtensionSettings>) => void;
  onSyncAllDrive: () => Promise<void>;
  onImportDone: () => void;
  onToast: (msg: string) => void;
}

export function SettingsPanel({
  settings,
  onUpdateSettings,
  onSyncAllDrive,
  onImportDone,
  onToast,
}: SettingsPanelProps) {
  const [domainInput, setDomainInput] = useState('');
  const [vipDomainInput, setVipDomainInput] = useState('');
  const [driveConnected, setDriveConnected] = useState(false);
  const [deviceName, setDeviceName] = useState('');
  const [lastFullSyncAt, setLastFullSyncAt] = useState<number | undefined>();
  const [syncingAll, setSyncingAll] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [runningAutoReport, setRunningAutoReport] = useState(false);
  const oauthReady = isOAuthConfigured();
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void checkDriveConnection().then(setDriveConnected);
    void getDeviceMeta().then((meta) => {
      setDeviceName(meta.deviceName);
      setLastFullSyncAt(meta.lastFullSyncAt);
    });
  }, []);

  const handleAddDomain = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = domainInput.trim().toLowerCase();
    if (!trimmed) return;
    if (!settings.excludedDomains.includes(trimmed)) {
      onUpdateSettings({ excludedDomains: [...settings.excludedDomains, trimmed] });
    }
    setDomainInput('');
  };

  const handleRemoveDomain = (domain: string) => {
    onUpdateSettings({
      excludedDomains: settings.excludedDomains.filter((d) => d !== domain),
    });
  };

  const handleAddVipDomain = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = vipDomainInput.trim().toLowerCase();
    if (!trimmed) return;
    if (!settings.vipDomains.includes(trimmed)) {
      onUpdateSettings({ vipDomains: [...settings.vipDomains, trimmed] });
    }
    setVipDomainInput('');
  };

  const handleRemoveVipDomain = (domain: string) => {
    onUpdateSettings({
      vipDomains: settings.vipDomains.filter((d) => d !== domain),
    });
  };

  const handleConnectDrive = async () => {
    try {
      await getAuthToken(true);
      setDriveConnected(true);
      onToast('Google ドライブに接続しました。初期同期を実行します...');
      await onSyncAllDrive();
      const meta = await getDeviceMeta();
      setLastFullSyncAt(meta.lastFullSyncAt);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '接続に失敗しました');
    }
  };

  const handleManualSyncAll = async () => {
    setSyncingAll(true);
    try {
      await onSyncAllDrive();
      const meta = await getDeviceMeta();
      setLastFullSyncAt(meta.lastFullSyncAt);
    } finally {
      setSyncingAll(false);
    }
  };

  const handleDisconnectDrive = async () => {
    await revokeAuthToken();
    setDriveConnected(false);
    onToast('Google ドライブの連携を解除しました');
  };

  const handleExport = async () => {
    const json = await exportAllData();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hibitab-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('バックアップをエクスポートしました');
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await importAllData(text);
      onImportDone();
      onToast('データをインポートしました');
    } catch {
      onToast('インポートに失敗しました。JSON 形式を確認してください。');
    }
  };

  const handleFetchOllamaModels = async () => {
    setLoadingModels(true);
    try {
      const models = await new Promise<string[]>((resolve, reject) => {
        const msg: BackgroundMessage = {
          type: 'FETCH_OLLAMA_MODELS',
          baseUrl: settings.ollamaBaseUrl,
        };
        chrome.runtime.sendMessage(msg, (res: BackgroundResponse<string[]>) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!res?.ok) {
            reject(new Error(res?.error || 'モデル取得に失敗しました'));
            return;
          }
          resolve(res.data ?? []);
        });
      });
      setOllamaModels(models);
      if (models.length === 0) {
        onToast('Ollama にインストール済みのモデルがありません');
      } else {
        if (!settings.ollamaModel || !models.includes(settings.ollamaModel)) {
          onUpdateSettings({ ollamaModel: models[0] });
        }
        onToast(`${models.length} 件のモデルを取得しました`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Ollama に接続できませんでした');
    } finally {
      setLoadingModels(false);
    }
  };

  const handleRunAutoReportNow = async () => {
    setRunningAutoReport(true);
    try {
      await new Promise<unknown>((resolve, reject) => {
        const msg: BackgroundMessage = { type: 'RUN_AUTO_REPORT_NOW' };
        chrome.runtime.sendMessage(msg, (res: BackgroundResponse<unknown>) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!res?.ok) {
            reject(new Error(res?.error || '実行に失敗しました'));
            return;
          }
          resolve(res.data);
        });
      });
      onImportDone();
      onToast('Ollama で振り返りメモを作成し、Google ドライブに保存しました');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'テスト実行に失敗しました');
    } finally {
      setRunningAutoReport(false);
    }
  };

  return (
    <div className="settings-stack">
      {/* 自動アーカイブ設定 */}
      <div className="card settings-card">
        <div className="settings-card-title">放置タブの自動アーカイブ</div>

        <label className="settings-check">
          <input
            type="checkbox"
            checked={settings.autoArchiveEnabled}
            onChange={(e) => onUpdateSettings({ autoArchiveEnabled: e.target.checked })}
          />
          <span>放置タブを自動でアーカイブして閉じる</span>
        </label>

        <div className="settings-row">
          <span className="settings-label">放置とみなす時間</span>
          <select
            className="settings-control"
            value={settings.staleThresholdMinutes}
            onChange={(e) =>
              onUpdateSettings({ staleThresholdMinutes: Number(e.target.value) })
            }
          >
            <option value={15}>15 分</option>
            <option value={30}>30 分</option>
            <option value={60}>1 時間</option>
            <option value={180}>3 時間</option>
            <option value={360}>6 時間</option>
            <option value={1440}>24 時間</option>
          </select>
          <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

        <label className="settings-check">
          <input
            type="checkbox"
            checked={settings.excludePinned}
            onChange={(e) => onUpdateSettings({ excludePinned: e.target.checked })}
          />
          <span>ピン留めされたタブを除外する</span>
        </label>

        <label className="settings-check">
          <input
            type="checkbox"
            checked={settings.excludeAudible}
            onChange={(e) => onUpdateSettings({ excludeAudible: e.target.checked })}
          />
          <span>音声再生中のタブを除外する</span>
        </label>

        <label className="settings-check">
          <input
            type="checkbox"
            checked={settings.excludeFavorites}
            onChange={(e) => onUpdateSettings({ excludeFavorites: e.target.checked })}
          />
          <span>お気に入り登録済みのページを除外する</span>
        </label>

        <label className="settings-check">
          <input
            type="checkbox"
            checked={settings.keepLastTabInWindow}
            onChange={(e) => onUpdateSettings({ keepLastTabInWindow: e.target.checked })}
          />
          <span>ウィンドウの最後の1タブを閉じない</span>
        </label>

        <label className="settings-check">
          <input
            type="checkbox"
            checked={settings.notifyOnArchive}
            onChange={(e) => onUpdateSettings({ notifyOnArchive: e.target.checked })}
          />
          <span>自動アーカイブ時に通知を表示する</span>
        </label>

        <div className="settings-field">
          <span className="settings-sub">除外ドメイン</span>
          <form onSubmit={handleAddDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: github.com"
              value={domainInput}
              onChange={(e) => setDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.excludedDomains.length > 0 && (
            <div className="settings-tags">
              {settings.excludedDomains.map((d) => (
                <span key={d} className="badge badge-muted">
                  {d}
                  <button onClick={() => handleRemoveDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
              <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
          )}
          <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
        <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Google ドライブ連携 */}
      <div className="card settings-card">
        <div className="settings-card-header">
          <span className="settings-card-title">Google ドライブ連携</span>
          {driveConnected ? (
            <StatusBadge variant="success" label="接続済み" />
          ) : (
            <StatusBadge variant="muted" label="未接続" />
          )}
          <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

        {!oauthReady && (
          <div className="settings-warn">
            OAuth クライアント ID が未設定です。README.md の手順で{' '}
            <code>public/manifest.json</code> に設定してください。
            <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
        )}

        <div className="settings-actions">
          {driveConnected ? (
            <>
              <button
                className="btn btn-primary"
                onClick={() => void handleManualSyncAll()}
                disabled={syncingAll}
              >
                <RefreshCw size={13} className={syncingAll ? 'spin' : ''} />
                {syncingAll ? '同期中...' : '今すぐ全データを同期'}
              </button>
              <button className="btn btn-danger" onClick={() => void handleDisconnectDrive()}>
                連携解除
              </button>
            </>
          ) : (
            <button className="btn btn-primary" onClick={() => void handleConnectDrive()}>
              Google アカウントで接続
            </button>
          )}
          <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

        {lastFullSyncAt && (
          <div className="settings-sub">最終同期: {formatDateTime(lastFullSyncAt)}</div>
        )}

        <div className="settings-field">
          <span className="settings-sub">この PC の名前</span>
          <input
            type="text"
            className="settings-control"
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            onBlur={() => {
              void updateDeviceMeta({ deviceName: deviceName.trim() });
              onToast(deviceName.trim() ? 'PC 名を保存しました' : 'PC 名を未設定にしました');
            }}
            placeholder="未設定（同期時に選択または新規登録）"
          />
          <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

        <div className="settings-field">
          <span className="settings-sub">保存先フォルダ名</span>
          <input
            type="text"
            className="settings-control"
            value={settings.driveFolderName}
            onChange={(e) => onUpdateSettings({ driveFolderName: e.target.value })}
          />
          <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

        <label className="settings-check">
          <input
            type="checkbox"
            checked={settings.autoSyncAllDataToDrive}
            onChange={(e) => onUpdateSettings({ autoSyncAllDataToDrive: e.target.checked })}
          />
          <span>全データを Google ドライブと自動同期する</span>
        </label>

        {settings.autoSyncAllDataToDrive && (
          <div className="settings-row">
            <span className="settings-label">自動同期間隔</span>
            <select
              className="settings-control"
              value={settings.autoSyncIntervalMinutes}
              onChange={(e) =>
                onUpdateSettings({ autoSyncIntervalMinutes: Number(e.target.value) })
              }
            >
              <option value={1}>1 分ごと</option>
              <option value={3}>3 分ごと</option>
              <option value={5}>5 分ごと</option>
              <option value={10}>10 分ごと</option>
              <option value={15}>15 分ごと</option>
              <option value={30}>30 分ごと</option>
              <option value={60}>60 分ごと</option>
            </select>
            <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
        )}

        <label className="settings-check">
          <input
            type="checkbox"
            checked={settings.autoSyncDriveEnabled}
            onChange={(e) => onUpdateSettings({ autoSyncDriveEnabled: e.target.checked })}
          />
          <span>毎日指定時刻に Ollama で振り返りメモを作成し自動保存する</span>
        </label>

        {settings.autoSyncDriveEnabled && (
          <div className="settings-row">
            <span className="settings-label">自動保存時刻</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="time"
                className="settings-control"
                value={settings.autoSyncTime}
                onChange={(e) => onUpdateSettings({ autoSyncTime: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleRunAutoReportNow()}
                disabled={runningAutoReport}
                title="今すぐ Ollama で振り返りメモを作成して Google ドライブに保存"
              >
                <Play size={12} />
                {runningAutoReport ? '作成・保存中...' : '今すぐテスト実行'}
              </button>
              <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
            <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
        )}

        <label className="settings-check">
          <input
            type="checkbox"
            checked={settings.reportGroupByDomain}
            onChange={(e) => onUpdateSettings({ reportGroupByDomain: e.target.checked })}
          />
          <span>日報をドメイン別にグルーピングする</span>
        </label>

        <label className="settings-check">
          <input
            type="checkbox"
            checked={settings.reportSeparateByDevice}
            onChange={(e) => onUpdateSettings({ reportSeparateByDevice: e.target.checked })}
          />
          <span>日報を PC ごとに別ファイルで保存する (日付_PC名.md)</span>
        </label>
        <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Ollama ローカル LLM 設定 */}
      <div className="card settings-card">
        <div className="settings-card-title">Ollama ローカル LLM</div>

        <div className="settings-field">
          <span className="settings-sub">Ollama URL</span>
          <div className="settings-inline-form">
            <input
              type="url"
              className="settings-control"
              value={settings.ollamaBaseUrl}
              onChange={(e) => onUpdateSettings({ ollamaBaseUrl: e.target.value })}
              placeholder="http://localhost:11434"
              style={{ flex: 1 }}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleFetchOllamaModels()}
              disabled={loadingModels}
            >
              <RefreshCw size={12} className={loadingModels ? 'spin' : ''} />
              モデル取得
            </button>
            <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
          <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

        <div className="settings-field">
          <span className="settings-sub">使用モデル</span>
          {ollamaModels.length > 0 ? (
            <select
              className="settings-control"
              value={settings.ollamaModel}
              onChange={(e) => onUpdateSettings({ ollamaModel: e.target.value })}
            >
              {!ollamaModels.includes(settings.ollamaModel) && settings.ollamaModel && (
                <option value={settings.ollamaModel}>{settings.ollamaModel}</option>
              )}
              {ollamaModels.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              className="settings-control"
              value={settings.ollamaModel}
              onChange={(e) => onUpdateSettings({ ollamaModel: e.target.value })}
              placeholder="例: llama3.2, gemma2, qwen2.5（「モデル取得」で選択可）"
            />
          )}
          <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

        <div className="settings-sub">
          ※ 403 エラーが出る場合は環境変数 <code>OLLAMA_ORIGINS=*</code> を設定して Ollama を再起動してください。
          <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
        <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 外観・データ管理 */}
      <div className="card settings-card">
        <div className="settings-card-title">外観・データ管理</div>

        <div className="settings-row">
          <span className="settings-label">テーマ</span>
          <select
            className="settings-control"
            value={settings.theme}
            onChange={(e) =>
              onUpdateSettings({ theme: e.target.value as 'system' | 'light' | 'dark' })
            }
          >
            <option value="system">システム設定に合わせる</option>
            <option value="light">ライト</option>
            <option value="dark">ダーク</option>
          </select>
          <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

        <div className="settings-actions">
          <button className="btn btn-secondary" onClick={() => void handleExport()}>
            <Download size={13} />
            エクスポート
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={13} />
            インポート
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => void handleImport(e)}
          />
          <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
        <div className="settings-field">
          <span className="settings-sub">VIP ドメイン（アーカイブ時に VIP フォルダへ分類）</span>
          <form onSubmit={handleAddVipDomain} className="settings-inline-form">
            <input
              type="text"
              className="settings-control"
              placeholder="例: docs.google.com"
              value={vipDomainInput}
              onChange={(e) => setVipDomainInput(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-secondary">
              <Plus size={13} />
              追加
            </button>
          </form>
          {settings.vipDomains.length > 0 && (
            <div className="settings-tags">
              {settings.vipDomains.map((d) => (
                <span key={d} className="badge badge-accent">
                  {d}
                  <button onClick={() => handleRemoveVipDomain(d)} title="削除">
                    <Trash2 size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
