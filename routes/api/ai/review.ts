import { defineHandler } from 'void';
import { callCloudflareOrExternalLLM, handleLlmFailure } from '#server/ai.ts';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import type { OrgSettingsRow } from '#server/types.ts';

const TARGET_LABELS: Partial<Record<string, string>> = {
  issue: '課題の詳細',
  comment: 'コメント',
  wiki: 'Wikiページ',
  document: 'ドキュメント',
};

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const text = String(body.text || '').trim();
  const targetLabel = TARGET_LABELS[String(body.target || 'comment')];
  if (!targetLabel) return error('レビュー対象の種類が不正です', 400);
  if (!text) return error('レビュー対象の文章を入力してください', 400);

  const org = await env.DB.prepare('SELECT * FROM org_settings WHERE id = 1').first<OrgSettingsRow>();
  const llm = await callCloudflareOrExternalLLM(
    env,
    org,
    `あなたはプロジェクト管理AIアシスタントです。入力された${targetLabel}を読みやすく丁寧で抜け漏れのない日本語に推敲し、改善案の本文のみを返してください。`,
    text
  );
  const failed = handleLlmFailure(llm);
  if (failed) return failed;

  return json({
    suggestion: llm!.text,
    provider: llm!.provider,
  });
});
