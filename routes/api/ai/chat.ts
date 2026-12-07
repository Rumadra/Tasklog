import { defineHandler } from 'void';
import { callCloudflareOrExternalLLM, handleLlmFailure } from '#server/ai.ts';
import { recordAuditLog } from '#server/audit.ts';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { getProjectByKeyOrId } from '#server/db.ts';
import { json, error, parseBody } from '#server/http.ts';
import type { IssueRow, OrgSettingsRow, ProjectRow } from '#server/types.ts';

type ChatContextIssue = Pick<IssueRow, 'issue_key' | 'summary' | 'due_date' | 'start_date' | 'priority_id'> & {
  project_key: string;
  project_name: string;
  status_name: string | null;
  is_closed: number | null;
  assignee_name: string | null;
};

export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const body = await parseBody(request);
  const message = String(body.message || '').trim();
  const projectKey = body.projectKey || '';
  if (!message) return error('質問内容を入力してください', 400);

  const org = await env.DB.prepare('SELECT * FROM org_settings WHERE id = 1').first<OrgSettingsRow>();
  let project: ProjectRow | null = null;
  if (projectKey) project = await getProjectByKeyOrId(env.DB, projectKey);

  const whereProj = project ? 'WHERE i.project_id = ?' : '';
  const bindParams: number[] = project ? [project.id] : [];
  const { results: issues } = await env.DB.prepare(
    `SELECT i.issue_key, i.summary, i.due_date, i.start_date, i.priority_id,
              p.project_key, p.name as project_name,
              st.name as status_name, st.is_closed,
              u.name as assignee_name
       FROM issues i
       JOIN projects p ON p.id = i.project_id
       LEFT JOIN statuses st ON st.id = i.status_id
       LEFT JOIN users u ON u.id = i.assignee_id
       ${whereProj}
       ORDER BY i.updated_at DESC LIMIT 60`
  )
    .bind(...bindParams)
    .all<ChatContextIssue>();

  const list = issues;
  const contextSummary = list
    .slice(0, 30)
    .map((i) => `${i.issue_key} [${i.status_name}] ${i.summary} (担当:${i.assignee_name || '未設定'}, 期限:${i.due_date || '-'})`)
    .join('\n');

  const llm = await callCloudflareOrExternalLLM(
    env,
    org,
    'あなたはプロジェクト管理AIアシスタントです。提供されたプロジェクト課題データに基づき、簡潔かつ実践的な日本語で回答してください。',
    `対象: ${project ? project.name : '全プロジェクト'}\n\n課題データ:\n${contextSummary}\n\nユーザーからの質問:\n${message}`
  );
  const failed = handleLlmFailure(llm);
  if (failed) return failed;

  await recordAuditLog(env.DB, { user, action: 'AIアシスタントに質問', category: 'ai', target: projectKey || 'space', request });
  return json({ reply: llm!.text, provider: llm!.provider });
});
