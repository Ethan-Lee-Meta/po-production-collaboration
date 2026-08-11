import { z } from "zod";

export const permissionSchema = z.enum([
  "system.admin",
  "miniapp.identity.manage",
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
  "miniapp_administrator",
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

export const passwordSchema = z
  .string()
  .min(12)
  .max(128)
  .regex(/[A-Za-z]/, "Password must contain a letter")
  .regex(/[0-9]/, "Password must contain a number");

export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

export const administratorConfirmationSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  reason: z.string().trim().min(2).max(500),
});

export const accountUserSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  displayName: z.string(),
  state: z.enum(["active", "disabled"]),
  mustChangePassword: z.boolean(),
  passwordChangedAt: z.iso.datetime().nullable(),
  roles: z.array(roleKeySchema),
  activeSessionCount: z.number().int().nonnegative(),
});

export type AccountUser = z.infer<typeof accountUserSchema>;
