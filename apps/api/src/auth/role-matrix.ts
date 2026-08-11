import {
  ALL_PERMISSIONS,
  type Permission,
  type RoleKey,
} from "@po-flow/contracts";
import { type Database, schema } from "@po-flow/database";
import { eq } from "drizzle-orm";

interface RoleDefinition {
  id: string;
  key: RoleKey;
  name: string;
  permissions: readonly Permission[];
}

export const ROLE_MATRIX: readonly RoleDefinition[] = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    key: "administrator",
    name: "管理员",
    permissions: ALL_PERMISSIONS,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    key: "sales",
    name: "营业 / 售前",
    permissions: [
      "customer.read",
      "po.read",
      "po.write",
      "import.read",
      "import.write",
      "progress.read",
      "progress.write",
      "document.generate",
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    key: "front_finishing",
    name: "前整",
    permissions: [
      "customer.read",
      "po.read",
      "progress.read",
      "progress.write",
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    key: "back_finishing",
    name: "后整",
    permissions: [
      "customer.read",
      "po.read",
      "progress.read",
      "progress.write",
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000005",
    key: "production",
    name: "生产",
    permissions: [
      "customer.read",
      "po.read",
      "progress.read",
      "progress.write",
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000010",
    key: "miniapp_administrator",
    name: "微信小程序管理员",
    permissions: [
      "miniapp.identity.manage",
      "customer.read",
      "po.read",
      "progress.read",
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000006",
    key: "viewer",
    name: "只读",
    permissions: ["customer.read", "po.read", "progress.read"],
  },
  {
    id: "00000000-0000-4000-8000-000000000007",
    key: "yarn_warehouse",
    name: "毛仓",
    permissions: [
      "customer.read",
      "po.read",
      "progress.read",
      "progress.write",
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000008",
    key: "accessories",
    name: "辅料",
    permissions: [
      "customer.read",
      "po.read",
      "progress.read",
      "progress.write",
    ],
  },
  {
    id: "00000000-0000-4000-8000-000000000009",
    key: "shipping",
    name: "船务",
    permissions: [
      "customer.read",
      "po.read",
      "progress.read",
      "progress.write",
    ],
  },
] as const;

export async function seedRoleMatrix(database: Database): Promise<void> {
  await database.transaction(async (transaction) => {
    for (const role of ROLE_MATRIX) {
      const [persistedRole] = await transaction
        .insert(schema.roles)
        .values({ id: role.id, key: role.key, name: role.name })
        .onConflictDoUpdate({
          target: schema.roles.key,
          set: { name: role.name },
        })
        .returning({ id: schema.roles.id });
      if (!persistedRole) {
        throw new Error(`Failed to synchronize role: ${role.key}`);
      }
      await transaction
        .delete(schema.rolePermissions)
        .where(eq(schema.rolePermissions.roleId, persistedRole.id));
      await transaction.insert(schema.rolePermissions).values(
        role.permissions.map((permission) => ({
          roleId: persistedRole.id,
          permission,
        })),
      );
    }
  });
}
