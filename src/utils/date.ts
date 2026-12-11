/**
 * ローカルタイムゾーンで YYYY-MM-DD 形式の日付キーを取得する。
 */
export function getLocalDateKey(timestamp: number = Date.now()): string {
  const d = new Date(timestamp);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * HH:mm 形式で時刻をフォーマットする。
 */
export function formatTime(timestamp: number): string {
  const d = new Date(timestamp);
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/**
 * YYYY/MM/DD HH:mm 形式で日時をフォーマットする。
 */
export function formatDateTime(timestamp: number): string {
  const d = new Date(timestamp);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}/${month}/${day} ${formatTime(timestamp)}`;
}

/**
 * 経過時間（ミリ秒）を日本語の相対表記にする。
 */
export function formatRelativeDuration(ms: number): string {
  if (ms < 60_000) return '1分未満';
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 60) return `${totalMinutes}分前`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) {
    return minutes > 0 ? `${hours}時間${minutes}分前` : `${hours}時間前`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}日${remHours}時間前` : `${days}日前`;
}

/**
 * アーカイブまでの残り時間（ミリ秒）を日本語表記にする。
 */
export function formatRemainingTime(ms: number): string {
  if (ms <= 0) return 'まもなく';
  const totalMinutes = Math.ceil(ms / 60_000);
  if (totalMinutes < 60) return `残り ${totalMinutes}分`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `残り ${hours}時間${minutes}分` : `残り ${hours}時間`;
}
