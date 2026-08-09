import { z } from "zod";

export const permissionSchema = z.enum([
  "system.admin",
  "customer.read",
  "po.read",
  "po.write",
  "import.read",
  "import.write",
  "progress.read",
  "progress.write",
  "document.generate",
]);

export type Permission = z.infer<typeof permissionSchema>;

export const ALL_PERMISSIONS = permissionSchema.options;

export const roleKeySchema = z.enum([
  "administrator",
  "sales",
  "yarn_warehouse",
  "front_finishing",
  "back_finishing",
  "accessories",
  "shipping",
  "production",
  "viewer",
]);

export type RoleKey = z.infer<typeof roleKeySchema>;

export const loginRequestSchema = z.object({
  username: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(128),
  rememberMe: z.boolean().default(false),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authenticatedUserSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  displayName: z.string(),
  mustChangePassword: z.boolean(),
  roles: z.array(roleKeySchema),
  permissions: z.array(permissionSchema),
});

export type AuthenticatedUser = z.infer<typeof authenticatedUserSchema>;

export const authSessionSchema = z.object({
  user: authenticatedUserSchema,
  expiresAt: z.iso.datetime(),
});

export type AuthSession = z.infer<typeof authSessionSchema>;
