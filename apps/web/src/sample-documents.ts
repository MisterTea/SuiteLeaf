import {
  createFile,
  type DocFile,
  type DrawingFile,
  type JsonNode,
  type SheetFile,
  type SlideFile,
  type SuiteFile,
} from "@suiteleaf/core";
import { keepCreated } from "./drive/drive-files";

export interface SampleDocumentInfo {
  id: string;
  title: string;
  kind: SuiteFile["kind"];
  summary: string;
  create: () => SuiteFile;
}

type CellStyle = {
  bl?: number;
  it?: number;
  fs?: number;
  ht?: number;
  cl?: { rgb: string };
  bg?: { rgb: string };
  n?: { pattern: string };
};

type CellSpec =
  | string
  | number
  | { f: string; s?: CellStyle }
  | { v: string | number; s?: CellStyle };

function t(text: string, marks?: JsonNode["marks"]): JsonNode {
  return marks ? { type: "text", text, marks } : { type: "text", text };
}

function p(...content: JsonNode[]): JsonNode {
  return content.length ? { type: "paragraph", content } : { type: "paragraph" };
}

function h(level: number, text: string): JsonNode {
  return { type: "heading", attrs: { level }, content: [t(text)] };
}

function bulletList(items: JsonNode[][]): JsonNode {
  return {
    type: "bulletList",
    content: items.map((content) => ({
      type: "listItem",
      content: [p(...content)],
    })),
  };
}

function orderedList(items: JsonNode[][]): JsonNode {
  return {
    type: "orderedList",
    content: items.map((content) => ({
      type: "listItem",
      content: [p(...content)],
    })),
  };
}

function docTable(headers: string[], rows: string[][]): JsonNode {
  return {
    type: "table",
    content: [
      {
        type: "tableRow",
        content: headers.map((header) => ({
          type: "tableHeader",
          content: [p(t(header, [{ type: "bold" }]))],
        })),
      },
      ...rows.map((row) => ({
        type: "tableRow",
        content: row.map((cell) => ({
          type: "tableCell",
          content: [p(t(cell))],
        })),
      })),
    ],
  };
}

/** Rich multi-tab strategy brief showcasing Docs typography, tables, callouts, and tabs. */
export function showcaseLaunchBriefDoc(): DocFile {
  const file = createFile("doc", "SuiteLeaf Product Launch Brief") as DocFile;
  file.properties = {
    author: "Aurora Product Team",
    subject: "Q4 Platform Launch & Architecture Brief",
    keywords: ["launch", "strategy", "local-first", "suiteleaf"],
    category: "Product Strategy",
    description:
      "Multi-tab launch brief demonstrating SuiteLeaf Docs tables, callouts, formatting, and document tabs.",
  };
  file.tabTitle = "Executive Summary";
  file.content = {
    type: "doc",
    content: [
      h(1, "Aurora Q4 Product Launch Brief"),
      p(
        t("Prepared by ", [{ type: "italic" }]),
        t("Aurora Product & Design", [{ type: "bold" }, { type: "italic" }]),
        t(" · Target Release: Q4 · Status: ", [{ type: "italic" }]),
        t("Ready for Review", [
          { type: "bold" },
          { type: "highlight", attrs: { color: "#dcfce7" } },
        ]),
      ),
      {
        type: "blockquote",
        content: [
          p(
            t("Core thesis: ", [{ type: "bold" }]),
            t(
              "Teams should never have to choose between local-first speed, Microsoft Office fidelity, and real-time multiplayer collaboration.",
            ),
          ),
        ],
      },
      h(2, "1. Launch Objectives"),
      bulletList([
        [
          t("Zero-friction onboarding: ", [{ type: "bold" }]),
          t("Users open, edit, and export DOCX, XLSX, and PPTX files in under 2 seconds."),
        ],
        [
          t("Unified workspace: ", [{ type: "bold" }]),
          t("Docs, Sheets, Slides, and Vector Drawings live side by side in SuiteDrive."),
        ],
        [
          t("Private by default: ", [{ type: "bold" }]),
          t("All local files remain on-device until explicitly synced to a self-hosted cluster."),
        ],
      ]),
      h(2, "2. Launch Milestones"),
      docTable(
        ["Milestone", "Owner", "Target Date", "Status"],
        [
          ["Office Format Parity Audit", "Core Engine", "Oct 14", "Complete"],
          ["Desktop & Web Beta", "Product & QA", "Nov 02", "In Progress"],
          ["Cluster P2P Sync Hardening", "Distributed Systems", "Nov 18", "On Track"],
          ["General Availability (v1.0)", "Launch Team", "Dec 05", "Scheduled"],
        ],
      ),
      { type: "horizontalRule" },
      h(2, "3. Key Performance Targets"),
      orderedList([
        [
          t("Cold document open latency below "),
          t("150ms", [{ type: "code" }]),
          t(" for standard 20-page specifications."),
        ],
        [
          t("Formula recalculation throughput above "),
          t("50,000 cells/sec", [{ type: "code" }]),
          t(" with zero UI jank."),
        ],
        [
          t("100% lossless round-trip fidelity on core Office styles and tables."),
        ],
      ]),
    ],
  };
  file.tabs = [
    {
      id: "tab-architecture",
      title: "Technical Notes",
      content: {
        type: "doc",
        content: [
          h(1, "Technical Architecture Notes"),
          p(
            t(
              "SuiteLeaf separates document editing from storage transport so the exact same editors run in the browser, Electron desktop, and self-hosted clusters.",
            ),
          ),
          h(2, "Runtime Modes"),
          docTable(
            ["Mode", "Persistence", "Collaboration", "AI Inference"],
            [
              ["Serverless", "IndexedDB", "Local-only", "WebGPU / WASM"],
              ["Desktop", "Local FS + SQLite", "Local + Export", "node-llama-cpp / API"],
              ["Cluster", "SuiteDB + SuiteDrive", "CRDT + Presence", "AI Sidecar / API"],
            ],
          ),
          h(2, "Data Integrity"),
          p(
            t("Blobs are content-addressed with "),
            t("BLAKE3", [{ type: "code" }]),
            t(" hashes and replicated with Hybrid Logical Clock (HLC) causal ordering."),
          ),
        ],
      },
    },
    {
      id: "tab-checklist",
      title: "Launch Checklist",
      content: {
        type: "doc",
        content: [
          h(1, "Pre-Launch Readiness Checklist"),
          bulletList([
            [t("Verify DOCX, XLSX, and PPTX export round-trips across Office and LibreOffice.")],
            [t("Confirm offline editing queue flushes cleanly upon reconnect.")],
            [t("Publish updated documentation, storyboards, and sample workspace pack.")],
            [t("Run full CI matrix across macOS, Windows, and Linux builds.")],
          ]),
        ],
      },
    },
  ];
  return file;
}

function buildCellData(rows: CellSpec[][]) {
  return Object.fromEntries(
    rows.map((row, r) => [
      r,
      Object.fromEntries(
        row.flatMap((spec, c) => {
          if (spec === "") return [];
          const cell =
            typeof spec === "number"
              ? { v: spec, t: 2 }
              : typeof spec === "string"
                ? { v: spec, t: 1 }
                : "f" in spec
                  ? { f: spec.f, ...(spec.s ? { s: spec.s } : {}) }
                  : {
                      v: spec.v,
                      t: typeof spec.v === "number" ? 2 : 1,
                      ...(spec.s ? { s: spec.s } : {}),
                    };
          return [[c, cell] as const];
        }),
      ),
    ]),
  );
}

/** Multi-sheet financial model showcasing live formulas, formatting, embedded charts, and pivot table. */
export function showcaseRevenueModelSheet(): SheetFile {
  const file = createFile("sheet", "Q4 Revenue & Unit Economics") as SheetFile;
  const forecastId = file.content.workbook.sheetOrder[0];
  const regionalId = "sheet-regional";
  const pivotSheetId = "sheet-region-pivot";

  const headerStyle: CellStyle = {
    bl: 1,
    bg: { rgb: "#e6f4ea" },
    cl: { rgb: "#0f5132" },
  };
  const sectionStyle: CellStyle = {
    bl: 1,
    bg: { rgb: "#f1f5f9" },
    cl: { rgb: "#0f172a" },
  };
  const money: CellStyle = { n: { pattern: '"$"#,##0' }, ht: 3 };
  const moneyBold: CellStyle = {
    ...money,
    bl: 1,
    bg: { rgb: "#f8fafc" },
    cl: { rgb: "#0f172a" },
  };
  const pct: CellStyle = { n: { pattern: "0.0%" }, ht: 3, bl: 1 };

  const forecastRows: CellSpec[][] = [
    [
      { v: "Metric", s: headerStyle },
      { v: "Q1", s: headerStyle },
      { v: "Q2", s: headerStyle },
      { v: "Q3", s: headerStyle },
      { v: "Q4", s: headerStyle },
      { v: "FY Total", s: headerStyle },
    ],
    [
      { v: "Subscriptions", s: { bl: 1 } },
      { v: 820000, s: money },
      { v: 960000, s: money },
      { v: 1140000, s: money },
      { v: 1380000, s: money },
      { f: "=SUM(B2:E2)", s: moneyBold },
    ],
    [
      { v: "Enterprise Licenses", s: { bl: 1 } },
      { v: 210000, s: money },
      { v: 275000, s: money },
      { v: 340000, s: money },
      { v: 460000, s: money },
      { f: "=SUM(B3:E3)", s: moneyBold },
    ],
    [
      { v: "Total Revenue", s: sectionStyle },
      { f: "=SUM(B2:B3)", s: moneyBold },
      { f: "=SUM(C2:C3)", s: moneyBold },
      { f: "=SUM(D2:D3)", s: moneyBold },
      { f: "=SUM(E2:E3)", s: moneyBold },
      { f: "=SUM(B4:E4)", s: moneyBold },
    ],
    [
      "Infrastructure & Cloud",
      { v: 165000, s: money },
      { v: 182000, s: money },
      { v: 204000, s: money },
      { v: 228000, s: money },
      { f: "=SUM(B5:E5)", s: money },
    ],
    [
      "R&D / Engineering",
      { v: 410000, s: money },
      { v: 435000, s: money },
      { v: 470000, s: money },
      { v: 510000, s: money },
      { f: "=SUM(B6:E6)", s: money },
    ],
    [
      "Go-To-Market",
      { v: 240000, s: money },
      { v: 265000, s: money },
      { v: 295000, s: money },
      { v: 330000, s: money },
      { f: "=SUM(B7:E7)", s: money },
    ],
    [
      { v: "Total Expenses", s: sectionStyle },
      { f: "=SUM(B5:B7)", s: moneyBold },
      { f: "=SUM(C5:C7)", s: moneyBold },
      { f: "=SUM(D5:D7)", s: moneyBold },
      { f: "=SUM(E5:E7)", s: moneyBold },
      { f: "=SUM(B8:E8)", s: moneyBold },
    ],
    [
      { v: "Net Operating Income", s: headerStyle },
      { f: "=B4-B8", s: moneyBold },
      { f: "=C4-C8", s: moneyBold },
      { f: "=D4-D8", s: moneyBold },
      { f: "=E4-E8", s: moneyBold },
      { f: "=F4-F8", s: moneyBold },
    ],
    [
      { v: "Operating Margin %", s: { bl: 1 } },
      { f: "=B9/B4", s: pct },
      { f: "=C9/C4", s: pct },
      { f: "=D9/D4", s: pct },
      { f: "=E9/E4", s: pct },
      { f: "=F9/F4", s: pct },
    ],
    [],
    [
      { v: "Quarter", s: headerStyle },
      { v: "Revenue", s: headerStyle },
      { v: "Expenses", s: headerStyle },
      { v: "Net Income", s: headerStyle },
    ],
    ["Q1", { f: "=B4", s: money }, { f: "=B8", s: money }, { f: "=B9", s: money }],
    ["Q2", { f: "=C4", s: money }, { f: "=C8", s: money }, { f: "=C9", s: money }],
    ["Q3", { f: "=D4", s: money }, { f: "=D8", s: money }, { f: "=D9", s: money }],
    ["Q4", { f: "=E4", s: money }, { f: "=E8", s: money }, { f: "=E9", s: money }],
    [
      { v: "Quarterly Average", s: { bl: 1 } },
      { f: "=AVERAGE(B13:B16)", s: moneyBold },
      { f: "=AVERAGE(C13:C16)", s: moneyBold },
      { f: "=AVERAGE(D13:D16)", s: moneyBold },
    ],
  ];

  const regionalRows: CellSpec[][] = [
    [
      { v: "Region", s: headerStyle },
      { v: "Product", s: headerStyle },
      { v: "Quarter", s: headerStyle },
      { v: "Seats", s: headerStyle },
      { v: "Revenue", s: headerStyle },
    ],
    ["North America", "Workspace Pro", "Q3", 1420, { v: 426000, s: money }],
    ["North America", "Cluster Enterprise", "Q4", 980, { v: 588000, s: money }],
    ["Europe", "Workspace Pro", "Q3", 1120, { v: 336000, s: money }],
    ["Europe", "Cluster Enterprise", "Q4", 740, { v: 444000, s: money }],
    ["Asia-Pacific", "Workspace Pro", "Q3", 860, { v: 258000, s: money }],
    ["Asia-Pacific", "Cluster Enterprise", "Q4", 510, { v: 306000, s: money }],
    ["Latin America", "Workspace Pro", "Q3", 430, { v: 129000, s: money }],
    ["Latin America", "Cluster Enterprise", "Q4", 260, { v: 156000, s: money }],
  ];

  const forecastSheet = file.content.workbook.sheets[forecastId];
  forecastSheet.name = "Forecast";
  forecastSheet.cellData = buildCellData(forecastRows);
  forecastSheet.columnData = {
    0: { w: 190 },
    1: { w: 115 },
    2: { w: 115 },
    3: { w: 115 },
    4: { w: 115 },
    5: { w: 125 },
  };

  file.content.workbook.sheetOrder = [forecastId, regionalId, pivotSheetId];
  file.content.workbook.sheets[regionalId] = {
    id: regionalId,
    name: "Regional Sales",
    rowCount: 100,
    columnCount: 12,
    cellData: buildCellData(regionalRows),
    columnData: {
      0: { w: 145 },
      1: { w: 165 },
      2: { w: 90 },
      3: { w: 90 },
      4: { w: 125 },
    },
  };
  file.content.workbook.sheets[pivotSheetId] = {
    id: pivotSheetId,
    name: "Region Pivot",
    rowCount: 100,
    columnCount: 12,
    cellData: {},
  };

  file.content.charts = [
    {
      id: "chart-revenue-vs-expenses",
      title: "Quarterly Revenue vs. Expenses",
      type: "bar",
      sheetId: forecastId,
      source: {
        sheetId: forecastId,
        startRow: 11,
        endRow: 15,
        startColumn: 0,
        endColumn: 2,
      },
      x: 820,
      y: 24,
      width: 460,
      height: 280,
    },
    {
      id: "chart-net-income-trend",
      title: "Net Operating Income Trajectory",
      type: "line",
      sheetId: forecastId,
      source: {
        sheetId: forecastId,
        startRow: 11,
        endRow: 15,
        startColumn: 0,
        endColumn: 3,
      },
      x: 820,
      y: 324,
      width: 460,
      height: 260,
    },
  ];

  file.content.tables = [
    {
      name: "RegionalSales",
      sheetId: regionalId,
      headerRow: 0,
      startColumn: 0,
      endColumn: 4,
      endRow: 8,
    },
  ];

  file.content.pivots = [
    {
      id: "pivot-revenue-by-region",
      title: "Revenue by Region",
      source: {
        sheetId: regionalId,
        startRow: 0,
        endRow: 8,
        startColumn: 0,
        endColumn: 4,
      },
      targetSheetId: pivotSheetId,
      rows: [0],
      columns: [1],
      value: 4,
      aggregate: "SUM",
      sort: { by: "value", direction: "desc" },
    },
  ];

  return file;
}

/** 5-slide executive keynote showcasing cards, shadows, native tables, code blocks, and speaker notes. */
export function showcaseKeynoteSlide(): SlideFile {
  const file = createFile("slide", "Aurora Platform — Keynote") as SlideFile;
  const s1 = file.content.slideOrder[0];
  const s2 = crypto.randomUUID();
  const s3 = crypto.randomUUID();
  const s4 = crypto.randomUUID();
  const s5 = crypto.randomUUID();

  file.content.slideOrder = [s1, s2, s3, s4, s5];
  file.content.slides = {
    [s1]: {
      id: s1,
      title: "Aurora Platform Keynote",
      layout: "title",
      background: { color: "#0f172a" },
      notes:
        "Open by framing why local-first productivity matters for modern teams.",
      elements: [
        {
          id: crypto.randomUUID(),
          type: "shape",
          shapeType: "roundRect",
          x: 80,
          y: 95,
          width: 220,
          height: 36,
          radius: 18,
          fill: "#134e4a",
          stroke: "#2dd4bf",
          strokeWidth: 1,
        },
        {
          id: crypto.randomUUID(),
          type: "text",
          x: 80,
          y: 102,
          width: 220,
          height: 26,
          content: "Q4 PRODUCT KEYNOTE",
          fontSize: 13,
          bold: true,
          align: "center",
          color: "#5eead4",
        },
        {
          id: crypto.randomUUID(),
          type: "text",
          x: 80,
          y: 165,
          width: 800,
          height: 120,
          content: "Fast, Private, Collaborative\nOffice Productivity.",
          fontSize: 48,
          bold: true,
          align: "left",
          color: "#f8fafc",
          lineHeight: 1.15,
        },
        {
          id: crypto.randomUUID(),
          type: "text",
          x: 80,
          y: 315,
          width: 720,
          height: 70,
          content:
            "Documents, spreadsheets, presentations, and vector diagrams — built for Microsoft Office fidelity and local-first speed.",
          fontSize: 20,
          align: "left",
          color: "#94a3b8",
          lineHeight: 1.45,
        },
        {
          id: crypto.randomUUID(),
          type: "shape",
          shapeType: "rect",
          x: 80,
          y: 430,
          width: 140,
          height: 4,
          fill: "#10b981",
        },
      ],
    },
    [s2]: {
      id: s2,
      title: "Q4 Momentum & Metrics",
      layout: "title-body",
      background: { color: "#f8fafc" },
      notes:
        "Walk through ARR growth, reliability SLA, and editor responsiveness.",
      elements: [
        {
          id: crypto.randomUUID(),
          type: "text",
          x: 64,
          y: 44,
          width: 832,
          height: 54,
          content: "Q4 Momentum at a Glance",
          fontSize: 34,
          bold: true,
          align: "left",
          color: "#0f172a",
        },
        ...[
          {
            x: 64,
            label: "ANNUAL RECURRING REVENUE",
            value: "$4.8M",
            detail: "+68% YoY across Pro & Cluster",
            accent: "#059669",
          },
          {
            x: 344,
            label: "SYNC AVAILABILITY",
            value: "99.98%",
            detail: "Zero data loss with CRDT op-logs",
            accent: "#2563eb",
          },
          {
            x: 624,
            label: "MEDIAN OPEN LATENCY",
            value: "42ms",
            detail: "Local-first IndexedDB & SQLite",
            accent: "#7c3aed",
          },
        ].flatMap((card) => [
          {
            id: crypto.randomUUID(),
            type: "shape" as const,
            shapeType: "roundRect" as const,
            x: card.x,
            y: 132,
            width: 260,
            height: 220,
            radius: 14,
            fill: "#ffffff",
            stroke: "#e2e8f0",
            strokeWidth: 1,
            shadow: { x: 0, y: 6, blur: 18, color: "rgba(15, 23, 42, 0.08)" },
          },
          {
            id: crypto.randomUUID(),
            type: "text" as const,
            x: card.x + 22,
            y: 158,
            width: 216,
            height: 28,
            content: card.label,
            fontSize: 12,
            bold: true,
            color: "#64748b",
          },
          {
            id: crypto.randomUUID(),
            type: "text" as const,
            x: card.x + 22,
            y: 200,
            width: 216,
            height: 68,
            content: card.value,
            fontSize: 44,
            bold: true,
            color: card.accent,
          },
          {
            id: crypto.randomUUID(),
            type: "text" as const,
            x: card.x + 22,
            y: 280,
            width: 216,
            height: 50,
            content: card.detail,
            fontSize: 15,
            color: "#334155",
          },
        ]),
        {
          id: crypto.randomUUID(),
          type: "text",
          x: 64,
          y: 394,
          width: 820,
          height: 90,
          content:
            "• Full offline editing with automatic background conflict resolution\n• Lossless DOCX, XLSX, and PPTX import & export pipelines",
          fontSize: 18,
          color: "#334155",
          lineHeight: 1.5,
        },
      ],
    },
    [s3]: {
      id: s3,
      title: "Deployment Architecture Comparison",
      layout: "title-body",
      background: { color: "#ffffff" },
      notes:
        "Compare the three runtime modes supported by a single SuiteLeaf codebase.",
      elements: [
        {
          id: crypto.randomUUID(),
          type: "text",
          x: 64,
          y: 44,
          width: 832,
          height: 54,
          content: "One Workspace, Three Runtime Modes",
          fontSize: 32,
          bold: true,
          color: "#0f172a",
        },
        {
          id: crypto.randomUUID(),
          type: "table",
          x: 64,
          y: 128,
          width: 832,
          height: 310,
          colWidths: [0.22, 0.26, 0.26, 0.26],
          rows: [
            ["Capability", "Serverless (Web)", "Single-Node (Desktop)", "Cluster (Enterprise)"],
            ["Storage", "Browser IndexedDB", "Local FS + SQLite", "SuiteDB + SuiteDrive"],
            ["Collaboration", "File export / share", "Cloud folder sync", "Real-time CRDT + ACLs"],
            ["AI Assistant", "WebGPU / WASM", "node-llama-cpp / API", "Self-hosted AI sidecar"],
            ["Best For", "Instant demos", "Private power users", "Organizations & teams"],
          ],
          cellMarks: [
            [
              { bold: true, fill: "#0f172a", color: "#ffffff", fontSize: 15 },
              { bold: true, fill: "#0f172a", color: "#ffffff", fontSize: 15 },
              { bold: true, fill: "#0f172a", color: "#ffffff", fontSize: 15 },
              { bold: true, fill: "#059669", color: "#ffffff", fontSize: 15 },
            ],
            [
              { bold: true, fill: "#f8fafc", color: "#0f172a", fontSize: 14 },
              { fill: "#ffffff", color: "#334155", fontSize: 14 },
              { fill: "#ffffff", color: "#334155", fontSize: 14 },
              { fill: "#ecfdf5", color: "#065f46", fontSize: 14 },
            ],
            [
              { bold: true, fill: "#f8fafc", color: "#0f172a", fontSize: 14 },
              { fill: "#f8fafc", color: "#334155", fontSize: 14 },
              { fill: "#f8fafc", color: "#334155", fontSize: 14 },
              { fill: "#ecfdf5", color: "#065f46", fontSize: 14 },
            ],
            [
              { bold: true, fill: "#f8fafc", color: "#0f172a", fontSize: 14 },
              { fill: "#ffffff", color: "#334155", fontSize: 14 },
              { fill: "#ffffff", color: "#334155", fontSize: 14 },
              { fill: "#ecfdf5", color: "#065f46", fontSize: 14 },
            ],
            [
              { bold: true, fill: "#f8fafc", color: "#0f172a", fontSize: 14 },
              { fill: "#f8fafc", color: "#334155", fontSize: 14 },
              { fill: "#f8fafc", color: "#334155", fontSize: 14 },
              { fill: "#ecfdf5", color: "#065f46", fontSize: 14 },
            ],
          ],
        },
      ],
    },
    [s4]: {
      id: s4,
      title: "Developer-Friendly Document Schema",
      layout: "title-body",
      background: { color: "#f8fafc" },
      notes:
        "Show how SuiteLeaf files are strongly validated with Zod and cleanly serializable.",
      elements: [
        {
          id: crypto.randomUUID(),
          type: "text",
          x: 64,
          y: 44,
          width: 832,
          height: 54,
          content: "Open, Validated Document Primitives",
          fontSize: 32,
          bold: true,
          color: "#0f172a",
        },
        {
          id: crypto.randomUUID(),
          type: "shape",
          shapeType: "roundRect",
          x: 64,
          y: 124,
          width: 520,
          height: 310,
          radius: 12,
          fill: "#0f172a",
        },
        {
          id: crypto.randomUUID(),
          type: "text",
          x: 84,
          y: 146,
          width: 480,
          height: 270,
          preformatted: true,
          codeLanguage: "typescript",
          fontFamily: "monospace",
          fontSize: 15,
          color: "#e2e8f0",
          content: `import { createFile, fileSchema } from "@suiteleaf/core";

const doc = createFile("doc", "Q4 Strategy");
doc.tabTitle = "Executive Summary";

// Validated before persistence or P2P sync
const verified = fileSchema.parse(doc);
await storage.save({ file: verified });`,
        },
        {
          id: crypto.randomUUID(),
          type: "shape",
          shapeType: "roundRect",
          x: 616,
          y: 124,
          width: 280,
          height: 310,
          radius: 12,
          fill: "#ecfdf5",
          stroke: "#6ee7b7",
          strokeWidth: 1,
        },
        {
          id: crypto.randomUUID(),
          type: "text",
          x: 640,
          y: 152,
          width: 232,
          height: 260,
          content:
            "Why Open Formats?\n\n• Inspectable JSON & ZIP packages\n• Strict schema validation on load\n• Easy programmatic automation\n• Zero vendor lock-in",
          fontSize: 17,
          color: "#065f46",
          lineHeight: 1.5,
        },
      ],
    },
    [s5]: {
      id: s5,
      title: "Thank You & Next Steps",
      layout: "title",
      background: { color: "#064e3b" },
      notes: "Wrap up and invite questions from the team.",
      elements: [
        {
          id: crypto.randomUUID(),
          type: "text",
          x: 90,
          y: 170,
          width: 780,
          height: 110,
          content: "Built for your work.\nOpen to everyone.",
          fontSize: 46,
          bold: true,
          align: "center",
          color: "#ecfdf5",
          lineHeight: 1.2,
        },
        {
          id: crypto.randomUUID(),
          type: "text",
          x: 120,
          y: 310,
          width: 720,
          height: 60,
          content: "Explore the sample Docs, Sheets, and Drawings in your SuiteDrive.",
          fontSize: 20,
          align: "center",
          color: "#a7f3d0",
        },
      ],
    },
  };
  return file;
}

/** Mermaid architecture diagram showcasing SuiteLeaf's diagram-as-code drawing editor. */
export function showcaseArchitectureMermaidDrawing(): DrawingFile {
  const file = createFile("drawing", "SuiteLeaf Sync Architecture") as DrawingFile;
  file.content = {
    format: "mermaid",
    source: `flowchart LR
    subgraph Clients["Client Devices"]
      Web["Web App (React 19)"]
      Desktop["Desktop App (Electron + SQLite)"]
      Mobile["Android Companion"]
    end

    subgraph Engine["Local-First Core"]
      Editors["Docs · Sheets · Slides · Drawings"]
      CRDT["CRDT Op-Log (HLC)"]
      Cache["Local Blob Cache"]
    end

    subgraph Cluster["SuiteLeaf Cluster (Rust)"]
      Node["suiteleaf-node (Axum HTTP/WS)"]
      DB["SuiteDB Replicated Log"]
      Drive["SuiteDrive (BLAKE3 Chunks)"]
      Swarm["libp2p Peer Swarm"]
    end

    Web --> Editors
    Desktop --> Editors
    Mobile --> Editors
    Editors --> CRDT
    Editors --> Cache
    CRDT <-->|WebSocket Sync| Node
    Cache <-->|Chunked Blobs| Node
    Node --> DB
    Node --> Drive
    DB <--> Swarm
    Drive <--> Swarm
`,
  };
  return file;
}

/** Vector SVG diagram showcasing gradients, cards, typography, and crisp layout. */
export function showcaseSystemMapSvgDrawing(): DrawingFile {
  const file = createFile("drawing", "Product Launch System Map") as DrawingFile;
  file.content = {
    format: "svg",
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="460" viewBox="0 0 840 460">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#f8fafc"/>
      <stop offset="100%" stop-color="#ecfdf5"/>
    </linearGradient>
    <linearGradient id="hero" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#065f46"/>
      <stop offset="100%" stop-color="#047857"/>
    </linearGradient>
    <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/>
    </marker>
  </defs>

  <rect width="840" height="460" rx="18" fill="url(#bg)" stroke="#d1fae5" stroke-width="2"/>

  <text x="40" y="54" font-family="system-ui, sans-serif" font-size="24" font-weight="700" fill="#0f172a">
    SuiteLeaf Workspace Ecosystem
  </text>
  <text x="40" y="78" font-family="system-ui, sans-serif" font-size="13" fill="#475569">
    Every document format shares one unified storage, AI, and collaboration backbone.
  </text>

  <!-- Editor Cards -->
  <g font-family="system-ui, sans-serif">
    <rect x="40" y="108" width="172" height="104" rx="12" fill="#ffffff" stroke="#bfdbfe" stroke-width="2"/>
    <circle cx="68" cy="136" r="12" fill="#dbeafe"/>
    <text x="90" y="141" font-size="15" font-weight="700" fill="#1e3a8a">Docs</text>
    <text x="56" y="170" font-size="12" fill="#475569">Multi-tab specs, tables,</text>
    <text x="56" y="188" font-size="12" fill="#475569">equations &amp; DOCX</text>

    <rect x="236" y="108" width="172" height="104" rx="12" fill="#ffffff" stroke="#bbf7d0" stroke-width="2"/>
    <circle cx="264" cy="136" r="12" fill="#dcfce7"/>
    <text x="286" y="141" font-size="15" font-weight="700" fill="#14532d">Sheets</text>
    <text x="252" y="170" font-size="12" fill="#475569">Formulas, charts, pivots</text>
    <text x="252" y="188" font-size="12" fill="#475569">&amp; XLSX fidelity</text>

    <rect x="432" y="108" width="172" height="104" rx="12" fill="#ffffff" stroke="#fde68a" stroke-width="2"/>
    <circle cx="460" cy="136" r="12" fill="#fef3c7"/>
    <text x="482" y="141" font-size="15" font-weight="700" fill="#78350f">Slides</text>
    <text x="448" y="170" font-size="12" fill="#475569">Keynotes, MARP decks,</text>
    <text x="448" y="188" font-size="12" fill="#475569">tables &amp; PPTX</text>

    <rect x="628" y="108" width="172" height="104" rx="12" fill="#ffffff" stroke="#ddd6fe" stroke-width="2"/>
    <circle cx="656" cy="136" r="12" fill="#ede9fe"/>
    <text x="678" y="141" font-size="15" font-weight="700" fill="#4c1d95">Drawings</text>
    <text x="644" y="170" font-size="12" fill="#475569">SVG vectors, Mermaid</text>
    <text x="644" y="188" font-size="12" fill="#475569">&amp; Graphviz graphs</text>
  </g>

  <!-- Connectors -->
  <line x1="126" y1="212" x2="126" y2="262" stroke="#64748b" stroke-width="2" marker-end="url(#arrow)"/>
  <line x1="322" y1="212" x2="322" y2="262" stroke="#64748b" stroke-width="2" marker-end="url(#arrow)"/>
  <line x1="518" y1="212" x2="518" y2="262" stroke="#64748b" stroke-width="2" marker-end="url(#arrow)"/>
  <line x1="714" y1="212" x2="714" y2="262" stroke="#64748b" stroke-width="2" marker-end="url(#arrow)"/>

  <!-- Shared Core Layer -->
  <rect x="40" y="272" width="760" height="72" rx="14" fill="url(#hero)"/>
  <text x="420" y="303" text-anchor="middle" font-family="system-ui, sans-serif" font-size="17" font-weight="700" fill="#ffffff">
    SuiteDrive &amp; @suiteleaf/core
  </text>
  <text x="420" y="326" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#d1fae5">
    Schema Validation · Office Converters · Full-Text Search · On-Device &amp; Cloud AI Assistant
  </text>

  <!-- Runtime Pills -->
  <g font-family="system-ui, sans-serif" font-size="13" font-weight="600" text-anchor="middle">
    <rect x="70" y="376" width="210" height="44" rx="22" fill="#ffffff" stroke="#94a3b8" stroke-width="1.5"/>
    <text x="175" y="403" fill="#1e293b">Browser (IndexedDB)</text>

    <rect x="315" y="376" width="210" height="44" rx="22" fill="#ffffff" stroke="#94a3b8" stroke-width="1.5"/>
    <text x="420" y="403" fill="#1e293b">Desktop (FS + SQLite)</text>

    <rect x="560" y="376" width="210" height="44" rx="22" fill="#ffffff" stroke="#10b981" stroke-width="1.5"/>
    <text x="665" y="403" fill="#065f46">Cluster (libp2p + SuiteDB)</text>
  </g>
</svg>
`,
  };
  return file;
}

export const SHOWCASE_SAMPLE_DOCUMENTS: readonly SampleDocumentInfo[] = [
  {
    id: "launch-brief-doc",
    title: "SuiteLeaf Product Launch Brief",
    kind: "doc",
    summary: "Multi-tab strategy doc with tables, callouts, and rich formatting.",
    create: showcaseLaunchBriefDoc,
  },
  {
    id: "revenue-model-sheet",
    title: "Q4 Revenue & Unit Economics",
    kind: "sheet",
    summary: "Multi-sheet financial model with live formulas, charts, and a pivot table.",
    create: showcaseRevenueModelSheet,
  },
  {
    id: "keynote-slide",
    title: "Aurora Platform — Keynote",
    kind: "slide",
    summary: "5-slide executive deck with KPI cards, native table, code block, and notes.",
    create: showcaseKeynoteSlide,
  },
  {
    id: "sync-architecture-mermaid",
    title: "SuiteLeaf Sync Architecture",
    kind: "drawing",
    summary: "Mermaid flowchart illustrating SuiteLeaf's local-first & P2P sync architecture.",
    create: showcaseArchitectureMermaidDrawing,
  },
  {
    id: "system-map-svg",
    title: "Product Launch System Map",
    kind: "drawing",
    summary: "Vector SVG architecture map with gradients, cards, and connectors.",
    create: showcaseSystemMapSvgDrawing,
  },
];

export function buildShowcaseSampleDocuments(): SuiteFile[] {
  return SHOWCASE_SAMPLE_DOCUMENTS.map((item) => item.create());
}

/**
 * Create all showcase sample documents at the root of SuiteDrive
 * (cluster SuiteDrive root when connected to a server, or the local library root otherwise).
 */
export async function createSampleDocumentsAtRoot(
  cluster: boolean,
): Promise<SuiteFile[]> {
  const files = buildShowcaseSampleDocuments();
  const created: SuiteFile[] = [];
  for (const file of files) {
    const saved = await keepCreated(file, null, cluster);
    created.push(saved.file);
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("suiteleaf:library-changed"));
  }
  return created;
}
