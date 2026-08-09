import { readMaintenanceStateIfPresent } from "@po-flow/operations";
import type { FastifyInstance, FastifyRequest } from "fastify";

import { ApplicationError } from "./error-handler.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const LOGOUT_PATH = "/api/v1/auth/logout";

export interface MaintenanceModeOptions {
  controlRoot: string;
  environment: string;
  instanceId: string;
}

interface MaintenanceSnapshot {
  active: boolean;
  activeMutations: number;
  operationId?: string;
  state: "inactive" | "invalid" | "read-only";
}

class MaintenanceModeError extends ApplicationError {
  constructor() {
    super({
      code: "MAINTENANCE_MODE",
      message: "The system is temporarily read-only for verified maintenance.",
      statusCode: 503,
    });
    this.name = "Maintenance mode";
  }
}

export class MaintenanceModeController {
  private activeMutations = 0;
  private readonly trackedRequests = new WeakSet<FastifyRequest>();

  constructor(private readonly options: MaintenanceModeOptions) {}

  private async readState(): Promise<
    | { operationId: string; state: "read-only" }
    | { state: "inactive" | "invalid" }
  > {
    try {
      const marker = await readMaintenanceStateIfPresent(
        this.options.controlRoot,
      );
      if (!marker) return { state: "inactive" };
      if (
        marker.environment !== this.options.environment ||
        marker.instanceId !== this.options.instanceId
      ) {
        return { state: "invalid" };
      }
      return { operationId: marker.operationId, state: "read-only" };
    } catch {
      return { state: "invalid" };
    }
  }

  async snapshot(): Promise<MaintenanceSnapshot> {
    const marker = await this.readState();
    return {
      active: marker.state !== "inactive",
      activeMutations: this.activeMutations,
      state: marker.state,
      ...(marker.state === "read-only"
        ? { operationId: marker.operationId }
        : {}),
    };
  }

  async beforeRequest(request: FastifyRequest): Promise<void> {
    const requestPath = request.url.split("?", 1)[0];
    if (SAFE_METHODS.has(request.method) || requestPath === LOGOUT_PATH) {
      return;
    }

    const marker = await this.readState();
    if (marker.state !== "inactive") {
      throw new MaintenanceModeError();
    }

    this.trackedRequests.add(request);
    this.activeMutations += 1;
  }

  afterRequest(request: FastifyRequest): void {
    if (!this.trackedRequests.delete(request)) return;
    this.activeMutations = Math.max(0, this.activeMutations - 1);
  }
}

export function registerMaintenanceMode(
  app: FastifyInstance,
  options: MaintenanceModeOptions,
): MaintenanceModeController {
  const controller = new MaintenanceModeController(options);

  app.addHook("onRequest", async (request) =>
    controller.beforeRequest(request),
  );
  app.addHook("onResponse", async (request) => {
    controller.afterRequest(request);
  });
  app.addHook("onRequestAbort", async (request) => {
    controller.afterRequest(request);
  });

  app.get("/api/v1/health/maintenance", async () => controller.snapshot());

  return controller;
}
