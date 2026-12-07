import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { esc } from './api.ts';

marked.setOptions({
  gfm: true,
  breaks: true,
});

function renderInnerMarkdown(text: string): string {
  let html = marked.parse(text) as string;
  // Auto-link issue keys (e.g. TASK-12) outside of HTML tags/attributes
  html = html.replace(/(>[^<]*)/g, (seg) =>
    seg
      .replace(/\b([A-Z][A-Z0-9_]{1,19}-\d+)\b/g, '<a href="/view/$1" class="issue-ref" data-nav="/view/$1">$1</a>')
      .replace(/(^|[\s(])@([a-zA-Z0-9_.-]{2,32})/g, '$1<span class="mention">@$2</span>')
  );
  return DOMPurify.sanitize(html, {
    ADD_ATTR: ['data-nav', 'target', 'rel', 'open'],
    ADD_TAGS: ['details', 'summary'],
  });
}

/**
 * Package-backed Markdown renderer (marked + DOMPurify) with extensions:
 * - :::details Title ... ::: collapsible toggle blocks
 * - Auto-linking for issue keys (TASK-12) and @mentions
 */
export function renderMarkdown(raw: unknown): string {
  if (!raw) return '<p class="text-muted">（記述なし）</p>';
  const normalized = String(raw).replace(/\r\n/g, '\n');

  const detailBlocks: string[] = [];
  const withPlaceholders = normalized.replace(/:::details\s*(.*)\n([\s\S]*?):::/g, (_, title, body) => {
    const idx = detailBlocks.length;
    detailBlocks.push(
      `<details class="fold-toggle"><summary>${esc(title.trim() || '詳細を表示')}</summary><div class="fold-toggle-body">${renderInnerMarkdown(body.trim())}</div></details>`
    );
    return `\n\nTASKLOGDETAILBLOCK${idx}END\n\n`;
  });

  let html = renderInnerMarkdown(withPlaceholders);
  detailBlocks.forEach((blk, idx) => {
    html = html.replace(new RegExp(`<p>TASKLOGDETAILBLOCK${idx}END</p>|TASKLOGDETAILBLOCK${idx}END`, 'g'), blk);
  });
  return html;
}
