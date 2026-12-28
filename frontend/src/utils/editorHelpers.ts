import { getExtension } from './format';

export interface StructuredValidationResult {
  kind: 'json' | 'yaml';
  valid: boolean;
  error: string | null;
  line?: number;
}

export function isMarkdownFile(filename: string): boolean {
  const ext = getExtension(filename);
  return ext === 'md' || ext === 'markdown';
}

export function validateStructuredText(
  filename: string,
  content: string
): StructuredValidationResult | null {
  const ext = getExtension(filename);

  if (ext === 'json') {
    if (!content.trim()) {
      return { kind: 'json', valid: false, error: 'JSON vacío' };
    }
    try {
      JSON.parse(content);
      return { kind: 'json', valid: true, error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'JSON inválido';
      return { kind: 'json', valid: false, error: msg };
    }
  }

  if (ext === 'yml' || ext === 'yaml') {
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      if (/^ *\t/.test(raw)) {
        return {
          kind: 'yaml',
          valid: false,
          error: `Línea ${i + 1}: YAML no permite tabulaciones para indentar`,
          line: i + 1,
        };
      }

      if (trimmed.startsWith(':')) {
        return {
          kind: 'yaml',
          valid: false,
          error: `Línea ${i + 1}: clave vacía inválida`,
          line: i + 1,
        };
      }

      // Comprobación simple de comillas sin cerrar (ignorando comentarios fuera de comillas)
      let inSingle = false;
      let inDouble = false;
      let escaped = false;
      for (let c = 0; c < raw.length; c += 1) {
        const ch = raw[c];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (inDouble && ch === '\\') {
          escaped = true;
          continue;
        }
        if (ch === "'" && !inDouble) {
          inSingle = !inSingle;
        } else if (ch === '"' && !inSingle) {
          inDouble = !inDouble;
        } else if (ch === '#' && !inSingle && !inDouble && (c === 0 || /\s/.test(raw[c - 1]))) {
          break;
        }
      }
      if (inSingle || inDouble) {
        return {
          kind: 'yaml',
          valid: false,
          error: `Línea ${i + 1}: comilla sin cerrar`,
          line: i + 1,
        };
      }
    }
    return { kind: 'yaml', valid: true, error: null };
  }

  return null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInlineMarkdown(escapedLine: string): string {
  let out = escapedLine;
  // Código inline
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Enlaces seguros http(s)://
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  // Negrita y cursiva
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  out = out.replace(/_([^_]+)_/g, '<em>$1</em>');
  return out;
}

export function renderMarkdownToSafeHtml(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];
  let inCode = false;
  let codeLang = '';
  let codeLines: string[] = [];
  let listType: 'ul' | 'ol' | null = null;

  const closeList = () => {
    if (listType) {
      html.push(`</${listType}>`);
      listType = null;
    }
  };

  for (const raw of lines) {
    const fence = raw.match(/^```([\w-]*)\s*$/);
    if (fence) {
      closeList();
      if (!inCode) {
        inCode = true;
        codeLang = escapeHtml(fence[1] || '');
        codeLines = [];
      } else {
        const cls = codeLang ? ` class="language-${codeLang}"` : '';
        html.push(`<pre><code${cls}>${codeLines.join('\n')}</code></pre>`);
        inCode = false;
        codeLang = '';
        codeLines = [];
      }
      continue;
    }

    if (inCode) {
      codeLines.push(escapeHtml(raw));
      continue;
    }

    const trimmed = raw.trim();
    if (!trimmed) {
      closeList();
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeList();
      html.push('<hr />');
      continue;
    }

    const heading = raw.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      closeList();
      const lvl = heading[1].length;
      html.push(`<h${lvl}>${formatInlineMarkdown(escapeHtml(heading[2]))}</h${lvl}>`);
      continue;
    }

    const quote = raw.match(/^>\s?(.*)$/);
    if (quote) {
      closeList();
      html.push(`<blockquote>${formatInlineMarkdown(escapeHtml(quote[1]))}</blockquote>`);
      continue;
    }

    const ul = raw.match(/^\s*[-*+]\s+(.*)$/);
    if (ul) {
      if (listType !== 'ul') {
        closeList();
        html.push('<ul>');
        listType = 'ul';
      }
      html.push(`<li>${formatInlineMarkdown(escapeHtml(ul[1]))}</li>`);
      continue;
    }

    const ol = raw.match(/^\s*\d+\.\s+(.*)$/);
    if (ol) {
      if (listType !== 'ol') {
        closeList();
        html.push('<ol>');
        listType = 'ol';
      }
      html.push(`<li>${formatInlineMarkdown(escapeHtml(ol[1]))}</li>`);
      continue;
    }

    closeList();
    html.push(`<p>${formatInlineMarkdown(escapeHtml(trimmed))}</p>`);
  }

  closeList();
  if (inCode) {
    html.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
  }
  return html.join('\n');
}
