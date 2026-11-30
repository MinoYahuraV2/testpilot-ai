-- CreateEnum
CREATE TYPE "AccessGrant" AS ENUM ('CREATOR', 'ACCESS_LINK');

-- DropIndex
DROP INDEX "requirements_uploaded_file_id_idx";

-- AlterTable
ALTER TABLE "requirement_items" ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "heading" VARCHAR(500),
ADD COLUMN     "source_page" INTEGER;

-- CreateTable
CREATE TABLE "project_session_access" (
    "session_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "granted_via" "AccessGrant" NOT NULL,
    "access_token_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_accessed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_session_access_pkey" PRIMARY KEY ("session_id","project_id")
);

-- CreateIndex
CREATE INDEX "project_session_access_project_id_idx" ON "project_session_access"("project_id");

-- CreateIndex
CREATE INDEX "project_session_access_access_token_id_idx" ON "project_session_access"("access_token_id");

-- CreateIndex
CREATE UNIQUE INDEX "requirements_uploaded_file_id_key" ON "requirements"("uploaded_file_id");

-- AddForeignKey
ALTER TABLE "project_session_access" ADD CONSTRAINT "project_session_access_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "anonymous_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_session_access" ADD CONSTRAINT "project_session_access_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_session_access" ADD CONSTRAINT "project_session_access_access_token_id_fkey" FOREIGN KEY ("access_token_id") REFERENCES "project_access_tokens"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written (see docs/DATABASE_DESIGN.md)
-- ---------------------------------------------------------------------------

-- Live (not soft-deleted) items of a requirement, in order.
CREATE INDEX "requirement_items_live_requirement_order_idx"
  ON "requirement_items" ("requirement_id", "order_index")
  WHERE "deleted_at" IS NULL;

ALTER TABLE "requirement_items"
  ADD CONSTRAINT "requirement_items_source_page_positive_chk"
  CHECK ("source_page" IS NULL OR "source_page" >= 1);

-- ACCESS_LINK rows always name the link that granted them; CREATOR rows never do.
ALTER TABLE "project_session_access"
  ADD CONSTRAINT "project_session_access_grant_consistent_chk"
  CHECK (("granted_via" = 'ACCESS_LINK') = ("access_token_id" IS NOT NULL));