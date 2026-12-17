import { statfs } from 'node:fs/promises';
import type pg from 'pg';
import { poolRunner, resolveMailBrand } from '../brand/brand';
import { renderNoticeMail } from '../mail/notice';
import type { Mailer } from '../reminders/mailer';
import { resolveTenantMailer } from '../reminders/resolve-mailer';

export interface QueueLog {
  info(message: string): void;
  error(message: string): void;
  warn?(message: string): void;
}

export interface QueueLimits {
  /** Số thư tối đa mỗi lượt. */
  readonly batch: number;
  /** Số thư 'work' tối đa mỗi giờ cho cả văn phòng. */
  readonly perHour: number;
  /** Số thư 'work' tối đa mỗi giờ cho một người nhận. */
  readonly perUserPerHour: number;
  readonly maxAttempts: number;
  /** Giữ thư đã xử lý xong bao nhiêu ngày. */
  readonly keepDays: number;
}

export function limitsFromEnv(env: NodeJS.ProcessEnv): QueueLimits {
  const n = (v: string | undefined, d: number) => {
    const x = Number(v);
    return Number.isInteger(x) && x > 0 ? x : d;
  };
  return {
    batch: n(env.MAIL_QUEUE_BATCH, 20),
    perHour: n(env.MAIL_MAX_PER_HOUR, 100),
    perUserPerHour: n(env.MAIL_MAX_PER_USER_PER_HOUR, 10),
    maxAttempts: n(env.MAIL_MAX_ATTEMPTS, 5),
    keepDays: n(env.MAIL_KEEP_DAYS, 90),
  };
}

/** Tenant chạy hàng đợi thư: `MAIL_TENANT_IDS`, không có thì dùng danh sách nhắc hạn (cùng TENANT_ID của văn phòng). */
export function mailTenantIds(env: NodeJS.ProcessEnv): string[] {
  return (env.MAIL_TENANT_IDS || env.REMINDER_TENANT_IDS || env.TENANT_IDS || '')
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t !== '');
}

interface Claimed {
  readonly id: string;
  readonly mail_class: 'security' | 'work';
  readonly email: string;
  readonly subject: string;
  readonly body: string;
  readonly link: string | null;
}

async function inTenant<T>(
  pool: pg.Pool,
  tenantId: string,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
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
}

/** Bỏ địa chỉ email khỏi thông báo lỗi SMTP trước khi ghi DB hay log. */
export function redact(message: string): string {
  return message.replace(/[^\s<>"',;:()]+@[^\s<>"',;()]+/g, '<email>').slice(0, 300);
}

export interface QueueRunResult {
  readonly sent: number;
  readonly failed: number;
  readonly skipped: number;
}

/** Địa chỉ web công khai để ghép đường dẫn tương đối của thông báo. Không có thì thư không có nút. */
function absoluteUrl(base: string | undefined, link: string | null): string | null {
  if (!link || !base) return null;
  return `${base.replace(/\/+$/, '')}${link}`;
}

/**
 * Một lượt xử lý hàng đợi thư của một tenant. Không cấu hình SMTP thì mọi thư đến hạn bị bỏ qua (SKIPPED), không dồn ứ.
 * Mỗi thư tự ghi kết quả: lỗi một thư không chặn các thư sau; hệ thống gửi chậm hay SMTP hỏng không ảnh hưởng thao tác người dùng
 * vì thao tác nghiệp vụ chỉ ghi một dòng vào hàng đợi.
 */
export async function runMailQueueForTenant(
  pool: pg.Pool,
  tenantId: string,
  mailer: Mailer | null,
  env: NodeJS.ProcessEnv,
  log: QueueLog,
  limits: QueueLimits = limitsFromEnv(env),
): Promise<QueueRunResult> {
  if (!mailer) {
    const skipped = await inTenant(
      pool,
      tenantId,
      async (c) =>
        (
          await c.query<{ n: number }>('SELECT mail_outbox_skip_due($1, $2) AS n', [
            tenantId,
            'NO_SMTP',
          ])
        ).rows[0]!.n,
    );
    if (skipped > 0) log.info(`thư: tenant ${tenantId} chưa cấu hình SMTP, bỏ qua ${skipped} thư`);
    return { sent: 0, failed: 0, skipped };
  }
  // Quá giới hạn thì gộp các thư 'work' đang chờ thành một thư tóm tắt trước khi lấy lô (thông báo trong ứng dụng vẫn đủ).
  const digests = await inTenant(
    pool,
    tenantId,
    async (c) =>
      (
        await c.query<{ n: number }>('SELECT mail_outbox_digest($1, $2, $3) AS n', [
          tenantId,
          limits.perHour,
          limits.perUserPerHour,
        ])
      ).rows[0]!.n,
  );
  if (digests > 0)
    log.info(`thư: tenant ${tenantId} gộp thư chờ của ${digests} người thành thư tóm tắt`);
  const claimed = await inTenant(
    pool,
    tenantId,
    async (c) =>
      (
        await c.query<Claimed>('SELECT * FROM mail_outbox_claim($1, $2, $3, $4)', [
          tenantId,
          limits.batch,
          limits.perHour,
          limits.perUserPerHour,
        ])
      ).rows,
  );
  const brand =
    claimed.length > 0
      ? await resolveMailBrand(poolRunner(pool), tenantId, env.PUBLIC_WEB_URL)
      : undefined;
  let sent = 0;
  let failed = 0;
  for (const m of claimed) {
    let error: string | null = null;
    try {
      const rendered = await renderNoticeMail({
        subject: m.subject,
        body: m.body,
        url: absoluteUrl(env.PUBLIC_WEB_URL, m.link),
        link: m.link,
        mailClass: m.mail_class,
        brand,
      });
      await mailer.send({
        to: m.email,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });
    } catch (e) {
      // Chỉ ghi loại lỗi, không ghi địa chỉ người nhận hay nội dung thư.
      error = redact(e instanceof Error ? e.message : String(e));
    }
    const state = await inTenant(
      pool,
      tenantId,
      async (c) =>
        (
          await c.query<{ s: string | null }>(
            'SELECT mail_outbox_finish($1, $2, $3, $4, $5) AS s',
            [tenantId, m.id, error === null, error, limits.maxAttempts],
          )
        ).rows[0]?.s,
    );
    if (error === null) sent += 1;
    else {
      failed += 1;
      log.error(
        `thư ${m.id}: gửi lỗi (${state === 'FAILED' ? 'bỏ cuộc sau ' + limits.maxAttempts + ' lần' : 'sẽ thử lại'}): ${error.slice(0, 200)}`,
      );
    }
  }
  if (sent + failed > 0) log.info(`thư: tenant ${tenantId} đã gửi ${sent}, lỗi ${failed}`);
  return { sent, failed, skipped: 0 };
}

/** Phần trăm dung lượng đã dùng của ổ chứa `path` (như `df`). Không đọc được thì trả null. */
export async function diskUsedPercent(path: string): Promise<number | null> {
  try {
    const st = await statfs(path);
    if (!st.blocks) return null;
    return Math.round(100 * (1 - Number(st.bavail) / Number(st.blocks)));
  } catch {
    return null;
  }
}

/**
 * Việc định kỳ mỗi giờ của một tenant: báo thẻ THV sắp/đã hết hạn và cảnh báo ổ đĩa gần đầy cho Admin. Mỗi việc tự khử trùng
 * trong DB nên chạy lặp lại không báo trùng. Lỗi một việc không chặn việc kia.
 */
export async function runMaintenanceForTenant(
  pool: pg.Pool,
  tenantId: string,
  env: NodeJS.ProcessEnv,
  log: QueueLog,
): Promise<void> {
  try {
    const n = await inTenant(
      pool,
      tenantId,
      async (c) =>
        (await c.query<{ n: number }>('SELECT thv_card_expiry_sweep($1, 30) AS n', [tenantId]))
          .rows[0]!.n,
    );
    if (n > 0) log.info(`thẻ THV: tenant ${tenantId} báo ${n} thẻ sắp/đã hết hạn`);
  } catch (e) {
    log.error(`thẻ THV: tenant ${tenantId}: ${e instanceof Error ? e.message : e}`);
  }
  try {
    const raw = Number(env.DISK_ALERT_PERCENT);
    const threshold = Number.isInteger(raw) && raw >= 50 && raw <= 99 ? raw : 85;
    const used = await diskUsedPercent(env.DISK_CHECK_PATH || env.FILE_STORE_DIR || '/');
    if (used !== null && used >= threshold) {
      const n = await inTenant(
        pool,
        tenantId,
        async (c) =>
          (
            await c.query<{ n: number }>('SELECT system_alert_admins($1, $2, $3, $4, 24) AS n', [
              tenantId,
              'system.disk',
              'Dung lượng lưu trữ của hệ thống sắp đầy',
              `Ổ lưu trữ của hệ thống đã dùng khoảng ${used}%.\nKhi đầy, hệ thống sẽ không lưu được tệp mới.\nHãy báo người phụ trách máy chủ dọn dẹp hoặc mở rộng dung lượng sớm.`,
            ])
          ).rows[0]!.n,
      );
      if (n > 0) log.warn?.(`ổ đĩa: đã dùng ${used}%, báo ${n} Admin của tenant ${tenantId}`);
    }
  } catch (e) {
    log.error(`ổ đĩa: tenant ${tenantId}: ${e instanceof Error ? e.message : e}`);
  }
}

const LOCK_KEY = 'legal-office:mail-queue';
const TICK_MS = 30_000;
const PURGE_EVERY_MS = 6 * 60 * 60 * 1000;
const MAINTENANCE_EVERY_MS = 60 * 60 * 1000;

/** Một lượt cho mọi tenant; nhiều bản API cùng chạy thì chỉ một bản lấy được khóa. */
export async function runMailQueueOnce(
  pool: pg.Pool,
  env: NodeJS.ProcessEnv,
  log: QueueLog,
  purge: boolean,
  maintenance = false,
): Promise<boolean> {
  const tenants = mailTenantIds(env);
  if (tenants.length === 0) return false;
  const lock = await pool.connect();
  try {
    const got = await lock.query<{ ok: boolean }>(
      'SELECT pg_try_advisory_lock(hashtext($1)) AS ok',
      [LOCK_KEY],
    );
    if (!got.rows[0]?.ok) return false;
    try {
      for (const tenantId of tenants) {
        try {
          const mailer = await resolveTenantMailer(pool, tenantId, env);
          if (maintenance) await runMaintenanceForTenant(pool, tenantId, env, log);
          await runMailQueueForTenant(pool, tenantId, mailer, env, log);
          if (purge) {
            const keep = limitsFromEnv(env).keepDays;
            await inTenant(pool, tenantId, (c) =>
              c.query('SELECT mail_outbox_purge($1, $2)', [tenantId, keep]),
            );
          }
        } catch (e) {
          log.error(`thư: tenant ${tenantId}: ${e instanceof Error ? e.message : e}`);
        }
      }
      return true;
    } finally {
      await lock.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]);
    }
  } finally {
    lock.release();
  }
}

/**
 * Tiến trình nền gửi thư, chạy trong chính API (mỗi 30 giây). Mặc định BẬT; tắt bằng `MAIL_QUEUE=off`.
 * Chưa có SMTP thì chỉ bỏ qua thư và ghi log, ứng dụng chạy bình thường.
 */
export function startMailQueue(pool: pg.Pool, env: NodeJS.ProcessEnv, log: QueueLog): () => void {
  if (mailTenantIds(env).length === 0) {
    log.info('thư: không có REMINDER_TENANT_IDS/MAIL_TENANT_IDS nên không chạy hàng đợi thư');
    return () => undefined;
  }
  let running = false;
  let lastPurge = 0;
  let lastMaintenance = 0;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const purge = Date.now() - lastPurge > PURGE_EVERY_MS;
      const maintenance = Date.now() - lastMaintenance > MAINTENANCE_EVERY_MS;
      if (await runMailQueueOnce(pool, env, log, purge, maintenance)) {
        if (purge) lastPurge = Date.now();
        if (maintenance) lastMaintenance = Date.now();
      }
    } catch (e) {
      log.error(`thư: ${e instanceof Error ? e.message : e}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), TICK_MS);
  timer.unref();
  log.info(`thư: hàng đợi chạy mỗi ${TICK_MS / 1000} giây`);
  return () => clearInterval(timer);
}
