import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const fixtures = join(root, 'services', 'ai-engine', 'tests', 'fixtures');

/** Reads a document fixture shared with the AI engine tests. */
export function fixture(name: string): Buffer {
  const dir = name.includes('/') ? '' : 'documents';
  return readFileSync(join(fixtures, dir, name));
}

export function expectedText(name: string): string {
  return readFileSync(join(fixtures, 'documents', `${name}.expected.txt`), 'utf8');
}

export function expectedItems(name: string): string[] {
  return readFileSync(join(fixtures, 'documents', `${name}.expected-items.txt`), 'utf8')
    .split('\n')
    .filter(Boolean);
}

/** Whitespace-insensitive comparison (PDF layout decides line breaks). */
export const squash = (text: string) => text.normalize('NFC').replace(/\s+/g, '');
