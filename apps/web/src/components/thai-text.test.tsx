import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ThaiText } from './thai-text';
import { th } from '@/lib/th';

it.each([
  [th.once, 'ในที่ปลอดภัย'],
  [th.once, 'เมื่อปิดแล้วจะดูซ้ำไม่ได้'],
  [th.starting, 'เชื่อมต่อ'],
  ['ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง', 'การเชื่อมต่อ'],
  [th.deleteWarning, 'ไม่สามารถย้อนกลับได้'],
  [th.rotateWarning, 'เสียสิทธิ์เข้าถึง'],
])('keeps the phrase together without inserting characters in %s', (text, phrase) => {
  const { container } = render(<ThaiText text={text} />);
  expect(screen.getByText(phrase)).toHaveClass('thai-phrase');
  expect(container.textContent).toBe(text);
});
it('preserves repeated compounds, punctuation, Thai marks and mixed scripts', () => {
  const text = 'เชื่อมต่อ API: กิ๊บ 👩‍💻\nเชื่อมต่อ <b>ทดสอบ</b>';
  const { container } = render(<ThaiText text={text} />);
  expect(container.textContent).toBe(text);
  expect(container.querySelectorAll('.thai-phrase')).toHaveLength(2);
  expect(container.querySelector('b')).toBeNull();
});
