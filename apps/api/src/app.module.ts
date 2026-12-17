import { type DynamicModule, Module } from '@nestjs/common';
import type pg from 'pg';
import { PG_POOL, PgService } from './db/pg.service';
import { AccessController } from './admin/access.controller';
import { MembersController } from './admin/members.controller';
import { PeopleController } from './people/people.controller';
import { ApprovalController } from './approval/approval.controller';
import { AuthController } from './auth/auth.controller';
import {
  AUTH_CONFIG,
  AuthService,
  TENANT_MAILER,
  type AuthConfig,
  type TenantMailerResolver,
} from './auth/auth.service';
import { resolveTenantMailer } from './reminders/resolve-mailer';
import { SessionResolver } from './auth/session.resolver';
import { AssetsController } from './assets/assets.controller';
import { DmsActivityController } from './dms/dms-activity.controller';
import { DmsAmendmentsController } from './dms/dms-amendments.controller';
import { DmsCasesController } from './dms/dms-cases.controller';
import { DmsImportController } from './dms/dms-import.controller';
import { DmsScansController } from './dms/dms-scans.controller';
import { DmsSubmissionsController } from './dms/dms-submissions.controller';
import { DmsLegacyController } from './dms/dms-legacy.controller';
import { DmsBrowseController } from './dms/dms-browse.controller';
import { DmsSearchController } from './dms/dms-search.controller';
import { DmsPermissionsController } from './dms/dms-permissions.controller';
import { DmsNumbersController } from './dms/dms-numbers.controller';
import { DmsEthvBatchController } from './dms/dms-ethv-batch.controller';
import { DmsEthvController } from './dms/dms-ethv.controller';
import { DmsThvController } from './dms/dms-thv.controller';
import { DmsThvAssignController } from './dms/dms-thv-assign.controller';
import { EnforcementCaseController } from './enforcement/enforcement-case.controller';
import { FormsController } from './forms/forms.controller';
import { HealthController } from './health.controller';
import { type ActorResolver } from './http/actor';
import { ACTOR_RESOLVER, ActorGuard } from './http/actor.guard';
import { ServiceOfDocumentsController } from './service-of-documents/service-of-documents.controller';
import { OfficeController } from './office/office.controller';
import { PublicBrandController } from './brand/public-brand.controller';
import { ThvCardsController } from './office/thv-cards.controller';
import { MailSettingsController } from './reminders/mail-settings.controller';
import { NotifyController } from './notify/notify.controller';
import { VerificationController } from './verification/verification.controller';
import { VibangIntakeController } from './vibang/vibang-intake.controller';
import { FILE_STORE, type FileStore } from './storage/file-store';
import { ETHV_SIGNER } from './dms/dms-ethv.controller';
import type { EthvSigner } from './dms/ethv-ticket';
import { VibangController } from './vibang/vibang.controller';
import { VibangReadController } from './vibang/vibang-read.controller';
import { VibangFilesController } from './vibang/vibang-files.controller';
import { VibangRepo } from './vibang/vibang.repo';

export interface AppOptions {
  readonly pool: pg.Pool;
  /** `session` = đăng nhập email + mật khẩu (cookie phiên). */
  readonly resolver: ActorResolver | 'session';
  readonly auth?: AuthConfig;
  /** Kho tệp (R2/đĩa). Không đặt = các thao tác cần tệp trả 503. */
  readonly fileStore?: FileStore | null;
  /** Khóa ký phiếu đẩy eTHV (Ed25519). Không đặt = tính năng phát phiếu tắt (503). */
  readonly ethvSigner?: EthvSigner | null;
  /** Mailer theo tenant cho email xác thực Admin; không đặt = đọc cấu hình SMTP đã lưu (mặc định). */
  readonly tenantMailer?: TenantMailerResolver;
}

const DEFAULT_AUTH: AuthConfig = { sessionTtlMinutes: 720, secureCookie: true, allowedOrigins: [] };

@Module({})
export class AppModule {
  /** Phụ thuộc truyền vào rõ ràng (không đọc env ở đây) để test dựng được app với DB và người dùng giả lập. */
  static register(options: AppOptions): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        AuthController,
        VibangController,
        VibangIntakeController,
        VibangFilesController,
        VibangReadController,
        ServiceOfDocumentsController,
        VerificationController,
        EnforcementCaseController,
        AssetsController,
        ApprovalController,
        AccessController,
        MembersController,
        PeopleController,
        OfficeController,
        PublicBrandController,
        ThvCardsController,
        MailSettingsController,
        NotifyController,
        FormsController,
        DmsAmendmentsController,
        DmsActivityController,
        DmsCasesController,
        DmsImportController,
        DmsSubmissionsController,
        DmsScansController,
        DmsLegacyController,
        DmsBrowseController,
        DmsSearchController,
        DmsPermissionsController,
        DmsNumbersController,
        DmsThvController,
        DmsThvAssignController,
        DmsEthvController,
        DmsEthvBatchController,
      ],
      providers: [
        { provide: PG_POOL, useValue: options.pool },
        { provide: AUTH_CONFIG, useValue: options.auth ?? DEFAULT_AUTH },
        {
          provide: TENANT_MAILER,
          useValue:
            options.tenantMailer ??
            ((tenantId: string) => resolveTenantMailer(options.pool, tenantId, process.env)),
        },
        AuthService,
        options.resolver === 'session'
          ? {
              provide: ACTOR_RESOLVER,
              useFactory: (auth: AuthService) => new SessionResolver(auth),
              inject: [AuthService],
            }
          : { provide: ACTOR_RESOLVER, useValue: options.resolver },
        { provide: FILE_STORE, useValue: options.fileStore ?? null },
        { provide: ETHV_SIGNER, useValue: options.ethvSigner ?? null },
        PgService,
        VibangRepo,
        ActorGuard,
      ],
    };
  }
}
