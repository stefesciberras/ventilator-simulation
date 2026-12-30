# Build pipeline

## What runs today

The 30 December 2026 audit of `main` (`acc6de4`) found an active [Build workflow](../.github/workflows/build.yml) on pull requests and pushes to `main`. Its `build` job uses Node 22, runs `npm ci`, verifies the suite and production build, then runs the Chromium geometry check. The separate Supabase workflow is not a simulator build gate.

GitHub reported `main` as unprotected, with no required checks or repository rulesets. A successful Actions run is not a merge requirement. The supplied Workers Builds log used `npm run build`; the [Wrangler configuration](../wrangler.jsonc) defines the Worker, not a build-command override. No dashboard settings were changed.

| Command | Work performed |
| --- | --- |
| `npm run build` | Runs `npm run verify`. Safe default for Cloudflare, the appliance and local builds. |
| `npm run verify` | Runs `test:core`, then `build:production` only if all tests pass. |
| `npm run test:core` | 38 core scripts, then 31 Session V2 scripts, once each. |
| `npm run test:session-v2` | Only the 31 Session V2 scripts. |
| `npm run test:geometry` | Separate monitor geometry check. Requires Playwright and Chromium as installed in Actions. |
| `npm run build:production` | TypeScript project checks, Vite client and Worker bundles, then offline shell and service worker. **No regressions.** |

The [suite lists](../scripts/regression-suites.json) are ordered. Add new scripts to the appropriate list, not to a parallel npm command. The runner starts a fresh Node process for each script, streams its output and logs START and PASS or FAIL with elapsed wall time. It stops on the first failure, including a signal. A timing covers the entire script, including its setup and any imported checks, not each assertion. Search for `[regression` in the logs to find the slowest scripts.

## Before changing Cloudflare

1. Merge this separation with the guarded default intact. In GitHub, protect `main` with an active branch rule or ruleset. Require pull requests, block direct pushes and bypasses (including administrators and automation), and require the **Build** workflow's **build** job from GitHub Actions. Select the actual job check shown on a PR, not the name of an individual step. Require branches to be up to date. Keep the job unconditional, including the geometry check, and review changes to the workflow and suite lists.
2. Confirm the rule applies to every production merge path. Check that a missing or failed job blocks merging, a passing job covers the current base, and the protected revision contains `build:production`. If a merge queue is used, first add and verify the corresponding `merge_group` trigger. If any path is unverified, keep `npm run build`.
3. Only with separate approval, in **Workers & Pages → ventilator-simulation → Settings → Build**, confirm the connected repository, production branch `main` and disabled preview builds. Change only the build command to `npm run build:production`. Leave `npx wrangler deploy` and environment variables unchanged. This removes the repeated suite from Cloudflare, not from GitHub. The push-to-main workflow still checks the merged revision; it cannot gate a concurrent deployment.
4. On the next approved production build, check the deployed revision, TypeScript and Vite completion, and the `Offline shell: … verified assets` message. Restore `npm run build` before the next deployment if the gate is weakened, a revision lacks the command or verification is uncertain. Check the revision before retrying an older build: retries use the current dashboard settings.

References: [GitHub protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) · [Workers Builds configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) · [Branch controls](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/).
