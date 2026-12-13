export type RunStatus = 'queued' | 'planning' | 'running' | 'verifying' | 'awaiting_approval' | 'succeeded' | 'failed' | 'cancelled';

export interface EventEnvelope<TPayload = unknown> {
  eventId: string;
  eventType: string;
  schemaVersion: '1.0';
  tenantId: string;
  projectId?: string;
  runId: string;
  occurredAt: string;
  producer: string;
  traceId: string;
  idempotencyKey: string;
  payload: TPayload;
}

export interface RunStateChanged { status: RunStatus; attempt: number; message?: string }
