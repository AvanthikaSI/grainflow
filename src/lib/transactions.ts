import { AsyncLocalStorage } from "node:async_hooks";
import mongoose from "mongoose";

const clientTransactionSupport = new WeakMap<object, boolean>();
const standaloneStorage = new AsyncLocalStorage<boolean>();
let standaloneQueue: Promise<void> = Promise.resolve();

async function withStandaloneLock<T>(work: () => Promise<T>): Promise<T> {
  if (standaloneStorage.getStore()) {
    return work();
  }
  const previous = standaloneQueue;
  let release!: () => void;
  standaloneQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await standaloneStorage.run(true, work);
  } finally {
    release();
  }
}

export async function supportsTransactions(): Promise<boolean> {
  if (process.env.DISABLE_MONGO_TRANSACTIONS === "1") {
    return false;
  }
  const client = mongoose.connection.getClient?.() as object | undefined;
  if (client && clientTransactionSupport.has(client)) {
    return clientTransactionSupport.get(client) ?? false;
  }

  try {
    const admin = mongoose.connection.db?.admin();
    if (!admin) return false;
    const hello = await admin.command({ hello: 1 });
    const supported = Boolean(hello?.setName || hello?.msg === "isdbgrid");
    if (client) clientTransactionSupport.set(client, supported);
    return supported;
  } catch {
    return false;
  }
}

export async function withTransaction<T>(work: (session: mongoose.ClientSession) => Promise<T>) {
  if (!(await supportsTransactions())) {
    return withStandaloneLock(() => work(undefined as unknown as mongoose.ClientSession));
  }

  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally {
    await session.endSession();
  }
}
