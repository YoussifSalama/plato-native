# Embeddings and RAG: to do

Done (1 Dec 2026): meaning-based matching (embeddings + BM25), meaning search in our job index, `find_my_jobs` for Plato AI, earlier answers pre-filled in the extension. See `plato-native-be/src/modules/semantic/`.

One item at a time: plan → approval → build → manual test at the end.

| # | Item | Kind | Status |
| --- | --- | --- | --- |
| 1 | Re-rank the top results with a small model, with a "why it fits you" line | Re-rank RAG | Built, test at the end ([01-rerank.md](01-rerank.md)) |
| 2 | Merge the same job posted on several boards (embeddings + same company) | Semantic dedupe | Built, test at the end ([02-dedupe.md](02-dedupe.md)) |
| 3 | Apply: Claude sees the saved answers that fit this job (today only the newest 40) | Retrieval for the prompt | Built, test at the end ([03-apply-answers.md](03-apply-answers.md)) |
| 4 | Following: role alerts match by meaning ("Frontend Engineer" catches "React Developer") | Semantic match | Built, test at the end ([04-alerts.md](04-alerts.md)) |
| 5 | Following: jobs from followed companies (Orange, Google, Microsoft…) via LinkedIn | New data source | Built and tried on local, test at the end ([05-company-jobs.md](05-company-jobs.md)) |
