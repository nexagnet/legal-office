import Link from 'next/link';
import type { ReactNode } from 'react';
import type { DmsBookRow, DmsBookSpec } from '../lib/dms';
import { scanState } from '../lib/dms';
import type { DmsSearchCase } from '../lib/dms-browse';
import { bookGetter, sttRange, type ListColumn } from '../lib/dms-list-layout';
import { returnedLabels } from '../lib/dms-list-layout';
import { EditGrantBadge } from './DmsEditGrant';
import { ReturnedToggle } from './ReturnedToggle';
import { DmsColumnFilter, type DmsListView } from './DmsColumnFilter';
import { DataTable } from './ui/data-table';

const headText = (c: ListColumn, sttLabel: string): ReactNode =>
  c.special === 'stt' ? (
    `${sttLabel} · Mã hồ sơ`
  ) : c.special === 'number' ? (
    <>
      {c.head}
      <small className="dms-th-sub">tự động</small>
    </>
  ) : (
    c.head
  );

/** Cột thuộc sổ S-0x (tiêu đề và giá trị dùng Times New Roman như bản in): STT, cột sổ thường, cột số tự cấp của Văn thư. */
const inBook = (c: ListColumn): boolean =>
  c.special === 'stt' ||
  c.special === 'number' ||
  (c.special === undefined && c.cell !== undefined);
const headFont = (c: ListColumn): string | undefined => (inBook(c) ? 'font-so' : undefined);

/** Tiêu đề cột, kèm phễu lọc theo cột khi cột lọc được. */
const headOf = (
  c: ListColumn,
  sttLabel: string,
  ctx?: {
    readonly domain: string;
    readonly officeId: string;
    readonly view?: DmsListView;
    readonly valuesQuery?: string;
  },
): ReactNode =>
  ctx ? (
    <DmsColumnFilter
      domain={ctx.domain}
      officeId={ctx.officeId}
      columnId={c.id}
      listView={c.special === 'stt' ? ctx.view : undefined}
      valuesQuery={ctx.valuesQuery}
      head={headText(c, sttLabel)}
    />
  ) : (
    headText(c, sttLabel)
  );

/** Gộp các cột liên tiếp cùng `group` thành một ô tiêu đề; cột lẻ giữ nguyên. */
function groupCells(layout: readonly ListColumn[]) {
  const out: { label: string | null; cols: ListColumn[] }[] = [];
  for (const c of layout) {
    const last = out[out.length - 1];
    if (c.group && last && last.label === c.group) last.cols.push(c);
    else out.push({ label: c.group ?? null, cols: [c] });
  }
  return out;
}

/** Cột SĐT tắt sẵn trong "Cột hiển thị" (chủ dự án chốt 13/11/2026); bật lại bằng hộp chọn cột. */
const DEFAULT_HIDDEN = ['SĐT khách hàng'];

const shortDate = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Ho_Chi_Minh',
});

const Clamp = ({ children, muted = false }: { children: string; muted?: boolean }) =>
  children ? <span className={muted ? 'dms-clamp dms-sub' : 'dms-clamp'}>{children}</span> : null;

function ScanCell({ row }: { readonly row: DmsSearchCase }) {
  const scan = scanState(row);
  return (
    <span className="dms-scan">
      <span className="dms-pill" data-tone="info">
        {row.document_count} tài liệu
      </span>
      {scan === 'no-documents' ? (
        <span className="dms-pill" data-tone="danger">
          Chưa có tài liệu
        </span>
      ) : scan === 'missing' ? (
        <>
          <span className="dms-pill" data-tone="danger">
            Thiếu scan
          </span>
          <small>{row.scan_count} file</small>
        </>
      ) : (
        <>
          <span className="dms-pill" data-tone="ok">
            {row.scan_count} file
          </span>
          <small>đủ scan</small>
        </>
      )}
    </span>
  );
}

/**
 * Bảng danh sách bốn nghiệp vụ theo Figma "DMS v2": mỗi hồ sơ một hàng, cột theo `layout`
 * (STT · mã hồ sơ, các cột sổ cốt lõi, Tài liệu · Bản scan, Xem · Tải scan). Không bỏ cột: màn hẹp cuộn ngang
 * với cột đầu và cột thao tác cố định (DataTable).
 */
export function DmsDomainTable({
  rows,
  caption,
  basePath,
  layout,
  spec,
  byCase,
  sttLabel,
  tableKey,
  draft,
  canMarkReturned = false,
  filterCtx,
}: {
  /** Có quyền tích "Đã trả kết quả" (thêm tài liệu) ở miền này; máy chủ vẫn kiểm lại. */
  readonly canMarkReturned?: boolean;
  /** Có thì tiêu đề các cột lọc được hiện phễu lọc theo cột (chỉ danh sách chính thức của 4 nghiệp vụ). */
  readonly filterCtx?: {
    readonly domain: string;
    readonly officeId: string;
    readonly view?: DmsListView;
    readonly valuesQuery?: string;
  };
  /** Chế độ Nháp / Đã hủy (Figma 420:1420): chưa có STT, không có dòng sổ, thao tác riêng. */
  readonly draft?: { readonly kind: 'nhap' | 'da-huy'; readonly userId: string | undefined };
  readonly rows: readonly DmsSearchCase[];
  readonly caption: string;
  readonly basePath: string;
  readonly layout: readonly ListColumn[];
  readonly spec: DmsBookSpec | undefined;
  readonly byCase: ReadonlyMap<string, readonly DmsBookRow[]>;
  readonly sttLabel: string;
  readonly tableKey: string;
}) {
  const total = layout.reduce((n, c) => n + c.width, 0);
  return (
    <DataTable tableKey={tableKey} className="dms-table-wrap" defaultHiddenLabels={DEFAULT_HIDDEN}>
      <table
        className="dms-table"
        data-leafcols="true"
        data-labels={JSON.stringify(
          layout.map((c) => (c.special === 'stt' ? `${sttLabel} · Mã hồ sơ` : c.head)),
        )}
        style={{ '--dms-min': `${total}px` } as React.CSSProperties}
      >
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          {layout.map((c) => (
            // Phần trăm thay cho px: màn rộng các cột co đều cho vừa khung, không đẩy bảng cuộn ngang.
            <col key={c.id} style={{ width: `${((c.width / total) * 100).toFixed(3)}%` }} />
          ))}
        </colgroup>
        <thead>
          {layout.some((c) => c.group) ? (
            <>
              <tr>
                {groupCells(layout).map((g) =>
                  g.cols.length === 1 && !g.label ? (
                    <th
                      key={g.cols[0]!.id}
                      scope="col"
                      rowSpan={2}
                      className={headFont(g.cols[0]!)}
                      data-leaf={layout.indexOf(g.cols[0]!)}
                    >
                      {headOf(g.cols[0]!, sttLabel, filterCtx)}
                    </th>
                  ) : (
                    <th
                      key={g.cols[0]!.id}
                      scope="colgroup"
                      className="font-so"
                      colSpan={g.cols.length}
                      data-gstart={layout.indexOf(g.cols[0]!)}
                      data-gcount={g.cols.length}
                    >
                      {g.label}
                    </th>
                  ),
                )}
              </tr>
              <tr>
                {layout
                  .filter((c) => c.group)
                  .map((c) => (
                    <th
                      key={c.id}
                      scope="col"
                      className={headFont(c)}
                      data-leaf={layout.indexOf(c)}
                    >
                      {headOf(c, sttLabel, filterCtx)}
                    </th>
                  ))}
              </tr>
            </>
          ) : (
            <tr>
              {layout.map((c, i) => (
                <th key={c.id} scope="col" className={headFont(c)} data-leaf={i}>
                  {headOf(c, sttLabel, filterCtx)}
                </th>
              ))}
            </tr>
          )}
        </thead>
        {rows.map((r) => {
          const bookRows = byCase.get(r.id) ?? [];
          // Nháp chưa có dòng sổ: lấy thông tin người dùng đã nhập tạm trên hồ sơ (thuộc tính hồ sơ).
          const attr = (key: string): string => {
            const v = r.attributes[key];
            return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
          };
          const getters = draft ? [attr] : spec ? bookRows.map((br) => bookGetter(spec, br)) : [];
          const get = getters[0] ?? (() => '');
          const scan = scanState(r);
          const mine = draft ? r.created_by === draft.userId : false;
          const cells: ReactNode[] = layout.map((c) => {
            if (c.special === 'stt' && draft)
              return (
                <th key={c.id} scope="row" className="dms-stt">
                  <span className="dms-stt-in">
                    <b>Chưa có {sttLabel}</b>
                    <Link href={`${basePath}/${r.id}`} className="dms-code">
                      {draft.kind === 'da-huy' ? 'Đã hủy' : 'Nháp'} ·{' '}
                      {shortDate.format(new Date(r.created_at))}
                      {r.creator_name ? ` · ${r.creator_name}` : ''}
                    </Link>
                    <span className="dms-draft-tag" data-kind={draft.kind}>
                      {draft.kind === 'da-huy' ? 'Bản nháp đã hủy' : 'Bản nháp'}
                    </span>
                  </span>
                </th>
              );
            if (c.special === 'stt')
              return (
                <th key={c.id} scope="row" className="dms-stt">
                  <span className="dms-stt-in">
                    <b className="font-so">
                      {sttLabel} {sttRange(bookRows.map((br) => br.stt))}
                    </b>
                    <Link href={`${basePath}/${r.id}`} className="dms-code font-so">
                      {r.case_number ?? r.title}
                    </Link>
                    {r.case_number ? <Clamp muted>{r.title}</Clamp> : null}
                    {r.voided ? (
                      <span className="dms-pill" data-tone="danger">
                        {r.void_note ?? 'Đã hủy'}
                      </span>
                    ) : null}
                    {r.edit_grant ? (
                      <EditGrantBadge grant={r.edit_grant} href={`${basePath}/${r.id}`} />
                    ) : null}
                    {layout.some((x) => x.special === 'actions') ? (
                      <span className="dms-actions dms-stt-actions" aria-hidden="true">
                        {scan === 'ok' ? (
                          <>
                            <Link href={`${basePath}/${r.id}`} className="dms-btn" tabIndex={-1}>
                              Xem
                            </Link>
                            <Link
                              href={`${basePath}/${r.id}?tab=scan`}
                              className="dms-link"
                              tabIndex={-1}
                            >
                              Tải
                            </Link>
                          </>
                        ) : (
                          <Link
                            href={`${basePath}/${r.id}?tab=scan`}
                            className="dms-btn"
                            tabIndex={-1}
                          >
                            Tải scan lên
                          </Link>
                        )}
                      </span>
                    ) : null}
                  </span>
                </th>
              );
            if (c.special === 'phone') {
              // Hồ sơ chính thức: SĐT do máy chủ gộp từ giá trị hiện hành; nháp: lấy thuộc tính đang soạn.
              const phone = r.phone ?? (draft ? attr('so_dien_thoai') : '');
              return (
                <td key={c.id}>
                  {phone ? <Clamp>{phone}</Clamp> : <span aria-hidden="true">—</span>}
                </td>
              );
            }
            if (c.special === 'returned')
              return (
                <td key={c.id} className="dms-tick">
                  {draft ? (
                    <span aria-hidden="true">—</span>
                  ) : (
                    <ReturnedToggle
                      caseId={r.id}
                      initial={r.returned}
                      editable={canMarkReturned && r.status === 'RECORDED'}
                      caseLabel={r.case_number ?? r.title}
                      ariaPrefix={returnedLabels(r.domain).aria}
                    />
                  )}
                </td>
              );
            if (draft && c.special === 'number')
              return (
                <td key={c.id} className="dms-number font-so">
                  —
                </td>
              );
            if (draft && c.special === 'scan')
              return (
                <td key={c.id}>
                  <span className="dms-scan">
                    <span className="dms-pill" data-tone="info">
                      {r.document_count} tài liệu
                    </span>
                    <span className="dms-pill" data-tone="muted">
                      Chưa ghi sổ
                    </span>
                  </span>
                </td>
              );
            if (draft && c.special === 'actions')
              return (
                <td key={c.id}>
                  <span className="dms-actions dms-actions-draft">
                    {draft.kind === 'da-huy' ? (
                      <Link href={`${basePath}/${r.id}`} className="dms-btn">
                        Xem
                      </Link>
                    ) : mine ? (
                      <>
                        <Link href={`${basePath}/${r.id}`} className="dms-btn dms-btn-lg">
                          Tiếp tục soạn
                        </Link>
                        <Link href={`${basePath}/${r.id}`} className="dms-danger-link">
                          Hủy nháp
                        </Link>
                      </>
                    ) : (
                      <Link href={`${basePath}/${r.id}`} className="dms-pill" data-tone="info">
                        Chỉ xem (được cấp)
                      </Link>
                    )}
                  </span>
                </td>
              );
            if (c.special === 'number')
              return (
                <td key={c.id} className="dms-number font-so">
                  {bookRows[0]?.stt ?? '—'}
                </td>
              );
            if (c.special === 'scanlite')
              return (
                <td key={c.id}>
                  <span className="dms-pill" data-tone={scan === 'ok' ? 'ok' : 'danger'}>
                    {scan === 'ok' ? `${r.scan_count} scan` : 'Chưa có scan'}
                  </span>
                </td>
              );
            if (c.special === 'scan')
              return (
                <td key={c.id}>
                  <ScanCell row={r} />
                </td>
              );
            if (c.special === 'actions')
              return (
                <td key={c.id}>
                  <span className="dms-actions">
                    {scan === 'ok' ? (
                      <>
                        <Link href={`${basePath}/${r.id}`} className="dms-btn">
                          Xem
                        </Link>
                        <Link href={`${basePath}/${r.id}?tab=scan`} className="dms-link">
                          Tải
                        </Link>
                      </>
                    ) : (
                      <Link href={`${basePath}/${r.id}?tab=scan`} className="dms-btn">
                        {layout.some((c) => c.special === 'scanlite') ? 'Tải lên' : 'Tải scan lên'}
                      </Link>
                    )}
                  </span>
                </td>
              );
            const v = c.cell?.(get, getters) ?? { primary: '' };
            if (draft)
              return (
                <td key={c.id} className="font-so">
                  <Clamp>{v.primary || '—'}</Clamp>
                  <Clamp muted>{v.secondary || (v.primary ? '' : '—')}</Clamp>
                </td>
              );
            return (
              <td key={c.id} className={v.primary === '✓' ? 'dms-tick font-so' : 'font-so'}>
                <Clamp>{v.primary}</Clamp>
                <Clamp muted>{v.secondary ?? ''}</Clamp>
              </td>
            );
          });
          return (
            <tbody key={r.id} data-draft={draft ? draft.kind : undefined}>
              <tr>{cells}</tr>
            </tbody>
          );
        })}
      </table>
    </DataTable>
  );
}
