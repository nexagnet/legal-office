// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DmsEthvPanel } from '../components/DmsEthvPanel';
import type { EthvExport } from '../lib/dms-ethv';

afterEach(cleanup);

const data = (over: Partial<EthvExport> = {}): EthvExport => ({
  caseId: 'c1',
  ready: true,
  fields: {
    soVibang: '37/2026/VB-THV',
    ngayLap: '05/11/2026',
    thvHoTen: 'Nguyễn Văn Thử',
    thvSoThe: 'THU-001',
    thongTinSuKien: 'Ghi nhận việc A\ntại B',
  },
  issues: [],
  contentLength: 21,
  noteMax: 1000,
  scan: {
    fileId: 'f1',
    sha256: 'a'.repeat(64),
    mime: 'application/pdf',
    sizeBytes: 2048,
    downloadPath: '/dms/files/f1/download',
  },
  ...over,
});

describe('DmsEthvPanel', () => {
  it('hiện 5 ô, mỗi ô có nút sao chép, đếm ký tự và liên kết tải scan', () => {
    render(<DmsEthvPanel data={data()} />);
    for (const v of ['37/2026/VB-THV', '05/11/2026', 'Nguyễn Văn Thử', 'THU-001'])
      expect(screen.getByText(v)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Sao chép/ })).toHaveLength(5);
    expect(screen.getByLabelText('21 trên 1000 ký tự')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Tải bản scan/ }).getAttribute('href')).toBe(
      '/api/dms/files/f1/download',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lỗi chặn hiện đỏ có role=alert; ô trống không có nút sao chép; thiếu scan có chú thích', () => {
    render(
      <DmsEthvPanel
        data={data({
          ready: false,
          fields: { ...data().fields, thvHoTen: '', thvSoThe: '' },
          issues: [
            {
              code: 'THV_MISSING',
              severity: 'error',
              field: 'thvHoTen',
              message: 'Hồ sơ chưa ghi Thừa hành viên.',
            },
            { code: 'SCAN_MISSING', severity: 'warning', field: null, message: 'Chưa có scan.' },
          ],
          scan: null,
        })}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('Hồ sơ chưa ghi Thừa hành viên.')).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('Chưa có scan.');
    expect(screen.getAllByRole('button', { name: /^Sao chép/ })).toHaveLength(3);
    expect(screen.getByText('Hồ sơ chưa có bản scan để đính kèm.')).toBeTruthy();
  });

  it('nội dung nhiều dòng giữ nguyên xuống dòng khi hiển thị', () => {
    const { container } = render(<DmsEthvPanel data={data()} />);
    const span = [...container.querySelectorAll('span')].find((s) =>
      s.textContent?.startsWith('Ghi nhận việc A'),
    );
    expect(span?.className).toContain('whitespace-pre-wrap');
  });
});
