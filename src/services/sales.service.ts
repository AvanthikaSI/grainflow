import { ClientSession, Types } from "mongoose";
import { AppError } from "@/src/lib/apiError";
import { rateSubPaisaFromPurchaseRate } from "@/src/lib/costing";
import { getFinancialYearKey, formatCreditNoteNumber, formatInvoiceNumber, nextSequence } from "@/src/lib/financial-year";
import { calculateInvoiceTotals, calculateLineTax } from "@/src/lib/gst";
import { connectDB } from "@/src/lib/db";
import { checkStockCoverage, getBatchAvailability, postStockMovement, releaseStock, reserveStock } from "@/src/lib/ledger";
import type { Role } from "@/src/lib/rbac";
import { getSettings } from "@/src/lib/settings";
import { withTransaction } from "@/src/lib/transactions";
import { CreditNote, Customer, Dispatch, Invoice, Order, Payment, Product, ReversalEntry, StockLock, User } from "@/src/models";

function objectId(value: string) {
  if (!Types.ObjectId.isValid(value)) throw new AppError(400, `Invalid identifier: ${value}`);
  return new Types.ObjectId(value);
}

function refId(value: unknown) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (value instanceof Types.ObjectId) return value.toString();
  if (typeof value === "object") {
    const _id = (value as { _id?: unknown })._id;
    return _id ? String(_id) : "";
  }
  return String(value);
}

export async function createOrder(input: {
  customerId: string;
  salesmanId: string;
  lines: Array<{ productId: string; qty: number; unitPricePaisa?: number }>;
  requestedAt?: Date;
  clientRequestId?: string;
  captureSource?: "online" | "offline_sync";
  createdBy?: string;
}, actorId?: string, actorRole?: Role) {
  await connectDB();

  return withTransaction(async (session) => {
    if (input.clientRequestId) {
      const existing = await Order.findOne({ clientRequestId: input.clientRequestId }).session(session).lean();
      if (existing) {
        if (existing.salesmanId.toString() !== input.salesmanId) {
          throw new AppError(409, "This offline order id is already used by another salesman");
        }
        return existing;
      }
    }

    const customer = await Customer.findById(input.customerId).session(session).lean();
    if (!customer || customer.isActive === false) throw new AppError(404, "Customer not found");

    const salesman = await User.findById(input.salesmanId).session(session).lean();
    if (!salesman || salesman.isActive === false) throw new AppError(404, "Salesman not found");

    if (actorRole === "salesman") {
      if (!actorId || salesman._id.toString() !== actorId) {
        throw new AppError(403, "Salesmen can only create orders for themselves");
      }
      const assigned = (salesman.assignedCustomers ?? []).map((id: unknown) => String(id));
      if (assigned.length && !assigned.includes(customer._id.toString())) {
        throw new AppError(403, "This customer is not assigned to you");
      }
    }

    const lines: Array<Record<string, unknown>> = [];
    const stockChecks: Array<Record<string, unknown>> = [];
    const productIds = new Set<string>();

    for (const line of input.lines) {
      if (!Number.isInteger(line.qty) || line.qty <= 0) throw new AppError(400, "Order quantities must be whole numbers");
      if (productIds.has(line.productId)) throw new AppError(400, "Duplicate product lines are not allowed");
      productIds.add(line.productId);
      const product = await Product.findById(line.productId).session(session).lean();
      if (!product || product.isActive === false) throw new AppError(404, `Product not found: ${line.productId}`);
      const unitPricePaisa = actorRole === "salesman" ? product.sellingPricePaisa : (line.unitPricePaisa ?? product.sellingPricePaisa);
      const coverage = await checkStockCoverage(product._id.toString(), line.qty, session);
      stockChecks.push({ ...coverage, productName: product.name });
      lines.push({
        productId: product._id,
        productName: product.name,
        qty: line.qty,
        unitPricePaisa,
      });
    }

    try {
      const order = await Order.create([{
        customerId: customer._id,
        salesmanId: salesman._id,
        lines,
        status: "submitted",
        requestedAt: input.requestedAt ?? new Date(),
        clientRequestId: input.clientRequestId,
        captureSource: input.captureSource ?? "online",
        stockCheckResult: stockChecks,
        createdBy: actorId ? objectId(actorId) : undefined,
      }], { session });
      return order[0];
    } catch (error) {
      if (input.clientRequestId && typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
        const existing = await Order.findOne({ clientRequestId: input.clientRequestId }).session(session).lean();
        if (existing) return existing;
      }
      throw error;
    }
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
    const orderProductIds = new Set(order.lines.map((line: { productId: unknown }) => String(line.productId)));
    for (const override of overrideLines) {
      if (!orderProductIds.has(override.productId)) {
        throw new AppError(400, `Override product is not on this order: ${override.productId}`);
      }
    }
    const invoiceLineInputs: Array<{ taxableValuePaisa: number; gstRate: number }> = [];
    const invoiceLines: Array<Record<string, unknown>> = [];
    const updatedOrderLines: Array<Record<string, unknown>> = [];
    const stockChecks: Array<Record<string, unknown>> = [];
    const reservations: Array<{ productId: string; qty: number }> = [];

    for (const line of order.lines) {
      const product = await Product.findById(line.productId).session(session ?? null).lean();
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

      const coverage = await checkStockCoverage(product._id.toString(), qty, session);
      if (!coverage.covered) throw new AppError(409, `Insufficient stock for ${product.name}`, coverage);
      reservations.push({ productId: product._id.toString(), qty });
      stockChecks.push({ ...coverage, productId: product._id, productName: product.name });
    }

    for (const reservation of reservations) {
      await reserveStock(reservation.productId, reservation.qty, session);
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
      { returnDocument: "after", session },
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
    { returnDocument: "after", runValidators: true },
  );
  if (!updated) throw new AppError(409, "Only submitted orders can be rejected");
  return updated;
}

export async function getOrderDetail(orderId: string, actor: { id?: string; role?: Role }) {
  await connectDB();
  const order = await Order.findById(objectId(orderId))
    .populate("customerId", "name type state gstin address phone")
    .populate("salesmanId", "name role")
    .populate("lines.productId", "name sku sellingPricePaisa gstRate hsnCode")
    .lean();
  if (!order) throw new AppError(404, "Order not found");
  if (actor.role === "salesman" && refId(order.salesmanId) !== actor.id) {
    throw new AppError(403, "You can only view your own orders");
  }

  const coverage = await Promise.all(order.lines.map(async (line: { productId?: unknown; productName?: string; qty: number }) => {
    const product = (line.productId ?? null) as unknown as { _id?: unknown; name?: string } | null;
    const productId = refId(product ?? line.productId);
    const result = await checkStockCoverage(productId, line.qty);
    return { ...result, productName: line.productName ?? product?.name ?? "Product" };
  }));

  return { order, coverage };
}

export async function getInvoiceDetail(invoiceId: string, actor: { id?: string; role?: Role }) {
  await connectDB();
  const invoice = await Invoice.findById(objectId(invoiceId))
    .populate("customerId", "name type state gstin address phone")
    .populate("orderId", "status salesmanId requestedAt")
    .populate("lines.productId", "name sku hsnCode")
    .lean();
  if (!invoice) throw new AppError(404, "Invoice not found");
  if (actor.role === "salesman" && refId((invoice.orderId as { salesmanId?: unknown } | null)?.salesmanId) !== actor.id) {
    throw new AppError(403, "You can only view invoices for your own orders");
  }

  const [dispatches, payments, outstanding] = await Promise.all([
    Dispatch.find({ invoiceId: invoice._id }).sort({ dispatchedAt: 1 }).lean(),
    Payment.find({ invoiceId: invoice._id }).sort({ paidAt: 1 }).lean(),
    getOutstanding(invoice._id.toString()),
  ]);

  return { invoice, dispatches, payments, outstanding };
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

    const requestedIds = new Set<string>();
    for (const line of requested) {
      if (requestedIds.has(line.productId)) throw new AppError(400, "Duplicate dispatch product lines are not allowed");
      requestedIds.add(line.productId);
    }

    const dispatched = await Dispatch.find({ invoiceId: invoice._id, status: "active" }).session(session).lean();
    const alreadySent = new Map<string, number>();
    for (const record of dispatched) {
      for (const line of record.lines) {
        const key = line.productId.toString();
        alreadySent.set(key, (alreadySent.get(key) ?? 0) + line.qty);
      }
    }

    const dispatchId = new Types.ObjectId();
    const newlySent = new Map<string, number>();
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
      const rateSubPaisaPerBaseUnit = rateSubPaisaFromPurchaseRate(invoiceLines[index].taxableValuePaisa, invoiceLines[index].qty);
      const batchAllocations: Array<Record<string, unknown>> = [];
      let toAllocate = line.qty;
      const lots = await getBatchAvailability(line.productId, session);
      for (const lot of lots) {
        if (toAllocate <= 0) break;
        const qty = Math.min(lot.remainingBaseQty, toAllocate);
        await postStockMovement({
          itemId: line.productId,
          itemKind: "finished_good",
          direction: "out",
          qtyBase: qty,
          ratePaisaPerBaseUnit,
          rateSubPaisaPerBaseUnit,
          totalValuePaisa: Math.round((invoiceLines[index].taxableValuePaisa * qty) / invoiceLines[index].qty),
          sourceType: "dispatch",
          sourceId: invoice._id.toString(),
          lineKey: `dispatch:${dispatchId.toString()}:${index}:batch:${lot.batchId}`,
          batchId: lot.batchId,
          batchNumber: lot.batchNumber,
          expiryDate: lot.expiryDate,
          createdBy: actorId,
          session,
        });
        batchAllocations.push({
          batchId: objectId(lot.batchId),
          batchNumber: lot.batchNumber,
          expiryDate: lot.expiryDate,
          qty,
        });
        toAllocate -= qty;
      }
      if (toAllocate > 0) {
        await postStockMovement({
          itemId: line.productId,
          itemKind: "finished_good",
          direction: "out",
          qtyBase: toAllocate,
          ratePaisaPerBaseUnit,
          rateSubPaisaPerBaseUnit,
          totalValuePaisa: Math.round((invoiceLines[index].taxableValuePaisa * toAllocate) / invoiceLines[index].qty),
          sourceType: "dispatch",
          sourceId: invoice._id.toString(),
          lineKey: `dispatch:${dispatchId.toString()}:${index}:unbatched`,
          createdBy: actorId,
          session,
        });
        batchAllocations.push({ batchNumber: "Unbatched", qty: toAllocate });
      }
      await releaseStock(line.productId, line.qty, session);
      newlySent.set(line.productId, (newlySent.get(line.productId) ?? 0) + line.qty);
      dispatchLines.push({
        productId: objectId(line.productId),
        productName: invoiceLines[index].productName,
        qty: line.qty,
        batchAllocations,
      });
    }

    const created = await Dispatch.create([{
      _id: dispatchId,
      invoiceId: invoice._id,
      lines: dispatchLines,
      dispatchedAt: new Date(),
      status: "active",
      createdBy: actorId ? objectId(actorId) : undefined,
    }], { session });

    const fullyDispatched = invoiceLines.every((line) => {
      const productId = line.productId.toString();
      const sent = (alreadySent.get(productId) ?? 0) + (newlySent.get(productId) ?? 0);
      return sent >= line.qty;
    });
    if (fullyDispatched && invoice.orderId) {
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
      customerId: invoice.customerId,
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
    const dispatchedByProduct = new Map<string, number>();
    for (const dispatch of dispatches) {
      for (const [index, line] of dispatch.lines.entries()) {
        const productId = line.productId.toString();
        dispatchedByProduct.set(productId, (dispatchedByProduct.get(productId) ?? 0) + line.qty);
        const batchAllocations = (line.batchAllocations ?? []) as Array<{
          batchId?: { toString(): string };
          batchNumber?: string;
          expiryDate?: Date;
          qty: number;
        }>;
        const allocations: Array<{ batchId?: { toString(): string }; batchNumber?: string; expiryDate?: Date; qty: number }> = batchAllocations.length ? batchAllocations : [{ qty: line.qty }];
        for (const [allocationIndex, allocation] of allocations.entries()) {
          const invoiceLine = invoiceLines.find((item) => item.productId.toString() === productId);
          const returnRatePaisa = invoiceLine && invoiceLine.qty > 0
            ? Math.round(invoiceLine.taxableValuePaisa / invoiceLine.qty)
            : 0;
          const returnRateSubPaisa = invoiceLine && invoiceLine.qty > 0
            ? rateSubPaisaFromPurchaseRate(invoiceLine.taxableValuePaisa, invoiceLine.qty)
            : undefined;
          const returnTotalValuePaisa = invoiceLine && invoiceLine.qty > 0
            ? Math.round((invoiceLine.taxableValuePaisa * allocation.qty) / invoiceLine.qty)
            : 0;
          const entry = await postStockMovement({
            itemId: productId,
            itemKind: "finished_good",
            direction: "in",
            qtyBase: allocation.qty,
            ratePaisaPerBaseUnit: returnRatePaisa,
            rateSubPaisaPerBaseUnit: returnRateSubPaisa,
            totalValuePaisa: returnTotalValuePaisa,
            sourceType: "dispatch_return",
            sourceId: invoice._id.toString(),
            lineKey: `credit:${invoice._id.toString()}:${dispatch._id.toString()}:${index}:${allocationIndex}`,
            batchId: allocation.batchId?.toString(),
            batchNumber: allocation.batchNumber === "Unbatched" ? undefined : allocation.batchNumber,
            expiryDate: allocation.expiryDate,
            createdBy: actorId,
            session,
          });
          lines.push({ itemId: line.productId, itemKind: "finished_good", direction: "in", qtyBase: allocation.qty, ledgerEntryId: entry._id });
        }
      }
      dispatch.status = "cancelled";
      dispatch.reversalId = reversalId;
      await dispatch.save({ session });
    }

    const invoiceQtyByProduct = new Map<string, number>();
    for (const line of invoiceLines) {
      const productId = line.productId.toString();
      invoiceQtyByProduct.set(productId, (invoiceQtyByProduct.get(productId) ?? 0) + line.qty);
    }
    for (const [productId, invoiceQty] of invoiceQtyByProduct) {
      const remaining = Math.max(invoiceQty - (dispatchedByProduct.get(productId) ?? 0), 0);
      if (remaining > 0) await releaseStock(productId, remaining, session);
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
      { returnDocument: "after", session },
    );
    return updated;
  });
}
