import fs from "node:fs";

function read(path) {
  return fs.readFileSync(path, "utf8");
}

function write(path, content) {
  fs.writeFileSync(path, content);
}

function replaceOnce(content, search, replacement, label) {
  const index = content.indexOf(search);
  if (index < 0) throw new Error(`Patch anchor not found: ${label}`);
  if (content.indexOf(search, index + search.length) >= 0) {
    throw new Error(`Patch anchor is not unique: ${label}`);
  }
  return content.slice(0, index) + replacement + content.slice(index + search.length);
}

write(
  "packages/database/src/schema/style-images.ts",
  `import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { customers } from "./customers.js";
import { users } from "./identity.js";
import { purchaseOrders } from "./purchase-orders.js";
import {
  purchaseOrderWorkflowSnapshots,
  statusValues,
} from "./workflow.js";

export const styleImages = pgTable(
  "style_images",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    workflowSnapshotId: uuid("workflow_snapshot_id")
      .notNull()
      .references(() => purchaseOrderWorkflowSnapshots.id, {
        onDelete: "restrict",
      }),
    statusValueId: uuid("status_value_id")
      .notNull()
      .references(() => statusValues.id, { onDelete: "restrict" }),
    source: varchar("source", { length: 20 }).notNull(),
    originalName: text("original_name").notNull(),
    storageKey: text("storage_key").notNull(),
    mediaType: varchar("media_type", { length: 100 }).notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "style_images_source_check",
      sql\`${table.source} in ('import', 'manual')\`,
    ),
    check("style_images_size_check", sql\`${table.sizeBytes} > 0\`),
    index("style_images_purchase_order_created_idx").on(
      table.purchaseOrderId,
      table.createdAt,
    ),
    index("style_images_snapshot_idx").on(table.workflowSnapshotId),
    index("style_images_status_value_idx").on(table.statusValueId),
    index("style_images_sha256_idx").on(table.sha256),
  ],
);
`,
);

let schemaIndex = read("packages/database/src/schema/index.ts");
schemaIndex = replaceOnce(
  schemaIndex,
  `export * from "./purchase-orders.js";`,
  `export * from "./purchase-orders.js";
export * from "./style-images.js";`,
  "schema style image export",
);
write("packages/database/src/schema/index.ts", schemaIndex);

write(
  "packages/database/src/repositories/style-image-repository.ts",
  `import { and, desc, eq } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { users } from "../schema/identity.js";
import { purchaseOrders } from "../schema/purchase-orders.js";
import { styleImages } from "../schema/style-images.js";
import {
  purchaseOrderStageTasks,
  statusEvents,
  statusValues,
} from "../schema/workflow.js";
import type { WorkflowActor } from "./workflow-repository.js";

export class StyleImageNotFoundError extends Error {}
export class StyleImagePermissionError extends Error {}
export class StyleImageVersionConflictError extends Error {}
export class StyleImagePurchaseOrderLockedError extends Error {}
export class StyleImageTaskInvalidError extends Error {}

export interface StyleImageActor extends WorkflowActor {
  isAdmin: boolean;
}

export interface StoredStyleImageInput {
  created: boolean;
  mediaType: string;
  originalName: string;
  sha256: string;
  sizeBytes: number;
  storageKey: string;
}

export interface StyleImageReference {
  imageId: string;
  mediaType: string;
  originalName: string;
  sha256: string;
  sizeBytes: number;
  source: "import" | "manual";
}

function imageReference(value: unknown): StyleImageReference | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("imageId" in value) ||
    typeof value.imageId !== "string"
  ) {
    return null;
  }
  const candidate = value as Partial<StyleImageReference>;
  return candidate.mediaType &&
    candidate.originalName &&
    candidate.sha256 &&
    typeof candidate.sizeBytes === "number" &&
    (candidate.source === "import" || candidate.source === "manual")
    ? (candidate as StyleImageReference)
    : null;
}

const publicSelection = {
  id: styleImages.id,
  purchaseOrderId: styleImages.purchaseOrderId,
  source: styleImages.source,
  originalName: styleImages.originalName,
  mediaType: styleImages.mediaType,
  sha256: styleImages.sha256,
  sizeBytes: styleImages.sizeBytes,
  createdBy: styleImages.createdBy,
  createdByName: users.displayName,
  createdAt: styleImages.createdAt,
};

export class StyleImageRepository {
  constructor(private readonly database: Database) {}

  async replace(
    taskId: string,
    expectedVersion: number,
    stored: StoredStyleImageInput,
    actor: StyleImageActor,
    source: "import" | "manual" = "manual",
  ) {
    return this.database.transaction(async (transaction) => {
      const [task] = await transaction
        .select()
        .from(purchaseOrderStageTasks)
        .where(eq(purchaseOrderStageTasks.id, taskId))
        .for("update")
        .limit(1);
      if (!task) throw new StyleImageNotFoundError();
      if (task.stageKey !== "po_setup") throw new StyleImageTaskInvalidError();
      if (
        !actor.isAdmin &&
        (!task.assigneeUserId || task.assigneeUserId !== actor.id)
      ) {
        throw new StyleImagePermissionError();
      }

      const [purchaseOrder] = await transaction
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, task.purchaseOrderId))
        .for("update")
        .limit(1);
      if (!purchaseOrder) throw new StyleImageNotFoundError();
      if (purchaseOrder.state !== "active") {
        throw new StyleImagePurchaseOrderLockedError();
      }

      const [current] = await transaction
        .select()
        .from(statusValues)
        .where(
          and(
            eq(statusValues.workflowSnapshotId, task.workflowSnapshotId),
            eq(statusValues.fieldKey, "style_image"),
          ),
        )
        .for("update")
        .limit(1);
      if (!current) throw new StyleImageNotFoundError();
      if (current.version !== expectedVersion) {
        throw new StyleImageVersionConflictError();
      }

      const previous = imageReference(current.value);
      const now = new Date();
      const [image] = await transaction
        .insert(styleImages)
        .values({
          purchaseOrderId: purchaseOrder.id,
          customerId: purchaseOrder.customerId,
          workflowSnapshotId: task.workflowSnapshotId,
          statusValueId: current.id,
          source,
          originalName: stored.originalName,
          storageKey: stored.storageKey,
          mediaType: stored.mediaType,
          sha256: stored.sha256,
          sizeBytes: stored.sizeBytes,
          createdBy: actor.id,
          createdAt: now,
        })
        .returning();
      if (!image) throw new Error("Style image insert did not return a row");

      const reference: StyleImageReference = {
        imageId: image.id,
        mediaType: image.mediaType,
        originalName: image.originalName,
        sha256: image.sha256,
        sizeBytes: image.sizeBytes,
        source,
      };
      const [field] = await transaction
        .update(statusValues)
        .set({
          value: reference,
          state: "complete",
          manuallyCompleted: false,
          version: current.version + 1,
          completedAt: now,
          updatedBy: actor.id,
          updatedAt: now,
        })
        .where(eq(statusValues.id, current.id))
        .returning();
      if (!field) throw new Error("Style image status update failed");

      await transaction
        .update(purchaseOrderStageTasks)
        .set({ version: task.version + 1, updatedAt: now })
        .where(eq(purchaseOrderStageTasks.id, task.id));
      await transaction.insert(statusEvents).values({
        customerId: purchaseOrder.customerId,
        purchaseOrderId: purchaseOrder.id,
        statusValueId: current.id,
        stageKey: task.stageKey,
        fieldKey: "style_image",
        eventType: previous ? "image_replaced" : "image_uploaded",
        oldValue: previous,
        newValue: reference,
        actorId: actor.id,
        sourceClient: actor.sourceClient,
      });
      await transaction.insert(auditEvents).values({
        customerId: purchaseOrder.customerId,
        purchaseOrderId: purchaseOrder.id,
        actorId: actor.id,
        action: previous
          ? "purchase_order.style_image.replaced"
          : "purchase_order.style_image.uploaded",
        entityType: "style_image",
        entityId: image.id,
        oldValue: previous,
        newValue: reference,
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });

      return {
        currentImageId: image.id,
        previousImageId: previous?.imageId ?? null,
        field,
        image: {
          id: image.id,
          purchaseOrderId: image.purchaseOrderId,
          source: image.source,
          originalName: image.originalName,
          mediaType: image.mediaType,
          sha256: image.sha256,
          sizeBytes: image.sizeBytes,
          createdBy: image.createdBy,
          createdByName: null,
          createdAt: image.createdAt,
        },
      };
    });
  }

  async listForPurchaseOrder(purchaseOrderId: string) {
    const [currentStatus, items] = await Promise.all([
      this.database
        .select({ value: statusValues.value })
        .from(statusValues)
        .where(
          and(
            eq(statusValues.purchaseOrderId, purchaseOrderId),
            eq(statusValues.fieldKey, "style_image"),
          ),
        )
        .limit(1),
      this.database
        .select(publicSelection)
        .from(styleImages)
        .leftJoin(users, eq(styleImages.createdBy, users.id))
        .where(eq(styleImages.purchaseOrderId, purchaseOrderId))
        .orderBy(desc(styleImages.createdAt), desc(styleImages.id)),
    ]);
    return {
      currentImageId: imageReference(currentStatus[0]?.value)?.imageId ?? null,
      items,
    };
  }

  async findById(id: string) {
    const [image] = await this.database
      .select({
        ...publicSelection,
        storageKey: styleImages.storageKey,
        customerId: styleImages.customerId,
      })
      .from(styleImages)
      .leftJoin(users, eq(styleImages.createdBy, users.id))
      .where(eq(styleImages.id, id))
      .limit(1);
    return image ?? null;
  }
}
`,
);

let databaseIndex = read("packages/database/src/index.ts");
databaseIndex = replaceOnce(
  databaseIndex,
  `export * from "./repositories/record-list-pagination-repository.js";`,
  `export * from "./repositories/record-list-pagination-repository.js";
export * from "./repositories/style-image-repository.js";`,
  "database repository export",
);
write("packages/database/src/index.ts", databaseIndex);

let storageTypes = read("packages/file-storage/src/types.ts");
storageTypes = replaceOnce(
  storageTypes,
  `  storeCommentImportFile(buffer: Buffer): Promise<StoredCommentImportFile>;
}`,
  `  storeCommentImportFile(buffer: Buffer): Promise<StoredCommentImportFile>;
  storeStyleImage(input: StoreStyleImageInput): Promise<StoredStyleImage>;
}`,
  "style image storage method",
);
storageTypes = replaceOnce(
  storageTypes,
  `export interface StoreGeneratedFileInput {`,
  `export interface StoreStyleImageInput {
  stream: Readable;
  originalName: string;
  declaredMediaType: string;
  maxBytes: number;
}

export interface StoredStyleImage {
  created: boolean;
  mediaType: string;
  originalName: string;
  sha256: string;
  sizeBytes: number;
  storageKey: string;
}

export interface StoreGeneratedFileInput {`,
  "style image storage types",
);
storageTypes += `
export class InvalidStyleImageFilenameError extends Error {
  constructor() {
    super("The style image filename is invalid.");
    this.name = "InvalidStyleImageFilenameError";
  }
}

export class UnsupportedStyleImageError extends Error {
  constructor() {
    super("Only valid JPEG, PNG, and WebP style images are supported.");
    this.name = "UnsupportedStyleImageError";
  }
}

export class StyleImageTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super(\`The style image exceeds the \${maxBytes} byte limit.\`);
    this.name = "StyleImageTooLargeError";
    this.maxBytes = maxBytes;
  }
}
`;
write("packages/file-storage/src/types.ts", storageTypes);

let localStorage = read("packages/file-storage/src/local-file-storage.ts");
localStorage = replaceOnce(
  localStorage,
  `  InvalidSourceFilenameError,
  type SourceFileStorage,`,
  `  InvalidSourceFilenameError,
  InvalidStyleImageFilenameError,
  type SourceFileStorage,`,
  "local storage invalid image import",
);
localStorage = replaceOnce(
  localStorage,
  `  SourceFileTooLargeError,
  type StagedStorageDeletion,`,
  `  SourceFileTooLargeError,
  type StagedStorageDeletion,
  StyleImageTooLargeError,`,
  "local storage image size import",
);
localStorage = replaceOnce(
  localStorage,
  `  type StoreSourceFileInput,
  UnsupportedSourceFileError,`,
  `  type StoreSourceFileInput,
  type StoredStyleImage,
  type StoreStyleImageInput,
  UnsupportedSourceFileError,
  UnsupportedStyleImageError,`,
  "local storage image type imports",
);
localStorage = replaceOnce(
  localStorage,
  `const sourceTypes: readonly SourceType[] = [`,
  `interface StyleImageType {
  extension: ".jpg" | ".png" | ".webp";
  mediaType: string;
  acceptedExtensions: ReadonlySet<string>;
  acceptedDeclaredMediaTypes: ReadonlySet<string>;
  signatureMatches(prefix: Buffer): boolean;
}

const styleImageTypes: readonly StyleImageType[] = [
  {
    extension: ".jpg",
    mediaType: "image/jpeg",
    acceptedExtensions: new Set([".jpg", ".jpeg"]),
    acceptedDeclaredMediaTypes: new Set(["image/jpeg", "image/pjpeg"]),
    signatureMatches: (prefix) =>
      prefix.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  },
  {
    extension: ".png",
    mediaType: "image/png",
    acceptedExtensions: new Set([".png"]),
    acceptedDeclaredMediaTypes: new Set(["image/png"]),
    signatureMatches: (prefix) =>
      prefix
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    extension: ".webp",
    mediaType: "image/webp",
    acceptedExtensions: new Set([".webp"]),
    acceptedDeclaredMediaTypes: new Set(["image/webp"]),
    signatureMatches: (prefix) =>
      prefix.subarray(0, 4).equals(Buffer.from("RIFF")) &&
      prefix.subarray(8, 12).equals(Buffer.from("WEBP")),
  },
];

const sourceTypes: readonly SourceType[] = [`,
  "style image definitions",
);
localStorage = replaceOnce(
  localStorage,
  `  constructor(private readonly maxBytes: number) {
    super();
  }`,
  `  constructor(
    private readonly maxBytes: number,
    private readonly tooLargeError: (maxBytes: number) => Error = (maxBytes) =>
      new SourceFileTooLargeError(maxBytes),
  ) {
    super();
  }`,
  "inspector error factory",
);
localStorage = replaceOnce(
  localStorage,
  `      callback(new SourceFileTooLargeError(this.maxBytes));`,
  `      callback(this.tooLargeError(this.maxBytes));`,
  "inspector error use",
);
localStorage = replaceOnce(
  localStorage,
  `    if (this.prefix.byteLength < 8) {
      const needed = 8 - this.prefix.byteLength;`,
  `    if (this.prefix.byteLength < 12) {
      const needed = 12 - this.prefix.byteLength;`,
  "inspector prefix length",
);
localStorage = replaceOnce(
  localStorage,
  `function sourceTypeFor(
  originalName: string,
  declaredMediaType: string,
): SourceType {
  if (
    originalName.length === 0 ||
    Buffer.byteLength(originalName, "utf8") > 255 ||
    originalName !== path.basename(originalName) ||
    originalName.includes("\\\\") ||
    hasControlCharacters(originalName)
  ) {
    throw new InvalidSourceFilenameError();
  }

  const extension = path.extname(originalName).toLowerCase();`,
  `function validateFilename(
  originalName: string,
  error: Error,
): void {
  if (
    originalName.length === 0 ||
    Buffer.byteLength(originalName, "utf8") > 255 ||
    originalName !== path.basename(originalName) ||
    originalName.includes("\\\\") ||
    hasControlCharacters(originalName)
  ) {
    throw error;
  }
}

function sourceTypeFor(
  originalName: string,
  declaredMediaType: string,
): SourceType {
  validateFilename(originalName, new InvalidSourceFilenameError());
  const extension = path.extname(originalName).toLowerCase();`,
  "filename validation extraction",
);
localStorage = replaceOnce(
  localStorage,
  `  return sourceType;
}

export class LocalFileStorage`,
  `  return sourceType;
}

function styleImageTypeFor(
  originalName: string,
  declaredMediaType: string,
): StyleImageType {
  validateFilename(originalName, new InvalidStyleImageFilenameError());
  const extension = path.extname(originalName).toLowerCase();
  const normalizedMediaType = declaredMediaType
    .split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  const imageType = styleImageTypes.find(
    (candidate) =>
      candidate.acceptedExtensions.has(extension) &&
      normalizedMediaType &&
      candidate.acceptedDeclaredMediaTypes.has(normalizedMediaType),
  );
  if (!imageType) throw new UnsupportedStyleImageError();
  return imageType;
}

export class LocalFileStorage`,
  "style image type resolver",
);
localStorage = replaceOnce(
  localStorage,
  `  private readonly generatedRoot: string;
  private readonly temporaryRoot: string;`,
  `  private readonly generatedRoot: string;
  private readonly styleImageRoot: string;
  private readonly temporaryRoot: string;`,
  "style image root property",
);
localStorage = replaceOnce(
  localStorage,
  `    this.generatedRoot = path.join(this.root, "generated-files");
    this.temporaryRoot = path.join(this.root, ".tmp");`,
  `    this.generatedRoot = path.join(this.root, "generated-files");
    this.styleImageRoot = path.join(this.root, "style-images");
    this.temporaryRoot = path.join(this.root, ".tmp");`,
  "style image root constructor",
);
localStorage = replaceOnce(
  localStorage,
  `      mkdir(this.generatedRoot, { recursive: true, mode: 0o750 }),
      mkdir(this.temporaryRoot, { recursive: true, mode: 0o750 }),`,
  `      mkdir(this.generatedRoot, { recursive: true, mode: 0o750 }),
      mkdir(this.styleImageRoot, { recursive: true, mode: 0o750 }),
      mkdir(this.temporaryRoot, { recursive: true, mode: 0o750 }),`,
  "style image root initialize",
);
localStorage = replaceOnce(
  localStorage,
  `  open(storageKey: string): ReadStream {`,
  `  async storeStyleImage(
    input: StoreStyleImageInput,
  ): Promise<StoredStyleImage> {
    if (!Number.isSafeInteger(input.maxBytes) || input.maxBytes <= 0) {
      throw new RangeError("maxBytes must be a positive safe integer");
    }
    const imageType = styleImageTypeFor(
      input.originalName,
      input.declaredMediaType,
    );
    await this.initialize();
    const temporaryPath = path.join(this.temporaryRoot, randomUUID());
    const inspector = new InspectingTransform(
      input.maxBytes,
      (maxBytes) => new StyleImageTooLargeError(maxBytes),
    );
    try {
      await pipeline(
        input.stream,
        inspector,
        createWriteStream(temporaryPath, { flags: "wx", mode: 0o640 }),
      );
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }
    if (inspector.sizeBytes === 0) {
      await unlink(temporaryPath).catch(() => undefined);
      throw new EmptySourceFileError();
    }
    if (!imageType.signatureMatches(inspector.prefix)) {
      await unlink(temporaryPath).catch(() => undefined);
      throw new UnsupportedStyleImageError();
    }

    const sha256 = inspector.hash.digest("hex");
    const directoryKey = \`style-images/\${sha256.slice(0, 2)}\`;
    const storageKey = \`\${directoryKey}/\${sha256}\${imageType.extension}\`;
    const destinationDirectory = this.resolveStorageKey(directoryKey);
    const destinationPath = this.resolveStorageKey(storageKey);
    await mkdir(destinationDirectory, { recursive: true, mode: 0o750 });
    let created = true;
    try {
      await link(temporaryPath, destinationPath);
    } catch (error) {
      if (!isAlreadyExistsError(error)) {
        await unlink(temporaryPath).catch(() => undefined);
        throw error;
      }
      created = false;
      const existing = await stat(destinationPath);
      if (existing.size !== inspector.sizeBytes) {
        await unlink(temporaryPath).catch(() => undefined);
        throw new StorageCollisionError();
      }
    }
    await unlink(temporaryPath);
    return {
      created,
      mediaType: imageType.mediaType,
      originalName: input.originalName,
      sha256,
      sizeBytes: inspector.sizeBytes,
      storageKey,
    };
  }

  open(storageKey: string): ReadStream {`,
  "style image storage implementation",
);
write("packages/file-storage/src/local-file-storage.ts", localStorage);

write(
  "packages/file-storage/src/style-image-storage.test.ts",
  `import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";

import { LocalFileStorage } from "./local-file-storage.js";
import {
  StyleImageTooLargeError,
  UnsupportedStyleImageError,
} from "./types.js";

const roots: string[] = [];

async function storage() {
  const root = await mkdtemp(path.join(tmpdir(), "po-flow-style-image-"));
  roots.push(root);
  const result = new LocalFileStorage(root);
  await result.initialize();
  return result;
}

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("LocalFileStorage style images", () => {
  it("stores valid PNG content by hash and deduplicates identical bytes", async () => {
    const target = await storage();
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from("fixture"),
    ]);
    const first = await target.storeStyleImage({
      stream: Readable.from(png),
      originalName: "style.png",
      declaredMediaType: "image/png",
      maxBytes: 1_024,
    });
    const second = await target.storeStyleImage({
      stream: Readable.from(png),
      originalName: "replacement.png",
      declaredMediaType: "image/png",
      maxBytes: 1_024,
    });
    expect(first).toMatchObject({ created: true, mediaType: "image/png" });
    expect(second).toMatchObject({
      created: false,
      sha256: first.sha256,
      storageKey: first.storageKey,
    });
  });

  it("rejects declared images whose content signature is invalid", async () => {
    const target = await storage();
    await expect(
      target.storeStyleImage({
        stream: Readable.from(Buffer.from("not-an-image")),
        originalName: "style.png",
        declaredMediaType: "image/png",
        maxBytes: 1_024,
      }),
    ).rejects.toBeInstanceOf(UnsupportedStyleImageError);
  });

  it("enforces an independent style-image size limit", async () => {
    const target = await storage();
    await expect(
      target.storeStyleImage({
        stream: Readable.from(
          Buffer.concat([
            Buffer.from([0xff, 0xd8, 0xff]),
            Buffer.alloc(32, 1),
          ]),
        ),
        originalName: "style.jpg",
        declaredMediaType: "image/jpeg",
        maxBytes: 8,
      }),
    ).rejects.toBeInstanceOf(StyleImageTooLargeError);
  });
});
`,
);

write(
  "apps/api/src/routes/style-images.ts",
  `import {
  StyleImageNotFoundError,
  StyleImagePermissionError,
  StyleImagePurchaseOrderLockedError,
  type StyleImageRepository,
  StyleImageTaskInvalidError,
  StyleImageVersionConflictError,
} from "@po-flow/database";
import {
  EmptySourceFileError,
  InvalidStyleImageFilenameError,
  type SourceFileStorage,
  StyleImageTooLargeError,
  UnsupportedStyleImageError,
} from "@po-flow/file-storage";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface StyleImageRoutesOptions {
  guards: AuthGuards;
  maxBytes: number;
  repository: StyleImageRepository;
  storage: SourceFileStorage;
}

const idParamsSchema = z.object({ id: z.uuid() });
const uploadLimitBytes = 8 * 1_024 * 1_024;

function applicationError(
  code: ConstructorParameters<typeof ApplicationError>[0]["code"],
  message: string,
  statusCode: number,
): ApplicationError {
  return new ApplicationError({ code, message, statusCode });
}

function actor(request: FastifyRequest) {
  const user = request.authContext?.user;
  if (!user) {
    throw applicationError("UNAUTHORIZED", "登录已失效，请重新登录。", 401);
  }
  return {
    id: user.id,
    isAdmin: user.roles.includes("administrator"),
    requestId: request.id,
    sourceClient:
      request.headers["x-client-kind"] === "miniapp" ? "miniapp" : "web",
  };
}

function parseId(value: unknown) {
  const parsed = idParamsSchema.safeParse(value);
  if (!parsed.success) {
    throw applicationError("VALIDATION_ERROR", "请求数据无效。", 400);
  }
  return parsed.data.id;
}

function withContentUrl<T extends { id: string }>(image: T) {
  return {
    ...image,
    contentUrl: \`/api/v1/style-images/\${image.id}/content\`,
  };
}

function multipartErrorCode(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

function mapError(error: unknown): never {
  if (error instanceof StyleImageNotFoundError) {
    throw applicationError("NOT_FOUND", "款式图片或对应 PO 不存在。", 404);
  }
  if (error instanceof StyleImagePermissionError) {
    throw applicationError("FORBIDDEN", "当前账号不能替换该 PO 的款式图片。", 403);
  }
  if (
    error instanceof StyleImageVersionConflictError ||
    error instanceof StyleImagePurchaseOrderLockedError
  ) {
    throw applicationError(
      "CONFLICT",
      "图片或 PO 状态已经变化，请刷新后重试。",
      409,
    );
  }
  if (error instanceof StyleImageTaskInvalidError) {
    throw applicationError("VALIDATION_ERROR", "只能在 PO 建档节点更新款式图片。", 400);
  }
  if (
    error instanceof UnsupportedStyleImageError ||
    error instanceof InvalidStyleImageFilenameError
  ) {
    throw applicationError(
      "UNSUPPORTED_FILE_TYPE",
      "只允许上传内容有效的 JPG、PNG 或 WebP 图片。",
      415,
    );
  }
  if (error instanceof EmptySourceFileError) {
    throw applicationError("VALIDATION_ERROR", "图片文件为空。", 400);
  }
  if (
    error instanceof StyleImageTooLargeError ||
    multipartErrorCode(error) === "FST_REQ_FILE_TOO_LARGE"
  ) {
    throw applicationError("FILE_TOO_LARGE", "款式图片不能超过 8 MB。", 413);
  }
  if (
    ["FST_FILES_LIMIT", "FST_FIELDS_LIMIT", "FST_PARTS_LIMIT"].includes(
      multipartErrorCode(error) ?? "",
    )
  ) {
    throw applicationError(
      "VALIDATION_ERROR",
      "每次只能上传一张图片和一个版本号。",
      400,
    );
  }
  throw error;
}

export async function styleImageRoutes(
  app: FastifyInstance,
  options: StyleImageRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("progress.read"),
  ];
  const writeGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("progress.write"),
    options.guards.requireCsrf,
  ];
  const maxBytes = Math.min(options.maxBytes, uploadLimitBytes);

  app.get<{ Params: unknown }>(
    "/purchase-orders/:id/style-images",
    { preHandler: readGuards },
    async (request) => {
      const result = await options.repository.listForPurchaseOrder(
        parseId(request.params),
      );
      return {
        currentImageId: result.currentImageId,
        items: result.items.map(withContentUrl),
      };
    },
  );

  app.get<{ Params: unknown }>(
    "/style-images/:id/content",
    { preHandler: readGuards },
    async (request, reply) => {
      const image = await options.repository.findById(parseId(request.params));
      if (!image) return mapError(new StyleImageNotFoundError());
      return reply
        .header("Cache-Control", "private, max-age=86400, immutable")
        .header("ETag", \`"\${image.sha256}"\`)
        .header(
          "Content-Disposition",
          \`inline; filename*=UTF-8''\${encodeURIComponent(image.originalName)}\`,
        )
        .type(image.mediaType)
        .send(options.storage.open(image.storageKey));
    },
  );

  app.post<{ Params: unknown }>(
    "/workflow-tasks/:id/style-image",
    {
      preHandler: writeGuards,
      schema: { consumes: ["multipart/form-data"] },
    },
    async (request, reply) => {
      if (!request.isMultipart()) {
        throw applicationError(
          "VALIDATION_ERROR",
          "请使用 multipart/form-data 上传图片。",
          400,
        );
      }
      let expectedVersion: number | undefined;
      let stored: Awaited<
        ReturnType<SourceFileStorage["storeStyleImage"]>
      > | null = null;
      try {
        for await (const part of request.parts({
          limits: { fields: 1, fileSize: maxBytes, files: 1, parts: 2 },
        })) {
          if (part.type === "file") {
            stored = await options.storage.storeStyleImage({
              stream: part.file,
              originalName: part.filename,
              declaredMediaType: part.mimetype,
              maxBytes,
            });
          } else if (part.fieldname === "expectedVersion") {
            expectedVersion = z.coerce.number().int().nonnegative().parse(part.value);
          }
        }
        if (!stored || expectedVersion === undefined) {
          throw applicationError(
            "VALIDATION_ERROR",
            "请选择图片并提交最新字段版本。",
            400,
          );
        }
        const result = await options.repository.replace(
          parseId(request.params),
          expectedVersion,
          stored,
          actor(request),
        );
        return reply.status(201).send({
          ...result,
          image: withContentUrl(result.image),
        });
      } catch (error) {
        return mapError(error);
      }
    },
  );
}
`,
);

let app = read("apps/api/src/app.ts");
app = replaceOnce(
  app,
  `  RecordListPaginationRepository,
  TestPurchaseOrderDeletionRepository,`,
  `  RecordListPaginationRepository,
  StyleImageRepository,
  TestPurchaseOrderDeletionRepository,`,
  "app style image repository import",
);
app = replaceOnce(
  app,
  `import { purchaseOrderRoutes } from "./routes/purchase-orders.js";`,
  `import { purchaseOrderRoutes } from "./routes/purchase-orders.js";
import { styleImageRoutes } from "./routes/style-images.js";`,
  "app style image route import",
);
app = replaceOnce(
  app,
  `      await app.register(documentRoutes, {`,
  `      await app.register(styleImageRoutes, {
        prefix: "/api/v1",
        guards: authGuards,
        maxBytes: options.config.uploadMaxBytes,
        repository: new StyleImageRepository(options.databaseConnection.db),
        storage: options.fileStorage,
      });
      await app.register(documentRoutes, {`,
  "app style image route registration",
);
write("apps/api/src/app.ts", app);

let progressRepository = read(
  "packages/database/src/repositories/progress-repository.ts",
);
progressRepository = replaceOnce(
  progressRepository,
  `          field.type === "number" ||
          (field.type === "boolean" && typeof input.value !== "boolean") ||`,
  `          field.type === "number" ||
          field.type === "image" ||
          (field.type === "boolean" && typeof input.value !== "boolean") ||`,
  "prevent text image updates",
);
write(
  "packages/database/src/repositories/progress-repository.ts",
  progressRepository,
);

write(
  "apps/api/src/style-images.integration.test.ts",
  `import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
  seedCustomers,
  seedWorkflowV3,
} from "@po-flow/database";
import { LocalFileStorage } from "@po-flow/file-storage";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "./app.js";
import { hashPassword } from "./auth/password.js";
import { ROLE_MATRIX, seedRoleMatrix } from "./auth/role-matrix.js";
import type { AppConfig } from "./config.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;
const wallisId = "10000000-0000-4000-8000-000000000001";

function authCookies(setCookie: string | string[] | undefined) {
  const pairs = (Array.isArray(setCookie) ? setCookie : [setCookie])
    .map((value) => value?.split(";", 1)[0])
    .filter((value): value is string => Boolean(value));
  const csrf = pairs
    .find((pair) => pair.startsWith("po_csrf="))
    ?.slice("po_csrf=".length);
  if (!csrf) throw new Error("Expected authentication cookies");
  return { cookie: pairs.join("; "), csrf };
}

function multipartBody(options: {
  content: Buffer;
  expectedVersion: number;
  filename: string;
  mediaType: string;
}) {
  const boundary = \`po-flow-image-\${crypto.randomUUID()}\`;
  return {
    contentType: \`multipart/form-data; boundary=\${boundary}\`,
    payload: Buffer.concat([
      Buffer.from(
        \`--\${boundary}\\r\\nContent-Disposition: form-data; name="expectedVersion"\\r\\n\\r\\n\${options.expectedVersion}\\r\\n\`,
      ),
      Buffer.from(
        \`--\${boundary}\\r\\nContent-Disposition: form-data; name="file"; filename="\${options.filename}"\\r\\nContent-Type: \${options.mediaType}\\r\\n\\r\\n\`,
      ),
      options.content,
      Buffer.from(\`\\r\\n--\${boundary}--\\r\\n\`),
    ]),
  };
}

const png = (label: string) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(label),
  ]);

describeWithDatabase("style image API", () => {
  let app: FastifyInstance;
  let connection: DatabaseConnection;
  let storageRoot: string;
  let adminAuth: { cookie: string; csrf: string };
  let viewerAuth: { cookie: string; csrf: string };
  let taskId: string;
  let purchaseOrderId: string;

  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), "po-flow-style-api-"));
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    const config: AppConfig = {
      nodeEnv: "test",
      logLevel: "silent",
      host: "127.0.0.1",
      port: 8080,
      databaseUrl: testDatabaseUrl ?? "postgresql://unused",
      storageRoot,
      publicOrigin: "http://127.0.0.1:4173",
      sessionCookieSecure: false,
      sessionTtlHours: 8,
      rolePreviewEnabled: false,
      uploadMaxBytes: 10 * 1_024 * 1_024,
    };
    const storage = new LocalFileStorage(storageRoot);
    await storage.initialize();
    app = await buildApp({
      config,
      databaseConnection: connection,
      fileStorage: storage,
    });
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "customers", "workflow_templates" CASCADE',
    );
    await seedRoleMatrix(connection.db);
    await seedCustomers(connection.db);
    await seedWorkflowV3(connection.db);
    const passwordHash = await hashPassword("correct-password");
    const inserted = await connection.db
      .insert(schema.users)
      .values([
        { username: "admin", displayName: "管理员", passwordHash },
        { username: "viewer", displayName: "只读", passwordHash },
      ])
      .returning({ id: schema.users.id, username: schema.users.username });
    for (const [username, roleKey] of [
      ["admin", "administrator"],
      ["viewer", "viewer"],
    ] as const) {
      const user = inserted.find((candidate) => candidate.username === username);
      const role = ROLE_MATRIX.find((candidate) => candidate.key === roleKey);
      if (!user || !role) throw new Error("Expected style-image identities");
      await connection.db
        .insert(schema.userRoles)
        .values({ userId: user.id, roleId: role.id });
    }
    async function login(username: string, address: string) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        remoteAddress: address,
        payload: { username, password: "correct-password" },
      });
      expect(response.statusCode).toBe(200);
      return authCookies(response.headers["set-cookie"]);
    }
    adminAuth = await login("admin", "127.0.9.1");
    viewerAuth = await login("viewer", "127.0.9.2");

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: {
        customerId: wallisId,
        poNumber: "PO-STYLE-IMAGE",
        customerStyle: "STYLE-IMAGE",
        descriptionZh: "款式图片测试",
        colorZh: "黑色",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity: 100,
        orderDate: "2026-08-01",
        exFactoryDate: "2026-09-01",
      },
    });
    expect(created.statusCode).toBe(201);
    const po = created.json() as { id: string; rowVersion: number };
    purchaseOrderId = po.id;
    const activated = await app.inject({
      method: "POST",
      url: \`/api/v1/purchase-orders/\${po.id}/workflow/activate\`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: { expectedRowVersion: po.rowVersion },
    });
    expect(activated.statusCode).toBe(201);
    const [task] = await connection.db
      .select({ id: schema.purchaseOrderStageTasks.id })
      .from(schema.purchaseOrderStageTasks)
      .where(
        eq(schema.purchaseOrderStageTasks.purchaseOrderId, purchaseOrderId),
      );
    if (!task) throw new Error("Expected PO setup task");
    taskId = task.id;
  });

  afterAll(async () => {
    await app.close();
    await connection.close();
    await rm(storageRoot, { recursive: true, force: true });
  });

  async function upload(
    auth: { cookie: string; csrf: string },
    expectedVersion: number,
    content = png("first"),
    mediaType = "image/png",
    filename = "style.png",
  ) {
    const body = multipartBody({
      content,
      expectedVersion,
      filename,
      mediaType,
    });
    return app.inject({
      method: "POST",
      url: \`/api/v1/workflow-tasks/\${taskId}/style-image\`,
      headers: {
        cookie: auth.cookie,
        "content-type": body.contentType,
        "x-csrf-token": auth.csrf,
      },
      payload: body.payload,
    });
  }

  it("uploads, replaces, audits, lists, and streams immutable image versions", async () => {
    const first = await upload(adminAuth, 0);
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({
      previousImageId: null,
      field: { version: 1, state: "complete" },
      image: { source: "manual", mediaType: "image/png" },
    });
    const firstImageId = first.json().image.id as string;

    const second = await upload(adminAuth, 1, png("second"));
    expect(second.statusCode).toBe(201);
    expect(second.json().previousImageId).toBe(firstImageId);
    const secondImageId = second.json().image.id as string;

    const history = await app.inject({
      method: "GET",
      url: \`/api/v1/purchase-orders/\${purchaseOrderId}/style-images\`,
      headers: { cookie: viewerAuth.cookie },
    });
    expect(history.statusCode).toBe(200);
    expect(history.json().currentImageId).toBe(secondImageId);
    expect(history.json().items).toHaveLength(2);

    const content = await app.inject({
      method: "GET",
      url: \`/api/v1/style-images/\${firstImageId}/content\`,
      headers: { cookie: viewerAuth.cookie },
    });
    expect(content.statusCode).toBe(200);
    expect(content.headers["content-type"]).toContain("image/png");
    expect(content.rawPayload).toEqual(png("first"));

    const audits = await connection.db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.entityType, "style_image"));
    expect(audits.map(({ action }) => action).sort()).toEqual([
      "purchase_order.style_image.replaced",
      "purchase_order.style_image.uploaded",
    ]);
  });

  it("rejects readonly uploads, stale versions, invalid images, and text updates", async () => {
    expect((await upload(viewerAuth, 0)).statusCode).toBe(403);
    expect((await upload(adminAuth, 0)).statusCode).toBe(201);
    expect((await upload(adminAuth, 0, png("stale"))).statusCode).toBe(409);
    expect(
      (
        await upload(
          adminAuth,
          1,
          Buffer.from("%PDF-1.7"),
          "image/png",
          "fake.png",
        )
      ).statusCode,
    ).toBe(415);

    const textUpdate = await app.inject({
      method: "PATCH",
      url: \`/api/v1/workflow-tasks/\${taskId}/fields/style_image\`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: { kind: "value", expectedVersion: 1, value: "not-a-file" },
    });
    expect(textUpdate.statusCode).toBe(400);
  });
});
`,
);

fs.rmSync("scripts/apply-style-image-backend-phase-5.mjs");
fs.rmSync(".github/workflows/apply-style-image-backend-phase-5.yml");
console.log("Style image backend patch applied and temporary files removed.");
