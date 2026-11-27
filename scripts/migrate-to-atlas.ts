import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";

loadEnvConfig(process.cwd());

const { MongoClient } = mongoose.mongo;
const BATCH_SIZE = 500;

function requiredEnv(name: "SOURCE_MONGODB_URI" | "TARGET_MONGODB_URI") {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function databaseName(name: "SOURCE_DB_NAME" | "TARGET_DB_NAME") {
  return process.env[name]?.trim() || "grainflow";
}

function usage() {
  return [
    "Usage: npm run migrate:atlas -- --replace",
    "",
    "Required environment variables:",
    "  SOURCE_MONGODB_URI  Local MongoDB connection string",
    "  TARGET_MONGODB_URI  Atlas MongoDB connection string",
    "",
    "Optional environment variables:",
    "  SOURCE_DB_NAME      Defaults to grainflow",
    "  TARGET_DB_NAME      Defaults to grainflow",
  ].join("\n");
}

async function recreateCollection(sourceDb: mongoose.mongo.Db, targetDb: mongoose.mongo.Db, name: string, options: mongoose.mongo.CreateCollectionOptions) {
  const source = sourceDb.collection(name);
  const target = targetDb.collection(name);
  const sourceIndexes = await source.listIndexes().toArray();

  await targetDb.dropCollection(name).catch((error: unknown) => {
    if (error instanceof Error && "codeName" in error && error.codeName === "NamespaceNotFound") return;
    throw error;
  });
  await targetDb.createCollection(name, options);

  const cursor = source.find({}, { batchSize: BATCH_SIZE });
  let documents: mongoose.mongo.Document[] = [];
  let copied = 0;
  for await (const document of cursor) {
    documents.push(document);
    if (documents.length === BATCH_SIZE) {
      await target.insertMany(documents, { ordered: true });
      copied += documents.length;
      documents = [];
    }
  }
  if (documents.length) {
    await target.insertMany(documents, { ordered: true });
    copied += documents.length;
  }

  for (const index of sourceIndexes) {
    if (index.name === "_id_") continue;
    const { key, name: indexName, ns: _namespace, v: _version, ...options } = index;
    await target.createIndex(key, { ...options, name: indexName });
  }

  const targetCount = await target.countDocuments();
  if (targetCount !== copied) {
    throw new Error(`${name}: copied ${copied} documents but destination contains ${targetCount}`);
  }
  console.log(`${name}: ${copied} documents, ${sourceIndexes.length} indexes`);
}

async function main() {
  if (!process.argv.includes("--replace")) {
    throw new Error(`Refusing to overwrite the Atlas database.\n\n${usage()}`);
  }

  const sourceUri = requiredEnv("SOURCE_MONGODB_URI");
  const targetUri = requiredEnv("TARGET_MONGODB_URI");
  const sourceName = databaseName("SOURCE_DB_NAME");
  const targetName = databaseName("TARGET_DB_NAME");

  if (sourceUri === targetUri && sourceName === targetName) {
    throw new Error("Source and target resolve to the same database; migration cancelled.");
  }

  const sourceClient = new MongoClient(sourceUri, { serverSelectionTimeoutMS: 10_000 });
  const targetClient = new MongoClient(targetUri, { serverSelectionTimeoutMS: 10_000 });
  try {
    await Promise.all([sourceClient.connect(), targetClient.connect()]);
    const sourceDb = sourceClient.db(sourceName);
    const targetDb = targetClient.db(targetName);
    const collections = await sourceDb.listCollections().toArray();
    const applicationCollections = collections.filter((collection) => collection.type === "collection" && !collection.name.startsWith("system."));

    if (!applicationCollections.length) {
      throw new Error(`No application collections found in local database \"${sourceName}\".`);
    }

    console.log(`Migrating ${applicationCollections.length} collections from ${sourceName} to ${targetName}.`);
    for (const collection of applicationCollections) {
      await recreateCollection(sourceDb, targetDb, collection.name, {});
    }
    console.log("Migration complete. Document _id values and references were preserved exactly.");
  } finally {
    await Promise.allSettled([sourceClient.close(), targetClient.close()]);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
