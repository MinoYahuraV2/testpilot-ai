import { describe, expect, it } from 'vitest';
import {
  assertContentMatches,
  baseFileName,
  kindFromName,
  safeFileName,
} from '../../src/requirements/file-type.js';
import { formatRequirementCode } from '../../src/requirements/requirements.service.js';

describe('file type checks', () => {
  it('maps extensions case-insensitively and rejects others', () => {
    expect(kindFromName('Spec.PDF')).toBe('pdf');
    expect(kindFromName('a.b.docx')).toBe('docx');
    expect(kindFromName('notes.txt')).toBe('txt');
    for (const name of ['spec.exe', 'spec.doc', 'spec', 'spec.pdf.exe']) {
      expect(() => kindFromName(name)).toThrow('Only PDF, DOCX and TXT');
    }
  });

  it('checks magic bytes', () => {
    expect(() => assertContentMatches('pdf', Buffer.from('%PDF-1.7 ...'))).not.toThrow();
    expect(() => assertContentMatches('pdf', Buffer.from('MZ...'))).toThrow();
    expect(() => assertContentMatches('docx', Buffer.from([0x50, 0x4b, 3, 4, 0]))).not.toThrow();
    expect(() => assertContentMatches('docx', Buffer.from('%PDF-'))).toThrow();
    expect(() => assertContentMatches('txt', Buffer.from('plain ไทย'))).not.toThrow();
    expect(() => assertContentMatches('txt', Buffer.from([0xff, 0xfe, 0x41, 0]))).not.toThrow();
    expect(() => assertContentMatches('txt', Buffer.from([0x4d, 0x5a, 0, 0]))).toThrow();
  });

  it('keeps a safe display name', () => {
    expect(safeFileName('C:\\fakepath\\ข้อกำหนด.pdf')).toBe('ข้อกำหนด.pdf');
    expect(safeFileName('../../etc/passwd.txt')).toBe('passwd.txt');
    expect(safeFileName('a\u0000b\u001fc.txt')).toBe('abc.txt');
    expect(Array.from(safeFileName(`${'ก'.repeat(300)}.txt`))).toHaveLength(255);
    expect(safeFileName('')).toBe('file');
  });

  it('shortens long names before the extension (S7-10)', () => {
    const name = safeFileName(`${'ก'.repeat(300)}.pdf`);
    expect(Array.from(name)).toHaveLength(255);
    expect(name.endsWith('.pdf')).toBe(true);
    expect(safeFileName(`${'a'.repeat(300)}`)).toHaveLength(255); // no extension
    expect(baseFileName(`C:\\x\\${'a'.repeat(251)}.pdf.exe`)).toMatch(/\.exe$/);
    expect(() => kindFromName(baseFileName(`${'a'.repeat(251)}.pdf.exe`))).toThrow();
  });
});

describe('formatRequirementCode', () => {
  it('pads to three digits and grows beyond', () => {
    expect(formatRequirementCode(1)).toBe('REQ-001');
    expect(formatRequirementCode(42)).toBe('REQ-042');
    expect(formatRequirementCode(1234)).toBe('REQ-1234');
  });
});
