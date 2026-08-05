import { z } from "zod";

const currencySchema = z
  .string()
  .trim()
  .length(3)
  .transform((value) => value.toUpperCase());

export const customerSchema = z.object({
  id: z.uuid(),
  code: z.string().trim().min(1).max(30),
  name: z.string().trim().min(1).max(120),
  aliases: z.array(z.string()),
  defaultCurrency: currencySchema.nullable(),
  active: z.boolean(),
  version: z.number().int().positive(),
});

export const updateCustomerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  aliases: z
    .array(z.string().trim().min(1).max(120))
    .max(30)
    .transform((values) => [...new Set(values)]),
  defaultCurrency: currencySchema.nullable(),
  active: z.boolean(),
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(2).max(500),
});

export type Customer = z.infer<typeof customerSchema>;
export type UpdateCustomer = z.infer<typeof updateCustomerSchema>;
