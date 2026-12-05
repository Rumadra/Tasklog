import { api, esc } from '../api.js';
import { renderActivityList, bindStarButtons } from './dashboard.js';

export async function renderProjectHome(container, projectKey) {
  const data = await api(`/api/projects/${encodeURIComponent(projectKey)}/home`);
  const totalIssues = data.statusStats.reduce((sum, s) => sum + Number(s.count || 0), 0);
  const closedIssues = data.statusStats
    .filter((s) => s.is_closed)
    .reduce((sum, s) => sum + Number(s.count || 0), 0);
  const closedPct = totalIssues > 0 ? Math.round((closedIssues / totalIssues) * 100) : 0;

  const stackedBar = totalIssues
    ? data.statusStats
        .filter((s) => s.count > 0)
        .map(
          (s) =>
            `<div style="width:${(s.count / totalIssues) * 100}%;background:${esc(s.color)}" title="${esc(s.name)}: ${s.count}件"></div>`
        )
        .join('')
    : '';

  const statusGrid = data.statusStats
    .map(
      (s) => `
      <a href="/projects/${esc(projectKey)}/issues?statusId=${s.id}" data-nav="/projects/${esc(projectKey)}/issues?statusId=${s.id}"
         style="display:flex;flex-direction:column;align-items:center;padding:8px 6px;border-radius:4px;border:1px solid #EFEFEF;text-decoration:none;color:#333;">
        <span class="text-xs text-muted">${esc(s.name)}</span>
        <span style="font-size:18px;font-weight:700;color:${esc(s.color)};margin-top:2px;">${s.count}</span>
      </a>
    `
    )
    .join('');

  const milestoneList = data.milestoneStats.length
    ? data.milestoneStats
        .map((m) => {
          const pct = m.total_count > 0 ? Math.round((m.closed_count / m.total_count) * 100) : 0;
          return `
            <div style="margin-bottom:12px;">
              <div class="flex justify-between text-sm mb-2">
                <a href="/projects/${esc(projectKey)}/issues?milestoneId=${m.id}" data-nav="/projects/${esc(projectKey)}/issues?milestoneId=${m.id}" style="font-weight:600;">${esc(m.name)}</a>
                <span class="text-muted">${pct}% (${m.closed_count || 0}/${m.total_count || 0})</span>
              </div>
              <div class="progress-bar-bg"><div class="progress-bar-fill" style="width:${pct}%"></div></div>
              ${m.release_due_date ? `<div class="text-xs text-muted" style="margin-top:3px;">リリース予定日: ${esc(m.release_due_date)}</div>` : ''}
            </div>
          `;
        })
        .join('')
    : '<div class="text-sm text-muted">マイルストーンは未登録です</div>';

  const catList = data.categoryStats.length
    ? data.categoryStats
        .map(
          (c) => `
          <div class="flex justify-between items-center" style="padding:5px 0;border-bottom:1px solid #F3F3F3;">
            <a href="/projects/${esc(projectKey)}/issues?categoryId=${c.id}" data-nav="/projects/${esc(projectKey)}/issues?categoryId=${c.id}">${esc(c.name)}</a>
            <span class="text-xs text-muted">${c.closed_count || 0} / ${c.total_count || 0} 完了</span>
          </div>
        `
        )
        .join('')
    : '<div class="text-sm text-muted">カテゴリーは未登録です</div>';

  container.innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 330px;gap:18px;align-items:start;">
      <div class="card">
        <div class="card-header">
          <span>最近の更新</span>
          <a href="/projects/${esc(projectKey)}/add" data-nav="/projects/${esc(projectKey)}/add" class="btn btn-primary btn-xs">+ 課題の追加</a>
        </div>
        <div>${renderActivityList(data.activities)}</div>
      </div>

      <div class="flex" style="flex-direction:column;gap:16px;">
        <div class="card">
          <div class="card-header">
            <span>状態</span>
            <span class="text-xs text-muted">${closedPct}% 完了</span>
          </div>
          <div class="card-body">
            <div class="status-stacked-bar">${stackedBar}</div>
            <div style="display:grid;grid-template-columns:repeat(2, 1fr);gap:8px;">
              ${statusGrid}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><span>マイルストーン</span></div>
          <div class="card-body">${milestoneList}</div>
        </div>

        <div class="card">
          <div class="card-header"><span>カテゴリー</span></div>
          <div class="card-body">${catList}</div>
        </div>
      </div>
    </div>
  `;
  bindStarButtons(container);
}
