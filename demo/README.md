# Aether demo

A static page where a visitor asks questions about sample documents or their own, sees the
passages Aether finds and when it refuses, reruns the 53 test questions, and tries to
smuggle instructions into a document. No server, account or API key.
[Open the demo](https://sudeepxe12-aether-ai-workspace.static.hf.space) · [Back to the project README](../README.md)

This is a light version of Aether's search, **not the hosted application**. The full
application needs PostgreSQL, Redis, MinIO, ClamAV and two processes.

## What is real

| Part of the page | Source |
|---|---|
| Passages, both searches, merging, refusal, prompt | Computed live by a JavaScript version of the application's code |
| The 53 test questions | Rerun live. Every rank and score matches `docs/evals/` |
| Vectors | **Placeholders** made from a hash, as in the application without an embedding key |
| Attacks on a real model | Stored. Read from the Phase 7 reports in `evals/golden/v2/` |
| "Closest sentences" under a reply | Picked by this page only. Aether hands over whole passages |

**No language model is called.** Without a provider key the application replies with the
passages it found, and so does the page.

## How it works

```mermaid
flowchart LR
    A["Application code<br/>and PostgreSQL"] --> B["build_data.py"]
    E["evals/<br/>docs/evals/"] --> B
    B --> J["site/data/<br/>documents, questions, results"]
    B --> P["tests/parity.json<br/>the application's answers"]
    J --> S["Static page<br/>engine.js, fts.js"]
    P -->|"engine.test.mjs"| S
    S -->|"deploy-demo.yml"| H["Hugging Face<br/>static Space"]
```

| File in `site/` | Repeats |
|---|---|
| `engine.js` | Markdown and text parsing, splitting, embedding placeholder, search, refusal limit, prompt |
| `fts.js`, `stem.js` | PostgreSQL's English full-text search: `to_tsvector`, `websearch_to_tsquery`, `ts_rank` |
| `tokens.js` | Token counts of tiktoken's `cl100k_base` |

Tests require the same passages, order, scores and prompts as the application, for 118
searches. PostgreSQL's word splitting was rebuilt from its behaviour, so unusual technical
notation such as `module.long_function_name` can be split differently. The test allows this in at most
2% of the paragraphs it compares.

Left out: PDF, Word and HTML files, malware scanning, rewriting a follow-up question,
accounts, workspaces, budgets, streaming and saved chats.

## Run it locally

```bash
python3 -m http.server 8000 --directory demo/site
```

Then open <http://localhost:8000>. Opening `index.html` as a file does not work,
because browsers block module and data loading from `file://`.

## Check it

```bash
node --test demo/tests/engine.test.mjs                      # the page gives the application's answers
node demo/tests/browser_check.mjs http://localhost:8000/    # needs Playwright
cd apps/api && uv run python ../../demo/build_data.py --check   # needs Postgres and `make migrate`
```

CI runs all three on every pull request.

## Change it

- **Search, splitting, the prompt, the sample documents or the results changed:** run
  `build_data.py` without `--check`, then the tests. If they fail, `engine.js` needs the same change.
- **Deploy:** merge to `main`. `deploy-demo.yml` uploads `demo/site` and tests the public page.
  It needs a repository secret named `HF_TOKEN`.

## Hosting

The page runs on a Hugging Face static Space. These are free for every account, use no
compute and do not sleep. Creating Docker and CPU Gradio Spaces requires a paid plan
([documentation](https://huggingface.co/docs/hub/spaces-overview), checked 2026-12-28).

## Privacy and safety

- Questions and added documents never leave the browser tab, and a reload removes them. The
  page's content security policy allows requests to its own address only.
- Limits: 5 added documents of 100 KB, questions of 1,000 characters, 20 turns kept.
- Files are checked by content, not only by name. PDF, ZIP and other binary files are rejected.
- Everything a visitor adds is shown as plain text.

## Third-party files

- `site/vendor/markdown-it.min.js`: markdown-it 14.4.1, unmodified, from npm. MIT License.
- `site/data/cl100k_base.txt`: the token list of OpenAI's
  [tiktoken](https://github.com/openai/tiktoken) (MIT License). `build_data.py` writes it from
  the installed package.
