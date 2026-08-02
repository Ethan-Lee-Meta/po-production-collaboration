CREATE TABLE "comment_import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"generation_batch_id" uuid NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"original_name" text NOT NULL,
	"storage_key" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"result" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"imported_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comment_import_batches_size_positive" CHECK ("comment_import_batches"."size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "comment_import_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "comment_import_batches" ADD CONSTRAINT "comment_import_batches_generation_batch_id_generation_batches_id_fk" FOREIGN KEY ("generation_batch_id") REFERENCES "public"."generation_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_import_batches" ADD CONSTRAINT "comment_import_batches_imported_by_users_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "comment_import_batches_sha256_unique" ON "comment_import_batches" USING btree ("sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "comment_import_batches_storage_key_unique" ON "comment_import_batches" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "comment_import_batches_generation_index" ON "comment_import_batches" USING btree ("generation_batch_id","created_at");--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_comment_import_batch_id_comment_import_batches_id_fk" FOREIGN KEY ("comment_import_batch_id") REFERENCES "public"."comment_import_batches"("id") ON DELETE restrict ON UPDATE no action;