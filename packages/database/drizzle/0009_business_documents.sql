CREATE TABLE "purchase_order_document_data" (
	"purchase_order_id" uuid PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"data" jsonb NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_document_data_version_positive" CHECK ("purchase_order_document_data"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "trade_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" varchar(30) NOT NULL,
	"customer_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"data" jsonb NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trade_profiles_kind_valid" CHECK ("trade_profiles"."kind" in ('company', 'customer', 'consignee')),
	CONSTRAINT "trade_profiles_version_positive" CHECK ("trade_profiles"."version" > 0),
	CONSTRAINT "trade_profiles_customer_scope_valid" CHECK (("trade_profiles"."kind" = 'company' and "trade_profiles"."customer_id" is null) or ("trade_profiles"."kind" <> 'company' and "trade_profiles"."customer_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "purchase_order_document_data" ADD CONSTRAINT "purchase_order_document_data_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_document_data" ADD CONSTRAINT "purchase_order_document_data_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_document_data" ADD CONSTRAINT "purchase_order_document_data_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_document_data" ADD CONSTRAINT "purchase_order_document_data_po_customer_fk" FOREIGN KEY ("purchase_order_id","customer_id") REFERENCES "public"."purchase_orders"("id","customer_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_profiles" ADD CONSTRAINT "trade_profiles_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_profiles" ADD CONSTRAINT "trade_profiles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_profiles" ADD CONSTRAINT "trade_profiles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_document_data_po_customer_unique" ON "purchase_order_document_data" USING btree ("purchase_order_id","customer_id");--> statement-breakpoint
CREATE INDEX "purchase_order_document_data_customer_updated_index" ON "purchase_order_document_data" USING btree ("customer_id","updated_at");--> statement-breakpoint
CREATE INDEX "trade_profiles_kind_customer_index" ON "trade_profiles" USING btree ("kind","customer_id","active");