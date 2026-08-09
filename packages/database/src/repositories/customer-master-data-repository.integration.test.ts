import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import {
  auditEvents,
  customerProfileCandidates,
  customers,
  tradeProfiles,
  users,
} from "../schema/index.js";
import {
  CustomerMasterCandidateIncompleteError,
  CustomerMasterDataRepository,
  CustomerMasterProfileValidationError,
} from "./customer-master-data-repository.js";
import { CustomerRepository } from "./customer-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("CustomerMasterDataRepository", () => {
  let connection: DatabaseConnection;
  let repository: CustomerMasterDataRepository;
  let actorId: string;
  let customerId: string;
  let otherCustomerId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    repository = new CustomerMasterDataRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "customers" CASCADE',
    );
    const [actor] = await connection.db
      .insert(users)
      .values({
        displayName: "Local Administrator",
        passwordHash: "test-only",
        username: "admin",
      })
      .returning({ id: users.id });
    const customerRows = await connection.db
      .insert(customers)
      .values([
        { code: "BURTON", defaultCurrency: "GBP", name: "Burton" },
        { code: "NEXT_UK", defaultCurrency: "GBP", name: "NEXT UK" },
      ])
      .returning({ code: customers.code, id: customers.id });
    if (!actor || customerRows.length !== 2) {
      throw new Error("Expected customer master fixtures");
    }
    actorId = actor.id;
    customerId = customerRows.find(({ code }) => code === "BURTON")?.id ?? "";
    otherCustomerId =
      customerRows.find(({ code }) => code === "NEXT_UK")?.id ?? "";
  });

  afterAll(async () => {
    await connection.close();
  });

  function actor() {
    return {
      id: actorId,
      requestId: "customer-master-test",
      sourceClient: "test",
    };
  }

  function profileData(overrides: Record<string, unknown> = {}) {
    return {
      legalName: "Boohoo.com UK Limited",
      address: "49-51 Dale Street\nManchester",
      countryCode: "GB",
      contactName: null,
      contactEmail: null,
      contactPhone: null,
      registrationNumber: null,
      taxNumber: "GB185487461",
      defaultCurrency: "GBP",
      defaultIncoterm: "FOB",
      defaultPaymentTerms: "75 days from invoice date",
      bankName: null,
      bankAccountName: null,
      bankAccountNumber: null,
      swiftCode: null,
      ...overrides,
    };
  }

  it("returns complete customer summaries and auditable workspace profiles", async () => {
    await repository.createProfile(
      customerId,
      {
        active: true,
        data: profileData(),
        isDefault: true,
        reason: "建立默认开票方",
        role: "customer",
      },
      actor(),
    );
    await repository.createProfile(
      customerId,
      {
        active: true,
        data: profileData({
          legalName: "Boohoo Distribution Centre",
          address: "Burnley Distribution Centre",
        }),
        isDefault: true,
        reason: "建立默认收货方",
        role: "consignee",
      },
      actor(),
    );

    const summaries = await new CustomerRepository(connection.db).list();
    expect(summaries.find(({ id }) => id === customerId)).toMatchObject({
      completeness: { missing: [], score: 100 },
      pendingCandidateCount: 0,
      profileCount: 2,
    });
    const workspace = await repository.workspace(customerId);
    expect(workspace.profiles).toHaveLength(2);
    expect(workspace.history.map(({ action }) => action)).toEqual([
      "trade_profile.created",
      "trade_profile.created",
    ]);
  });

  it("switches one default transactionally and rejects stale updates", async () => {
    const first = await repository.createProfile(
      customerId,
      {
        active: true,
        data: profileData(),
        isDefault: true,
        reason: "建立首个地址",
        role: "customer",
      },
      actor(),
    );
    const second = await repository.createProfile(
      customerId,
      {
        active: true,
        data: profileData({ address: "New billing address" }),
        isDefault: false,
        reason: "增加备用地址",
        role: "customer",
      },
      actor(),
    );
    await repository.updateProfile(
      customerId,
      second.id,
      {
        active: true,
        data: second.data,
        expectedVersion: 1,
        isDefault: true,
        reason: "切换默认开票地址",
      },
      actor(),
    );

    const profiles = await connection.db
      .select({
        id: tradeProfiles.id,
        isDefault: tradeProfiles.isDefault,
        version: tradeProfiles.version,
      })
      .from(tradeProfiles)
      .where(eq(tradeProfiles.customerId, customerId));
    expect(profiles).toEqual(
      expect.arrayContaining([
        { id: first.id, isDefault: false, version: 2 },
        { id: second.id, isDefault: true, version: 2 },
      ]),
    );
    await expect(
      repository.updateProfile(
        customerId,
        first.id,
        {
          active: true,
          data: first.data,
          expectedVersion: 1,
          isDefault: false,
          reason: "使用过期版本更新",
        },
        actor(),
      ),
    ).rejects.toMatchObject({
      currentVersion: 2,
    });
  });

  it("never accepts customer profile bank fields", async () => {
    await expect(
      repository.createProfile(
        customerId,
        {
          active: true,
          data: profileData({ bankAccountNumber: "not-customer-data" }),
          isDefault: false,
          reason: "错误地混入银行信息",
          role: "customer",
        },
        actor(),
      ),
    ).rejects.toBeInstanceOf(CustomerMasterProfileValidationError);
  });

  it("deduplicates, assigns, accepts, merges, and rejects candidates", async () => {
    const candidate = await repository.recordCandidate({
      confidence: 0.96,
      customerCode: "BURTON",
      fieldSources: [
        { confidence: 0.96, key: "legalName", sourceText: "Buyer Ltd" },
        { confidence: 0.96, key: "bankAccountNumber", sourceText: "secret" },
      ],
      proposedData: {
        address: "1 Buyer Street",
        bankAccountNumber: "secret",
        countryCode: "GB",
        legalName: "Buyer Ltd",
      },
      role: "customer",
    });
    const duplicate = await repository.recordCandidate({
      confidence: 0.96,
      customerCode: "burton",
      proposedData: {
        address: " 1 Buyer   Street ",
        countryCode: "gb",
        legalName: "BUYER LTD",
      },
      role: "customer",
    });
    expect(duplicate.id).toBe(candidate.id);
    expect(candidate.proposedData).not.toHaveProperty("bankAccountNumber");
    expect(candidate.fieldSources).toHaveLength(1);
    expect(await repository.listUnassignedCandidates()).toHaveLength(1);

    const assigned = await repository.decideCandidate(
      candidate.id,
      {
        action: "assign",
        customerId,
        expectedCandidateVersion: 1,
        reason: "确认归属 Burton",
      },
      actor(),
    );
    expect(assigned.candidate).toMatchObject({ customerId, version: 2 });
    const accepted = await repository.decideCandidate(
      candidate.id,
      {
        action: "accept",
        customerId,
        expectedCandidateVersion: 2,
        isDefault: true,
        reason: "确认建立开票主体",
      },
      actor(),
    );
    expect(accepted.candidate.status).toBe("accepted");
    expect(accepted.profile).toMatchObject({
      isDefault: true,
      kind: "customer",
    });

    const mergeCandidate = await repository.recordCandidate({
      confidence: 0.9,
      customerId,
      proposedData: { address: "Updated Buyer Street" },
      role: "customer",
    });
    const merged = await repository.decideCandidate(
      mergeCandidate.id,
      {
        action: "merge",
        customerId,
        expectedCandidateVersion: 1,
        expectedProfileVersion: accepted.profile?.version ?? 0,
        reason: "核实并合并新地址",
        targetProfileId: accepted.profile?.id ?? "",
      },
      actor(),
    );
    expect(merged.profile?.data.address).toBe("Updated Buyer Street");
    expect(merged.candidate.status).toBe("merged");

    const rejectedCandidate = await repository.recordCandidate({
      confidence: 0.7,
      customerId: otherCustomerId,
      proposedData: { contactName: "Unverified Contact" },
      role: "consignee",
    });
    const rejected = await repository.decideCandidate(
      rejectedCandidate.id,
      {
        action: "reject",
        expectedCandidateVersion: 1,
        reason: "无法核实该联系人",
      },
      actor(),
    );
    expect(rejected.candidate.status).toBe("rejected");

    const storedCandidates = await connection.db
      .select({ status: customerProfileCandidates.status })
      .from(customerProfileCandidates);
    expect(storedCandidates.map(({ status }) => status).sort()).toEqual([
      "accepted",
      "merged",
      "rejected",
    ]);
    const actions = await connection.db
      .select({ action: auditEvents.action })
      .from(auditEvents);
    expect(actions.map(({ action }) => action)).toEqual(
      expect.arrayContaining([
        "customer_profile_candidate.assigned",
        "customer_profile_candidate.accepted",
        "customer_profile_candidate.merged",
        "customer_profile_candidate.rejected",
      ]),
    );
  });

  it("keeps incomplete candidates pending when acceptance fails", async () => {
    const candidate = await repository.recordCandidate({
      confidence: 0.8,
      customerId,
      proposedData: { address: "Only an address" },
      role: "consignee",
    });
    await expect(
      repository.decideCandidate(
        candidate.id,
        {
          action: "accept",
          customerId,
          expectedCandidateVersion: 1,
          isDefault: false,
          reason: "资料仍不完整",
        },
        actor(),
      ),
    ).rejects.toBeInstanceOf(CustomerMasterCandidateIncompleteError);
    await expect(
      connection.db
        .select({ status: customerProfileCandidates.status })
        .from(customerProfileCandidates)
        .where(eq(customerProfileCandidates.id, candidate.id)),
    ).resolves.toEqual([{ status: "pending" }]);
  });
});
