import { AppError } from '../common/app-error.js';
import type { FileKind } from '../ai-engine/ai-engine.client.js';

const EXTENSIONS: Record<string, FileKind> = { '.pdf': 'pdf', '.docx': 'docx', '.txt': 'txt' };

export const MIME_TYPES: Record<FileKind, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
};

export const SOURCE_TYPES = { pdf: 'PDF', docx: 'DOCX', txt: 'TXT' } as const;

export function kindFromMime(mime: string): FileKind | undefined {
  return (Object.entries(MIME_TYPES) as [FileKind, string][]).find(([, m]) => m === mime)?.[0];
}

/** File type from the name's extension; the content is checked separately (ADR-0019). */
export function kindFromName(name: string): FileKind {
  const dot = name.lastIndexOf('.');
  const kind = dot === -1 ? undefined : EXTENSIONS[name.slice(dot).toLowerCase()];
  if (!kind) {
    throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Only PDF, DOCX and TXT files are supported');
  }
  return kind;
}

/** Content sniffing, mirrored in the AI engine (defence in depth, and an early reject). */
export function assertContentMatches(kind: FileKind, data: Buffer): void {
  const head = data.subarray(0, 8192);
  const ok =
    kind === 'pdf'
      ? head.subarray(0, 1024).toString('latin1').trimStart().startsWith('%PDF-')
      : kind === 'docx'
        ? head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
        : !head.includes(0) ||
          (head[0] === 0xff && head[1] === 0xfe) ||
          (head[0] === 0xfe && head[1] === 0xff);
  if (!ok) {
    throw new AppError(
      415,
      'UNSUPPORTED_FILE_TYPE',
      `The file content is not a valid ${kind.toUpperCase()} file`,
    );
  }
}

const MAX_NAME = 255;

/** The file name without any client path and without control characters (not shortened). */
export function baseFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  return Array.from(base)
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f;
    })
    .join('')
    .normalize('NFC')
    .trim();
}

/**
 * Safe display name of at most 255 characters. Long names are shortened before the
 * extension, so the stored name keeps the extension that was checked (review S7-10).
 */
export function safeFileName(name: string): string {
  const clean = baseFileName(name) || 'file';
  const chars = Array.from(clean);
  if (chars.length <= MAX_NAME) return clean;
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 ? Array.from(clean.slice(dot)) : [];
  if (ext.length === 0 || ext.length > 16) return chars.slice(0, MAX_NAME).join('');
  const stem = Array.from(clean.slice(0, dot)).slice(0, MAX_NAME - ext.length);
  return [...stem, ...ext].join('');
}
