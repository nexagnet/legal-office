'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { DmsBookColumn, DmsThvAssignMode, DmsThvOption } from '../lib/dms';
import { caseNumberExample, numberPrefix } from '../lib/dms-number';
import { NumberDateInput } from './NumberDateInput';
import { autoCaseTitle } from '../lib/dms-case-title';
import { failureText, responseText, timedFetch } from '../lib/client-fetch';
import { useDraftDirty } from '../lib/draft-dirty';
import { uploadUnclassified } from './DmsCaseActions';
import { Button } from './ui/button';
import { AttrInput } from './AttrInput';
import { ThvSelect } from './ThvSelect';
import { Input, Select } from './ui/field';

/**
 * Trang tạo hồ sơ theo Figma "Tạo hồ sơ". A chỉ gồm đúng các cột của sổ S-0x (không thêm ô nào khác); B tải tài liệu không
 * giới hạn, không phân loại; C là thông tin không vào sổ (Tên hồ sơ, SĐT khách hàng, Ghi chú). Phần hệ thống tự sinh
 * (số hồ sơ, trạng thái, người tạo, ngày tạo) không hiện. Chỉ tạo BẢN NHÁP: số hồ sơ và STT cấp khi xác nhận lưu chính thức
 * (N3, N8). Tệp đã chọn được tải lên ngay sau khi tạo xong bản nháp. Quyền do máy chủ kiểm.
 */
export function NewDmsCasePage({
  officeId,
  domainCode,
  domainLabel,
  bookCode,
  columns,
  createdOn,
  cancelHref,
  redirectBase,
  thvOptions = [],
  canAssignThv = false,
  assignMode = 'MANUAL',
}: {
  readonly officeId: string;
  readonly domainCode: string;
  readonly domainLabel: string;
  readonly bookCode: string;
  /** Cột nhập tay của sổ (cả 4 sổ: mỗi hồ sơ một dòng sổ). */
  readonly columns: readonly DmsBookColumn[];
  /** Không còn hiển thị (phần hệ thống tự sinh được ẩn); giữ để trang gọi không phải đổi. */
  readonly creatorName?: string;
  /** Ngày hiện tại theo giờ Việt Nam, đã định dạng. */
  readonly createdOn: string;
  readonly cancelHref: string;
  readonly redirectBase: string;
  /** Thừa hành viên của văn phòng (mọi chi nhánh): ô cột THV chỉ chọn trong danh sách này, chữ ghi sổ "Họ tên (số thẻ: N)". */
  readonly thvOptions?: readonly DmsThvOption[];
  /** Người tạo có quyền gắn THV phụ trách: chọn THV thì hiện hộp xác nhận và gắn ngay sau khi tạo nháp. */
  readonly canAssignThv?: boolean;
  /** Công tắc của văn phòng: Tự động (có quyền ngay) hoặc Cấp tay (chờ Admin). */
  readonly assignMode?: DmsThvAssignMode;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dupWarn, setDupWarn] = useState<string | null>(null);
  const dirty = useDraftDirty('new-case', `Tạo hồ sơ ${domainLabel}`);
  const [branches, setBranches] = useState<readonly { id: string; name: string }[]>([]);

  // Chi nhánh người này được cấp. Một chi nhánh: máy chủ tự gắn. Nhiều chi nhánh: phải chọn. Lỗi tải: để máy chủ quyết định.
  useEffect(() => {
    let alive = true;
    fetch(`/api/dms/me/branches?officeId=${encodeURIComponent(officeId)}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ rows: { id: string; name: string }[] }>) : null))
      .then((b) => {
        if (alive && b) setBranches(b.rows);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [officeId]);

  // Tống đạt: số văn bản nhập tay, không bắt buộc. Trùng chỉ cảnh báo, không chặn.
  async function checkDup(value: string) {
    const v = value.trim();
    if (domainCode !== 'tongdat' || v === '') return setDupWarn(null);
    try {
      const q = new URLSearchParams({
        officeId,
        domain: 'tongdat',
        cols: JSON.stringify({ so_ngay_van_ban: { c: v } }),
        limit: '1',
        total: 'true',
      });
      const r = await fetch(`/api/dms/case-search?${q}`);
      const j = r.ok ? ((await r.json()) as { total?: number | null }) : null;
      setDupWarn(
        j && (j.total ?? 0) > 0
          ? `Đã có ${j.total} hồ sơ Tống đạt ghi số này. Kiểm tra lại nếu bị trùng.`
          : null,
      );
    } catch {
      setDupWarn(null);
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const text = (name: string) => {
      const el = form.elements.namedItem(name);
      return el instanceof HTMLInputElement || el instanceof HTMLSelectElement
        ? el.value.trim()
        : '';
    };
    const attributes: Record<string, unknown> = {};
    for (const c of columns) if (text(c.key)) attributes[c.key] = text(c.key);
    const title = text('title') || autoCaseTitle(domainLabel, columns, attributes, createdOn);
    const picked = form.elements.namedItem('files');
    const files = picked instanceof HTMLInputElement ? [...(picked.files ?? [])] : [];
    const thvUserId = text('thua_hanh_vien__id');
    if (text('note')) attributes.note = text('note');
    // SĐT khách hàng (N1): chỉ gửi khi có nhập; không vào sổ.
    if (text('phone')) attributes.so_dien_thoai = text('phone');
    setBusy(true);
    setError(null);
    try {
      const res = await timedFetch('/api/dms/cases', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          officeId,
          domain: domainCode,
          title,
          attributes,
          ...(text('branch') ? { branchId: text('branch') } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { code?: string; label?: string };
      if (!res.ok)
        return setError(
          res.status === 400 && !json.code
            ? 'Thông tin chưa hợp lệ, kiểm tra lại số điện thoại.'
            : responseText(res.status, json.code),
        );
      dirty.saved();
      if (!json.label) return router.push(cancelHref);
      // Gắn THV phụ trách (người chọn đã bấm đồng ý ở hộp xác nhận). Lỗi gắn không làm mất bản nháp: trang hồ sơ hiện tình trạng.
      if (canAssignThv && thvUserId) {
        await timedFetch(`/api/dms/cases/${json.label}/thv-assignee`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ thvUserId, ack: true }),
        }).catch(() => undefined);
      }
      // Bản nháp đã có: tải tệp đã chọn. Tải lỗi vẫn vào hồ sơ (tab Tài liệu) để tải lại, không mất bản nháp.
      const up = files.length > 0 ? await uploadUnclassified(json.label, files) : null;
      if (up && up.failed.length > 0) {
        // Tệp lỗi: vào tab Tài liệu kèm tên tệp và lý do để người dùng tải lại (hồ sơ nháp đã được tạo, không tạo lại).
        const q = new URLSearchParams({ tab: 'tai-lieu' });
        for (const f of up.failed.slice(0, 10))
          q.append('loi', `${f.name}: ${f.message}`.slice(0, 200));
        return router.push(`${redirectBase}/${json.label}?${q}`);
      }
      router.push(`${redirectBase}/${json.label}`);
    } catch (err) {
      setError(failureText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      onChange={dirty.onChange}
      aria-label={`Tạo hồ sơ ${domainLabel}`}
      className="grid gap-4"
    >
      <p className="rounded-xl bg-[#fdf0d5] px-4 py-2 text-sm text-[#5a3d00]">
        <strong>Bản nháp</strong> · Chưa ghi Sổ {bookCode}; sửa tự do cho đến khi bấm "Xác nhận lưu
        chính thức".
      </p>

      <section aria-labelledby="new-a" className="rounded-2xl bg-surface p-5 shadow-sm">
        <h2 id="new-a" className="font-serif text-lg font-bold">
          A. Thông tin {domainLabel} — phục vụ Sổ {bookCode}
        </h2>
        <div className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          {columns.map((c) => (
            <label key={c.key} className="flex flex-col gap-1 text-[13px] font-semibold">
              {/* grow: nhãn dài ngắn khác nhau thì các ô nhập trong cùng hàng vẫn thẳng nhau. */}
              <span className="grow">
                Cột {c.no}: {c.group ? `${c.group} · ` : ''}
                {c.heading}
              </span>
              {c.autoNumber ? (
                <NumberDateInput
                  name={c.key}
                  prefix={numberPrefix(domainCode, new Date().getFullYear())}
                />
              ) : c.key === 'thua_hanh_vien' ? (
                <ThvSelect
                  name={c.key}
                  options={thvOptions}
                  canAssign={canAssignThv}
                  mode={assignMode}
                />
              ) : (
                <AttrInput
                  name={c.key}
                  tick={c.tick}
                  {...(domainCode === 'tongdat' && c.key === 'so_ngay_van_ban'
                    ? { onBlur: (e) => void checkDup(e.currentTarget.value) }
                    : {})}
                />
              )}
              {domainCode === 'tongdat' && c.key === 'so_ngay_van_ban' && dupWarn ? (
                <span role="status" className="text-[12px] font-normal text-[#8a5a00]">
                  {dupWarn}
                </span>
              ) : null}
            </label>
          ))}
        </div>
        <p className="mt-3 rounded-lg bg-[#eef3fb] px-3 py-2 text-[13px]">
          {domainCode === 'tongdat'
            ? 'Số văn bản tống đạt tự nhập (gõ cả chữ và số, không bắt buộc); hệ thống chỉ cấp STT khi xác nhận lưu chính thức.'
            : `Số hồ sơ tự cấp khi xác nhận lưu chính thức, trùng phần đầu với STT (STT 30 → ${caseNumberExample(domainCode, new Date().getFullYear())}).`}
        </p>
      </section>

      <section aria-labelledby="new-b" className="rounded-2xl bg-surface p-5 shadow-sm">
        <h2 id="new-b" className="font-serif text-lg font-bold">
          B. Tài liệu đính kèm
        </h2>
        <input
          type="file"
          name="files"
          multiple
          accept="application/pdf,image/jpeg,image/png"
          aria-label="Chọn tệp đính kèm"
          className="mt-3 block w-full min-w-0 text-[13px] file:mr-3 file:cursor-pointer file:rounded-[10px] file:border-0 file:bg-accent-soft file:px-4 file:py-2 file:text-[13px] file:font-semibold file:text-accent"
        />
        <p className="mt-2 text-xs text-muted">
          PDF, JPEG hoặc PNG, chọn nhiều tệp được. Tệp tải lên ngay sau khi lưu nháp.
        </p>
      </section>

      <section aria-labelledby="new-c" className="rounded-2xl bg-surface p-5 shadow-sm">
        <h2 id="new-c" className="font-serif text-lg font-bold">
          C. Thông tin khác — không vào sổ
        </h2>
        <div className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          {branches.length > 1 ? (
            <label className="flex flex-col gap-1 text-[13px] font-semibold sm:col-span-2">
              Chi nhánh
              <Select name="branch" required defaultValue="">
                <option value="" disabled>
                  Chọn chi nhánh
                </option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </label>
          ) : branches.length === 1 ? (
            <p className="text-[13px] sm:col-span-2" data-testid="single-branch">
              <span className="font-semibold">Chi nhánh:</span> {branches[0]!.name}
            </p>
          ) : null}
          <label className="flex flex-col gap-1 text-[13px] font-semibold sm:col-span-2">
            Tên hồ sơ
            <Input name="title" maxLength={500} placeholder="Bỏ trống: hệ thống tự đặt" />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold">
            SĐT khách hàng
            <Input
              name="phone"
              type="tel"
              inputMode="tel"
              maxLength={20}
              pattern="\+?[0-9 .\(\)\-]{8,20}"
              title="Số điện thoại 8-15 chữ số, có thể có dấu cách, chấm, gạch, ngoặc hoặc +84"
            />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold sm:col-span-2 lg:col-span-4">
            Ghi chú
            <Input name="note" maxLength={1000} />
          </label>
        </div>
      </section>

      {error ? (
        <p role="alert" className="text-sm">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-3">
        <Button asChild variant="secondary">
          <Link className="no-underline" href={cancelHref}>
            Hủy
          </Link>
        </Button>
        <Button type="submit" loading={busy}>
          Lưu nháp
        </Button>
      </div>
    </form>
  );
}
