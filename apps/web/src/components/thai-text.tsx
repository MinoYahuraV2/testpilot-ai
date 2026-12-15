// Browsers can split these compounds into smaller dictionary words. Group only
// the affected UI copy, without changing the text read by assistive technology
// or introducing invisible characters when copying.
const phrases = /(ในที่ปลอดภัย|เมื่อปิดแล้วจะดูซ้ำไม่ได้|การเชื่อมต่อ|เชื่อมต่อ|ไม่สามารถย้อนกลับได้|เสียสิทธิ์เข้าถึง)/;

export function ThaiText({ text }: { text: string }) {
  return text.split(phrases).map((part, index) =>
    index % 2 === 1 ? (
      <span className="thai-phrase" key={index}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}
