import type { FastifyInstance } from "fastify";

export function registerRequestContext(app: FastifyInstance): void {
  app.addHook("onSend", async (request, reply) => {
    void reply.header("x-request-id", request.id);
  });
}
