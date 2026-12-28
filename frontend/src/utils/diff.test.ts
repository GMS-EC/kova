import { describe, expect, it } from 'vitest';
import { computeLineDiff } from './diff';

describe('computeLineDiff', () => {
  it('handles identical texts', () => {
    const res = computeLineDiff('a\nb\nc', 'a\nb\nc');
    expect(res.stats).toEqual({ added: 0, removed: 0, unchanged: 3 });
    expect(res.rows.every((r) => r.type === 'equal')).toBe(true);
  });

  it('detects added, removed, and modified lines', () => {
    const res = computeLineDiff('line1\nold\nline3', 'line1\nnew\nline3\nline4');
    expect(res.stats).toEqual({ added: 2, removed: 1, unchanged: 2 });
    expect(res.rows.some((r) => r.type === 'remove' && r.text === 'old')).toBe(true);
    expect(res.rows.some((r) => r.type === 'add' && r.text === 'new')).toBe(true);
    expect(res.rows.some((r) => r.type === 'add' && r.text === 'line4')).toBe(true);
  });

  it('handles empty inputs', () => {
    const added = computeLineDiff('', 'x\ny');
    expect(added.stats).toEqual({ added: 2, removed: 0, unchanged: 0 });
    const removed = computeLineDiff('x', '');
    expect(removed.stats).toEqual({ added: 0, removed: 1, unchanged: 0 });
  });
});
