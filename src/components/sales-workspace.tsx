"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle, Check, ChevronRight, ClipboardList, CloudUpload, Download, MapPin, Plus, ReceiptText,
  RefreshCw, Share2, ShoppingCart, Trash2, Truck, WalletCards, Wifi, WifiOff, X,
} from "lucide-react";
import { apiFetch } from "@/src/lib/client-api";
import { formatCount, formatPaisa, paisaFromRupees } from "@/src/lib/money";
import {
  cacheReferenceData, createClientRequestId, getCachedReferenceData, getQueuedOrders,
  queueOrder, removeQueuedOrder, updateQueuedOrder, type OfflineOrder,
} from "@/src/lib/offline-queue";
import { formatDate, StatusPill } from "@/src/components/ui";

type DocRef = string | {
  _id?: string;
  name?: string;
  invoiceNumber?: string;
  gstin?: string | null;
  state?: string;
  address?: string;
  phone?: string;
  sellingPricePaisa?: number;
  gstRate?: number;
  hsnCode?: string;
  status?: string;
  salesmanId?: DocRef;
  requestedAt?: string;
} | null;

type CustomerOption = {
  _id: string;
  name: string;
  type?: string;
  state?: string;
  gstin?: string | null;
  address?: string;
  phone?: string;
};

type ProductOption = {
  _id: string;
  name: string;
  sku?: string;
  sellingPricePaisa: number;
  gstRate: number;
  hsnCode?: string;
  cartonSize?: number;
};

type OrderLine = { productId: DocRef; productName?: string; qty: number; unitPricePaisa: number };
type OrderDoc = {
  _id: string;
  customerId: DocRef;
  salesmanId: DocRef;
  lines: OrderLine[];
  status: string;
  requestedAt: string;
  stockCheckResult?: unknown;
  rejectionReason?: string;
  invoiceId?: DocRef;
  clientRequestId?: string;
  captureSource?: "online" | "offline_sync";
};

type CoverageRow = {
  productId: string;
  productName?: string;
  available: number;
  reserved: number;
  requested: number;
  covered: boolean;
  shortage: number;
};

type OrderDetail = { order: OrderDoc; coverage: CoverageRow[] };

type InvoiceLine = {
  productId: DocRef;
  productName?: string;
  qty: number;
  hsnCode?: string;
  taxableValuePaisa: number;
  gstRate: number;
  cgstPaisa: number;
  sgstPaisa: number;
  igstPaisa: number;
};

type InvoiceDoc = {
  _id: string;
  invoiceNumber: string;
  customerId: DocRef;
  orderId: DocRef;
  lines: InvoiceLine[];
  placeOfSupplyState: string;
  taxableValuePaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  status: string;
  invoiceDate: string;
  creditNoteId?: string;
  reversalId?: string;
  eInvoiceIrn?: string;
  eInvoiceQrPayload?: string;
  eInvoiceAckNumber?: string;
  eInvoiceAckAt?: string;
  eWayBillNumber?: string;
  eWayBillGeneratedAt?: string;
};

type DispatchDoc = {
  _id: string;
  lines: Array<{
    productId: DocRef;
    productName?: string;
    qty: number;
    batchAllocations?: Array<{ batchNumber?: string; expiryDate?: string; qty: number }>;
  }>;
  dispatchedAt: string;
  status: string;
};

type VisitDoc = {
  _id: string;
  customerId: DocRef;
  lat: number;
  lng: number;
  accuracyMeters?: number;
  capturedAt: string;
  source: string;
  notes?: string;
};

type PaymentDoc = {
  _id: string;
  amountPaisa: number;
  method: string;
  paidAt: string;
  reference?: string;
  status: string;
};

type InvoiceDetail = {
  invoice: InvoiceDoc;
  dispatches: DispatchDoc[];
  payments: PaymentDoc[];
  outstanding: number;
};

type OrderDraftLine = { id: string; productId: string; qty: string };
type OrderEdit = { qty: string; price: string };

const paymentMethods = ["cash", "upi", "bank_transfer", "cheque"];

function refId(value: DocRef) {
  if (!value) return "";
  if (typeof value === "string") return value;
  return value._id ? String(value._id) : "";
}

function refName(value: DocRef, fallback = "—") {
  if (!value) return fallback;
  if (typeof value === "string") return fallback;
  return value.name ?? value.invoiceNumber ?? fallback;
}

function doc(value: DocRef) {
  return typeof value === "object" && value !== null ? value : null;
}

function orderTotal(order: OrderDoc) {
  return order.lines.reduce((total, line) => total + line.qty * line.unitPricePaisa, 0);
}

function invoiceCustomer(invoice: InvoiceDoc) {
  return doc(invoice.customerId);
}

function activeDispatchTotals(dispatches: DispatchDoc[]) {
  const totals = new Map<string, number>();
  for (const dispatch of dispatches) {
    if (dispatch.status === "cancelled") continue;
    for (const line of dispatch.lines) {
      const key = refId(line.productId);
      totals.set(key, (totals.get(key) ?? 0) + line.qty);
    }
  }
  return totals;
}

function invoiceRemaining(detail: InvoiceDetail) {
  const sent = activeDispatchTotals(detail.dispatches);
  const remaining = new Map<string, number>();
  for (const line of detail.invoice.lines) {
    const key = refId(line.productId);
    remaining.set(key, Math.max(line.qty - (sent.get(key) ?? 0), 0));
  }
  return remaining;
}

function draftLine(): OrderDraftLine {
  return { id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, productId: "", qty: "1" };
}

export function SalesWorkspace({ initialTab, focusId, canCreateOrder, canCreateVisit, canApprove, canReject, canDispatch, canRecordPayment, canCancelInvoice, canGenerateEInvoice }: {
  initialTab: "orders" | "invoices" | "visits";
  focusId?: string;
  canCreateOrder: boolean;
  canCreateVisit: boolean;
  canApprove: boolean;
  canReject: boolean;
  canDispatch: boolean;
  canRecordPayment: boolean;
  canCancelInvoice: boolean;
  canGenerateEInvoice: boolean;
}) {
  const [tab, setTab] = useState<"orders" | "invoices" | "visits">(initialTab);
  const [orders, setOrders] = useState<OrderDoc[]>([]);
  const [invoices, setInvoices] = useState<InvoiceDoc[]>([]);
  const [visits, setVisits] = useState<VisitDoc[]>([]);
  const [visitCustomerId, setVisitCustomerId] = useState("");
  const [visitNotes, setVisitNotes] = useState("");
  const [visitSaving, setVisitSaving] = useState(false);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(focusId ?? null);
  const [orderDetail, setOrderDetail] = useState<OrderDetail | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(initialTab === "invoices" ? focusId ?? null : null);
  const [invoiceDetail, setInvoiceDetail] = useState<InvoiceDetail | null>(null);
  const [showOrderForm, setShowOrderForm] = useState(false);
  const [customerQuery, setCustomerQuery] = useState("");
  const [orderForm, setOrderForm] = useState<{ customerId: string; lines: OrderDraftLine[] }>({ customerId: "", lines: [draftLine()] });
  const [edits, setEdits] = useState<Record<string, OrderEdit>>({});
  const [rejectionReason, setRejectionReason] = useState("");
  const [dispatchQuantities, setDispatchQuantities] = useState<Record<string, string>>({});
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("upi");
  const [paymentReference, setPaymentReference] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [online, setOnline] = useState(true);
  const [queuedOrders, setQueuedOrders] = useState<OfflineOrder[]>([]);
  const [referenceCacheAt, setReferenceCacheAt] = useState("");
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);

  const loadOrders = useCallback(async () => {
    const result = await apiFetch<{ data: OrderDoc[] }>("/api/orders?limit=100&sort=requestedAt:desc");
    setOrders(result.data);
  }, []);

  const loadInvoices = useCallback(async () => {
    const result = await apiFetch<{ data: InvoiceDoc[] }>("/api/invoices?limit=100&sort=invoiceDate:desc");
    setInvoices(result.data);
  }, []);

  const loadVisits = useCallback(async () => {
    const result = await apiFetch<{ data: VisitDoc[] }>("/api/visits?limit=30&sort=capturedAt:desc");
    setVisits(result.data);
  }, []);

  const loadReferences = useCallback(async () => {
    try {
      const [customerResult, productResult] = await Promise.all([
        apiFetch<{ data: CustomerOption[] }>("/api/customers?active=true&limit=200&sort=name:asc"),
        apiFetch<{ data: ProductOption[] }>("/api/products?active=true&limit=200&sort=name:asc"),
      ]);
      setCustomers(customerResult.data);
      setProducts(productResult.data);
      const cached = await cacheReferenceData(customerResult.data, productResult.data).catch(() => null);
      if (cached) setReferenceCacheAt(cached.savedAt);
      return;
    } catch (caught) {
      const cached = await getCachedReferenceData().catch(() => null);
      if (!cached) throw caught;
      setCustomers(cached.customers);
      setProducts(cached.products);
      setReferenceCacheAt(cached.savedAt);
    }
  }, []);

  const loadOrderDetail = useCallback(async (id: string) => {
    setSelectedOrderId(id);
    setSelectedInvoiceId(null);
    setInvoiceDetail(null);
    setDetailLoading(true);
    setError("");
    try {
      const detail = await apiFetch<OrderDetail>(`/api/orders/${id}/detail`);
      setOrderDetail(detail);
      const nextEdits: Record<string, OrderEdit> = {};
      for (const line of detail.order.lines) {
        const key = refId(line.productId);
        nextEdits[key] = { qty: String(line.qty), price: (line.unitPricePaisa / 100).toFixed(2) };
      }
      setEdits(nextEdits);
      setRejectionReason("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load order");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const loadInvoiceDetail = useCallback(async (id: string) => {
    setSelectedInvoiceId(id);
    setSelectedOrderId(null);
    setOrderDetail(null);
    setDetailLoading(true);
    setError("");
    try {
      const detail = await apiFetch<InvoiceDetail>(`/api/invoices/${id}/detail`);
      setInvoiceDetail(detail);
      const remaining = invoiceRemaining(detail);
      setDispatchQuantities(Object.fromEntries(Array.from(remaining.entries()).map(([key, qty]) => [key, String(qty)])));
      setPaymentAmount(detail.outstanding > 0 ? (detail.outstanding / 100).toFixed(2) : "");
      setPaymentMethod("upi");
      setPaymentReference("");
      setCancelReason("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load invoice");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const refreshQueue = useCallback(async () => {
    const rows = await getQueuedOrders().catch(() => []);
    setQueuedOrders(rows);
  }, []);

  const syncQueued = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) return;
    const pending = await getQueuedOrders().catch(() => []);
    if (!pending.length) {
      await refreshQueue();
      return;
    }

    syncingRef.current = true;
    setSyncing(true);
    let synced = 0;
    try {
      for (const order of pending) {
        await updateQueuedOrder(order.id, { status: "syncing", error: undefined }).catch(() => undefined);
        await refreshQueue();
        try {
          await apiFetch<OrderDoc>("/api/orders", {
            method: "POST",
            body: JSON.stringify({
              customerId: order.customerId,
              lines: order.lines.map((line) => ({ productId: line.productId, qty: line.qty })),
              requestedAt: order.requestedAt,
              clientRequestId: order.clientRequestId,
              captureSource: "offline_sync",
            }),
          });
          await removeQueuedOrder(order.id);
          synced += 1;
        } catch (caught) {
          await updateQueuedOrder(order.id, {
            status: "failed",
            attempts: order.attempts + 1,
            error: caught instanceof Error ? caught.message : "Sync failed",
          }).catch(() => undefined);
        }
      }
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      await refreshQueue();
    }

    if (synced > 0) {
      setMessage(`${synced} offline order${synced === 1 ? "" : "s"} synced successfully`);
      await Promise.allSettled([loadOrders(), loadInvoices()]);
    }
  }, [loadInvoices, loadOrders, refreshQueue]);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      const results = await Promise.allSettled([loadOrders(), loadInvoices(), loadVisits(), loadReferences()]);
      const failure = results.find((result) => result.status === "rejected");
      if (failure?.status === "rejected") {
        setError(failure.reason instanceof Error ? failure.reason.message : "Unable to load sales data");
      }
      setLoading(false);
    })();
  }, [loadInvoices, loadOrders, loadReferences, loadVisits]);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    const handleOnline = () => {
      updateOnline();
      void syncQueued();
    };
    updateOnline();
    void refreshQueue().then(() => {
      if (navigator.onLine) void syncQueued();
    });
    window.addEventListener("online", handleOnline);
    window.addEventListener("grainflow:online", handleOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("grainflow:online", handleOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, [refreshQueue, syncQueued]);

  useEffect(() => {
    if (!focusId) return;
    if (initialTab === "orders") void loadOrderDetail(focusId);
    else void loadInvoiceDetail(focusId);
  }, [focusId, initialTab, loadInvoiceDetail, loadOrderDetail]);

  useEffect(() => {
    const refresh = () => {
      void loadOrders().catch(() => undefined);
      void loadInvoices().catch(() => undefined);
    };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [loadInvoices, loadOrders]);

  const openOrderForm = () => {
    setShowOrderForm((current) => !current);
    setError("");
    setCustomerQuery("");
    if (!showOrderForm) setOrderForm({ customerId: "", lines: [draftLine()] });
  };

  const saveOrderOffline = async (lines: Array<{ productId: string; qty: number }>, clientRequestId: string) => {
    const customer = customers.find((row) => row._id === orderForm.customerId);
    await queueOrder({
      clientRequestId,
      customerId: orderForm.customerId,
      customerName: customer?.name ?? "Customer",
      lines: lines.map((line) => ({
        ...line,
        productName: productById.get(line.productId)?.name,
      })),
      requestedAt: new Date().toISOString(),
    });
    await refreshQueue();
    setMessage("Order saved on this device. It will sync automatically when the connection returns.");
    setShowOrderForm(false);
    setOrderForm({ customerId: "", lines: [draftLine()] });
  };

  const submitOrder = async () => {
    if (!orderForm.customerId) {
      setError("Select a customer before submitting the order");
      return;
    }
    const lines = orderForm.lines
      .map((line) => ({ productId: line.productId, qty: Number(line.qty) }))
      .filter((line) => line.productId);
    if (!lines.length) {
      setError("Add at least one product line");
      return;
    }
    if (lines.some((line) => !Number.isInteger(line.qty) || line.qty <= 0)) {
      setError("Order quantities must be whole numbers greater than zero");
      return;
    }

    const clientRequestId = createClientRequestId();
    setBusy("order");
    setError("");
    if (!navigator.onLine) {
      try {
        await saveOrderOffline(lines, clientRequestId);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Unable to save the order offline");
      } finally {
        setBusy("");
      }
      return;
    }

    try {
      const created = await apiFetch<OrderDoc>("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          customerId: orderForm.customerId,
          lines,
          clientRequestId,
          captureSource: "online",
        }),
      });
      setMessage("Order submitted for admin verification");
      setShowOrderForm(false);
      setOrderForm({ customerId: "", lines: [draftLine()] });
      await loadOrders();
      await loadOrderDetail(created._id);
    } catch (caught) {
      if (caught instanceof TypeError || !navigator.onLine) {
        try {
          await saveOrderOffline(lines, clientRequestId);
        } catch (offlineError) {
          setError(offlineError instanceof Error ? offlineError.message : "Unable to save the order offline");
        }
      } else {
        setError(caught instanceof Error ? caught.message : "Unable to submit order");
      }
    } finally {
      setBusy("");
    }
  };

  const approve = async () => {
    if (!orderDetail) return;
    setBusy("approve");
    setError("");
    try {
      const overrides = orderDetail.order.lines.map((line) => {
        const key = refId(line.productId);
        const edit = edits[key] ?? { qty: String(line.qty), price: (line.unitPricePaisa / 100).toFixed(2) };
        const qty = Number(edit.qty);
        if (!Number.isInteger(qty) || qty <= 0) throw new Error(`Invalid approved quantity for ${line.productName ?? "product"}`);
        return { productId: key, qty, unitPricePaisa: paisaFromRupees(Number(edit.price)) };
      });
      const invoice = await apiFetch<InvoiceDoc>(`/api/orders/${orderDetail.order._id}/approve`, {
        method: "POST",
        body: JSON.stringify({ lines: overrides }),
      });
      setMessage("Order approved, stock reserved and GST invoice generated");
      setTab("invoices");
      setSelectedOrderId(null);
      setOrderDetail(null);
      await Promise.all([loadOrders(), loadInvoices()]);
      await loadInvoiceDetail(invoice._id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to approve order");
    } finally {
      setBusy("");
    }
  };

  const reject = async () => {
    if (!orderDetail) return;
    setBusy("reject");
    setError("");
    try {
      await apiFetch(`/api/orders/${orderDetail.order._id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: rejectionReason }),
      });
      setMessage("Order rejected");
      await loadOrders();
      await loadOrderDetail(orderDetail.order._id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to reject order");
    } finally {
      setBusy("");
    }
  };

  const dispatch = async () => {
    if (!invoiceDetail) return;
    const lines = invoiceDetail.invoice.lines
      .map((line) => ({ productId: refId(line.productId), qty: Number(dispatchQuantities[refId(line.productId)] ?? 0) }))
      .filter((line) => line.qty > 0);
    if (!lines.length) {
      setError("Enter a dispatch quantity for at least one product");
      return;
    }
    if (lines.some((line) => !Number.isInteger(line.qty) || line.qty <= 0)) {
      setError("Dispatch quantities must be whole numbers");
      return;
    }

    setBusy("dispatch");
    setError("");
    try {
      await apiFetch("/api/dispatches", {
        method: "POST",
        body: JSON.stringify({ invoiceId: invoiceDetail.invoice._id, lines }),
      });
      setMessage("Dispatch posted and finished goods removed from stock");
      await Promise.all([loadOrders(), loadInvoices(), loadInvoiceDetail(invoiceDetail.invoice._id)]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to dispatch invoice");
    } finally {
      setBusy("");
    }
  };

  const recordPayment = async () => {
    if (!invoiceDetail) return;
    const numericAmount = Number(paymentAmount || 0);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError("Enter a payment amount greater than zero");
      return;
    }
    const amountPaisa = paisaFromRupees(numericAmount);

    setBusy("payment");
    setError("");
    try {
      await apiFetch("/api/payments", {
        method: "POST",
        body: JSON.stringify({
          invoiceId: invoiceDetail.invoice._id,
          customerId: refId(invoiceDetail.invoice.customerId),
          amountPaisa,
          method: paymentMethod,
          reference: paymentReference || undefined,
        }),
      });
      setMessage("Payment recorded against the invoice");
      await loadInvoiceDetail(invoiceDetail.invoice._id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to record payment");
    } finally {
      setBusy("");
    }
  };

  const cancel = async () => {
    if (!invoiceDetail || !window.confirm("Cancel this invoice? A credit note and reversal entries will be created.")) return;
    setBusy("cancel");
    setError("");
    try {
      await apiFetch(`/api/invoices/${invoiceDetail.invoice._id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: cancelReason }),
      });
      setMessage("Invoice cancelled with credit note and reversal entries");
      await Promise.all([loadOrders(), loadInvoices(), loadInvoiceDetail(invoiceDetail.invoice._id)]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to cancel invoice");
    } finally {
      setBusy("");
    }
  };

  const generateEInvoice = async () => {
    if (!invoiceDetail) return;
    setBusy("einvoice");
    setError("");
    try {
      await apiFetch(`/api/invoices/${invoiceDetail.invoice._id}/e-invoice`, { method: "POST" });
      setMessage("e-Invoice IRN, QR payload and e-Way Bill generated");
      await Promise.all([loadInvoices(), loadInvoiceDetail(invoiceDetail.invoice._id)]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to generate e-Invoice");
    } finally {
      setBusy("");
    }
  };

  const shareInvoice = () => {
    if (!invoiceDetail) return;
    const pdfUrl = new URL(`/api/invoices/${invoiceDetail.invoice._id}/pdf`, window.location.origin).toString();
    const text = `Invoice ${invoiceDetail.invoice.invoiceNumber} for ${formatPaisa(invoiceDetail.invoice.totalPaisa)}: ${pdfUrl}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  };

  const openOrderInvoice = (invoiceId: string) => {
    setTab("invoices");
    void loadInvoiceDetail(invoiceId);
  };

  const openInvoiceOrder = (orderId: string) => {
    setTab("orders");
    void loadOrderDetail(orderId);
  };

  const logVisit = async () => {
    if (!visitCustomerId) {
      setError("Select the customer you are visiting");
      return;
    }
    if (!("geolocation" in navigator)) {
      setError("GPS is not available in this browser");
      return;
    }
    setVisitSaving(true);
    setError("");
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 12000 });
      });
      await apiFetch("/api/visits", {
        method: "POST",
        body: JSON.stringify({
          customerId: visitCustomerId,
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracyMeters: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : undefined,
          capturedAt: new Date(position.timestamp).toISOString(),
          source: "gps",
          notes: visitNotes.trim() || undefined,
        }),
      });
      setVisitCustomerId("");
      setVisitNotes("");
      setMessage("Visit logged with GPS location");
      await loadVisits();
    } catch (caught) {
      const message = caught && typeof caught === "object" && "message" in caught
        ? String((caught as { message?: unknown }).message ?? "")
        : caught instanceof Error ? caught.message : "";
      setError(message || "Unable to log visit");
    } finally {
      setVisitSaving(false);
    }
  };

  const productById = new Map(products.map((product) => [product._id, product]));
  const visibleCustomers = customers.filter((customer) => (
    customer._id === orderForm.customerId ||
    customer.name.toLowerCase().includes(customerQuery.toLowerCase()) ||
    (customer.state ?? "").toLowerCase().includes(customerQuery.toLowerCase())
  ));
  const customerSalesRows = Array.from(orders.reduce((summary, order) => {
    if (!["invoiced", "dispatched"].includes(order.status)) return summary;
    const key = refId(order.customerId) || refName(order.customerId, "Customer");
    const row = summary.get(key) ?? { id: key, name: refName(order.customerId, "Customer"), orders: 0, total: 0 };
    row.orders += 1;
    row.total += orderTotal(order);
    summary.set(key, row);
    return summary;
  }, new Map<string, { id: string; name: string; orders: number; total: number }>()).values()).sort((a, b) => b.total - a.total);
  const remaining = invoiceDetail ? invoiceRemaining(invoiceDetail) : new Map<string, number>();
  const dispatched = invoiceDetail ? activeDispatchTotals(invoiceDetail.dispatches) : new Map<string, number>();
  const liveOrderValue = orderDetail
    ? orderDetail.order.lines.reduce((total, line) => {
      const edit = edits[refId(line.productId)];
      const qty = Number(edit?.qty ?? line.qty);
      const pricePaisa = Math.max(Math.round(Number(edit?.price ?? line.unitPricePaisa / 100) * 100), 0);
      return total + (Number.isFinite(qty) ? qty : 0) * (Number.isFinite(pricePaisa) ? pricePaisa : 0);
    }, 0)
    : 0;
  const liveCoverageOk = orderDetail
    ? orderDetail.order.lines.every((line) => {
      const key = refId(line.productId);
      const coverage = orderDetail.coverage.find((row) => row.productId === key);
      const qty = Number(edits[key]?.qty ?? line.qty);
      return Boolean(coverage && coverage.available >= qty);
    })
    : true;

  return (
    <main className="page-wrap">
      <div className="page-heading record-heading">
        <div>
          <p className="eyebrow">SALES OPERATIONS</p>
          <h1>Order to payment</h1>
          <p className="subtitle">Capture orders, verify live stock, invoice with GST, dispatch, collect payment and preserve cancellations.</p>
        </div>
        <div className="heading-actions">
          <span className="soft-pill">{online ? <Wifi size={13} /> : <WifiOff size={13} />} {online ? "Online" : "Offline"}</span>
          {queuedOrders.length ? (
            <button className="secondary-button" disabled={!online || syncing} onClick={() => void syncQueued()}>
              <CloudUpload size={16} /> {syncing ? "Syncing…" : `Sync ${queuedOrders.length}`}
            </button>
          ) : null}
          <button className="secondary-button" onClick={() => { void loadOrders(); void loadInvoices(); }}><RefreshCw size={16} /> Refresh</button>
          {canCreateOrder && tab === "orders" ? <button className="primary-button" onClick={openOrderForm}><Plus size={17} /> {showOrderForm ? "Close form" : "New order"}</button> : null}
        </div>
      </div>

      {error ? <div className="inline-error">{error}</div> : null}
      {message ? <div className="inline-success"><Check size={15} /> {message}<button onClick={() => setMessage("")}><X size={14} /></button></div> : null}
      {!online ? (
        <div className="inline-success">
          <WifiOff size={15} /> Working offline. Orders are stored on this device and will sync automatically.
          {referenceCacheAt ? <span className="muted"> Reference data cached {formatDate(referenceCacheAt)}.</span> : null}
        </div>
      ) : null}
      {focusId ? <div className="inline-success"><Check size={15} /> Showing source record <span className="mono">{focusId.slice(-8)}</span></div> : null}

      {queuedOrders.length ? (
        <section className="panel table-panel">
          <div className="table-toolbar">
            <div><p className="eyebrow">OFFLINE QUEUE</p><h2>{queuedOrders.length} order{queuedOrders.length === 1 ? "" : "s"} waiting to sync</h2></div>
            <button className="secondary-button" disabled={!online || syncing} onClick={() => void syncQueued()}><CloudUpload size={15} /> {syncing ? "Syncing…" : "Sync now"}</button>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>CUSTOMER</th><th>CAPTURED</th><th>LINES</th><th>STATUS</th><th>ERROR</th><th /></tr></thead>
              <tbody>
                {queuedOrders.map((order) => (
                  <tr key={order.id}>
                    <td><strong>{order.customerName}</strong><small className="mono">{order.clientRequestId.slice(-8)}</small></td>
                    <td>{formatDate(order.queuedAt)}</td>
                    <td>{formatCount(order.lines.length)}</td>
                    <td><StatusPill value={order.status} /></td>
                    <td>{order.error ? <span className="flag-reason">{order.error}</span> : "—"}</td>
                    <td><button className="row-action danger" onClick={() => void removeQueuedOrder(order.id).then(refreshQueue)}><Trash2 size={13} /> Discard</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <div className="stock-tabs sales-tabs">
        <button className={`stock-tab ${tab === "orders" ? "active" : ""}`} onClick={() => setTab("orders")}><ShoppingCart size={14} /> Orders <span>{orders.length}</span></button>
        <button className={`stock-tab ${tab === "invoices" ? "active" : ""}`} onClick={() => setTab("invoices")}><ReceiptText size={14} /> Invoices <span>{invoices.length}</span></button>
        <button className={`stock-tab ${tab === "visits" ? "active" : ""}`} onClick={() => setTab("visits")}><MapPin size={14} /> Visits <span>{visits.length}</span></button>
      </div>

      {tab === "orders" ? (
        <>
          {showOrderForm && canCreateOrder ? (
            <section className="panel form-panel sales-order-form">
              <div className="panel-header">
                <div><p className="eyebrow">NEW ORDER</p><h2>Capture a salesman order</h2></div>
                <button className="icon-button" onClick={openOrderForm}><X size={16} /></button>
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Customer</label>
                  <input className="text-control" value={customerQuery} onChange={(event) => setCustomerQuery(event.target.value)} placeholder="Search customers by name or state" />
                  <select className="select-control" value={orderForm.customerId} onChange={(event) => setOrderForm((current) => ({ ...current, customerId: event.target.value }))}>
                    <option value="">Select an active customer…</option>
                    {visibleCustomers.map((customer) => <option key={customer._id} value={customer._id}>{customer.name} · {customer.state}</option>)}
                    {!visibleCustomers.length ? <option value="" disabled>No customers match this search</option> : null}
                  </select>
                  <small>Customers are loaded from the database and scoped to the signed-in salesman.</small>
                </div>
                <div className="field">
                  <label>Order lines</label>
                  <div className="sales-order-lines">
                    {orderForm.lines.map((line, index) => {
                      const product = productById.get(line.productId);
                      return (
                        <div className="sales-order-line" key={line.id}>
                          <select className="select-control" value={line.productId} onChange={(event) => setOrderForm((current) => ({
                            ...current,
                            lines: current.lines.map((row, rowIndex) => rowIndex === index ? { ...row, productId: event.target.value } : row),
                          }))}>
                            <option value="">Select a product…</option>
                            {products.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}
                          </select>
                          <input className="text-control" type="number" min="1" step="1" value={line.qty} onChange={(event) => setOrderForm((current) => ({
                            ...current,
                            lines: current.lines.map((row, rowIndex) => rowIndex === index ? { ...row, qty: event.target.value } : row),
                          }))} aria-label="Quantity" />
                          <span className="sales-line-price">{product ? formatPaisa(product.sellingPricePaisa) : "Select product"}</span>
                          <button className="icon-button" onClick={() => setOrderForm((current) => ({
                            ...current,
                            lines: current.lines.length === 1 ? [draftLine()] : current.lines.filter((_, rowIndex) => rowIndex !== index),
                          }))} aria-label="Remove line"><Trash2 size={14} /></button>
                        </div>
                      );
                    })}
                    <button className="add-line" onClick={() => setOrderForm((current) => ({ ...current, lines: [...current.lines, draftLine()] }))}><Plus size={14} /> Add product</button>
                  </div>
                  <small>Prices come from the product master. Admin can adjust quantity and price during verification.</small>
                </div>
              </div>
              <div className="form-actions">
                <button className="secondary-button" onClick={() => setShowOrderForm(false)}>Cancel</button>
                <button className="primary-button" disabled={busy === "order"} onClick={() => void submitOrder()}>{busy === "order" ? "Submitting…" : "Submit order"}</button>
              </div>
            </section>
          ) : null}

          {detailLoading ? <section className="panel"><div className="loading-state">Loading order detail…</div></section> : null}

          {orderDetail && !detailLoading ? (
            <section className="panel table-panel sales-detail">
              <div className="panel-header">
                <div>
                  <p className="eyebrow">ORDER · {orderDetail.order._id.slice(-8)}</p>
                  <h2>{refName(orderDetail.order.customerId, "Customer")} <StatusPill value={orderDetail.order.status} /></h2>
                  <small className="sales-meta">Requested {formatDate(orderDetail.order.requestedAt)} · Salesman {refName(orderDetail.order.salesmanId, "Salesman")} {orderDetail.order.captureSource === "offline_sync" ? <span className="soft-pill">Offline sync</span> : null}</small>
                </div>
                <div className="heading-actions">
                  {orderDetail.order.invoiceId ? <button className="secondary-button" onClick={() => openOrderInvoice(refId(orderDetail.order.invoiceId ?? null))}><ReceiptText size={15} /> View invoice</button> : null}
                </div>
              </div>

              <div className="sales-summary-grid">
                <div className="summary-tile"><span className="eyebrow">ORDER VALUE</span><strong>{formatPaisa(liveOrderValue)}</strong><small>Using current verification quantities and prices</small></div>
                <div className="summary-tile"><span className="eyebrow">LINES</span><strong>{formatCount(orderDetail.order.lines.length)}</strong><small>Products on this order</small></div>
                <div className="summary-tile"><span className="eyebrow">STOCK CHECK</span><strong>{liveCoverageOk ? "Covered" : "Shortage"}</strong><small>Live finished-goods coverage</small></div>
              </div>

              <div className="table-wrap">
                <table>
                  <thead><tr><th>PRODUCT</th><th>ORDERED QTY</th><th>UNIT PRICE</th><th>LINE VALUE</th><th>STOCK AVAILABLE</th><th>SHORTAGE</th></tr></thead>
                  <tbody>
                    {orderDetail.order.lines.map((line) => {
                      const key = refId(line.productId);
                      const edit = edits[key] ?? { qty: String(line.qty), price: (line.unitPricePaisa / 100).toFixed(2) };
                      const coverage = orderDetail.coverage.find((row) => row.productId === key);
                      const editable = canApprove && orderDetail.order.status === "submitted";
                      const displayQty = editable ? Number(edit.qty) || 0 : line.qty;
                      const displayPricePaisa = editable ? Math.max(Math.round((Number(edit.price) || 0) * 100), 0) : line.unitPricePaisa;
                      const displayCoverage = coverage
                        ? { ...coverage, requested: displayQty, covered: coverage.available >= displayQty, shortage: Math.max(displayQty - coverage.available, 0) }
                        : null;
                      return (
                        <tr key={key} className={displayCoverage && !displayCoverage.covered ? "flagged-row" : ""}>
                          <td><strong>{line.productName ?? refName(line.productId)}</strong><small className="mono">{key.slice(-8)}</small></td>
                          <td>{editable ? <input className="text-control" type="number" min="1" step="1" value={edit.qty} onChange={(event) => setEdits((current) => ({ ...current, [key]: { ...edit, qty: event.target.value } }))} /> : formatCount(line.qty)}</td>
                          <td>{editable ? <input className="text-control" type="number" min="0" step="0.01" value={edit.price} onChange={(event) => setEdits((current) => ({ ...current, [key]: { ...edit, price: event.target.value } }))} /> : formatPaisa(line.unitPricePaisa)}</td>
                          <td>{formatPaisa(displayQty * displayPricePaisa)}</td>
                          <td>{coverage ? formatCount(coverage.available) : "—"}</td>
                          <td>{displayCoverage ? <span className={`status-pill ${displayCoverage.covered ? "good" : "bad"}`}><i />{displayCoverage.covered ? "Covered" : `Short ${formatCount(displayCoverage.shortage)}`}</span> : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {orderDetail.order.status === "submitted" && (canApprove || canReject) ? (
                <div className="sales-action-bar">
                  {canReject ? (
                    <div className="sales-action-field">
                      <input className="text-control" value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} placeholder="Rejection reason (optional)" />
                      <button className="secondary-button danger-text" disabled={busy === "reject"} onClick={() => void reject()}>{busy === "reject" ? "Rejecting…" : "Reject order"}</button>
                    </div>
                  ) : null}
                  {canApprove ? <button className="primary-button" disabled={busy === "approve"} onClick={() => void approve()}>{busy === "approve" ? "Approving…" : "Approve and invoice"}</button> : null}
                </div>
              ) : orderDetail.order.rejectionReason ? <p className="sales-note">Rejected: {orderDetail.order.rejectionReason}</p> : null}
            </section>
          ) : null}

          {customerSalesRows.length ? (
            <section className="panel table-panel sales-customer-summary">
              <div className="table-toolbar">
                <div><p className="eyebrow">CUSTOMER-WISE SALES</p><h2>Invoiced value by customer</h2></div>
                <span className="soft-pill">{customerSalesRows.length} customers</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>CUSTOMER</th><th>INVOICED ORDERS</th><th>VALUE</th></tr></thead>
                  <tbody>
                    {customerSalesRows.map((row) => (
                      <tr key={row.id}><td><strong>{row.name}</strong></td><td>{formatCount(row.orders)}</td><td>{formatPaisa(row.total)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <section className="panel table-panel">
            <div className="table-toolbar">
              <div><p className="eyebrow">ORDER PIPELINE</p><h2>{loading ? "Loading…" : `${formatCount(orders.length)} orders`}</h2></div>
              <ClipboardList size={17} className="muted" />
            </div>
            {loading ? <div className="loading-state">Loading orders…</div> : orders.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>ORDER</th><th>CUSTOMER</th><th>REQUESTED</th><th>ITEMS</th><th>VALUE</th><th>COVERAGE</th><th>STATUS</th><th /></tr></thead>
                  <tbody>
                    {orders.map((order) => {
                      const coverage = Array.isArray(order.stockCheckResult) ? order.stockCheckResult as CoverageRow[] : [];
                      const short = coverage.some((row) => row.covered === false);
                      return (
                        <tr key={order._id}>
                          <td><span className="order-id">#{order._id.slice(-6).toUpperCase()}</span><small>{refName(order.salesmanId, "Salesman")}{order.captureSource === "offline_sync" ? " · offline sync" : ""}</small></td>
                          <td><strong>{refName(order.customerId, "Customer")}</strong></td>
                          <td>{formatDate(order.requestedAt)}</td>
                          <td>{formatCount(order.lines.length)}</td>
                          <td>{formatPaisa(orderTotal(order))}</td>
                          <td><span className={`status-pill ${short ? "bad" : "good"}`}><i />{short ? "Shortage" : "Covered"}</span></td>
                          <td><StatusPill value={order.status} /></td>
                          <td><button className="row-action" onClick={() => void loadOrderDetail(order._id)}>Open <ChevronRight size={13} /></button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : <div className="empty-state"><span className="empty-icon"><ShoppingCart size={20} /></span><div><strong>No orders yet</strong><p>Salesmen can submit orders once customers and products are configured.</p></div></div>}
          </section>
        </>
      ) : tab === "invoices" ? (
        <>
          {detailLoading ? <section className="panel"><div className="loading-state">Loading invoice detail…</div></section> : null}

          {invoiceDetail && !detailLoading ? (
            <section className="panel table-panel sales-detail">
              <div className="panel-header">
                <div>
                  <p className="eyebrow">GST INVOICE</p>
                  <h2>{invoiceDetail.invoice.invoiceNumber} <StatusPill value={invoiceDetail.invoice.status} /></h2>
                  <small className="sales-meta">{refName(invoiceDetail.invoice.customerId, "Customer")} · {formatDate(invoiceDetail.invoice.invoiceDate)} · Place of supply {invoiceDetail.invoice.placeOfSupplyState}</small>
                </div>
                <div className="heading-actions">
                  <a className="secondary-button" href={`/api/invoices/${invoiceDetail.invoice._id}/pdf`} target="_blank" rel="noreferrer"><Download size={15} /> PDF</a>
                  <button className="secondary-button" onClick={shareInvoice}><Share2 size={15} /> Share</button>
                  {refId(invoiceDetail.invoice.orderId) ? <button className="secondary-button" onClick={() => openInvoiceOrder(refId(invoiceDetail.invoice.orderId))}><ClipboardList size={15} /> Order</button> : null}
                </div>
              </div>

              <div className="sales-summary-grid">
                <div className="summary-tile"><span className="eyebrow">TAXABLE VALUE</span><strong>{formatPaisa(invoiceDetail.invoice.taxableValuePaisa)}</strong><small>Before GST</small></div>
                <div className="summary-tile"><span className="eyebrow">GST</span><strong>{formatPaisa(invoiceDetail.invoice.taxPaisa)}</strong><small>CGST + SGST or IGST</small></div>
                <div className="summary-tile"><span className="eyebrow">INVOICE TOTAL</span><strong>{formatPaisa(invoiceDetail.invoice.totalPaisa)}</strong><small>Collectable value</small></div>
                <div className="summary-tile"><span className="eyebrow">OUTSTANDING</span><strong>{formatPaisa(invoiceDetail.outstanding)}</strong><small>{invoiceDetail.payments.filter((payment) => payment.status === "active").length} active payments</small></div>
              </div>

              <div className="sales-party-grid">
                <div>
                  <span className="eyebrow">BILL TO</span>
                  <strong>{refName(invoiceDetail.invoice.customerId, "Customer")}</strong>
                  <small>{doc(invoiceDetail.invoice.customerId)?.gstin || "Unregistered buyer"} · {invoiceCustomer(invoiceDetail.invoice)?.state ?? invoiceDetail.invoice.placeOfSupplyState}</small>
                </div>
                <div>
                  <span className="eyebrow">DISPATCH STATUS</span>
                  <strong>{Array.from(remaining.values()).every((qty) => qty === 0) ? "Fully dispatched" : "Awaiting dispatch"}</strong>
                  <small>{invoiceDetail.dispatches.filter((item) => item.status === "active").length} active dispatch documents</small>
                </div>
              </div>

              <div className="table-wrap">
                <table>
                  <thead><tr><th>PRODUCT</th><th>HSN</th><th>QTY</th><th>TAXABLE</th><th>GST</th><th>CGST</th><th>SGST</th><th>IGST</th><th>DISPATCHED</th><th>REMAINING</th></tr></thead>
                  <tbody>
                    {invoiceDetail.invoice.lines.map((line) => {
                      const key = refId(line.productId);
                      return (
                        <tr key={key}>
                          <td><strong>{line.productName ?? refName(line.productId)}</strong></td>
                          <td>{line.hsnCode ?? "—"}</td>
                          <td>{formatCount(line.qty)}</td>
                          <td>{formatPaisa(line.taxableValuePaisa)}</td>
                          <td>{line.gstRate}%</td>
                          <td>{formatPaisa(line.cgstPaisa)}</td>
                          <td>{formatPaisa(line.sgstPaisa)}</td>
                          <td>{formatPaisa(line.igstPaisa)}</td>
                          <td>{formatCount(dispatched.get(key) ?? 0)}</td>
                          <td>{formatCount(remaining.get(key) ?? 0)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {canDispatch && invoiceDetail.invoice.status === "active" && Array.from(remaining.values()).some((qty) => qty > 0) ? (
                <div className="sales-action-card">
                  <div className="sales-action-heading"><div><p className="eyebrow">DISPATCH</p><strong>Remove finished goods from stock</strong></div><Truck size={18} /></div>
                  <p className="sales-note">Default quantities equal the remaining invoice balance. Reduce a line for a partial dispatch.</p>
                  <div className="sales-dispatch-grid">
                    {invoiceDetail.invoice.lines.filter((line) => (remaining.get(refId(line.productId)) ?? 0) > 0).map((line) => {
                      const key = refId(line.productId);
                      return (
                        <label className="field" key={key}>
                          <span>{line.productName ?? refName(line.productId)} <small>remaining {formatCount(remaining.get(key) ?? 0)}</small></span>
                          <input className="text-control" type="number" min="0" max={remaining.get(key) ?? 0} step="1" value={dispatchQuantities[key] ?? ""} onChange={(event) => setDispatchQuantities((current) => ({ ...current, [key]: event.target.value }))} />
                        </label>
                      );
                    })}
                  </div>
                  <div className="form-actions"><button className="primary-button" disabled={busy === "dispatch"} onClick={() => void dispatch()}>{busy === "dispatch" ? "Dispatching…" : "Post dispatch"}</button></div>
                </div>
              ) : null}

              <div className="sales-two-column">
                <div className="sales-action-card">
                  <div className="sales-action-heading"><div><p className="eyebrow">PAYMENTS</p><strong>Collections against this invoice</strong></div><WalletCards size={18} /></div>
                  {invoiceDetail.payments.length ? (
                    <div className="sales-payment-list">
                      {invoiceDetail.payments.map((payment) => (
                        <div key={payment._id}>
                          <span><strong>{formatPaisa(payment.amountPaisa)}</strong><small>{payment.method.replaceAll("_", " ")} · {formatDate(payment.paidAt)}</small></span>
                          <StatusPill value={payment.status} />
                        </div>
                      ))}
                    </div>
                  ) : <p className="sales-note">No payments recorded.</p>}
                  {canRecordPayment && invoiceDetail.invoice.status === "active" && invoiceDetail.outstanding > 0 ? (
                    <div className="sales-payment-form">
                      <div className="form-grid">
                        <div className="field"><label>Amount (₹)</label><input className="text-control" type="number" min="0" step="0.01" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} /></div>
                        <div className="field"><label>Method</label><select className="select-control" value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>{paymentMethods.map((method) => <option key={method} value={method}>{method.replaceAll("_", " ")}</option>)}</select></div>
                      </div>
                      <div className="field"><label>Reference</label><input className="text-control" value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} placeholder="UPI / cheque / bank reference" /></div>
                      <button className="primary-button" disabled={busy === "payment"} onClick={() => void recordPayment()}>{busy === "payment" ? "Recording…" : "Record payment"}</button>
                    </div>
                  ) : null}
                </div>

                <div className="sales-action-card">
                  <div className="sales-action-heading"><div><p className="eyebrow">TRACEABILITY</p><strong>Documents and cancellation</strong></div><ReceiptText size={18} /></div>
                  <div className="sales-doc-list">
                    <div><span>Invoice</span><strong className="mono">{invoiceDetail.invoice.invoiceNumber}</strong></div>
                    <div><span>Order</span><strong className="mono">{refId(invoiceDetail.invoice.orderId).slice(-8) || "—"}</strong></div>
                    <div><span>Credit note</span><strong className="mono">{invoiceDetail.invoice.creditNoteId ? invoiceDetail.invoice.creditNoteId.slice(-8) : "—"}</strong></div>
                    <div><span>Reversal entry</span><strong className="mono">{invoiceDetail.invoice.reversalId ? invoiceDetail.invoice.reversalId.slice(-8) : "—"}</strong></div>
                    <div><span>e-Invoice IRN</span><strong className="mono">{invoiceDetail.invoice.eInvoiceIrn ? invoiceDetail.invoice.eInvoiceIrn.slice(0, 16) : "Not generated"}</strong></div>
                    <div><span>e-Invoice QR</span><strong className="mono" title={invoiceDetail.invoice.eInvoiceQrPayload ?? undefined}>{invoiceDetail.invoice.eInvoiceQrPayload ? "QR payload ready" : "Not generated"}</strong></div>
                    <div><span>e-Way Bill</span><strong className="mono">{invoiceDetail.invoice.eWayBillNumber ?? "Not generated"}</strong></div>
                  </div>
                  {canGenerateEInvoice && invoiceDetail.invoice.status === "active" ? (
                    <button className="secondary-button" disabled={busy === "einvoice"} onClick={() => void generateEInvoice()}>
                      <Share2 size={14} /> {busy === "einvoice" ? "Generating…" : invoiceDetail.invoice.eInvoiceIrn ? "Regenerate e-Invoice" : "Generate e-Invoice & e-Way Bill"}
                    </button>
                  ) : null}
                  {canCancelInvoice && invoiceDetail.invoice.status === "active" ? (
                    <div className="sales-cancel-block">
                      <div className="field"><label>Cancel reason</label><input className="text-control" value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} placeholder="Reason for credit note" /></div>
                      <button className="secondary-button danger-text" disabled={busy === "cancel"} onClick={() => void cancel()}><X size={14} /> {busy === "cancel" ? "Cancelling…" : "Cancel invoice"}</button>
                    </div>
                  ) : invoiceDetail.invoice.status === "cancelled" ? <p className="sales-note"><AlertTriangle size={13} /> Cancelled invoices are retained with their credit note and reversal entries.</p> : null}
                </div>
              </div>
            </section>
          ) : null}

          <section className="panel table-panel">
            <div className="table-toolbar">
              <div><p className="eyebrow">INVOICE REGISTER</p><h2>{loading ? "Loading…" : `${formatCount(invoices.length)} GST invoices`}</h2></div>
              <ReceiptText size={17} className="muted" />
            </div>
            {loading ? <div className="loading-state">Loading invoices…</div> : invoices.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>INVOICE</th><th>CUSTOMER</th><th>DATE</th><th>TAXABLE</th><th>GST</th><th>TOTAL</th><th>STATUS</th><th /></tr></thead>
                  <tbody>
                    {invoices.map((invoice) => (
                      <tr key={invoice._id}>
                        <td><strong className="mono">{invoice.invoiceNumber}</strong><small>{invoice.placeOfSupplyState}</small></td>
                        <td>{refName(invoice.customerId, "Customer")}</td>
                        <td>{formatDate(invoice.invoiceDate)}</td>
                        <td>{formatPaisa(invoice.taxableValuePaisa)}</td>
                        <td>{formatPaisa(invoice.taxPaisa)}</td>
                        <td><strong>{formatPaisa(invoice.totalPaisa)}</strong></td>
                        <td><StatusPill value={invoice.status} /></td>
                        <td><button className="row-action" onClick={() => void loadInvoiceDetail(invoice._id)}>Open <ChevronRight size={13} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <div className="empty-state"><span className="empty-icon"><ReceiptText size={20} /></span><div><strong>No invoices yet</strong><p>Approve a submitted order to generate the first GST invoice.</p></div></div>}
          </section>
        </>
      ) : (
        <>
          {canCreateVisit ? (
            <section className="panel form-panel">
              <div className="panel-header">
                <div><p className="eyebrow">FIELD VISIT</p><h2>Log a GPS customer visit</h2></div>
                <MapPin size={18} className="muted" />
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Customer</label>
                  <select className="select-control" value={visitCustomerId} onChange={(event) => setVisitCustomerId(event.target.value)}>
                    <option value="">Select a visited customer…</option>
                    {customers.map((customer) => <option key={customer._id} value={customer._id}>{customer.name} · {customer.state}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Visit notes</label>
                  <input className="text-control" value={visitNotes} onChange={(event) => setVisitNotes(event.target.value)} placeholder="Order discussion, shelf audit, payment follow-up…" />
                </div>
              </div>
              <div className="form-actions">
                <span className="sales-note"><MapPin size={13} /> Your browser will request precise location access.</span>
                <button className="primary-button" disabled={visitSaving} onClick={() => void logVisit()}>{visitSaving ? "Capturing location…" : "Capture visit"}</button>
              </div>
            </section>
          ) : null}

          <section className="panel table-panel">
            <div className="table-toolbar">
              <div><p className="eyebrow">VISIT LOG</p><h2>{formatCount(visits.length)} recent visits</h2></div>
              <MapPin size={17} className="muted" />
            </div>
            {visits.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>CUSTOMER</th><th>CAPTURED</th><th>GPS</th><th>ACCURACY</th><th>NOTES</th><th /></tr></thead>
                  <tbody>
                    {visits.map((visit) => (
                      <tr key={visit._id}>
                        <td><strong>{refName(visit.customerId, "Customer")}</strong><small>{visit.source}</small></td>
                        <td>{formatDate(visit.capturedAt)}</td>
                        <td className="mono">{visit.lat.toFixed(5)}, {visit.lng.toFixed(5)}</td>
                        <td>{visit.accuracyMeters ? `${Math.round(visit.accuracyMeters)} m` : "—"}</td>
                        <td>{visit.notes || "—"}</td>
                        <td><a className="row-action" href={`https://maps.google.com/?q=${visit.lat},${visit.lng}`} target="_blank" rel="noreferrer">Map <ChevronRight size={13} /></a></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <div className="empty-state"><span className="empty-icon"><MapPin size={20} /></span><div><strong>No visits logged</strong><p>GPS check-ins are timestamped and linked to the selected customer.</p></div></div>}
          </section>
        </>
      )}
    </main>
  );
}
