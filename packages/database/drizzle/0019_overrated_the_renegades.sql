CREATE INDEX "audit_events_created_index" ON "audit_events" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "audit_events_source_created_index" ON "audit_events" USING btree ("source_client","created_at");--> statement-breakpoint
CREATE INDEX "status_events_created_index" ON "status_events" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "status_events_actor_created_index" ON "status_events" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "status_events_source_created_index" ON "status_events" USING btree ("source_client","created_at");