import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify, JWTPayload } from 'jose';
import { AuthenticatedPrincipal, AuthenticatedRequest } from './auth.types';

@Injectable()
export class OidcAuthGuard implements CanActivate {
  private readonly issuer = process.env.OIDC_ISSUER;
  private readonly audience = process.env.OIDC_AUDIENCE;
  private readonly jwksUrl = process.env.OIDC_JWKS_URL;
  private readonly tenantClaim = process.env.AGENTHUB_TENANT_CLAIM ?? 'tenant_id';
  private jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.issuer || !this.audience || !this.jwksUrl) {
      throw new ServiceUnavailableException('OIDC_AUTH_NOT_CONFIGURED');
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('BEARER_TOKEN_REQUIRED');
    }

    try {
      this.jwks ??= createRemoteJWKSet(new URL(this.jwksUrl));
      const { payload } = await jwtVerify(header.slice(7), this.jwks, {
        issuer: this.issuer,
        audience: this.audience,
        algorithms: ['RS256', 'ES256'],
      });
      const principal = this.toPrincipal(payload);
      request.auth = principal;
      return true;
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new UnauthorizedException('INVALID_ACCESS_TOKEN');
    }
  }

  private toPrincipal(payload: JWTPayload): AuthenticatedPrincipal {
    const subject = payload.sub;
    const tenant = payload[this.tenantClaim];
    if (
      typeof subject !== 'string' ||
      typeof tenant !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenant)
    ) {
      throw new UnauthorizedException('REQUIRED_IDENTITY_OR_TENANT_CLAIM_MISSING');
    }
    const email = typeof payload.email === 'string' ? payload.email : undefined;
    return email ? { subject, tenantId: tenant, email } : { subject, tenantId: tenant };
  }
}
