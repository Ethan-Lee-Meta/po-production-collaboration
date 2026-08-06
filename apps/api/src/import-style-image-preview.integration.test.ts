import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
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

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("import-preview-image"),
]);

describeWithDatabase("import style image preview API", () => {
  let app: FastifyInstance;
  let connection: DatabaseConnection;
  let storage: LocalFileStorage;
  let storageRoot: string;
  let auth: { cookie: string; csrf: string };
  let sourceFileId: string;
  const draftKey = "PO 1/BLUE";
  const candidateKey = "pdf:p2-image-7:abc123";

  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), "po-flow-import-preview-"));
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
      uploadMaxBytes: 25 * 1_024 * 1_024,
    };
    storage = new LocalFileStorage(storageRoot);
    await storage.initialize();
    app = await buildApp({
      config,
      databaseConnection: connection,
      fileStorage: storage,
    });
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "customers", "source_files" CASCADE',
    );
    await seedRoleMatrix(connection.db);
    const passwordHash = await hashPassword("correct-password");
    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username: "admin",
        displayName: "管理员",
        passwordHash,
      })
      .returning({ id: schema.users.id });
    const role = ROLE_MATRIX.find(({ key }) => key === "administrator");
    if (!user || !role) throw new Error("Expected administrator fixtures");
    await connection.db
      .insert(schema.userRoles)
      .values({ userId: user.id, roleId: role.id });

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "127.0.11.1",
      payload: { username: "admin", password: "correct-password" },
    });
    expect(login.statusCode).toBe(200);
    auth = authCookies(login.headers["set-cookie"]);

    const stored = await storage.storeStyleImage({
      stream: Readable.from(png),
      originalName: "candidate-style.png",
      declaredMediaType: "image/png",
      maxBytes: 8 * 1_024 * 1_024,
    });
    const [sourceFile] = await connection.db
      .insert(schema.sourceFiles)
      .values({
        sha256: "a".repeat(64),
        originalName: "source.pdf",
        storedName: "source.pdf",
        storageKey: "source-files/source.pdf",
        mediaType: "application/pdf",
        sizeBytes: 2_048,
        state: "review",
        parserKey: "test-parser",
        parserVersion: "1.0.0",
        metadata: {
          drafts: [
            { draftKey, extraData: {} },
            { draftKey: "PO-2", extraData: {} },
          ],
          issues: [],
          styleImages: [
            {
              candidateKey,
              eligibleDraftKeys: [draftKey, "PO-2"],
              mediaType: stored.mediaType,
              originalName: stored.originalName,
              provenance: { page: 2 },
              sha256: stored.sha256,
              sizeBytes: stored.sizeBytes,
              storageKey: stored.storageKey,
            },
          ],
        },
        uploadedBy: user.id,
      })
      .returning({ id: schema.sourceFiles.id });
    if (!sourceFile) throw new Error("Expected source file fixture");
    sourceFileId = sourceFile.id;
  });

  afterAll(async () => {
    await app.close();
    await connection.close();
    await rm(storageRoot, { recursive: true, force: true });
  });

  it("requires import access and streams an unbound candidate without leaking storage paths", async () => {
    const unauthenticated = await app.inject({
      method: "GET",
      url: `/api/v1/imports/${sourceFileId}/style-image?candidateKey=${encodeURIComponent(candidateKey)}`,
    });
    expect(unauthenticated.statusCode).toBe(401);

    const record = await app.inject({
      method: "GET",
      url: `/api/v1/imports/${sourceFileId}`,
      headers: { cookie: auth.cookie },
    });
    expect(record.statusCode).toBe(200);
    expect(record.json().metadata.styleImages[0]).toMatchObject({
      candidateKey,
      eligibleDraftKeys: [draftKey, "PO-2"],
    });
    expect(record.json().metadata.styleImages[0]).not.toHaveProperty(
      "storageKey",
    );

    const preview = await app.inject({
      method: "GET",
      url: `/api/v1/imports/${sourceFileId}/style-image?candidateKey=${encodeURIComponent(candidateKey)}`,
      headers: { cookie: auth.cookie },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.headers["content-type"]).toContain("image/png");
    expect(preview.headers["cache-control"]).toBe("private, no-store");
    expect(preview.headers["x-content-type-options"]).toBe("nosniff");
    expect(preview.rawPayload).toEqual(png);
  });

  it("rejects stale, missing, and malformed preview targets", async () => {
    const missing = await app.inject({
      method: "GET",
      url: `/api/v1/imports/${sourceFileId}/style-image?candidateKey=missing`,
      headers: { cookie: auth.cookie },
    });
    expect(missing.statusCode).toBe(404);

    const malformed = await app.inject({
      method: "GET",
      url: `/api/v1/imports/${sourceFileId}/style-image`,
      headers: { cookie: auth.cookie },
    });
    expect(malformed.statusCode).toBe(400);

    await connection.db
      .update(schema.sourceFiles)
      .set({ state: "accepted" })
      .where(eq(schema.sourceFiles.id, sourceFileId));
    const stale = await app.inject({
      method: "GET",
      url: `/api/v1/imports/${sourceFileId}/style-image?candidateKey=${encodeURIComponent(candidateKey)}`,
      headers: { cookie: auth.cookie },
    });
    expect(stale.statusCode).toBe(409);
  });
});
