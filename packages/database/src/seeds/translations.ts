import type {
  TranslationConfidence,
  TranslationEntryInput,
} from "@po-flow/contracts";
import { sql } from "drizzle-orm";

import type { Database } from "../client.js";
import {
  missingTranslations,
  translationEntries,
} from "../schema/translations.js";
import { normalizeTranslationSource } from "../repositories/translation-repository.js";

interface SeedTranslation {
  kind: "color" | "style";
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
    notes: "禁止映射成“黑色/米白色”等组合色；组合色应使用完整英文词条。",
  },
  { kind: "color", sourceText: "Red", targetText: "红色" },
  { kind: "color", sourceText: "Purple", targetText: "紫色" },
  {
    kind: "color",
    sourceText: "Berry",
    targetText: "紫红",
    confidence: "review",
    notes: "历史资料中存在组合色用法，通用词条只保留单色含义。",
  },
  { kind: "color", sourceText: "Navy", targetText: "宝蓝" },
  {
    kind: "color",
    sourceText: "Cobalt",
    targetText: "宝蓝",
    confidence: "review",
    notes: "与 Blue/Navy 的业务用法可能重叠，必要时增加客户专属词条。",
  },
  {
    kind: "color",
    sourceText: "Blue",
    targetText: "蓝色",
    confidence: "review",
    notes: "蓝色存在 Blue/Cobalt/Navy 等不同业务命名。",
  },
  { kind: "color", sourceText: "Light Grey", targetText: "浅灰" },
  { kind: "color", sourceText: "Mid Grey", targetText: "中灰" },
  { kind: "color", sourceText: "Mid Grey Marl", targetText: "中花灰" },
  {
    kind: "color",
    sourceText: "Grey",
    targetText: "灰色",
    confidence: "review",
    notes: "灰色深浅存在差异，优先使用带修饰词的完整颜色。",
  },
  { kind: "color", sourceText: "Charcoal", targetText: "深灰" },
  {
    kind: "color",
    sourceText: "Burgundy",
    targetText: "早红",
    notes: "沿用现有业务资料中的中文习惯。",
  },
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
    notes: "Green、Forest、Teal 不能互相替代。",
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
    notes: "通用词条只保留单色含义，不采用“绿色/黑色”等组合色映射。",
  },
  {
    kind: "color",
    sourceText: "Cranberry",
    targetText: "蔓越莓红",
    confidence: "review",
    notes: "通用词条只保留单色含义，不采用“早红/黑色”等组合色映射。",
  },
  { kind: "color", sourceText: "Whisky Brown", targetText: "威士忌棕" },
  {
    kind: "color",
    sourceText: "Chocolate",
    targetText: "巧克力色",
    confidence: "review",
    notes: "与 Chocolate Brown、Taupe 等颜色需按英文原文区分。",
  },
  { kind: "color", sourceText: "Chocolate Brown", targetText: "巧克力棕" },
  { kind: "color", sourceText: "Petrol Blue", targetText: "石油蓝" },
  { kind: "color", sourceText: "Rust", targetText: "铁锈色" },
  { kind: "color", sourceText: "White", targetText: "白色" },
];

const STYLE_DESCRIPTIONS: readonly SeedTranslation[] = [
  { kind: "style", sourceText: "Cardigan", targetText: "针织开衫" },
  { kind: "style", sourceText: "Jumper", targetText: "套头针织衫" },
  { kind: "style", sourceText: "Tunic", targetText: "长款上衣" },
  { kind: "style", sourceText: "Knitted Dress", targetText: "针织连衣裙" },
  { kind: "style", sourceText: "Polo Shirt", targetText: "Polo衫" },
  {
    kind: "style",
    sourceText: "(Q) Wallis Longline Seam Cardigan",
    targetText: "（Q）Wallis 长款拼缝针织开衫",
  },
  {
    kind: "style",
    sourceText: "(Q) Wallis Tipped Collar Jumper",
    targetText: "（Q）Wallis 撞色边翻领针织衫",
  },
  {
    kind: "style",
    sourceText: "Black Birdseye Stitch Zip Through Jumper",
    targetText: "黑色鸟眼针全开拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Black Knitted Long Sleeve Zip Neck Polo Shirt",
    targetText: "黑色针织长袖拉链领Polo衫",
  },
  {
    kind: "style",
    sourceText: "Black Tipped Cardigan",
    targetText: "黑色撞色边针织开衫",
  },
  {
    kind: "style",
    sourceText: "Black Zip Up Chunky Knitted Cardigan",
    targetText: "黑色全拉链粗针针织开衫",
  },
  {
    kind: "style",
    sourceText: "Brown Soft Ribbed Half Zip Jumper",
    targetText: "棕色柔软罗纹半拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Button Cuff Detail High Neck Pleated Knitted Midaxi Dress",
    targetText: "袖口纽扣细节高领百褶针织中长连衣裙",
  },
  {
    kind: "style",
    sourceText: "Button Detail High Neck Knitted Poncho Jumper",
    targetText: "纽扣细节高领针织斗篷式套头衫",
  },
  {
    kind: "style",
    sourceText: "Cable Knit Crew Neck Jumper",
    targetText: "麻花针圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Charcoal Birdseye Stitch Zip Through Jumper",
    targetText: "深灰鸟眼针全开拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Charcoal Button Through Tank",
    targetText: "深灰前开扣针织背心",
  },
  {
    kind: "style",
    sourceText: "Charcoal Chenille Half Zip Jumper",
    targetText: "深灰雪尼尔半拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Charcoal Knitted Long Sleeve Zip Neck Polo Shirt",
    targetText: "深灰针织长袖拉链领Polo衫",
  },
  {
    kind: "style",
    sourceText: "Charcoal Long Sleeve Knitted Polo",
    targetText: "深灰长袖针织Polo衫",
  },
  {
    kind: "style",
    sourceText: "Charcoal Premium Pure Cotton Cable Knitted Cardigan",
    targetText: "深灰高品质纯棉麻花针织开衫",
  },
  {
    kind: "style",
    sourceText: "Charcoal Soft Crew Neck Jumper",
    targetText: "深灰柔软圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Chocolate Brown Premium Pure Cotton Crew Neck Jumper",
    targetText: "巧克力棕高品质纯棉圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Chocolate Premium Pure Cotton Knitted Cardigan",
    targetText: "巧克力色高品质纯棉针织开衫",
  },
  {
    kind: "style",
    sourceText: "Christmas Gold Embellished Shoulder Jumper",
    targetText: "圣诞金色肩部装饰套头针织衫",
  },
  {
    kind: "style",
    sourceText: "Cotton Rich Crew Neck Jumper",
    targetText: "高含棉圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Cotton Rich Half Zip Jumper",
    targetText: "高含棉半拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Cotton Rich Long Sleeve Knitted Polo",
    targetText: "高含棉长袖针织Polo衫",
  },
  {
    kind: "style",
    sourceText: "Cotton Rich V Neck Jumper",
    targetText: "高含棉V领针织衫",
  },
  {
    kind: "style",
    sourceText: "Cranberry Tipped Button Through Cardigan",
    targetText: "蔓越莓红撞色边前开扣针织开衫",
  },
  {
    kind: "style",
    sourceText: "Crew Neck Swing Jumper Dress",
    targetText: "圆领伞摆针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Dark Green Box Stitch Knitted Crew Neck Jumper",
    targetText: "深绿色方格针圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Dark Green Cotton Rich Long Sleeve Knitted Polo",
    targetText: "深绿色高含棉长袖针织Polo衫",
  },
  {
    kind: "style",
    sourceText: "Dark Plum Birdseye Stitch Neck Jumper",
    targetText: "深花紫鸟眼针领口针织衫",
  },
  {
    kind: "style",
    sourceText: "Fit and Flare Button Neck Knitted Dress",
    targetText: "修身A摆纽扣领针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Floral Jacquard Knitted Dress",
    targetText: "花卉提花针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Khaki Birdseye Stitch Neck Jumper",
    targetText: "卡其色鸟眼针领口针织衫",
  },
  {
    kind: "style",
    sourceText: "Khaki Waffle Crew Neck Knitted Jumper",
    targetText: "卡其色华夫纹圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Light Grey Premium Pure Cotton Cable Crew Neck Jumper",
    targetText: "浅灰高品质纯棉麻花圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Light Grey Premium Pure Cotton Cable Knitted Cardigan",
    targetText: "浅灰高品质纯棉麻花针织开衫",
  },
  {
    kind: "style",
    sourceText: "Light Grey Ribbed Long Sleeve Polo",
    targetText: "浅灰罗纹长袖Polo衫",
  },
  {
    kind: "style",
    sourceText: "Longline Seam Cardigan",
    targetText: "长款拼缝针织开衫",
  },
  {
    kind: "style",
    sourceText: "Mid Grey Funnel Neck Knitted Zip Through Jumper",
    targetText: "中灰漏斗领全开拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Mid Grey Marl Chunky Cable Roll Neck Jumper",
    targetText: "中花灰粗针麻花卷领针织衫",
  },
  {
    kind: "style",
    sourceText: "Navy Argyle Knitted Tank",
    targetText: "宝蓝菱格针织背心",
  },
  {
    kind: "style",
    sourceText: "Navy Birdseye Stitch Half Zip Jumper",
    targetText: "宝蓝鸟眼针半拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Navy Button Through Tank",
    targetText: "宝蓝前开扣针织背心",
  },
  {
    kind: "style",
    sourceText: "Navy Cotton Argyle Tank",
    targetText: "宝蓝纯棉菱格针织背心",
  },
  {
    kind: "style",
    sourceText: "Navy Knitted Long Sleeve Zip Neck Polo Shirt",
    targetText: "宝蓝针织长袖拉链领Polo衫",
  },
  {
    kind: "style",
    sourceText: "Navy Ribbed Crew Neck Jumper",
    targetText: "宝蓝罗纹圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Navy Ribbed Long Sleeve Polo",
    targetText: "宝蓝罗纹长袖Polo衫",
  },
  {
    kind: "style",
    sourceText: "Navy Soft Crew Neck Jumper",
    targetText: "宝蓝柔软圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Navy Super Soft Knitted Geo Crew Neck Jumper",
    targetText: "宝蓝超柔软几何纹圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Navy White Textured Crew Neck Jumper",
    targetText: "宝蓝白色肌理圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Oatmeal Birdseye Stitch Half Zip Jumper",
    targetText: "燕麦色鸟眼针半拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Oatmeal Chunky Cable Roll Neck Jumper",
    targetText: "燕麦色粗针麻花卷领针织衫",
  },
  {
    kind: "style",
    sourceText: "Oatmeal Cotton Rich Crew Neck Jumper",
    targetText: "燕麦色高含棉圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Oatmeal Cotton Rich Half Zip Jumper",
    targetText: "燕麦色高含棉半拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Oatmeal Cotton Rich V Neck Jumper",
    targetText: "燕麦色高含棉V领针织衫",
  },
  {
    kind: "style",
    sourceText: "Oatmeal Long Sleeve Polo Shirt",
    targetText: "燕麦色长袖Polo衫",
  },
  {
    kind: "style",
    sourceText: "Oatmeal Premium Pure Cotton Half Zip Funnel Jumper",
    targetText: "燕麦色高品质纯棉半拉链漏斗领针织衫",
  },
  {
    kind: "style",
    sourceText: "Oatmeal Soft Crew Neck Jumper",
    targetText: "燕麦色柔软圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Oatmeal Soft Ribbed Half Zip Jumper",
    targetText: "燕麦色柔软罗纹半拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Off White Cotton Rich Half Zip Jumper",
    targetText: "米白高含棉半拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Off White Soft Crew Neck Jumper",
    targetText: "米白柔软圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Pearl Embellished High Neck Tunic",
    targetText: "珍珠装饰高领长款上衣",
  },
  {
    kind: "style",
    sourceText: "Petite Burgundy Statement Button Pleated Knitted Dress",
    targetText: "小个子版早红醒目纽扣百褶针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Petite Tipped Button Through Cardigan",
    targetText: "小个子版撞色边前开扣针织开衫",
  },
  {
    kind: "style",
    sourceText: "Petrol Blue Premium Pure Cotton Crew Neck Jumper",
    targetText: "石油蓝高品质纯棉圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Premium Pure Cotton Cable Crew Neck Jumper",
    targetText: "高品质纯棉麻花圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Premium Pure Cotton Cable Half Zip Jumper",
    targetText: "高品质纯棉麻花半拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Premium Pure Cotton Crew Neck Jumper",
    targetText: "高品质纯棉圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Premium Pure Cotton Half Zip Funnel Jumper",
    targetText: "高品质纯棉半拉链漏斗领针织衫",
  },
  {
    kind: "style",
    sourceText: "Premium Pure Cotton Knitted Cardigan",
    targetText: "高品质纯棉针织开衫",
  },
  {
    kind: "style",
    sourceText: "Premium Pure Cotton Knitted Tank",
    targetText: "高品质纯棉针织背心",
  },
  {
    kind: "style",
    sourceText: "Premium Pure Cotton V-neck Jumper",
    targetText: "高品质纯棉V领针织衫",
  },
  {
    kind: "style",
    sourceText: "Premium Pure Cotton Zip Thru Knit Jumper",
    targetText: "高品质纯棉全开拉链针织衫",
  },
  {
    kind: "style",
    sourceText: "Rib Detail High Neck Belted Knitted Dress",
    targetText: "罗纹细节高领系带针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Rust Premium Pure Cotton Half Zip Funnel Jumper",
    targetText: "铁锈色高品质纯棉半拉链漏斗领针织衫",
  },
  {
    kind: "style",
    sourceText: "Rust Premium Pure Cotton Knitted Tank",
    targetText: "铁锈色高品质纯棉针织背心",
  },
  {
    kind: "style",
    sourceText: "Statement Button Pleated Knitted Dress",
    targetText: "醒目纽扣百褶针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Taupe Knitted Long Sleeve Zip Neck Polo Shirt",
    targetText: "咖色针织长袖拉链领Polo衫",
  },
  {
    kind: "style",
    sourceText: "Taupe Long Sleeve Knitted Polo",
    targetText: "咖色长袖针织Polo衫",
  },
  {
    kind: "style",
    sourceText: "Teal Tipped Button Through Cardigan",
    targetText: "蓝绿色撞色边前开扣针织开衫",
  },
  {
    kind: "style",
    sourceText: "Tipped Belted Knitted Midi Dress",
    targetText: "撞色边系带针织中长连衣裙",
  },
  {
    kind: "style",
    sourceText: "Tipped Collar Jumper",
    targetText: "撞色边翻领针织衫",
  },
  {
    kind: "style",
    sourceText: "Tipped Crew Neck Knitted Dress",
    targetText: "撞色边圆领针织连衣裙",
  },
  {
    kind: "style",
    sourceText: "Tipped Pleated Hem Knitted Midi Dress",
    targetText: "撞色边百褶下摆针织中长连衣裙",
  },
  {
    kind: "style",
    sourceText: "Waffle Crew Neck Knitted Jumper",
    targetText: "华夫纹圆领针织衫",
  },
  {
    kind: "style",
    sourceText: "Whisky Brown Birdseye Stitch Crew Neck Jumper",
    targetText: "威士忌棕鸟眼针圆领针织衫",
  },
];

export const TRANSLATION_SEEDS: readonly TranslationEntryInput[] = [
  ...COLORS,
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
  // 旧版本曾使用 Customer Style ID 作为翻译键。现在统一按颜色或英文款式
  // 描述匹配，因此启动时清理遗留的 style_id 词条和待补充记录。
  await database
    .delete(translationEntries)
    .where(sql`${translationEntries.kind} = 'style_id'`);
  await database
    .delete(missingTranslations)
    .where(sql`${missingTranslations.kind} = 'style_id'`);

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
