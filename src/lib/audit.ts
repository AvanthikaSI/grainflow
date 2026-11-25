import { AsyncLocalStorage } from "node:async_hooks";
import { Schema, Types } from "mongoose";

const actorStorage = new AsyncLocalStorage<string>();

const skippedModels = new Set(["AuditLog", "Counter", "StockLock", "StockBalance"]);

export function withActor<T>(userId: string | undefined, work: () => Promise<T>) {
  return actorStorage.run(userId ?? "", work);
}

export function getActorId() {
  return actorStorage.getStore() || undefined;
}

function serialize(value: unknown) {
  if (value === null || value === undefined) return value;
  const object = typeof (value as { toObject?: () => unknown }).toObject === "function"
    ? (value as { toObject: () => unknown }).toObject()
    : value;
  const json = JSON.stringify(object, (key, item) => (key === "passwordHash" ? undefined : item));
  return json ? JSON.parse(json) : object;
}

function sessionOf(entity: unknown) {
  if (!entity || typeof entity !== "object") return null;
  const candidate = entity as {
    $session?: () => unknown;
    options?: { session?: unknown };
    $__?: { session?: unknown };
  };
  try {
    if (typeof candidate.$session === "function") return candidate.$session() ?? null;
  } catch {
    return null;
  }
  return candidate.options?.session ?? candidate.$__?.session ?? null;
}

function actionFor(before: unknown, after: unknown, wasNew: boolean, update: unknown) {
  if (wasNew) return "create";
  const result = after as { status?: string } | null;
  const patch = update as { $set?: { status?: string }; status?: string } | undefined;
  const nextStatus = patch?.$set?.status ?? patch?.status ?? result?.status;
  const previousStatus = (before as { status?: string } | null)?.status;
  if (nextStatus === "cancelled" && previousStatus !== "cancelled") return "cancel";
  return "update";
}

async function writeAudit(entity: unknown, action: "create" | "update" | "cancel", documentId: unknown, before: unknown, after: unknown) {
  const candidate = entity as {
    model?: { modelName?: string; db?: { model: (name: string) => unknown } };
    constructor?: { modelName?: string; db?: { model: (name: string) => unknown } };
  };
  // Documents expose their model through the constructor; query hooks expose it on `.model`.
  const model = candidate.model ?? candidate.constructor;
  if (!model?.db || !model.modelName || skippedModels.has(model.modelName)) return;
  if (!documentId || !Types.ObjectId.isValid(documentId.toString())) return;

  const AuditLog = model.db.model("AuditLog") as {
    create: (docs: unknown[], options: { session: unknown }) => Promise<unknown>;
  };
  const userId = getActorId()
    ?? (after as { createdBy?: unknown } | null)?.createdBy
    ?? (before as { createdBy?: unknown } | null)?.createdBy;

  await AuditLog.create([{
    collectionName: model.modelName,
    documentId: new Types.ObjectId(documentId.toString()),
    action,
    before: serialize(before),
    after: serialize(after),
    userId: userId && Types.ObjectId.isValid(userId.toString()) ? new Types.ObjectId(userId.toString()) : undefined,
    at: new Date(),
  }], { session: sessionOf(entity) });
}

export function auditPlugin(schema: Schema) {
  schema.pre("save", async function (this: any) {
    this.$locals.__grainflowWasNew = this.isNew;
    this.$locals.__grainflowBefore = this.isNew ? null : serialize(await this.constructor.findById(this._id).lean());
  });

  schema.post("save", async function (this: any, doc: any) {
    await writeAudit(
      doc,
      actionFor(doc.$locals.__grainflowBefore, doc, Boolean(doc.$locals.__grainflowWasNew), undefined),
      doc._id,
      doc.$locals.__grainflowBefore,
      doc,
    );
  });

  schema.pre("findOneAndUpdate", async function (this: any) {
    this.$grainflowAuditBefore = serialize(await this.model.findOne(this.getQuery()).lean());
  });

  schema.post("findOneAndUpdate", async function (this: any, result: any) {
    await writeAudit(
      this,
      actionFor(this.$grainflowAuditBefore, result, false, this.getUpdate()),
      this.getQuery()?._id ?? result?._id,
      this.$grainflowAuditBefore,
      result,
    );
  });
}
