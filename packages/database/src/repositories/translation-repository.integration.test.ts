import type { ImportReviewDraft } from "@po-flow/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import {
  missingTranslations,
  translationEntries,
} from "../schema/translations.js";
import { TranslationRepository } from "./translation-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

function draft(overrides: Partial<ImportReviewDraft> = {}): ImportReviewDraft {
  return {
    customerCode: "WALLIS",
    customerStyle: "BYY15524",
    destinationCountry: "GB",
    draftKey: "draft-1",
    orderedQuantity: 100,
    poNumber: "PO-1",
    ...overrides,
  };
}

describeWithDatabase("TranslationRepository", () => {
  let connection: DatabaseConnection;
  let repository: TranslationRepository;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    repository = new TranslationRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.db.delete(missingTranslations);
    await connection.db.delete(translationEntries);
  });

  afterAll(async () => {
    await connection.close();
  });

  it("prioritizes customer Style ID and exact color mappings", async () => {
    await repository.save({
      active: true,
      confidence: "confirmed",
      customerCode: "WALLIS",
      kind: "style_id",
      notes: null,
      sourceText: "BYY15524",
      targetText: "罗纹细节高领系带针织连衣裙",
    });
    await repository.save({
      active: true,
      confidence: "confirmed",
      customerCode: null,
      kind: "color",
      notes: "Black must remain a single color.",
      sourceText: "Black",
      targetText: "黑色",
    });

    await expect(
      repository.translateDraft(
        draft({
          colorOriginal: "Black",
          descriptionOriginal: "Wrong parser wording",
        }),
      ),
    ).resolves.toMatchObject({
      colorZh: "黑色",
      descriptionZh: "罗纹细节高领系带针织连衣裙",
    });
  });

  it("translates a combination only when every component is known", async () => {
    for (const [sourceText, targetText] of [
      ["Black", "黑色"],
      ["Off White", "米白"],
    ] as const) {
      await repository.save({
        active: true,
        confidence: "confirmed",
        customerCode: null,
        kind: "color",
        notes: null,
        sourceText,
        targetText,
      });
    }

    const translated = await repository.translateDraft(
      draft({
        colorOriginal: "Black / Off White",
        descriptionZh: "人工款式中文",
      }),
    );
    expect(translated.colorZh).toBe("黑色/米白");

    const black = await repository.translateDraft(
      draft({ colorOriginal: "Black", descriptionZh: "人工款式中文" }),
    );
    expect(black.colorZh).toBe("黑色");
  });

  it("keeps unknown Chinese fields blank and records pending terms", async () => {
    const translated = await repository.translateDraft(
      draft({
        colorOriginal: "Unregistered Shade",
        customerStyle: "NEW-STYLE-1",
        descriptionOriginal: "Unregistered Garment",
      }),
    );
    expect(translated.colorZh).toBe("");
    expect(translated.descriptionZh).toBe("");

    const pending = await repository.listMissing({ limit: 20 });
    expect(pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "color",
          sourceText: "Unregistered Shade",
        }),
        expect.objectContaining({
          kind: "style",
          sourceText: "Unregistered Garment",
        }),
        expect.objectContaining({
          kind: "style_id",
          sourceText: "NEW-STYLE-1",
        }),
      ]),
    );
  });

  it("never overwrites manually entered Chinese values", async () => {
    const translated = await repository.translateDraft(
      draft({
        colorOriginal: "Black",
        colorZh: "人工颜色",
        descriptionOriginal: "Any Style",
        descriptionZh: "人工款式",
      }),
    );
    expect(translated.colorZh).toBe("人工颜色");
    expect(translated.descriptionZh).toBe("人工款式");
    await expect(repository.listMissing({ limit: 20 })).resolves.toEqual([]);
  });
});
