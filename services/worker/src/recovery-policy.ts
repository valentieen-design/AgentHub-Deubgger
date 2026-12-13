export type SandboxDispatchState = 'prepared' | 'dispatching' | 'unknown' | 'completed' | 'failed';

export function expiredSandboxDispatchTransition(state: SandboxDispatchState): 'failed' | 'unknown' | null {
  if (state === 'prepared') return 'failed';
  if (state === 'dispatching') return 'unknown';
  return null;
}
