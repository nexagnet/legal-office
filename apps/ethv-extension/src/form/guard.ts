import { SUBMIT_BUTTON_TEXTS } from './labels';
import { norm } from './text';
import type { FormState } from './session';

/** Nút/đường dẫn nhìn như nút gửi khai báo (theo chữ trên nút). Chỉ dùng để chặn khi dữ liệu đã điền bị lệch. */
export function isSubmitControl(el: Element | null): boolean {
  const c = el?.closest('button, input[type=submit], [role=button], a');
  if (!c) return false;
  if (c instanceof HTMLInputElement) return SUBMIT_BUTTON_TEXTS.includes(norm(c.value));
  return SUBMIT_BUTTON_TEXTS.includes(norm(c.textContent ?? ''));
}

export const BLOCK_MESSAGE =
  'Đã chặn gửi: nội dung trong form khác với hồ sơ Legal Office. Sửa lại cho khớp hoặc bấm "Điền sẵn" lại.';

/**
 * Chặn gửi khi đã điền mà đọc lại thấy lệch (D7). Chỉ chặn khi phiên điền đã chạy; chưa điền thì không can thiệp. Dùng pha
 * bắt (capture) ở mức tài liệu để chạy trước mọi xử lý của trang. Trả hàm gỡ.
 */
export function installSubmitGuard(
  doc: Document,
  getState: () => FormState,
  onBlock: (message: string) => void,
): () => void {
  const check = (e: Event, isSubmitEvent: boolean): void => {
    const target = e.target instanceof Element ? e.target : null;
    if (!isSubmitEvent && !isSubmitControl(target)) return;
    const st = getState();
    if (st.kind !== 'MISMATCH') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    onBlock(BLOCK_MESSAGE);
  };
  const onClick = (e: Event) => check(e, false);
  const onSubmit = (e: Event) => check(e, true);
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('submit', onSubmit, true);
  return () => {
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('submit', onSubmit, true);
  };
}
