import { getJson } from './case-api';
import { DMS_DOMAIN_LABELS } from './dms';

export type PeriodUnit = 'day' | 'month';

/** Một dòng do DB trả: số liệu của một nghiệp vụ trong một ngày (hoặc tháng) ghi sổ. */
export interface PeriodRow {
  readonly period: string;
  readonly domain: string;
  readonly recorded_cases: number;
  readonly documents: number;
  readonly scans: number;
  readonly missing_scan_cases: number;
}

export interface PeriodTotals {
  readonly recorded_cases: number;
  readonly documents: number;
  readonly scans: number;
  readonly missing_scan_cases: number;
}

export interface PeriodLine extends PeriodTotals {
  readonly period: string;
  /** Số hồ sơ ghi sổ theo nghiệp vụ trong kỳ này. */
  readonly byDomain: Readonly<Record<string, number>>;
}

export interface PeriodReport {
  readonly lines: readonly PeriodLine[];
  readonly domains: readonly string[];
  readonly totals: PeriodTotals;
  /** Số hồ sơ ghi sổ theo nghiệp vụ trong cả khoảng. */
  readonly domainTotals: Readonly<Record<string, number>>;
}

const ZERO: PeriodTotals = { recorded_cases: 0, documents: 0, scans: 0, missing_scan_cases: 0 };
const add = (a: PeriodTotals, b: PeriodTotals): PeriodTotals => ({
  recorded_cases: a.recorded_cases + b.recorded_cases,
  documents: a.documents + b.documents,
  scans: a.scans + b.scans,
  missing_scan_cases: a.missing_scan_cases + b.missing_scan_cases,
});

const DOMAIN_ORDER = Object.keys(DMS_DOMAIN_LABELS);

/** Gộp các dòng (kỳ × nghiệp vụ) thành bảng một dòng mỗi kỳ, cột theo nghiệp vụ. Kỳ không có hồ sơ nào thì không có dòng. */
export function pivotPeriodRows(rows: readonly PeriodRow[], domain?: string): PeriodReport {
  const kept = domain ? rows.filter((r) => r.domain === domain) : rows;
  const byPeriod = new Map<string, { t: PeriodTotals; d: Record<string, number> }>();
  const domainTotals: Record<string, number> = {};
  let totals = ZERO;
  for (const r of kept) {
    const cur = byPeriod.get(r.period) ?? { t: ZERO, d: {} };
    cur.t = add(cur.t, r);
    cur.d[r.domain] = (cur.d[r.domain] ?? 0) + r.recorded_cases;
    byPeriod.set(r.period, cur);
    domainTotals[r.domain] = (domainTotals[r.domain] ?? 0) + r.recorded_cases;
    totals = add(totals, r);
  }
  const lines = [...byPeriod.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([period, v]) => ({ period, ...v.t, byDomain: v.d }));
  const domains = Object.keys(domainTotals).sort(
    (a, b) =>
      (DOMAIN_ORDER.indexOf(a) + 1 || 99) - (DOMAIN_ORDER.indexOf(b) + 1 || 99) ||
      a.localeCompare(b),
  );
  return { lines, domains, totals, domainTotals };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Ngày hôm nay theo giờ Việt Nam, dạng YYYY-MM-DD. */
export function todayVn(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(now);
}

export const isIsoDate = (s: string | undefined): s is string =>
  !!s &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) &&
  new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

export interface PeriodParams {
  readonly from: string;
  readonly to: string;
  readonly unit: PeriodUnit;
  readonly domain?: string;
}

/** Đọc tham số URL; thiếu hoặc sai thì lấy từ đầu tháng đến hôm nay, theo ngày. Ngày đảo ngược được đổi chỗ. */
export function parsePeriodParams(
  sp: { from?: string; to?: string; unit?: string; nv?: string },
  today: string = todayVn(),
): PeriodParams {
  let from = isIsoDate(sp.from) ? sp.from : `${today.slice(0, 7)}-01`;
  let to = isIsoDate(sp.to) ? sp.to : today;
  if (to < from) [from, to] = [to, from];
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  const unit: PeriodUnit = sp.unit === 'month' || days > 366 ? 'month' : 'day';
  const domain = sp.nv && sp.nv in DMS_DOMAIN_LABELS ? sp.nv : undefined;
  return { from, to, unit, domain };
}

/** 2026-12-04 → 04/12/2026; kỳ tháng (ngày 01) → 12/2026. */
export function periodLabel(period: string, unit: PeriodUnit): string {
  const [y, m, d] = period.split('-');
  return unit === 'month' ? `${m}/${y}` : `${d}/${m}/${y}`;
}

/** Mốc nhanh: tháng này, tháng trước, quý này, năm nay (tính từ ngày hôm nay theo giờ Việt Nam). */
export function presetRanges(today: string = todayVn()): readonly {
  key: string;
  label: string;
  from: string;
  to: string;
  unit: PeriodUnit;
}[] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  const lastDayPrev = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  const q0 = Math.floor((m - 1) / 3) * 3 + 1;
  return [
    { key: 'thang-nay', label: 'Tháng này', from: `${y}-${pad(m)}-01`, to: today, unit: 'day' },
    {
      key: 'thang-truoc',
      label: 'Tháng trước',
      from: `${prevY}-${pad(prevM)}-01`,
      to: `${prevY}-${pad(prevM)}-${pad(lastDayPrev)}`,
      unit: 'day',
    },
    { key: 'quy-nay', label: 'Quý này', from: `${y}-${pad(q0)}-01`, to: today, unit: 'month' },
    { key: 'nam-nay', label: 'Năm nay', from: `${y}-01-01`, to: today, unit: 'month' },
  ];
}

const esc = (s: string) => {
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** CSV (BOM UTF-8 để Excel mở đúng tiếng Việt): mỗi kỳ một dòng, cột theo nghiệp vụ, rồi tài liệu, bản scan, hồ sơ thiếu scan; dòng cuối là tổng. */
export function periodReportToCsv(report: PeriodReport, unit: PeriodUnit): string {
  const head = [
    unit === 'month' ? 'Tháng' : 'Ngày',
    ...report.domains.map((d) => DMS_DOMAIN_LABELS[d] ?? d),
    'Tổng hồ sơ ghi sổ',
    'Tài liệu',
    'Bản scan',
    'Hồ sơ thiếu scan',
  ];
  const row = (label: string, t: PeriodTotals, by: Readonly<Record<string, number>>) => [
    label,
    ...report.domains.map((d) => String(by[d] ?? 0)),
    String(t.recorded_cases),
    String(t.documents),
    String(t.scans),
    String(t.missing_scan_cases),
  ];
  const lines = [
    head,
    ...report.lines.map((l) => row(periodLabel(l.period, unit), l, l.byDomain)),
    row('Tổng', report.totals, report.domainTotals),
  ];
  return String.fromCharCode(0xfeff) + lines.map((l) => l.map(esc).join(',')).join('\r\n');
}

export async function loadDmsReportByPeriod(
  cookie: string | null,
  officeId: string,
  p: PeriodParams,
  branchId?: string,
): Promise<PeriodRow[] | 'error'> {
  const body = await getJson<{ rows: PeriodRow[] }>(
    `/dms/report/by-period?officeId=${encodeURIComponent(officeId)}&from=${p.from}&to=${p.to}&unit=${p.unit}${branchId ? `&branchId=${encodeURIComponent(branchId)}` : ''}`,
    cookie,
  );
  return body === 'error' || body === 404 ? 'error' : body.rows;
}
