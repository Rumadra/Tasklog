import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { esc, state } from './api.ts';

marked.setOptions({
  gfm: true,
  breaks: true,
});

marked.use({
  extensions: [
    {
      name: 'wikiLink',
      level: 'inline',
      start: (src) => src.indexOf('[['),
      tokenizer(src) {
        const match = /^\[\[([^[\]\n]+)\]\]/.exec(src);
        const projectKey = state.currentProject?.project_key;
        if (!match?.[1]?.trim() || !projectKey) return undefined;
        return { type: 'wikiLink', raw: match[0], page: match[1].trim(), projectKey };
      },
      renderer(token) {
        const path = `/projects/${encodeURIComponent(token.projectKey)}/wiki?page=${encodeURIComponent(token.page)}`;
        return `<a href="${path}" data-nav="${path}" class="wiki-link">${esc(token.page)}</a>`;
      },
    },
  ],
});

function renderInnerMarkdown(text: string, allowExternalImages: boolean): string {
  let html = marked.parse(text) as string;
  // Auto-link issue keys (e.g. TASK-12) outside of HTML tags/attributes
  html = html.replace(/(>[^<]*)/g, (seg) =>
    seg
      .replace(/\b([A-Z][A-Z0-9_]{1,19}-\d+)\b/g, '<a href="/view/$1" class="issue-ref" data-nav="/view/$1">$1</a>')
      .replace(/(^|[\s(])@([a-zA-Z0-9_.-]{2,32})/g, '$1<span class="mention">@$2</span>')
  );
  let clean = DOMPurify.sanitize(html, {
    ADD_ATTR: ['data-nav', 'target', 'rel', 'open'],
    ADD_TAGS: ['details', 'summary'],
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'option', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['style', 'id', 'name', 'action'],
    ALLOW_DATA_ATTR: false,
  });
  if (typeof document !== 'undefined') {
    const tpl = document.createElement('template');
    tpl.innerHTML = clean;
    tpl.content.querySelectorAll('[data-nav]').forEach((el) => {
      const nav = el.getAttribute('data-nav') || '';
      if (!nav.startsWith('/') || nav.startsWith('//')) el.removeAttribute('data-nav');
    });
    if (!allowExternalImages) {
      tpl.content.querySelectorAll('img').forEach((img) => {
        const src = (img.getAttribute('src') || '').trim();
        if (!src.startsWith('/') && !/^data:image\/[a-z0-9.+-]+;/i.test(src)) {
          img.remove();
        }
      });
    }
    clean = tpl.innerHTML;
  }
  return clean;
}

/**
 * Package-backed Markdown renderer (marked + DOMPurify) with extensions:
 * - :::details Title ... ::: collapsible toggle blocks
 * - Auto-linking for issue keys (TASK-12) and @mentions
 * - [[Page name]] links to a wiki page of the open project
 */
export function renderMarkdown(raw: unknown, { allowExternalImages = true }: { allowExternalImages?: boolean } = {}): string {
  if (!raw) return '<p class="text-muted">（記述なし）</p>';
  const normalized = String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/TASKLOGDETAILBLOCK\d+END/g, '');

  const detailBlocks: string[] = [];
  const withPlaceholders = normalized.replace(/:::details\s*(.*)\n([\s\S]*?):::/g, (_, title, body) => {
    const idx = detailBlocks.length;
    detailBlocks.push(
      `<details class="fold-toggle"><summary>${esc(title.trim() || '詳細を表示')}</summary><div class="fold-toggle-body">${renderInnerMarkdown(body.trim(), allowExternalImages)}</div></details>`
    );
    return `\n\nTASKLOGDETAILBLOCK${idx}END\n\n`;
  });

  let html = renderInnerMarkdown(withPlaceholders, allowExternalImages);
  detailBlocks.forEach((blk, idx) => {
    // A function, because a replacement string would expand `$'` and `$&` written in the block after it was sanitized.
    html = html.replace(new RegExp(`<p>TASKLOGDETAILBLOCK${idx}END</p>|TASKLOGDETAILBLOCK${idx}END`, 'g'), () => blk);
  });
  return html;
}
