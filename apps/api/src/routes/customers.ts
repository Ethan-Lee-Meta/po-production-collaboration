import type { CustomerRepository } from "@po-flow/database";
import type { FastifyInstance } from "fastify";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface CustomerRoutesOptions {
  guards: AuthGuards;
  repository: CustomerRepository;
}

export async function customerRoutes(
  app: FastifyInstance,
  options: CustomerRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("customer.read"),
  ];

  app.get("/", { preHandler: readGuards }, async () => ({
    items: await options.repository.list(),
  }));

  app.get<{ Params: { id: string } }>(
    "/:id",
    {
      preHandler: readGuards,
      schema: {
        params: {
          type: "object",
          additionalProperties: false,
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request) => {
      const customer = await options.repository.findById(request.params.id);
      if (!customer) {
        throw new ApplicationError({
          code: "NOT_FOUND",
          message: "客户不存在。",
          statusCode: 404,
        });
      }
      return customer;
    },
  );
}
