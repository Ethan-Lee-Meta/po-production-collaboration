CREATE TABLE "login_throttle_buckets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dimension" varchar(20) NOT NULL,
	"key_hash" varchar(64) NOT NULL,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"window_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"blocked_until" timestamp with time zone,
	"last_failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "login_throttle_buckets_dimension_valid" CHECK ("login_throttle_buckets"."dimension" in ('ip', 'username', 'combination')),
	CONSTRAINT "login_throttle_buckets_failure_count_nonnegative" CHECK ("login_throttle_buckets"."failure_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "worker_heartbeats" (
	"worker_id" varchar(120) PRIMARY KEY NOT NULL,
	"process_started_at" timestamp with time zone NOT NULL,
	"heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"current_job_id" uuid,
	"current_execution_token" uuid,
	CONSTRAINT "worker_heartbeats_current_job_token_pair" CHECK (("worker_heartbeats"."current_job_id" is null and "worker_heartbeats"."current_execution_token" is null) or ("worker_heartbeats"."current_job_id" is not null and "worker_heartbeats"."current_execution_token" is not null))
);
--> statement-breakpoint
ALTER TABLE "comment_import_batches" ALTER COLUMN "generation_batch_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "comment_import_batches" ADD COLUMN "state" varchar(30) DEFAULT 'completed' NOT NULL;--> statement-breakpoint
ALTER TABLE "comment_import_batches" ADD COLUMN "failure_message" text;--> statement-breakpoint
ALTER TABLE "comment_import_batches" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
UPDATE "comment_import_batches" SET "completed_at" = "created_at" WHERE "completed_at" IS NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "kind" varchar(20) DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "execution_token" uuid;--> statement-breakpoint
ALTER TABLE "worker_heartbeats" ADD CONSTRAINT "worker_heartbeats_current_job_id_jobs_id_fk" FOREIGN KEY ("current_job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "login_throttle_buckets_dimension_key_unique" ON "login_throttle_buckets" USING btree ("dimension","key_hash");--> statement-breakpoint
CREATE INDEX "login_throttle_buckets_blocked_index" ON "login_throttle_buckets" USING btree ("blocked_until");--> statement-breakpoint
CREATE INDEX "login_throttle_buckets_last_failed_index" ON "login_throttle_buckets" USING btree ("last_failed_at");--> statement-breakpoint
CREATE INDEX "worker_heartbeats_heartbeat_index" ON "worker_heartbeats" USING btree ("heartbeat_at");--> statement-breakpoint
CREATE INDEX "comment_import_batches_state_created_index" ON "comment_import_batches" USING btree ("state","created_at");--> statement-breakpoint
ALTER TABLE "comment_import_batches" ADD CONSTRAINT "comment_import_batches_state_valid" CHECK ("comment_import_batches"."state" in ('queued', 'processing', 'completed', 'failed'));--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_kind_valid" CHECK ("sessions"."kind" in ('standard', 'remembered'));
