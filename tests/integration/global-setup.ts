import { MongoMemoryReplSet } from "mongodb-memory-server";

let replSet: MongoMemoryReplSet | undefined;

export async function setup() {
  if (process.env.TEST_MONGODB_URI) return;

  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  const uri = replSet.getUri("grainflow_test");
  process.env.TEST_MONGODB_URI = uri;
  process.env.MONGODB_URI = uri;
}

export async function teardown() {
  await replSet?.stop();
}
