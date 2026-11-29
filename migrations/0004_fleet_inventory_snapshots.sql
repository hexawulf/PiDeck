CREATE TABLE "fleet_inventory_snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"host_id" text NOT NULL,
	"captured_at" timestamp with time zone NOT NULL,
	"fingerprint" text NOT NULL,
	"os" text,
	"kernel" text,
	"architecture" text,
	"version" text,
	"protocol_version" integer,
	"capabilities" jsonb NOT NULL,
	"services" jsonb,
	"docker_count" integer,
	"pm2_count" integer
);
--> statement-breakpoint
CREATE INDEX "fleet_inventory_host_captured_idx" ON "fleet_inventory_snapshots" USING btree ("host_id","captured_at" DESC NULLS LAST);