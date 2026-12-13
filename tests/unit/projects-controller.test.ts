import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { ProjectsController } from '../../apps/api/src/projects/projects.controller';
import { DiagnosticRunsController } from '../../apps/api/src/projects/diagnostic-runs.controller';
import { RepositoryConnectionsController } from '../../apps/api/src/projects/repository-connections.controller';
import type { DatabaseService } from '../../apps/api/src/database/database.service';
import type { AuthenticatedRequest } from '../../apps/api/src/auth/auth.types';

const tenantId = '11111111-1111-4111-8111-111111111111';
const request = { auth: { subject: 'user-subject', tenantId } } as AuthenticatedRequest;

function controllerFor(role = 'owner') {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes('INSERT INTO projects')) {
        return { rows: [{ id: 'project-1', name: values[1], description: values[2], created_at: new Date().toISOString() }], rowCount: 1 };
      }
      if (sql.includes('SELECT id, name, description')) {
        return { rows: [{ id: 'project-1', name: 'Platform', description: null }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }
  };
  const database = {
    withTenant: async (_principal: unknown, work: (client: typeof client, membership: { userId: string; role: string }) => Promise<unknown>) =>
      work(client, { userId: 'user-1', role })
  } as unknown as DatabaseService;
  return { controller: new ProjectsController(database), calls };
}

test('project list is tenant-scoped and returns database records', async () => {
  const { controller, calls } = controllerFor();
  const result = await controller.list(request) as { projects: unknown[] };
  assert.equal(result.projects.length, 1);
  assert.deepEqual(calls[0]?.values, [tenantId]);
  assert.match(calls[0]?.sql ?? '', /WHERE tenant_id = \$1/);
});

test('project creation validates the name before accessing tenant data', async () => {
  const { controller, calls } = controllerFor();
  await assert.rejects(controller.create(request, { name: 'x' }), (error: unknown) => error instanceof BadRequestException);
  assert.equal(calls.length, 0);
});

test('project creation requires an engineering role', async () => {
  const { controller, calls } = controllerFor('viewer');
  await assert.rejects(controller.create(request, { name: 'Platform' }), (error: unknown) => error instanceof ForbiddenException);
  assert.equal(calls.length, 0);
});

test('project creation writes the project and audit event for an authorized tenant member', async () => {
  const { controller, calls } = controllerFor('engineer');
  const result = await controller.create(request, { name: '  Platform  ', description: 'Core engineering workspace' }) as { project: { name: string } };
  assert.equal(result.project.name, 'Platform');
  assert.equal(calls.length, 2);
  assert.match(calls[0]?.sql ?? '', /INSERT INTO projects/);
  assert.match(calls[1]?.sql ?? '', /INSERT INTO audit_events/);
});

test('versioned project and execution routes rely on the single global v1 prefix', () => {
  assert.equal(Reflect.getMetadata(PATH_METADATA, ProjectsController), 'projects');
  assert.equal(Reflect.getMetadata(PATH_METADATA, DiagnosticRunsController), 'projects/:projectId/runs');
  assert.equal(Reflect.getMetadata(PATH_METADATA, RepositoryConnectionsController), 'projects/:projectId/repositories');
});
