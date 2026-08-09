CREATE TABLE "environment_instances" (
	"key" varchar(32) PRIMARY KEY NOT NULL,
	"instance_id" uuid NOT NULL,
	"environment" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"adopted_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "environment_instances_singleton" CHECK ("environment_instances"."key" = 'primary'),
	CONSTRAINT "environment_instances_environment_valid" CHECK ("environment_instances"."environment" ~ '^[a-z][a-z0-9-]*$')
);
--> statement-breakpoint
CREATE TABLE "reference_field_ownership" (
	"record_type" varchar(80) NOT NULL,
	"record_key" varchar(160) NOT NULL,
	"field_name" varchar(100) NOT NULL,
	"owner" varchar(30) DEFAULT 'seed' NOT NULL,
	"seed_value_hash" varchar(64),
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reference_field_ownership_record_type_record_key_field_name_pk" PRIMARY KEY("record_type","record_key","field_name"),
	CONSTRAINT "reference_field_ownership_owner_valid" CHECK ("reference_field_ownership"."owner" in ('seed', 'administrator')),
	CONSTRAINT "reference_field_ownership_hash_valid" CHECK ("reference_field_ownership"."seed_value_hash" is null or "reference_field_ownership"."seed_value_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "worker_heartbeats" ADD COLUMN "maintenance_operation_id" uuid;--> statement-breakpoint
ALTER TABLE "worker_heartbeats" ADD COLUMN "maintenance_observed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reference_field_ownership" ADD CONSTRAINT "reference_field_ownership_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "environment_instances_instance_unique" ON "environment_instances" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "reference_field_ownership_owner_index" ON "reference_field_ownership" USING btree ("owner","updated_at");--> statement-breakpoint
CREATE INDEX "worker_heartbeats_maintenance_index" ON "worker_heartbeats" USING btree ("maintenance_operation_id","maintenance_observed_at");--> statement-breakpoint
ALTER TABLE "worker_heartbeats" ADD CONSTRAINT "worker_heartbeats_maintenance_pair" CHECK (("worker_heartbeats"."maintenance_operation_id" is null and "worker_heartbeats"."maintenance_observed_at" is null) or ("worker_heartbeats"."maintenance_operation_id" is not null and "worker_heartbeats"."maintenance_observed_at" is not null));