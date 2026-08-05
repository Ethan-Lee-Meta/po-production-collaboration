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

  it("uses a customer translation before the all-customer translation", async () => {
    await repository.save({
      active: true,
      confidence: "confirmed",
      customerCode: null,
      kind: "style",
      notes: null,
      sourceText: "Tunic",
      targetText: "长款上衣",
    });
    await repository.save({
      active: true,
      confidence: "confirmed",
      customerCode: "WALLIS",
      kind: "style",
      notes: "客户习惯",
      sourceText: "Tunic",
      targetText: "Wallis 长款上衣",
    });
    await repository.save({
      active: true,
      confidence: "confirmed",
      customerCode: null,
      kind: "color",
      notes: null,
      sourceText: "Black",
      targetText: "黑色",
    });

    await expect(
      repository.translateDraft(
        draft({
          colorOriginal: "Black",
          descriptionOriginal: "Tunic",
        }),
      ),
    ).resolves.toMatchObject({
      colorZh: "黑色",
      descriptionZh: "Wallis 长款上衣",
    });

    await expect(
      repository.translateDraft(
        draft({
          customerCode: "BURTON",
          descriptionOriginal: "Tunic",
        }),
      ),
    ).resolves.toMatchObject({
      descriptionZh: "长款上衣",
    });
  });

  it("does not use Customer Style ID as a translation key", async () => {
    await repository.save({
      active: true,
      confidence: "confirmed",
      customerCode: null,
      kind: "style",
      notes: null,
      sourceText: "Longline Seam Cardigan",
      targetText: "长款拼缝针织开衫",
    });

    await expect(
      repository.translateDraft(
        draft({
          customerStyle: "BYY15524",
          descriptionOriginal: "Longline Seam Cardigan",
        }),
      ),
    ).resolves.toMatchObject({
      descriptionZh: "长款拼缝针织开衫",
    });

    const pending = await repository.listMissing({ limit: 20 });
    expect(pending).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceText: "BYY15524" }),
      ]),
    );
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

  it("keeps unknown Chinese fields blank and records only color and style", async () => {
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
      ]),
    );
    expect(pending).toHaveLength(2);
  });

  it("removes customer pending records when an all-customer entry is added", async () => {
    await repository.translateDraft(
      draft({ descriptionOriginal: "New Cardigan" }),
    );
    await repository.translateDraft(
      draft({
        customerCode: "BURTON",
        descriptionOriginal: "New Cardigan",
      }),
    );
    await expect(repository.listMissing({ limit: 20 })).resolves.toHaveLength(
      2,
    );

    await repository.save({
      active: true,
      confidence: "confirmed",
      customerCode: null,
      kind: "style",
      notes: null,
      sourceText: "New Cardigan",
      targetText: "新款针织开衫",
    });

    await expect(repository.listMissing({ limit: 20 })).resolves.toEqual([]);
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
