import { describe, expect, it } from 'vitest';
import type { ArchivedTab, DailyLog } from '../types';
import { generateDailyReportMarkdown } from '../utils/markdown';

describe('日報 Markdown 生成', () => {
  const baseLog: DailyLog = {
    date: '2026-12-11',
    archivedCount: 1,
    note: '今日は拡張機能の設計を進めた。',
    visits: [
      {
        url: 'https://github.com/example',
        title: 'GitHub [Example]',
        domain: 'github.com',
        firstVisitedAt: new Date(2026, 11, 11, 9, 30).getTime(),
        lastVisitedAt: new Date(2026, 11, 11, 10, 0).getTime(),
        visitCount: 2,
      },
      {
        url: 'https://developer.chrome.com/docs/extensions',
        title: 'Chrome Extensions',
        domain: 'developer.chrome.com',
        firstVisitedAt: new Date(2026, 11, 11, 11, 15).getTime(),
        lastVisitedAt: new Date(2026, 11, 11, 11, 15).getTime(),
        visitCount: 1,
      },
    ],
  };

  const archived: ArchivedTab[] = [
    {
      id: '1',
      url: 'https://news.ycombinator.com/',
      title: 'Hacker News',
      domain: 'news.ycombinator.com',
      archivedAt: new Date(2026, 11, 11, 14, 0).getTime(),
      reason: 'auto',
    },
  ];

  it('時系列形式でサマリー・メモ・閲覧一覧・アーカイブを出力する', () => {
    const md = generateDailyReportMarkdown(baseLog, archived, { groupByDomain: false });
    expect(md).toContain('# 2026-12-11 ブラウジング日報');
    expect(md).toContain('- 閲覧ページ数: 2 件');
    expect(md).toContain('- ユニークドメイン数: 2 サイト');
    expect(md).toContain('- アーカイブしたタブ数: 1 件');
    expect(md).toContain('今日は拡張機能の設計を進めた。');
    expect(md).toContain('[GitHub  Example](https://github.com/example)');
    expect(md).toContain('(2回)');
    expect(md).toContain('## この日にアーカイブしたタブ');
    expect(md).toContain('[Hacker News](https://news.ycombinator.com/) (自動)');
  });

  it('ドメイン別グルーピングで出力できる', () => {
    const md = generateDailyReportMarkdown(baseLog, [], { groupByDomain: true });
    expect(md).toContain('### github.com (1件)');
    expect(md).toContain('### developer.chrome.com (1件)');
  });
});
