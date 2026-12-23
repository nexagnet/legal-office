// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScanHighlightViewer } from '../components/ScanHighlightViewer';
import { contentSearchLocked } from '../lib/dms';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('nghiệp vụ chưa tìm được chữ trong tệp', () => {
  it('xem hồ sơ mọi người lập mà thiếu "Tải tệp, in" thì bị nêu tên', () => {
    expect(contentSearchLocked(['vibang.read.all', 'vtden.read.own'])).toEqual([
      'Vi bằng',
      'Văn bản đến',
    ]);
    // Tải tệp hồ sơ tự lập không đủ khi còn xem được hồ sơ người khác.
    expect(contentSearchLocked(['vibang.read.all', 'vibang.download.own'])).toEqual(['Vi bằng']);
  });

  it('đủ quyền tải hoặc không xem được nghiệp vụ đó thì không báo', () => {
    expect(
      contentSearchLocked([
        'vibang.read.all',
        'vibang.download.all',
        'tongdat.read.own',
        'tongdat.download.own',
      ]),
    ).toEqual([]);
    expect(contentSearchLocked([])).toEqual([]);
  });
});

describe('mở tệp khi không có quyền', () => {
  it('máy chủ từ chối thì nói thiếu quyền nào, không đổ cho mạng', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 404 } as Response);
    render(<ScanHighlightViewer kind="case" id="f1" q="" />);
    expect(await screen.findByRole('note', { name: 'Không mở được tệp' })).toBeTruthy();
    expect(screen.getByText('Tải tệp, in')).toBeTruthy();
  });

  it('lỗi khác vẫn là lỗi kết nối, có nút thử lại', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 500 } as Response);
    render(<ScanHighlightViewer kind="case" id="f1" q="" />);
    expect(await screen.findByRole('button', { name: 'Thử lại' })).toBeTruthy();
    expect(screen.queryByRole('note')).toBeNull();
  });
});
