import { ClientSession, Types } from "mongoose";
import { AppError } from "@/src/lib/apiError";
import { getFinancialYearKey, formatCreditNoteNumber, formatInvoiceNumber, nextSequence } from "@/src/lib/financial-year";
import { calculateInvoiceTotals, calculateLineTax } from "@/src/lib/gst";
import { connectDB } from "@/src/lib/db";
import { checkStockCoverage, postStockMovement, releaseStock, reserveStock } from "@/src/lib/ledger";
import { getSettings } from "@/src/lib/settings";
import { withTransaction } from "@/src/lib/transactions";
import { CreditNote, Customer, Dispatch, Invoice, Order, Payment, Product, ReversalEntry, StockLock, User } from "@/src/models";

function objectId(value: string) {
  if (!Types.ObjectId.isValid(value)) throw new AppError(400, `Invalid identifier: ${value}`);
  return new Types.ObjectId(value);
}

export async function createOrder(input: {
  customerId: string;
  salesmanId: string;
  lines: Array<{ productId: string; qty: number; unitPricePaisa?: number }>;
  requestedAt?: Date;
  createdBy?: string;
}, actorId?: string) {
  await connectDB();

  return withTransaction(async (session) => {
    const customer = await Customer.findById(input.customerId).session(session).lean();
    if (!customer || customer.isActive === false) throw new AppError(404, "Customer not found");

    const salesman = await User.findById(input.salesmanId).session(session).lean();
    if (!salesman || salesman.isActive === false) throw new AppError(404, "Salesman not found");

    const lines: Array<Record<string, unknown>> = [];
    const stockChecks: Array<Record<string, unknown>> = [];

    for (const line of input.lines) {
      if (!Number.isInteger(line.qty) || line.qty <= 0) throw new AppError(400, "Order quantities must be whole numbers");
      const product = await Product.findById(line.productId).session(session).lean();
      if (!product || product.isActive === false) throw new AppError(404, `Product not found: ${line.productId}`);
      const unitPricePaisa = line.unitPricePaisa ?? product.sellingPricePaisa;
      const coverage = await checkStockCoverage(product._id.toString(), line.qty, session);
      stockChecks.push({ ...coverage, productName: product.name });
      lines.push({
        productId: product._id,
        productName: product.name,
        qty: line.qty,
        unitPricePaisa,
      });
    }

    const order = await Order.create([{
      customerId: customer._id,
      salesmanId: salesman._id,
      lines,
      status: "submitted",
      requestedAt: input.requestedAt ?? new Date(),
      stockCheckResult: stockChecks,
      createdBy: actorId ? objectId(actorId) : undefined,
    }], { session });

    return order[0];
  });
}

export async function approveOrder(orderId: string, actorId?: string, overrides?: {
  lines?: Array<{ productId: string; qty?: number; unitPricePaisa?: number }>;
}) {
  await connectDB();

  return withTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order) throw new AppError(404, "Order not found");
    if (order.status !== "submitted") throw new AppError(409, "Only submitted orders can be approved");

    const customer = await Customer.findById(order.customerId).session(session).lean();
    if (!customer) throw new AppError(404, "Customer not found");

    const settings = await getSettings();
    if (!settings.homeState) throw new AppError(409, "Configure the factory home state in settings before invoicing");
    const intraState = customer.state === settings.homeState;
    const overrideLines = overrides?.lines ?? [];
    const invoiceLineInputs: Array<{ taxableValuePaisa: number; gstRate: number }> = [];
    const invoiceLines: Array<Record<string, unknown>> = [];
    const updatedOrderLines: Array<Record<string, unknown>> = [];
    const stockChecks: Array<Record<string, unknown>> = [];

    for (const line of order.lines) {
      const product = await Product.findById(line.productId).session(session).lean();
      if (!product) throw new AppError(404, `Product not found: ${line.productId}`);
      const override = overrideLines.find((item) => item.productId === line.productId.toString());
      const qty = override?.qty ?? line.qty;
      const unitPricePaisa = override?.unitPricePaisa ?? line.unitPricePaisa;
      if (!Number.isInteger(qty) || qty <= 0) throw new AppError(400, "Approved quantities must be whole numbers");

      const taxableValuePaisa = qty * unitPricePaisa;
      const tax = calculateLineTax(taxableValuePaisa, product.gstRate, intraState);
      invoiceLineInputs.push({ taxableValuePaisa, gstRate: product.gstRate });
      invoiceLines.push({
        productId: product._id,
        productName: product.name,
        qty,
        hsnCode: product.hsnCode,
        taxableValuePaisa,
        gstRate: product.gstRate,
        cgstPaisa: tax.cgstPaisa,
        sgstPaisa: tax.sgstPaisa,
        igstPaisa: tax.igstPaisa,
      });
      updatedOrderLines.push({ productId: product._id, productName: product.name, qty, unitPricePaisa });

      await reserveStock(product._id.toString(), qty, session);
      stockChecks.push({ productId: product._id, productName: product.name, requested: qty, covered: true, shortage: 0 });
    }

    const totals = calculateInvoiceTotals(invoiceLineInputs, intraState);
    const financialYearKey = getFinancialYearKey();
    const sequence = await nextSequence(`invoice-${financialYearKey}`, session);
    const invoiceNumber = formatInvoiceNumber(sequence, financialYearKey);
    const invoice = await Invoice.create([{
      orderId: order._id,
      invoiceNumber,
      customerId: customer._id,
      lines: invoiceLines,
      placeOfSupplyState: customer.state,
      taxableValuePaisa: invoiceLineInputs.reduce((total, line) => total + line.taxableValuePaisa, 0),
      taxPaisa: totals.taxPaisa,
      totalPaisa: totals.totalPaisa,
      status: "active",
      invoiceDate: new Date(),
    }], { session });

    const updated = await Order.findOneAndUpdate(
      { _id: order._id, status: "submitted" },
      { $set: { status: "invoiced", invoiceId: invoice[0]._id, lines: updatedOrderLines, stockCheckResult: stockChecks } },
      { new: true, session },
    );
    if (!updated) throw new AppError(409, "Order status changed while approving");

    return invoice[0];
  });
}

export async function rejectOrder(orderId: string, actorId?: string, reason?: string) {
  await connectDB();
  const updated = await Order.findOneAndUpdate(
    { _id: objectId(orderId), status: "submitted" },
    { $set: { status: "rejected", rejectionReason: reason } },
    { new: true, runValidators: true },
  );
  if (!updated) throw new AppError(409, "Only submitted orders can be rejected");
  return updated;
}

export async function dispatchInvoice(input: {
  invoiceId: string;
  lines?: Array<{ productId: string; qty: number }>;
  createdBy?: string;
}, actorId?: string) {
  await connectDB();

  return withTransaction(async (session) => {
    const invoice = await Invoice.findById(input.invoiceId).session(session);
    if (!invoice) throw new AppError(404, "Invoice not found");
    if (invoice.status === "cancelled") throw new AppError(409, "Cancelled invoices cannot be dispatched");
    const invoiceLines = invoice.lines as Array<{
      productId: { toString(): string };
      productName?: string;
      qty: number;
      taxableValuePaisa: number;
    }>;

    const requested = input.lines?.length
      ? input.lines
      : invoiceLines.map((line) => ({ productId: line.productId.toString(), qty: line.qty }));

    const dispatched = await Dispatch.find({ invoiceId: invoice._id, status: "active" }).session(session).lean();
    const alreadySent = new Map<string, number>();
    for (const record of dispatched) {
      for (const line of record.lines) {
        const key = line.productId.toString();
        alreadySent.set(key, (alreadySent.get(key) ?? 0) + line.qty);
      }
    }

    const dispatchLines: Array<Record<string, unknown>> = [];

    for (const line of requested) {
      const index = invoiceLines.findIndex((item) => item.productId.toString() === line.productId);
      if (index < 0) throw new AppError(400, `Product is not on this invoice: ${line.productId}`);
      if (!Number.isInteger(line.qty) || line.qty <= 0) throw new AppError(400, "Dispatch quantities must be whole numbers");
      const remaining = invoiceLines[index].qty - (alreadySent.get(line.productId) ?? 0);
      if (line.qty > remaining) throw new AppError(409, "Dispatch quantity exceeds the invoice balance", { remaining });

      const lock = await StockLock.findOne({ itemId: objectId(line.productId) }).session(session);
      if ((lock?.reservedBaseQty ?? 0) < line.qty) throw new AppError(409, "Order stock is not reserved for this product");

      const ratePaisaPerBaseUnit = Math.round(invoiceLines[index].taxableValuePaisa / invoiceLines[index].qty);
      await postStockMovement({
        itemId: line.productId,
        itemKind: "finished_good",
        direction: "out",
        qtyBase: line.qty,
        ratePaisaPerBaseUnit,
        sourceType: "dispatch",
        sourceId: invoice._id.toString(),
        lineKey: `dispatch:${invoice._id.toString()}:${index}`,
        createdBy: actorId,
        session,
      });
      await releaseStock(line.productId, line.qty, session);
      dispatchLines.push({
        productId: objectId(line.productId),
        productName: invoiceLines[index].productName,
        qty: line.qty,
      });
    }

    const created = await Dispatch.create([{
      invoiceId: invoice._id,
      lines: dispatchLines,
      dispatchedAt: new Date(),
      status: "active",
      createdBy: actorId ? objectId(actorId) : undefined,
    }], { session });

    if (invoice.orderId) {
      await Order.findOneAndUpdate(
        { _id: invoice.orderId, status: "invoiced" },
        { $set: { status: "dispatched" } },
        { session },
      );
    }
    return created[0];
  });
}

export async function getOutstanding(invoiceId: string, session?: ClientSession) {
  const invoice = await Invoice.findById(objectId(invoiceId)).session(session ?? null).lean();
  if (!invoice || invoice.status === "cancelled") return 0;
  const aggregate = Payment.aggregate([
    { $match: { invoiceId: objectId(invoiceId), status: "active" } },
    { $group: { _id: null, paid: { $sum: "$amountPaisa" } } },
  ]);
  if (session) aggregate.session(session);
  const rows = (await aggregate) as Array<{ paid: number }>;
  return Math.max(invoice.totalPaisa - (rows[0]?.paid ?? 0), 0);
}

export async function recordPayment(input: {
  invoiceId: string;
  customerId: string;
  amountPaisa: number;
  method: "cash" | "upi" | "bank_transfer" | "cheque";
  paidAt?: Date;
  reference?: string;
  createdBy?: string;
}, actorId?: string) {
  await connectDB();

  return withTransaction(async (session) => {
    const invoice = await Invoice.findById(input.invoiceId).session(session).lean();
    if (!invoice || invoice.status === "cancelled") throw new AppError(404, "Active invoice not found");
    const outstanding = await getOutstanding(input.invoiceId, session);
    if (input.amountPaisa > outstanding) {
      throw new AppError(409, "Payment exceeds the invoice outstanding amount", { outstanding });
    }
    const payment = await Payment.create([{
      invoiceId: invoice._id,
      customerId: objectId(input.customerId),
      amountPaisa: input.amountPaisa,
      method: input.method,
      paidAt: input.paidAt ?? new Date(),
      reference: input.reference,
      createdBy: actorId ? objectId(actorId) : undefined,
    }], { session });
    return payment[0];
  });
}

export async function cancelInvoice(invoiceId: string, actorId?: string, reason?: string) {
  await connectDB();

  return withTransaction(async (session) => {
    const invoice = await Invoice.findById(invoiceId).session(session);
    if (!invoice) throw new AppError(404, "Invoice not found");
    if (invoice.status === "cancelled") throw new AppError(409, "Invoice is already cancelled");
    const invoiceLines = invoice.lines as Array<{
      productId: { toString(): string };
      productName?: string;
      qty: number;
      taxableValuePaisa: number;
      cgstPaisa: number;
      sgstPaisa: number;
      igstPaisa: number;
    }>;

    const financialYearKey = getFinancialYearKey(invoice.invoiceDate);
    const sequence = await nextSequence(`creditnote-${financialYearKey}`, session);
    const reversalId = new Types.ObjectId();
    const lines: Array<Record<string, unknown>> = [];

    const dispatches = await Dispatch.find({ invoiceId: invoice._id, status: "active" }).session(session);
    for (const dispatch of dispatches) {
      for (const [index, line] of dispatch.lines.entries()) {
        const entry = await postStockMovement({
          itemId: line.productId.toString(),
          itemKind: "finished_good",
          direction: "in",
          qtyBase: line.qty,
          sourceType: "dispatch_return",
          sourceId: invoice._id.toString(),
          lineKey: `credit:${invoice._id.toString()}:${dispatch._id.toString()}:${index}`,
          createdBy: actorId,
          session,
        });
        lines.push({ itemId: line.productId, itemKind: "finished_good", direction: "in", qtyBase: line.qty, ledgerEntryId: entry._id });
      }
      dispatch.status = "cancelled";
      dispatch.reversalId = reversalId;
      await dispatch.save({ session });
    }

    if (!dispatches.length) {
      for (const line of invoiceLines) {
        await releaseStock(line.productId.toString(), line.qty, session);
      }
    }

    const payments = await Payment.find({ invoiceId: invoice._id, status: "active" }).session(session);
    for (const payment of payments) {
      payment.status = "cancelled";
      payment.reversalId = reversalId;
      await payment.save({ session });
    }

    const creditNote = await CreditNote.create([{
      invoiceId: invoice._id,
      creditNoteNumber: formatCreditNoteNumber(sequence, financialYearKey),
      customerId: invoice.customerId,
      reason,
      lines: invoiceLines.map((line) => ({
        productId: line.productId,
        productName: line.productName,
        qty: line.qty,
        amountPaisa: line.taxableValuePaisa + line.cgstPaisa + line.sgstPaisa + line.igstPaisa,
      })),
      totalPaisa: invoice.totalPaisa,
      reversalId,
      createdBy: actorId ? objectId(actorId) : undefined,
    }], { session });

    await ReversalEntry.create([{
      _id: reversalId,
      sourceType: "invoice",
      sourceId: invoice._id,
      reason: reason ?? "Invoice cancelled",
      lines,
      createdBy: actorId ? objectId(actorId) : undefined,
    }], { session });

    const updated = await Invoice.findOneAndUpdate(
      { _id: invoice._id },
      { $set: { status: "cancelled", creditNoteId: creditNote[0]._id, reversalId } },
      { new: true, session },
    );
    return updated;
  });
}
