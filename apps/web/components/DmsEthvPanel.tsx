import { CopyValueButton } from './CopyValueButton';
import { InfoCard } from './ui/case-detail';
import type { EthvDeclaration, EthvExport, EthvFields } from '../lib/dms-ethv';
import { DmsEthvPushButton } from './DmsEthvPushButton';
import { DmsEthvStatus } from './DmsEthvStatus';
import { PermissionNotice, VIEW_FILES_PERMISSION } from './ui/permission-notice';

const ROWS: readonly (readonly [keyof EthvFields, string])[] = [
  ['soVibang', 'Số vi bằng'],
  ['ngayLap', 'Ngày lập vi bằng'],
  ['thvHoTen', 'Thừa hành viên lập vi bằng (họ tên)'],
  ['thvSoThe', 'Số thẻ Thừa hành viên (để chọn đúng người)'],
  ['thongTinSuKien', 'Thông tin sự kiện/hành vi yêu cầu lập vi bằng'],
];

/**
 * Dữ liệu để khai báo hồ sơ vi bằng lên eTHV: 5 ô đúng định dạng của eTHV, mỗi ô có nút sao chép. Hệ thống không tự gửi gì sang
 * eTHV; nhân viên dán vào form của eTHV và tự bấm Gửi. Lỗi chặn (đỏ) phải xử lý theo quy trình sửa đổi hồ sơ trước.
 */
export function DmsEthvPanel({
  data,
  declaration,
  userId,
  isAdmin = false,
}: {
  readonly data: EthvExport;
  readonly declaration?: EthvDeclaration;
  readonly userId?: string | null;
  readonly isAdmin?: boolean;
}) {
  const errors = data.issues.filter((i) => i.severity === 'error');
  const warnings = data.issues.filter((i) => i.severity === 'warning');
  return (
    <>
      <InfoCard title="Khai báo lên eTHV" id="ethv-fields">
        <p className="m-0 mb-4 text-sm text-muted">
          Sao chép từng ô sang form &quot;Khai báo Vi bằng&quot; trên eTHV, rồi tự bấm Gửi khai báo.
          Hệ thống không gửi thay.
        </p>
        {errors.length > 0 ? (
          <div
            role="alert"
            className="mb-4 rounded-xl bg-[#fde8e8] px-4 py-3 text-[13px] text-[#7a1f1f]"
          >
            <strong>Chưa khai báo được:</strong>
            <ul className="m-0 mt-1 list-disc pl-5">
              {errors.map((i) => (
                <li key={i.code}>{i.message}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {warnings.length > 0 ? (
          <div
            role="note"
            className="mb-4 rounded-xl bg-[#fdf0d5] px-4 py-3 text-[13px] text-[#5a3d00]"
          >
            <strong>Lưu ý:</strong>
            <ul className="m-0 mt-1 list-disc pl-5">
              {warnings.map((i) => (
                <li key={i.code}>{i.message}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <dl className="m-0 grid gap-4 text-sm">
          {ROWS.map(([key, label]) => {
            const value = data.fields[key];
            const isNote = key === 'thongTinSuKien';
            return (
              <div key={key} className="min-w-0">
                <dt className="text-xs font-normal text-muted">
                  {label}
                  {isNote ? (
                    <span
                      className="ml-2"
                      aria-label={`${data.contentLength} trên ${data.noteMax} ký tự`}
                    >
                      {data.contentLength}/{data.noteMax}
                    </span>
                  ) : null}
                </dt>
                <dd className="m-0 mt-0.5 flex items-start justify-between gap-3">
                  <span className="min-w-0 whitespace-pre-wrap break-words font-semibold text-ink">
                    {value === '' ? '—' : value}
                  </span>
                  {value === '' ? null : <CopyValueButton value={value} label={label} />}
                </dd>
              </div>
            );
          })}
        </dl>
        {data.ready && userId && !declaration?.declared ? (
          <DmsEthvPushButton caseId={data.caseId} userId={userId} />
        ) : null}
      </InfoCard>
      {declaration ? (
        <DmsEthvStatus caseId={data.caseId} declaration={declaration} isAdmin={isAdmin} />
      ) : null}
      <InfoCard title="Tệp đính kèm trên eTHV" id="ethv-scan">
        {data.scan ? (
          <p className="m-0 text-sm">
            <a href={`/api${data.scan.downloadPath}`} download>
              Tải bản scan ({Math.max(1, Math.round(data.scan.sizeBytes / 1024))} KB)
            </a>{' '}
            để đính kèm vào ô &quot;Tệp đính kèm&quot; của form eTHV.
          </p>
        ) : data.issues.some((i) => i.code === 'SCAN_MISSING') ? (
          <p className="m-0 text-sm text-muted">Hồ sơ chưa có bản scan để đính kèm.</p>
        ) : (
          <PermissionNotice
            title="Bạn chưa có quyền xem tệp"
            needs={[{ permission: VIEW_FILES_PERMISSION, to: 'để tải bản scan đính kèm eTHV' }]}
          />
        )}
      </InfoCard>
    </>
  );
}
