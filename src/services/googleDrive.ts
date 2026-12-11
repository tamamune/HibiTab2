import type { SyncPayload } from '../types';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const SYNC_FILE_NAME = 'hibitab-sync-data.json';

export interface DriveUploadResult {
  fileId: string;
  webViewLink: string;
  syncedAt: number;
}

/**
 * manifest.json に有効な OAuth クライアント ID が設定されているか確認する。
 */
export function isOAuthConfigured(): boolean {
  try {
    const manifest = chrome.runtime.getManifest();
    const clientId = manifest.oauth2?.client_id ?? '';
    return clientId.length > 0 && !clientId.startsWith('YOUR_GOOGLE_CLIENT_ID');
  } catch {
    return false;
  }
}

/**
 * Chrome Identity API を用いて Google OAuth トークンを取得する。
 */
export function getAuthToken(interactive: boolean): Promise<string> {
  if (!isOAuthConfigured()) {
    return Promise.reject(
      new Error(
        'Google ドライブ連携用の OAuth クライアント ID が未設定です。設定画面または README の手順に従って manifest.json に設定してください。'
      )
    );
  }

  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message || 'Google 認証に失敗しました。'));
        return;
      }
      if (!token) {
        reject(new Error('Google 認証トークンを取得できませんでした。'));
        return;
      }
      resolve(token);
    });
  });
}

/**
 * 現在の Google ドライブ連携を解除し、キャッシュされたトークンを削除する。
 */
export async function revokeAuthToken(): Promise<void> {
  try {
    const token = await getAuthToken(false);
    await new Promise<void>((resolve) => {
      chrome.identity.removeCachedAuthToken({ token }, () => resolve());
    });
    await fetch(`https://accounts.google.com/o/oauth2/revoke?token=${encodeURIComponent(token)}`);
  } catch {
    // すでに未接続の場合は無視
  }
}

/**
 * 非対話モードで Google ドライブに接続済みか確認する。
 */
export async function checkDriveConnection(): Promise<boolean> {
  if (!isOAuthConfigured()) return false;
  try {
    const token = await getAuthToken(false);
    return Boolean(token);
  } catch {
    return false;
  }
}

/**
 * 指定名のフォルダを Google ドライブ上で検索し、存在しなければ作成して ID を返す。
 */
export async function findOrCreateFolder(token: string, folderName: string): Promise<string> {
  const safeName = folderName.trim() || 'HibiTab2';
  const query = `name = '${safeName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const searchUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(query)}&fields=files(id,name)&spaces=drive`;

  const searchRes = await fetch(searchUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!searchRes.ok) {
    throw new Error(`フォルダ検索に失敗しました (${searchRes.status})`);
  }
  const searchData = (await searchRes.json()) as { files?: Array<{ id: string }> };
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0].id;
  }

  const createRes = await fetch(DRIVE_FILES_API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: safeName,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!createRes.ok) {
    throw new Error(`フォルダ作成に失敗しました (${createRes.status})`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

/**
 * 日付ごとの Markdown 日報を Google ドライブに保存（同名ファイルがあれば上書き）する。
 */
export async function uploadDailyReportToDrive(
  date: string,
  markdownContent: string,
  folderName: string,
  interactive: boolean = true,
  fileNameOverride?: string
): Promise<DriveUploadResult> {
  const token = await getAuthToken(interactive);
  const folderId = await findOrCreateFolder(token, folderName);
  const fileName = fileNameOverride || `${date}.md`;

  const query = `name = '${fileName}' and '${folderId}' in parents and trashed = false`;
  const findUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(query)}&fields=files(id,webViewLink)&spaces=drive`;
  const findRes = await fetch(findUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!findRes.ok) {
    throw new Error(`既存ファイルの確認に失敗しました (${findRes.status})`);
  }
  const findData = (await findRes.json()) as {
    files?: Array<{ id: string; webViewLink?: string }>;
  };
  const existingFile = findData.files?.[0];

  const boundary = `hibitab_${Date.now()}`;
  const metadata = existingFile
    ? { name: fileName, mimeType: 'text/markdown' }
    : { name: fileName, parents: [folderId], mimeType: 'text/markdown' };

  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: text/markdown; charset=UTF-8',
    '',
    markdownContent,
    `--${boundary}--`,
  ].join('\r\n');

  const uploadUrl = existingFile
    ? `${DRIVE_UPLOAD_API}/${existingFile.id}?uploadType=multipart&fields=id,webViewLink`
    : `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,webViewLink`;

  const uploadRes = await fetch(uploadUrl, {
    method: existingFile ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Google ドライブへの保存に失敗しました (${uploadRes.status}): ${errText}`);
  }

  const uploaded = (await uploadRes.json()) as { id: string; webViewLink?: string };
  return {
    fileId: uploaded.id,
    webViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
    syncedAt: Date.now(),
  };
}

/**
 * Google ドライブ未連携時でも使えるローカル .md ファイルダウンロード。
 */
export function downloadMarkdownLocally(date: string, markdownContent: string): void {
  const blob = new Blob([markdownContent], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${date}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Google ドライブ上の同期データファイル (hibitab-sync-data.json) をダウンロードする。
 */
export async function downloadSyncDataFromDrive(
  folderName: string,
  interactive: boolean = false
): Promise<SyncPayload | null> {
  const token = await getAuthToken(interactive);
  const folderId = await findOrCreateFolder(token, folderName);

  const query = `name = '${SYNC_FILE_NAME}' and '${folderId}' in parents and trashed = false`;
  const findUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`;
  const findRes = await fetch(findUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!findRes.ok) {
    throw new Error(`同期ファイルの検索に失敗しました (${findRes.status})`);
  }
  const findData = (await findRes.json()) as { files?: Array<{ id: string }> };
  const fileId = findData.files?.[0]?.id;
  if (!fileId) return null;

  const mediaRes = await fetch(`${DRIVE_FILES_API}/${fileId}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!mediaRes.ok) {
    throw new Error(`同期データの取得に失敗しました (${mediaRes.status})`);
  }
  return (await mediaRes.json()) as SyncPayload;
}

/**
 * 全データペイロードを Google ドライブに保存（既存ファイルがあれば上書き）する。
 */
export async function uploadSyncDataToDrive(
  payload: SyncPayload,
  folderName: string,
  interactive: boolean = false
): Promise<{ fileId: string; syncedAt: number }> {
  const token = await getAuthToken(interactive);
  const folderId = await findOrCreateFolder(token, folderName);

  const query = `name = '${SYNC_FILE_NAME}' and '${folderId}' in parents and trashed = false`;
  const findUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`;
  const findRes = await fetch(findUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!findRes.ok) {
    throw new Error(`同期ファイルの確認に失敗しました (${findRes.status})`);
  }
  const findData = (await findRes.json()) as { files?: Array<{ id: string }> };
  const existingId = findData.files?.[0]?.id;

  const boundary = `hibitab_sync_${Date.now()}`;
  const metadata = existingId
    ? { name: SYNC_FILE_NAME, mimeType: 'application/json' }
    : { name: SYNC_FILE_NAME, parents: [folderId], mimeType: 'application/json' };

  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(payload),
    `--${boundary}--`,
  ].join('\r\n');

  const uploadUrl = existingId
    ? `${DRIVE_UPLOAD_API}/${existingId}?uploadType=multipart&fields=id`
    : `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id`;

  const uploadRes = await fetch(uploadUrl, {
    method: existingId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`同期データの保存に失敗しました (${uploadRes.status}): ${errText}`);
  }

  const uploaded = (await uploadRes.json()) as { id: string };
  return { fileId: uploaded.id, syncedAt: Date.now() };
}
