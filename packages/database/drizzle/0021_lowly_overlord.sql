CREATE TABLE "wechat_miniapp_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app_id" varchar(64) NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"display_name" varchar(120) NOT NULL,
	"role_keys" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"claimed_by_identity_id" uuid,
	"claimed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "wechat_miniapp_invitations" ADD CONSTRAINT "wechat_miniapp_invitations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wechat_miniapp_invitations" ADD CONSTRAINT "wechat_miniapp_invitations_claimed_by_identity_id_wechat_miniapp_identities_id_fk" FOREIGN KEY ("claimed_by_identity_id") REFERENCES "public"."wechat_miniapp_identities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wechat_miniapp_invitations_token_hash_unique" ON "wechat_miniapp_invitations" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "wechat_miniapp_invitations_app_created_index" ON "wechat_miniapp_invitations" USING btree ("app_id","created_at");--> statement-breakpoint
CREATE INDEX "wechat_miniapp_invitations_expiry_index" ON "wechat_miniapp_invitations" USING btree ("expires_at");