import { catchError, concatMap, from, interval, map, mergeMap, of, tap, type Observable } from 'rxjs';

export interface DiagnosticStreamEvent {
  id: string;
  event_type: string;
  schema_version: number;
  payload: unknown;
  occurred_at: Date | string;
}

export interface DiagnosticEventCursor {
  occurredAt: string;
  id: string;
}

export interface DiagnosticSseMessage {
  id: string;
  type: string;
  data: {
    schemaVersion: number;
    payload: unknown;
    occurredAt: string;
  };
}

export function createDiagnosticEventStream(
  fetchEvents: (cursor: DiagnosticEventCursor) => Promise<DiagnosticStreamEvent[]>,
  initialCursor: DiagnosticEventCursor,
  pollIntervalMs = 1_000
): Observable<DiagnosticSseMessage> {
  let cursor = initialCursor;
  return interval(Math.max(250, Math.min(pollIntervalMs, 30_000))).pipe(
    concatMap(() => from(fetchEvents(cursor)).pipe(catchError(() => of([] as DiagnosticStreamEvent[])))),
    mergeMap(events => from(events)),
    tap(event => {
      cursor = {
        occurredAt: new Date(event.occurred_at).toISOString(),
        id: event.id
      };
    }),
    map(event => ({
      id: event.id,
      type: event.event_type,
      data: {
        schemaVersion: event.schema_version,
        payload: event.payload,
        occurredAt: new Date(event.occurred_at).toISOString()
      }
    }))
  );
}
