import { createDatabase, schema } from "@po-flow/database";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { hashPassword } from "../auth/password.js";
import { prepareApplicationDatabase } from "../bootstrap.js";
import { loadConfig } from "../config.js";

const adminInputSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(100)
    .regex(/^[a-z0-9._-]+$/),
  displayName: z.string().trim().min(1).max(120),
  password: z.string().min(12).max(128),
});

async function readPassword(): Promise<string> {
  if (process.env.ADMIN_PASSWORD) {
    return process.env.ADMIN_PASSWORD;
  }
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks)
      .toString("utf8")
      .replace(/[\r\n]+$/, "");
  }
  throw new Error(
    "Set ADMIN_PASSWORD or pipe the password through standard input; passwords are not accepted as command arguments.",
  );
}

const config = loadConfig(process.env);
const input = adminInputSchema.parse({
  username: (process.env.ADMIN_USERNAME ?? "admin").toLowerCase(),
  displayName: process.env.ADMIN_DISPLAY_NAME ?? "系统管理员",
  password: await readPassword(),
});
const connection = createDatabase(config.databaseUrl, 2);

try {
  await prepareApplicationDatabase(connection.db, {
    environment: config.poFlowEnvironment,
    storageRoot: config.storageRoot,
  });
  const passwordHash = await hashPassword(input.password);
  await connection.db.transaction(async (transaction) => {
    const [user] = await transaction
      .insert(schema.users)
      .values({
        username: input.username,
        displayName: input.displayName,
        passwordHash,
        mustChangePassword: false,
        passwordChangedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: schema.users.username,
        set: {
          displayName: input.displayName,
          passwordHash,
          mustChangePassword: false,
          passwordChangedAt: new Date(),
          state: "active",
          updatedAt: new Date(),
        },
      })
      .returning({ id: schema.users.id });
    const [adminRole] = await transaction
      .select({ id: schema.roles.id })
      .from(schema.roles)
      .where(eq(schema.roles.key, "administrator"))
      .limit(1);
    if (!user || !adminRole) {
      throw new Error("Administrator identity could not be provisioned");
    }
    await transaction
      .insert(schema.userRoles)
      .values({ userId: user.id, roleId: adminRole.id })
      .onConflictDoNothing();
    await transaction
      .update(schema.sessions)
      .set({ revokedAt: new Date() })
      .where(eq(schema.sessions.userId, user.id));
    await transaction.insert(schema.auditEvents).values({
      action: "identity.admin_provisioned",
      actorId: user.id,
      entityType: "user",
      entityId: user.id,
      requestId: "create-admin-cli",
      sourceClient: "cli",
    });
  });
  process.stdout.write(`Administrator '${input.username}' is ready.\n`);
} finally {
  await connection.close();
}
