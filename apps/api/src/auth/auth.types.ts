import { IncomingHttpHeaders } from 'node:http';

export interface AuthenticatedPrincipal {
  subject: string;
  tenantId: string;
  email?: string;
}

export interface AuthenticatedRequest {
  headers: IncomingHttpHeaders;
  auth?: AuthenticatedPrincipal;
}
