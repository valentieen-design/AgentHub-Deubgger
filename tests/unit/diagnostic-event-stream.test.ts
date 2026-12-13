import test from 'node:test';
import assert from 'node:assert/strict';
import { firstValueFrom, take, toArray } from 'rxjs';
import { createDiagnosticEventStream, type DiagnosticEventCursor } from '../../apps/api/src/projects/diagnostic-event-stream';

const firstId = '11111111-1111-4111-8111-111111111111';
const secondId = '22222222-2222-4222-8222-222222222222';
const initial: DiagnosticEventCursor = {
  occurredAt: new Date(0).toISOString(),
  id: '00000000-0000-0000-0000-000000000000'
};

test('diagnostic SSE stream emits ordered events and advances its resume cursor', async () => {
  const cursors: DiagnosticEventCursor[] = [];
  let call = 0;
  const stream = createDiagnosticEventStream(async cursor => {
    cursors.push(cursor);
    call += 1;
    if (call === 1) return [{
      id: firstId,
      event_type: 'diagnostic.started',
      schema_version: 1,
      payload: { runId: 'run-1' },
      occurred_at: '2026-01-01T00:00:00.000Z'
    }];
    return [{
      id: secondId,
      event_type: 'diagnostic.completed',
      schema_version: 1,
      payload: { outcome: 'succeeded' },
      occurred_at: '2026-01-01T00:00:01.000Z'
    }];
  }, initial, 250);

  const messages = await firstValueFrom(stream.pipe(take(2), toArray()));
  assert.deepEqual(messages.map(message => message.id), [firstId, secondId]);
  assert.equal(messages[0]?.type, 'diagnostic.started');
  assert.equal(messages[1]?.data.payload && (messages[1].data.payload as { outcome: string }).outcome, 'succeeded');
  assert.equal(cursors[1]?.id, firstId);
  assert.equal(cursors[1]?.occurredAt, '2026-01-01T00:00:00.000Z');
});

test('diagnostic SSE stream recovers from a transient poll error', async () => {
  let calls = 0;
  const stream = createDiagnosticEventStream(async () => {
    calls += 1;
    if (calls === 1) throw new Error('temporary database outage');
    return [{
      id: firstId,
      event_type: 'diagnostic.progress',
      schema_version: 1,
      payload: {},
      occurred_at: '2026-01-01T00:00:00.000Z'
    }];
  }, initial, 250);
  const message = await firstValueFrom(stream.pipe(take(1)));
  assert.equal(message.id, firstId);
  assert.equal(calls, 2);
});
