CREATE TABLE "songs" (
	"deezer_id" bigint PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"artist" text NOT NULL,
	"album" text,
	"duration_ms" integer NOT NULL,
	"explicit" boolean DEFAULT false NOT NULL,
	"cover" text,
	"isrc" text,
	"preview_url" text,
	"preview_expires_at" timestamp with time zone,
	"lyrics_plain" text,
	"lyrics_synced" text,
	"lyrics_checked_at" timestamp with time zone,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "group_messages" ADD COLUMN "song" jsonb;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "song" jsonb;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "song" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "profile_song" jsonb;--> statement-breakpoint
CREATE INDEX "songs_fetched_at" ON "songs" USING btree ("fetched_at");