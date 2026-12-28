# Engineering

How the code, the published results, the dependencies and the images are checked.
[Documentation index](README.md)

## What runs, and when

```mermaid
flowchart LR
    PR["Pull request<br/>or push to main"] --> CI["ci.yml<br/>tests, evaluations,<br/>scans, load test"]
    PR --> SEC["codeql.yml<br/>code scanning"]
    M["Every Monday"] --> CI
    M --> SEC
    N["Every night"] --> NI["evaluations, load<br/>and failure tests"]
    T["Version tag"] --> S["one-hour load test"]
```

| Job in [`ci.yml`](../.github/workflows/ci.yml) | What it proves | Blocks a merge |
|---|---|---|
| `lint` | Formatting, types, import boundaries and alert rules are correct | Yes |
| `unit` | Unit, architecture and web component tests pass, with at least 80% API coverage | Yes |
| `build` | Both images build, the API and worker load, and no scan rule below is broken | Yes |
| `security` | No secret in the history, no known vulnerable package, and secret rotation works | Yes |
| `docs` | Links between documents resolve | Yes |
| `integration` | The API works with real PostgreSQL, Redis, MinIO and ClamAV, and tenants stay apart | No |
| `contract` | Responses match the OpenAPI file | No |
| `e2e` | Three flows work in a real browser | No |
| `eval-smoke` | Both published evaluations give identical results | No |
| `demo` | [The public demo](../demo/README.md) gives the application's answers and works in a browser | No |
| `zap-baseline` | A passive ZAP scan of the running API finds nothing new | No |
| `perf-smoke` | Response times stay within the limits in [the load tests](../infra/k6/README.md) | No |

"Blocks a merge" describes the branch rule on `main`. The other jobs report a failure,
but GitHub would still allow the merge.

| Other workflow | When | Purpose |
|---|---|---|
| `codeql.yml` | Pull requests, `main`, Mondays | Scans Python, TypeScript and workflow files |
| `eval-nightly.yml` | Nightly | The evaluations, plus real providers if keys are ever added |
| `perf-nightly.yml`, `chaos-nightly.yml` | Nightly | Longer load test; killing Redis, a worker and a provider |
| `devon-quickstart.yml` | Mondays | The API quickstart works from nothing |
| `bootstrap-timing.yml` | Monthly | `make bootstrap` finishes within 15 minutes |
| `restore-drill.yml` | Quarterly | A backup can be restored |
| `soak-release.yml` | Version tags | One hour of load |
| `deploy-demo.yml` | `main`, when the demo changes | Publishes the demo and tests the public page |
| `deploy.yml` | By hand | Builds and signs images, and rehearses a rollback |

GitHub switches off scheduled workflows in a public repository after 60 days without
activity. They can be switched on again in the Actions tab.

Jobs that need the running stack share one setup,
[`start-stack`](../.github/actions/start-stack/action.yml).

## Reproducing the published results

With `make dev` running, the database migrated and no provider key set:

```bash
make benchmark
```

This reruns the 20 basic cases and the 53 retrieval questions, then compares every
value with [`latest-report.json`](evals/latest-report.json) and
[`retrieval-v2-2026-12-28.json`](evals/retrieval-v2-2026-12-28.json). It changes no
file in the repository.

- **Tolerance:** numbers may differ by 0.000000001, for rounding. Everything else must
  be identical. The local embedder and the echo generator use no randomness.
- **What it shows:** the numbers in the README come from this code and these questions.
- **What it can't show:** that the numbers are good, or that a real embedding model
  would give similar ones. The Groq results are not repeated, because they need a key
  and a real model's replies vary.

### When a change moves a result

An improvement fails this check too. If the change is intended, commit the new result
file and update every document and chart that quotes the old number, in the same pull
request.

## Design notes

### One workspace per person in the browser

The web app has no workspace list yet, so it creates a workspace at the first sign-in
and remembers its ID in the browser. It used to store one ID per browser, which caused
two defects:

- A second person was sent to the first person's workspace. The API answered 404, so
  nothing leaked, but they could not chat.
- React's development mode runs setup code twice. That created two workspaces, and a
  reload could open the empty one.

The ID is now stored per user, and two setups for the same user share one request. An ID
saved by the older version is used only if the API confirms that the user can open that
workspace. Signing in or out also clears cached data and any unfinished reply.

Someone who signs in on a second device still gets a separate workspace there. Fixing
that needs an API operation that lists a user's workspaces.

### Saved before answered

Apart from sign-in and chat messages, which save their own steps, a request that changes
workspace data runs in one database transaction. By default FastAPI closes such a
transaction only after it has sent the response. A client could be
told "created" and then get a 404 for the same workspace a moment later. In the browser
this showed as "Couldn't set up your workspace" right after signing up.

Routes now ask for the transaction with `Depends(..., scope="function")`, so the commit
comes first. If the commit fails, the client gets an error and not a false success. A unit
test checks every route for this, and an integration test slows the commit down to prove
the order.

### Monthly partitions

`audit_events` and `usage_events` have one partition per month, so old months can be
dropped at once. `make migrate` creates this month and the next 12, and `make
partitions` does only that step. Both are safe to repeat.

If nobody runs either for a year, rows go into a default partition and nothing fails.
The next run moves them into the right month. It uses the migration role, because the
API and worker roles are not allowed to create tables. The table is locked against
writes while its rows move.

## Security checks

| What | Tool | Fails on |
|---|---|---|
| Python packages | pip-audit | Any known vulnerability |
| Web packages | npm audit | High or critical |
| Images | Trivy | Any critical finding, and high findings that have a fix, except in the libraries compiled into Caddy |
| Code and workflows | CodeQL | Findings go to the Security tab |
| Secrets, in the full history | gitleaks | Any match |
| Running API | ZAP baseline | Any rule not listed in [`rules.tsv`](../infra/zap/rules.tsv) |

- **Exceptions** would be listed in [`.trivyignore`](../.trivyignore) with a reason. There
  are none today. The scan log also prints accepted findings, so an exception that is no
  longer needed is visible.
- **Known open findings:** on 28 December 2026 Trivy reported 8 high findings in Go
  libraries inside the newest Caddy image. They need a new Caddy release. Whether this
  setup can reach the affected code has not been checked.
- **Images** install exactly the packages in `uv.lock` and `package-lock.json`, so what is
  audited is what ships. Base images and actions are pinned by digest or commit.
- **Updates:** Dependabot opens one grouped pull request a month for each ecosystem, a
  week or more after a release. Major versions are left for a person to decide.

## Test layers

| Folder | Covers |
|---|---|
| `apps/api/tests/unit` | Use cases with fakes in place of services |
| `apps/api/tests/architecture` | Import boundaries |
| `apps/api/tests/integration` | Real services in containers |
| `apps/api/tests/security` | Permissions for every role and route, and token attacks |
| `apps/api/tests/contract` | Generated requests against the OpenAPI file |
| `apps/api/tests/chaos` | Killing services during work |
| `apps/web/src/**/*.test.*` | Components and hooks |
| `apps/web/e2e` | Real browser, API and worker |
