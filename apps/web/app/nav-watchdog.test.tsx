import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NAV_STUCK_MS, NavWatchdog } from '../components/NavWatchdog';

const nav = vi.hoisted(() => ({ pathname: '/dms/cua-toi', search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const assign = vi.fn();

describe('NavWatchdog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    nav.pathname = '/dms/cua-toi';
    nav.search = '';
    assign.mockReset();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: new URL('/dms/cua-toi', document.baseURI),
    });
    (window.location as unknown as { assign: typeof assign }).assign = assign;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const link = (href: string, attrs: Record<string, string> = {}) => {
    const a = document.createElement('a');
    a.href = href;
    for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
    document.body.appendChild(a);
    return a;
  };

  it('tải lại thẳng trang đích khi chuyển trang mềm kẹt quá hạn', () => {
    render(<NavWatchdog />);
    fireEvent.click(link('/dms/van-phong'));
    act(() => void vi.advanceTimersByTime(NAV_STUCK_MS + 1));
    expect(assign).toHaveBeenCalledWith('/dms/van-phong');
  });

  it('không làm gì khi địa chỉ đã đổi kịp (chuyển trang thành công)', () => {
    const { rerender } = render(<NavWatchdog />);
    fireEvent.click(link('/dms/van-phong'));
    nav.pathname = '/dms/van-phong';
    rerender(<NavWatchdog />);
    act(() => void vi.advanceTimersByTime(NAV_STUCK_MS + 1));
    expect(assign).not.toHaveBeenCalled();
  });

  it('bỏ qua liên kết mở tab mới, tải về, ngoài trang, phím bổ trợ và cùng địa chỉ', () => {
    render(<NavWatchdog />);
    fireEvent.click(link('/a', { target: '_blank' }));
    fireEvent.click(link('/b', { download: '' }));
    fireEvent.click(link('https://example.com/c'));
    fireEvent.click(link('/d'), { ctrlKey: true });
    fireEvent.click(link('/dms/cua-toi'));
    act(() => void vi.advanceTimersByTime(NAV_STUCK_MS + 1));
    expect(assign).not.toHaveBeenCalled();
  });
});
