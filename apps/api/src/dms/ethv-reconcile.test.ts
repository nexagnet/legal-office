import { describe, expect, it } from 'vitest';
import { reconcileEthv, type OverviewCase } from './ethv-reconcile';

const cal = () => ({ workingWeekdays: [1, 2, 3, 4, 5], holidays: [] as string[] });
const NOW = new Date('2026-12-01T03:00:00Z'); // 10:00 ngày 01/12/2026 giờ Việt Nam (thứ Ba)

const c = (n: number, over: Partial<OverviewCase> = {}): OverviewCase => ({
  case_id: `case-${n}`,
  office_id: 'o1',
  case_number: `${String(n).padStart(3, '0')}/2026/VB-THV`,
  number_key: `${n}/2026/VB-THV`,
  date_text: '31/10/2026',
  declared: false,
  ethv_code: null,
  ...over,
});

describe('reconcileEthv', () => {
  it('khớp khi số (bỏ số 0 đầu), ngày và mã cùng đúng', () => {
    const r = reconcileEthv(
      [c(37, { declared: true, ethv_code: 'KB-1' })],
      [{ soVibang: '37/2026/VB-THV', ngayLap: 'ngày 31/10/2026', code: 'KB-1', status: null }],
      cal,
      NOW,
    );
    expect(r).toMatchObject({ checked: 1, matched: 1, differs: [], missingOnEthv: [] });
  });

  it('có trên eTHV nhưng không có hồ sơ: báo (nhập tay thẳng trên eTHV)', () => {
    const r = reconcileEthv(
      [],
      [{ soVibang: '99/2026/VB-THV', ngayLap: null, code: 'KB-9', status: null }],
      cal,
      NOW,
    );
    expect(r.notInLegalOffice).toEqual([{ soVibang: '99/2026/VB-THV', code: 'KB-9' }]);
  });

  it('có trên eTHV, có hồ sơ nhưng Legal Office chưa ghi nhận khai báo', () => {
    const r = reconcileEthv(
      [c(37)],
      [{ soVibang: '37/2026/VB-THV', ngayLap: '31/10/2026', code: 'KB-1', status: null }],
      cal,
      NOW,
    );
    expect(r.notRecordedHere).toEqual([
      { caseId: 'case-37', caseNumber: '037/2026/VB-THV', code: 'KB-1' },
    ]);
    expect(r.missingOnEthv).toEqual([]);
  });

  it('lệch ngày lập hoặc lệch mã', () => {
    const r = reconcileEthv(
      [c(37, { declared: true, ethv_code: 'KB-1' }), c(38, { declared: true, ethv_code: 'KB-2' })],
      [
        { soVibang: '37/2026/VB-THV', ngayLap: '30/10/2026', code: 'KB-1', status: null },
        { soVibang: '38/2026/VB-THV', ngayLap: '31/10/2026', code: 'KB-X', status: null },
      ],
      cal,
      NOW,
    );
    expect(r.matched).toBe(0);
    expect(r.differs).toEqual([
      { caseId: 'case-37', caseNumber: '037/2026/VB-THV', issues: ['DATE'] },
      { caseId: 'case-38', caseNumber: '038/2026/VB-THV', issues: ['CODE'] },
    ]);
  });

  it('chưa khai báo và không thấy trên eTHV: báo kèm hạn và cờ quá hạn, gần hạn nhất trước', () => {
    const r = reconcileEthv(
      [
        c(40, { date_text: '30/11/2026' }), // hạn 03/12/2026: còn hạn
        c(37, { date_text: '02/11/2026' }), // hạn 05/11/2026: quá hạn
        c(41, { date_text: 'chưa có' }), // không tính được hạn
      ],
      [],
      cal,
      NOW,
    );
    expect(r.missingOnEthv.map((m) => [m.caseNumber, m.dueDate, m.overdue])).toEqual([
      ['037/2026/VB-THV', '2026-11-05', true],
      ['040/2026/VB-THV', '2026-12-03', false],
      ['041/2026/VB-THV', null, false],
    ]);
  });

  it('một số khớp hai hồ sơ: báo mơ hồ, không báo oan "thiếu trên eTHV"', () => {
    const a = c(37, { case_id: 'a', office_id: 'o1' });
    const b = c(37, { case_id: 'b', office_id: 'o2' });
    const r = reconcileEthv(
      [a, b],
      [{ soVibang: '37/2026/VB-THV', ngayLap: '31/10/2026', code: 'KB-1', status: null }],
      cal,
      NOW,
    );
    expect(r.ambiguous).toEqual([
      { soVibang: '37/2026/VB-THV', caseNumbers: [a.case_number, b.case_number] },
    ]);
    expect(r.matched).toBe(0);
    expect(r.missingOnEthv).toEqual([]);
  });

  it('ngày hoặc mã không đọc được trên eTHV thì không báo lệch oan', () => {
    const r = reconcileEthv(
      [c(37, { declared: true, ethv_code: 'KB-1' })],
      [{ soVibang: '37/2026/VB-THV', ngayLap: null, code: null, status: null }],
      cal,
      NOW,
    );
    expect(r).toMatchObject({ matched: 1, differs: [] });
  });
});
