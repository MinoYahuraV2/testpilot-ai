import { OUTPUT_LANGUAGES, SOURCE_TYPES } from '@testpilot/shared-types';
import { z } from 'zod';

/** Length in Unicode code points (what users and limits count), not UTF-16 units. */
export function charCount(text: string): number {
  return Array.from(text).length;
}

export const idParamSchema = z.object({ id: z.uuid({ message: 'Invalid id' }) });

export const outputLanguageSchema = z.enum(OUTPUT_LANGUAGES);
export const sourceTypeSchema = z.enum(SOURCE_TYPES);

const trimmed = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional();

// ---------------------------------------------------------------- session

export const sessionResponseSchema = z.object({
  expiresAt: z.iso.datetime(),
  created: z.boolean(),
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

// ---------------------------------------------------------------- limits

export const limitsResponseSchema = z.object({
  manualTextMaxChars: z.number().int(),
  uploadTextMaxChars: z.number().int(),
  uploadMaxBytes: z.number().int(),
  uploadMaxPdfPages: z.number().int(),
  uploadFileTypes: z.array(z.enum(['pdf', 'docx', 'txt'])),
  projectsPerSession: z.number().int(),
  requirementItemsPerGeneration: z.number().int(),
});
export type LimitsResponse = z.infer<typeof limitsResponseSchema>;

// ---------------------------------------------------------------- projects

export const createProjectSchema = z.object({
  name: trimmed(200),
  description: optionalText(2000),
  outputLanguage: outputLanguageSchema.default('EN'),
});
export type CreateProjectInput = z.input<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object({
    name: trimmed(200).optional(),
    description: optionalText(2000),
    outputLanguage: outputLanguageSchema.optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'Provide at least one field to update',
  });
export type UpdateProjectInput = z.input<typeof updateProjectSchema>;

export const testCaseCountsSchema = z.object({
  total: z.number().int(),
  draft: z.number().int(),
  approved: z.number().int(),
  rejected: z.number().int(),
});

export const projectSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  outputLanguage: outputLanguageSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  lastAccessedAt: z.iso.datetime(),
  requirementCount: z.number().int(),
  testCaseCounts: testCaseCountsSchema,
});
export type Project = z.infer<typeof projectSchema>;

export const accessLinkSchema = z.object({
  /** Raw token. Returned exactly once; the server keeps only its HMAC. */
  token: z.string(),
  issuedAt: z.iso.datetime(),
});
export type AccessLink = z.infer<typeof accessLinkSchema>;

export const createProjectResponseSchema = z.object({
  project: projectSchema,
  accessLink: accessLinkSchema,
});
export type CreateProjectResponse = z.infer<typeof createProjectResponseSchema>;

export const accessLinkStatusSchema = z.object({
  issuedAt: z.iso.datetime().nullable(),
  lastUsedAt: z.iso.datetime().nullable(),
});
export type AccessLinkStatus = z.infer<typeof accessLinkStatusSchema>;

/** 32 random bytes, base64url without padding. */
export const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const exchangeAccessLinkSchema = z.object({
  token: z.string().regex(ACCESS_TOKEN_PATTERN, 'Invalid link'),
});
export const exchangeAccessLinkResponseSchema = z.object({ projectId: z.uuid() });

// ---------------------------------------------------------------- requirements

/** Structural caps only; the configured limits (LIMIT_*) are enforced by the API. */
const MAX_TEXT_STRUCTURAL = 1_000_000;
export const MAX_ITEMS_PER_REQUIREMENT = 1000;

export const itemInputSchema = z.object({
  /** One item may hold all of the text (no structure found); the API enforces the limits. */
  content: z.string().trim().min(1).max(MAX_TEXT_STRUCTURAL),
  heading: optionalText(500),
  sourcePage: z.number().int().min(1).nullable().optional(),
});

export const previewRequirementSchema = z.object({
  text: z.string().min(1).max(MAX_TEXT_STRUCTURAL),
});

export const requirementItemSchema = z.object({
  code: z.string(),
  content: z.string(),
  heading: z.string().nullable(),
  sourcePage: z.number().int().nullable(),
  orderIndex: z.number().int(),
});
export type RequirementItem = z.infer<typeof requirementItemSchema>;

export const previewItemSchema = requirementItemSchema.omit({ code: true, orderIndex: true });
export type PreviewItem = z.infer<typeof previewItemSchema>;

export const previewResponseSchema = z.object({
  text: z.string(),
  charCount: z.number().int(),
  items: z.array(previewItemSchema),
  warnings: z.array(z.object({ code: z.string(), message: z.string() })),
});
export type PreviewResponse = z.infer<typeof previewResponseSchema>;

export const uploadResponseSchema = previewResponseSchema.extend({
  uploadedFileId: z.uuid(),
  fileName: z.string(),
  sourceType: sourceTypeSchema,
  pageCount: z.number().int().nullable(),
  sizeBytes: z.number().int(),
});
export type UploadResponse = z.infer<typeof uploadResponseSchema>;

export const createRequirementSchema = z
  .object({
    title: trimmed(300),
    sourceType: sourceTypeSchema,
    content: z.string().min(1).max(MAX_TEXT_STRUCTURAL),
    uploadedFileId: z.uuid().optional(),
    items: z.array(itemInputSchema).min(1).max(MAX_ITEMS_PER_REQUIREMENT),
  })
  .refine((v) => (v.sourceType === 'MANUAL') === (v.uploadedFileId === undefined), {
    message: 'uploadedFileId is required for file requirements and not allowed for MANUAL',
    path: ['uploadedFileId'],
  });
export type CreateRequirementInput = z.input<typeof createRequirementSchema>;

export const updateItemInputSchema = itemInputSchema.extend({
  /** Existing code to keep. Omit for a new item. */
  code: z
    .string()
    .regex(/^REQ-\d{3,}$/)
    .optional(),
});

export const updateRequirementSchema = z
  .object({
    title: trimmed(300).optional(),
    content: z.string().min(1).max(MAX_TEXT_STRUCTURAL).optional(),
    items: z.array(updateItemInputSchema).min(1).max(MAX_ITEMS_PER_REQUIREMENT).optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'Provide at least one field to update',
  })
  .refine(
    (value) => {
      const codes = (value.items ?? []).flatMap((item) => (item.code ? [item.code] : []));
      return new Set(codes).size === codes.length;
    },
    { message: 'Item codes must be unique', path: ['items'] },
  );
export type UpdateRequirementInput = z.input<typeof updateRequirementSchema>;

export const requirementSummarySchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  title: z.string(),
  sourceType: sourceTypeSchema,
  itemCount: z.number().int(),
  charCount: z.number().int(),
  file: z
    .object({
      fileName: z.string(),
      sizeBytes: z.number().int(),
      pageCount: z.number().int().nullable(),
      available: z.boolean(),
    })
    .nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type RequirementSummary = z.infer<typeof requirementSummarySchema>;

export const requirementSchema = requirementSummarySchema.extend({
  content: z.string(),
  items: z.array(requirementItemSchema),
  locked: z.boolean(),
});
export type Requirement = z.infer<typeof requirementSchema>;
