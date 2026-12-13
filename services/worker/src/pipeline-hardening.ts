import { createHash } from 'node:crypto';

export interface PipelineSource { path: string; sha: string; content: string }

export function inspectPipelineHardening(files: PipelineSource[]) {
  const workflows = files.filter(file => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(file.path));
  const dockerfiles = files.filter(file => /(^|\/)Dockerfile(?:\.[^/]*)?$/i.test(file.path));
  const infrastructureFiles = files.filter(file =>
    /\.(tf|tfvars)$/i.test(file.path)
    || /(^|\/)(?:docker-compose|compose)\.ya?ml$/i.test(file.path)
    || /(^|\/)(?:k8s|kubernetes|helm|terraform|infra|deploy|manifests)\/.*\.ya?ml$/i.test(file.path)
  );
  const findings: Array<{ path: string; line: number; code: string; severity: 'warning' | 'error'; message: string }> = [];

  const add = (path: string, line: number, code: string, severity: 'warning' | 'error', message: string) =>
    findings.push({ path, line, code, severity, message });

  for (const file of workflows) {
    const lines = file.content.split(/\r?\n/);
    const hasPermissions = /^\s*permissions\s*:/m.test(file.content);
    if (!hasPermissions) add(file.path, 1, 'WORKFLOW_PERMISSIONS_UNDECLARED', 'warning', 'Declare explicit least-privilege workflow permissions.');
    lines.forEach((line, index) => {
      if (/^\s*permissions\s*:\s*write-all\b/i.test(line)) {
        add(file.path, index + 1, 'WORKFLOW_WRITE_ALL_PERMISSIONS', 'error', 'Avoid write-all workflow permissions; grant only required scopes.');
      }
      if (/^\s*pull_request_target\s*:/i.test(line)) {
        add(file.path, index + 1, 'PULL_REQUEST_TARGET_TRIGGER', 'warning', 'Review pull_request_target workflows for untrusted fork code and privileged secrets.');
      }
      const actionRef = /\buses\s*:\s*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([^\s#]+)/.exec(line);
      if (actionRef && !/^[a-f0-9]{40}$/i.test(actionRef[2]!)) {
        add(file.path, index + 1, 'ACTION_NOT_PINNED_TO_SHA', 'warning', 'Pin third-party GitHub Actions to a full commit SHA and document the release tag.');
      }
      if (/^\s* persist-credentials\s*:\s*true\s*$/i.test(line)) {
        add(file.path, index + 1, 'CHECKOUT_CREDENTIALS_PERSIST', 'warning', 'Disable checkout credential persistence unless a later step explicitly requires it.');
      }
    });
  }

  for (const file of dockerfiles) {
    const lines = file.content.split(/\r?\n/);
    if (!/^\s*USER\s+\S+/im.test(file.content)) {
      add(file.path, 1, 'CONTAINER_USER_UNDECLARED', 'warning', 'Declare a non-root USER for the final runtime image.');
    }
    lines.forEach((line, index) => {
      if (/^\s*FROM\s+\S+:latest\b/i.test(line)) {
        add(file.path, index + 1, 'CONTAINER_BASE_IMAGE_LATEST', 'warning', 'Avoid mutable latest tags; pin a maintained base image version or digest.');
      }
      if (/^\s*ADD\s+https?:\/\//i.test(line)) {
        add(file.path, index + 1, 'REMOTE_DOCKER_ADD', 'warning', 'Avoid downloading remote content with ADD; fetch and verify artifacts explicitly.');
      }
      if (/\b(curl|wget)\b[^|]*\|\s*(sh|bash)\b/i.test(line)) {
        add(file.path, index + 1, 'PIPE_TO_SHELL', 'warning', 'Do not pipe network-fetched content directly into a shell.');
      }
    });
  }

  for (const file of infrastructureFiles) {
    const lines = file.content.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (/\b(?:cidr_blocks|source_ranges)\s*=\s*\[[^\]]*['"](?:0\.0\.0\.0\/0|::\/0)['"]/i.test(line)) {
        add(file.path, index + 1, 'INFRASTRUCTURE_PUBLIC_INGRESS', 'error', 'Infrastructure rule exposes an ingress range to the public internet; restrict source CIDRs.');
      }
      if (/\b(?:actions|Action)\s*[:=]\s*\[?['"]\*['"]\]?/i.test(line)
        || /\b(?:resources|Resource)\s*[:=]\s*\[?['"]\*['"]\]?/i.test(line)) {
        add(file.path, index + 1, 'INFRASTRUCTURE_WILDCARD_IAM', 'error', 'Wildcard IAM actions or resources grant broader access than least privilege.');
      }
      if (/\b(?:privileged|allowPrivilegeEscalation|hostNetwork|hostPID)\s*:\s*true\b/i.test(line)
        || /\bprivileged\s*=\s*true\b/i.test(line)) {
        add(file.path, index + 1, 'CONTAINER_PRIVILEGED_MODE', 'error', 'Privileged container settings weaken workload isolation.');
      }
      if (/\bhostPath\s*:/i.test(line)) {
        add(file.path, index + 1, 'CONTAINER_HOST_PATH_MOUNT', 'error', 'Host path mounts expose node filesystem paths to the workload.');
      }
      if (/\brunAsNonRoot\s*:\s*false\b/i.test(line)) {
        add(file.path, index + 1, 'CONTAINER_ROOT_EXECUTION_ALLOWED', 'warning', 'Kubernetes workload explicitly permits root execution.');
      }
      if (/\b(?:publicly_accessible|public_access|public_read)\s*=\s*true\b/i.test(line)
        || /\b(?:acl|access)\s*=\s*['"]public-read['"]/i.test(line)) {
        add(file.path, index + 1, 'INFRASTRUCTURE_PUBLIC_RESOURCE', 'error', 'Infrastructure resource appears to permit public access; verify the intended exposure.');
      }
    });
  }

  const evidence = {
    adapter: 'static-ci-container-hardening',
    dimensionMappingVersion: 'agenthub-12d-v1',
    dimension: 'D12',
    check: 'pipeline_and_container_security_baseline',
    outcome: findings.some(item => item.severity === 'error') ? 'failed' : findings.length ? 'warning' : workflows.length + dockerfiles.length + infrastructureFiles.length ? 'passed' : 'not_applicable',
    workflowsScanned: workflows.length,
    dockerfilesScanned: dockerfiles.length,
    infrastructureFilesScanned: infrastructureFiles.length,
    findings,
    limitations: [
      'Pattern-based static inspection; YAML and Dockerfile semantics are not fully parsed.',
      'A clean result does not establish workflow isolation, secret safety or container runtime security.',
      'Only bounded workflow, Dockerfile and selected infrastructure-as-code files retrieved from the pinned Git commit are inspected.',
      'Terraform, Kubernetes and compose checks are line-pattern heuristics; files are not fully parsed and effective cloud policy is not evaluated.',
      'No CI job or container image is executed by this diagnostic.'
    ]
  };
  return { ...evidence, sha256: createHash('sha256').update(JSON.stringify(evidence)).digest('hex') };
}
