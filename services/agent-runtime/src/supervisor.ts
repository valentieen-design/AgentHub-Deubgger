import { SPECIALIST_AGENTS } from './agents/registry.js';
import type { ModelGateway } from './model-gateway.js';

export interface SupervisorTask {
  id: string;
  agentId: string;
  objective: string;
  dependsOn: string[];
}

export interface SupervisorPlan {
  version: 1;
  tasks: SupervisorTask[];
}

export interface SupervisorLimits {
  maxTasks?: number;
  maxTotalTaskCharacters?: number;
  maxTaskOutputCharacters?: number;
  maxExecutionMs?: number;
}

export interface SpecialistContext {
  runId: string;
  task: SupervisorTask;
  dependencyOutputs: Readonly<Record<string, string>>;
  signal: AbortSignal;
}

export type SpecialistHandler = (context: SpecialistContext) => Promise<string>;

export interface SupervisorRunResult {
  plan: SupervisorPlan;
  outputs: Array<{ taskId: string; agentId: string; output: string }>;
  model: { provider: string; name: string };
}

const allowedAgents = new Set<string>(SPECIALIST_AGENTS.filter((agent) => agent.id !== 'supervisor').map((agent) => agent.id));
const idPattern = /^[a-z][a-z0-9-]{1,47}$/;

export function validateSupervisorPlan(value: unknown, limits: SupervisorLimits = {}): SupervisorPlan {
  const maxTasks = limits.maxTasks ?? 8;
  const maxTotalTaskCharacters = limits.maxTotalTaskCharacters ?? 12_000;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('SUPERVISOR_PLAN_INVALID');
  const candidate = value as Record<string, unknown>;
  if (candidate.version !== 1 || !Array.isArray(candidate.tasks) || candidate.tasks.length < 1 || candidate.tasks.length > maxTasks) {
    throw new Error('SUPERVISOR_PLAN_SHAPE_INVALID');
  }
  const tasks: SupervisorTask[] = [];
  const ids = new Set<string>();
  let totalCharacters = 0;
  for (const item of candidate.tasks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('SUPERVISOR_TASK_INVALID');
    const task = item as Record<string, unknown>;
    if (typeof task.id !== 'string' || !idPattern.test(task.id) || ids.has(task.id)) throw new Error('SUPERVISOR_TASK_ID_INVALID');
    if (typeof task.agentId !== 'string' || !allowedAgents.has(task.agentId)) throw new Error('SUPERVISOR_AGENT_NOT_ALLOWED');
    if (typeof task.objective !== 'string' || task.objective.trim().length < 8 || task.objective.length > 2000) {
      throw new Error('SUPERVISOR_OBJECTIVE_INVALID');
    }
    if (!Array.isArray(task.dependsOn) || task.dependsOn.length > maxTasks ||
        task.dependsOn.some((dependency) => typeof dependency !== 'string')) {
      throw new Error('SUPERVISOR_DEPENDENCIES_INVALID');
    }
    const dependencies = task.dependsOn as string[];
    if (new Set(dependencies).size !== dependencies.length || dependencies.includes(task.id)) {
      throw new Error('SUPERVISOR_DEPENDENCIES_INVALID');
    }
    ids.add(task.id);
    totalCharacters += task.objective.length;
    tasks.push({ id: task.id, agentId: task.agentId, objective: task.objective.trim(), dependsOn: [...dependencies] });
  }
  if (totalCharacters > maxTotalTaskCharacters) throw new Error('SUPERVISOR_PLAN_BUDGET_EXCEEDED');
  for (const task of tasks) {
    if (task.dependsOn.some((dependency) => !ids.has(dependency))) throw new Error('SUPERVISOR_DEPENDENCY_NOT_FOUND');
  }
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const visit = (id: string): void => {
    if (visiting.has(id)) throw new Error('SUPERVISOR_DEPENDENCY_CYCLE');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id)!.dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const task of tasks) visit(task.id);
  return { version: 1, tasks };
}

export class SupervisorRuntime {
  constructor(
    private readonly gateway: ModelGateway,
    private readonly limits: SupervisorLimits = {},
  ) {
    const bounds: Array<[number | undefined, number, number, string]> = [
      [limits.maxTasks, 1, 16, 'SUPERVISOR_MAX_TASKS_INVALID'],
      [limits.maxTotalTaskCharacters, 100, 50_000, 'SUPERVISOR_PLAN_CHARACTER_BUDGET_INVALID'],
      [limits.maxTaskOutputCharacters, 100, 100_000, 'SUPERVISOR_OUTPUT_BUDGET_INVALID'],
      [limits.maxExecutionMs, 1000, 600_000, 'SUPERVISOR_EXECUTION_BUDGET_INVALID'],
    ];
    for (const [value, min, max, code] of bounds) {
      if (value !== undefined && (!Number.isInteger(value) || value < min || value > max)) throw new Error(code);
    }
  }

  async plan(request: string): Promise<{ plan: SupervisorPlan; model: { provider: string; name: string } }> {
    if (typeof request !== 'string' || request.trim().length < 8 || request.length > 8000) {
      throw new Error('SUPERVISOR_REQUEST_INVALID');
    }
    const available = SPECIALIST_AGENTS.filter((agent) => agent.id !== 'supervisor')
      .map((agent) => ({ id: agent.id, responsibility: agent.responsibility }));
    const completion = await this.gateway.complete({
      messages: [
        {
          role: 'system',
          content: [
            'You are AgentHub Supervisor. Return only JSON matching {"version":1,"tasks":[{"id":"short-kebab-id","agentId":"allowed specialist id","objective":"bounded objective","dependsOn":[]}]} .',
            'Delegate only to the listed specialists. Do not invent agents, tools, permissions, credentials, or claim work has been performed.',
            'Create the smallest useful dependency-ordered task graph. Tasks are advisory plans; execution is controlled by separately registered server handlers.',
            'Available specialists: ' + JSON.stringify(available),
          ].join('\n'),
        },
        { role: 'user', content: request.trim() },
      ],
      maxOutputTokens: 2048,
      temperature: 0,
    });
    let decoded: unknown;
    try {
      const normalized = completion.content.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/i, '');
      decoded = JSON.parse(normalized);
    } catch {
      throw new Error('SUPERVISOR_PLAN_NOT_VALID_JSON');
    }
    return {
      plan: validateSupervisorPlan(decoded, this.limits),
      model: { provider: completion.provider, name: completion.model },
    };
  }

  async run(input: {
    runId: string;
    request: string;
    handlers: Readonly<Record<string, SpecialistHandler>>;
  }): Promise<SupervisorRunResult> {
    if (typeof input.runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$/.test(input.runId)) throw new Error('SUPERVISOR_RUN_ID_INVALID');
    const { plan, model } = await this.plan(input.request);
    const outputs = new Map<string, string>();
    const maxOutput = this.limits.maxTaskOutputCharacters ?? 20_000;
    const deadline = Date.now() + (this.limits.maxExecutionMs ?? 120_000);
    const pending = [...plan.tasks];
    while (pending.length) {
      const index = pending.findIndex((task) => task.dependsOn.every((dependency) => outputs.has(dependency)));
      if (index < 0) throw new Error('SUPERVISOR_DEPENDENCY_DEADLOCK');
      const task = pending.splice(index, 1)[0];
      if (!task) throw new Error('SUPERVISOR_TASK_NOT_FOUND');
      const handler = input.handlers[task.agentId];
      if (!handler) throw new Error('SPECIALIST_HANDLER_NOT_REGISTERED:' + task.agentId);
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('SUPERVISOR_EXECUTION_BUDGET_EXCEEDED');
      const dependencyOutputs = Object.fromEntries(task.dependsOn.map((dependency) => [dependency, outputs.get(dependency)!]));
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('SUPERVISOR_EXECUTION_BUDGET_EXCEEDED'));
        }, remaining);
      });
      let output: string;
      try {
        output = await Promise.race([
          handler({ runId: input.runId, task, dependencyOutputs, signal: controller.signal }),
          timedOut,
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (typeof output !== 'string' || output.length > maxOutput) throw new Error('SPECIALIST_OUTPUT_INVALID');
      outputs.set(task.id, output);
    }
    return {
      plan,
      outputs: plan.tasks.map((task) => ({ taskId: task.id, agentId: task.agentId, output: outputs.get(task.id)! })),
      model,
    };
  }
}
