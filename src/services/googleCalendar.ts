import type { CalendarSyncSchedule } from '../types';
import { formatTime } from '../utils/date';
import { getAuthToken } from './googleDrive';

const CALENDAR_EVENTS_API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

export interface GoogleCalendarEventItem {
  summary?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

/**
 * 予定一覧から「終日予定・キャンセル済み」を除外し、
 * 最も遅く終わる時間指定予定の N 分前の実行時刻を算出する純粋関数。
 */
export function computeTargetTimeFromEvents(
  events: GoogleCalendarEventItem[],
  offsetMinutes: number
): CalendarSyncSchedule | null {
  let latestEvent: GoogleCalendarEventItem | null = null;
  let maxEndMs = -1;

  for (const ev of events) {
    if (ev.status === 'cancelled') continue;
    // dateTime がない予定（終日予定など）は除外
    if (!ev.start?.dateTime || !ev.end?.dateTime) continue;

    const endMs = Date.parse(ev.end.dateTime);
    if (Number.isNaN(endMs)) continue;

    if (endMs > maxEndMs) {
      maxEndMs = endMs;
      latestEvent = ev;
    }
  }

  if (!latestEvent || maxEndMs < 0) return null;

  const targetTimeMs = maxEndMs - offsetMinutes * 60_000;
  return {
    targetTimeMs,
    targetTimeText: formatTime(targetTimeMs),
    eventTitle: latestEvent.summary || '（タイトルなし）',
    eventEndText: formatTime(maxEndMs),
  };
}

/**
 * 今日の Google カレンダーから時間指定予定を取得し、自動保存時刻を算出する。
 */
export async function fetchTodayCalendarSyncTime(
  offsetMinutes: number,
  interactive: boolean = false
): Promise<CalendarSyncSchedule | null> {
  const token = await getAuthToken(interactive);

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  const params = new URLSearchParams({
    timeMin: startOfDay.toISOString(),
    timeMax: endOfDay.toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
  });

  const res = await fetch(`${CALENDAR_EVENTS_API}?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    throw new Error(`Google カレンダーの取得に失敗しました (${res.status})`);
  }

  const data = (await res.json()) as { items?: GoogleCalendarEventItem[] };
  return computeTargetTimeFromEvents(data.items ?? [], offsetMinutes);
}
