CREATE TABLE "wechat_miniapp_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app_id" varchar(64) NOT NULL,
	"openid_hash" varchar(64) NOT NULL,
	"binding_code" varchar(32) NOT NULL,
	"user_id" uuid,
	"bound_by" uuid,
	"bound_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wechat_miniapp_identities" ADD CONSTRAINT "wechat_miniapp_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "wechat_miniapp_identities" ADD CONSTRAINT "wechat_miniapp_identities_bound_by_users_id_fk" FOREIGN KEY ("bound_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "wechat_miniapp_identities_app_openid_unique" ON "wechat_miniapp_identities" USING btree ("app_id","openid_hash");
--> statement-breakpoint
CREATE UNIQUE INDEX "wechat_miniapp_identities_binding_code_unique" ON "wechat_miniapp_identities" USING btree ("binding_code");
--> statement-breakpoint
CREATE UNIQUE INDEX "wechat_miniapp_identities_app_user_unique" ON "wechat_miniapp_identities" USING btree ("app_id","user_id");
--> statement-breakpoint
CREATE INDEX "wechat_miniapp_identities_last_seen_index" ON "wechat_miniapp_identities" USING btree ("last_seen_at");
--> statement-breakpoint
CREATE INDEX "wechat_miniapp_identities_user_index" ON "wechat_miniapp_identities" USING btree ("user_id");
