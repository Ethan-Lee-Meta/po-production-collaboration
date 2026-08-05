import type {
  TranslationConfidence,
  TranslationEntryInput,
} from "@po-flow/contracts";

import type { Database } from "../client.js";
import { translationEntries } from "../schema/translations.js";
import { normalizeTranslationSource } from "../repositories/translation-repository.js";

interface SeedTranslation {
  kind: "color" | "style" | "style_id";
  sourceText: string;
  targetText: string;
  customerCode?: string;
  confidence?: TranslationConfidence;
  notes?: string;
}

const COLORS: readonly SeedTranslation[] = [
  {
    kind: "color",
    sourceText: "Black",
    targetText: "黑色",
    notes: "禁止映射成黑色/米白等组合色。",
  },
  { kind: "color", sourceText: "Red", targetText: "红色" },
  { kind: "color", sourceText: "Purple", targetText: "紫色" },
  {
    kind: "color",
    sourceText: "Berry",
    targetText: "紫红",
    confidence: "review",
    notes: "历史资料也出现组合色含义，必要时按客户或 Style ID 覆盖。",
  },
  { kind: "color", sourceText: "Navy", targetText: "宝蓝" },
  { kind: "color", sourceText: "Cobalt", targetText: "宝蓝" },
  {
    kind: "color",
    sourceText: "Blue",
    targetText: "蓝色",
    confidence: "review",
    notes: "蓝色存在 Cobalt/Blue 冲突，优先使用客户或 Style ID 词条。",
  },
  { kind: "color", sourceText: "Light Grey", targetText: "浅灰" },
  { kind: "color", sourceText: "Mid Grey", targetText: "中灰" },
  { kind: "color", sourceText: "Mid Grey Marl", targetText: "中花灰" },
  {
    kind: "color",
    sourceText: "Grey",
    targetText: "灰色",
    confidence: "review",
    notes: "灰色深浅存在差异，保留具体修饰词。",
  },
  { kind: "color", sourceText: "Charcoal", targetText: "深灰" },
  { kind: "color", sourceText: "Burgundy", targetText: "早红" },
  { kind: "color", sourceText: "Khaki", targetText: "卡其" },
  { kind: "color", sourceText: "Brown", targetText: "棕色" },
  { kind: "color", sourceText: "Taupe", targetText: "咖色" },
  { kind: "color", sourceText: "Plum", targetText: "花紫" },
  { kind: "color", sourceText: "Dark Plum", targetText: "深花紫" },
  { kind: "color", sourceText: "Off White", targetText: "米白" },
  { kind: "color", sourceText: "Oatmeal", targetText: "燕麦色" },
  { kind: "color", sourceText: "Dark Green", targetText: "深绿色" },
  {
    kind: "color",
    sourceText: "Green",
    targetText: "绿色",
    confidence: "review",
    notes: "绿色可能对应 Forest、Green 或 Teal。",
  },
  {
    kind: "color",
    sourceText: "Forest",
    targetText: "森林绿",
    confidence: "review",
  },
  {
    kind: "color",
    sourceText: "Teal",
    targetText: "蓝绿色",
    confidence: "review",
    notes: "历史组合色资料出现绿色/黑色，组合色应使用客户词条覆盖。",
  },
  {
    kind: "color",
    sourceText: "Cranberry",
    targetText: "蔓越莓红",
    confidence: "review",
    notes: "历史组合色资料出现早红/黑色，组合色应使用客户词条覆盖。",
  },
  { kind: "color", sourceText: "Whisky Brown", targetText: "威士忌棕" },
  {
    kind: "color",
    sourceText: "Chocolate",
    targetText: "巧克力色",
    confidence: "review",
  },
  { kind: "color", sourceText: "Chocolate Brown", targetText: "巧克力棕" },
  { kind: "color", sourceText: "Petrol Blue", targetText: "石油蓝" },
  { kind: "color", sourceText: "Rust", targetText: "铁锈色" },
  { kind: "color", sourceText: "White", targetText: "白色" },
];

const STYLE_IDS: readonly SeedTranslation[] = [
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB03528",
    targetText: "宝蓝超柔软几何纹圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB04773",
    targetText: "高含棉半拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB04776",
    targetText: "高含棉V领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB04777",
    targetText: "高含棉圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB04829",
    targetText: "高含棉长袖针织Polo衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB05665",
    targetText: "麻花针圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB05666",
    targetText: "麻花针圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB05673",
    targetText: "华夫纹圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06502",
    targetText: "中灰漏斗领全开拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06506",
    targetText: "燕麦色粗针麻花卷领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06515",
    targetText: "宝蓝菱格针织背心",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06520",
    targetText: "燕麦色柔软罗纹半拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06524",
    targetText: "卡其色华夫纹圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06535",
    targetText: "燕麦色柔软圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06536",
    targetText: "宝蓝柔软圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06537",
    targetText: "深灰柔软圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06539",
    targetText: "燕麦色长袖Polo衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06544",
    targetText: "宝蓝针织长袖拉链领Polo衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06545",
    targetText: "咖色针织长袖拉链领Polo衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB06546",
    targetText: "深灰针织长袖拉链领Polo衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07355",
    targetText: "深花紫鸟眼针领口针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07357",
    targetText: "卡其色鸟眼针领口针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07359",
    targetText: "黑色针织长袖拉链领Polo衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07360",
    targetText: "米白柔软圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07361",
    targetText: "中花灰粗针麻花卷领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07362",
    targetText: "棕色柔软罗纹半拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07363",
    targetText: "燕麦色高含棉V领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07367",
    targetText: "燕麦色高含棉半拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07369",
    targetText: "深绿色高含棉长袖针织Polo衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07370",
    targetText: "威士忌棕鸟眼针圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07372",
    targetText: "燕麦色高含棉圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07376",
    targetText: "黑色全拉链粗针针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07377",
    targetText: "黑色鸟眼针全开拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07378",
    targetText: "燕麦色鸟眼针半拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07379",
    targetText: "宝蓝鸟眼针半拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07380",
    targetText: "浅灰罗纹长袖Polo衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07381",
    targetText: "宝蓝罗纹长袖Polo衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07385",
    targetText: "宝蓝罗纹圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07540",
    targetText: "深灰鸟眼针全开拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "BBB07542",
    targetText: "米白高含棉半拉链针织衫",
  },

  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15524",
    targetText: "罗纹细节高领系带针织连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15525",
    targetText: "圆领伞摆针织连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15526",
    targetText: "长款拼缝针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15527",
    targetText: "长款拼缝针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15528",
    targetText: "长款拼缝针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15529",
    targetText: "黑色撞色边开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15530",
    targetText: "纽扣细节高领针织斗篷式套头衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15531",
    targetText: "袖口纽扣细节高领百褶针织中长连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15532",
    targetText: "撞色边系带针织中长连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15533",
    targetText: "圣诞金色肩部装饰套头针织衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15534",
    targetText: "珍珠装饰高领长款上衣",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY15536",
    targetText: "撞色边百褶下摆针织中长连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY16070",
    targetText: "醒目纽扣百褶针织连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY16073",
    targetText: "修身A摆纽扣领针织连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY16074",
    targetText: "修身A摆纽扣领针织连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY16080",
    targetText: "花卉提花针织连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY16117",
    targetText: "撞色边圆领针织连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY16118",
    targetText: "撞色边圆领针织连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY16129",
    targetText: "撞色边翻领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY16320",
    targetText: "小个子版早红醒目纽扣百褶针织连衣裙",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY16355",
    targetText: "早红/黑色撞色边前开扣针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY16356",
    targetText: "绿色/黑色撞色边前开扣针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY16542",
    targetText: "小个子版撞色边前开扣针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY18090",
    targetText: "（Q）Wallis 撞色边翻领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY18091",
    targetText: "（Q）Wallis 长款拼缝针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY18092",
    targetText: "（Q）Wallis 长款拼缝针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY18093",
    targetText: "（Q）Wallis 长款拼缝针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY18094",
    targetText: "（Q）Wallis 长款拼缝针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY18095",
    targetText: "（Q）Wallis 长款拼缝针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "WALLIS",
    sourceText: "BYY18267",
    targetText: "（Q）Wallis 撞色边翻领针织衫",
  },

  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD06543",
    targetText: "高品质纯棉麻花半拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD06547",
    targetText: "高品质纯棉麻花圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD06549",
    targetText: "高品质纯棉针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD06550",
    targetText: "高品质纯棉全开拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD06552",
    targetText: "高品质纯棉半拉链漏斗领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD06553",
    targetText: "高品质纯棉V领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD06555",
    targetText: "高品质纯棉针织背心",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD06556",
    targetText: "高品质纯棉圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09652",
    targetText: "深灰雪尼尔半拉链针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09654",
    targetText: "深绿色方格针圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09665",
    targetText: "浅灰高品质纯棉麻花针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09667",
    targetText: "深灰高品质纯棉麻花针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09668",
    targetText: "巧克力色高品质纯棉针织开衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09671",
    targetText: "浅灰高品质纯棉麻花圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09677",
    targetText: "宝蓝白色肌理圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09678",
    targetText: "宝蓝纯棉菱格针织背心",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09679",
    targetText: "深灰前开扣针织背心",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09680",
    targetText: "深灰长袖针织Polo衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09681",
    targetText: "咖色长袖针织Polo衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09682",
    targetText: "宝蓝前开扣针织背心",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09790",
    targetText: "石油蓝高品质纯棉圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09791",
    targetText: "巧克力棕高品质纯棉圆领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09792",
    targetText: "铁锈色高品质纯棉针织背心",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09798",
    targetText: "燕麦色高品质纯棉半拉链漏斗领针织衫",
  },
  {
    kind: "style_id",
    customerCode: "BURTON",
    sourceText: "EDD09799",
    targetText: "铁锈色高品质纯棉半拉链漏斗领针织衫",
  },
];

const STYLE_DESCRIPTIONS: readonly SeedTranslation[] = [
  {
    kind: "style",
    sourceText: "Rib Detail High Neck Belted Knitted Dress",
    targetText: "罗纹细节高领系带针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Tipped Button Through Cardigan",
    targetText: "撞色边前开扣针织开衫",
  },
  {
    kind: "style",
    sourceText: "Tipped Belted Knitted Midi Dress",
    targetText: "撞色边系带针织中长连衣裙",
  },
  {
    kind: "style",
    sourceText: "Button Cuff Detail High Neck Pleated Knitted Midaxi Dress",
    targetText: "袖口纽扣细节高领百褶针织中长连衣裙",
  },
  {
    kind: "style",
    sourceText: "Fit and Flare Button Neck Knitted Dress",
    targetText: "修身A摆纽扣领针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Tipped Crew Neck Knitted Dress",
    targetText: "撞色边圆领针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Pearl Embellished High Neck Tunic",
    targetText: "珍珠装饰高领长款上衣",
  },
  {
    kind: "style",
    sourceText: "Christmas Gold Embellished Shoulder Jumper",
    targetText: "圣诞金色肩部装饰套头针织衫",
  },
  {
    kind: "style",
    sourceText: "Crew Neck Swing Jumper Dress",
    targetText: "圆领伞摆针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Tipped Pleated Hem Knitted Midi Dress",
    targetText: "撞色边百褶下摆针织中长连衣裙",
  },
  {
    kind: "style",
    sourceText: "Floral Jacquard Knitted Dress",
    targetText: "花卉提花针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Statement Button Pleated Knitted Dress",
    targetText: "醒目纽扣百褶针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Black Tipped Cardigan",
    targetText: "黑色撞色边开衫",
  },
  {
    kind: "style",
    sourceText: "Button Detail High Neck Knitted Poncho Jumper",
    targetText: "纽扣细节高领针织斗篷式套头衫",
  },
];

export const TRANSLATION_SEEDS: readonly TranslationEntryInput[] = [
  ...COLORS,
  ...STYLE_IDS,
  ...STYLE_DESCRIPTIONS,
].map((seed) => ({
  active: true,
  confidence: seed.confidence ?? "confirmed",
  customerCode: seed.customerCode ?? null,
  kind: seed.kind,
  notes: seed.notes ?? null,
  sourceText: seed.sourceText,
  targetText: seed.targetText,
}));

export async function seedTranslations(database: Database): Promise<void> {
  for (const entry of TRANSLATION_SEEDS) {
    const customerCode = entry.customerCode?.trim().toUpperCase() || null;
    const scope = customerCode ? `customer:${customerCode}` : "global";
    await database
      .insert(translationEntries)
      .values({
        active: entry.active,
        confidence: entry.confidence,
        customerCode,
        kind: entry.kind,
        notes: entry.notes,
        scope,
        sourceNormalized: normalizeTranslationSource(entry.sourceText),
        sourceText: entry.sourceText,
        targetText: entry.targetText,
      })
      .onConflictDoNothing({
        target: [
          translationEntries.kind,
          translationEntries.scope,
          translationEntries.sourceNormalized,
        ],
      });
  }
}
