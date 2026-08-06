CREATE TABLE "style_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"workflow_snapshot_id" uuid NOT NULL,
	"status_value_id" uuid NOT NULL,
	"source" varchar(20) NOT NULL,
	"original_name" text NOT NULL,
	"storage_key" text NOT NULL,
	"media_type" varchar(100) NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "style_images_source_check" CHECK ("style_images"."source" in ('import', 'manual')),
	CONSTRAINT "style_images_size_check" CHECK ("style_images"."size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "style_images" ADD CONSTRAINT "style_images_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "style_images" ADD CONSTRAINT "style_images_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "style_images" ADD CONSTRAINT "style_images_workflow_snapshot_id_purchase_order_workflow_snapshots_id_fk" FOREIGN KEY ("workflow_snapshot_id") REFERENCES "public"."purchase_order_workflow_snapshots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "style_images" ADD CONSTRAINT "style_images_status_value_id_status_values_id_fk" FOREIGN KEY ("status_value_id") REFERENCES "public"."status_values"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "style_images" ADD CONSTRAINT "style_images_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "style_images_purchase_order_created_idx" ON "style_images" USING btree ("purchase_order_id","created_at");--> statement-breakpoint
CREATE INDEX "style_images_snapshot_idx" ON "style_images" USING btree ("workflow_snapshot_id");--> statement-breakpoint
CREATE INDEX "style_images_status_value_idx" ON "style_images" USING btree ("status_value_id");--> statement-breakpoint
CREATE INDEX "style_images_sha256_idx" ON "style_images" USING btree ("sha256");