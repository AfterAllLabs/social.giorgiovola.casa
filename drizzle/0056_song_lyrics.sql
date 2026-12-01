CREATE TABLE "song_lyrics" (
	"deezer_id" bigint PRIMARY KEY NOT NULL,
	"plain" text,
	"synced" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
