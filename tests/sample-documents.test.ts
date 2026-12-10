import { describe, expect, it, vi } from "vitest";
import { fileSchema } from "../packages/core/src";
import {
  buildShowcaseSampleDocuments,
  createSampleDocumentsAtRoot,
  SHOWCASE_SAMPLE_DOCUMENTS,
} from "../apps/web/src/sample-documents";
import * as driveFiles from "../apps/web/src/drive/drive-files";

describe("showcase sample documents", () => {
  it("validates every showcase sample document against fileSchema", () => {
    const docs = buildShowcaseSampleDocuments();
    expect(docs).toHaveLength(SHOWCASE_SAMPLE_DOCUMENTS.length);
    expect(docs.length).toBeGreaterThanOrEqual(5);

    const kinds = new Set(docs.map((d) => d.kind));
    expect(kinds).toEqual(new Set(["doc", "sheet", "slide", "drawing"]));

    for (const doc of docs) {
      expect(() => fileSchema.parse(doc)).not.toThrow();
    }

    const launchDoc = docs.find((d) => d.kind === "doc");
    expect(launchDoc?.kind === "doc" && launchDoc.tabs?.length).toBeGreaterThanOrEqual(2);

    const revenueSheet = docs.find((d) => d.kind === "sheet");
    expect(revenueSheet?.kind === "sheet" && revenueSheet.content.charts.length).toBeGreaterThanOrEqual(2);
    expect(revenueSheet?.kind === "sheet" && revenueSheet.content.pivots.length).toBeGreaterThanOrEqual(1);

    const keynote = docs.find((d) => d.kind === "slide");
    expect(keynote?.kind === "slide" && keynote.content.slideOrder.length).toBe(5);
  });

  it("creates sample documents at the root of SuiteDrive (folderId = null)", async () => {
    const spy = vi
      .spyOn(driveFiles, "keepCreated")
      .mockImplementation(async (file) => ({ file }));

    try {
      const createdLocal = await createSampleDocumentsAtRoot(false);
      expect(createdLocal).toHaveLength(SHOWCASE_SAMPLE_DOCUMENTS.length);
      expect(spy).toHaveBeenCalledTimes(SHOWCASE_SAMPLE_DOCUMENTS.length);
      for (const call of spy.mock.calls) {
        expect(call[1]).toBeNull();
        expect(call[2]).toBe(false);
      }

      spy.mockClear();

      const createdCluster = await createSampleDocumentsAtRoot(true);
      expect(createdCluster).toHaveLength(SHOWCASE_SAMPLE_DOCUMENTS.length);
      expect(spy).toHaveBeenCalledTimes(SHOWCASE_SAMPLE_DOCUMENTS.length);
      for (const call of spy.mock.calls) {
        expect(call[1]).toBeNull();
        expect(call[2]).toBe(true);
      }
    } finally {
      spy.mockRestore();
    }
  });
});
