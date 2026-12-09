-- AlterTable
ALTER TABLE "accounts" ADD COLUMN "colorIndex" INTEGER NOT NULL DEFAULT 0;

-- Backfill: existing cards get distinct colours per user, in the order the
-- home already shows them. 6 = CARD_PALETTE.length in @ret/shared.
UPDATE "accounts" AS a
SET "colorIndex" = ranked.idx
FROM (
  SELECT "id",
         (ROW_NUMBER() OVER (PARTITION BY "userId" ORDER BY "displayOrder", "createdAt") - 1) % 6 AS idx
  FROM "accounts"
  WHERE "archivedAt" IS NULL
) AS ranked
WHERE a."id" = ranked."id";
