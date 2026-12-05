export const state = {
  space: null,
  user: null,
  needsSetup: false,
  unreadNotifications: 0,
  projects: [],
  users: [],
  currentProject: null,
  projectMeta: null,
  sidebarCollapsed: false,
  priorities: [
    { id: 2, name: '高' },
    { id: 3, name: '中' },
    { id: 4, name: '低' },
  ],
  resolutions: [
    { id: 0, name: '対応済み' },
    { id: 1, name: '対応しない' },
    { id: 2, name: '無効' },
    { id: 3, name: '重複' },
    { id: 4, name: '再現しない' },
  ],
};

export async function api(path, options = {}) {
  const opts = {
    method: options.method || 'GET',
    headers: { ...(options.headers || {}) },
    credentials: 'same-origin',
  };
  if (options.body !== undefined && !(options.body instanceof FormData)) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(options.body);
  } else if (options.body instanceof FormData) {
    opts.body = options.body;
  }

  const res = await fetch(path, opts);
  const ct = res.headers.get('Content-Type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

export function toast(message, type = 'success') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

export function openModal(title, bodyHtml, onMount) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-box" role="dialog" aria-modal="true">
        <div class="modal-header">
          <span>${esc(title)}</span>
          <button class="icon-btn" id="modal-close-btn" title="閉じる">✕</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
      </div>
    </div>
  `;
  const close = () => {
    root.innerHTML = '';
  };
  root.querySelector('#modal-close-btn').onclick = close;
  root.querySelector('#modal-backdrop').onclick = (e) => {
    if (e.target.id === 'modal-backdrop') close();
  };
  if (onMount) onMount(root.querySelector('.modal-box'), close);
  return close;
}

export function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDateTime(str) {
  if (!str) return '';
  return String(str).replace('T', ' ').slice(0, 16);
}

export function formatDateShort(str) {
  if (!str) return '';
  return String(str).slice(0, 10);
}

export function isOverdue(dueDate, isClosed) {
  if (!dueDate || isClosed) return false;
  const today = new Date().toISOString().slice(0, 10);
  return dueDate < today;
}

export function priorityIconHtml(priorityId) {
  if (priorityId === 2) return '<span class="priority-icon priority-2" title="高">↑</span>';
  if (priorityId === 4) return '<span class="priority-icon priority-4" title="低">↓</span>';
  return '<span class="priority-icon priority-3" title="中">→</span>';
}

export function priorityLabel(priorityId) {
  return priorityId === 2 ? '高' : priorityId === 4 ? '低' : '中';
}

export function avatarHtml(name, color = '#4CAF93', sizeClass = '') {
  const initial = (name || '?').trim().slice(0, 1).toUpperCase();
  return `<span class="avatar ${sizeClass}" style="background:${esc(color)}" title="${esc(name || '')}">${esc(initial)}</span>`;
}

export function activityBadge(type) {
  const map = {
    1: { label: '追加', color: '#5EB5A6' },
    2: { label: '更新', color: '#4488C5' },
    3: { label: 'コメント', color: '#7EA800' },
    4: { label: '削除', color: '#ED8077' },
    5: { label: 'Wiki追加', color: '#5EB5A6' },
    6: { label: 'Wiki更新', color: '#4488C5' },
    8: { label: 'ファイル', color: '#FF9200' },
    12: { label: 'Gitプッシュ', color: '#8E6CEF' },
    18: { label: 'PR作成', color: '#E86C9A' },
    19: { label: 'PR更新', color: '#7C69EF' },
  };
  const info = map[type] || { label: '更新', color: '#4488C5' };
  return `<span class="pill pill-action" style="background:${info.color}">${info.label}</span>`;
}

export function navigate(path) {
  if (location.pathname + location.search !== path) {
    history.pushState({}, '', path);
  }
  window.dispatchEvent(new CustomEvent('tasklog:navigate'));
}

export const ICONS = {
  home: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/></svg>`,
  plus: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>`,
  issues: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h10M7 17h6"/></svg>`,
  board: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="11" rx="1"/><rect x="17" y="4" width="4" height="14" rx="1"/></svg>`,
  gantt: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h10M7 12h12M5 18h9"/><path d="M3 4v16"/></svg>`,
  wiki: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 5h16v14H4z"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>`,
  files: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h6l2 2h10v11H3z"/></svg>`,
  git: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M6 8.5v7M18 8.5c0 4-4 5-12 5"/></svg>`,
  settings: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  bell: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  search: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>`,
  menu: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M3 12h18M3 18h18"/></svg>`,
};
