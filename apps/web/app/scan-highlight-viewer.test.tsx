import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScanHighlightViewer, boxStyle } from '../components/ScanHighlightViewer';

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const png = () => new Blob(['x'], { type: 'image/png' });

function stub(highlights: unknown, file: () => Response | Promise<Response>) {
  const urls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('/highlights')) return { ok: true, json: async () => highlights } as Response;
    return file();
  });
  return urls;
}
const okFile = () =>
  ({
    ok: true,
    headers: new Headers({ 'content-type': 'image/png' }),
    blob: async () => png(),
  }) as Response;

describe('boxStyle', () => {
  it('đổi tỷ lệ trang sang phần trăm có đệm và không tràn khỏi trang', () => {
    const s = boxStyle({ x: 0, y: 0.5, w: 1, h: 0.1 });
    expect(s.left).toBe('0%');
    expect(parseFloat(String(s.width))).toBeLessThanOrEqual(100);
    expect(parseFloat(String(s.top))).toBeCloseTo(49.8, 5);
  });
});

describe('ScanHighlightViewer', () => {
  it('ảnh scan: gọi đúng đường tệp và khung chữ, tô sáng đúng số khung ở trang khớp', async () => {
    const urls = stub(
      {
        indexed: true,
        pages: [
          {
            page: 1,
            boxes: [
              { x: 0.1, y: 0.2, w: 0.3, h: 0.04 },
              { x: 0.5, y: 0.2, w: 0.1, h: 0.04 },
            ],
          },
        ],
      },
      okFile,
    );
    render(<ScanHighlightViewer kind="case" id="f1" q="nguyễn" />);
    await waitFor(() => expect(screen.getAllByTestId('scan-mark')).toHaveLength(2));
    expect(urls).toContain('/api/dms/files/f1/download?inline=1');
    expect(urls.some((u) => u.startsWith('/api/dms/files/f1/highlights?q=nguy'))).toBe(true);
    expect(screen.getByTestId('scan-match-label').textContent).toContain('2 chữ khớp');
  });

  it('tài liệu cũ dùng đường /legacy và theo liên kết ngắn hạn của kho R2', async () => {
    const urls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('/highlights'))
        return { ok: true, json: async () => ({ indexed: true, pages: [] }) } as Response;
      if (url.startsWith('https://r2')) return { ok: true, blob: async () => png() } as Response;
      return {
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ url: 'https://r2/x' }),
      } as Response;
    });
    render(<ScanHighlightViewer kind="legacy" id="f9" q="abc" />);
    await waitFor(() => expect(screen.getByTestId('scan-page')).toBeTruthy());
    expect(urls).toContain('/api/dms/legacy/files/f9/download');
    expect(urls).toContain('https://r2/x');
    expect(screen.queryAllByTestId('scan-mark')).toHaveLength(0);
    expect(screen.getByTestId('scan-match-label').textContent).toContain('Không có chữ khớp');
  });

  it('tệp OCR trước khi có khung chữ: vẫn mở, báo rõ chưa tô sáng được', async () => {
    stub({ indexed: false, pages: [] }, okFile);
    render(<ScanHighlightViewer kind="case" id="f1" q="abc" />);
    await waitFor(() =>
      expect(screen.getByRole('note').textContent).toContain('chưa tô sáng được'),
    );
    expect(screen.getByTestId('scan-page')).toBeTruthy();
  });

  it('không mở được tệp: báo lỗi và nút Thử lại', async () => {
    stub(
      { indexed: true, pages: [] },
      () => ({ ok: false, status: 500, headers: new Headers() }) as Response,
    );
    render(<ScanHighlightViewer kind="case" id="f1" q="abc" />);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Không mở được tệp'),
    );
    fireEvent.click(screen.getByText('Thử lại'));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  });

  it('ảnh một trang: nút chuyển trang bị khóa', async () => {
    stub({ indexed: true, pages: [{ page: 1, boxes: [{ x: 0, y: 0, w: 0.1, h: 0.1 }] }] }, okFile);
    render(<ScanHighlightViewer kind="case" id="f1" q="abc" />);
    await waitFor(() =>
      expect(screen.getByTestId('scan-page-label').textContent).toBe('Trang 1/1'),
    );
    expect((screen.getByText('Trang sau') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByText('Chữ khớp sau') as HTMLButtonElement).disabled).toBe(true);
  });
});
