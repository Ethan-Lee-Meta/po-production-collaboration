ALTER TYPE "public"."progress_node_state" ADD VALUE 'skipped';--> statement-breakpoint
ALTER TYPE "public"."workflow_field_type" ADD VALUE 'date';--> statement-breakpoint
ALTER TYPE "public"."workflow_field_type" ADD VALUE 'datetime';--> statement-breakpoint
ALTER TYPE "public"."workflow_field_type" ADD VALUE 'image';--> statement-breakpoint
CREATE TABLE "purchase_order_stage_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"workflow_snapshot_id" uuid NOT NULL,
	"stage_key" varchar(100) NOT NULL,
	"stage_label" varchar(120) NOT NULL,
	"sequence" integer NOT NULL,
	"role_key" varchar(80) NOT NULL,
	"responsibility_key" varchar(100),
	"assignment_variant" varchar(20) DEFAULT 'default' NOT NULL,
	"assignee_user_id" uuid,
	"state" "progress_node_state" DEFAULT 'locked' NOT NULL,
	"released_quantity" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"skip_reason" text,
	"ready_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_stage_tasks_sequence_positive" CHECK ("purchase_order_stage_tasks"."sequence" > 0),
	CONSTRAINT "purchase_order_stage_tasks_released_nonnegative" CHECK ("purchase_order_stage_tasks"."released_quantity" >= 0),
	CONSTRAINT "purchase_order_stage_tasks_version_nonnegative" CHECK ("purchase_order_stage_tasks"."version" >= 0),
	CONSTRAINT "purchase_order_stage_tasks_variant_valid" CHECK ("purchase_order_stage_tasks"."assignment_variant" in ('default', 'odd', 'even'))
);
--> statement-breakpoint
CREATE TABLE "special_process_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"workflow_snapshot_id" uuid NOT NULL,
	"required" boolean NOT NULL,
	"reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "special_process_decisions_version_positive" CHECK ("special_process_decisions"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "workflow_responsibility_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"responsibility_key" varchar(100) NOT NULL,
	"variant" varchar(20) DEFAULT 'default' NOT NULL,
	"role_key" varchar(80) NOT NULL,
	"user_id" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_responsibility_variant_valid" CHECK ("workflow_responsibility_assignments"."variant" in ('default', 'odd', 'even'))
);
--> statement-breakpoint
ALTER TABLE "workflow_template_versions" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_workflow_snapshots_id_po_unique" ON "purchase_order_workflow_snapshots" USING btree ("id","purchase_order_id");--> statement-breakpoint
ALTER TABLE "purchase_order_stage_tasks" ADD CONSTRAINT "purchase_order_stage_tasks_assignee_user_id_users_id_fk" FOREIGN KEY ("assignee_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_stage_tasks" ADD CONSTRAINT "purchase_order_stage_tasks_snapshot_po_fk" FOREIGN KEY ("workflow_snapshot_id","purchase_order_id") REFERENCES "public"."purchase_order_workflow_snapshots"("id","purchase_order_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "special_process_decisions" ADD CONSTRAINT "special_process_decisions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "special_process_decisions" ADD CONSTRAINT "special_process_decisions_snapshot_po_fk" FOREIGN KEY ("workflow_snapshot_id","purchase_order_id") REFERENCES "public"."purchase_order_workflow_snapshots"("id","purchase_order_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_responsibility_assignments" ADD CONSTRAINT "workflow_responsibility_assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_responsibility_assignments" ADD CONSTRAINT "workflow_responsibility_assignments_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_stage_tasks_snapshot_stage_unique" ON "purchase_order_stage_tasks" USING btree ("workflow_snapshot_id","stage_key");--> statement-breakpoint
CREATE INDEX "purchase_order_stage_tasks_assignee_state_index" ON "purchase_order_stage_tasks" USING btree ("assignee_user_id","state","updated_at");--> statement-breakpoint
CREATE INDEX "purchase_order_stage_tasks_po_sequence_index" ON "purchase_order_stage_tasks" USING btree ("purchase_order_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "special_process_decisions_snapshot_unique" ON "special_process_decisions" USING btree ("workflow_snapshot_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_responsibility_key_variant_unique" ON "workflow_responsibility_assignments" USING btree ("responsibility_key","variant");--> statement-breakpoint
CREATE INDEX "workflow_responsibility_user_index" ON "workflow_responsibility_assignments" USING btree ("user_id");
