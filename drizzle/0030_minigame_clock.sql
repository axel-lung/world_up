ALTER TABLE "geo_guesses" ALTER COLUMN "latitude" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "geo_guesses" ALTER COLUMN "longitude" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "geo_guesses" ALTER COLUMN "distance_metres" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "geo_guesses" ALTER COLUMN "score" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "game_rules" ADD COLUMN "minigame_round_seconds" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "geo_guesses" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "riddle_attempts" ADD COLUMN "timeouts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "riddle_attempts" ADD COLUMN "step_started_at" timestamp with time zone;--> statement-breakpoint
-- The mini-games' clock (decided on 2026-12-09): 30 seconds a step of the
-- riddle or a photo of the map game. The guesses placed before it are
-- finished when they were made.
UPDATE "geo_guesses" SET "finished_at" = "created_at" WHERE "finished_at" IS NULL;
