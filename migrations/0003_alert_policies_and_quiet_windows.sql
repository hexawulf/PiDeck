CREATE TABLE "alert_policies" (
	"id" integer PRIMARY KEY NOT NULL,
	"temperature_threshold" integer NOT NULL,
	"temperature_resolve_at" integer NOT NULL,
	"temperature_open_samples" integer NOT NULL,
	"disk_threshold" integer NOT NULL,
	"disk_resolve_at" integer NOT NULL,
	"disk_open_samples" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quiet_windows" (
	"id" serial PRIMARY KEY NOT NULL,
	"host_id" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "quiet_windows_host_end_idx" ON "quiet_windows" USING btree ("host_id","ends_at");