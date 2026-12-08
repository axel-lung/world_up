CREATE TYPE "public"."featured_kind" AS ENUM('region', 'department', 'unesco');--> statement-breakpoint
ALTER TYPE "public"."coin_reason" ADD VALUE 'riddle';--> statement-breakpoint
ALTER TYPE "public"."coin_reason" ADD VALUE 'geo_game';--> statement-breakpoint
CREATE TABLE "daily_geo_rounds" (
	"collection_id" integer NOT NULL,
	"day" date NOT NULL,
	"position" integer NOT NULL,
	"card_id" integer NOT NULL,
	CONSTRAINT "daily_geo_rounds_collection_id_day_position_pk" PRIMARY KEY("collection_id","day","position")
);
--> statement-breakpoint
CREATE TABLE "daily_riddles" (
	"collection_id" integer NOT NULL,
	"day" date NOT NULL,
	"card_id" integer NOT NULL,
	"decoy_ids" integer[] NOT NULL,
	"focus_x" double precision NOT NULL,
	"focus_y" double precision NOT NULL,
	CONSTRAINT "daily_riddles_collection_id_day_pk" PRIMARY KEY("collection_id","day")
);
--> statement-breakpoint
CREATE TABLE "featured_weeks" (
	"collection_id" integer NOT NULL,
	"week" date NOT NULL,
	"kind" "featured_kind" NOT NULL,
	"value" text,
	"share_per_million" integer NOT NULL,
	"planned" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "featured_weeks_collection_id_week_pk" PRIMARY KEY("collection_id","week"),
	CONSTRAINT "featured_weeks_share" CHECK ("featured_weeks"."share_per_million" >= 0 AND "featured_weeks"."share_per_million" <= 1000000)
);
--> statement-breakpoint
CREATE TABLE "geo_guesses" (
	"user_id" uuid NOT NULL,
	"collection_id" integer NOT NULL,
	"day" date NOT NULL,
	"position" integer NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"distance_metres" integer NOT NULL,
	"score" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "geo_guesses_user_id_collection_id_day_position_pk" PRIMARY KEY("user_id","collection_id","day","position")
);
--> statement-breakpoint
CREATE TABLE "riddle_attempts" (
	"user_id" uuid NOT NULL,
	"collection_id" integer NOT NULL,
	"day" date NOT NULL,
	"guesses" integer[] NOT NULL,
	"solved" boolean DEFAULT false NOT NULL,
	"finished_at" timestamp with time zone,
	"coins" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "riddle_attempts_user_id_collection_id_day_pk" PRIMARY KEY("user_id","collection_id","day")
);
--> statement-breakpoint
ALTER TABLE "game_rules" ADD COLUMN "featured_share_per_million" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "game_rules" ADD COLUMN "riddle_coins_first" integer DEFAULT 20 NOT NULL;--> statement-breakpoint
ALTER TABLE "game_rules" ADD COLUMN "riddle_coins_second" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "game_rules" ADD COLUMN "riddle_coins_third" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "game_rules" ADD COLUMN "geo_rounds_per_day" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "game_rules" ADD COLUMN "geo_points_per_coin" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "daily_geo_rounds" ADD CONSTRAINT "daily_geo_rounds_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_geo_rounds" ADD CONSTRAINT "daily_geo_rounds_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_riddles" ADD CONSTRAINT "daily_riddles_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_riddles" ADD CONSTRAINT "daily_riddles_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "featured_weeks" ADD CONSTRAINT "featured_weeks_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_guesses" ADD CONSTRAINT "geo_guesses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_guesses" ADD CONSTRAINT "geo_guesses_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_guesses" ADD CONSTRAINT "geo_guesses_round_fk" FOREIGN KEY ("collection_id","day","position") REFERENCES "public"."daily_geo_rounds"("collection_id","day","position") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "riddle_attempts" ADD CONSTRAINT "riddle_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "riddle_attempts" ADD CONSTRAINT "riddle_attempts_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "riddle_attempts" ADD CONSTRAINT "riddle_attempts_daily_fk" FOREIGN KEY ("collection_id","day") REFERENCES "public"."daily_riddles"("collection_id","day") ON DELETE no action ON UPDATE no action;