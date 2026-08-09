import { sql } from "drizzle-orm";

import type { Database } from "../client.js";

export class TestPurchaseOrderNotFoundError extends Error {}
export class FormalPurchaseOrderDeletionError extends Error {}
export class TestPurchaseOrderDeletionConflictError extends Error {}
export class TestPurchaseOrderConfirmationError extends Error {}
export class SharedTestPurchaseOrderResourceError extends Error {}

export interface TestPurchaseOrderDeletionActor {
  id: string;
  requestId: string;
  sourceClient: string;
}

export interface TestPurchaseOrderDeletionPlan {
  id: string;
  customerId: string;
  poNumber: string;
  batchNumber: string;
  rowVersion: number;
  sourceFileIds: string[];
  styleImageIds: string[];
  generationBatchIds: string[];
  storageKeys: string[];
}

interface PurchaseOrderRow extends Record<string, unknown> {
  id: string;
  customerId: string;
  poNumber: string;
  batchNumber: string;
  rowVersion: number;
  extraData: unknown;
}

interface ResourceRow extends Record<string, unknown> {
  id: string;
  storageKey: string;
}

interface IdRow extends Record<string, unknown> {
  id: string;
}

export function isTestPurchaseOrderExtraData(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const extraData = value as Record<string, unknown>;
  return extraData.isTest === true || extraData.localWorkflowDemo === true;
}

function validateIdentity(
  record: PurchaseOrderRow | undefined,
  input: {
    expectedRowVersion: number;
    confirmationPoNumber: string;
  },
): asserts record is PurchaseOrderRow {
  if (!record) {
    throw new TestPurchaseOrderNotFoundError();
  }
  if (!isTestPurchaseOrderExtraData(record.extraData)) {
    throw new FormalPurchaseOrderDeletionError();
  }
  if (record.poNumber !== input.confirmationPoNumber.trim()) {
    throw new TestPurchaseOrderConfirmationError();
  }
  if (record.rowVersion !== input.expectedRowVersion) {
    throw new TestPurchaseOrderDeletionConflictError();
  }
}

export class TestPurchaseOrderDeletionRepository {
  constructor(private readonly database: Database) {}

  private async identity(id: string): Promise<PurchaseOrderRow | undefined> {
    const rows = await this.database.execute<PurchaseOrderRow>(sql`
      select
        id,
        customer_id as "customerId",
        po_number as "poNumber",
        batch_number as "batchNumber",
        row_version as "rowVersion",
        extra_data as "extraData"
      from purchase_orders
      where id = ${id}
      limit 1
    `);
    return rows[0];
  }

  async prepare(
    id: string,
    input: {
      expectedRowVersion: number;
      confirmationPoNumber: string;
    },
  ): Promise<TestPurchaseOrderDeletionPlan> {
    const record = await this.identity(id);
    validateIdentity(record, input);

    const sourceFiles = await this.database.execute<ResourceRow>(sql`
      select distinct sf.id, sf.storage_key as "storageKey"
      from source_files sf
      where sf.purchase_order_id = ${id}
         or exists (
           select 1
           from purchase_order_versions pov
           where pov.source_file_id = sf.id
             and pov.purchase_order_id = ${id}
         )
         or exists (
           select 1
           from comments c
           where c.source_file_id = sf.id
             and c.purchase_order_id = ${id}
         )
    `);

    for (const sourceFile of sourceFiles) {
      const shared = await this.database.execute<IdRow>(sql`
        select purchase_order_id as id
        from purchase_order_versions
        where source_file_id = ${sourceFile.id}
          and purchase_order_id <> ${id}
        union all
        select purchase_order_id as id
        from comments
        where source_file_id = ${sourceFile.id}
          and purchase_order_id <> ${id}
        limit 1
      `);
      if (shared.length > 0) {
        throw new SharedTestPurchaseOrderResourceError();
      }
    }

    const generationBatches = await this.database.execute<IdRow>(sql`
      select distinct generation_batch_id as id
      from generation_purchase_orders
      where purchase_order_id = ${id}
    `);

    const styleImages = await this.database.execute<ResourceRow>(sql`
      select id, storage_key as "storageKey"
      from style_images
      where purchase_order_id = ${id}
    `);

    const storageKeys = new Set(
      sourceFiles.map(({ storageKey }) => storageKey),
    );
    for (const styleImage of styleImages) {
      const shared = await this.database.execute<IdRow>(sql`
        select purchase_order_id as id
        from style_images
        where storage_key = ${styleImage.storageKey}
          and purchase_order_id <> ${id}
        union all
        select sf.id
        from source_files sf
        where exists (
          select 1
          from jsonb_array_elements(
            case
              when jsonb_typeof(sf.metadata -> 'styleImages') = 'array'
                then sf.metadata -> 'styleImages'
              else '[]'::jsonb
            end
          ) as candidate
          where candidate ->> 'storageKey' = ${styleImage.storageKey}
        )
        limit 1
      `);
      if (shared.length === 0) {
        storageKeys.add(styleImage.storageKey);
      }
    }
    for (const batch of generationBatches) {
      const shared = await this.database.execute<IdRow>(sql`
        select purchase_order_id as id
        from generation_purchase_orders
        where generation_batch_id = ${batch.id}
          and purchase_order_id <> ${id}
        union all
        select purchase_order_id as id
        from comments
        where generation_batch_id = ${batch.id}
          and purchase_order_id <> ${id}
        limit 1
      `);
      if (shared.length > 0) {
        throw new SharedTestPurchaseOrderResourceError();
      }
      const generated = await this.database.execute<{ storageKey: string }>(sql`
        select storage_key as "storageKey"
        from generated_files
        where generation_batch_id = ${batch.id}
        union all
        select storage_key as "storageKey"
        from comment_import_batches
        where generation_batch_id = ${batch.id}
      `);
      for (const file of generated) storageKeys.add(file.storageKey);
    }

    return {
      id: record.id,
      customerId: record.customerId,
      poNumber: record.poNumber,
      batchNumber: record.batchNumber,
      rowVersion: record.rowVersion,
      sourceFileIds: sourceFiles.map(({ id: sourceFileId }) => sourceFileId),
      styleImageIds: styleImages.map(({ id: styleImageId }) => styleImageId),
      generationBatchIds: generationBatches.map(({ id: batchId }) => batchId),
      storageKeys: [...storageKeys],
    };
  }

  async deletePrepared(
    plan: TestPurchaseOrderDeletionPlan,
    input: {
      expectedRowVersion: number;
      confirmationPoNumber: string;
      reason: string;
    },
    actor: TestPurchaseOrderDeletionActor,
  ): Promise<{ deleted: true; deletedFileCount: number; poNumber: string }> {
    await this.database.transaction(async (transaction) => {
      const rows = await transaction.execute<PurchaseOrderRow>(sql`
        select
          id,
          customer_id as "customerId",
          po_number as "poNumber",
          batch_number as "batchNumber",
          row_version as "rowVersion",
          extra_data as "extraData"
        from purchase_orders
        where id = ${plan.id}
        for update
      `);
      const current = rows[0];
      validateIdentity(current, input);
      if (
        current.customerId !== plan.customerId ||
        current.poNumber !== plan.poNumber ||
        current.batchNumber !== plan.batchNumber
      ) {
        throw new TestPurchaseOrderDeletionConflictError();
      }

      await transaction.execute(
        sql`delete from status_events where purchase_order_id = ${plan.id}`,
      );
      if (plan.styleImageIds.length > 0) {
        await transaction.execute(sql`
          delete from style_images
          where purchase_order_id = ${plan.id}
            and id in (${sql.join(
              plan.styleImageIds.map((styleImageId) => sql`${styleImageId}`),
              sql`, `,
            )})
        `);
      }
      const remainingStyleImages = await transaction.execute<IdRow>(sql`
        select id
        from style_images
        where purchase_order_id = ${plan.id}
        limit 1
      `);
      if (remainingStyleImages.length > 0) {
        throw new TestPurchaseOrderDeletionConflictError();
      }
      await transaction.execute(
        sql`delete from status_values where purchase_order_id = ${plan.id}`,
      );
      await transaction.execute(
        sql`delete from special_process_decisions where purchase_order_id = ${plan.id}`,
      );
      await transaction.execute(
        sql`delete from purchase_order_stage_tasks where purchase_order_id = ${plan.id}`,
      );
      await transaction.execute(
        sql`delete from purchase_order_workflow_snapshots where purchase_order_id = ${plan.id}`,
      );
      await transaction.execute(
        sql`delete from purchase_order_document_data where purchase_order_id = ${plan.id}`,
      );
      await transaction.execute(
        sql`delete from comments where purchase_order_id = ${plan.id}`,
      );

      for (const batchId of plan.generationBatchIds) {
        await transaction.execute(
          sql`delete from audit_events where entity_id = ${batchId} and entity_type in ('generation_batch', 'document_generation')`,
        );
        await transaction.execute(
          sql`delete from generation_purchase_orders where generation_batch_id = ${batchId}`,
        );
        await transaction.execute(
          sql`delete from generated_files where generation_batch_id = ${batchId}`,
        );
        await transaction.execute(
          sql`delete from comment_import_batches where generation_batch_id = ${batchId}`,
        );
        await transaction.execute(
          sql`delete from jobs where payload ->> 'generationBatchId' = ${batchId}`,
        );
        await transaction.execute(
          sql`delete from generation_batches where id = ${batchId}`,
        );
      }

      await transaction.execute(
        sql`delete from audit_events where purchase_order_id = ${plan.id}`,
      );
      await transaction.execute(
        sql`delete from purchase_order_versions where purchase_order_id = ${plan.id}`,
      );

      for (const sourceFileId of plan.sourceFileIds) {
        await transaction.execute(
          sql`delete from audit_events where entity_id = ${sourceFileId} and entity_type = 'source_file'`,
        );
        await transaction.execute(
          sql`delete from jobs where payload ->> 'sourceFileId' = ${sourceFileId}`,
        );
        await transaction.execute(
          sql`delete from source_files where id = ${sourceFileId}`,
        );
      }

      const deleted = await transaction.execute<IdRow>(sql`
        delete from purchase_orders
        where id = ${plan.id}
        returning id
      `);
      if (deleted.length !== 1) {
        throw new TestPurchaseOrderDeletionConflictError();
      }

      const deletionResult = {
        result: "deleted",
        poNumber: plan.poNumber,
        batchNumber: plan.batchNumber,
        deletedFileCount: plan.storageKeys.length,
        deletedSourceFileCount: plan.sourceFileIds.length,
        deletedGenerationBatchCount: plan.generationBatchIds.length,
        deletedStyleImageCount: plan.styleImageIds.length,
      };
      await transaction.execute(sql`
        insert into audit_events (
          customer_id,
          purchase_order_id,
          actor_id,
          action,
          entity_type,
          entity_id,
          new_value,
          reason,
          request_id,
          source_client
        ) values (
          ${plan.customerId},
          null,
          ${actor.id},
          'test_purchase_order.deleted',
          'test_purchase_order_deletion',
          ${plan.id},
          ${JSON.stringify(deletionResult)}::jsonb,
          ${input.reason},
          ${actor.requestId},
          ${actor.sourceClient}
        )
      `);
    });

    return {
      deleted: true,
      deletedFileCount: plan.storageKeys.length,
      poNumber: plan.poNumber,
    };
  }

  async recordFailure(
    id: string,
    actor: TestPurchaseOrderDeletionActor,
    reason: string,
    result: string,
  ): Promise<void> {
    const current = await this.identity(id);
    await this.database.execute(sql`
      insert into audit_events (
        customer_id,
        purchase_order_id,
        actor_id,
        action,
        entity_type,
        entity_id,
        new_value,
        reason,
        request_id,
        source_client
      ) values (
        ${current?.customerId ?? null},
        null,
        ${actor.id},
        'test_purchase_order.delete_failed',
        'test_purchase_order_deletion',
        ${id},
        ${JSON.stringify({
          result,
          poNumber: current?.poNumber ?? null,
          batchNumber: current?.batchNumber ?? null,
        })}::jsonb,
        ${reason},
        ${actor.requestId},
        ${actor.sourceClient}
      )
    `);
  }
}
