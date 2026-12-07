-- Weekly challenges and fusing duplicates (decided on 2026-12-07), for the
-- launch collection; all editable afterwards at /admin/rules.

-- Spare copies of a rarity that make one card of the rarity above (none from
-- the legendaries: there is nothing above)
INSERT INTO "fusion_costs" ("collection_id", "rarity", "copies")
SELECT c."id", v."rarity"::"rarity", v."copies"
FROM "collections" c,
  (VALUES ('common', 5), ('uncommon', 5), ('rare', 5), ('super', 5), ('ultra', 10)) AS v ("rarity", "copies")
WHERE c."slug" = 'heritage'
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- The catalogue the week's challenges are drawn from. The visits' challenge
-- starts inactive: not every player can travel to a monument in a week.
INSERT INTO "challenges" ("collection_id", "code", "kind", "threshold", "rarity", "reward_coins", "active")
SELECT c."id", v."code", v."kind"::"challenge_kind", v."threshold", v."rarity"::"rarity", v."reward", v."active"
FROM "collections" c,
  (VALUES
    ('packs-15', 'packs_opened', 15, NULL, 50, true),
    ('packs-40', 'packs_opened', 40, NULL, 120, true),
    ('days-5', 'days_played', 5, NULL, 80, true),
    ('days-7', 'days_played', 7, NULL, 150, true),
    ('new-10', 'new_cards', 10, NULL, 60, true),
    ('new-25', 'new_cards', 25, NULL, 120, true),
    ('rare-5', 'rarity_drawn', 5, 'rare', 50, true),
    ('super-2', 'rarity_drawn', 2, 'super', 80, true),
    ('ultra-1', 'rarity_drawn', 1, 'ultra', 150, true),
    ('resold-20', 'duplicates_resold', 20, NULL, 40, true),
    ('fusions-1', 'fusions', 1, NULL, 60, true),
    ('fusions-3', 'fusions', 3, NULL, 120, true),
    ('trades-1', 'trades_completed', 1, NULL, 80, true),
    ('visits-1', 'visits', 1, NULL, 150, false)
  ) AS v ("code", "kind", "threshold", "rarity", "reward", "active")
WHERE c."slug" = 'heritage'
ON CONFLICT DO NOTHING;
