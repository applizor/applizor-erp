-- At most one RUNNING timer per employee.
-- startTimer ab advisory lock ke andar chalta hai; ye index DB-level backstop hai
-- (concurrent requests dono create na kar saken).

-- 1) Purane duplicates safe karo: har employee ka sabse recent running timer rakho,
--    baaki pause karo aur unka elapsed time accumulatedTime me add karo.
UPDATE "active_timers" t
SET "isPaused" = true,
    "accumulatedTime" = t."accumulatedTime"
      + GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - t."startTime")))::int)
WHERE t."isPaused" = false
  AND EXISTS (
      SELECT 1 FROM "active_timers" t2
      WHERE t2."employeeId" = t."employeeId"
        AND t2."isPaused" = false
        AND (t2."startTime" > t."startTime"
             OR (t2."startTime" = t."startTime" AND t2."id" > t."id"))
  );

-- 2) Partial unique index: sirf running timers par uniqueness.
CREATE UNIQUE INDEX IF NOT EXISTS "active_timers_employee_running_unique"
  ON "active_timers" ("employeeId")
  WHERE "isPaused" = false;
