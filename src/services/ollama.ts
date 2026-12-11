import type { ArchivedTab, DailyLog } from '../types';

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim() || 'http://localhost:11434';
  return trimmed.replace(/\/+$/, '');
}

/**
 * Ollama サーバーから利用可能なモデル一覧を取得する。
 */
export async function fetchOllamaModels(baseUrl: string): Promise<string[]> {
  const url = `${normalizeBaseUrl(baseUrl)}/api/tags`;
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error('Ollama に接続できません。Ollama が起動しているか確認してください。');
  }

  if (res.status === 403) {
    throw new Error(
      'Ollama の CORS 制限（403）により拒否されました。環境変数 OLLAMA_ORIGINS=* を設定して Ollama を再起動してください。'
    );
  }
  if (!res.ok) {
    throw new Error(`Ollama モデル一覧の取得に失敗しました (${res.status})`);
  }

  const data = (await res.json()) as { models?: Array<{ name?: string }> };
  return (data.models ?? [])
    .map((m) => m.name ?? '')
    .filter((name) => name.length > 0);
}

/**
 * 日報データとアーカイブ履歴から振り返りメモ生成用プロンプトを構築する。
 */
export function buildReflectionPrompt(
  log: DailyLog,
  archivedTabsForDay: ArchivedTab[]
): string {
  const visitLines = log.visits
    .slice(0, 60)
    .map((v) => `- ${v.title || v.url} (${v.domain}, ${v.visitCount}回)`)
    .join('\n');

  const archivedLines = archivedTabsForDay
    .slice(0, 30)
    .map((a) => `- ${a.title || a.url} (${a.domain})`)
    .join('\n');

  return [
    `以下は ${log.date} のブラウジング履歴とアーカイブ履歴です。`,
    'この情報をもとに、今日の振り返りメモを日本語で簡潔に作成してください。',
    '',
    '出力ルール:',
    '- 主な作業内容・調べたテーマの要約と、気づき・次へのメモを箇条書き中心で 200〜400 文字程度にまとめる',
    '- 前置き（「承知しました」「以下が振り返りです」など）や挨拶は書かず、振り返りメモの本文のみを出力する',
    '',
    `## 閲覧ページ (${log.visits.length}件)`,
    visitLines || '（閲覧履歴なし）',
    '',
    `## アーカイブしたタブ (${archivedTabsForDay.length}件)`,
    archivedLines || '（アーカイブなし）',
  ].join('\n');
}

/**
 * Ollama を使用して振り返りメモを生成する。
 */
export async function generateReflectionWithOllama(
  baseUrl: string,
  model: string,
  log: DailyLog,
  archivedTabsForDay: ArchivedTab[]
): Promise<string> {
  const targetModel = model.trim();
  if (!targetModel) {
    throw new Error('Ollama のモデルが選択されていません。設定タブからモデルを選択してください。');
  }

  const url = `${normalizeBaseUrl(baseUrl)}/api/generate`;
  const prompt = buildReflectionPrompt(log, archivedTabsForDay);

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: targetModel,
        prompt,
        stream: false,
      }),
    });
  } catch {
    throw new Error('Ollama に接続できません。Ollama が起動しているか確認してください。');
  }

  if (res.status === 403) {
    throw new Error(
      'Ollama の CORS 制限（403）により拒否されました。環境変数 OLLAMA_ORIGINS=* を設定して Ollama を再起動してください。'
    );
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Ollama での生成に失敗しました (${res.status}): ${text}`);
  }

  const data = (await res.json()) as { response?: string };
  const generated = (data.response ?? '').trim();
  if (!generated) {
    throw new Error('Ollama から空の応答が返されました。');
  }
  return generated;
}
