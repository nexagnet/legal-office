import type pg from 'pg';

/** Tên và logo của văn phòng, lấy từ Cài đặt văn phòng (hàm DB `office_brand`, đúng quy tắc chọn tên của thanh bên). */
export interface BrandRow {
  readonly officeId: string;
  readonly name: string;
  readonly logoKey: string | null;
  readonly logoMime: string | null;
  /** Mốc thời gian đặt logo (mili giây); đổi logo thì đổi số này nên dùng làm tham số `v` cho địa chỉ ảnh. */
  readonly logoVersion: number | null;
}

/** Chạy một việc trong giao dịch đã đặt tenant (PgService.withTenant hoặc `poolRunner`). */
export type TenantRunner = <T>(
  tenantId: string,
  fn: (client: pg.PoolClient) => Promise<T>,
) => Promise<T>;

export function poolRunner(pool: pg.Pool): TenantRunner {
  return async (tenantId, fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  };
}

/** `officeId` rỗng: văn phòng đã có logo trước, rồi theo tên. Không có văn phòng nào thì trả null. */
export async function loadBrandRow(
  run: TenantRunner,
  tenantId: string,
  officeId: string | null = null,
): Promise<BrandRow | null> {
  return run(tenantId, async (c) => {
    const { rows } = await c.query<{
      office_id: string;
      name: string;
      logo_key: string | null;
      logo_mime: string | null;
      logo_version: string | null;
    }>('SELECT * FROM office_brand($1, $2)', [tenantId, officeId]);
    const r = rows[0];
    return r
      ? {
          officeId: r.office_id,
          name: r.name,
          logoKey: r.logo_key,
          logoMime: r.logo_mime,
          logoVersion: r.logo_version === null ? null : Number(r.logo_version),
        }
      : null;
  });
}

/** Địa chỉ ảnh logo công khai (không cần đăng nhập), dùng trong thư. Có tham số `v` nên đổi logo là đổi địa chỉ. */
export function publicLogoPath(tenantId: string, row: BrandRow): string | null {
  if (!row.logoKey || row.logoVersion === null) return null;
  const q = new URLSearchParams({
    tenantId,
    officeId: row.officeId,
    v: String(row.logoVersion),
  });
  return `/api/public/brand/logo?${q.toString()}`;
}

/** Phần nhận diện văn phòng đưa vào khung thư. */
export interface MailBrand {
  readonly name: string;
  /** Địa chỉ đầy đủ (https) của ảnh logo; null = chưa cấu hình logo hoặc chưa biết địa chỉ web, khung thư vẽ ô chữ cái đầu. */
  readonly logoUrl: string | null;
}

/** Khi chưa đọc được cấu hình (lỗi DB, chưa có văn phòng) thư vẫn phải gửi được. */
export const DEFAULT_MAIL_BRAND: MailBrand = { name: 'Quản lý văn phòng', logoUrl: null };

/**
 * Ảnh trong thư chỉ hiện được khi địa chỉ là https công khai. Địa chỉ web lấy từ `PUBLIC_WEB_URL`; thiếu hoặc không phải https
 * thì không nhúng logo (khung thư dùng ô chữ cái đầu thay thế).
 */
export function toMailBrand(
  row: BrandRow | null,
  tenantId: string,
  webBase: string | undefined,
): MailBrand {
  if (!row) return DEFAULT_MAIL_BRAND;
  const base = (webBase ?? '').trim().replace(/\/+$/, '');
  const path = publicLogoPath(tenantId, row);
  return { name: row.name, logoUrl: path && /^https:\/\//i.test(base) ? `${base}${path}` : null };
}

/** Như `toMailBrand` nhưng tự đọc DB và không bao giờ ném lỗi (không để việc tra logo chặn việc gửi thư). */
export async function resolveMailBrand(
  run: TenantRunner,
  tenantId: string,
  webBase: string | undefined,
): Promise<MailBrand> {
  try {
    return toMailBrand(await loadBrandRow(run, tenantId), tenantId, webBase);
  } catch {
    return DEFAULT_MAIL_BRAND;
  }
}
