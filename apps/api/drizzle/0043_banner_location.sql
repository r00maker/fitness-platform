ALTER TABLE "banners" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "banners" ADD COLUMN "booked_within_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "banners" ADD CONSTRAINT "banners_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE set null ON UPDATE no action;