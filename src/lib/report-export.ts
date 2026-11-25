import ExcelJS from "exceljs";
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from "pdf-lib";
import { formatExportCell, type ReportColumn, type ReportPayload, type ReportSection } from "@/src/lib/reports";

const PAGE_WIDTH = 841.89;
const PAGE_HEIGHT = 595.28;
const MARGIN = 36;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const INK = rgb(0.09, 0.17, 0.16);
const MUTED = rgb(0.42, 0.5, 0.48);
const LINE = rgb(0.87, 0.91, 0.89);
const TEAL = rgb(0.05, 0.44, 0.4);
const PALE = rgb(0.95, 0.98, 0.97);
const AMBER = rgb(0.98, 0.96, 0.9);

function safe(value: unknown) {
  return String(value ?? "")
    .replaceAll("₹", "INR ")
    .replaceAll("–", "-")
    .replaceAll("—", "-")
    .replaceAll("×", "x")
    .replaceAll("’", "'")
    .replaceAll("“", '"')
    .replaceAll("”", '"')
    .replace(/[^\x20-\x7E]/g, "?");
}

function csvCell(value: unknown) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csvLine(values: unknown[]) {
  return values.map(csvCell).join(",");
}

export function exportToCsv(report: ReportPayload) {
  const lines: string[] = [];
  lines.push(csvLine([report.title]));
  lines.push(csvLine([report.subtitle]));
  lines.push(csvLine(["Date range", report.rangeLabel]));
  lines.push(csvLine(["Generated", formatExportCell(report.generatedAt, "date")]));
  lines.push("");
  lines.push(csvLine(["SUMMARY"]));
  lines.push(csvLine(["Metric", "Value", "Note"]));
  for (const item of report.summary) {
    lines.push(csvLine([item.label, formatExportCell(item.value, item.format ?? "text"), item.note ?? ""]));
  }

  for (const section of report.sections) {
    lines.push("");
    lines.push(csvLine([section.title]));
    if (section.description) lines.push(csvLine([section.description]));
    lines.push(csvLine(section.columns.map((column) => column.label)));
    for (const row of section.rows) {
      lines.push(csvLine(section.columns.map((column) => formatExportCell(row[column.key], column.format))));
    }
    if (section.totals) {
      lines.push(csvLine(section.columns.map((column) => formatExportCell(section.totals?.[column.key], column.format))));
    }
  }

  if (report.notes.length) {
    lines.push("");
    lines.push(csvLine(["REPORT NOTES"]));
    for (const note of report.notes) lines.push(csvLine([note]));
  }

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function sheetSafeName(value: string, used: Set<string>) {
  const base = safe(value).replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 28) || "Sheet";
  let name = base;
  let suffix = 2;
  while (used.has(name.toLowerCase())) {
    name = `${base.slice(0, 25)} ${suffix}`;
    suffix += 1;
  }
  used.add(name.toLowerCase());
  return name;
}

function excelValue(value: unknown, format: ReportColumn["format"]) {
  if (value === undefined || value === null || value === "") return "";
  if (format === "money") return Number(value) / 100;
  if (format === "number" || format === "percent") return Number(value);
  if (format === "date") {
    const date = value instanceof Date ? value : new Date(String(value));
    return Number.isNaN(date.getTime()) ? String(value) : date;
  }
  return String(value);
}

function excelFormat(format: ReportColumn["format"]) {
  if (format === "money") return '"INR" #,##0.00';
  if (format === "number") return "#,##0";
  if (format === "percent") return '0.00"%"';
  if (format === "date") return "dd-mmm-yyyy";
  return undefined;
}

function styleHeader(row: ExcelJS.Row) {
  row.height = 22;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0D7067" } };
    cell.alignment = { vertical: "middle", wrapText: true };
    cell.border = { bottom: { style: "thin", color: { argb: "FFD5E4E0" } } };
  });
}

function addSectionSheet(workbook: ExcelJS.Workbook, section: ReportSection, used: Set<string>) {
  const sheet = workbook.addWorksheet(sheetSafeName(section.title, used), { views: [{ state: "frozen", ySplit: section.description ? 4 : 3 }] });
  sheet.addRow([section.title]).font = { bold: true, size: 14, color: { argb: "FF0D7067" } };
  if (section.description) sheet.addRow([section.description]).font = { size: 10, color: { argb: "FF6B7B77" } };
  const header = sheet.addRow(section.columns.map((column) => column.label));
  styleHeader(header);
  section.columns.forEach((column, index) => {
    sheet.getColumn(index + 1).width = Math.max(12, Math.min(45, Math.round((column.width ?? 100) / 7)));
    sheet.getColumn(index + 1).alignment = { vertical: "middle" };
  });

  for (const reportRow of section.rows) {
    const row = sheet.addRow(section.columns.map((column) => excelValue(reportRow[column.key], column.format)));
    section.columns.forEach((column, index) => {
      const cell = row.getCell(index + 1);
      cell.numFmt = excelFormat(column.format) ?? "General";
      cell.alignment = {
        vertical: "top",
        wrapText: column.format === "text",
        horizontal: column.format === "money" || column.format === "number" || column.format === "percent" ? "right" : "left",
      };
      if (column.format === "number" || column.format === "percent") cell.alignment = { ...cell.alignment, horizontal: "right" };
    });
  }

  if (section.totals) {
    const row = sheet.addRow(section.columns.map((column) => excelValue(section.totals?.[column.key], column.format)));
    row.font = { bold: true };
    section.columns.forEach((column, index) => {
      const cell = row.getCell(index + 1);
      cell.numFmt = excelFormat(column.format) ?? "General";
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE9F5F1" } };
      cell.border = { top: { style: "thin", color: { argb: "FFB7D8D0" } } };
      cell.alignment = { horizontal: column.format === "text" ? "left" : "right" };
    });
  }

  sheet.autoFilter = { from: { row: section.description ? 3 : 2, column: 1 }, to: { row: section.description ? 3 : 2, column: section.columns.length } };
  return sheet;
}

export async function exportToExcel(report: ReportPayload) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Grainflow";
  workbook.created = new Date(report.generatedAt);
  workbook.subject = report.subtitle;
  const used = new Set<string>();
  const summary = workbook.addWorksheet(sheetSafeName("Summary", used));
  summary.columns = [{ width: 30 }, { width: 24 }, { width: 60 }];
  summary.addRow([report.title]).font = { bold: true, size: 16, color: { argb: "FF0D7067" } };
  summary.addRow([report.subtitle]).font = { size: 10, color: { argb: "FF6B7B77" } };
  summary.addRow(["Date range", report.rangeLabel]);
  summary.addRow(["Generated", formatExportCell(report.generatedAt, "date")]);
  summary.addRow([]);
  summary.addRow(["SUMMARY"]).font = { bold: true, size: 11 };
  styleHeader(summary.addRow(["Metric", "Value", "Note"]));
  for (const item of report.summary) {
    const row = summary.addRow([
      item.label,
      excelValue(item.value, item.format === "money" ? "money" : item.format),
      item.note ?? "",
    ]);
    if (item.format === "money") row.getCell(2).numFmt = excelFormat("money") ?? "General";
    if (item.format === "number") row.getCell(2).numFmt = excelFormat("number") ?? "General";
    if (item.format === "percent") row.getCell(2).numFmt = excelFormat("percent") ?? "General";
    row.getCell(2).alignment = { horizontal: "right" };
  }
  summary.addRow([]);
  summary.addRow(["REPORT NOTES"]).font = { bold: true, size: 11 };
  for (const note of report.notes) {
    const row = summary.addRow([note]);
    summary.mergeCells(row.number, 1, row.number, 3);
    row.getCell(1).alignment = { wrapText: true, vertical: "top" };
  }

  for (const section of report.sections) addSectionSheet(workbook, section, used);
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}

function fitText(font: PDFFont, text: string, size: number, maxWidth: number) {
  const value = safe(text);
  if (font.widthOfTextAtSize(value, size) <= maxWidth) return value;
  let truncated = value;
  while (truncated.length > 1 && font.widthOfTextAtSize(`${truncated}...`, size) > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return `${truncated}...`;
}

function wrapText(font: PDFFont, text: string, size: number, maxWidth: number) {
  const words = safe(text).split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

function reportColumnWidths(section: ReportSection) {
  const base = section.columns.map((column) => Math.max(column.width ?? 80, 40));
  const sum = base.reduce((total, width) => total + width, 0);
  return base.map((width) => (width / sum) * CONTENT_WIDTH);
}

export async function exportToPdf(report: ReportPayload) {
  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  let page = document.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  const pages: PDFPage[] = [page];
  let y = PAGE_HEIGHT - MARGIN;

  const drawText = (font: PDFFont, text: string, x: number, atY: number, size = 9, color = INK) => {
    page.drawText(fitText(font, text, size, PAGE_WIDTH - MARGIN - x), { x, y: atY, size, font, color });
  };

  const rightText = (font: PDFFont, text: string, right: number, atY: number, size = 9, color = INK, maxWidth = 220) => {
    const value = fitText(font, text, size, maxWidth);
    page.drawText(value, { x: right - font.widthOfTextAtSize(value, size), y: atY, size, font, color });
  };

  const drawContinuationHeader = () => {
    page.drawText(safe(`${report.title} - continued`), { x: MARGIN, y: y - 12, size: 11, font: bold, color: TEAL });
    page.drawText(safe(`${report.rangeLabel} | Generated ${formatExportCell(report.generatedAt, "date")}`), { x: MARGIN, y: y - 25, size: 7.5, font: regular, color: MUTED });
    y -= 38;
  };

  const newPage = () => {
    page = document.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    pages.push(page);
    y = PAGE_HEIGHT - MARGIN;
    drawContinuationHeader();
  };

  page.drawText(safe(report.title), { x: MARGIN, y: y - 8, size: 21, font: bold, color: TEAL });
  y -= 25;
  for (const line of wrapText(regular, report.subtitle, 9, CONTENT_WIDTH)) {
    drawText(regular, line, MARGIN, y, 9, MUTED);
    y -= 12;
  }
  y -= 4;
  page.drawText(safe(`Date range: ${report.rangeLabel}`), { x: MARGIN, y, size: 8, font: bold, color: INK });
  rightText(regular, `Generated: ${formatExportCell(report.generatedAt, "date")}`, PAGE_WIDTH - MARGIN, y, 8, MUTED);
  y -= 24;

  const cardWidth = (CONTENT_WIDTH - 12) / 2;
  for (let index = 0; index < report.summary.length; index += 2) {
    if (y < 95) newPage();
    const item = report.summary[index];
    page.drawRectangle({ x: MARGIN, y: y - 38, width: cardWidth, height: 42, color: PALE, borderColor: LINE, borderWidth: 0.5 });
    page.drawText(safe(item.label.toUpperCase()), { x: MARGIN + 10, y: y - 13, size: 6.5, font: bold, color: MUTED });
    page.drawText(fitText(bold, formatExportCell(item.value, item.format ?? "text"), 12, cardWidth - 20), { x: MARGIN + 10, y: y - 30, size: 12, font: bold, color: INK });
    if (report.summary[index + 1]) {
      const second = report.summary[index + 1];
      page.drawRectangle({ x: MARGIN + cardWidth + 12, y: y - 38, width: cardWidth, height: 42, color: PALE, borderColor: LINE, borderWidth: 0.5 });
      page.drawText(safe(second.label.toUpperCase()), { x: MARGIN + cardWidth + 22, y: y - 13, size: 6.5, font: bold, color: MUTED });
      page.drawText(fitText(bold, formatExportCell(second.value, second.format ?? "text"), 12, cardWidth - 20), { x: MARGIN + cardWidth + 22, y: y - 30, size: 12, font: bold, color: INK });
    }
    y -= 49;
  }

  const drawHeaderRow = (section: ReportSection, widths: number[]) => {
    const headerHeight = 22;
    page.drawRectangle({ x: MARGIN, y: y - headerHeight, width: CONTENT_WIDTH, height: headerHeight, color: rgb(0.93, 0.97, 0.96) });
    let x = MARGIN;
    section.columns.forEach((column, index) => {
      const width = widths[index];
      const right = ["money", "number", "percent"].includes(column.format ?? "");
      const text = fitText(bold, column.label, 6.5, width - 7);
      if (right) rightText(bold, text, x + width - 4, y - 14, 6.5, MUTED, width - 7);
      else page.drawText(text, { x: x + 4, y: y - 14, size: 6.5, font: bold, color: MUTED });
      x += width;
    });
    y -= headerHeight;
  };

  for (const section of report.sections) {
    if (y < 120) newPage();
    y -= 8;
    page.drawText(safe(section.title), { x: MARGIN, y, size: 12, font: bold, color: INK });
    y -= 13;
    if (section.description) {
      for (const line of wrapText(regular, section.description, 7.5, CONTENT_WIDTH)) {
        drawText(regular, line, MARGIN, y, 7.5, MUTED);
        y -= 10;
      }
    }
    y -= 5;
    const widths = reportColumnWidths(section);
    drawHeaderRow(section, widths);
    const rowHeight = 17;
    const drawRows = (rows: Array<Record<string, unknown>>, totalsRow = false) => {
      for (const row of rows) {
        if (y < 55) {
          newPage();
          drawHeaderRow(section, widths);
        }
        if (totalsRow) {
          page.drawRectangle({ x: MARGIN, y: y - rowHeight, width: CONTENT_WIDTH, height: rowHeight, color: AMBER });
        }
        let x = MARGIN;
        section.columns.forEach((column, index) => {
          const width = widths[index];
          const value = formatExportCell(row[column.key] as string | number | null | undefined, column.format);
          const right = ["money", "number", "percent"].includes(column.format ?? "");
          const font = totalsRow ? bold : regular;
          if (right) rightText(font, value, x + width - 4, y - 11, 6.7, INK, width - 7);
          else page.drawText(fitText(font, value, 6.7, width - 7), { x: x + 4, y: y - 11, size: 6.7, font, color: INK });
          x += width;
        });
        y -= rowHeight;
        page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y }, thickness: 0.35, color: LINE });
      }
    };
    drawRows(section.rows);
    if (section.totals) {
      if (y < 70) {
        newPage();
        drawHeaderRow(section, widths);
      }
      page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y }, thickness: 0.8, color: TEAL });
      drawRows([section.totals], true);
    }
  }

  if (report.notes.length) {
    if (y < 120) newPage();
    y -= 16;
    page.drawText("REPORT NOTES", { x: MARGIN, y, size: 8, font: bold, color: MUTED });
    y -= 13;
    for (const note of report.notes) {
      if (y < 55) newPage();
      for (const line of wrapText(regular, note, 7.2, CONTENT_WIDTH)) {
        if (y < 50) newPage();
        drawText(regular, line, MARGIN, y, 7.2, MUTED);
        y -= 9.5;
      }
      y -= 3;
    }
  }

  for (const [index, current] of pages.entries()) {
    current.drawLine({ start: { x: MARGIN, y: 26 }, end: { x: PAGE_WIDTH - MARGIN, y: 26 }, thickness: 0.5, color: LINE });
    current.drawText("Grainflow accounting and audit report", { x: MARGIN, y: 15, size: 7, font: regular, color: MUTED });
    const pageNumber = `Page ${index + 1} of ${pages.length}`;
    current.drawText(pageNumber, { x: PAGE_WIDTH - MARGIN - regular.widthOfTextAtSize(pageNumber, 7), y: 15, size: 7, font: regular, color: MUTED });
  }

  return document.save();
}

export function reportFilename(report: ReportPayload, extension: "csv" | "xlsx" | "pdf") {
  const slug = report.key.replace(/[^a-z0-9-]/gi, "-");
  const from = report.generatedAt.slice(0, 10);
  return `grainflow-${slug}-report-${from}.${extension}`;
}
