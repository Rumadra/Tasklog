import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { json, error, parseBody, nowSql } from '#server/http.ts';
import { requireProject } from '#server/projects.ts';
import type { IssueTypeRow, StatusRow } from '#server/types.ts';

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && clean[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// Import Backlog CSV into existing project
export const POST = defineHandler(async (c) => {
  const { request, env } = apiContext(c);
  const { denied, user, project } = await requireProject(c);
  if (denied) return denied;

  const body = await parseBody(request);
  const csvText = String(body.csv || '');
  if (!csvText.trim()) return error('CSVデータを入力してください', 400);

  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return error('CSVにデータ行がありません', 400);

  const header = rows[0].map((h) => h.trim());
  const idx = (names: string[]) => header.findIndex((h) => names.includes(h));
  const summaryIdx = idx(['件名', 'Summary', 'summary']);
  if (summaryIdx === -1) return error('CSVに「件名」または「Summary」列が必要です', 400);

  const descIdx = idx(['詳細', 'Description', 'description']);
  const typeIdx = idx(['種別', 'Issue Type', 'issue_type']);
  const statusIdx = idx(['状態', 'Status', 'status']);
  const priorityIdx = idx(['優先度', 'Priority', 'priority']);
  const startIdx = idx(['開始日', 'Start Date', 'start_date']);
  const dueIdx = idx(['期限日', 'Due Date', 'due_date']);

  const { results: types } = await env.DB.prepare('SELECT id, name FROM issue_types WHERE project_id = ?')
    .bind(project.id)
    .all<Pick<IssueTypeRow, 'id' | 'name'>>();
  const { results: statuses } = await env.DB.prepare('SELECT id, name FROM statuses WHERE project_id = ?')
    .bind(project.id)
    .all<Pick<StatusRow, 'id' | 'name'>>();
  const typeMap: Record<string, number> = Object.fromEntries(types.map((t) => [t.name, t.id]));
  const statusMap: Record<string, number> = Object.fromEntries(statuses.map((s) => [s.name, s.id]));
  const defaultTypeId = types.at(0)?.id || null;
  const defaultStatusId = statuses.at(0)?.id || null;

  let seq = project.issue_seq || 0;
  let imported = 0;
  const now = nowSql();

  for (const r of rows.slice(1)) {
    const summary = (r[summaryIdx] || '').trim();
    if (!summary) continue;
    seq++;
    const issueKey = `${project.project_key}-${seq}`;
    const pName = priorityIdx >= 0 ? (r[priorityIdx] || '').trim() : '';
    const priorityId = pName === '高' || pName === 'High' ? 2 : pName === '低' || pName === 'Low' ? 4 : 3;

    await env.DB.prepare(
      `INSERT INTO issues (project_id, key_id, issue_key, issue_type_id, summary, description, status_id, priority_id, start_date, due_date, created_by, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        project.id,
        seq,
        issueKey,
        (typeIdx >= 0 && typeMap[(r[typeIdx] || '').trim()]) || defaultTypeId,
        summary,
        descIdx >= 0 ? r[descIdx] || '' : '',
        (statusIdx >= 0 && statusMap[(r[statusIdx] || '').trim()]) || defaultStatusId,
        priorityId,
        startIdx >= 0 ? (r[startIdx] || '').slice(0, 10) : '',
        dueIdx >= 0 ? (r[dueIdx] || '').slice(0, 10) : '',
        user.id,
        user.id,
        now,
        now
      )
      .run();
    imported++;
  }

  await env.DB.prepare('UPDATE projects SET issue_seq = ?, updated_at = ? WHERE id = ?').bind(seq, now, project.id).run();

  return json({ ok: true, imported }, 201);
});
