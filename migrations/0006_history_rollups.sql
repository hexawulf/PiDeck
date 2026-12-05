CREATE TABLE "historical_rollups" (
	"id" serial PRIMARY KEY NOT NULL,
	"host_id" text NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"samples" integer NOT NULL,
	"cpu_avg" integer,
	"cpu_max" integer,
	"memory_avg" integer,
	"memory_max" integer,
	"temperature_avg" integer,
	"temperature_max" integer,
	"disk_read_avg" integer,
	"disk_read_max" integer,
	"disk_write_avg" integer,
	"disk_write_max" integer,
	"network_rx_avg" integer,
	"network_rx_max" integer,
	"network_tx_avg" integer,
	"network_tx_max" integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX "historical_rollups_host_hour_uniq" ON "historical_rollups" USING btree ("host_id","hour");