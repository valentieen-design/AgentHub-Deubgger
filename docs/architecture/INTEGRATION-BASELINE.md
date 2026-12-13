# AgentHub and APEX integration baseline

This repository combines two distinct specifications without treating either as implemented code.

## TITAN responsibilities
The 16 specialist roles, supervisor, D1–D12 debugger, repair lifecycle, engineering studio, workflow studio, sandbox lab, autonomy service, SCM/CI/CD integrations, enterprise governance and real-time operations UI.

## APEX Quality Engine responsibilities
Multi-modal quality engineering: browser, mobile, API, visual, accessibility, performance/load, AI application evaluation, PDF, email and test-data workflows. Preserve Trainer authoring, versioned test definitions, flow reuse, plan scheduling, deterministic runners, evidence ingestion, coverage/insights and CI gates.

## Shared platform contracts
Tenant/workspace/application/project/environment context; immutable definitions and run versions; typed events; isolated runner leases; artifact/evidence references; policy decisions; audit and provenance. Use a single control plane and separate execution plane.

## Explicit integration rule
APEX modality engines are capabilities of the broader AgentHub Engineering and Quality domains. They must not be implemented as an unrelated product or duplicated scheduler. Shared run, worker, evidence, artifact, identity and policy contracts are canonical.

## Unresolved MAML source
Earlier conversations mention a MAML system to be integrated. Its exact source specification is not present in the two inspected PDFs. Do not invent its module inventory. Add it through a source-backed architecture mapping when the authoritative MAML document is available.
