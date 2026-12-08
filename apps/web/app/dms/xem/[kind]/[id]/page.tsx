import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ScanHighlightViewer, type ScanKind } from '../../../../../components/ScanHighlightViewer';
import { currentSession } from '../../../../../lib/server';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS: Record<string, { kind: ScanKind; back: string; backLabel: string }> = {
  'ho-so': { kind: 'case', back: '/dms/tim-kiem', backLabel: 'Về kết quả tìm trong scan' },
  'tai-lieu-cu': { kind: 'legacy', back: '/dms/tai-lieu-cu', backLabel: 'Về tài liệu cũ' },
};

/**
 * Xem một bản scan và tô sáng đúng chữ vừa tìm (từ kết quả tìm theo nội dung). Quyền xem do máy chủ kiểm khi tải tệp và khung chữ;
 * trang này chỉ là khung hiển thị.
 */
export default async function ScanViewPage({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string; id: string }>;
  searchParams: Promise<{ q?: string; name?: string }>;
}) {
  const { kind, id } = await params;
  const sp = await searchParams;
  const cfg = KINDS[kind];
  if (!cfg || !UUID.test(id)) notFound();
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Xem tệp scan</h1>
        <div className="state" role="alert">
          <h2>Cần đăng nhập</h2>
          <p>
            <Link href="/login">Đăng nhập</Link> để xem.
          </p>
        </div>
      </section>
    );
  }
  const q = (sp.q ?? '').trim().slice(0, 200);
  const back = q ? `${cfg.back}?${new URLSearchParams({ q })}` : cfg.back;
  return (
    <section aria-labelledby="t">
      <h1 id="t">Xem tệp scan</h1>
      <p>
        <Link href={back}>← {cfg.backLabel}</Link>
      </p>
      <ScanHighlightViewer kind={cfg.kind} id={id} q={q} name={(sp.name ?? '').slice(0, 200)} />
    </section>
  );
}
