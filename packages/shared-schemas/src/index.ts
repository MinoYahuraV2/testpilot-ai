/**
 * AI contract schemas.
 *
 * Source of truth: Pydantic models in services/ai-engine (Phase 3).
 * Pipeline (Phase 3): Pydantic -> JSON Schema (json-schema/*.json) ->
 * generated TS types (src/generated/*). apps/api validates AI output at
 * runtime with Ajv against the same JSON Schema files.
 *
 * Phase 1 only exports the contract version so both sides can be wired up.
 */
export const AI_CONTRACT_VERSION = '0.0.0';
