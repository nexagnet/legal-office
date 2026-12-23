// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmsDocumentsTab, groupLabel, type DocGroup } from '../components/DmsDocumentsTab';
import { UploadDialog } from '../components/DmsFileActions';
import type { DmsFileRow } from '../lib/dms';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  refresh.mockClear();
});

const file = (id: string, label: string, version = 1, isScan = true): DmsFileRow => ({
  id,
  label,
  is_scan: isScan,
  version,
  mime: 'application/pdf',
  size_bytes: 2048,
  created_at: '2026-11-12T03:00:00Z',
  ocr_status: 'DONE',
  ocr_pages_done: 3,
  ocr_pages_total: 3,
});
const groups: DocGroup[] = [
  {
    id: 'd1',
    title: 'Vi bằng',
    kind: 'Vi bằng',
    isOfficial: true,
    files: [file('f1', 'main.pdf')],
  },
  {
    id: 'd2',
    title: 'Tài liệu đính kèm',
    kind: 'Tài liệu khác',
    isOfficial: false,
    files: [file('f2', 'bien-ban.pdf', 1), file('f3', 'bien-ban.pdf', 2)],
  },
];
/** Chặn mọi gọi mạng của trình xem (tệp + khung chữ) để test không chạm máy chủ. */
function stubViewer() {
  const urls: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('/highlights'))
      return { ok: true, json: async () => ({ indexed: true, pages: [] }) } as Response;
    return {
      ok: true,
      headers: new Headers({ 'content-type': 'image/png' }),
      blob: async () => new Blob(['x'], { type: 'image/png' }),
    } as Response;
  });
  return urls;
}
function beforeEachStub() {
  // jsdom không có URL.createObjectURL
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
}
const base = { caseId: 'c1', base: '/dms/vi-bang/c1', canUpload: true, hiddenFileCount: 0 };

describe('Tab Tài liệu: xem trước có tô sáng khi mở từ ô tìm kiếm', () => {
  beforeEachStub();
  it('có từ khoá thì dùng trình xem tô sáng, không dùng khung PDF thường', async () => {
    const urls = stubViewer();
    render(
      <DmsDocumentsTab
        {...base}
        groups={groups}
        canDeleteScan={false}
        previewId="f1"
        highlightQuery="nguyễn đức"
      />,
    );
    expect(screen.queryByTitle('Xem trước main.pdf')).toBeNull();
    await waitFor(() =>
      expect(urls.some((u) => u.includes('/api/dms/files/f1/highlights'))).toBe(true),
    );
    const hl = urls.find((u) => u.includes('/highlights'))!;
    expect(decodeURIComponent(hl)).toContain('q=nguyễn+đức');
  });
  it('chọn tệp khác trong danh sách vẫn giữ từ khoá trên đường dẫn', () => {
    stubViewer();
    render(
      <DmsDocumentsTab
        {...base}
        groups={groups}
        canDeleteScan={false}
        previewId="f1"
        highlightQuery="nguyễn đức"
      />,
    );
    const link = screen.getAllByRole('link', { name: 'bien-ban.pdf' })[0]!;
    expect(link.getAttribute('href')).toBe(
      '/dms/vi-bang/c1?tab=tai-lieu&file=f2&q=nguy%E1%BB%85n%20%C4%91%E1%BB%A9c',
    );
  });
  it('không có từ khoá thì giữ khung PDF thường và đường dẫn cũ', () => {
    render(<DmsDocumentsTab {...base} groups={groups} canDeleteScan={false} previewId="f1" />);
    expect(screen.getByTitle('Xem trước main.pdf')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'main.pdf' }).getAttribute('href')).toBe(
      '/dms/vi-bang/c1?tab=tai-lieu&file=f1',
    );
  });
});

describe('Tab Tài liệu (thiết kế mới)', () => {
  it('nhãn nhóm không lặp chữ', () => {
    expect(groupLabel(groups[0]!)).toBe('Vi bằng · chính thức');
    expect(groupLabel(groups[1]!)).toBe('Tài liệu khác · không vào sổ');
  });

  it('chỉ có một nút Tải lên, mỗi tệp một dòng, bấm tên để xem', () => {
    render(<DmsDocumentsTab {...base} groups={groups} canDeleteScan={false} />);
    expect(screen.getAllByRole('button', { name: /^Tải lên$/ })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Xóa scan' })).toBeNull();
    const link = screen.getByRole('link', { name: 'main.pdf' });
    expect(link.getAttribute('href')).toBe('/dms/vi-bang/c1?tab=tai-lieu&file=f1');
    expect(screen.getByTitle('Xem trước main.pdf')).toBeTruthy();
  });

  it('dòng tệp theo Figma T1: ngày 12/11, dung lượng có dấu chấm, chip Bản scan chính', () => {
    const big: DocGroup[] = [
      {
        ...groups[0]!,
        files: [{ ...file('f1', 'main.pdf'), size_bytes: 2_976_000 }],
      },
    ];
    render(<DmsDocumentsTab {...base} groups={big} canDeleteScan={false} />);
    expect(screen.getByText('2.906 KB · v1 · 12/11')).toBeTruthy();
    expect(screen.getAllByText('Bản scan chính').length).toBeGreaterThan(0);
  });

  it('tên tệp rất dài (không khoảng trắng) bị cắt bằng dấu ba chấm, có tooltip, không kéo giãn cột', () => {
    const long = `t_${'a'.repeat(40)}_dms_${'b'.repeat(80)}.pdf`;
    const g: DocGroup[] = [{ ...groups[1]!, files: [file('f9', long)] }];
    const { container } = render(<DmsDocumentsTab {...base} groups={g} canDeleteScan={false} />);
    const link = screen.getByRole('link', { name: long });
    expect(link.getAttribute('title')).toBe(long);
    expect(link.className).toContain('truncate');
    // jsdom không dàn trang: kiểm các lớp giữ cột trái không giãn quá ô lưới (min-w-0 + cột minmax(0,1fr)).
    const column = container.querySelector('section')!.parentElement!;
    expect(column.className).toContain('min-w-0');
    expect(column.className).toContain('grid-cols-[minmax(0,1fr)]');
    expect(container.querySelector('section')!.className).toContain('min-w-0');
    expect(screen.getByLabelText('Xem trước tệp').className).toContain('min-w-0');
  });

  it('chọn tệp khác thì khung xem trước đổi theo', () => {
    render(<DmsDocumentsTab {...base} groups={groups} previewId="f3" canDeleteScan={false} />);
    expect(screen.getByTitle('Xem trước bien-ban.pdf').getAttribute('src')).toContain('/f3/');
  });

  it('trạng thái rỗng có đúng một nút Tải lên', () => {
    render(<DmsDocumentsTab {...base} groups={[]} canDeleteScan={false} />);
    expect(screen.getByText('Chưa có tài liệu nào')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Tải lên$/ })).toHaveLength(1);
  });

  it('không có quyền tải lên thì ẩn nút Tải lên', () => {
    render(<DmsDocumentsTab {...base} canUpload={false} groups={groups} canDeleteScan={false} />);
    expect(screen.queryByRole('button', { name: /^Tải lên$/ })).toBeNull();
  });
});

describe('Tab Tài liệu: chưa có quyền "Tải tệp, in"', () => {
  it('không tự tải tệp nào: chỉ thấy số lượng, không có tên tệp, khung xem trước hay đường dẫn tải', () => {
    const { container } = render(
      <DmsDocumentsTab
        {...base}
        hiddenFileCount={3}
        groups={groups.map((g) => ({ ...g, files: [] }))}
        canDeleteScan={false}
      />,
    );
    expect(screen.getByText('3 tệp · bạn xem được 0')).toBeTruthy();
    expect(screen.getByText('Bạn chưa có quyền xem tệp')).toBeTruthy();
    expect(screen.getByText('Tải tệp, in')).toBeTruthy();
    expect(screen.getByText('Nhờ Admin cấp quyền:')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.innerHTML).not.toContain('/download');
    expect(screen.getByRole('button', { name: /^Tải lên$/ })).toBeTruthy();
  });
  it('tự tải lên thì xem được tệp của mình, tệp còn lại chỉ tính số lượng', () => {
    render(
      <DmsDocumentsTab {...base} hiddenFileCount={2} groups={[groups[0]!]} canDeleteScan={false} />,
    );
    expect(screen.getByRole('link', { name: 'main.pdf' })).toBeTruthy();
    expect(screen.getByTitle('Xem trước main.pdf')).toBeTruthy();
    expect(screen.getByText('3 tệp · bạn xem được 1')).toBeTruthy();
    expect(screen.getByText('Còn 2 tệp bạn chưa có quyền xem')).toBeTruthy();
  });
});

describe('Hộp thoại Tải lên', () => {
  it('mặc định gắn vào "Tài liệu khác", tải từng tệp và làm mới', async () => {
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      calls.push(String(url));
      const body = String(url).includes('/other-document')
        ? { label: 'doc-9' }
        : { code: 'FILE_ATTACHED' };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    });
    const onOpenChange = vi.fn();
    render(<UploadDialog caseId="c1" open onOpenChange={onOpenChange} />);
    const input = screen.getByLabelText('Chọn tệp') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tải lên 1 tệp' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(calls[0]).toBe('/api/dms/cases/c1/other-document');
    expect(calls[1]).toMatch(/documents\/doc-9\/files\?label=a\.pdf&isScan=true/);
    expect(refresh).toHaveBeenCalled();
  });

  it('hộp thoại không hỏi loại, nhóm hay bản scan: chỉ chọn tệp rồi tải', () => {
    render(<UploadDialog caseId="c1" open onOpenChange={() => undefined} />);
    expect(screen.queryByLabelText('Gắn vào tài liệu')).toBeNull();
    expect(screen.queryByLabelText(/Đây là bản scan/)).toBeNull();
    expect(screen.queryByLabelText(/Loại tài liệu/)).toBeNull();
  });

  it('đổi tên tệp ngay trong hộp thoại thì gửi tên mới', async () => {
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      calls.push(String(url));
      const body = String(url).includes('/other-document') ? { label: 'doc-9' } : {};
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    });
    render(<UploadDialog caseId="c1" open onOpenChange={() => undefined} />);
    fireEvent.change(screen.getByLabelText('Chọn tệp'), {
      target: { files: [new File(['x'], 'scan-001.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.change(screen.getByLabelText('Tên tài liệu cho scan-001.pdf'), {
      target: { value: 'Biên bản xác minh' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tải lên 1 tệp' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(new URL(calls[1]!, 'http://x').searchParams.get('label')).toBe('Biên bản xác minh');
  });

  it('chưa chọn tệp thì báo lỗi', () => {
    render(<UploadDialog caseId="c1" open onOpenChange={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tải lên' }));
    expect(screen.getByRole('alert').textContent).toContain('ít nhất một tệp');
  });

  it('thiếu quyền tải lên thì nói rõ tên quyền, kể cả khi vẫn xem được tệp', () => {
    stubViewer();
    render(
      <DmsDocumentsTab
        {...base}
        canUpload={false}
        uploadLocked
        groups={groups}
        canDeleteScan={false}
      />,
    );
    expect(screen.getByRole('note', { name: 'Bạn chưa có quyền tải tệp lên' })).toBeTruthy();
    expect(screen.getByText('Thêm tài liệu và tải tệp lên')).toBeTruthy();
    expect(screen.queryByText('Tải tệp, in')).toBeNull();
  });

  it('thiếu cả hai quyền thì gộp trong một thông báo', () => {
    render(
      <DmsDocumentsTab
        {...base}
        canUpload={false}
        uploadLocked
        hiddenFileCount={3}
        groups={groups.map((g) => ({ ...g, files: [] }))}
        canDeleteScan={false}
      />,
    );
    expect(screen.getAllByRole('note')).toHaveLength(1);
    expect(screen.getByText('Tải tệp, in')).toBeTruthy();
    expect(screen.getByText('Thêm tài liệu và tải tệp lên')).toBeTruthy();
  });
});
