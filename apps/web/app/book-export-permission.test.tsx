import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookPdfViewer } from '../components/BookPdfViewer';
import { canExportBook } from '../lib/dms';
import {
  BOOK_EXPORT_HINT,
  NO_EXPORT_HINT,
  SPECIAL_PERMISSIONS,
  permissionLabel,
} from '../lib/permission-model';

beforeEach(() => {
  // Không dựng PDF thật: bản xem trước báo lỗi, các nút vẫn hiện.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('x', { status: 500 })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('quyền Xuất sổ nghiệp vụ ở giao diện', () => {
  it('có tên tiếng Việt và lời giải thích rõ (đủ mọi dòng, chỉ cột sổ, người không có quyền chỉ xem trước)', () => {
    expect(SPECIAL_PERMISSIONS['dms.book.export']).toBe('Xuất sổ nghiệp vụ');
    expect(permissionLabel('dms.book.export')).toBe('Xuất sổ nghiệp vụ');
    expect(BOOK_EXPORT_HINT).toMatch(/ĐỦ mọi dòng/);
    expect(BOOK_EXPORT_HINT).toMatch(/không tải được/);
  });

  it('chỉ người có mã quyền mới được coi là xuất được sổ', () => {
    expect(canExportBook(['dms.book.export'])).toBe(true);
    expect(canExportBook(['vibang.read.all', 'dms.permission.propose'])).toBe(false);
  });

  it('không có quyền: nút in và tải mờ, có lời giải thích, không có liên kết tải', () => {
    render(
      <BookPdfViewer
        pdfUrl="/api/dms/books/S-02?format=pdf&preview=1"
        exportUrl="/api/dms/books/S-02?format=pdf"
        canExport={false}
        downloadName="S-02-2026.pdf"
      />,
    );
    expect(
      (screen.getByRole('button', { name: 'Xuất PDF để in' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByRole('button', { name: 'Tải PDF' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByRole('note').textContent).toBe(NO_EXPORT_HINT);
    expect(document.querySelector('a[href*="format=pdf"]')).toBeNull();
  });

  it('có quyền: nút tải trỏ tới bản XUẤT (không phải bản xem trước)', () => {
    render(
      <BookPdfViewer
        pdfUrl="/api/dms/books/S-02?format=pdf&preview=1"
        exportUrl="/api/dms/books/S-02?format=pdf"
        canExport
        downloadName="S-02-2026.pdf"
      />,
    );
    const link = screen.getByRole('link', { name: 'Tải PDF' });
    expect(link.getAttribute('href')).toBe('/api/dms/books/S-02?format=pdf');
    expect(screen.queryByRole('note')).toBeNull();
  });
});
