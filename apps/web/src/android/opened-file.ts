import type { FileRecord } from "@suiteleaf/core";

// Hand the file to the editor without another provider read or putting its contents in history.
let openedFile: FileRecord | undefined;

export function stageAndroidFile(record: FileRecord) {
  openedFile = record;
}

export function takeAndroidFile(id: string | undefined) {
  if (!openedFile || openedFile.file.id !== id) return;
  const record = openedFile;
  openedFile = undefined;
  return record;
}
