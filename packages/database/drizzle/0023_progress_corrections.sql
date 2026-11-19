CREATE TABLE "progress_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"field_key" varchar(100) NOT NULL,
	"stage_label" text NOT NULL,
	"field_label" text NOT NULL,
	"role_key" varchar(80) NOT NULL,
	"client_key" varchar(100) NOT NULL,
	"expected_version" integer NOT NULL,
	"change" jsonb NOT NULL,
	"source_event_id" uuid,
	"quantity_delta" integer,
	"before_value" jsonb,
	"after_value" jsonb,
	"status" varchar(16) NOT NULL,
	"reason" text NOT NULL,
	"review_reason" text,
	"decision_note" text,
	"requested_by" uuid NOT NULL,
	"reviewed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	CONSTRAINT "progress_corrections_status_valid" CHECK ("progress_corrections"."status" in ('pending','applied','rejected'))
);
--> statement-breakpoint
ALTER TABLE "progress_corrections" ADD CONSTRAINT "progress_corrections_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_corrections" ADD CONSTRAINT "progress_corrections_task_id_purchase_order_stage_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."purchase_order_stage_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_corrections" ADD CONSTRAINT "progress_corrections_source_event_id_status_events_id_fk" FOREIGN KEY ("source_event_id") REFERENCES "public"."status_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_corrections" ADD CONSTRAINT "progress_corrections_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_corrections" ADD CONSTRAINT "progress_corrections_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "progress_corrections_actor_key_unique" ON "progress_corrections" USING btree ("requested_by","client_key");--> statement-breakpoint
CREATE INDEX "progress_corrections_po_index" ON "progress_corrections" USING btree ("purchase_order_id","created_at");--> statement-breakpoint
CREATE INDEX "progress_corrections_entry_index" ON "progress_corrections" USING btree ("source_event_id");