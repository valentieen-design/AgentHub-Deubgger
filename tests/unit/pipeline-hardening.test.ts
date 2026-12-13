import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectPipelineHardening } from '../../services/worker/src/pipeline-hardening';

test('D12 flags unpinned actions, missing permissions and risky workflow triggers', () => {
  const result = inspectPipelineHardening([{
    path: '.github/workflows/build.yml',
    sha: 'a'.repeat(40),
    content: [
      'name: build',
      'on:',
      '  pull_request_target:',
      'jobs:',
      '  test:',
      '    steps:',
      '      - uses: actions/checkout@v4',
      '        persist-credentials: true'
    ].join('\n')
  }]);
  assert.equal(result.dimension, 'D12');
  assert.equal(result.outcome, 'warning');
  assert.ok(result.findings.some(item => item.code === 'WORKFLOW_PERMISSIONS_UNDECLARED'));
  assert.ok(result.findings.some(item => item.code === 'PULL_REQUEST_TARGET_TRIGGER'));
  assert.ok(result.findings.some(item => item.code === 'ACTION_NOT_PINNED_TO_SHA'));
  assert.ok(result.findings.some(item => item.code === 'CHECKOUT_CREDENTIALS_PERSIST'));
});

test('D12 checks container user and mutable base image', () => {
  const result = inspectPipelineHardening([{
    path: 'Dockerfile',
    sha: 'b'.repeat(40),
    content: 'FROM node:latest\nRUN curl https://example.invalid/install.sh | sh\n'
  }]);
  assert.equal(result.outcome, 'warning');
  assert.ok(result.findings.some(item => item.code === 'CONTAINER_USER_UNDECLARED'));
  assert.ok(result.findings.some(item => item.code === 'CONTAINER_BASE_IMAGE_LATEST'));
  assert.ok(result.findings.some(item => item.code === 'PIPE_TO_SHELL'));
});

test('D12 detects public ingress, wildcard IAM and privileged workload settings', () => {
  const result = inspectPipelineHardening([
    {
      path: 'infra/network/main.tf',
      sha: 'c'.repeat(40),
      content: [
        'cidr_blocks = ["0.0.0.0/0"]',
        'actions = ["*"]',
        'resources = ["*"]'
      ].join('\n')
    },
    {
      path: 'infra/k8s/pod.yaml',
      sha: 'd'.repeat(40),
      content: [
        'securityContext:',
        '  privileged: true',
        '  allowPrivilegeEscalation: true',
        '  hostNetwork: true',
        '  hostPath: /var/run'
      ].join('\n')
    }
  ]);
  assert.equal(result.dimension, 'D12');
  assert.ok(result.findings.some(item => item.code === 'INFRASTRUCTURE_PUBLIC_INGRESS'));
  assert.ok(result.findings.some(item => item.code === 'INFRASTRUCTURE_WILDCARD_IAM'));
  assert.ok(result.findings.some(item => item.code === 'CONTAINER_PRIVILEGED_MODE'));
  assert.ok(result.findings.some(item => item.code === 'CONTAINER_HOST_PATH_MOUNT'));
});

test('D12 reports not applicable if no pipeline or container files are available', () => {
  const result = inspectPipelineHardening([]);
  assert.equal(result.outcome, 'not_applicable');
});
