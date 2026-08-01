import type { Database } from "../client.js";
import { customers } from "../schema/customers.js";

export const CUSTOMER_SEEDS = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    code: "WALLIS",
    name: "Wallis",
    aliases: ["wallis"],
    defaultCurrency: "GBP",
    parserKey: "arcadia-po-pdf",
  },
  {
    id: "10000000-0000-4000-8000-000000000002",
    code: "BURTON",
    name: "Burton",
    aliases: ["burton"],
    defaultCurrency: "GBP",
    parserKey: "arcadia-po-pdf",
  },
  {
    id: "10000000-0000-4000-8000-000000000003",
    code: "DEBENHAMS",
    name: "Debenhams",
    aliases: ["debenhams"],
    defaultCurrency: "GBP",
    parserKey: "arcadia-po-pdf",
  },
  {
    id: "10000000-0000-4000-8000-000000000004",
    code: "JADED_LONDON",
    name: "Jaded London",
    aliases: ["jaded london", "jaded londo"],
    defaultCurrency: "GBP",
    parserKey: "jaded-london-po-pdf",
  },
  {
    id: "10000000-0000-4000-8000-000000000005",
    code: "URBAN_OUTFITTERS",
    name: "Urban Outfitters",
    aliases: ["urban outfitters", "ur"],
    defaultCurrency: "USD",
    parserKey: "urban-outfitters-po-pdf",
  },
  {
    id: "10000000-0000-4000-8000-000000000006",
    code: "NEXT_UK",
    name: "NEXT UK",
    aliases: ["next", "next uk"],
    defaultCurrency: "GBP",
    parserKey: "next-po-xlsx",
  },
] as const;

export async function seedCustomers(database: Database): Promise<void> {
  for (const customer of CUSTOMER_SEEDS) {
    await database
      .insert(customers)
      .values({ ...customer, aliases: [...customer.aliases] })
      .onConflictDoUpdate({
        target: customers.code,
        set: {
          name: customer.name,
          aliases: [...customer.aliases],
          defaultCurrency: customer.defaultCurrency,
          parserKey: customer.parserKey,
          updatedAt: new Date(),
        },
      });
  }
}
