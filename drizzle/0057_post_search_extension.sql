-- trigram indexes, so post search (content ILIKE '%q%', src/lib/server/search.ts) doesn't read
-- every post. pg_trgm ships with the postgres image and is a trusted extension
CREATE EXTENSION IF NOT EXISTS pg_trgm;
