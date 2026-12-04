import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('không có app/loading.tsx', () => {
  it('khung loading gốc làm Next 15.5 kẹt chuyển trang mềm (React cũ trong Next, lỗi useDeferredValue)', () => {
    // Bản build production: bấm menu từ Danh sách Vi bằng sang Tống đạt, hoặc từ chi tiết hồ sơ về danh sách, máy chủ trả về
    // sau ~200ms nhưng địa chỉ không bao giờ đổi (F5 thì vào ngay). Gỡ loading.tsx là hết. Khi nào nâng lên Next 16 (React
    // đã sửa, vercel/next.js#86151, react/react#35821) mới cân nhắc đặt lại, và phải chạy lại phép đo trong docs/ui/.
    expect(existsSync(join(__dirname, 'loading.tsx'))).toBe(false);
  });
});
