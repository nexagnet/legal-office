'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import {
  NETWORK_ERROR,
  UPLOAD_TIMEOUT_MS,
  failureText,
  responseText,
  timedFetch,
  tooLargeText,
} from '../lib/client-fetch';
import { useDirtyForms } from '../lib/draft-dirty';
import { Button } from './ui/button';
import { ConfirmModal } from './ui/confirm-modal';
import { Modal } from './ui/dialog';
import { Input } from './ui/field';

type Send = (path: string, body?: unknown) => Promise<boolean>;

function useSender() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send: Send = async (path, body) => {
    setBusy(true);
    setError(null);
    try {
      const res = await timedFetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { code?: string };
      if (!res.ok) {
        setError(responseText(res.status, json.code));
        return false;
      }
      router.refresh();
      return true;
    } catch (err) {
      setError(failureText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { send, error, busy, setError, setBusy, router };
}

const ACCEPT = 'application/pdf,image/jpeg,image/png';

/** Một tệp không tải lên được: `index` là vị trí trong danh sách người dùng đã chọn. */
export interface UploadFailure {
  readonly index: number;
  readonly name: string;
  readonly message: string;
}

export interface UploadResult {
  readonly done: number;
  /** Thông báo gộp cho người dùng (nêu rõ tên từng tệp lỗi); `null` khi mọi tệp đều tải được. */
  readonly error: string | null;
  readonly failed: readonly UploadFailure[];
}

function summarize(failed: readonly UploadFailure[]): string | null {
  if (failed.length === 0) return null;
  if (failed.length === 1) return `${failed[0]!.name}: ${failed[0]!.message}`;
  return `${failed.length} tệp không tải lên được: ${failed.map((f) => `${f.name} (${f.message})`).join('; ')}`;
}

/**
 * Tải lần lượt từng tệp lên một tài liệu đã có. Tệp nào lỗi (tệp hỏng, sai loại, mất mạng...) thì ghi lại rồi VẪN tải
 * tiếp các tệp sau; trả số tệp đã tải và danh sách tệp lỗi kèm lý do.
 */
export async function uploadFilesTo(
  documentId: string,
  files: readonly File[],
  isScan: boolean,
  /** Tên đặt cho từng tệp (cùng thứ tự với `files`); trống thì dùng tên tệp. */
  names: readonly string[] = [],
  /** Vị trí gốc của từng tệp trong danh sách người dùng chọn (khi đã lọc bớt tệp); mặc định là thứ tự hiện tại. */
  origins: readonly number[] = [],
): Promise<UploadResult> {
  let done = 0;
  const failed: UploadFailure[] = [];
  for (const [i, file] of files.entries()) {
    const name = names[i]?.trim() || file.name;
    const q = new URLSearchParams({ label: name.slice(0, 200), isScan: String(isScan) });
    const tooLarge = tooLargeText(file);
    if (tooLarge) {
      failed.push({ index: origins[i] ?? i, name: file.name, message: tooLarge });
      continue;
    }
    try {
      const res = await timedFetch(
        `/api/dms/documents/${documentId}/files?${q}`,
        {
          method: 'POST',
          headers: { 'content-type': file.type || 'application/octet-stream' },
          body: file,
        },
        UPLOAD_TIMEOUT_MS,
      );
      if (res.ok) {
        done += 1;
        continue;
      }
      const json = (await res.json().catch(() => ({}))) as { code?: string };
      failed.push({
        index: origins[i] ?? i,
        name: file.name,
        message: responseText(res.status, json.code),
      });
    } catch (err) {
      failed.push({ index: origins[i] ?? i, name: file.name, message: failureText(err) });
    }
  }
  return { done, error: summarize(failed), failed };
}

/**
 * Tải lên nhiều tệp một lượt vào tài liệu chung "Tài liệu khác" của hồ sơ (tạo ở lần tải đầu tiên, mỗi hồ sơ chỉ một).
 * Không hỏi loại, không hỏi tên: nhãn là tên tệp; mặc định tính là bản scan. Tệp lỗi (kể cả tệp rỗng) được báo rõ tên
 * và lý do, các tệp còn lại vẫn được tải.
 */
export async function uploadUnclassified(
  caseId: string,
  files: readonly File[],
  isScan = true,
  names: readonly string[] = [],
): Promise<UploadResult> {
  const all = files.map((f, i) => ({ f, i, name: names[i] ?? '' }));
  const empty: UploadFailure[] = all
    .filter((x) => x.f.size === 0)
    .map((x) => ({
      index: x.i,
      name: x.f.name,
      message: 'Tệp rỗng (0 byte), không tải lên được.',
    }));
  const keep = all.filter((x) => x.f.size > 0);
  if (keep.length === 0) return { done: 0, error: summarize(empty), failed: empty };
  let label: string | undefined;
  let madeError: string | null = null;
  try {
    const made = await timedFetch(`/api/dms/cases/${caseId}/other-document`, { method: 'POST' });
    const madeJson = (await made.json().catch(() => ({}))) as { code?: string; label?: string };
    if (made.ok && madeJson.label) label = madeJson.label;
    else madeError = responseText(made.status, madeJson.code);
  } catch (err) {
    madeError = failureText(err);
  }
  if (!label) {
    const failed = [
      ...empty,
      ...keep.map((x) => ({ index: x.i, name: x.f.name, message: madeError ?? NETWORK_ERROR })),
    ];
    return { done: 0, error: madeError ?? NETWORK_ERROR, failed };
  }
  const r = await uploadFilesTo(
    label,
    keep.map((x) => x.f),
    isScan,
    keep.map((x) => x.name),
    keep.map((x) => x.i),
  );
  const failed = [...empty, ...r.failed].sort((x, y) => x.index - y.index);
  return { done: r.done, error: summarize(failed), failed };
}

/** Ô tải lên không giới hạn số tệp, không phân loại (cả hồ sơ nháp lẫn đã ghi sổ). */
export function DmsMultiUpload({ caseId }: { readonly caseId: string }) {
  const { error, busy, setError, setBusy, router } = useSender();
  const [note, setNote] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const input = form.elements.namedItem('files');
    const files = input instanceof HTMLInputElement ? [...(input.files ?? [])] : [];
    if (files.length === 0) return setError('Hãy chọn ít nhất một tệp PDF, JPEG hoặc PNG.');
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const r = await uploadUnclassified(caseId, files);
      if (r.done > 0) setNote(`Đã tải lên ${r.done}/${files.length} tệp.`);
      if (r.error) {
        setError(r.error);
        // Chỉ giữ lại các tệp lỗi trong ô chọn tệp: bấm "Tải lên" lần nữa không tải trùng tệp đã lên.
        const bad = new Set(r.failed.map((f) => f.index));
        try {
          const keep = new DataTransfer();
          files.forEach((f, i) => bad.has(i) && keep.items.add(f));
          if (input instanceof HTMLInputElement) input.files = keep.files;
        } catch {
          form.reset();
        }
      } else form.reset();
      if (r.done > 0) router.refresh();
    } catch (err) {
      setError(failureText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={submit}
      className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm"
      aria-label="Tải tài liệu lên"
    >
      <input
        type="file"
        name="files"
        multiple
        accept={ACCEPT}
        aria-label="Chọn tệp"
        className="min-w-0 max-w-full flex-1 text-[13px] file:mr-3 file:cursor-pointer file:rounded-[10px] file:border-0 file:bg-accent-soft file:px-4 file:py-2 file:text-[13px] file:font-semibold file:text-accent"
      />
      <Button type="submit" variant="secondary" loading={busy}>
        Tải lên
      </Button>
      <p className="m-0 w-full text-xs text-muted">PDF, JPEG hoặc PNG, chọn nhiều tệp được.</p>
      {note ? (
        <p role="status" className="m-0 w-full text-sm">
          {note}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 w-full text-sm">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/**
 * Tải lên một tệp MỚI (không ghi đè) cho tài liệu. Cho cả hồ sơ nháp lẫn đã ghi sổ (bổ sung).
 * Ô "Tài liệu khác" của hồ sơ chưa có tài liệu loại này: truyền `otherForCaseId` thay cho `documentId`, tài liệu được
 * tạo ngay lần tải đầu tiên (máy chủ bảo đảm mỗi hồ sơ chỉ có một).
 */
export function UploadDmsFile({
  documentId,
  otherForCaseId,
}: {
  readonly documentId?: string;
  readonly otherForCaseId?: string;
}) {
  const { error, busy, setError, setBusy, router } = useSender();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const file = f.get('file');
    if (!(file instanceof File) || file.size === 0)
      return setError('Hãy chọn một tệp PDF, JPEG hoặc PNG.');
    const tooLarge = tooLargeText(file);
    if (tooLarge) return setError(tooLarge);
    const label = String(f.get('label') ?? '').trim() || file.name;
    setBusy(true);
    setError(null);
    try {
      let target = documentId;
      if (!target) {
        const made = await timedFetch(`/api/dms/cases/${otherForCaseId}/other-document`, {
          method: 'POST',
        });
        const madeJson = (await made.json().catch(() => ({}))) as { code?: string; label?: string };
        if (!made.ok || !madeJson.label) return setError(responseText(made.status, madeJson.code));
        target = madeJson.label;
      }
      const q = new URLSearchParams({ label, isScan: f.get('isScan') === 'on' ? 'true' : 'false' });
      const res = await timedFetch(
        `/api/dms/documents/${target}/files?${q}`,
        {
          method: 'POST',
          headers: { 'content-type': file.type || 'application/octet-stream' },
          body: file,
        },
        UPLOAD_TIMEOUT_MS,
      );
      const json = (await res.json().catch(() => ({}))) as { code?: string };
      if (!res.ok) return setError(responseText(res.status, json.code));
      form.reset();
      router.refresh();
    } catch (err) {
      setError(failureText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={submit}
      id={`tai-len-${documentId ?? 'khac'}`}
      className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-head p-3 text-sm"
      aria-label="Tải tệp lên"
    >
      <input
        type="file"
        name="file"
        accept="application/pdf,image/jpeg,image/png"
        required
        className="min-w-0 max-w-full text-[13px] file:mr-3 file:cursor-pointer file:rounded-[10px] file:border-0 file:bg-accent-soft file:px-4 file:py-2 file:text-[13px] file:font-semibold file:text-accent"
      />
      <Input
        name="label"
        placeholder="Tên tệp (tùy chọn)"
        maxLength={200}
        className="min-w-48 flex-1"
      />
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" name="isScan" defaultChecked /> Bản scan
      </label>
      <Button type="submit" variant="secondary" loading={busy}>
        Tải lên
      </Button>
      {error ? (
        <p role="alert" className="m-0 w-full">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/** Nghiệp vụ tự cấp số khi ghi sổ (Tống đạt nhập tay nên không có) và tên số hiện trong hộp xác nhận. */
const NUMBERED_DOMAINS: Readonly<Record<string, string>> = {
  vibang: 'Số vi bằng',
  xacminh: 'Số hồ sơ',
  tochuc: 'Số hồ sơ',
};

interface NextNumber {
  readonly book: string;
  readonly stt: number;
  readonly caseNumber: string;
}

/**
 * Số hồ sơ dự kiến sẽ ghi sổ khi bấm "Lưu chính thức". Hỏi máy chủ mỗi lần mở hộp (không tăng bộ đếm);
 * chỉ là dự kiến vì người khác có thể ghi sổ trước. Không lấy được thì im lặng, không chặn việc lưu.
 */
function NextNumberNotice({
  caseId,
  open,
  label,
}: {
  readonly caseId: string;
  readonly open: boolean;
  readonly label: string;
}) {
  const [next, setNext] = useState<NextNumber | null>(null);
  useEffect(() => {
    if (!open) return;
    setNext(null);
    let live = true;
    timedFetch(`/api/dms/cases/${encodeURIComponent(caseId)}/next-number`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { next?: NextNumber | null } | null) => {
        if (live) setNext(json?.next ?? null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, caseId]);
  if (!next) return null;
  return (
    <div className="grid gap-1 rounded-lg bg-[#eef3fb] p-3 text-sm" aria-live="polite">
      <p className="m-0">
        {label} sẽ ghi: <strong className="font-so text-base">{next.caseNumber}</strong>
      </p>
      <p className="m-0 text-muted">
        Dòng số {next.stt} của sổ {next.book}. Đây là số dự kiến: nếu có người khác lưu chính thức
        trước thì số có thể đổi. Số thật hiện ở hồ sơ sau khi lưu.
      </p>
    </div>
  );
}

/** "Xác nhận lưu chính thức" và "Hủy nháp". Ghi sổ là không hoàn tác nên có hộp xác nhận. */
export function DmsDraftActions({
  caseId,
  canRecord,
  canCancel,
  problems = [],
  domain,
}: {
  readonly caseId: string;
  /** Mã nghiệp vụ: Vi bằng, Xác minh THA, Tổ chức THA thì hộp xác nhận báo số sẽ ghi sổ (Tống đạt nhập tay nên không báo). */
  readonly domain?: string;
  readonly canRecord: boolean;
  readonly canCancel: boolean;
  /** Cột bắt buộc còn thiếu / ngày sai: còn thì khóa nút ghi sổ (máy chủ cũng từ chối). */
  readonly problems?: readonly string[];
}) {
  const { send, error, busy } = useSender();
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // Ghi sổ chỉ lấy nội dung ĐÃ LƯU NHÁP ở máy chủ: còn chỗ sửa chưa lưu thì không cho ghi sổ (tránh khóa nhầm nội dung cũ).
  const unsaved = useDirtyForms();
  return (
    <div className="mb-4 flex flex-wrap items-center justify-end gap-3">
      {canCancel ? (
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => setCancelling(true)}
          >
            Hủy nháp
          </Button>
          <Modal
            open={cancelling}
            onOpenChange={setCancelling}
            title="Hủy bản nháp?"
            description="Bản nháp sẽ chuyển sang mục Đã hủy."
          >
            <form
              aria-label="Hủy bản nháp"
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (reason.trim() === '') return;
                void send(`/api/dms/cases/${caseId}/cancel-draft`, { reason: reason.trim() }).then(
                  (ok) => ok && setCancelling(false),
                );
              }}
            >
              <label className="grid gap-1 text-[13px] font-semibold">
                Lý do hủy nháp
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={1000}
                  required
                />
              </label>
              {error ? <p role="alert">{error}</p> : null}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setCancelling(false)}>
                  Giữ bản nháp
                </Button>
                <Button
                  type="submit"
                  variant="danger"
                  loading={busy}
                  disabled={reason.trim() === ''}
                >
                  Xác nhận hủy
                </Button>
              </div>
            </form>
          </Modal>
        </>
      ) : null}
      {canRecord ? (
        <>
          {problems.length > 0 ? (
            <div role="alert" className="w-full rounded-lg bg-[#fdecec] p-3 text-sm">
              <strong>Chưa thể lưu chính thức. Bổ sung ở mục A rồi bấm Lưu nháp:</strong>
              <ul className="m-0 mt-1 list-disc pl-5">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {unsaved.length > 0 ? (
            <div role="alert" className="w-full rounded-lg bg-[#fdecec] p-3 text-sm">
              <strong>
                Bạn đã sửa nhưng chưa bấm Lưu nháp. Hãy lưu nháp trước, rồi mới lưu chính thức:
              </strong>
              <ul className="m-0 mt-1 list-disc pl-5">
                {unsaved.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <Button
            type="button"
            loading={busy}
            disabled={problems.length > 0 || unsaved.length > 0}
            onClick={() => setConfirming(true)}
          >
            Xác nhận lưu chính thức
          </Button>
          <ConfirmModal
            open={confirming}
            onOpenChange={setConfirming}
            title="Xác nhận lưu chính thức"
            description="Sau khi lưu chính thức, hồ sơ không thể sửa trực tiếp. Nhân viên chỉ tải thêm scan; chỉ Admin sửa được nội dung (có lý do) hoặc xóa hồ sơ khỏi sổ (dữ liệu vẫn được giữ trong hệ thống)."
            confirmLabel="Lưu chính thức"
            phrase={RECORD_CONFIRM_PHRASE}
            busy={busy}
            onConfirm={() => {
              void send(`/api/dms/cases/${caseId}/record`).then((ok) => {
                setConfirming(false);
                // Ghi sổ đổi trạng thái hồ sơ nên tải lại hẳn trang: router.refresh() đôi khi
                // không thay được trang cũ (đua với yêu cầu prefetch cùng URL của Next 15),
                // khiến trang vẫn hiện "Nháp" dù đã ghi sổ.
                if (ok) window.location.reload();
              });
            }}
          >
            {domain !== undefined && NUMBERED_DOMAINS[domain] ? (
              <NextNumberNotice
                caseId={caseId}
                open={confirming}
                label={NUMBERED_DOMAINS[domain]}
              />
            ) : null}
          </ConfirmModal>
        </>
      ) : null}
      {error ? (
        <p role="alert" className="w-full text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Cụm chủ dự án yêu cầu gõ trước khi hủy hồ sơ đã ghi sổ (máy chủ kiểm lại). */
export const VOID_CONFIRM_PHRASE = 'xac nhan xoa';
/** Cụm phải gõ trước khi "Xác nhận lưu chính thức" (ghi sổ). */
export const RECORD_CONFIRM_PHRASE = 'xac nhan xuat ban';

/**
 * Lời báo trước hậu quả khi xóa hồ sơ đã ghi sổ, theo vị trí dòng trong sổ (`book_slot` của API):
 * dòng cuối sổ thì gỡ khỏi sổ và STT dùng lại; dòng ở giữa thì ghi "hủy" cho đến khi hồ sơ mới ghi chèn vào.
 */
export function voidConsequence(slot: string | null | undefined, noteText: string): string {
  if (slot === 'newest')
    return 'Đây là hồ sơ mới nhất của sổ: dòng sổ được gỡ khỏi sổ và STT dành cho hồ sơ ghi sổ kế tiếp. Dữ liệu hồ sơ vẫn được lưu trong hệ thống.';
  return `Hồ sơ ở giữa sổ: dòng sổ giữ nguyên STT, cột Ghi chú hiện "${noteText}" cho đến khi hồ sơ ghi sổ kế tiếp được ghi chèn vào đúng dòng này. Dữ liệu hồ sơ vẫn được lưu trong hệ thống.`;
}

/** Admin xóa hồ sơ đã ghi sổ (nhãn "Xóa hồ sơ" cho cả 4 nghiệp vụ): dữ liệu vẫn được giữ; trong sổ thì gỡ dòng (mới nhất) hoặc ghi chèn (ở giữa). */
export function DmsVoidCase({
  caseId,
  noteText,
  slot,
}: {
  readonly caseId: string;
  /** Chữ sẽ hiện ở cột Ghi chú khi dòng ở giữa sổ, ví dụ "Đã hủy vi bằng". */
  readonly noteText: string;
  /** Vị trí dòng trong sổ (`newest` | `middle`), từ API chi tiết hồ sơ. */
  readonly slot?: string | null;
}) {
  const { send, error, busy } = useSender();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [phrase, setPhrase] = useState('');
  const ready = reason.trim() !== '' && phrase.trim().toLowerCase() === VOID_CONFIRM_PHRASE;
  return (
    <>
      <Button type="button" variant="danger" disabled={busy} onClick={() => setOpen(true)}>
        Xóa hồ sơ
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Xóa hồ sơ?"
        description={`${voidConsequence(slot, noteText)} Không hoàn tác được.`}
      >
        <form
          aria-label="Xóa hồ sơ"
          className="grid gap-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!ready) return;
            void send(`/api/dms/cases/${caseId}/void`, {
              reason: reason.trim(),
              confirm: phrase.trim(),
            }).then((ok) => {
              if (ok) {
                setOpen(false);
                window.location.reload();
              }
            });
          }}
        >
          <label className="grid gap-1 text-[13px] font-semibold">
            Lý do xóa
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={1000}
              required
            />
          </label>
          <label className="grid gap-1 text-[13px] font-semibold">
            {`Gõ đúng "${VOID_CONFIRM_PHRASE}" để xác nhận`}
            <Input
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              maxLength={100}
              autoComplete="off"
              required
            />
          </label>
          {error ? <p role="alert">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Không xóa
            </Button>
            <Button type="submit" variant="danger" loading={busy} disabled={!ready}>
              OK
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
