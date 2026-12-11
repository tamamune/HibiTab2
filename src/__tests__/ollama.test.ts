import { describe, expect, it } from 'vitest';
import { buildReflectionPrompt } from '../services/ollama';
import type { ArchivedTab, DailyLog } from '../types';

describe('Ollama 振り返りメモプロンプト生成', () => {
  it('日付・閲覧ページ・アーカイブタブを含む日本語プロンプトを生成する', () => {
    const log: DailyLog = {
      date: '2026-12-11',
      archivedCount: 1,
      note: '',
      visits: [
        {
          url: 'https://github.com/example',
          title: 'GitHub Repository',
          domain: 'github.com',
          firstVisitedAt: 1000,
          lastVisitedAt: 2000,
          visitCount: 3,
        },
      ],
    };
    const archived: ArchivedTab[] = [
      {
        id: 'a1',
        url: 'https://zenn.dev/article',
        title: 'Zenn Article',
        domain: 'zenn.dev',
        archivedAt: 3000,
        reason: 'auto',
      },
    ];

    const prompt = buildReflectionPrompt(log, archived);
    expect(prompt).toContain('2026-12-11');
    expect(prompt).toContain('GitHub Repository (github.com, 3回)');
    expect(prompt).toContain('Zenn Article (zenn.dev)');
  });
});
