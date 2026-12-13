import { Controller, Get, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { OidcAuthGuard } from '../auth/oidc-auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { DatabaseService } from '../database/database.service';

@Controller('billing')
@UseGuards(OidcAuthGuard)
export class BillingController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  async overview(@Req() request: AuthenticatedRequest) {
    const principal = request.auth;
    if (!principal?.tenantId || !principal.subject) {
      throw new UnauthorizedException('AUTHENTICATED_TENANT_REQUIRED');
    }

    return this.database.withTenant(principal, async (client) => {
      const [subscription, meteredUsage, invoices] = await Promise.all([
        client.query(
          `SELECT s.id AS subscription_id, s.status, s.plan_code, pc.display_name AS plan_name,
                  s.billing_provider, s.currency, s.current_period_start, s.current_period_end,
                  s.trial_ends_at, s.cancel_at_period_end, s.cancelled_at, s.grace_ends_at,
                  s.created_at, s.updated_at
           FROM tenant_subscriptions s
           JOIN plan_catalog pc ON pc.plan_code=s.plan_code
           WHERE s.tenant_id=$1`,
          [principal.tenantId],
        ),
        client.query(
          `SELECT meter_code, quantity, period_start
           FROM tenant_metered_usage_periods
           WHERE tenant_id=$1
             AND period_start=date_trunc('month',now() AT TIME ZONE 'UTC')::date
           ORDER BY meter_code`,
          [principal.tenantId],
        ),
        client.query(
          `SELECT id, invoice_number, status, currency, subtotal_minor, tax_minor,
                  total_minor, amount_paid_minor, period_start, period_end, issued_at, due_at, paid_at
           FROM tenant_invoices
           WHERE tenant_id=$1
           ORDER BY created_at DESC
           LIMIT 20`,
          [principal.tenantId],
        ),
      ]);

      return {
        billingEnabled: false,
        paymentProcessingEnabled: false,
        subscription: subscription.rows[0] ?? null,
        meteredUsage: meteredUsage.rows,
        invoices: invoices.rows,
      };
    });
  }
}
