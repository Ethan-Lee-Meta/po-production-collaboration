DROP INDEX "purchase_order_versions_source_file_unique";--> statement-breakpoint
CREATE INDEX "purchase_order_versions_source_file_index" ON "purchase_order_versions" USING btree ("source_file_id");