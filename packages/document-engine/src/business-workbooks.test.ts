import { purchaseOrderDocumentDataSchema } from "@po-flow/contracts";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import { generateBusinessWorkbook } from "./business-workbooks.js";
import type { DocumentPurchaseOrderSnapshot } from "./contracts.js";

const purchaseOrder: DocumentPurchaseOrderSnapshot = {
  batchNumber: "K101",
  colorOriginal: "Navy",
  colorZh: "海军蓝",
  comments: [],
  currentVersion: 2,
  customerCode: "WALLIS",
  customerId: "10000000-0000-4000-8000-000000000001",
  customerName: "Wallis",
  customerStyle: "BYY15526",
  descriptionOriginal: "Longline Seam Cardigan",
  descriptionZh: "长款接缝开衫",
  destinationAddress: "London, United Kingdom",
  destinationCountry: "GB",
  documentDataVersion: 3,
  documentData: purchaseOrderDocumentDataSchema.parse({
    cartonCount: 10,
    companyProfileId: "50000000-0000-4000-8000-000000000001",
    consigneeProfileId: "50000000-0000-4000-8000-000000000003",
    countryOfOrigin: "CN",
    currency: "GBP",
    customerProfileId: "50000000-0000-4000-8000-000000000002",
    notifyPartyProfileId: "50000000-0000-4000-8000-000000000004",
    customsCurrency: "USD",
    customsDescription: "Ladies knitted cardigan",
    customsUnitPrice: "8.50",
    grossWeightKg: "125",
    hsCode: "61102000",
    incoterm: "FOB",
    materialComposition: "100% Cotton",
    netWeightKg: "110",
    packingLines: [
      {
        cartonFrom: 1,
        cartonTo: 10,
        grossWeightKg: "12.5",
        netWeightKg: "11",
        quantity: 251,
        size: "Mixed",
      },
    ],
    paymentTerms: "30 days",
    sizeLines: [
      { quantity: 100, size: "S" },
      { quantity: 151, size: "M" },
    ],
    unitPrice: "12.50",
    volumeCbm: "2.5",
    yarnLines: [
      {
        color: "Navy",
        composition: "100% Cotton",
        consumptionPerUnit: "0.35",
        count: "2/30NM",
        name: "Cotton yarn",
        unit: "kg",
        wastagePercent: "5",
      },
    ],
  }),
  exFactoryDate: "2026-09-15",
  extraData: {},
  fields: [],
  freightMethodOriginal: "Sea",
  freightMethodZh: "海运",
  id: "20000000-0000-4000-8000-000000000001",
  orderDate: "2026-08-01",
  orderedQuantity: 251,
  poNumber: "0003446123",
  state: "active",
  tasks: [],
  tradeProfiles: [
    {
      data: {
        address: "Dongguan, Guangdong, China",
        bankAccountName: "Factory Ltd",
        bankAccountNumber: "123456789",
        bankName: "Example Bank",
        contactEmail: null,
        contactName: "Jeven",
        contactPhone: null,
        countryCode: "CN",
        defaultCurrency: "GBP",
        defaultIncoterm: "FOB",
        defaultPaymentTerms: "30 days",
        legalName: "Factory Ltd",
        registrationNumber: null,
        swiftCode: "EXAMPLE",
        taxNumber: null,
      },
      id: "50000000-0000-4000-8000-000000000001",
      kind: "company",
      version: 1,
    },
    {
      data: {
        address: "Warehouse 2, London, United Kingdom",
        bankAccountName: null,
        bankAccountNumber: null,
        bankName: null,
        contactEmail: "warehouse@example.test",
        contactName: "Receiving Desk",
        contactPhone: "+44 0000 000000",
        countryCode: "GB",
        defaultCurrency: "GBP",
        defaultIncoterm: null,
        defaultPaymentTerms: null,
        legalName: "Wallis Distribution Centre",
        registrationNumber: null,
        swiftCode: null,
        taxNumber: null,
      },
      id: "50000000-0000-4000-8000-000000000003",
      kind: "consignee",
      version: 2,
    },
    {
      data: {
        address: "Forwarder House, London, United Kingdom",
        bankAccountName: null,
        bankAccountNumber: null,
        bankName: null,
        contactEmail: "notify@example.test",
        contactName: "Forwarding Team",
        contactPhone: null,
        countryCode: "GB",
        defaultCurrency: null,
        defaultIncoterm: null,
        defaultPaymentTerms: null,
        legalName: "Example Freight Limited",
        registrationNumber: null,
        swiftCode: null,
        taxNumber: null,
      },
      id: "50000000-0000-4000-8000-000000000004",
      kind: "notify_party",
      version: 1,
    },
    {
      data: {
        address: "London, United Kingdom",
        bankAccountName: null,
        bankAccountNumber: null,
        bankName: null,
        contactEmail: null,
        contactName: null,
        contactPhone: null,
        countryCode: "GB",
        defaultCurrency: "GBP",
        defaultIncoterm: "FOB",
        defaultPaymentTerms: "30 days",
        legalName: "Wallis Retail Ltd",
        registrationNumber: null,
        swiftCode: null,
        taxNumber: null,
      },
      id: "50000000-0000-4000-8000-000000000002",
      kind: "customer",
      version: 1,
    },
  ],
  updatedAt: "2026-08-02T00:00:00.000Z",
};

async function workbook(
  templateKey: Parameters<typeof generateBusinessWorkbook>[0]["templateKey"],
) {
  const output = await generateBusinessWorkbook({
    batchId: "60000000-0000-4000-8000-000000000001",
    dataCutoffAt: "2026-08-02T00:00:00.000Z",
    purchaseOrders: [purchaseOrder],
    templateKey,
  });
  const parsed = new ExcelJS.Workbook();
  await parsed.xlsx.load(Uint8Array.from(output.buffer).buffer);
  return { output, parsed };
}

describe("business workbooks", () => {
  it("generates a formula-driven commercial invoice", async () => {
    const { output, parsed } = await workbook("commercial-invoice-v1");
    expect(output.filename).toContain("Commercial-Invoice-WALLIS");
    const sheet = parsed.getWorksheet("Commercial Invoice");
    expect(sheet?.getCell("A1").value).toBe("COMMERCIAL INVOICE");
    expect(sheet?.getCell("E3").value).toBe("Buyer / Bill To");
    expect(sheet?.getCell("I4").value).toBe("Wallis Distribution Centre");
    expect(sheet?.getCell("M4").value).toBe("Example Freight Limited");
    expect(sheet?.getCell("J11").value).toMatchObject({
      formula: "H11*I11",
      result: 3137.5,
    });
    expect(sheet?.getColumn(11).hidden).toBe(true);
  });

  it("generates packing summary and detail sheets", async () => {
    const { parsed } = await workbook("packing-list-v1");
    expect(parsed.worksheets.map(({ name }) => name)).toEqual([
      "Packing Summary",
      "Packing Detail",
    ]);
    expect(parsed.getWorksheet("Packing Summary")?.getCell("F11").value).toBe(
      10,
    );
    expect(parsed.getWorksheet("Packing Detail")?.getCell("F2").value).toBe(
      251,
    );
  });

  it("keeps customs values separate from commercial values", async () => {
    const { parsed } = await workbook("customs-invoice-v1");
    const sheet = parsed.getWorksheet("Customs Invoice");
    expect(sheet?.getCell("I11").value).toBe(8.5);
    expect(sheet?.getCell("J11").value).toMatchObject({ result: 2133.5 });
  });

  it("generates yarn summary and traceable source details", async () => {
    const { parsed } = await workbook("yarn-calculation-v1");
    expect(parsed.worksheets.map(({ name }) => name)).toEqual([
      "毛料汇总",
      "PO用量明细",
    ]);
    expect(parsed.getWorksheet("毛料汇总")?.getCell("G2").value).toBe(92.2425);
    expect(
      parsed.getWorksheet("PO用量明细")?.getCell("K2").value,
    ).toMatchObject({ formula: "G2*H2*(1+I2/100)", result: 92.2425 });
  });
});
