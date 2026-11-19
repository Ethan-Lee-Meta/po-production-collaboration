import { hasGlobalProgressScope } from "@po-flow/contracts";
import type { OverviewRepository } from "@po-flow/database";
import type { FastifyInstance, FastifyRequest } from "fastify";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface OverviewRoutesOptions {
  guards: AuthGuards;
  repository: OverviewRepository;
}

function overviewActor(request: FastifyRequest) {
  const user = request.authContext?.user;
  if (!user) {
    throw new ApplicationError({
      code: "UNAUTHORIZED",
      message: "登录已失效，请重新登录。",
      statusCode: 401,
    });
  }
  return {
    roleKeys: user.roles,
    canViewAll: hasGlobalProgressScope(user.roles),
  };
}

export async function overviewRoutes(
  app: FastifyInstance,
  options: OverviewRoutesOptions,
): Promise<void> {
  app.get(
    "/",
    {
      preHandler: [
        options.guards.authenticate,
        options.guards.requirePermission("po.read"),
        options.guards.requirePermission("progress.read"),
      ],
    },
    async (request) => {
      const actor = overviewActor(request);
      return options.repository.summary({
        includeAllTasks: actor.canViewAll,
        roleKeys: actor.roleKeys,
      });
    },
  );
}
