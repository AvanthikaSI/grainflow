import { Invoice, Purchase } from "@/src/models";
import { getSettings } from "@/src/lib/settings";

function escapeXml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&apos;");
}

function tallyDate(date: Date) {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
}

function rupees(paisa: number) {
  return (Number(paisa ?? 0) / 100).toFixed(2);
}

type ExportInvoice = {
  _id: { toString(): string };
  invoiceNumber: string;
  customerId?: { name?: string } | null;
  invoiceDate: Date;
  placeOfSupplyState: string;
  taxableValuePaisa: number;
  totalPaisa: number;
  lines: Array<{
    productName?: string;
    qty: number;
    hsnCode: string;
    taxableValuePaisa: number;
    gstRate: number;
    cgstPaisa: number;
    sgstPaisa: number;
    igstPaisa: number;
  }>;
};

type ExportPurchase = {
  _id: { toString(): string };
  supplierId?: { name?: string } | null;
  invoiceRefNumber?: string;
  purchaseDate: Date;
  lines: Array<{
    itemName?: string;
    qty: number;
    unit: string;
    ratePaisa: number;
  }>;
};

function salesVoucher(invoice: ExportInvoice, homeState: string) {
  const cgst = invoice.lines.reduce((sum, line) => sum + Number(line.cgstPaisa ?? 0), 0);
  const sgst = invoice.lines.reduce((sum, line) => sum + Number(line.sgstPaisa ?? 0), 0);
  const igst = invoice.lines.reduce((sum, line) => sum + Number(line.igstPaisa ?? 0), 0);
  const inventory = invoice.lines.map((line) => `
          <INVENTORYENTRIES.LIST>
            <STOCKITEMNAME>${escapeXml(line.productName)}</STOCKITEMNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <RATE>${rupees(line.qty > 0 ? line.taxableValuePaisa / line.qty : 0)}</RATE>
            <AMOUNT>-${rupees(line.taxableValuePaisa)}</AMOUNT>
            <ACTUALQTY>${line.qty} packet</ACTUALQTY>
            <BILLEDQTY>${line.qty} packet</BILLEDQTY>
            <HSNCODE>${escapeXml(line.hsnCode)}</HSNCODE>
            <GSTOVERRIDDEN>No</GSTOVERRIDDEN>
            <GSTRATE>${Number(line.gstRate ?? 0)}</GSTRATE>
          </INVENTORYENTRIES.LIST>`).join("");

  return `
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Sales" ACTION="Create" OBJVIEW="Invoice Voucher View">
            <DATE>${tallyDate(invoice.invoiceDate)}</DATE>
            <EFFECTIVEDATE>${tallyDate(invoice.invoiceDate)}</EFFECTIVEDATE>
            <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeXml(invoice.invoiceNumber)}</VOUCHERNUMBER>
            <REFERENCE>${escapeXml(invoice.invoiceNumber)}</REFERENCE>
            <PARTYLEDGERNAME>${escapeXml(invoice.customerId?.name ?? "Customer")}</PARTYLEDGERNAME>
            <PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>
            <PLACEOFSUPPLY>${escapeXml(invoice.placeOfSupplyState)}</PLACEOFSUPPLY>
            <NARRATION>Grainflow invoice ${escapeXml(invoice.invoiceNumber)}</NARRATION>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(invoice.customerId?.name ?? "Customer")}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
              <AMOUNT>${rupees(invoice.totalPaisa)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Sales - ${escapeXml(homeState)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>-${rupees(invoice.taxableValuePaisa)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            ${cgst > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Output CGST</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>-${rupees(cgst)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : ""}
            ${sgst > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Output SGST</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>-${rupees(sgst)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : ""}
            ${igst > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Output IGST</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>-${rupees(igst)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : ""}${inventory}
          </VOUCHER>
        </TALLYMESSAGE>`;
}

function purchaseVoucher(purchase: ExportPurchase) {
  const totalPaisa = purchase.lines.reduce((sum, line) => sum + Number(line.qty ?? 0) * Number(line.ratePaisa ?? 0), 0);
  const supplierName = purchase.supplierId?.name ?? "Supplier";
  const reference = purchase.invoiceRefNumber?.trim() || purchase._id.toString().slice(-8);
  const inventory = purchase.lines.map((line) => {
    const amountPaisa = Number(line.qty ?? 0) * Number(line.ratePaisa ?? 0);
    return `
          <INVENTORYENTRIES.LIST>
            <STOCKITEMNAME>${escapeXml(line.itemName)}</STOCKITEMNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <RATE>${rupees(line.ratePaisa)}</RATE>
            <AMOUNT>${rupees(amountPaisa)}</AMOUNT>
            <ACTUALQTY>${line.qty} ${escapeXml(line.unit)}</ACTUALQTY>
            <BILLEDQTY>${line.qty} ${escapeXml(line.unit)}</BILLEDQTY>
          </INVENTORYENTRIES.LIST>`;
  }).join("");

  return `
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Purchase" ACTION="Create" OBJVIEW="Invoice Voucher View">
            <DATE>${tallyDate(purchase.purchaseDate)}</DATE>
            <EFFECTIVEDATE>${tallyDate(purchase.purchaseDate)}</EFFECTIVEDATE>
            <VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeXml(reference)}</VOUCHERNUMBER>
            <REFERENCE>${escapeXml(reference)}</REFERENCE>
            <PARTYLEDGERNAME>${escapeXml(supplierName)}</PARTYLEDGERNAME>
            <PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>
            <NARRATION>Grainflow purchase ${escapeXml(reference)}</NARRATION>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(supplierName)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
              <AMOUNT>-${rupees(totalPaisa)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>
            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>Purchase - ${escapeXml(supplierName)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
              <AMOUNT>${rupees(totalPaisa)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>${inventory}
          </VOUCHER>
        </TALLYMESSAGE>`;
}

export async function buildTallyExport(from: Date, to: Date) {
  const [settings, invoices, purchases] = await Promise.all([
    getSettings(),
    Invoice.find({ status: "active", invoiceDate: { $gte: from, $lte: to } })
      .sort({ invoiceDate: 1, invoiceNumber: 1 })
      .populate("customerId", "name")
      .lean() as Promise<ExportInvoice[]>,
    Purchase.find({ status: "posted", purchaseDate: { $gte: from, $lte: to } })
      .sort({ purchaseDate: 1, _id: 1 })
      .populate("supplierId", "name")
      .lean() as Promise<ExportPurchase[]>,
  ]);

  const vouchers = [
    ...invoices.map((invoice) => salesVoucher(invoice, settings.homeState ?? "Local")),
    ...purchases.map((purchase) => purchaseVoucher(purchase)),
  ].join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(settings.factoryName ?? "Grainflow")}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${vouchers}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}
