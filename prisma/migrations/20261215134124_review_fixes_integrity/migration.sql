-- DropForeignKey
ALTER TABLE "project_session_access" DROP CONSTRAINT "project_session_access_access_token_id_fkey";

-- DropForeignKey
ALTER TABLE "requirements" DROP CONSTRAINT "requirements_uploaded_file_id_fkey";

-- DropIndex
DROP INDEX "requirements_uploaded_file_id_key";

-- CreateIndex
CREATE UNIQUE INDEX "project_access_tokens_id_project_id_key" ON "project_access_tokens"("id", "project_id");

-- CreateIndex
CREATE UNIQUE INDEX "requirements_uploaded_file_id_project_id_key" ON "requirements"("uploaded_file_id", "project_id");

-- CreateIndex
CREATE UNIQUE INDEX "uploaded_files_id_project_id_key" ON "uploaded_files"("id", "project_id");

-- AddForeignKey
ALTER TABLE "project_session_access" ADD CONSTRAINT "project_session_access_access_token_id_project_id_fkey" FOREIGN KEY ("access_token_id", "project_id") REFERENCES "project_access_tokens"("id", "project_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_uploaded_file_id_project_id_fkey" FOREIGN KEY ("uploaded_file_id", "project_id") REFERENCES "uploaded_files"("id", "project_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written (code review fixes H2, M4, M5 and backfill; docs/DATABASE_DESIGN.md)
-- ---------------------------------------------------------------------------

-- H2: at most one active access link per project. Existing duplicates (from concurrent
-- re-issues) keep only the newest active link, then the index enforces it.
UPDATE "project_access_tokens" t
SET "revoked_at" = now()
WHERE t."revoked_at" IS NULL
  AND EXISTS (
    SELECT 1 FROM "project_access_tokens" newer
    WHERE newer."project_id" = t."project_id"
      AND newer."revoked_at" IS NULL
      AND (newer."created_at", newer."id") > (t."created_at", t."id")
  );
-- Grants made through links revoked just now go with them (ADR-0016).
DELETE FROM "project_session_access" a
USING "project_access_tokens" t
WHERE a."access_token_id" = t."id" AND t."revoked_at" IS NOT NULL;

CREATE UNIQUE INDEX "project_access_tokens_one_active_per_project_key"
  ON "project_access_tokens" ("project_id")
  WHERE "revoked_at" IS NULL;

-- Backfill: projects whose owner session still exists but lacks a CREATOR grant.
INSERT INTO "project_session_access" ("session_id", "project_id", "granted_via")
SELECT p."owner_session_id", p."id", 'CREATOR'
FROM "projects" p
WHERE p."owner_session_id" IS NOT NULL
ON CONFLICT ("session_id", "project_id") DO NOTHING;