CREATE INDEX "posts_user_created" ON "posts" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "posts_reply_to" ON "posts" USING btree ("reply_to");--> statement-breakpoint
CREATE INDEX "posts_content_trgm" ON "posts" USING gin ("content" gin_trgm_ops);