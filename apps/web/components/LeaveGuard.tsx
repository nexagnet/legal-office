'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { clearAllDirty, useDirtyForms, useWarnBeforeLeave } from '../lib/draft-dirty';
import { ConfirmModal } from './ui/confirm-modal';

/**
 * Chặn mất dữ liệu đang nhập: khi còn biểu mẫu chưa lưu (tạo hồ sơ, bản nháp có chỗ sửa chưa Lưu nháp) mà người dùng bấm
 * một liên kết nội bộ (menu, thanh bên...) thì hỏi lại bằng hộp xác nhận trong trang. Đóng/F5/gõ địa chỉ khác thì trình duyệt tự hỏi.
 * Chạy ở pha bắt (capture) của `document` để chặn trước cả Next Link lẫn NavWatchdog; không đụng liên kết mở tab mới, tải
 * về, có phím bổ trợ hay chỉ đổi #mục.
 */
export function LeaveGuard() {
  const router = useRouter();
  const forms = useDirtyForms();
  const [target, setTarget] = useState<string | null>(null);
  const has = forms.length > 0;
  useWarnBeforeLeave();

  useEffect(() => {
    if (!has) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      const a = (e.target as Element | null)?.closest('a');
      if (!a || a.target || a.hasAttribute('download')) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search)
        return;
      e.preventDefault();
      e.stopPropagation();
      setTarget(url.pathname + url.search + url.hash);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [has]);

  return (
    <ConfirmModal
      open={target !== null}
      onOpenChange={(o) => {
        if (!o) setTarget(null);
      }}
      title="Rời trang khi chưa lưu?"
      description={`Bạn đang nhập dở${forms.length > 0 ? ` (${forms.join('; ')})` : ''} và chưa lưu. Rời trang bây giờ sẽ mất những gì vừa nhập.`}
      confirmLabel="Rời trang, bỏ nội dung"
      danger
      onConfirm={() => {
        const to = target;
        setTarget(null);
        clearAllDirty();
        if (to) router.push(to);
      }}
    />
  );
}
