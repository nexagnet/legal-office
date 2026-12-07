import { ActivityView } from '../../../components/ActivityView';

export const dynamic = 'force-dynamic';

/**
 * Lịch sử hoạt động (Figma "Lịch sử hoạt động"): ai làm gì, lúc nào, trên hồ sơ, tài liệu, file hay bản trình nào. Chỉ đọc,
 * từ nhật ký không sửa được; Admin và người có quyền duyệt thay đổi quyền xem. Giờ theo múi Việt Nam.
 */
export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string; q?: string; p?: string }>;
}) {
  return ActivityView({ sp: await searchParams });
}
