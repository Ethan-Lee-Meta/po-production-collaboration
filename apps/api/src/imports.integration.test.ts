import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
  seedCustomers,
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
  const pairs: string[] = [];
  for (const value of Array.isArray(setCookie) ? setCookie : [setCookie]) {
    const pair = value?.split(";", 1)[0];
    if (pair) {
      pairs.push(pair);
    }
  }
  const csrf = pairs
    .find((pair) => pair.startsWith("po_csrf="))
    ?.slice("po_csrf=".length);
  if (!csrf) {
    throw new Error("Expected authentication cookies");
  }
  return { cookie: pairs.join("; "), csrf };
}

function multipartBody(options: {
  content: Buffer;
  filename: string;
  mediaType: string;
  customerId?: string | undefined;
}) {
  const boundary = `po-flow-${crypto.randomUUID()}`;
  const chunks: Buffer[] = [];
  if (options.customerId) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="customerId"\r\n\r\n${options.customerId}\r\n`,
      ),
    );
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${options.filename}"\r\nContent-Type: ${options.mediaType}\r\n\r\n`,
    ),
    options.content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat(chunks),
  };
}

describeWithDatabase("source-file import API", () => {
  let app: FastifyInstance;
  let auth: { cookie: string; csrf: string };
  let connection: DatabaseConnection;
  let storageRoot: string;

  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), "po-flow-import-api-"));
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
      uploadMaxBytes: 1_024 * 1_024,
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
      'TRUNCATE TABLE "users", "roles", "customers", "audit_events", "jobs", "source_files" CASCADE',
    );
    await seedRoleMatrix(connection.db);
    await seedCustomers(connection.db);
    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username: "admin",
        displayName: "管理员",
        passwordHash: await hashPassword("correct-password"),
      })
      .returning({ id: schema.users.id });
    const adminRole = ROLE_MATRIX.find(({ key }) => key === "administrator");
    if (!user || !adminRole) {
      throw new Error("Test administrator setup failed");
    }
    await connection.db.insert(schema.userRoles).values({
      userId: user.id,
      roleId: adminRole.id,
    });
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `127.0.3.${Math.floor(Math.random() * 200) + 1}`,
      payload: { username: "admin", password: "correct-password" },
    });
    auth = authCookies(login.headers["set-cookie"]);
  });

  afterAll(async () => {
    await app.close();
    await rm(storageRoot, { recursive: true, force: true });
  });

  async function upload(
    options: {
      content?: Buffer | undefined;
      customerId?: string | undefined;
      filename?: string | undefined;
      mediaType?: string | undefined;
    } = {},
  ) {
    const body = multipartBody({
      content: options.content ?? Buffer.from("%PDF-1.7\nPO fixture"),
      customerId: options.customerId ?? wallisId,
      filename: options.filename ?? "wallis.pdf",
      mediaType: options.mediaType ?? "application/pdf",
    });
    return app.inject({
      method: "POST",
      url: "/api/v1/imports",
      headers: {
        cookie: auth.cookie,
        "content-type": body.contentType,
        "x-csrf-token": auth.csrf,
      },
      payload: body.payload,
    });
  }

  it("streams a source file and creates its parse job transactionally", async () => {
    const response = await upload();

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({
      jobId: expect.any(String),
      sourceFile: {
        customerCode: "WALLIS",
        customerId: wallisId,
        customerName: "Wallis",
        originalName: "wallis.pdf",
        state: "queued",
      },
    });
    expect(response.json().sourceFile).not.toHaveProperty("storageKey");
    expect(response.json().sourceFile).not.toHaveProperty("storedName");

    const persistedJobs = await connection.db.select().from(schema.jobs);
    expect(persistedJobs).toMatchObject([
      { state: "queued", type: "parse_source_file" },
    ]);
    const [audit] = await connection.db
      .select({ action: schema.auditEvents.action })
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.action, "source_file.queued"));
    expect(audit?.action).toBe("source_file.queued");
  });

  it("rejects identical content even when the filename changes", async () => {
    expect((await upload()).statusCode).toBe(202);
    const duplicate = await upload({ filename: "renamed.pdf" });

    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().code).toBe("DUPLICATE_FILE");
    expect(await connection.db.select().from(schema.sourceFiles)).toHaveLength(
      1,
    );
    expect(await connection.db.select().from(schema.jobs)).toHaveLength(1);
  });

  it("rejects content whose signature does not match the file type", async () => {
    const response = await upload({ content: Buffer.from("not a pdf") });

    expect(response.statusCode).toBe(415);
    expect(response.json().code).toBe("UNSUPPORTED_FILE_TYPE");
    expect(await connection.db.select().from(schema.sourceFiles)).toHaveLength(
      0,
    );
  });

  it("lists imports with explicit customer isolation", async () => {
    const uploaded = await upload();
    const sourceFileId = uploaded.json().sourceFile.id as string;
    const list = await app.inject({
      method: "GET",
      url: `/api/v1/imports?customerId=${wallisId}&state=queued`,
      headers: { cookie: auth.cookie },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({
      items: [{ id: sourceFileId, customerCode: "WALLIS", state: "queued" }],
      nextCursor: null,
    });

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/imports/${sourceFileId}`,
      headers: { cookie: auth.cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      id: sourceFileId,
      customerId: wallisId,
    });
  });
});
