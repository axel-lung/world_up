CREATE TYPE "public"."challenge_kind" AS ENUM('packs_opened', 'days_played', 'new_cards', 'rarity_drawn', 'duplicates_resold', 'fusions', 'trades_completed', 'visits');--> statement-breakpoint
ALTER TYPE "public"."coin_reason" ADD VALUE 'challenge';--> statement-breakpoint
CREATE TABLE "challenge_claims" (
	"user_id" uuid NOT NULL,
	"collection_id" integer NOT NULL,
	"week" date NOT NULL,
	"position" integer NOT NULL,
	"claimed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "challenge_claims_user_id_collection_id_week_position_pk" PRIMARY KEY("user_id","collection_id","week","position")
);
--> statement-breakpoint
CREATE TABLE "challenges" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "challenges_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"collection_id" integer NOT NULL,
	"code" text NOT NULL,
	"kind" "challenge_kind" NOT NULL,
	"threshold" integer NOT NULL,
	"rarity" "rarity",
	"reward_coins" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "challenges_positive" CHECK ("challenges"."threshold" > 0 AND "challenges"."reward_coins" >= 0)
);
--> statement-breakpoint
CREATE TABLE "fusion_costs" (
	"collection_id" integer NOT NULL,
	"rarity" "rarity" NOT NULL,
	"copies" integer NOT NULL,
	CONSTRAINT "fusion_costs_collection_id_rarity_pk" PRIMARY KEY("collection_id","rarity"),
	CONSTRAINT "fusion_costs_positive" CHECK ("fusion_costs"."copies" > 0)
);
--> statement-breakpoint
CREATE TABLE "fusions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "fusions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"collection_id" integer NOT NULL,
	"rarity" "rarity" NOT NULL,
	"card_id" integer NOT NULL,
	"is_new" boolean NOT NULL,
	"consumed" jsonb NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "weekly_challenges" (
	"collection_id" integer NOT NULL,
	"week" date NOT NULL,
	"position" integer NOT NULL,
	"challenge_id" integer,
	"kind" "challenge_kind" NOT NULL,
	"threshold" integer NOT NULL,
	"rarity" "rarity",
	"reward_coins" integer NOT NULL,
	CONSTRAINT "weekly_challenges_collection_id_week_position_pk" PRIMARY KEY("collection_id","week","position")
);
--> statement-breakpoint
ALTER TABLE "game_rules" ADD COLUMN "challenges_per_week" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "game_rules" ADD COLUMN "challenge_bonus_packs" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "challenge_claims" ADD CONSTRAINT "challenge_claims_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge_claims" ADD CONSTRAINT "challenge_claims_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge_claims" ADD CONSTRAINT "challenge_claims_weekly_fk" FOREIGN KEY ("collection_id","week","position") REFERENCES "public"."weekly_challenges"("collection_id","week","position") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenges" ADD CONSTRAINT "challenges_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fusion_costs" ADD CONSTRAINT "fusion_costs_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fusions" ADD CONSTRAINT "fusions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fusions" ADD CONSTRAINT "fusions_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fusions" ADD CONSTRAINT "fusions_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_challenges" ADD CONSTRAINT "weekly_challenges_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_challenges" ADD CONSTRAINT "weekly_challenges_challenge_id_challenges_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."challenges"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "challenges_collection_code_key" ON "challenges" USING btree ("collection_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "fusions_user_key" ON "fusions" USING btree ("user_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "fusions_user_created_at_idx" ON "fusions" USING btree ("user_id","created_at");