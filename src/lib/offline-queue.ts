export type OfflineOrderLine = {
  productId: string;
  productName?: string;
  qty: number;
};

export type OfflineOrder = {
  id: string;
  clientRequestId: string;
  customerId: string;
  customerName: string;
  lines: OfflineOrderLine[];
  requestedAt: string;
  queuedAt: string;
  status: "pending" | "syncing" | "failed";
  attempts: number;
  error?: string;
};

export type CachedCustomer = {
  _id: string;
  name: string;
  state?: string;
  type?: string;
  gstin?: string | null;
  address?: string;
  phone?: string;
};

export type CachedProduct = {
  _id: string;
  name: string;
  sku?: string;
  sellingPricePaisa: number;
  gstRate: number;
  hsnCode?: string;
  cartonSize?: number;
};

export type CachedReferences = {
  key: "sales";
  customers: CachedCustomer[];
  products: CachedProduct[];
  savedAt: string;
};

const databaseName = "grainflow-offline";
const databaseVersion = 1;
const orderStore = "orders";
const referenceStore = "references";

function available() {
  return typeof window !== "undefined" && "indexedDB" in window;
}

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (!available()) {
      reject(new Error("Offline storage is not available in this browser"));
      return;
    }
    const request = window.indexedDB.open(databaseName, databaseVersion);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(orderStore)) {
        database.createObjectStore(orderStore, { keyPath: "id" });
      }
      if (!database.objectStoreNames.contains(referenceStore)) {
        database.createObjectStore(referenceStore, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Unable to open offline storage"));
  });
}

function finish<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Offline storage request failed"));
  });
}

function transactionDone(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Offline storage transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("Offline storage transaction aborted"));
  });
}

export function createClientRequestId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `offline-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export async function queueOrder(input: Omit<OfflineOrder, "id" | "queuedAt" | "status" | "attempts">) {
  const record: OfflineOrder = {
    ...input,
    id: input.clientRequestId,
    queuedAt: new Date().toISOString(),
    status: "pending",
    attempts: 0,
  };
  const database = await openDatabase();
  const transaction = database.transaction(orderStore, "readwrite");
  transaction.objectStore(orderStore).put(record);
  await transactionDone(transaction);
  database.close();
  return record;
}

export async function getQueuedOrders() {
  if (!available()) return [];
  const database = await openDatabase();
  const transaction = database.transaction(orderStore, "readonly");
  const rows = await finish(transaction.objectStore(orderStore).getAll() as IDBRequest<OfflineOrder[]>);
  database.close();
  return rows.sort((left, right) => left.queuedAt.localeCompare(right.queuedAt));
}

export async function updateQueuedOrder(id: string, changes: Partial<Pick<OfflineOrder, "status" | "attempts" | "error">>) {
  const database = await openDatabase();
  const read = database.transaction(orderStore, "readonly");
  const current = await finish(read.objectStore(orderStore).get(id) as IDBRequest<OfflineOrder | undefined>);
  if (current) {
    const write = database.transaction(orderStore, "readwrite");
    write.objectStore(orderStore).put({ ...current, ...changes });
    await transactionDone(write);
  }
  database.close();
}

export async function removeQueuedOrder(id: string) {
  const database = await openDatabase();
  const transaction = database.transaction(orderStore, "readwrite");
  transaction.objectStore(orderStore).delete(id);
  await transactionDone(transaction);
  database.close();
}

export async function cacheReferenceData(customers: CachedCustomer[], products: CachedProduct[]) {
  const record: CachedReferences = {
    key: "sales",
    customers,
    products,
    savedAt: new Date().toISOString(),
  };
  const database = await openDatabase();
  const transaction = database.transaction(referenceStore, "readwrite");
  transaction.objectStore(referenceStore).put(record);
  await transactionDone(transaction);
  database.close();
  return record;
}

export async function getCachedReferenceData() {
  if (!available()) return null;
  const database = await openDatabase();
  const transaction = database.transaction(referenceStore, "readonly");
  const record = await finish(transaction.objectStore(referenceStore).get("sales") as IDBRequest<CachedReferences | undefined>);
  database.close();
  return record ?? null;
}
