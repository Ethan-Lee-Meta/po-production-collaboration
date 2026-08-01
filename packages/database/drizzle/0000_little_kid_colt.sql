CREATE TYPE "public"."generation_state" AS ENUM('validating', 'queued', 'processing', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."job_state" AS ENUM('queued', 'processing', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."progress_node_state" AS ENUM('locked', 'ready', 'partial', 'complete', 'closed');--> statement-breakpoint
CREATE TYPE "public"."purchase_order_state" AS ENUM('draft', 'review', 'active', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."source_file_state" AS ENUM('uploaded', 'queued', 'processing', 'review', 'accepted', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."user_state" AS ENUM('active', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."workflow_field_type" AS ENUM('text', 'number', 'boolean');--> statement-breakpoint
CREATE TYPE "public"."workflow_version_state" AS ENUM('draft', 'published', 'retired');--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid,
	"purchase_order_id" uuid,
	"actor_id" uuid,
	"action" varchar(120) NOT NULL,
	"entity_type" varchar(100) NOT NULL,
	"entity_id" uuid,
	"old_value" jsonb,
	"new_value" jsonb,
	"reason" text,
	"request_id" varchar(100),
	"source_client" varchar(50) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(30) NOT NULL,
	"name" varchar(120) NOT NULL,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"default_currency" varchar(3),
	"parser_key" varchar(100),
	"document_settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"generation_batch_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"round" integer NOT NULL,
	"content" text NOT NULL,
	"source_file_id" uuid,
	"imported_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comments_round_positive" CHECK ("comments"."round" > 0)
);
--> statement-breakpoint
CREATE TABLE "document_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" varchar(100) NOT NULL,
	"version" integer NOT NULL,
	"title" varchar(160) NOT NULL,
	"category" varchar(80) NOT NULL,
	"availability" varchar(30) DEFAULT 'reserved' NOT NULL,
	"rules" jsonb NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_templates_version_positive" CHECK ("document_templates"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "generated_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"generation_batch_id" uuid NOT NULL,
	"customer_id" uuid,
	"filename" text NOT NULL,
	"storage_key" text NOT NULL,
	"media_type" varchar(150) NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generated_files_size_nonnegative" CHECK ("generated_files"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "generation_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL,
	"customer_id" uuid,
	"customer_scope" jsonb NOT NULL,
	"filter_snapshot" jsonb NOT NULL,
	"validation_result" jsonb NOT NULL,
	"data_cutoff_at" timestamp with time zone NOT NULL,
	"state" "generation_state" DEFAULT 'validating' NOT NULL,
	"requested_by" uuid NOT NULL,
	"failure_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "generation_purchase_orders" (
	"generation_batch_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"purchase_order_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generation_purchase_orders_generation_batch_id_purchase_order_id_pk" PRIMARY KEY("generation_batch_id","purchase_order_id"),
	CONSTRAINT "generation_purchase_orders_version_positive" CHECK ("generation_purchase_orders"."purchase_order_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" varchar(80) NOT NULL,
	"name" varchar(120) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_roles" (
	"user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_roles_user_id_role_id_pk" PRIMARY KEY("user_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" varchar(100) NOT NULL,
	"display_name" varchar(120) NOT NULL,
	"password_hash" varchar(255) NOT NULL,
	"state" "user_state" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "idempotency_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"principal_key" varchar(120) NOT NULL,
	"scope" varchar(120) NOT NULL,
	"key" varchar(160) NOT NULL,
	"request_hash" varchar(64) NOT NULL,
	"response_status" integer,
	"response_body" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "idempotency_records_response_status_valid" CHECK ("idempotency_records"."response_status" is null or ("idempotency_records"."response_status" >= 100 and "idempotency_records"."response_status" <= 599))
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" varchar(100) NOT NULL,
	"state" "job_state" DEFAULT 'queued' NOT NULL,
	"payload" jsonb NOT NULL,
	"result" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"locked_by" varchar(120),
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "jobs_attempts_nonnegative" CHECK ("jobs"."attempts" >= 0),
	CONSTRAINT "jobs_max_attempts_positive" CHECK ("jobs"."max_attempts" > 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_order_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"source_file_id" uuid,
	"semantic_fingerprint" varchar(64) NOT NULL,
	"snapshot" jsonb NOT NULL,
	"field_sources" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"change_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_versions_version_positive" CHECK ("purchase_order_versions"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"po_number" varchar(100) NOT NULL,
	"batch_number" varchar(30) NOT NULL,
	"customer_style" varchar(120) NOT NULL,
	"description_original" text,
	"description_zh" text NOT NULL,
	"color_original" varchar(120),
	"color_zh" varchar(120) NOT NULL,
	"destination_country" varchar(2) NOT NULL,
	"destination_address" text,
	"freight_method_original" varchar(120),
	"freight_method_zh" varchar(120),
	"currency" varchar(3),
	"unit_price" numeric(16, 4),
	"ordered_quantity" integer NOT NULL,
	"order_date" date NOT NULL,
	"ex_factory_date" date NOT NULL,
	"state" "purchase_order_state" DEFAULT 'draft' NOT NULL,
	"current_version" integer DEFAULT 1 NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"extra_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancellation_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_orders_quantity_positive" CHECK ("purchase_orders"."ordered_quantity" > 0),
	CONSTRAINT "purchase_orders_version_positive" CHECK ("purchase_orders"."current_version" > 0),
	CONSTRAINT "purchase_orders_row_version_positive" CHECK ("purchase_orders"."row_version" > 0),
	CONSTRAINT "purchase_orders_batch_format" CHECK ("purchase_orders"."batch_number" ~ '^K[0-9]+$')
);
--> statement-breakpoint
CREATE TABLE "source_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid,
	"purchase_order_id" uuid,
	"sha256" varchar(64) NOT NULL,
	"original_name" text NOT NULL,
	"stored_name" text NOT NULL,
	"storage_key" text NOT NULL,
	"media_type" varchar(150) NOT NULL,
	"size_bytes" integer NOT NULL,
	"state" "source_file_state" DEFAULT 'uploaded' NOT NULL,
	"parser_key" varchar(100),
	"parser_version" varchar(30),
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_files_size_nonnegative" CHECK ("source_files"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_order_workflow_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"workflow_version_id" uuid NOT NULL,
	"definition" jsonb NOT NULL,
	"activated_by" uuid,
	"activated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "status_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"status_value_id" uuid NOT NULL,
	"stage_key" varchar(100) NOT NULL,
	"field_key" varchar(100) NOT NULL,
	"event_type" varchar(80) NOT NULL,
	"old_value" jsonb,
	"new_value" jsonb,
	"quantity_delta" integer,
	"cumulative_quantity" integer,
	"released_quantity" integer,
	"actor_id" uuid,
	"source_client" varchar(50) NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_events_cumulative_nonnegative" CHECK ("status_events"."cumulative_quantity" is null or "status_events"."cumulative_quantity" >= 0),
	CONSTRAINT "status_events_released_nonnegative" CHECK ("status_events"."released_quantity" is null or "status_events"."released_quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "status_values" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"workflow_snapshot_id" uuid NOT NULL,
	"stage_key" varchar(100) NOT NULL,
	"field_key" varchar(100) NOT NULL,
	"value" jsonb,
	"numeric_value" integer,
	"state" "progress_node_state" DEFAULT 'locked' NOT NULL,
	"manually_completed" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_values_numeric_value_nonnegative" CHECK ("status_values"."numeric_value" is null or "status_values"."numeric_value" >= 0),
	CONSTRAINT "status_values_version_nonnegative" CHECK ("status_values"."version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "workflow_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stage_id" uuid NOT NULL,
	"key" varchar(100) NOT NULL,
	"label" varchar(160) NOT NULL,
	"type" "workflow_field_type" NOT NULL,
	"sequence" integer NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"controls_release" boolean DEFAULT false NOT NULL,
	"unit" varchar(30),
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "workflow_fields_sequence_nonnegative" CHECK ("workflow_fields"."sequence" >= 0)
);
--> statement-breakpoint
CREATE TABLE "workflow_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workflow_version_id" uuid NOT NULL,
	"key" varchar(100) NOT NULL,
	"label" varchar(120) NOT NULL,
	"role_key" varchar(80) NOT NULL,
	"sequence" integer NOT NULL,
	"assignment_strategy" varchar(80) DEFAULT 'role' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "workflow_stages_sequence_nonnegative" CHECK ("workflow_stages"."sequence" >= 0)
);
--> statement-breakpoint
CREATE TABLE "workflow_template_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"state" "workflow_version_state" DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_template_versions_version_positive" CHECK ("workflow_template_versions"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "workflow_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(80) NOT NULL,
	"name" varchar(120) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_generation_batch_id_generation_batches_id_fk" FOREIGN KEY ("generation_batch_id") REFERENCES "public"."generation_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_source_file_id_source_files_id_fk" FOREIGN KEY ("source_file_id") REFERENCES "public"."source_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_imported_by_users_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_files" ADD CONSTRAINT "generated_files_generation_batch_id_generation_batches_id_fk" FOREIGN KEY ("generation_batch_id") REFERENCES "public"."generation_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_files" ADD CONSTRAINT "generated_files_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_batches" ADD CONSTRAINT "generation_batches_template_id_document_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."document_templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_batches" ADD CONSTRAINT "generation_batches_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_batches" ADD CONSTRAINT "generation_batches_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_purchase_orders" ADD CONSTRAINT "generation_purchase_orders_generation_batch_id_generation_batches_id_fk" FOREIGN KEY ("generation_batch_id") REFERENCES "public"."generation_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_purchase_orders" ADD CONSTRAINT "generation_purchase_orders_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_versions" ADD CONSTRAINT "purchase_order_versions_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_versions" ADD CONSTRAINT "purchase_order_versions_source_file_id_source_files_id_fk" FOREIGN KEY ("source_file_id") REFERENCES "public"."source_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_versions" ADD CONSTRAINT "purchase_order_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_files" ADD CONSTRAINT "source_files_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_files" ADD CONSTRAINT "source_files_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_files" ADD CONSTRAINT "source_files_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_workflow_snapshots" ADD CONSTRAINT "purchase_order_workflow_snapshots_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_workflow_snapshots" ADD CONSTRAINT "purchase_order_workflow_snapshots_workflow_version_id_workflow_template_versions_id_fk" FOREIGN KEY ("workflow_version_id") REFERENCES "public"."workflow_template_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_workflow_snapshots" ADD CONSTRAINT "purchase_order_workflow_snapshots_activated_by_users_id_fk" FOREIGN KEY ("activated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_events" ADD CONSTRAINT "status_events_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_events" ADD CONSTRAINT "status_events_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_events" ADD CONSTRAINT "status_events_status_value_id_status_values_id_fk" FOREIGN KEY ("status_value_id") REFERENCES "public"."status_values"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_events" ADD CONSTRAINT "status_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_values" ADD CONSTRAINT "status_values_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_values" ADD CONSTRAINT "status_values_workflow_snapshot_id_purchase_order_workflow_snapshots_id_fk" FOREIGN KEY ("workflow_snapshot_id") REFERENCES "public"."purchase_order_workflow_snapshots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_values" ADD CONSTRAINT "status_values_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_fields" ADD CONSTRAINT "workflow_fields_stage_id_workflow_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."workflow_stages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_stages" ADD CONSTRAINT "workflow_stages_workflow_version_id_workflow_template_versions_id_fk" FOREIGN KEY ("workflow_version_id") REFERENCES "public"."workflow_template_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_template_versions" ADD CONSTRAINT "workflow_template_versions_template_id_workflow_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."workflow_templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_template_versions" ADD CONSTRAINT "workflow_template_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_events_po_created_index" ON "audit_events" USING btree ("purchase_order_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_events_customer_created_index" ON "audit_events" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_events_actor_created_index" ON "audit_events" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_code_unique" ON "customers" USING btree ("code");--> statement-breakpoint
CREATE INDEX "customers_name_index" ON "customers" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "comments_batch_customer_po_round_unique" ON "comments" USING btree ("generation_batch_id","customer_id","purchase_order_id","round");--> statement-breakpoint
CREATE INDEX "comments_po_created_index" ON "comments" USING btree ("purchase_order_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "document_templates_key_version_unique" ON "document_templates" USING btree ("key","version");--> statement-breakpoint
CREATE UNIQUE INDEX "generated_files_storage_key_unique" ON "generated_files" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "generated_files_batch_index" ON "generated_files" USING btree ("generation_batch_id");--> statement-breakpoint
CREATE INDEX "generation_batches_state_created_index" ON "generation_batches" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "generation_batches_customer_created_index" ON "generation_batches" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "roles_key_unique" ON "roles" USING btree ("key");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_unique" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_expires_index" ON "sessions" USING btree ("user_id","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_unique" ON "users" USING btree ("username");--> statement-breakpoint
CREATE UNIQUE INDEX "idempotency_records_principal_scope_key_unique" ON "idempotency_records" USING btree ("principal_key","scope","key");--> statement-breakpoint
CREATE INDEX "idempotency_records_expires_index" ON "idempotency_records" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "jobs_claim_index" ON "jobs" USING btree ("state","available_at","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_versions_po_version_unique" ON "purchase_order_versions" USING btree ("purchase_order_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_versions_source_file_unique" ON "purchase_order_versions" USING btree ("source_file_id");--> statement-breakpoint
CREATE INDEX "purchase_order_versions_fingerprint_index" ON "purchase_order_versions" USING btree ("semantic_fingerprint");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_orders_customer_po_unique" ON "purchase_orders" USING btree ("customer_id","po_number");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_orders_batch_number_unique" ON "purchase_orders" USING btree ("batch_number");--> statement-breakpoint
CREATE INDEX "purchase_orders_customer_state_index" ON "purchase_orders" USING btree ("customer_id","state");--> statement-breakpoint
CREATE INDEX "purchase_orders_ex_factory_date_index" ON "purchase_orders" USING btree ("ex_factory_date");--> statement-breakpoint
CREATE INDEX "purchase_orders_updated_at_index" ON "purchase_orders" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "source_files_sha256_unique" ON "source_files" USING btree ("sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "source_files_storage_key_unique" ON "source_files" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "source_files_customer_created_index" ON "source_files" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_workflow_snapshots_po_unique" ON "purchase_order_workflow_snapshots" USING btree ("purchase_order_id");--> statement-breakpoint
CREATE INDEX "status_events_po_created_index" ON "status_events" USING btree ("purchase_order_id","created_at");--> statement-breakpoint
CREATE INDEX "status_events_customer_created_index" ON "status_events" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "status_values_snapshot_field_unique" ON "status_values" USING btree ("workflow_snapshot_id","field_key");--> statement-breakpoint
CREATE INDEX "status_values_po_stage_index" ON "status_values" USING btree ("purchase_order_id","stage_key");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_fields_stage_key_unique" ON "workflow_fields" USING btree ("stage_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_fields_stage_sequence_unique" ON "workflow_fields" USING btree ("stage_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_stages_version_key_unique" ON "workflow_stages" USING btree ("workflow_version_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_stages_version_sequence_unique" ON "workflow_stages" USING btree ("workflow_version_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_template_versions_template_version_unique" ON "workflow_template_versions" USING btree ("template_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_templates_code_unique" ON "workflow_templates" USING btree ("code");