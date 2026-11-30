# AI pipeline

Status: outline. Implemented in Phase 3 (AI engine) and Phase 4 (integration).

## Flow

1. **Extract** (AI engine `/extract`, stateless): PDF/DOCX/TXT -> text. Thai PDF extraction
   must be tested with real documents (Python 3.13 chosen for PDF library compatibility).
2. **Split** into requirement items with stable codes (`REQ-001`, ...). NestJS assigns codes
   from `projects.requirement_seq` and stores `requirement_items`.
3. **Generate** (AI engine `/generate`): NestJS worker sends the requirement snapshot, items,
   `output_language`, kept cases (APPROVED / edited, for de-duplication) and REJECTED cases
   (negative context: do not generate these again, ADR-0010).
   - Chunk by requirement item, about `LIMIT_CHUNK_INPUT_TOKENS` (8,000) input tokens per LLM call.
   - QA Rules Engine (deterministic Python code) decides which techniques apply per item:
     Positive, Negative, BVA, Equivalence Partitioning, Input Validation, Functional, UI,
     Decision Table, State Transition.
   - The LLM fills in test cases; the Rules Engine checks coverage and structure.
4. **Validate** in NestJS against the JSON Schema (Ajv). Hard errors block saving; soft
   warnings go to `generations.validation_warnings` (ADR-0005).
5. **Save** in one transaction (DATABASE_DESIGN.md, "Regeneration").

## Configuration

`LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` are read by the AI engine only. Prompts carry a
`prompt_version` and the Rules Engine a `rules_version`; both are stored on each generation.

## Contract

Pydantic models in `services/ai-engine` -> JSON Schema -> `packages/shared-schemas` (ADR-0003).

## Limits

See ADR-0006: max 200 requirement items and 100 test cases per generation.

## Open items

- Provider list for `LLM_PROVIDER` and the default model.
- Thai text normalization for duplicate detection.
- Language check for TH output (soft warning when the script does not match).
