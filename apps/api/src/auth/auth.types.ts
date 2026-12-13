export interface AuthenticatedPrincipal {
  subject: string;
  tenantId: string;
  email?: string;
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthenticatedPrincipal;
}
