import { z } from "zod";

export const customerSchema = z.object({
  id: z.uuid(),
  code: z.string().trim().min(1).max(30),
  name: z.string().trim().min(1).max(120),
  aliases: z.array(z.string()),
  defaultCurrency: z.string().length(3).nullable(),
  active: z.boolean(),
});

export type Customer = z.infer<typeof customerSchema>;
