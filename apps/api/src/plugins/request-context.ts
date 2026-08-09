import type { FastifyInstance } from "fastify";

export function registerRequestContext(app: FastifyInstance): void {
  app.addHook("onSend", async (request, reply) => {
    void reply
      .header("cache-control", "private, no-store")
      .header("referrer-policy", "no-referrer")
      .header("x-content-type-options", "nosniff")
      .header("x-frame-options", "DENY")
      .header("x-request-id", request.id);
  });
}
