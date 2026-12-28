import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { IncomingHttpHeaders } from 'node:http';
import type { ActorResolver, AuthenticatedActor } from './actor';

export const ACTOR_RESOLVER = Symbol('ACTOR_RESOLVER');
const KEY = 'legalOfficeActor';
const PENDING_OK = 'legalOfficeAllowPendingPasswordChange';

/** Đường dùng được khi còn mật khẩu tạm (chỉ để biết mình là ai và đổi mật khẩu). */
export const AllowPendingPasswordChange = () => SetMetadata(PENDING_OK, true);
type ActorRequest = { headers: IncomingHttpHeaders; method: string; [KEY]?: AuthenticatedActor };

@Injectable()
export class ActorGuard implements CanActivate {
  constructor(
    @Inject(ACTOR_RESOLVER) private readonly resolver: ActorResolver,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ActorRequest>();
    const actor = await this.resolver.resolve(req.headers, req.method);
    if (!actor) throw new UnauthorizedException();
    if (
      actor.mustChangePassword &&
      !this.reflector.get<boolean | undefined>(PENDING_OK, context.getHandler())
    ) {
      throw new ForbiddenException({ code: 'PASSWORD_CHANGE_REQUIRED', label: null });
    }
    req[KEY] = actor;
    return true;
  }
}

export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<ActorRequest>();
  const actor = req[KEY];
  if (!actor) throw new UnauthorizedException();
  return actor;
});
