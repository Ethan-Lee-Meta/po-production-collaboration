ALTER TABLE "wechat_miniapp_identities" ADD COLUMN "wechat_nickname" varchar(80);--> statement-breakpoint
ALTER TABLE "wechat_miniapp_identities" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "wechat_miniapp_identities_app_archived_index" ON "wechat_miniapp_identities" USING btree ("app_id","archived_at","last_seen_at");