import Link from 'next/link';

const VIEWS = [
  { key: 'submissions', label: 'Bản trình', href: '/dms/trinh-duyet' },
  { key: 'drafts', label: 'Nháp chờ tôi lưu', href: '/dms/thv' },
] as const;

/** Hai chế độ của mục "Trình / Duyệt": bản trình, và bản nháp đang chờ tôi xác nhận. Nằm cùng hàng với tiêu đề. */
export function SubmissionViewTabs({ active }: { readonly active: 'submissions' | 'drafts' }) {
  return (
    <nav aria-label="Loại việc chờ" className="dms-seg">
      {VIEWS.map((v) => (
        <Link key={v.key} href={v.href} aria-current={v.key === active ? 'page' : undefined}>
          {v.label}
        </Link>
      ))}
    </nav>
  );
}
