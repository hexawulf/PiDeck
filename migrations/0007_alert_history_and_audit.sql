ALTER TABLE "alerts" ADD COLUMN "notification" text;--> statement-breakpoint
CREATE INDEX "alerts_started_at_idx" ON "alerts" USING btree ("started_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);