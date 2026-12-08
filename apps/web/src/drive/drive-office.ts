import { kindFromName, type SuiteFile } from "@suiteleaf/core";
import { exportTabSections } from "../editors/doc-export-tabs";
import { drive, openDriveFile, type DriveItem } from "../node-client";

const extensions = { doc: "docx", sheet: "xlsx", slide: "pptx" } as const;
const officeTypes = {
  docx: "wordprocessingml.document",
  xlsx: "spreadsheetml.sheet",
  pptx: "presentationml.presentation",
};
const officeMimePrefix = "application/vnd.openxmlformats-officedocument.";

export function officeMimeForName(name: string): string | undefined {
  const extension = name.split(".").pop()?.toLowerCase();
  if (!name.includes(".") || (extension !== "docx" && extension !== "xlsx" && extension !== "pptx"))
    return undefined;
  return officeMimePrefix + officeTypes[extension];
}

export function canConvertToOffice(item: DriveItem): boolean {
  if (item.kind !== "file") return false;
  const kind = kindFromName(item.name);
  return kind === null || kind === "doc" || kind === "sheet" || kind === "slide";
}

async function exportOffice(
  file: Extract<SuiteFile, { kind: keyof typeof extensions }>,
  itemId: string,
): Promise<Uint8Array> {
  switch (file.kind) {
    case "doc": {
      const { exportReviewedDocx } = await import("@suiteleaf/core/review-docx");
      const sections = exportTabSections({ title: file.tabTitle, content: file.content }, file.tabs);
      return exportReviewedDocx({
        title: file.title,
        content: file.content,
        ...(sections[0]?.label && {
          sections: sections.map(({ label, content }) => ({ title: label, content })),
        }),
      });
    }
    case "sheet": {
      const { exportXlsx } = await import("@suiteleaf/core/xlsx-export");
      return exportXlsx(file);
    }
    case "slide": {
      const [{ exportPptx }, { mediaBlobStore }] = await Promise.all([
        import("@suiteleaf/core/pptx-export"),
        import("../media-blob-store"),
      ]);
      const content = await mediaBlobStore.materialize(file.content, itemId);
      return exportPptx({ ...file, content });
    }
  }
}

export async function convertDriveFileToOffice(target: DriveItem): Promise<void> {
  const { file } = await openDriveFile(target);
  if (file.kind === "drawing" || file.kind === "form")
    throw new Error("This SuiteLeaf file type has no MS Office export.");

  const extension = extensions[file.kind];
  const name = `${target.name.slice(0, target.name.lastIndexOf("."))}.${extension}`;
  const mime = officeMimePrefix + officeTypes[extension];
  const output = new Blob([new Uint8Array(await exportOffice(file, target.id))], { type: mime });
  const item = await drive.create({ name, parentId: target.parentId, kind: "file", mime });
  try {
    await drive.write(item.id, output, mime);
  } catch (error) {
    // A lost response can still mean the upload committed. Only trash an empty item.
    const saved = await drive.get(item.id).catch(() => null);
    if (saved?.headVersionId) return;
    if (saved) await drive.update(item.id, { trashed: true }).catch(() => {});
    throw error;
  }
}
