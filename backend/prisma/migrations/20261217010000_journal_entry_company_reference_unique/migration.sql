-- PM-6 item 6: JournalEntry (companyId, reference) unique
-- Platform subscription revenue double-post race ko DB level par rokta hai.
-- Postgres me NULL values distinct hain, isliye bina reference wale rows safe hain.

-- Legacy empty-string references ko NULL normalize karo (unique index unhe block karta).
UPDATE "JournalEntry" SET "reference" = NULL WHERE "reference" = '';

-- Purane double-post bugs se bache duplicate references unique index ko block karte hain.
-- Koi accounting row delete nahi hoti: pehla row apna reference rakhta hai, baaki unique suffix paate hain.
WITH ranked AS (
    SELECT id, "reference", ROW_NUMBER() OVER (
        PARTITION BY "companyId", "reference" ORDER BY "createdAt", id
    ) AS rn
    FROM "JournalEntry"
    WHERE "reference" IS NOT NULL
)
UPDATE "JournalEntry" AS j
SET "reference" = j."reference" || '-DUP-' || j.id
FROM ranked r
WHERE j.id = r.id AND r.rn > 1;

CREATE UNIQUE INDEX "JournalEntry_companyId_reference_key" ON "JournalEntry"("companyId", "reference");
