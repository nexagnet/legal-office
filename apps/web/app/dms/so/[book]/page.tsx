import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AdminBanner } from '../../../../components/admin-banner';
import { BookPdfViewer } from '../../../../components/BookPdfViewer';
import { Button } from '../../../../components/ui/button';
import { NO_EXPORT_HINT } from '../../../../lib/permission-model';
import { canExportBook, loadDmsBookCheck, loadMyDmsPermissions } from '../../../../lib/dms';
import { currentSession, requestCookie } from '../../../../lib/server';
import { DropdownSelect } from '../../../../components/ui/dropdown-select';

export const dynamic = 'force-dynamic';

const CODES: Record<string, string> = {
  's-01': 'S-01',
  's-02': 'S-02',
  's-04': 'S-04',
  's-05': 'S-05',
  'vt-den': 'VT-DEN',
  'vt-di': 'VT-DI',
  'vt-nb': 'VT-NB',
};

export default async function DmsBookPage({
  params,
  searchParams,
}: {
  params: Promise<{ book: string }>;
  searchParams: Promise<{ year?: string }>;
}) {
  const code = CODES[(await params).book];
  if (!code) notFound();
  const rawYear = Number((await searchParams).year);
  const year =
    Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= 2100
      ? rawYear
      : new Date().getFullYear();
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Xuất sổ {code}</h1>
        <div className="state" role="alert">
          <h2>Cần đăng nhập</h2>
          <p>
            <Link href="/login">Đăng nhập</Link> để xem sổ.
          </p>
        </div>
      </section>
    );
  }
  const officeId = session.branches[0]?.officeId ?? session.memberships[0]?.officeId;
  if (!officeId) notFound();
  const bookUrl = (format: 'csv' | 'pdf' | 'docx', preview = false) =>
    `/api/dms/books/${code}?${new URLSearchParams({
      officeId,
      year: String(year),
      format,
      ...(preview ? { preview: '1' } : {}),
    })}`;
  const cookie = await requestCookie();
  const canExport = canExportBook(await loadMyDmsPermissions(cookie, officeId));
  // Tự kiểm tra: sổ có thiếu dòng không (chỉ người có quyền xuất mới đủ dữ liệu để kiểm).
  const verdict = canExport ? await loadDmsBookCheck(cookie, officeId, code, year) : null;
  const check = verdict && verdict !== 'error' && verdict.allowed ? verdict.check : null;
  const gap = check && !check.complete ? check : null;
  const years = [year - 2, year - 1, year, year + 1].filter((y) => y >= 2000);
  return (
    <section aria-labelledby="t">
      <AdminBanner
        crumb={[
          ['Xuất sổ nghiệp vụ', '/dms/so'],
          [`Sổ ${code}`, undefined],
        ]}
        title={`Xuất sổ ${code} · Xem trước`}
        sub="Xem trước sổ theo đúng mẫu để xuất in."
      />
      <h1 id="t" className="sr-only">
        Xuất sổ {code} · {year}
      </h1>
      <div className="print-hide mb-4 flex flex-wrap items-center justify-between gap-3">
        <form method="get" className="flex flex-wrap items-center gap-3 text-sm">
          <label>
            <span className="sr-only">Năm</span>
            <DropdownSelect
              name="year"
              defaultValue={year}
              className="min-h-11 rounded-[10px] border border-line-strong bg-surface px-3"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  Năm {y}
                </option>
              ))}
            </DropdownSelect>
          </label>
          <Button type="submit" variant="secondary">
            Xem
          </Button>
          <span className="muted">
            Quyển số: 01 · Mở sổ 01/01 · Khóa sổ 31/12 · in hàng tháng, giáp lai
          </span>
        </form>
      </div>
      {canExport ? null : (
        <p
          role="alert"
          data-testid="book-incomplete-warning"
          className="print-hide mb-3 rounded-xl bg-[#fde8e8] px-4 py-2 text-sm font-medium text-[#8a1c1c]"
        >
          Sổ này chưa đầy đủ vì bạn không có quyền “Xuất sổ nghiệp vụ”: chỉ hiện các dòng bạn được
          xem. Không dùng để nộp. Nhờ Admin cấp quyền này (ở Nhóm quyền) nếu bạn phụ trách in sổ.
        </p>
      )}
      {gap ? (
        <p
          role="alert"
          data-testid="book-gap-warning"
          className="print-hide mb-3 rounded-xl bg-[#fde8e8] px-4 py-2 text-sm font-medium text-[#8a1c1c]"
        >
          Sổ có vẻ thiếu dòng: STT cuối là {gap.lastStt} nhưng{' '}
          {gap.missingCount > 0
            ? `không thấy STT ${gap.missing.join(', ')}${gap.missingCount > gap.missing.length ? ` và ${gap.missingCount - gap.missing.length} số khác` : ''}`
            : `chỉ lấy được ${gap.rows}/${gap.expectedRows} dòng`}
          . Kiểm tra lại trước khi in nộp Sở và báo quản trị nếu vẫn thiếu.
        </p>
      ) : null}
      <BookPdfViewer
        pdfUrl={bookUrl('pdf', true)}
        exportUrl={bookUrl('pdf')}
        canExport={canExport}
        downloadName={`${code}-${year}.pdf`}
      >
        {canExport ? (
          <>
            <Button asChild variant="secondary">
              <a className="no-underline" href={bookUrl('csv')}>
                Xuất Excel
              </a>
            </Button>
            <Button asChild variant="secondary">
              <a className="no-underline" href={bookUrl('docx')} download={`${code}-${year}.docx`}>
                Xuất Word
              </a>
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="secondary" disabled title={NO_EXPORT_HINT}>
              Xuất Excel
            </Button>
            <Button type="button" variant="secondary" disabled title={NO_EXPORT_HINT}>
              Xuất Word
            </Button>
          </>
        )}
      </BookPdfViewer>
      <p className="print-hide mt-3 rounded-xl bg-[#fdf0d5] px-4 py-2 text-sm text-[#5a3d00]">
        Khung trên là file PDF sẽ in (A4 ngang) đúng mẫu Phụ lục I Thông tư 08/2026/TT-BTP; ô chưa
        có dữ liệu để trống. Muốn tự sửa nội dung (ví dụ gõ lại địa chỉ) thì bấm Xuất Word.
      </p>
    </section>
  );
}
