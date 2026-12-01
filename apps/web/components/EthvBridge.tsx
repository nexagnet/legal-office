'use client';

import { useEffect } from 'react';
import {
  answerExtRequest,
  asExtRequest,
  postApi,
  readExtMessage,
  sendToExtension,
} from '../lib/ethv-bridge';

/**
 * Cầu nối vô hình: khi tiện ích eTHV nhờ "bắt đầu" hoặc "hoàn tất", trang gọi API bằng phiên của nhân viên rồi trả kết quả.
 * Gắn ở khung chung để vẫn hoạt động khi nhân viên chuyển sang trang khác của Legal Office. Không có tiện ích thì không làm gì.
 */
export function EthvBridge() {
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const d = readExtMessage(ev, window, window.location.origin);
      const req = d ? asExtRequest(d) : null;
      if (!req) return;
      void answerExtRequest(req, postApi).then(sendToExtension);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return null;
}
