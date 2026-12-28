# Runbooks

What to do when something breaks. Every alert rule links to one of these files
(Blueprint §10.4).

"Practised" means that the written steps were carried out for real at least once. The
[readiness review](../architecture/prr.md) has the evidence.

| Runbook | Use it when | Practised |
|---|---|---|
| [API down](api-down.md) | The API stops responding | Yes |
| [Disaster recovery](disaster-recovery.md) | The database must be restored from a backup | Yes |
| [Secrets rotation](secrets-rotation.md) | A key or secret must be replaced | Yes |
| [Error budget burning fast](slo-burn-rate.md) | Too many requests fail | No |
| [Dead-letter queue not empty](dlq-non-empty.md) | Jobs failed every retry | No |
| [Outbox lag high](outbox-lag-high.md) | Background work is delayed | No |
| [Refresh token reuse](refresh-reuse-detected.md) | An old session token is used again | No |
| [Row-level security violation](rls-violation-detected.md) | The database blocks a cross-tenant request | No |
| [Certificate expiring](tls-cert-expiring.md) | A TLS certificate is close to expiry | No |
| [Disk space low](disk-space-low.md) | A disk is filling up | No |
| [Global budget near its cap](global-budget-near-cap.md) | Model spending nears the monthly limit | No |
| [Cost estimate drift](cost-estimate-drift.md) | Estimated and real model costs differ | No |

Templates: [runbook](0000-runbook-template.md) and
[postmortem](postmortem-template.md).
