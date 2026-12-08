'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * Theo dõi các biểu mẫu của bản nháp đang có chỉnh sửa CHƯA bấm "Lưu nháp". Trang bản nháp có nhiều biểu mẫu
 * riêng (mục A, mục C, thẻ hợp đồng) với nút lưu riêng; "Xác nhận lưu chính thức" chỉ ghi sổ nội dung đã lưu ở máy
 * chủ, nên phải biết còn chỗ nào chưa lưu để không khóa nhầm nội dung cũ.
 */
const dirty = new Map<string, string>();
const listeners = new Set<() => void>();
let snapshot: readonly string[] = [];

function emit() {
  snapshot = [...dirty.values()];
  for (const l of listeners) l();
}

export function markDirty(id: string, label: string) {
  if (dirty.get(id) === label) return;
  dirty.set(id, label);
  emit();
}

export function clearDirty(id: string) {
  if (dirty.delete(id)) emit();
}

/** Bỏ mọi dấu chưa lưu (người dùng đã chọn rời trang). */
export function clearAllDirty() {
  if (dirty.size === 0) return;
  dirty.clear();
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Nhãn các biểu mẫu còn chỉnh sửa chưa lưu nháp (rỗng nếu không có). */
export function useDirtyForms(): readonly string[] {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => [],
  );
}

/**
 * Gắn cho một biểu mẫu nháp: `onChange` (đặt trên `<form>`) đánh dấu chưa lưu; `saved()` xóa dấu sau khi lưu
 * thành công; tự xóa khi biểu mẫu biến mất. Còn chỉnh sửa chưa lưu thì trình duyệt hỏi lại khi đóng/tải lại trang.
 */
export function useDraftDirty(id: string, label: string) {
  useEffect(() => () => clearDirty(id), [id]);
  return {
    onChange: () => markDirty(id, label),
    saved: () => clearDirty(id),
  };
}

/** Hỏi lại khi rời trang (đóng tab, F5, gõ địa chỉ khác) lúc còn chỉnh sửa chưa lưu. */
export function useWarnBeforeLeave() {
  const forms = useDirtyForms();
  const has = forms.length > 0;
  useEffect(() => {
    if (!has) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [has]);
}
