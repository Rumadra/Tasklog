import { defineHandler } from 'void';
import { callCloudflareOrExternalLLM, handleLlmFailure } from '#server/ai.ts';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody } from '#server/http.ts';
import type { OrgSettingsRow } from '#server/types.ts';

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const text = String(body.text || '').trim();
  const target = body.target || 'comment';
  if (!text) return error('レビュー対象の文章を入力してください', 400);

  const org = await env.DB.prepare('SELECT * FROM org_settings WHERE id = 1').first<OrgSettingsRow>();
  const llm = await callCloudflareOrExternalLLM(
    env,
    org,
    `あなたはプロジェクト管理AIアシスタントです。入力された${target === 'issue' ? '課題の詳細' : 'コメント'}を読みやすく丁寧で抜け漏れのない日本語に推敲し、改善案の本文のみを返してください。`,
    text
  );
  const failed = handleLlmFailure(llm);
  if (failed) return failed;

  return json({
    suggestion: llm!.text,
    notes: ['AIが文章の明確さとトーンを改善しました'],
    provider: llm!.provider,
  });
});
