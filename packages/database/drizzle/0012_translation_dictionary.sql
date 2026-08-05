CREATE TABLE "translation_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kind" varchar(30) NOT NULL,
  "scope" varchar(160) DEFAULT 'global' NOT NULL,
  "customer_code" varchar(30),
  "source_text" text NOT NULL,
  "source_normalized" text NOT NULL,
  "target_text" text NOT NULL,
  "confidence" varchar(20) DEFAULT 'confirmed' NOT NULL,
  "notes" text,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "translation_entries_kind_check"
    CHECK ("kind" IN ('color', 'style', 'style_id')),
  CONSTRAINT "translation_entries_confidence_check"
    CHECK ("confidence" IN ('confirmed', 'review'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "translation_entries_identity_unique"
  ON "translation_entries" USING btree ("kind", "scope", "source_normalized");
--> statement-breakpoint
CREATE INDEX "translation_entries_kind_active_index"
  ON "translation_entries" USING btree ("kind", "active");
--> statement-breakpoint
CREATE INDEX "translation_entries_customer_index"
  ON "translation_entries" USING btree ("customer_code");
--> statement-breakpoint
CREATE TABLE "missing_translations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kind" varchar(30) NOT NULL,
  "scope" varchar(160) DEFAULT 'global' NOT NULL,
  "customer_code" varchar(30),
  "source_text" text NOT NULL,
  "source_normalized" text NOT NULL,
  "occurrence_count" integer DEFAULT 1 NOT NULL,
  "sample_style_id" varchar(120),
  "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "missing_translations_kind_check"
    CHECK ("kind" IN ('color', 'style', 'style_id')),
  CONSTRAINT "missing_translations_occurrence_count_check"
    CHECK ("occurrence_count" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "missing_translations_identity_unique"
  ON "missing_translations" USING btree ("kind", "scope", "source_normalized");
--> statement-breakpoint
CREATE INDEX "missing_translations_last_seen_index"
  ON "missing_translations" USING btree ("last_seen_at");
--> statement-breakpoint
CREATE INDEX "missing_translations_kind_index"
  ON "missing_translations" USING btree ("kind");
