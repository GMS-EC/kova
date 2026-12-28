export interface DroppedFileEntry {
  file: File;
  relativePath: string;
}

async function readEntryRecursively(entry: FileSystemEntry, prefix = ''): Promise<DroppedFileEntry[]> {
  if (entry.isFile) {
    return new Promise((resolve) => {
      (entry as FileSystemFileEntry).file(
        (file) => {
          const rel = prefix ? `${prefix}/${file.name}` : file.name;
          resolve([{ file, relativePath: rel }]);
        },
        () => resolve([])
      );
    });
  }

  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const allEntries: FileSystemEntry[] = [];

    const readBatch = (): Promise<FileSystemEntry[]> =>
      new Promise((resolve) => {
        reader.readEntries(
          (batch) => resolve(batch),
          () => resolve([])
        );
      });

    while (true) {
      const batch = await readBatch();
      if (!batch.length) break;
      allEntries.push(...batch);
    }

    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const nested: DroppedFileEntry[] = [];
    for (const child of allEntries) {
      const sub = await readEntryRecursively(child, nextPrefix);
      nested.push(...sub);
    }
    return nested;
  }

  return [];
}

export async function extractDroppedEntries(dataTransfer: DataTransfer): Promise<DroppedFileEntry[]> {
  const items = dataTransfer.items;
  if (items && items.length > 0 && typeof items[0].webkitGetAsEntry === 'function') {
    const results: DroppedFileEntry[] = [];
    const entries: FileSystemEntry[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const entry = items[i].webkitGetAsEntry();
      if (entry) entries.push(entry);
    }
    for (const entry of entries) {
      const sub = await readEntryRecursively(entry);
      results.push(...sub);
    }
    return results;
  }

  return Array.from(dataTransfer.files).map((file) => ({
    file,
    relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
  }));
}
