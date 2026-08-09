import type {
  CustomerProfileCandidateDecision,
  CustomerProfileRole,
  TradeProfileData,
} from "@po-flow/contracts";
import {
  customerCandidateDataSchema,
  customerProfileRoleSchema,
  tradeProfileDataSchema,
} from "@po-flow/contracts";
import {
  CUSTOMER_CANDIDATE_FIELDS,
  customerCandidateDeduplicationKey,
  sanitizeCustomerCandidateData,
} from "@po-flow/domain";
import { and, desc, eq, isNull, ne } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { tradeProfiles } from "../schema/business-documents.js";
import { customerProfileCandidates } from "../schema/customer-profile-candidates.js";
import { customers } from "../schema/customers.js";
import { users } from "../schema/identity.js";
import { CustomerRepository } from "./customer-repository.js";

export class CustomerMasterCustomerNotFoundError extends Error {}
export class CustomerMasterProfileNotFoundError extends Error {}
export class CustomerMasterProfileConflictError extends Error {
  constructor(readonly currentVersion: number) {
    super("Customer profile version conflict");
  }
}
export class CustomerMasterCandidateNotFoundError extends Error {}
export class CustomerMasterCandidateConflictError extends Error {
  constructor(readonly currentVersion: number) {
    super("Customer candidate version conflict");
  }
}
export class CustomerMasterCandidateStateError extends Error {}
export class CustomerMasterCandidateScopeError extends Error {}
export class CustomerMasterCandidateIncompleteError extends Error {}
export class CustomerMasterProfileValidationError extends Error {}
export class CustomerMasterDefaultConflictError extends Error {}

export interface CustomerMasterActor {
  id: string;
  requestId: string;
  sourceClient: string;
}

export interface CustomerCandidateSource {
  customerCode?: string | null | undefined;
  customerId?: string | null | undefined;
  role: CustomerProfileRole;
  proposedData: Record<string, unknown>;
  confidence: number;
  sourceFileId?: string | null | undefined;
  sourceOriginalName?: string | null | undefined;
  parserKey?: string | null | undefined;
  parserVersion?: string | null | undefined;
  fieldSources?:
    | ReadonlyArray<{
        key: string;
        confidence: number;
        page?: number | undefined;
        sheet?: string | undefined;
        cell?: string | undefined;
        sourceText?: string | undefined;
      }>
    | undefined;
  matchEvidence?: Record<string, unknown> | undefined;
}

type DatabaseTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];

const candidateSelection = {
  id: customerProfileCandidates.id,
  customerId: customerProfileCandidates.customerId,
  customerCode: customerProfileCandidates.customerCode,
  role: customerProfileCandidates.role,
  proposedData: customerProfileCandidates.proposedData,
  deduplicationKey: customerProfileCandidates.deduplicationKey,
  confidence: customerProfileCandidates.confidence,
  status: customerProfileCandidates.status,
  sourceFileId: customerProfileCandidates.sourceFileId,
  sourceOriginalName: customerProfileCandidates.sourceOriginalName,
  parserKey: customerProfileCandidates.parserKey,
  parserVersion: customerProfileCandidates.parserVersion,
  fieldSources: customerProfileCandidates.fieldSources,
  matchEvidence: customerProfileCandidates.matchEvidence,
  targetProfileId: customerProfileCandidates.targetProfileId,
  decisionReason: customerProfileCandidates.decisionReason,
  decidedBy: customerProfileCandidates.decidedBy,
  decidedAt: customerProfileCandidates.decidedAt,
  version: customerProfileCandidates.version,
  createdAt: customerProfileCandidates.createdAt,
  updatedAt: customerProfileCandidates.updatedAt,
};

function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  return "cause" in error ? postgresErrorCode(error.cause) : undefined;
}

function hasBankData(data: TradeProfileData): boolean {
  return Boolean(
    data.bankName ||
      data.bankAccountName ||
      data.bankAccountNumber ||
      data.swiftCode,
  );
}

function customerProfileData(input: TradeProfileData): TradeProfileData {
  const parsed = tradeProfileDataSchema.parse(input);
  if (hasBankData(parsed)) throw new CustomerMasterProfileValidationError();
  return parsed;
}

function withoutBankData(input: TradeProfileData): TradeProfileData {
  return {
    ...input,
    bankName: null,
    bankAccountName: null,
    bankAccountNumber: null,
    swiftCode: null,
  };
}

function safeAuditData(data: TradeProfileData): TradeProfileData {
  return withoutBankData(data);
}

async function clearOtherDefaults(
  transaction: DatabaseTransaction,
  input: {
    actor: CustomerMasterActor;
    customerId: string;
    excludeProfileId?: string | undefined;
    reason: string;
    role: CustomerProfileRole;
  },
): Promise<void> {
  const conditions = [
    eq(tradeProfiles.customerId, input.customerId),
    eq(tradeProfiles.kind, input.role),
    eq(tradeProfiles.active, true),
    eq(tradeProfiles.isDefault, true),
  ];
  if (input.excludeProfileId) {
    conditions.push(ne(tradeProfiles.id, input.excludeProfileId));
  }
  const currentDefaults = await transaction
    .select()
    .from(tradeProfiles)
    .where(and(...conditions))
    .for("update");
  for (const current of currentDefaults) {
    const [updated] = await transaction
      .update(tradeProfiles)
      .set({
        isDefault: false,
        updatedAt: new Date(),
        updatedBy: input.actor.id,
        version: current.version + 1,
      })
      .where(eq(tradeProfiles.id, current.id))
      .returning();
    if (!updated) throw new CustomerMasterProfileNotFoundError();
    await transaction.insert(auditEvents).values({
      action: "trade_profile.default_removed",
      actorId: input.actor.id,
      customerId: input.customerId,
      entityId: current.id,
      entityType: "trade_profile",
      oldValue: {
        active: current.active,
        data: safeAuditData(current.data),
        isDefault: current.isDefault,
        kind: current.kind,
        version: current.version,
      },
      newValue: {
        active: updated.active,
        data: safeAuditData(updated.data),
        isDefault: updated.isDefault,
        kind: updated.kind,
        version: updated.version,
      },
      reason: input.reason,
      requestId: input.actor.requestId,
      sourceClient: input.actor.sourceClient,
    });
  }
}

async function requireCustomer(
  transaction: DatabaseTransaction,
  customerId: string,
) {
  const [customer] = await transaction
    .select({ code: customers.code, id: customers.id })
    .from(customers)
    .where(eq(customers.id, customerId))
    .for("update")
    .limit(1);
  if (!customer) throw new CustomerMasterCustomerNotFoundError();
  return customer;
}

function profileAuditValue(profile: typeof tradeProfiles.$inferSelect) {
  return {
    active: profile.active,
    data: safeAuditData(profile.data),
    isDefault: profile.isDefault,
    kind: profile.kind,
    version: profile.version,
  };
}

export class CustomerMasterDataRepository {
  constructor(private readonly database: Database) {}

  async workspace(customerId: string) {
    const customer = (await new CustomerRepository(this.database).list()).find(
      ({ id }) => id === customerId,
    );
    if (!customer) throw new CustomerMasterCustomerNotFoundError();
    const profiles = await this.database
      .select()
      .from(tradeProfiles)
      .where(eq(tradeProfiles.customerId, customerId))
      .orderBy(desc(tradeProfiles.isDefault), desc(tradeProfiles.updatedAt));
    const candidates = await this.database
      .select(candidateSelection)
      .from(customerProfileCandidates)
      .where(
        and(
          eq(customerProfileCandidates.customerId, customerId),
          eq(customerProfileCandidates.status, "pending"),
        ),
      )
      .orderBy(desc(customerProfileCandidates.createdAt));
    const history = await this.database
      .select({
        id: auditEvents.id,
        action: auditEvents.action,
        entityType: auditEvents.entityType,
        entityId: auditEvents.entityId,
        actorName: users.displayName,
        oldValue: auditEvents.oldValue,
        newValue: auditEvents.newValue,
        reason: auditEvents.reason,
        createdAt: auditEvents.createdAt,
      })
      .from(auditEvents)
      .leftJoin(users, eq(auditEvents.actorId, users.id))
      .where(eq(auditEvents.customerId, customerId))
      .orderBy(desc(auditEvents.createdAt))
      .limit(100);
    return {
      candidates,
      customer,
      history,
      profiles: profiles.map((profile) => ({
        ...profile,
        data: withoutBankData(profile.data),
      })),
    };
  }

  listUnassignedCandidates(limit = 100) {
    return this.database
      .select(candidateSelection)
      .from(customerProfileCandidates)
      .where(
        and(
          eq(customerProfileCandidates.status, "pending"),
          isNull(customerProfileCandidates.customerId),
        ),
      )
      .orderBy(desc(customerProfileCandidates.createdAt))
      .limit(limit);
  }

  async createProfile(
    customerId: string,
    input: {
      active: boolean;
      data: TradeProfileData;
      isDefault: boolean;
      reason: string;
      role: CustomerProfileRole;
    },
    actor: CustomerMasterActor,
  ) {
    const role = customerProfileRoleSchema.parse(input.role);
    const data = customerProfileData(input.data);
    if (input.isDefault && !input.active) {
      throw new CustomerMasterProfileValidationError();
    }
    try {
      return await this.database.transaction(async (transaction) => {
        await requireCustomer(transaction, customerId);
        if (input.isDefault) {
          await clearOtherDefaults(transaction, {
            actor,
            customerId,
            reason: input.reason,
            role,
          });
        }
        const [profile] = await transaction
          .insert(tradeProfiles)
          .values({
            active: input.active,
            createdBy: actor.id,
            customerId,
            data,
            isDefault: input.isDefault,
            kind: role,
            updatedBy: actor.id,
          })
          .returning();
        if (!profile) throw new Error("Trade profile insert returned no row");
        await transaction.insert(auditEvents).values({
          action: "trade_profile.created",
          actorId: actor.id,
          customerId,
          entityId: profile.id,
          entityType: "trade_profile",
          newValue: profileAuditValue(profile),
          reason: input.reason,
          requestId: actor.requestId,
          sourceClient: actor.sourceClient,
        });
        return profile;
      });
    } catch (error) {
      if (postgresErrorCode(error) === "23505") {
        throw new CustomerMasterDefaultConflictError();
      }
      throw error;
    }
  }

  async updateProfile(
    customerId: string,
    profileId: string,
    input: {
      active: boolean;
      data: TradeProfileData;
      expectedVersion: number;
      isDefault: boolean;
      reason: string;
    },
    actor: CustomerMasterActor,
  ) {
    const data = customerProfileData(input.data);
    if (input.isDefault && !input.active) {
      throw new CustomerMasterProfileValidationError();
    }
    try {
      return await this.database.transaction(async (transaction) => {
        await requireCustomer(transaction, customerId);
        const [current] = await transaction
          .select()
          .from(tradeProfiles)
          .where(
            and(
              eq(tradeProfiles.id, profileId),
              eq(tradeProfiles.customerId, customerId),
            ),
          )
          .for("update")
          .limit(1);
        if (!current) throw new CustomerMasterProfileNotFoundError();
        if (current.version !== input.expectedVersion) {
          throw new CustomerMasterProfileConflictError(current.version);
        }
        const role = customerProfileRoleSchema.parse(current.kind);
        if (input.isDefault) {
          await clearOtherDefaults(transaction, {
            actor,
            customerId,
            excludeProfileId: profileId,
            reason: input.reason,
            role,
          });
        }
        const [updated] = await transaction
          .update(tradeProfiles)
          .set({
            active: input.active,
            data,
            isDefault: input.isDefault,
            updatedAt: new Date(),
            updatedBy: actor.id,
            version: current.version + 1,
          })
          .where(eq(tradeProfiles.id, profileId))
          .returning();
        if (!updated) throw new CustomerMasterProfileNotFoundError();
        await transaction.insert(auditEvents).values({
          action: "trade_profile.updated",
          actorId: actor.id,
          customerId,
          entityId: profileId,
          entityType: "trade_profile",
          oldValue: profileAuditValue(current),
          newValue: profileAuditValue(updated),
          reason: input.reason,
          requestId: actor.requestId,
          sourceClient: actor.sourceClient,
        });
        return updated;
      });
    } catch (error) {
      if (postgresErrorCode(error) === "23505") {
        throw new CustomerMasterDefaultConflictError();
      }
      throw error;
    }
  }

  async recordCandidate(input: CustomerCandidateSource) {
    const role = customerProfileRoleSchema.parse(input.role);
    if (
      !Number.isFinite(input.confidence) ||
      input.confidence < 0 ||
      input.confidence > 1
    ) {
      throw new CustomerMasterProfileValidationError();
    }
    const proposedData = customerCandidateDataSchema.parse(
      sanitizeCustomerCandidateData(input.proposedData),
    );
    const allowedFields = new Set<string>(CUSTOMER_CANDIDATE_FIELDS);
    const fieldSources = (input.fieldSources ?? []).filter(({ key }) =>
      allowedFields.has(key),
    );
    const deduplicationKey = customerCandidateDeduplicationKey({
      customerCode: input.customerCode ?? null,
      customerId: input.customerId ?? null,
      data: proposedData,
      role,
    });
    const [inserted] = await this.database
      .insert(customerProfileCandidates)
      .values({
        confidence: input.confidence,
        customerCode: input.customerCode?.trim().toUpperCase() || null,
        customerId: input.customerId ?? null,
        deduplicationKey,
        fieldSources,
        matchEvidence: input.matchEvidence ?? {},
        parserKey: input.parserKey ?? null,
        parserVersion: input.parserVersion ?? null,
        proposedData,
        role,
        sourceFileId: input.sourceFileId ?? null,
        sourceOriginalName: input.sourceOriginalName ?? null,
      })
      .onConflictDoNothing()
      .returning(candidateSelection);
    if (inserted) return inserted;
    const [existing] = await this.database
      .select(candidateSelection)
      .from(customerProfileCandidates)
      .where(
        and(
          eq(customerProfileCandidates.deduplicationKey, deduplicationKey),
          eq(customerProfileCandidates.status, "pending"),
        ),
      )
      .limit(1);
    if (!existing) throw new CustomerMasterCandidateConflictError(1);
    return existing;
  }

  async decideCandidate(
    candidateId: string,
    input: CustomerProfileCandidateDecision,
    actor: CustomerMasterActor,
  ) {
    try {
      return await this.database.transaction(async (transaction) => {
        const [candidate] = await transaction
          .select()
          .from(customerProfileCandidates)
          .where(eq(customerProfileCandidates.id, candidateId))
          .for("update")
          .limit(1);
        if (!candidate) throw new CustomerMasterCandidateNotFoundError();
        if (candidate.version !== input.expectedCandidateVersion) {
          throw new CustomerMasterCandidateConflictError(candidate.version);
        }
        if (candidate.status !== "pending") {
          throw new CustomerMasterCandidateStateError();
        }
        const role = customerProfileRoleSchema.parse(candidate.role);
        const proposedData = customerCandidateDataSchema.parse(
          sanitizeCustomerCandidateData(candidate.proposedData),
        );
        if (input.action === "reject") {
          const [updatedCandidate] = await transaction
            .update(customerProfileCandidates)
            .set({
              decidedAt: new Date(),
              decidedBy: actor.id,
              decisionReason: input.reason,
              status: "rejected",
              updatedAt: new Date(),
              version: candidate.version + 1,
            })
            .where(eq(customerProfileCandidates.id, candidateId))
            .returning(candidateSelection);
          if (!updatedCandidate) {
            throw new CustomerMasterCandidateNotFoundError();
          }
          await transaction.insert(auditEvents).values({
            action: "customer_profile_candidate.rejected",
            actorId: actor.id,
            customerId: candidate.customerId,
            entityId: candidateId,
            entityType: "customer_profile_candidate",
            oldValue: { status: candidate.status, version: candidate.version },
            newValue: {
              status: updatedCandidate.status,
              version: updatedCandidate.version,
            },
            reason: input.reason,
            requestId: actor.requestId,
            sourceClient: actor.sourceClient,
          });
          return { candidate: updatedCandidate, profile: null };
        }

        const customer = await requireCustomer(transaction, input.customerId);
        if (candidate.customerId && candidate.customerId !== customer.id) {
          throw new CustomerMasterCandidateScopeError();
        }
        if (input.action === "assign") {
          const [updatedCandidate] = await transaction
            .update(customerProfileCandidates)
            .set({
              customerCode: customer.code,
              customerId: customer.id,
              updatedAt: new Date(),
              version: candidate.version + 1,
            })
            .where(eq(customerProfileCandidates.id, candidateId))
            .returning(candidateSelection);
          if (!updatedCandidate) {
            throw new CustomerMasterCandidateNotFoundError();
          }
          await transaction.insert(auditEvents).values({
            action: "customer_profile_candidate.assigned",
            actorId: actor.id,
            customerId: customer.id,
            entityId: candidateId,
            entityType: "customer_profile_candidate",
            oldValue: {
              customerId: candidate.customerId,
              version: candidate.version,
            },
            newValue: {
              customerId: customer.id,
              version: updatedCandidate.version,
            },
            reason: input.reason,
            requestId: actor.requestId,
            sourceClient: actor.sourceClient,
          });
          return { candidate: updatedCandidate, profile: null };
        }

        if (input.action === "accept") {
          const parsed = tradeProfileDataSchema.safeParse({
            ...proposedData,
            bankName: null,
            bankAccountName: null,
            bankAccountNumber: null,
            swiftCode: null,
          });
          if (!parsed.success) {
            throw new CustomerMasterCandidateIncompleteError();
          }
          if (input.isDefault) {
            await clearOtherDefaults(transaction, {
              actor,
              customerId: customer.id,
              reason: input.reason,
              role,
            });
          }
          const [profile] = await transaction
            .insert(tradeProfiles)
            .values({
              active: true,
              createdBy: actor.id,
              customerId: customer.id,
              data: parsed.data,
              isDefault: input.isDefault,
              kind: role,
              updatedBy: actor.id,
            })
            .returning();
          if (!profile) throw new Error("Trade profile insert returned no row");
          const [updatedCandidate] = await transaction
            .update(customerProfileCandidates)
            .set({
              customerCode: customer.code,
              customerId: customer.id,
              decidedAt: new Date(),
              decidedBy: actor.id,
              decisionReason: input.reason,
              status: "accepted",
              targetProfileId: profile.id,
              updatedAt: new Date(),
              version: candidate.version + 1,
            })
            .where(eq(customerProfileCandidates.id, candidateId))
            .returning(candidateSelection);
          if (!updatedCandidate) {
            throw new CustomerMasterCandidateNotFoundError();
          }
          await transaction.insert(auditEvents).values([
            {
              action: "trade_profile.created_from_candidate",
              actorId: actor.id,
              customerId: customer.id,
              entityId: profile.id,
              entityType: "trade_profile",
              newValue: profileAuditValue(profile),
              reason: input.reason,
              requestId: actor.requestId,
              sourceClient: actor.sourceClient,
            },
            {
              action: "customer_profile_candidate.accepted",
              actorId: actor.id,
              customerId: customer.id,
              entityId: candidateId,
              entityType: "customer_profile_candidate",
              newValue: {
                status: updatedCandidate.status,
                targetProfileId: profile.id,
                version: updatedCandidate.version,
              },
              oldValue: {
                status: candidate.status,
                version: candidate.version,
              },
              reason: input.reason,
              requestId: actor.requestId,
              sourceClient: actor.sourceClient,
            },
          ]);
          return { candidate: updatedCandidate, profile };
        }

        const [currentProfile] = await transaction
          .select()
          .from(tradeProfiles)
          .where(
            and(
              eq(tradeProfiles.id, input.targetProfileId),
              eq(tradeProfiles.customerId, customer.id),
            ),
          )
          .for("update")
          .limit(1);
        if (!currentProfile) throw new CustomerMasterProfileNotFoundError();
        if (currentProfile.version !== input.expectedProfileVersion) {
          throw new CustomerMasterProfileConflictError(currentProfile.version);
        }
        if (currentProfile.kind !== role || !currentProfile.active) {
          throw new CustomerMasterCandidateScopeError();
        }
        const isDefault = input.isDefault ?? currentProfile.isDefault;
        if (isDefault) {
          await clearOtherDefaults(transaction, {
            actor,
            customerId: customer.id,
            excludeProfileId: currentProfile.id,
            reason: input.reason,
            role,
          });
        }
        const definedProposedData = Object.fromEntries(
          Object.entries(proposedData).filter(
            ([, value]) => value !== undefined,
          ),
        );
        const data = tradeProfileDataSchema.parse({
          ...currentProfile.data,
          ...definedProposedData,
          bankName: null,
          bankAccountName: null,
          bankAccountNumber: null,
          swiftCode: null,
        });
        const [profile] = await transaction
          .update(tradeProfiles)
          .set({
            data,
            isDefault,
            updatedAt: new Date(),
            updatedBy: actor.id,
            version: currentProfile.version + 1,
          })
          .where(eq(tradeProfiles.id, currentProfile.id))
          .returning();
        if (!profile) throw new CustomerMasterProfileNotFoundError();
        const [updatedCandidate] = await transaction
          .update(customerProfileCandidates)
          .set({
            customerCode: customer.code,
            customerId: customer.id,
            decidedAt: new Date(),
            decidedBy: actor.id,
            decisionReason: input.reason,
            status: "merged",
            targetProfileId: profile.id,
            updatedAt: new Date(),
            version: candidate.version + 1,
          })
          .where(eq(customerProfileCandidates.id, candidateId))
          .returning(candidateSelection);
        if (!updatedCandidate) {
          throw new CustomerMasterCandidateNotFoundError();
        }
        await transaction.insert(auditEvents).values([
          {
            action: "trade_profile.merged_from_candidate",
            actorId: actor.id,
            customerId: customer.id,
            entityId: profile.id,
            entityType: "trade_profile",
            newValue: profileAuditValue(profile),
            oldValue: profileAuditValue(currentProfile),
            reason: input.reason,
            requestId: actor.requestId,
            sourceClient: actor.sourceClient,
          },
          {
            action: "customer_profile_candidate.merged",
            actorId: actor.id,
            customerId: customer.id,
            entityId: candidateId,
            entityType: "customer_profile_candidate",
            newValue: {
              status: updatedCandidate.status,
              targetProfileId: profile.id,
              version: updatedCandidate.version,
            },
            oldValue: { status: candidate.status, version: candidate.version },
            reason: input.reason,
            requestId: actor.requestId,
            sourceClient: actor.sourceClient,
          },
        ]);
        return { candidate: updatedCandidate, profile };
      });
    } catch (error) {
      if (postgresErrorCode(error) === "23505") {
        throw new CustomerMasterDefaultConflictError();
      }
      throw error;
    }
  }
}
