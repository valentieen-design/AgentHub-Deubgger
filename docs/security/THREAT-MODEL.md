# Initial threat model

Assets: source code, credentials, tenant data, artifacts, prompts, workers and audit records.

Threats: malicious repository content; prompt injection; sandbox escape; dependency compromise; credential exfiltration; cross-tenant access; poisoned tool output; runaway agent loops; unsafe patch publication; denial of service.

Controls: tenant-scoped authorization; short-lived scoped SCM credentials; no secrets in model context; repository content treated as untrusted data; disposable sandbox workers; deny-by-default egress; quotas; verified cleanup; signed artifacts and provenance; independent verification; human approval for external writes; immutable audit; kill switch and circuit breakers.

This is an initial threat register, not a completed security assessment or certification.
