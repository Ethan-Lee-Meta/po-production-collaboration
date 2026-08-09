CREATE TABLE "customer_profile_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid,
	"customer_code" varchar(30),
	"role" varchar(30) NOT NULL,
	"proposed_data" jsonb NOT NULL,
	"deduplication_key" varchar(64) NOT NULL,
	"confidence" real NOT NULL,
	"status" varchar(30) DEFAULT 'pending' NOT NULL,
	"source_file_id" uuid,
	"source_original_name" text,
	"parser_key" varchar(100),
	"parser_version" varchar(50),
	"field_sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"match_evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"target_profile_id" uuid,
	"decision_reason" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_profile_candidates_role_valid" CHECK ("customer_profile_candidates"."role" in ('customer', 'consignee', 'notify_party')),
	CONSTRAINT "customer_profile_candidates_status_valid" CHECK ("customer_profile_candidates"."status" in ('pending', 'accepted', 'merged', 'rejected')),
	CONSTRAINT "customer_profile_candidates_confidence_valid" CHECK ("customer_profile_candidates"."confidence" >= 0 and "customer_profile_candidates"."confidence" <= 1),
	CONSTRAINT "customer_profile_candidates_version_positive" CHECK ("customer_profile_candidates"."version" > 0),
	CONSTRAINT "customer_profile_candidates_data_nonempty" CHECK (jsonb_typeof("customer_profile_candidates"."proposed_data") = 'object' and "customer_profile_candidates"."proposed_data" <> '{}'::jsonb)
);
--> statement-breakpoint
ALTER TABLE "trade_profiles" DROP CONSTRAINT "trade_profiles_kind_valid";--> statement-breakpoint
ALTER TABLE "trade_profiles" ADD COLUMN "is_default" boolean DEFAULT false NOT NULL;--> statement-breakpoint
WITH "unambiguous_profiles" AS (
	SELECT "customer_id", "kind", (array_agg("id" ORDER BY "created_at", "id"))[1] AS "profile_id"
	FROM "trade_profiles"
	WHERE "active" = true
		AND "customer_id" IS NOT NULL
		AND "kind" IN ('customer', 'consignee')
	GROUP BY "customer_id", "kind"
	HAVING count(*) = 1
)
UPDATE "trade_profiles" AS "profile"
SET "is_default" = true
FROM "unambiguous_profiles" AS "candidate"
WHERE "profile"."id" = "candidate"."profile_id";--> statement-breakpoint
ALTER TABLE "customer_profile_candidates" ADD CONSTRAINT "customer_profile_candidates_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_profile_candidates" ADD CONSTRAINT "customer_profile_candidates_source_file_id_source_files_id_fk" FOREIGN KEY ("source_file_id") REFERENCES "public"."source_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_profile_candidates" ADD CONSTRAINT "customer_profile_candidates_target_profile_id_trade_profiles_id_fk" FOREIGN KEY ("target_profile_id") REFERENCES "public"."trade_profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_profile_candidates" ADD CONSTRAINT "customer_profile_candidates_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_profile_candidates_customer_status_index" ON "customer_profile_candidates" USING btree ("customer_id","status","created_at");--> statement-breakpoint
CREATE INDEX "customer_profile_candidates_source_index" ON "customer_profile_candidates" USING btree ("source_file_id");--> statement-breakpoint
CREATE INDEX "customer_profile_candidates_status_created_index" ON "customer_profile_candidates" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_profile_candidates_pending_dedupe_unique" ON "customer_profile_candidates" USING btree ("deduplication_key") WHERE "customer_profile_candidates"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "trade_profiles_active_default_unique" ON "trade_profiles" USING btree ("customer_id","kind") WHERE "trade_profiles"."active" = true and "trade_profiles"."is_default" = true and "trade_profiles"."customer_id" is not null;--> statement-breakpoint
ALTER TABLE "trade_profiles" ADD CONSTRAINT "trade_profiles_default_scope_valid" CHECK ("trade_profiles"."is_default" = false or ("trade_profiles"."active" = true and "trade_profiles"."kind" <> 'company' and "trade_profiles"."customer_id" is not null));--> statement-breakpoint
ALTER TABLE "trade_profiles" ADD CONSTRAINT "trade_profiles_kind_valid" CHECK ("trade_profiles"."kind" in ('company', 'customer', 'consignee', 'notify_party'));
