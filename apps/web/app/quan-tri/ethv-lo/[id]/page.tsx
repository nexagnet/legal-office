import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EthvBatchRunner } from '../../../../components/EthvBatchRunner';
import { loadEthvBatch } from '../../../../lib/ethv-batch-server';
import { currentSession, requestCookie } from '../../../../lib/server';

export const dynamic = 'force-dynamic';

/** Chi tiết một lô: tiến độ từng hồ sơ, phát hồ sơ kế tiếp, điều khiển (Admin) và nhật ký. */
export default async function EthvBatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await currentSession();
  if (session.status !== 'authenticated') {
    return (
      <section aria-labelledby="t">
        <h1 id="t">Lô khai báo eTHV</h1>
        <div className="state" role="alert">
          <h2>Cần đăng nhập</h2>
          <p>
            <Link href="/login">Đăng nhập</Link> để xem.
          </p>
        </div>
      </section>
    );
  }
  const detail = await loadEthvBatch(await requestCookie(), id);
  if (!detail) notFound();
  return (
    <section aria-labelledby="t">
      <h1 id="t">Lô khai báo eTHV</h1>
      <p className="mt-0 text-sm">
        <Link href="/quan-tri/ethv-lo">← Các lô</Link>
      </p>
      <EthvBatchRunner
        initial={detail}
        userId={session.userId ?? ''}
        isAdmin={session.roles.includes('ADMIN')}
      />
    </section>
  );
}
