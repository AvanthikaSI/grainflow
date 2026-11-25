import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { AppError } from "@/src/lib/apiError";
import { connectDB } from "@/src/lib/db";
import { Invoice } from "@/src/models";

function digitsFromHash(hash: string, length: number) {
  let value = "";
  let index = 0;
  while (value.length < length) {
    value += parseInt(hash.slice(index, index + 4), 16).toString().padStart(5, "0");
    index += 4;
  }
  return value.slice(0, length);
}

function qrPayload(input: {
  irn: string;
  ackNumber: string;
  eWayBillNumber: string;
  invoiceNumber: string;
  totalPaisa: number;
  generatedAt: Date;
}) {
  return JSON.stringify({
    provider: "grainflow-mock",
    irn: input.irn,
    ackNumber: input.ackNumber,
    eWayBillNumber: input.eWayBillNumber,
    invoiceNumber: input.invoiceNumber,
    totalPaisa: input.totalPaisa,
    generatedAt: input.generatedAt.toISOString(),
  });
}

export type EInvoiceResult = {
  invoiceId: string;
  invoiceNumber: string;
  irn: string;
  qrPayload: string;
  ackNumber: string;
  ackAt: Date;
  eWayBillNumber: string;
  eWayBillGeneratedAt: Date;
};

export async function generateEInvoice(invoiceId: string, actorId?: string): Promise<EInvoiceResult> {
  await connectDB();
  if (!Types.ObjectId.isValid(invoiceId)) throw new AppError(400, "Invalid invoice identifier");

  const invoice = await Invoice.findOne({ _id: invoiceId, status: "active" }).populate("customerId", "name gstin state");
  if (!invoice) throw new AppError(404, "Active invoice not found");

  if (invoice.eInvoiceIrn && invoice.eInvoiceQrPayload && invoice.eInvoiceAckNumber && invoice.eWayBillNumber) {
    return {
      invoiceId: invoice._id.toString(),
      invoiceNumber: invoice.invoiceNumber,
      irn: invoice.eInvoiceIrn,
      qrPayload: invoice.eInvoiceQrPayload,
      ackNumber: invoice.eInvoiceAckNumber,
      ackAt: invoice.eInvoiceAckAt ?? new Date(),
      eWayBillNumber: invoice.eWayBillNumber,
      eWayBillGeneratedAt: invoice.eWayBillGeneratedAt ?? new Date(),
    };
  }

  const now = new Date();
  const customer = invoice.customerId as unknown as { gstin?: string | null; state?: string };
  const seed = [
    invoice.invoiceNumber,
    invoice.totalPaisa,
    invoice.taxPaisa,
    invoice.placeOfSupplyState,
    customer?.gstin ?? "",
    invoice.invoiceDate.toISOString(),
    actorId ?? "",
  ].join("|");
  const hash = createHash("sha256").update(seed).digest("hex");
  const irn = hash;
  const ackNumber = digitsFromHash(hash, 12);
  const eWayBillNumber = digitsFromHash(createHash("sha256").update(`ewb|${seed}`).digest("hex"), 12);
  const payload = qrPayload({ irn, ackNumber, eWayBillNumber, invoiceNumber: invoice.invoiceNumber, totalPaisa: invoice.totalPaisa, generatedAt: now });

  invoice.eInvoiceIrn = irn;
  invoice.eInvoiceQrPayload = payload;
  invoice.eInvoiceAckNumber = ackNumber;
  invoice.eInvoiceAckAt = now;
  invoice.eWayBillNumber = eWayBillNumber;
  invoice.eWayBillGeneratedAt = now;
  await invoice.save();

  return {
    invoiceId: invoice._id.toString(),
    invoiceNumber: invoice.invoiceNumber,
    irn,
    qrPayload: payload,
    ackNumber,
    ackAt: now,
    eWayBillNumber,
    eWayBillGeneratedAt: now,
  };
}
