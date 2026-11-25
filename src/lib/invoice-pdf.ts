import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from "pdf-lib";
import type { FactorySettings } from "@/src/lib/settings";

type InvoiceLine = {
  productName?: string;
  hsnCode?: string;
  qty: number;
  taxableValuePaisa: number;
  gstRate: number;
  cgstPaisa: number;
  sgstPaisa: number;
  igstPaisa: number;
};

type InvoicePdfInput = {
  invoice: {
    invoiceNumber: string;
    invoiceDate: Date | string;
    status: string;
    placeOfSupplyState: string;
    taxableValuePaisa: number;
    taxPaisa: number;
    totalPaisa: number;
    lines: InvoiceLine[];
    customerId?: {
      name?: string;
      gstin?: string | null;
      state?: string;
      address?: string;
      phone?: string;
    } | null;
  };
  settings: FactorySettings;
};

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const INK = rgb(0.09, 0.17, 0.16);
const MUTED = rgb(0.42, 0.5, 0.48);
const LINE = rgb(0.87, 0.91, 0.89);
const TEAL = rgb(0.05, 0.44, 0.4);
const PALE = rgb(0.95, 0.98, 0.97);

function safe(value: unknown) {
  return String(value ?? "").replace(/[^\x20-\x7E]/g, "?");
}

function money(paisa: number) {
  return `INR ${(paisa / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dateText(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

function rightText(page: PDFPage, font: PDFFont, text: string, right: number, y: number, size = 9, color = INK) {
  const value = safe(text);
  page.drawText(value, { x: right - font.widthOfTextAtSize(value, size), y, size, font, color });
}

export async function createInvoicePdf(input: InvoicePdfInput) {
  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const invoice = input.invoice;
  const customer = invoice.customerId;
  const sellerName = input.settings.factoryName ?? "Factory";
  const sellerGstin = input.settings.factoryGstin || "Not configured";
  const sellerState = input.settings.homeState || "Not configured";
  const lineTotals = invoice.lines.reduce((totals, line) => {
    totals.taxable += line.taxableValuePaisa;
    totals.cgst += line.cgstPaisa;
    totals.sgst += line.sgstPaisa;
    totals.igst += line.igstPaisa;
    return totals;
  }, { taxable: 0, cgst: 0, sgst: 0, igst: 0 });

  let page = document.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;
  const pages: PDFPage[] = [page];

  const drawTableHeader = () => {
    page.drawRectangle({ x: MARGIN, y: y - 17, width: CONTENT_WIDTH, height: 17, color: rgb(0.93, 0.97, 0.96) });
    const headers = [
      ["#", MARGIN + 4, "left"],
      ["DESCRIPTION", MARGIN + 24, "left"],
      ["HSN", MARGIN + 172, "left"],
      ["QTY", MARGIN + 220, "right"],
      ["TAXABLE", MARGIN + 296, "right"],
      ["GST", MARGIN + 328, "right"],
      ["CGST", MARGIN + 367, "right"],
      ["SGST", MARGIN + 416, "right"],
      ["IGST", MARGIN + 465, "right"],
    ] as const;
    for (const [label, x, align] of headers) {
      if (align === "right") rightText(page, bold, label, x, y - 12, 7, MUTED);
      else page.drawText(label, { x, y: y - 12, size: 7, font: bold, color: MUTED });
    }
    y -= 17;
  };

  const drawPageHeader = (continued: boolean) => {
    page.drawText(continued ? "TAX INVOICE - CONTINUED" : "TAX INVOICE", { x: MARGIN, y: y - 20, size: continued ? 11 : 20, font: bold, color: TEAL });
    y -= continued ? 30 : 36;
  };

  const startNewPage = () => {
    page = document.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    pages.push(page);
    y = PAGE_HEIGHT - MARGIN;
    drawPageHeader(true);
    drawTableHeader();
  };

  drawPageHeader(false);

  page.drawText(safe(sellerName), { x: MARGIN, y, size: 13, font: bold, color: INK });
  rightText(page, bold, invoice.invoiceNumber, PAGE_WIDTH - MARGIN, y, 11, INK);
  y -= 18;
  page.drawText(`GSTIN: ${safe(sellerGstin)}`, { x: MARGIN, y, size: 8.5, font: regular, color: MUTED });
  rightText(page, regular, `Date: ${dateText(invoice.invoiceDate)}`, PAGE_WIDTH - MARGIN, y, 8.5, MUTED);
  y -= 13;
  page.drawText(`Home state: ${safe(sellerState)}`, { x: MARGIN, y, size: 8.5, font: regular, color: MUTED });
  rightText(page, regular, `Place of supply: ${safe(invoice.placeOfSupplyState)}`, PAGE_WIDTH - MARGIN, y, 8.5, MUTED);
  y -= 28;

  page.drawRectangle({ x: MARGIN, y: y - 72, width: CONTENT_WIDTH, height: 72, borderColor: LINE, borderWidth: 1, color: PALE });
  page.drawText("BILL TO", { x: MARGIN + 12, y: y - 17, size: 7, font: bold, color: MUTED });
  page.drawText(safe(customer?.name ?? "Customer"), { x: MARGIN + 12, y: y - 32, size: 11, font: bold, color: INK });
  page.drawText(`GSTIN: ${safe(customer?.gstin || "Unregistered")}`, { x: MARGIN + 12, y: y - 46, size: 8.5, font: regular, color: MUTED });
  page.drawText(`State: ${safe(customer?.state ?? invoice.placeOfSupplyState)}`, { x: MARGIN + 270, y: y - 46, size: 8.5, font: regular, color: MUTED });
  if (customer?.phone) page.drawText(`Phone: ${safe(customer.phone)}`, { x: MARGIN + 270, y: y - 60, size: 8.5, font: regular, color: MUTED });
  if (customer?.address) page.drawText(safe(customer.address).slice(0, 95), { x: MARGIN + 12, y: y - 61, size: 8, font: regular, color: MUTED });
  y -= 88;

  drawTableHeader();

  for (const [index, line] of invoice.lines.entries()) {
    if (y < 105) startNewPage();
    const rowY = y - 13;
    const description = safe(line.productName ?? "Product");
    page.drawText(String(index + 1), { x: MARGIN + 4, y: rowY, size: 8, font: regular, color: MUTED });
    page.drawText(description.length > 30 ? `${description.slice(0, 27)}...` : description, { x: MARGIN + 24, y: rowY, size: 8, font: regular, color: INK });
    page.drawText(safe(line.hsnCode ?? "—"), { x: MARGIN + 172, y: rowY, size: 8, font: regular, color: MUTED });
    rightText(page, regular, String(line.qty), MARGIN + 220, rowY, 8, INK);
    rightText(page, regular, money(line.taxableValuePaisa), MARGIN + 296, rowY, 8, INK);
    rightText(page, regular, `${line.gstRate}%`, MARGIN + 328, rowY, 8, MUTED);
    rightText(page, regular, money(line.cgstPaisa), MARGIN + 367, rowY, 7.5, INK);
    rightText(page, regular, money(line.sgstPaisa), MARGIN + 416, rowY, 7.5, INK);
    rightText(page, regular, money(line.igstPaisa), MARGIN + 465, rowY, 7.5, INK);
    y -= 20;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y }, thickness: 0.5, color: LINE });
  }

  if (y < 190) startNewPage();
  y -= 18;
  const summaryX = PAGE_WIDTH - MARGIN - 230;
  const summaryRows: Array<[string, string, boolean]> = [
    ["Taxable value", money(lineTotals.taxable || invoice.taxableValuePaisa), false],
    ["CGST", money(lineTotals.cgst), false],
    ["SGST", money(lineTotals.sgst), false],
    ["IGST", money(lineTotals.igst), false],
    ["Total invoice value", money(invoice.totalPaisa), true],
  ];
  for (const [label, value, strong] of summaryRows) {
    if (strong) {
      y -= 4;
      page.drawLine({ start: { x: summaryX, y: y + 10 }, end: { x: PAGE_WIDTH - MARGIN, y: y + 10 }, thickness: 0.7, color: LINE });
    }
    page.drawText(label, { x: summaryX, y, size: strong ? 10 : 8.5, font: strong ? bold : regular, color: strong ? INK : MUTED });
    rightText(page, strong ? bold : regular, value, PAGE_WIDTH - MARGIN, y, strong ? 11 : 8.5, strong ? TEAL : INK);
    y -= 18;
  }

  y -= 12;
  page.drawText(`Tax total: ${money(invoice.taxPaisa)}`, { x: summaryX, y, size: 8, font: regular, color: MUTED });
  y -= 28;
  page.drawText("This is a computer-generated GST invoice derived from the stock and sales ledger.", { x: MARGIN, y, size: 7.5, font: regular, color: MUTED });
  page.drawText("No signature is required. Cancellations are preserved through credit notes and reversal entries.", { x: MARGIN, y: y - 11, size: 7.5, font: regular, color: MUTED });

  if (invoice.status === "cancelled") {
    page.drawText("CANCELLED", { x: MARGIN + 130, y: PAGE_HEIGHT / 2, size: 58, font: bold, color: rgb(0.86, 0.4, 0.42), opacity: 0.18 });
  }

  for (const [index, current] of pages.entries()) {
    current.drawLine({ start: { x: MARGIN, y: 35 }, end: { x: PAGE_WIDTH - MARGIN, y: 35 }, thickness: 0.5, color: LINE });
    current.drawText(`${safe(sellerName)} | GSTIN ${safe(sellerGstin)}`, { x: MARGIN, y: 22, size: 7.5, font: regular, color: MUTED });
    rightText(current, regular, `Page ${index + 1} of ${pages.length}`, PAGE_WIDTH - MARGIN, 22, 7.5, MUTED);
  }

  return document.save();
}
