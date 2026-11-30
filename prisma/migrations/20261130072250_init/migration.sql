-- CreateEnum
CREATE TYPE "SourceType" AS ENUM ('MANUAL', 'PDF', 'DOCX', 'TXT');

-- CreateEnum
CREATE TYPE "GenerationStatus" AS ENUM ('PENDING', 'PROCESSING', 'REVIEW_REQUIRED', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "TestType" AS ENUM ('POSITIVE', 'NEGATIVE', 'BOUNDARY_VALUE', 'EQUIVALENCE_PARTITION', 'INPUT_VALIDATION', 'FUNCTIONAL', 'UI', 'DECISION_TABLE', 'STATE_TRANSITION');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "TestCaseStatus" AS ENUM ('DRAFT', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "TestCaseDeletionReason" AS ENUM ('SUPERSEDED', 'USER_DELETED');

-- CreateEnum
CREATE TYPE "OutputLanguage" AS ENUM ('EN', 'TH');

-- CreateEnum
CREATE TYPE "ExportFormat" AS ENUM ('XLSX', 'CSV', 'JSON');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "anonymous_sessions" (
    "id" UUID NOT NULL,
    "token_hash" VARCHAR(128) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "anonymous_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "owner_session_id" UUID,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "output_language" "OutputLanguage" NOT NULL DEFAULT 'EN',
    "test_case_seq" INTEGER NOT NULL DEFAULT 0,
    "requirement_seq" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_access_tokens" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "token_hash" VARCHAR(128) NOT NULL,
    "last_used_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_access_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "uploaded_files" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "original_filename" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(127) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "page_count" INTEGER,
    "sha256" CHAR(64) NOT NULL,
    "storage_key" TEXT NOT NULL,
    "retain_until" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "uploaded_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "requirements" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "uploaded_file_id" UUID,
    "title" VARCHAR(300) NOT NULL,
    "content" TEXT NOT NULL,
    "content_hash" CHAR(64) NOT NULL,
    "source_type" "SourceType" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "requirement_items" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "requirement_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "content" TEXT NOT NULL,
    "order_index" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generations" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "requirement_id" UUID,
    "regenerated_from_id" UUID,
    "status" "GenerationStatus" NOT NULL DEFAULT 'PENDING',
    "output_language" "OutputLanguage" NOT NULL,
    "provider" VARCHAR(50) NOT NULL,
    "model_name" VARCHAR(100) NOT NULL,
    "prompt_version" VARCHAR(30) NOT NULL,
    "rules_version" VARCHAR(30) NOT NULL,
    "requirement_snapshot" TEXT NOT NULL,
    "requirement_hash" CHAR(64) NOT NULL,
    "analysis_result" JSONB,
    "validation_warnings" JSONB,
    "error_code" VARCHAR(50),
    "error_message" TEXT,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_cases" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "generation_id" UUID NOT NULL,
    "test_case_code" VARCHAR(20) NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "description" TEXT,
    "test_type" "TestType" NOT NULL,
    "priority" "Priority" NOT NULL,
    "preconditions" TEXT,
    "expected_result" TEXT NOT NULL,
    "status" "TestCaseStatus" NOT NULL DEFAULT 'DRAFT',
    "assumptions" JSONB NOT NULL DEFAULT '[]',
    "source_references" JSONB NOT NULL DEFAULT '[]',
    "is_edited" BOOLEAN NOT NULL DEFAULT false,
    "approved_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "deletion_reason" "TestCaseDeletionReason",
    "superseded_by_generation_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "test_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "test_steps" (
    "id" UUID NOT NULL,
    "test_case_id" UUID NOT NULL,
    "step_number" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "expected_result" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "test_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "export_history" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "format" "ExportFormat" NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "filters" JSONB,
    "test_case_count" INTEGER,
    "file_name" VARCHAR(255),
    "storage_key" TEXT,
    "error_message" TEXT,
    "expires_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "export_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "anonymous_sessions_token_hash_key" ON "anonymous_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "anonymous_sessions_expires_at_idx" ON "anonymous_sessions"("expires_at");

-- CreateIndex
CREATE INDEX "projects_owner_session_id_created_at_idx" ON "projects"("owner_session_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "project_access_tokens_token_hash_key" ON "project_access_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "project_access_tokens_project_id_idx" ON "project_access_tokens"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "uploaded_files_storage_key_key" ON "uploaded_files"("storage_key");

-- CreateIndex
CREATE INDEX "uploaded_files_project_id_idx" ON "uploaded_files"("project_id");

-- CreateIndex
CREATE INDEX "uploaded_files_retain_until_idx" ON "uploaded_files"("retain_until");

-- CreateIndex
CREATE INDEX "requirements_project_id_created_at_idx" ON "requirements"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "requirements_uploaded_file_id_idx" ON "requirements"("uploaded_file_id");

-- CreateIndex
CREATE INDEX "requirement_items_requirement_id_order_index_idx" ON "requirement_items"("requirement_id", "order_index");

-- CreateIndex
CREATE UNIQUE INDEX "requirement_items_project_id_code_key" ON "requirement_items"("project_id", "code");

-- CreateIndex
CREATE INDEX "generations_project_id_created_at_idx" ON "generations"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "generations_requirement_id_created_at_idx" ON "generations"("requirement_id", "created_at");

-- CreateIndex
CREATE INDEX "generations_regenerated_from_id_idx" ON "generations"("regenerated_from_id");

-- CreateIndex
CREATE INDEX "generations_status_idx" ON "generations"("status");

-- CreateIndex
CREATE INDEX "test_cases_project_id_deleted_at_status_idx" ON "test_cases"("project_id", "deleted_at", "status");

-- CreateIndex
CREATE INDEX "test_cases_generation_id_idx" ON "test_cases"("generation_id");

-- CreateIndex
CREATE INDEX "test_cases_superseded_by_generation_id_idx" ON "test_cases"("superseded_by_generation_id");

-- CreateIndex
CREATE UNIQUE INDEX "test_cases_project_id_test_case_code_key" ON "test_cases"("project_id", "test_case_code");

-- CreateIndex
CREATE UNIQUE INDEX "test_steps_test_case_id_step_number_key" ON "test_steps"("test_case_id", "step_number");

-- CreateIndex
CREATE INDEX "export_history_project_id_created_at_idx" ON "export_history"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "export_history_expires_at_idx" ON "export_history"("expires_at");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_session_id_fkey" FOREIGN KEY ("owner_session_id") REFERENCES "anonymous_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_access_tokens" ADD CONSTRAINT "project_access_tokens_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uploaded_files" ADD CONSTRAINT "uploaded_files_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_uploaded_file_id_fkey" FOREIGN KEY ("uploaded_file_id") REFERENCES "uploaded_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_items" ADD CONSTRAINT "requirement_items_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_items" ADD CONSTRAINT "requirement_items_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "requirements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generations" ADD CONSTRAINT "generations_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generations" ADD CONSTRAINT "generations_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "requirements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generations" ADD CONSTRAINT "generations_regenerated_from_id_fkey" FOREIGN KEY ("regenerated_from_id") REFERENCES "generations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_generation_id_fkey" FOREIGN KEY ("generation_id") REFERENCES "generations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_superseded_by_generation_id_fkey" FOREIGN KEY ("superseded_by_generation_id") REFERENCES "generations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_steps" ADD CONSTRAINT "test_steps_test_case_id_fkey" FOREIGN KEY ("test_case_id") REFERENCES "test_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "export_history" ADD CONSTRAINT "export_history_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Partial indexes (hand-written; Prisma schema cannot express WHERE clauses
-- without the partialIndexes preview feature). See docs/DATABASE_DESIGN.md.
-- ---------------------------------------------------------------------------

-- Quota: at most one active (PENDING/PROCESSING) generation per requirement.
CREATE UNIQUE INDEX "generations_one_active_per_requirement_key"
  ON "generations" ("requirement_id")
  WHERE "status" IN ('PENDING', 'PROCESSING') AND "requirement_id" IS NOT NULL;

-- Fast lookups of live (not soft-deleted) test cases.
CREATE INDEX "test_cases_live_project_code_idx"
  ON "test_cases" ("project_id", "test_case_code")
  WHERE "deleted_at" IS NULL;

-- ---------------------------------------------------------------------------
-- Check constraints (data integrity rules the application also enforces).
-- ---------------------------------------------------------------------------

ALTER TABLE "projects"
  ADD CONSTRAINT "projects_sequences_non_negative_chk"
  CHECK ("test_case_seq" >= 0 AND "requirement_seq" >= 0);

ALTER TABLE "test_steps"
  ADD CONSTRAINT "test_steps_step_number_positive_chk"
  CHECK ("step_number" >= 1);

-- Soft delete is all-or-nothing, and only SUPERSEDED rows point at a superseding generation.
ALTER TABLE "test_cases"
  ADD CONSTRAINT "test_cases_soft_delete_consistent_chk"
  CHECK (
    ("deleted_at" IS NULL AND "deletion_reason" IS NULL AND "superseded_by_generation_id" IS NULL)
    OR ("deleted_at" IS NOT NULL AND "deletion_reason" = 'USER_DELETED' AND "superseded_by_generation_id" IS NULL)
    OR ("deleted_at" IS NOT NULL AND "deletion_reason" = 'SUPERSEDED' AND "superseded_by_generation_id" IS NOT NULL)
  );

-- approved_at is set exactly when status = APPROVED.
ALTER TABLE "test_cases"
  ADD CONSTRAINT "test_cases_approved_at_consistent_chk"
  CHECK (("status" = 'APPROVED') = ("approved_at" IS NOT NULL));