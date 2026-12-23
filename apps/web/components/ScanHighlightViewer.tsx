'use client';

import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from './ui/button';
import { PermissionNotice, VIEW_FILES_PERMISSION } from './ui/permission-notice';

/** Khung chữ khớp, tỷ lệ 0..1 của trang (máy chủ trả từ kết quả OCR). */
export interface HighlightBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export interface HighlightPage {
  readonly page: number;
  readonly boxes: readonly HighlightBox[];
}
interface Highlights {
  readonly indexed: boolean;
  readonly pages: readonly HighlightPage[];
}

export type ScanKind = 'case' | 'legacy';

const RENDER_WIDTH = 1100;
const MAX_PIXEL_RATIO = 2;
/** Đệm quanh khung chữ (tỷ lệ trang) cho dễ nhìn. */
const PAD = 0.002;

const fileUrl = (kind: ScanKind, id: string): string =>
  kind === 'legacy'
    ? `/api/dms/legacy/files/${id}/download`
    : `/api/dms/files/${id}/download?inline=1`;
const highlightsUrl = (kind: ScanKind, id: string, q: string): string =>
  `${kind === 'legacy' ? `/api/dms/legacy/files/${id}` : `/api/dms/files/${id}`}/highlights?${new URLSearchParams({ q })}`;

/** Kiểu CSS của một khung tô sáng (phần trăm trang, có đệm, không tràn ra ngoài trang). */
export function boxStyle(b: HighlightBox): React.CSSProperties {
  const x = Math.max(0, b.x - PAD);
  const y = Math.max(0, b.y - PAD);
  return {
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${Math.min(1 - x, b.w + 2 * PAD) * 100}%`,
    height: `${Math.min(1 - y, b.h + 2 * PAD) * 100}%`,
  };
}

/** Lấy nội dung tệp về dạng Blob. Kho R2 trả JSON `{url}` (liên kết ngắn hạn), kho đĩa trả thẳng nội dung. */
async function fetchFileBlob(url: string): Promise<Blob> {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`file-${res.status}`);
  if ((res.headers.get('content-type') ?? '').includes('application/json')) {
    const body = (await res.json()) as { url?: string };
    if (!body.url) throw new Error('file-url');
    const direct = await fetch(body.url);
    if (!direct.ok) throw new Error(`file-${direct.status}`);
    return direct.blob();
  }
  return res.blob();
}

async function fetchHighlights(url: string): Promise<Highlights> {
  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) return { indexed: false, pages: [] };
    const body = (await res.json()) as Partial<Highlights>;
    return { indexed: body.indexed === true, pages: body.pages ?? [] };
  } catch {
    return { indexed: false, pages: [] };
  }
}

/**
 * Xem một bản scan và tô sáng đúng các chữ vừa tìm. Mở ngay trang đầu tiên có chữ khớp; có nút nhảy giữa các trang khớp.
 * Vị trí lấy từ khung chữ lưu lúc OCR, nên đúng cả với scan ảnh không có lớp chữ. Tệp OCR trước khi có khung chữ
 * vẫn mở được, chỉ không tô sáng và có ghi chú.
 */
export function ScanHighlightViewer({
  kind,
  id,
  q,
  name,
}: {
  readonly kind: ScanKind;
  readonly id: string;
  readonly q: string;
  readonly name?: string;
}) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [hl, setHl] = useState<Highlights | null>(null);
  /** `denied`: máy chủ từ chối (403, hoặc 404 vì không lộ tệp cho người thiếu quyền). */
  const [failed, setFailed] = useState<false | 'denied' | 'network'>(false);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setBlob(null);
    setHl(null);
    void (async () => {
      let denied = false;
      const [file, found] = await Promise.all([
        fetchFileBlob(fileUrl(kind, id)).catch((e: unknown) => {
          denied = e instanceof Error && /^file-40[34]$/.test(e.message);
          return null;
        }),
        q
          ? fetchHighlights(highlightsUrl(kind, id, q))
          : Promise.resolve({ indexed: false, pages: [] }),
      ]);
      if (cancelled) return;
      if (!file) {
        setFailed(denied ? 'denied' : 'network');
        return;
      }
      setBlob(file);
      setHl(found);
      setPage((p) => p ?? found.pages[0]?.page ?? 1);
    })();
    return () => {
      cancelled = true;
    };
  }, [kind, id, q, attempt]);

  const matchPages = useMemo(() => (hl?.pages ?? []).map((p) => p.page), [hl]);
  const boxes = useMemo(() => hl?.pages.find((p) => p.page === page)?.boxes ?? [], [hl, page]);
  const isPdf = blob?.type === 'application/pdf';
  const isImage = blob?.type.startsWith('image/') ?? false;
  const [pageCount, setPageCount] = useState(1);
  const total = isImage ? 1 : pageCount;
  const current = page ?? 1;
  const prevMatch = [...matchPages].reverse().find((p) => p < current);
  const nextMatch = matchPages.find((p) => p > current);

  if (failed === 'denied' && kind === 'case')
    return (
      <PermissionNotice
        title="Không mở được tệp"
        detail="Bạn chưa có quyền xem tệp này, hoặc tệp không còn."
        needs={[{ permission: VIEW_FILES_PERMISSION, to: 'để xem, tải và in tệp' }]}
      />
    );
  if (failed)
    return (
      <div className="state" role="alert">
        <h2>Không mở được tệp</h2>
        <p className="font-medium text-danger">Kiểm tra kết nối và thử lại.</p>
        <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
          Thử lại
        </Button>
      </div>
    );
  if (!blob || page === null)
    return (
      <p className="muted py-10 text-center" role="status">
        Đang mở tệp…
      </p>
    );
  if (!isPdf && !isImage)
    return (
      <div className="state" role="status">
        <h2>Không xem trước được loại tệp này</h2>
        <p>Hãy tải tệp về để mở.</p>
      </div>
    );

  return (
    <div>
      <div
        className="print-hide mb-3 flex flex-wrap items-center gap-2"
        role="toolbar"
        aria-label="Điều khiển xem tệp"
      >
        <Button
          type="button"
          variant="secondary"
          disabled={current <= 1}
          onClick={() => setPage(current - 1)}
        >
          Trang trước
        </Button>
        <span aria-live="polite" data-testid="scan-page-label">
          Trang {current}/{total}
        </span>
        <Button
          type="button"
          variant="secondary"
          disabled={current >= total}
          onClick={() => setPage(current + 1)}
        >
          Trang sau
        </Button>
        {q ? (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={prevMatch === undefined}
              onClick={() => prevMatch !== undefined && setPage(prevMatch)}
            >
              Chữ khớp trước
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={nextMatch === undefined}
              onClick={() => nextMatch !== undefined && setPage(nextMatch)}
            >
              Chữ khớp sau
            </Button>
            <span className="muted" role="status" data-testid="scan-match-label">
              {boxes.length > 0
                ? `${boxes.length} chữ khớp “${q}” ở trang này`
                : hl?.indexed
                  ? `Không có chữ khớp “${q}” ở trang này${matchPages.length ? '' : ' hoặc cả tệp'}`
                  : 'Tệp này chưa có vị trí chữ để tô sáng'}
            </span>
          </>
        ) : null}
        {name ? <span className="muted truncate">{name}</span> : null}
      </div>
      {q && hl && !hl.indexed ? (
        <p className="muted mb-3" role="note">
          Tệp này được OCR trước khi hệ thống lưu vị trí chữ, nên chưa tô sáng được. Mở được bình
          thường; cần OCR lại tệp để có tô sáng.
        </p>
      ) : null}
      <div className="pdf-stage">
        {isPdf ? (
          <PdfPageView blob={blob} pageNumber={current} boxes={boxes} onPages={setPageCount} />
        ) : (
          <ImagePageView blob={blob} boxes={boxes} />
        )}
      </div>
    </div>
  );
}

function Marks({ boxes }: { readonly boxes: readonly HighlightBox[] }) {
  const first = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    first.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [boxes]);
  return (
    <>
      {boxes.map((b, i) => (
        <span
          key={`${b.x}-${b.y}-${i}`}
          ref={i === 0 ? first : undefined}
          data-testid="scan-mark"
          aria-hidden="true"
          className="pointer-events-none absolute rounded-sm bg-yellow-300/50 outline outline-2 outline-amber-500"
          style={boxStyle(b)}
        />
      ))}
    </>
  );
}

function ImagePageView({
  blob,
  boxes,
}: {
  readonly blob: Blob;
  readonly boxes: readonly HighlightBox[];
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setSrc(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return (
    <div className="pdf-page relative" data-testid="scan-page">
      {src ? <img src={src} alt="Bản scan" className="block h-auto w-full" /> : null}
      <Marks boxes={boxes} />
    </div>
  );
}

function PdfPageView({
  blob,
  pageNumber,
  boxes,
  onPages,
}: {
  readonly blob: Blob;
  readonly pageNumber: number;
  readonly boxes: readonly HighlightBox[];
  readonly onPages: (n: number) => void;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const [error, setError] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let loaded: PDFDocumentProxy | undefined;
    setDoc(null);
    setError(false);
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url,
        ).toString();
        const d = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) })
          .promise;
        if (cancelled) {
          void d.destroy();
          return;
        }
        loaded = d;
        onPages(d.numPages);
        setDoc(d);
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
      void loaded?.destroy();
    };
    // onPages là setState ổn định nên không cần trong danh sách phụ thuộc
  }, [blob]);

  useEffect(() => {
    const el = canvas.current;
    if (!doc || !el) return;
    let task: RenderTask | undefined;
    let cancelled = false;
    void (async () => {
      const p = await doc.getPage(Math.min(Math.max(1, pageNumber), doc.numPages));
      if (cancelled) return;
      const pr = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
      const base = p.getViewport({ scale: 1 });
      const viewport = p.getViewport({ scale: (RENDER_WIDTH / base.width) * pr });
      el.width = Math.floor(viewport.width);
      el.height = Math.floor(viewport.height);
      setRatio(base.height / base.width);
      const context = el.getContext('2d');
      if (!context) return;
      task = p.render({ canvasContext: context, viewport });
      try {
        await task.promise;
      } catch {
        // Hủy do đổi trang: không phải lỗi.
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, pageNumber]);

  if (error)
    return (
      <div className="state" role="alert">
        <h2>Không dựng được trang</h2>
        <p>Tệp PDF có thể hỏng. Hãy tải tệp về để kiểm tra.</p>
      </div>
    );
  return (
    <div
      className="pdf-page relative"
      style={{ aspectRatio: `1 / ${ratio}` }}
      data-testid="scan-page"
    >
      <canvas ref={canvas} aria-label={`Trang ${pageNumber}`} role="img" />
      <Marks boxes={boxes} />
    </div>
  );
}
