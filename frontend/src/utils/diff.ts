export type DiffRowType = 'equal' | 'add' | 'remove';

export interface DiffRow {
  type: DiffRowType;
  leftLine: number | null;
  rightLine: number | null;
  text: string;
}

export interface DiffResult {
  rows: DiffRow[];
  stats: {
    added: number;
    removed: number;
    unchanged: number;
  };
}

export function computeLineDiff(leftText: string, rightText: string): DiffResult {
  const a = leftText === '' ? [] : leftText.replace(/\r\n/g, '\n').split('\n');
  const b = rightText === '' ? [] : rightText.replace(/\r\n/g, '\n').split('\n');
  const n = a.length;
  const m = b.length;

  // Para evitar consumo excesivo de memoria en archivos enormes, recortamos prefijo/sufijo común primero
  let start = 0;
  while (start < n && start < m && a[start] === b[start]) start += 1;

  let endA = n;
  let endB = m;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }

  const rows: DiffRow[] = [];
  for (let i = 0; i < start; i += 1) {
    rows.push({ type: 'equal', leftLine: i + 1, rightLine: i + 1, text: a[i] });
  }

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const ma = midA.length;
  const mb = midB.length;

  if (ma * mb <= 1_000_000) {
    const cols = mb + 1;
    const dp = new Int32Array((ma + 1) * cols);
    for (let i = ma - 1; i >= 0; i -= 1) {
      for (let j = mb - 1; j >= 0; j -= 1) {
        if (midA[i] === midB[j]) {
          dp[i * cols + j] = dp[(i + 1) * cols + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * cols + j];
          const right = dp[i * cols + (j + 1)];
          dp[i * cols + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < ma && j < mb) {
      if (midA[i] === midB[j]) {
        rows.push({
          type: 'equal',
          leftLine: start + i + 1,
          rightLine: start + j + 1,
          text: midA[i],
        });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
        rows.push({ type: 'remove', leftLine: start + i + 1, rightLine: null, text: midA[i] });
        i += 1;
      } else {
        rows.push({ type: 'add', leftLine: null, rightLine: start + j + 1, text: midB[j] });
        j += 1;
      }
    }
    while (i < ma) {
      rows.push({ type: 'remove', leftLine: start + i + 1, rightLine: null, text: midA[i] });
      i += 1;
    }
    while (j < mb) {
      rows.push({ type: 'add', leftLine: null, rightLine: start + j + 1, text: midB[j] });
      j += 1;
    }
  } else {
    for (let i = 0; i < ma; i += 1) {
      rows.push({ type: 'remove', leftLine: start + i + 1, rightLine: null, text: midA[i] });
    }
    for (let j = 0; j < mb; j += 1) {
      rows.push({ type: 'add', leftLine: null, rightLine: start + j + 1, text: midB[j] });
    }
  }

  for (let i = 0; i < n - endA; i += 1) {
    rows.push({
      type: 'equal',
      leftLine: endA + i + 1,
      rightLine: endB + i + 1,
      text: a[endA + i],
    });
  }

  let added = 0;
  let removed = 0;
  let unchanged = 0;
  for (const r of rows) {
    if (r.type === 'add') added += 1;
    else if (r.type === 'remove') removed += 1;
    else unchanged += 1;
  }

  return { rows, stats: { added, removed, unchanged } };
}
