import { esc } from './api.js';

/**
 * Lightweight Markdown renderer with auto-linking for
 * issue keys (TASK-12) and @mentions.
 */
export function renderMarkdown(raw) {
  if (!raw) return '<p class="text-muted">（記述なし）</p>';
  const text = String(raw).replace(/\r\n/g, '\n');

  // Extract fenced code blocks first
  const codeBlocks = [];
  let work = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code class="lang-${esc(lang)}">${esc(code.trimEnd())}</code></pre>`);
    return `@@CODEBLOCK_${idx}@@`;
  });

  const lines = work.split('\n');
  const out = [];
  let inList = false;

  const formatInline = (line) => {
    let s = esc(line);
    // Inline code
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    // Markdown links [text](url)
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    // Bold **text**
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    // Italic *text*
    s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    // Strikethrough ~~text~~
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    // Issue keys (e.g. TASK-12)
    s = s.replace(/\b([A-Z][A-Z0-9_]{1,19}-\d+)\b/g, '<a href="/view/$1" class="issue-ref" data-nav="/view/$1">$1</a>');
    // @mentions
    s = s.replace(/(^|[\s(])@([a-zA-Z0-9_.-]{2,32})/g, '$1<span class="mention">@$2</span>');
    return s;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^@@CODEBLOCK_\d+@@$/.test(trimmed)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(trimmed);
      continue;
    }
    if (/^###\s+/.test(line)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h3>${formatInline(line.replace(/^###\s+/, ''))}</h3>`);
    } else if (/^##\s+/.test(line)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h2>${formatInline(line.replace(/^##\s+/, ''))}</h2>`);
    } else if (/^#\s+/.test(line)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<h1>${formatInline(line.replace(/^#\s+/, ''))}</h1>`);
    } else if (/^>\s?/.test(line)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<blockquote>${formatInline(line.replace(/^>\s?/, ''))}</blockquote>`);
    } else if (/^[-*]\s+\[([ xX])\]\s+/.test(line)) {
      if (!inList) { out.push('<ul>'); inList = true; }
      const checked = /^[-*]\s+\[[xX]\]/.test(line);
      const body = line.replace(/^[-*]\s+\[[ xX]\]\s+/, '');
      out.push(`<li style="list-style:none;"><input type="checkbox" disabled ${checked ? 'checked' : ''} /> ${formatInline(body)}</li>`);
    } else if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${formatInline(line.replace(/^([-*]|\d+\.)\s+/, ''))}</li>`);
    } else if (trimmed === '') {
      if (inList) { out.push('</ul>'); inList = false; }
    } else {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(`<p>${formatInline(line)}</p>`);
    }
  }
  if (inList) out.push('</ul>');

  let html = out.join('\n');
  codeBlocks.forEach((blk, idx) => {
    html = html.replace(`@@CODEBLOCK_${idx}@@`, blk);
  });
  return html;
}
