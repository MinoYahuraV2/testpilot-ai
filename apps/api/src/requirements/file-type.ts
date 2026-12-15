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

/** Keeps only a safe display name: no path, no control characters, at most 255 chars. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  const clean = Array.from(base)
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f;
    })
    .join('')
    .normalize('NFC')
    .trim();
  return Array.from(clean || 'file')
    .slice(0, 255)
    .join('');
}
