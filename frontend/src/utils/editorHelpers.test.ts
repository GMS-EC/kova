import { describe, expect, it } from 'vitest';
import {
  isMarkdownFile,
  renderMarkdownToSafeHtml,
  validateStructuredText,
} from './editorHelpers';

describe('validateStructuredText', () => {
  it('validates JSON correctly', () => {
    expect(validateStructuredText('config.json', '{"a": 1}')).toEqual({
      kind: 'json',
      valid: true,
      error: null,
    });
    const bad = validateStructuredText('config.json', '{"a": }');
    expect(bad?.kind).toBe('json');
    expect(bad?.valid).toBe(false);
    expect(bad?.error).toBeTruthy();
  });

  it('validates YAML indentation tabs and unclosed quotes', () => {
    expect(validateStructuredText('docker-compose.yml', 'services:\n  kova:\n    image: test')).toEqual({
      kind: 'yaml',
      valid: true,
      error: null,
    });
    const tabErr = validateStructuredText('a.yaml', 'services:\n\tkova: true');
    expect(tabErr?.valid).toBe(false);
    expect(tabErr?.line).toBe(2);

    const quoteErr = validateStructuredText('a.yml', 'name: "unclosed');
    expect(quoteErr?.valid).toBe(false);
    expect(quoteErr?.line).toBe(1);
  });

  it('returns null for unsupported extensions', () => {
    expect(validateStructuredText('notes.txt', 'hello')).toBeNull();
  });
});

describe('renderMarkdownToSafeHtml', () => {
  it('detects markdown files', () => {
    expect(isMarkdownFile('README.md')).toBe(true);
    expect(isMarkdownFile('doc.markdown')).toBe(true);
    expect(isMarkdownFile('doc.txt')).toBe(false);
  });

  it('escapes raw HTML to prevent XSS while rendering markdown', () => {
    const md = [
      '# Hola',
      '',
      '**Negrita** y `codigo` con <script>alert(1)</script>',
      '',
      '- item 1',
      '- [Kova](https://example.com)',
      '- [evil](javascript:alert(1))',
    ].join('\n');

    const html = renderMarkdownToSafeHtml(md);
    expect(html).toContain('<h1>Hola</h1>');
    expect(html).toContain('<strong>Negrita</strong>');
    expect(html).toContain('<code>codigo</code>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">Kova</a>');
    expect(html).not.toContain('href="javascript:');
  });
});
