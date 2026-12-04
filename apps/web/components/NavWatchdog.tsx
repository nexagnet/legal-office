'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';

/** Chuyển trang mềm quá chừng này mà địa chỉ chưa đổi thì coi là kẹt và tải lại thẳng trang đích. */
export const NAV_STUCK_MS = 8_000;

/**
 * Lưới an toàn cho lỗi "bấm menu, quay mãi, F5 thì tải ngay": yêu cầu chuyển trang mềm của Next (RSC) thỉnh thoảng bị kẹt
 * (kết nối cũ, proxy, máy chủ bận) và không tự thoát. Ở đây bắt cú bấm liên kết nội bộ, nếu sau `NAV_STUCK_MS` địa chỉ vẫn chưa đổi
 * thì làm đúng việc F5 làm: tải trang đích bằng một yêu cầu mới. Chỉ một lần cho mỗi cú bấm; không đụng tới liên kết mở tab mới,
 * tải về, hay có phím bổ trợ.
 */
export function NavWatchdog() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const timer = useRef<number | null>(null);

  // Địa chỉ đã đổi: chuyển trang thành công, hủy hẹn giờ.
  useEffect(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, [pathname, search]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest('a');
      if (!a || a.target || a.hasAttribute('download')) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search)
        return;
      if (timer.current !== null) window.clearTimeout(timer.current);
      const target = url.pathname + url.search + url.hash;
      timer.current = window.setTimeout(() => {
        timer.current = null;
        const now = window.location;
        if (now.pathname + now.search === url.pathname + url.search) return;
        window.location.assign(target);
      }, NAV_STUCK_MS);
    };
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('click', onClick);
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  return null;
}
