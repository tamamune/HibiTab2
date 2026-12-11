import type { ArchivedTab, DailyLog, DailyVisit } from '../types';
import { formatDateTime, formatTime } from './date';

export interface MarkdownReportOptions {
  groupByDomain?: boolean;
}

/**
 * 指定日の日報データとアーカイブタブから Markdown 形式の日報を生成する。
 */
export function generateDailyReportMarkdown(
  log: DailyLog,
  archivedTabsForDay: ArchivedTab[],
  options: MarkdownReportOptions = {}
): string {
  const { groupByDomain = false } = options;
  const uniqueDomains = new Set(log.visits.map((v) => v.domain).filter(Boolean));
  const lines: string[] = [];

  lines.push(`# ${log.date} ブラウジング日報`);
  lines.push('');
  lines.push('## サマリー');
  lines.push(`- 閲覧ページ数: ${log.visits.length} 件`);
  lines.push(`- ユニークドメイン数: ${uniqueDomains.size} サイト`);
  lines.push(`- アーカイブしたタブ数: ${log.archivedCount} 件`);
  lines.push(`- 生成日時: ${formatDateTime(Date.now())}`);
  lines.push('');

  if (log.note && log.note.trim().length > 0) {
    lines.push('## 振り返りメモ');
    lines.push(log.note.trim());
    lines.push('');
  }

  lines.push('## 開いたページ一覧');
  if (log.visits.length === 0) {
    lines.push('（この日の閲覧記録はありません）');
    lines.push('');
  } else if (groupByDomain) {
    const grouped = new Map<string, DailyVisit[]>();
    for (const visit of log.visits) {
      const key = visit.domain || 'その他';
      const list = grouped.get(key) ?? [];
      list.push(visit);
      grouped.set(key, list);
    }
    const sortedDomains = Array.from(grouped.entries()).sort((a, b) => b[1].length - a[1].length);
    for (const [domain, visits] of sortedDomains) {
      lines.push(`### ${domain} (${visits.length}件)`);
      const sorted = [...visits].sort((a, b) => a.firstVisitedAt - b.firstVisitedAt);
      for (const v of sorted) {
        const title = escapeMarkdownTitle(v.title || v.url);
        const countLabel = v.visitCount > 1 ? ` (${v.visitCount}回)` : '';
        lines.push(`- ${formatTime(v.firstVisitedAt)} [${title}](${v.url})${countLabel}`);
      }
      lines.push('');
    }
  } else {
    const sorted = [...log.visits].sort((a, b) => a.firstVisitedAt - b.firstVisitedAt);
    for (const v of sorted) {
      const title = escapeMarkdownTitle(v.title || v.url);
      const countLabel = v.visitCount > 1 ? ` (${v.visitCount}回)` : '';
      lines.push(`- ${formatTime(v.firstVisitedAt)} [${title}](${v.url}) — \`${v.domain}\`${countLabel}`);
    }
    lines.push('');
  }

  if (archivedTabsForDay.length > 0) {
    lines.push('## この日にアーカイブしたタブ');
    const sortedArchived = [...archivedTabsForDay].sort((a, b) => a.archivedAt - b.archivedAt);
    for (const item of sortedArchived) {
      const title = escapeMarkdownTitle(item.title || item.url);
      const reasonLabel = item.reason === 'auto' ? '自動' : '手動';
      lines.push(`- ${formatTime(item.archivedAt)} [${title}](${item.url}) (${reasonLabel})`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function escapeMarkdownTitle(text: string): string {
  return text.replace(/[\[\]\r\n]/g, ' ').trim();
}
