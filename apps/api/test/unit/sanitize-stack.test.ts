import { describe, expect, it } from 'vitest';
import { sanitizeStack } from '../../src/common/exception.filter.js';

describe('sanitizeStack (code review M2)', () => {
  it('drops the message line, including multi-line messages, and keeps frames', () => {
    const stack = [
      'Error: Unexpected token in "ข้อกำหนดลับ',
      'second line of user text"',
      '    at parse (C:\\repo\\apps\\api\\src\\x.ts:10:5)',
      '    at async Promise.all (index 0)',
      '    at Object.<anonymous> (/app/dist/main.js:3:14)',
      '    at node:internal/process/task_queues:95:5',
      '    at file:///app/dist/worker.js:1:2',
      '    at evil (ข้อกำหนด:1:1)',
    ].join('\n');
    expect(sanitizeStack(stack)).toBe(
      [
        'at parse (C:\\repo\\apps\\api\\src\\x.ts:10:5)',
        'at Object.<anonymous> (/app/dist/main.js:3:14)',
        'at node:internal/process/task_queues:95:5',
        'at file:///app/dist/worker.js:1:2',
      ].join('\n'),
    );
  });

  it('caps the number of frames and handles missing stacks', () => {
    const stack = [
      'Error: x',
      ...Array.from({ length: 40 }, (_, i) => `    at f${i} (/a.js:${i + 1}:1)`),
    ];
    expect(sanitizeStack(stack.join('\n'))!.split('\n')).toHaveLength(15);
    expect(sanitizeStack(undefined)).toBeUndefined();
    expect(sanitizeStack('Error: only a message')).toBeUndefined();
  });
});
