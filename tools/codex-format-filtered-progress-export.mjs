import { readFile, writeFile } from "node:fs/promises";

async function replaceOrThrow(path, before, after) {
  const source = await readFile(path, "utf8");
  if (!source.includes(before)) {
    throw new Error(`Expected format block was not found in ${path}`);
  }
  await writeFile(path, source.replace(before, after), "utf8");
}

await replaceOrThrow(
  "apps/api/src/progress-export.integration.test.ts",
  `    storageRoot = await mkdtemp(path.join(tmpdir(), "po-flow-progress-export-"));`,
  `    storageRoot = await mkdtemp(
      path.join(tmpdir(), "po-flow-progress-export-"),
    );`,
);

await replaceOrThrow(
  "apps/api/src/progress-export.integration.test.ts",
  `    const matchingId = await createAndActivate(
      "MATCH-PO-100",
      "2026-09-01",
    );`,
  `    const matchingId = await createAndActivate("MATCH-PO-100", "2026-09-01");`,
);

await replaceOrThrow(
  "apps/api/src/routes/documents.ts",
  `  app.post(
    "/progress",
    { preHandler: writeGuards },
    async (request, reply) => {
      try {
        const input = parse(
          createFilteredProgressGenerationSchema,
          request.body,
        );`,
  `  app.post("/progress", { preHandler: writeGuards }, async (request, reply) => {
    try {
      const input = parse(createFilteredProgressGenerationSchema, request.body);`,
);

await replaceOrThrow(
  "apps/api/src/routes/documents.ts",
  `        const user = authenticatedUser(request);
        const filters = { ...input.filters, limit: 1 };
        const purchaseOrderIds = user.roles.includes("administrator")
          ? await options.taskPaginationRepository.listAllPurchaseOrderIds(
              filters,
            )
          : await options.taskPaginationRepository.listPurchaseOrderIdsForUser(
              user.id,
              filters,
            );
        if (purchaseOrderIds.length === 0) {
          throw applicationError(
            "DOCUMENT_SELECTION_INVALID",
            "当前筛选条件没有可导出的 PO。",
            400,
          );
        }
        const batch = await options.repository.createGenerationBatch(
          {
            filters: {
              ...input.filters,
              selectionMode: "server_filters",
              taskScope: user.roles.includes("administrator") ? "all" : "mine",
            },
            purchaseOrderIds,
            templateKey: input.templateKey,
          },
          actor(request),
        );
        if (!batch) throw new Error("Generation batch could not be loaded");
        return reply.code(202).send(publicBatch(batch));
      } catch (error) {
        mapGenerationError(error);
      }
    },
  );`,
  `      const user = authenticatedUser(request);
      const filters = { ...input.filters, limit: 1 };
      const purchaseOrderIds = user.roles.includes("administrator")
        ? await options.taskPaginationRepository.listAllPurchaseOrderIds(
            filters,
          )
        : await options.taskPaginationRepository.listPurchaseOrderIdsForUser(
            user.id,
            filters,
          );
      if (purchaseOrderIds.length === 0) {
        throw applicationError(
          "DOCUMENT_SELECTION_INVALID",
          "当前筛选条件没有可导出的 PO。",
          400,
        );
      }
      const batch = await options.repository.createGenerationBatch(
        {
          filters: {
            ...input.filters,
            selectionMode: "server_filters",
            taskScope: user.roles.includes("administrator") ? "all" : "mine",
          },
          purchaseOrderIds,
          templateKey: input.templateKey,
        },
        actor(request),
      );
      if (!batch) throw new Error("Generation batch could not be loaded");
      return reply.code(202).send(publicBatch(batch));
    } catch (error) {
      mapGenerationError(error);
    }
  });`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `function progressFiltersFromForm(
  form: HTMLFormElement,
): ProgressExportFilters {`,
  `function progressFiltersFromForm(form: HTMLFormElement): ProgressExportFilters {`,
);

await replaceOrThrow(
  "packages/contracts/src/documents.ts",
  `export type ProgressExportFilters = z.infer<
  typeof progressExportFiltersSchema
>;`,
  `export type ProgressExportFilters = z.infer<typeof progressExportFiltersSchema>;`,
);
