import { ArrowRight } from 'lucide-react';
import { diffRevision, type DmsRevision } from '../lib/dms';
import { StaffName } from './ui/avatar';

/** Các lần sửa hồ sơ đã ghi sổ: ai sửa, lúc nào, lý do và từng trường đổi từ gì sang gì. */
export function DmsRevisionList({
  revisions,
  headingOf,
  formatTime,
}: {
  readonly revisions: readonly DmsRevision[];
  readonly headingOf: ReadonlyMap<string, string>;
  readonly formatTime: (iso: string) => string;
}) {
  if (revisions.length <= 1) return <p className="muted">Hồ sơ chưa có bản sửa nào.</p>;
  return (
    <>
      {revisions.slice(1).map((r, i) => {
        const prev = revisions[i]!;
        const changes = diffRevision(prev, r);
        const from = `v${prev.rev + 1}`;
        const to = `v${r.rev + 1}`;
        return (
          <article key={r.rev} className="overflow-hidden rounded-2xl bg-surface shadow-sm">
            <header className="grid gap-2 border-b border-line px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <h3 className="!m-0 text-sm font-semibold">
                  So sánh phiên bản {from} → {to}
                </h3>
                <p className="muted !m-0 flex flex-wrap items-center gap-2 text-sm">
                  {r.created_by_name ? (
                    <StaffName name={r.created_by_name} id={r.created_by} />
                  ) : (
                    '—'
                  )}
                  <span aria-hidden="true">·</span>
                  <time dateTime={r.created_at}>{formatTime(r.created_at)}</time>
                </p>
              </div>
              <p className="!m-0 text-sm">
                <span className="text-muted">Lý do:</span> {r.reason ?? '—'}
              </p>
            </header>
            {changes.length === 0 ? (
              <p className="muted m-0 px-5 py-4 text-sm">
                Không có trường dữ liệu nào thay đổi (chỉ thêm bản scan).
              </p>
            ) : (
              <ul className="m-0 grid list-none gap-4 px-5 py-4">
                {changes.map((ch) => {
                  const label =
                    ch.key === 'title'
                      ? 'Tiêu đề'
                      : (headingOf.get(ch.key)?.replace(/\s*\(.*?\)/g, '') ?? ch.key);
                  return (
                    <li key={ch.key} className="grid gap-2">
                      <p className="!m-0 text-xs font-bold tracking-wide text-muted uppercase">
                        {label}
                      </p>
                      <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-stretch">
                        <Value caption={`Trước (${from})`} text={ch.before} tone="old" />
                        <ArrowRight
                          aria-hidden="true"
                          className="hidden size-4 self-center text-muted sm:block"
                        />
                        <Value caption={`Sau (${to})`} text={ch.after} tone="new" />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </article>
        );
      })}
    </>
  );
}

function Value({
  caption,
  text,
  tone,
}: {
  readonly caption: string;
  readonly text: string;
  readonly tone: 'old' | 'new';
}) {
  return (
    <p
      className={`!m-0 rounded-lg border-l-[3px] px-3 py-2 ${
        tone === 'old' ? 'border-[#d9534f] bg-[#fdf0ee]' : 'border-[#1a7f4b] bg-[#e9f6ee]'
      }`}
    >
      <span className="block text-xs text-muted">{caption}</span>
      <span className="block text-sm font-medium break-words">{text || '—'}</span>
    </p>
  );
}
