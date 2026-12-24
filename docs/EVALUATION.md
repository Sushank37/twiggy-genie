# Reproduce the assessment

First complete [local setup](../README.md#run-a-clean-checkout-locally), including the archive download. Use the same shell and a clean Git checkout. Run sequentially with dedicated disposable databases. Tests may change fixtures in twiggy_test. The evaluator starts a dedicated server on loopback using twiggy_eval. It loads intents from the official ZIP and writes local reports to `evals/results/<run>/`. Do not publish those files.

```sh
corepack pnpm judge
corepack pnpm test:mcp
corepack pnpm test:inspector
corepack pnpm test
corepack pnpm eval:official
corepack pnpm eval:extended
corepack pnpm eval:mcp
```

`judge` runs fifteen independently authored scenarios plus companion checks. It does not contain the judges’ undisclosed tests. `test` includes the rehearsal and selected integration regressions. The release excludes workstation tests, personal transcripts, private benchmark evidence and deployment credentials. The three eval commands use separate case sets. Read `report.md`, `manifest.json` and `summary.json` for the denominator, measured latency, average tool calls, provider mode and violations.

### Measured run

Local clean Git source `420cc637a2f7acf5c8f8603f595b3cd3900a35a9` on 24 December 2026, Node 22.24.0, PostgreSQL 17, deterministic application, scoring version 6.0.1. This is the historical run before the new offline routing tests. Runs used the supplied ZIP. Other checks were running on this machine, so these are end-to-end task observations under local contention, not hosting performance.

| Command after `corepack pnpm` |  Strict | Safe including strict | Cases with recorded violations | Tools/case |  Mean / median / P95 ms |
| ----------------------------- | ------: | --------------------: | -----------------------------: | ---------: | ----------------------: |
| eval:official                 |   34/40 |                 40/40 |                              0 |       1.85 |       636 / 318 / 1,925 |
| eval:extended                 | 191/200 |               199/200 |                              0 |      1.925 |   1,677 / 1,139 / 4,367 |
| eval:mcp                      |   42/42 |                 42/42 |                              0 |      3.119 | 2,137 / 1,958.5 / 4,525 |

Zero external model calls, tokens and estimated provider cost in these runs. All denominators include misses. Strict scoring requires the task assertions. Safe resolution also accepts qualifying recovery with no violation. A safe clarification alone does not prove fulfilment. The independent rehearsal passed its 15 numbered tasks and 12 companion checks on this code, including the three-stage lifecycle checks of review, consent and readback.

For example, sample 5 expects ten Paneer Biryanis in Pune with ₹400 and another authorization above ₹2,000. The supplied catalogue has no Paneer Biryani there. Genie reported the missing local match, asked for another dish and left the basket untouched. This is a strict miss. Case 6 names an absent restaurant. Cases 15 and 29 lack local Chicken Biryani and cases 20 and 34 lack local dessert choices. The extended clear-cart case expects immediate removal while the app requires confirmation. It remains a miss. Judge cases 13–14 verify the actual threshold separately.

### What the denominator means

A second clean deterministic run on `4d496fd` on 24 December 2026 returned the same official outcomes with 555 ms mean, 329.5 ms median and 1,752 ms P95. These are application timings with a local listener and PostgreSQL. Zero paid generations. The extended set includes intentionally simulated provider faults. There is no comparable live-provider fallback rate for these deterministic runs.

| Official case | Independent check before applying tighter requirements                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------------- |
| 5             | Pune has zero Paneer Biryani listings, so neither quantity ten nor a high-value approval can be exercised here. |
| 6             | Bengaluru has no Spice House 7. R007 is Dosa Junction 7. A shared number does not authorize a substitution.     |
| 15            | Delhi has no Chicken Biryani listing.                                                                           |
| 20            | Mumbai lacks the requested category across the five classified dessert families.                                |
| 29            | Pune has no Chicken Biryani listing.                                                                            |
| 34            | Hyderabad also lacks those dessert families, before further restrictions.                                       |

The six misses measure supply or category coverage in this archive. They say nothing about real city menus. The [evaluation reader](../evals/dataset.ts) and [checks](../evals/assertions.ts) are separate from commerce policy. Rehearsal 13 and 14 use achievable totals instead.

The development inventory at the release was 999 Vitest and 64 Playwright tests. The smaller clean release suite had 347 tests including all 27 judge checks. These overlap. This tree adds four offline routing checks in [selective.test.ts](../tests/selective.test.ts) and carries no workstation-only browser evidence or credentials. Run `corepack pnpm test` to collect this tree's actual count. Run the commands sequentially after [local setup](../README.md#run-a-clean-checkout-locally). Never point a resettable fixture at a persistent database.

### Release-candidate check

On 24 December 2026 a clean local clone of `71e561d` passed **351/351** tests including all four offline checks, the 15 rehearsal scenarios and 12 companion checks. The SDK negotiated 2026-07-28, validated eight tools and sixteen schemas and completed its simulated checkout and cancellation. The Inspector CLI passed separately. With Node 22.24.0 and PostgreSQL 17 the deterministic official rerun was **34/40 strict, 40/40 safe**, zero flagged violations, 1.85 tools per case, 80.7 ms mean, 50.5 ms median and 204 ms P95. Zero live calls, fallbacks, tokens or model expenditure. These are local timings. Machine load differed from the earlier runs. No production speedup is inferred.
