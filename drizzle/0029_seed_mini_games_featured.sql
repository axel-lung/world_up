-- Featured packs (decided on 2026-12-08): for the launch collection, a
-- quarter of each card's draw is made among the week's featured monuments of
-- its rarity. The column's default stays 0, so that a new collection draws
-- as before until /admin/rules turns the rotation on. The riddle's and the
-- map game's coins take their column defaults. All editable at /admin/rules.
UPDATE "game_rules" SET "featured_share_per_million" = 250000
FROM "collections" c
WHERE c."id" = "game_rules"."collection_id" AND c."slug" = 'heritage';
