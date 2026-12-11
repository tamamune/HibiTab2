import { describe, expect, it } from 'vitest';
import { computeTargetTimeFromEvents } from '../services/googleCalendar';

describe('Google カレンダー自動保存時刻計算', () => {
  it('終日予定とキャンセル済み予定を除外し、最終予定の20分前を返す', () => {
    const events = [
      {
        summary: '終日イベント',
        start: { date: '2026-12-11' },
        end: { date: '2026-12-12' },
      },
      {
        summary: 'キャンセル済み会議',
        status: 'cancelled',
        start: { dateTime: '2026-12-11T19:00:00+09:00' },
        end: { dateTime: '2026-12-11T20:00:00+09:00' },
      },
      {
        summary: '午前の打ち合わせ',
        start: { dateTime: '2026-12-11T10:00:00+09:00' },
        end: { dateTime: '2026-12-11T11:00:00+09:00' },
      },
      {
        summary: '定例ミーティング',
        start: { dateTime: '2026-12-11T17:00:00+09:00' },
        end: { dateTime: '2026-12-11T18:00:00+09:00' },
      },
    ];

    const res = computeTargetTimeFromEvents(events, 20);
    expect(res).not.toBeNull();
    expect(res?.eventTitle).toBe('定例ミーティング');
    expect(res?.targetTimeMs).toBe(
      Date.parse('2026-12-11T18:00:00+09:00') - 20 * 60_000
    );
  });

  it('時間指定予定がない場合は null を返す', () => {
    const events = [
      {
        summary: '終日のみ',
        start: { date: '2026-12-11' },
        end: { date: '2026-12-12' },
      },
    ];
    expect(computeTargetTimeFromEvents(events, 20)).toBeNull();
  });
});
