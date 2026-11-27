/**
 * HTML → simplified Markdown (SPEC 10.8).
 * Allowed: paragraphs, `##` headings, lists, bold, links, line breaks. Everything else
 * (images, colors, underline, tables, scripts) is dropped or flattened to plain text.
 *
 * A single `<br>` becomes a plain "\n" (not Markdown's "two trailing spaces"), so AI translation
 * can't silently lose it; two or more `<br>` in a row become "\n\n" (a paragraph break).
 * The frontend renders with `breaks: true`.
 */
import TurndownService from 'turndown';

export const MAX_BODY_CHARS = 20_000;
export const TRUNCATED_NOTE = '（內容過長，請開啟原文）';

/**
 * turndown merges adjacent newlines coming from separate rules (`<br><br>` → one "\n"), which
 * loses the blank line sites put between paragraphs. Each `<br>` emits this placeholder instead,
 * resolved after conversion: one `<br>` → "\n", two or more in a row → "\n\n" (paragraph break).
 */
const BR = '';

export interface HtmlToMarkdownOptions {
  /** Used to turn relative links into absolute ones. */
  baseUrl: string;
  maxChars?: number;
}

function createService(baseUrl: string): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    bulletListMarker: '-',
    strongDelimiter: '**',
    emDelimiter: '_',
    linkStyle: 'inlined',
  });

  // Custom rules beat turndown's built-in ones; `remove()` does not, so drop media with a rule.
  const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'IMG', 'PICTURE', 'VIDEO', 'AUDIO', 'SVG', 'FORM', 'BUTTON']);
  td.addRule('dropMedia', {
    filter: (node) => DROP.has(node.nodeName.toUpperCase()),
    replacement: () => '',
  });

  // turndown escapes every `[`, `]`, `-`, `+`, `.`… which turns 「[福岡]」 into 「\[福岡\]」 and
  // pollutes AI input and search. Only escape what would actually change the structure.
  td.escape = escapeMarkdown;

  // Collapse all heading levels to `##`.
  td.addRule('heading', {
    filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
    replacement: (content) => {
      const text = content.replace(new RegExp(`[\\n${BR}]+`, 'g'), ' ').trim();
      return text ? `\n\n## ${text}\n\n` : '';
    },
  });

  td.addRule('lineBreak', { filter: 'br', replacement: () => BR });

  // Italic / underline / strike / code are not allowed: keep only the text.
  td.addRule('flatten', {
    filter: ['em', 'i', 'u', 's', 'del', 'code', 'mark', 'small', 'sub', 'sup'],
    replacement: (content) => content,
  });

  td.addRule('link', {
    filter: (node) => node.nodeName === 'A' && !!node.getAttribute('href'),
    replacement: (content, node) => {
      const text = content.trim();
      const href = absoluteHttpUrl((node as HTMLElement).getAttribute('href') ?? '', baseUrl);
      if (!href) return text;
      return text ? `[${text}](${href})` : '';
    },
  });

  // Tables, blockquotes, code blocks → plain paragraphs.
  td.addRule('blockFlatten', {
    filter: ['table', 'blockquote', 'pre'],
    replacement: (content) => `\n\n${content.trim()}\n\n`,
  });
  td.addRule('cell', {
    filter: ['th', 'td'],
    replacement: (content) => `${content.trim()} `,
  });
  td.addRule('row', {
    filter: 'tr',
    replacement: (content) => `${content.trim()}\n`,
  });

  td.addRule('hr', { filter: 'hr', replacement: () => '\n\n' });

  return td;
}

/**
 * Escapes only what would change the Markdown structure of plain text:
 * `\`, `*`, backticks, `_` that is not inside a word (`TOMORROW_X_TOGETHER` stays as is),
 * line-start `>`, line-start `#` that would form a heading (`#TXT` hashtags stay as is),
 * line-start `-`/`+`/`1.` list markers, and `](` that would form a link.
 */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/([*`])/g, '\\$1')
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
    .replace(/^(\s*)>/gm, '$1\\>')
    .replace(/^(\s*)(#{1,6})(\s|$)/gm, '$1\\$2$3')
    .replace(/^(\s*)([-+])(\s)/gm, '$1\\$2$3')
    .replace(/^(\s*\d+)\.(\s)/gm, '$1\\.$2')
    .replace(/\]\(/g, ']\\(');
}

const BARE_URL = /https?:\/\/[^\s<>()\[\]"'`]+[^\s<>()\[\]"'`.,;:!?、。」』）]/g;

/**
 * Plain text (e.g. a YouTube description) → simplified Markdown (SPEC 10.8):
 * every line break kept as "\n", blank lines as paragraph breaks, bare http(s) URLs
 * turned into links, everything else escaped so it renders as the original text.
 */
export function textToMarkdown(text: string, opts: { maxChars?: number } = {}): string {
  const normalized = text
    .replace(/\r\n?/g, '\n')
    .replace(/ /g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // Swap URLs for placeholders so escaping sees whole lines, then put them back as links.
  const urls: string[] = [];
  const masked = normalized.replace(BARE_URL, (u) => `${urls.push(u) - 1}`);
  const out = escapeMarkdown(masked).replace(/(\d+)/g, (_, i: string) => {
    const u = urls[Number(i)] ?? '';
    return `[${u}](${u})`;
  });
  return truncate(out, opts.maxChars ?? MAX_BODY_CHARS);
}

/** Returns an absolute http(s) URL, or null for javascript:, mailto:, invalid, etc. */
export function absoluteHttpUrl(href: string, baseUrl: string): string | null {
  try {
    const u = new URL(href.trim(), baseUrl);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function htmlToMarkdown(html: string, opts: HtmlToMarkdownOptions): string {
  const md = createService(opts.baseUrl).turndown(html);
  const cleaned = md
    .replace(new RegExp(`[ \\t]*${BR}(?:[ \\t]*${BR})+[ \\t]*`, 'g'), '\n\n')
    .replace(new RegExp(`[ \\t]*${BR}[ \\t]*`, 'g'), '\n')
    .replace(/ /g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return truncate(cleaned, opts.maxChars ?? MAX_BODY_CHARS);
}

export function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - TRUNCATED_NOTE.length - 2).trimEnd()}\n\n${TRUNCATED_NOTE}`;
}
