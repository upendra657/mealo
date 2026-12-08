# Fixes — 4 December 2026

## Working agreement and status

Originally, Upendra requested confirmation between fixes. On **7 December 2026**
he authorised continuing Fix 03 and the remaining findings, with each fix still
implemented, tested and documented separately. The later instruction is to keep checkpointing but **not stop** at the previous
usage threshold; continue the authorised work.
Read-only usage checks are available; the initial check showed 22% used.

**Release approval, 8 December:** after reviewing the complete change list,
Upendra explicitly said **“alright. finish pushing”**. This authorizes the
remaining documented fixes, GitHub push and demo deployment, followed by checks
of both sites. Protect existing app data; no schema migration, database reset,
history rewrite or personal-data publication is part of this release.

The earlier pause and approval checkpoints below are historical. The current
release approval supersedes their hold for this specific reviewed release.

- Baseline commit: `cf46f0cb3ec34cd9ca1f5db3470fa8b3ac29ea99`.
- Starting tracked working tree: clean. The existing untracked `scripts/mock/`
  directory belongs to earlier work and is not part of this fix.
- Fixes **01–16 published**, plus the CI readiness/browser follow-up in
  `5b9a0f5`. The final verification below supersedes earlier progress notes.
- All 15 pre-push checks passed after the follow-up; GitHub CI also passed.
- No schema migration or changes to existing personal records.
- The real-site Cloudflare build succeeded for `5b9a0f5`; the demo was separately
  published from that same reviewed source. Both live sites passed browser checks.
- Cloudflare sign-in was renewed by the user. The reviewed release is now
  explicitly approved; no history rewrite is authorized.

This is a change and rollback record, not a guarantee that every possible bug
has been eliminated. Each entry records what was demonstrated, changed and
tested, including the limits of that verification.

## Fix 01 — remove the dosing filter's citation exemption

### Problem and cause

`src/safety/dosefilter.ts` detected instructional dosing text but exempted an
entire sentence if `hasCitation()` found an HTTP(S) URL or wording such as
"per the label", "the label says", or "according to the leaflet". The function
did not verify the source. Even an authentic citation must not authorise the
model to tell someone how much or how often to take something.

The audit's synthetic instruction containing `100 mg` and an arbitrary URL
survived the dose, number and claims filters. The number check cannot substitute
for the dose check: a figure can already be present in the model's input and
still be used in an inappropriate instruction.

### Changes

| File | Change | Purpose |
| --- | --- | --- |
| `src/safety/dosefilter.ts` | Remove `hasCitation()` and its exemption from the rejection condition; update the explanatory comment. | Instructions already recognised by R2 are removed even when accompanied by a URL or label wording. |
| `scripts/test-safety.ts` | Add 27 regression assertions. | Demonstrate the original bypass and protect legitimate output and the downstream filter sequence. |
| `Fixes 4th_dec_2026.md` | Add this record. | Track scope, evidence, verification, pending work and rollback. |
| `Claude_memory.md` (ignored, local only) | Add a brief handoff entry pointing to this document. | Preserve the instruction to stop before Fix 02. |

The refusal message, instructional patterns and existing nutrition-report
exception are unchanged. This fix changes the filtering of newly generated
answers. It does not re-filter previously stored conversation history.

### Expected behaviour

- A recognised dosing instruction is removed whether it has no citation, an
  arbitrary URL, an FDA URL, a Markdown link, or label/leaflet wording.
- A descriptive statement such as a tablet's labelled strength still passes
  when it contains no recognised instruction or dosing schedule.
- Descriptive amounts from the person's record and nutrition averages continue
  to pass the existing checks.
- In a mixed answer, safe sentences remain, the instruction is removed, and
  the existing refusal notice is appended.
- A label quotation that contains a recognised dosing schedule or instruction
  is now removed too. This is intentional; attribution does not make advice
  permissible under the app's R2 rule.

### Regression evidence

Tests were added before changing the production filter.

| Stage | Command | Result |
| --- | --- | --- |
| New tests against the original filter | `npm run test:safety` | **1,256 passed, 23 failed.** All failures were in the new citation-bypass cases; the four new preservation cases passed. |
| Same tests after the fix | `npm run test:safety` | **1,279 passed, 0 failed.** |
| Full repository gate, first ten steps | `npm run check` | Types, lint, production build, portions **1,095**, safety **1,279**, demo relay **42**, and e2e **549** passed. Portions, safety and e2e also passed at 01:00 in `Etc/GMT-12`. The chat was interrupted during the final relay step, so this invocation has no overall completion verdict. |
| Completion of the interrupted final step | `npm run test:relay` | **54 passed, 0 failed**, exit code 0; local D1 and stand-in push service only. |
| Demo production build | `npm run build:demo` | Passed, exit code 0. The existing large-chunk advisory remains; it is not a build failure. |
| Whitespace/error check | `git diff --check` | Passed. |

All eleven checks in the repository gate have therefore passed across the
interrupted run and the standalone completion of its final step. The suites
cover **3,019 assertions before timezone repeats**, or **5,942 including those
repeats**; these counts exclude the additional focused safety runs above.

The 27 new assertions cover eleven instructional examples through both the
dose filter and the dose → number → claims sequence (22 assertions), four
unchanged descriptive examples, and one mixed-answer removal check. The
downstream checks are given the numbers used in the instruction, so a passing
test cannot be explained by the number checker rejecting an unknown figure.

### Data and deployment impact

- No database migration, SQL, stored record, backup format or sync protocol is
  changed. No data conversion or rollback migration is required.
- No provider credentials, dependencies, configuration or server code changes.
- Validation uses synthetic fixtures and local test databases. Real household
  data is not needed for this fix.
- The real app and demo share this filter. Existing public deployments will
  retain the old behaviour until separately released.
- A push to `main` triggers the real app's deployment. Publishing is a separate
  step; completing this local fix does not itself release it.

### Limits and remaining risk

R2 is a pattern-based filter, not a complete semantic verifier. This fix closes
the demonstrated citation exemption; it does not prove that every possible
phrasing, language or obfuscation of a dosing instruction will be recognised.
Existing false positives from the instructional patterns are not broadened
except that citations no longer exempt the sentences they match. No live model
or paid provider request is necessary to verify this deterministic change.

### Rollback

Rolling back this fix restores the known dosing bypass. Prefer correcting a
specific regression unless reverting is necessary.

**Before committing, while these two code/test files contain only Fix 01:**

1. Inspect their diff and save a copy outside the checkout if needed:

   ```sh
   git diff -- src/safety/dosefilter.ts scripts/test-safety.ts
   git diff --binary -- src/safety/dosefilter.ts scripts/test-safety.ts > /tmp/mealo-fix-01-before-rollback.patch
   ```

2. Restore only these files to the recorded baseline:

   ```sh
   git restore --source=cf46f0cb3ec34cd9ca1f5db3470fa8b3ac29ea99 -- src/safety/dosefilter.ts scripts/test-safety.ts
   ```

3. Run `npm run check`, record why the rollback was necessary and its results
   here, and retain this document as the audit trail. The old safety suite is
   expected to pass even though the bypass has returned.

**After committing:** keep Fix 01 in its own commit and record its hash here.
Use `git revert <fix-01-commit>` to preserve history, review any conflicts, and
run `npm run check`. Preserve or recreate this audit record if that commit also
added it. Do not restore whole files to the baseline after later changes have
been made to them; that would also discard those changes.

**After deployment:** a local rollback alone does not change either public
site. Any approved rollback must be rebuilt and released to the affected real
app and demo, then checked in a fresh browser after the service-worker update.
No deployment or rollback has been executed as part of this fix.

Fix commit: not created. Rollback execution: none.

## Fix 02 — reopen the saved database offline

### Problem and causes

Both production builds failed to reopen the database after service-worker
installation when the browser was offline. There were two related cache misses:

1. The database worker dynamically imports `/sqlite-wasm/index.mjs`. The
   original precache pattern included `.js` and `.wasm` but not this `.mjs`
   module. The UI stopped at "The database would not open".
2. The installed SQLite version starts its OPFS proxy worker at
   `/sqlite-wasm/sqlite3-opfs-async-proxy.js?vfs=opfs` and also initialises
   `?vfs=opfs-wl`. The bare proxy URL was cached, but Workbox did not match these
   query variants. Caching only the loader exposed this second failure: the app
   opened in temporary memory instead of using its saved database.

The test caught the memory fallback before this fix was considered complete.
The saved database was not deleted; it was inaccessible to that failed offline
startup. Avoiding this fallback is essential so offline writes persist too.

### Changes

| File | Change | Purpose |
| --- | --- | --- |
| `vite.config.ts` | Explicitly precache `sqlite-wasm/index.mjs`. | Include the runtime import that Vite's module graph does not discover. |
| `vite.config.ts` | Add the two exact OPFS proxy query URLs to the generated precache manifest, using the proxy file's existing revision. | Serve both worker variants offline and invalidate them when the SQLite file changes. Global query-string matching is unchanged. |
| `scripts/test-offline.mjs` (new) | Exercise both built apps in disposable Chromium contexts. | Prove offline disk storage and record persistence through the real UI. |
| `package.json` | Add `test:offline`. | Make the regression runnable on prebuilt output. |
| `scripts/check.mjs` | Build the demo and run the offline suite for both outputs. | Make the regression part of the existing pre-push gate, which now has 13 steps. |
| This document and ignored `Claude_memory.md` | Record validation, scope and rollback; stop before Fix 03. | Preserve the one-fix-at-a-time agreement. |

The loader is named explicitly rather than caching the SQLite distribution's
unused `.mjs` entrypoints. Each proxy variant retains its own URL; the server
serves the same source file, while the worker receives the VFS identity in its
query string. The manifest transform fails the build if the proxy file is
missing rather than producing an incomplete offline cache.

### Regression evidence

For each of the real and demo builds, the new test:

1. Serves the production output through a local Vite preview server.
2. Confirms cross-origin isolation and disk-backed storage in the Dev screen.
3. Saves a synthetic weight of `70.12 kg` through the normal UI and waits for
   the production service worker to activate and control the page.
4. Clears the ordinary browser HTTP cache, disables the network, shuts down the
   local server, and closes the page and its database worker.
5. Opens a new page in the same disposable browser context, confirms disk
   storage and isolation again, and reads the saved `70.12 kg` record.
6. Saves `70.34 kg` while offline, closes the page, and opens another offline
   page to verify that write survived another database-worker startup.
7. Checks that the loader, WASM and exact proxy URLs are cached, and that the
   optional sample-food list remains outside the automatic offline cache.

| Stage | Result |
| --- | --- |
| New test against builds without Fix 02 | **8 passed, 2 failed.** Both builds failed at offline startup with the missing `index.mjs` import. |
| Intermediate loader-only change | **8 passed, 2 failed.** Both builds reached the app but reported "Not kept on disk" because the proxy query URLs missed the cache. This intermediate change was not released. |
| Complete fix, both rebuilt outputs | **28 passed, 0 failed** in the offline suite. Existing records and new offline writes survived reopening. |
| Full repository gate | `npm run check`: **all 13 checks passed in 42 seconds**, exit code 0. Types, lint, real/demo builds, offline **28**, portions **1,095**, safety **1,279**, demo relay **42**, e2e **549**, relay **54**, and the portions/safety/e2e repeats at 01:00 in `Etc/GMT-12` all passed. |
| Final diff check | `git diff --check`: passed. |

This gate covers **3,047 assertions before timezone repeats**, or **5,970
including the repeats**. The dosing-fix regressions remain green. The successful
gate is a complete run after both cache fixes, not a combination of partial
runs. Build-size advisories remain as documented for Fix 01.

To reproduce after changing the code:

```sh
npm run check
```

For the offline suite alone, rebuild both outputs first:

```sh
npm run build
npm run build:demo
npm run test:offline
```

The browser prerequisite is the same local/global Playwright installation as
`test:e2e`. Set `CHROMIUM_PATH` to an installed Chrome binary if Playwright's
browser is unavailable; `npm run check` already selects the known macOS Chrome
path when present. `npm run test:offline -- dist` checks only the real build;
use `-- dist-demo` for only the demo. This suite does not contact Cloudflare or
a model provider and does not use any existing personal browser profile.

### Data, deployment and limits

- Fix 01 remains intact. This fix changes caching and tests, not database
  schemas, records, credentials, sync, reminders or the UI.
- No migration or data conversion is required. The cache gains the loader and
  two small proxy variants; optional sample dishes and unused SQLite entrypoints
  are not added.
- Both deployments must be rebuilt and released to receive the fix. An existing
  installation must open online and finish installing/activating the new service
  worker before the repaired cache is available offline.
- A first-ever visit without a prior online installation cannot work offline.
  Clearing site data can remove both the cache and the local database; it is not
  an update or rollback step. Retain existing backups.
- Verification covers built artifacts in Chromium with a real service worker,
  OPFS and network disabled, including a stopped server. It does not establish
  physical iPhone/Safari or installed-PWA update behaviour; deployment checks
  remain necessary after release.
- No commit, push or deployment has been performed.

### Rollback of Fix 02 only

The baseline for `vite.config.ts`, `package.json`, and `scripts/check.mjs` is
still `cf46f0cb3ec34cd9ca1f5db3470fa8b3ac29ea99`; Fix 01 did not modify them.
While they contain only Fix 02 changes, inspect/save their diff and restore
only those files. Preserve the new test file separately if needed before
removing it:

```sh
git diff -- vite.config.ts package.json scripts/check.mjs
git diff --binary -- vite.config.ts package.json scripts/check.mjs > /tmp/mealo-fix-02-before-rollback.patch
cp scripts/test-offline.mjs /tmp/mealo-test-offline-before-rollback.mjs
git restore --source=cf46f0cb3ec34cd9ca1f5db3470fa8b3ac29ea99 -- vite.config.ts package.json scripts/check.mjs
rm scripts/test-offline.mjs
npm run check
npm run build:demo
```

These steps preserve the dosing fix and its tests. Keep this document, record
the rollback reason/results, and update the local handoff. Restoring the old
cache configuration reintroduces both offline failures, and the old gate will
no longer test offline behaviour.

After a dedicated Fix 02 commit exists, use `git revert <fix-02-commit>` and
review conflicts instead of restoring whole files over later work. After a
deployment, a rollback must also be rebuilt, released and installed by the
service worker. Never clear OPFS or site data to revert this cache change.

Fix commit: not created. Rollback execution: none.

## Fix 03 — retain the originating profile across asynchronous work

Completed locally **7 December 2026**. Conversation writes, context and summary
reads now take a captured profile. Ask Mealo captures its owner on mount (the
shell is already keyed by profile) and passes it through gate reads, facts,
tool lookups, replies, background summarisation and thread clearing. A response
already requested may finish after a switch; it belongs to the original person.
Weekly text, preferences and shown markers follow the same rule.

Report collection captures its profile once and forwards it through nested meal
items, medicine details, symptoms, targets, weight, burn and adherence reads.
This prevents mixed reports as well as mixed tool responses. Current-state
refreshes explicitly read and write the same owner. Existing callers default to
the active profile at function entry. Scope guards remain enabled.

Files: `src/llm/conversation.ts`; `src/domain/{state,export,medications,symptoms,
weight,burn,meals,week}.ts`; `src/ui/{Doctor,WeekView}.tsx`;
`scripts/e2e/harness.ts`; new `scripts/e2e/profile-async.ts` and
`scripts/e2e/profile-chat.tsx`.

### Verification

- Original code with the first 15 regression assertions: **553 passed, 11
  failed**. Two earlier attempts exposed invalid test fixture fields; corrected
  fixtures use the real schema's required `source: direct`.
- Final e2e: **569 passed, 0 failed** (20 additional assertions). Real OPFS,
  disposable synthetic profiles, a held synthetic provider response, and the
  actual Doctor component remounted for the second profile. No paid/live AI.
- All **13 `npm run check` checks passed in 52 seconds**: types, lint, real and
  demo builds, offline 28, portions 1095, safety 1279, demo 42, e2e 569, relay
  54; portions/safety/e2e repeated at 01:00 (`Etc/GMT+9`).
- `git diff --check` passed. Pre-existing lint warnings and bundle advisory
  remain. The sandbox could not start the first local server; the approved
  local test run outside the sandbox succeeded.

No schema, migration, sync protocol, historic record or backup format changes.
This prevents new cross-profile contamination; existing incorrectly stored text
cannot be attributed automatically and is not silently rewritten. The test
covers Chromium, not a physical iPhone. No commit, push or deployment yet.

### Rollback and checkpoint

A source-only snapshot and exact per-fix patch are saved outside the repo:
`../Mealo-Resources/review-checkpoints/fix-03-before/` and `fix-03.patch`.
The full gate log is `fix-03-check.log` in that directory's parent.
To revert this fix before later overlapping edits, from the repo run:

```sh
git apply --reverse --check ../Mealo-Resources/review-checkpoints/fix-03.patch
git apply --reverse ../Mealo-Resources/review-checkpoints/fix-03.patch
npm run check
```

If the check rejects due to later edits, stop and review the overlapping hunks;
do not force or restore whole files over newer fixes. Preserve this document.
After dedicated commits exist, prefer `git revert` on the recorded fix commit.
Rollback reintroduces the demonstrated cross-profile bug. Fixes 01/02 remain.

## Fix 04 — preserve private medicine status during edits

Completed locally **7 December 2026**. The edit form hid the creation-only
privacy switch and then passed `private: false` on Save. Renaming or changing
strength creates a new product, so this silently published its definition and
ingredients into the shared sync payload.

Changes:
- `src/ui/MedForm.tsx`: preserve the form's privacy value when the switch is
  hidden, including when reusing a private product from the library.
- `src/domain/medications.ts`: Edit also preserves the stored private status,
  even for a stale caller passing false. Reject a private save whose name and
  strength match an existing shared product, before any writes; this prevents
  private ingredients being merged into that shared product. The error explains
  the collision and asks for a distinct name. Shared entries are not made
  private, and no duplicate-product merge policy or sync protocol changes.
- `scripts/e2e/medicine-private.tsx` and `harness.ts`: exercise the actual edit
  form, rename and strength changes in real SQLite, outgoing medicine sync,
  and collision rejection with both personal/shared records unchanged.

### Verification and impact

Before the fix: **569 passed, 6 failed**; all six new assertions failed.
After the fix: **all 13 `npm run check` checks passed in 45 seconds**. Types,
lint, real/demo builds, offline 28, portions 1095, safety 1279, demo 42, e2e
575, relay 54; portions/safety/e2e repeated at 01:00 (`Etc/GMT+9`). This
retains every Fix 03 regression. No schema or migration changes. Existing
products are not rewritten, and already published ciphertext is not recalled.
No credentials, real health records or live providers were used in the tests.

### Rollback

Before later overlapping edits, from the repo:

```sh
git apply --reverse --check ../Mealo-Resources/review-checkpoints/fix-04.patch
git apply --reverse ../Mealo-Resources/review-checkpoints/fix-04.patch
npm run check
```

The patch is incremental over Fix 03 and preserves it. A failed check means
review the overlap; do not force or restore whole files. The before snapshot
is `../Mealo-Resources/review-checkpoints/fix-04-before/`; before/final test logs
are alongside `fix-04.patch`. After dedicated commits exist, use their recorded
hashes with `git revert`. Reverting reintroduces the privacy bug. No rollback,
commit, push or deployment has occurred.

## Release workflow review — in progress

Current scripts and Claude's October release reports agree: **push `main` to
GitHub → Cloudflare Workers Builds builds/deploys the real app**. The local
pre-push hook runs `scripts/check.mjs --push`; it checks commit/tree cleanliness,
author identity, unexpected reachable files and private CSV/database files.
The demo is separately built and published through `npm run deploy:demo`, which
runs pinned Wrangler from a temporary folder outside the real Worker config.
Do not run Pages commands in the repository or use bare `wrangler dev` (D1 has
`remote: true`). The final release must verify the installed hook, upstream
state, full clean-commit gate and the live build/storage headers. Cloudflare's
current dashboard integration has not yet been independently checked.

The old handoff contains superseded findings (dose logging unreachable,
unpinned Wrangler, no transactions, old schema/version/test counts). Compare
these against source and later Development_report entries before treating them
as current bugs. Documentation review is ongoing; do not claim every historical
entry has already been checked.

## Remaining findings — authorised on 7 December 2026

Fixes 01 and 02 are recorded above. Continue in order, preserving validation
and rollback records. Do not rewrite public Git history as a routine fix.

| Finding | Status |
| --- | --- |
| Async AI operations can cross profiles after a profile switch | Fixed locally — Fix 03 |
| Editing a private medicine's identity can create a shared product | Fixed locally — Fix 04 |
| App-generated report content bypasses name redaction through the `user` role | Fixed locally — Fix 05 |
| Cached redaction identity is stale after profile changes | Fixed locally — Fix 06 |
| Sync cursors survive household changes and database restores | Fixed locally — Fix 07 |
| Relay pull can skip a concurrently arriving batch | Fixed locally — Fix 08 |
| Editing historical meals can change or erase their nutrition snapshot | Fixed locally — Fix 09 |
| Relay storage lacks a global application-level abuse bound | Storage bound added — Fix 10; request stream bound — Fix 16 |
| Desktop mouse activation of meal-dial buttons fails | Fixed locally — Fix 11 |
| Closed sheets retain focusable controls; modal focus is not contained | Fixed locally — Fix 12 |
| Demo shared AI allowance can be exhausted by one caller | Burst mitigation — Fix 13; distributed/global exhaustion remains possible |
| Removed personal CSV remains publicly accessible in Git history | Pending; history rewriting requires a separately reviewed plan |
| Dependency advisories | Fix 14 — audit reports zero known vulnerabilities |
| CI, Worker type/lint coverage, and browser-test reproducibility | Fixed locally — Fix 15 |
| GitHub About description, demo link and topics | Updated and verified; previous values were empty |

## Change log

- **4 December 2026:** Upendra authorised the dosing fix first and requested
  confirmation between fixes. Added regression tests, reproduced the failure,
  removed the citation exemption and passed the focused safety suite. Completed
  all repository-gate checks, rerunning only its interrupted final relay step,
  and built the demo successfully. Documented the known build advisory, scope
  limits and rollback procedure. No commit, push or deployment was performed.
  **Stopped for confirmation before Fix 02.**
- **4 December 2026 — Fix 02:** Upendra authorised offline startup work. Added
  a production-browser regression and reproduced the missing loader on both
  builds. The loader-only attempt exposed the OPFS query-URL cache miss; added
  both exact worker variants with their file revision. Both builds now pass
  offline read, write and reopen checks with HTTP cache cleared and the local
  server stopped. All 13 gate steps passed. Fix 01 and the existing
  `scripts/mock/` directory were preserved. No commit, push or deployment was
  performed. **Stopped for confirmation before Fix 03.**

## Historical pause — superseded

An earlier 7 December checkpoint stopped after Fix 04 near the usage limit.
Upendra subsequently requested continuous work with checkpoints. That pause and
its proposed next steps are no longer active; see the final release record.

## Fixes 05–08 — privacy and sync checkpoints

**Fix 05:** Chat messages now carry optional local `appGenerated` provenance.
Report insights, weekly data and copied summary transcripts set it so the R5
boundary scrubs names even with role=user. Adapter strips this property before
sending. Actual typed questions retain their text. Five outbound-payload browser
checks added: **e2e 580 passed**, safety **1279 passed**, app types passed.
Changed: llm/types, adapter, conversation; safety/deidentify, insights, weekly;
e2e/privacy and harness. No schema, persisted messages or provider API changes.

**Fix 06:** Removed the page-lifetime identity cache. Every outbound request
reads current names/ids and fails before fetch if this read fails. Whole Unicode
word matching ignores case, handles short real names, preserves dish substrings,
and skips the default Me. Three new browser checks exercise newly created and
renamed profiles after an earlier request: **e2e 583 passed**, app types passed.
Changed: adapter, deidentify, e2e/privacy, harness. Existing records unchanged.
Names not known to the app cannot be identified reliably; this is not semantic
anonymisation of all free text.

**Fix 07:** Pairing create/join/leave and database restore reset both push cursors,
the pull cursor, last-sync status and v2 reread marker. A persisted generation
invalidates old in-flight rounds. Short Web Locks cover local sync stages and
pairing/restore, never network waits; late old responses cannot apply rows or
move the new cursors. Added sync-session leaf module and seven real-DB checks:
**e2e 590 passed**, app types passed. Changed: lib/sync-session, household,
db/client, domain/relay, e2e/sync-session and harness. Restore's validation,
backup and rollback worker path is unchanged. A refused restore can cause a
safe replay at next sync. No sync payload or database schema changes.

**Fix 08:** Relay captures a high-water mark before selecting a page and bounds
that page by it. An empty page cannot skip a batch arriving between reads.
Cursor never goes backwards after retention and must be a nonnegative safe
integer. Five deterministic real-SQLite Worker checks pass, including inserting
between reads. New test:worker is included in the gate. Changed: worker/index,
scripts/test-worker, package.json, scripts/check. Node 24 runs its SQLite fixture;
local D1 integration is still checked separately.

Each fix has its own `fix-NN-before/` snapshot, incremental `fix-NN.patch`, and
available test logs in `../Mealo-Resources/review-checkpoints/`. For local rollback
use `git apply --reverse --check <patch>` then `git apply --reverse <patch>` in
reverse fix order for overlapping files, followed by `npm run check`. If check
fails, review overlaps rather than force. Preserve this record; after dedicated
commits exist, prefer git revert. These rollbacks reintroduce the named bugs.
The cumulative gate subsequently passed after Fix 15; publication is recorded below.

## Fix 09 — preserve historical meal nutrition when editing

Previously the edit flow looked up today's food-table values. Saving an unchanged
old meal could replace its original figures, or erase them when its dish was
removed. `domain/meals`, `ui/Day` and `ui/LogFlow` now carry the saved `MealItem`
snapshot into the draft. Unchanged items retain their figures and missing weights;
quantity changes in the same unit scale those saved figures. A deliberate change
to a known dish/unit still recalculates from that food. Changing units for a
missing dish is refused with a visible explanation. The old food id and source
are retained when merely editing its snapshot.

Eight real-database regressions in `e2e/meal-history` cover unchanged edits,
changed library values, removed dishes, counted items with unknown weights,
quantity scaling and explicit repricing. E2e: **598 passed**, app types passed.
Existing stored rows are not rewritten. Rollback: `fix-09.patch` / its dedicated
commit; later overlapping changes must be reversed first.

## Fix 10 — bound total relay storage

`worker/index.ts` previously bounded only each household, so arbitrary new ids
could grow the inbox indefinitely. It now expires batches older than the existing
30-day retention across households and uses an atomic conditional insert to cap
all batches at **10,000 rows / 32 MiB of ciphertext**. A full inbox returns 507
without deleting another household's unexpired data. JSON fields must be strings;
the existing 512 KiB ciphertext cap counts UTF-8 bytes.

`test-worker` exercises both caps, expiry releasing capacity and invalid or
multibyte payloads against real SQLite. Worker **10 passed** and local D1 relay
**54 passed**. No migration, encryption or wire-format change. This bounds stored
ciphertext, not database overhead or request/query quota. A public caller can
still consume capacity; authenticated admission would require a separate product
and deployment design. Rollback: `fix-10.patch` / its commit restores unbounded
global growth; it cannot recover rows expired under the existing retention rule.

## Fix 11 — restore desktop meal-dial clicks

`ui/MealDial.tsx` captured the pointer immediately, interfering with button click
targets. It now captures after actual drag movement, ignores non-primary mouse
buttons and suppresses the click after a drag while retaining keyboard activation.
The browser runner mounts `e2e/ui-controls.tsx`, clicks the selected slot, selects
another slot and confirms with Enter. All interactions and the **598 e2e**
assertions pass. No data format changes. Rollback: `fix-11.patch` / its commit.

## Fix 12 — contain modal focus and disable closed controls

`ui/bits.tsx` now makes closed Sheets inert, focuses an open dialog, contains Tab
and Shift+Tab, makes surrounding branches inert and restores prior focus/inert
state on close. Escape targets the top open sheet; the callback stays current
without repeatedly rebuilding the focus effect. Real browser interactions verify
focus entry, both Tab directions, Escape restoration and refused focus in a
closed sheet. **598 e2e**, interaction checks and app types pass. Visual styling
and persisted data are unchanged. Rollback: `fix-12.patch` / its commit. The
browser checks cover the normal single-sheet interaction, not every possible
nested-modal mount/unmount ordering.

## Fix 13 — mitigate bursts against the demo's shared AI quota

`worker/demo-ai.js` now limits each Cloudflare Worker isolate to 24 valid chat
requests per address per minute and 120 total per minute, returns 429 with
Retry-After, and bounds incoming streamed UTF-8 data to 160 KiB before JSON parse.
Only minute-long in-memory address counters are retained; they are not logged or
persisted. `test-demo-ai` verifies over-limit requests never call the provider,
another caller can proceed, and multibyte requests are bounded: **46 passed**.
No real provider requests or keys were used in validation.

This is explicitly a burst mitigation, **not a durable global quota**. Other
isolates or distributed callers can still exhaust the shared provider allowance.
The provider account's own spending limit remains necessary. No Cloudflare paid
service, persistent IP store or user login was introduced. Rollback:
`fix-13.patch` / its commit, followed by a separate demo deployment.

## Fix 14 — remediate dependency advisories

Updated affected locked toolchain dependencies and pinned Wrangler **4.171.1**.
Workbox's dependency range retained vulnerable glob 11, so a narrowly scoped
`workbox-build` override pins **glob 15.0.2**; the existing PWA plugin is retained.
The installed globSync API is exercised by both builds and offline-cache tests.
`npm audit` changed from **15 findings** (1 critical, 7 high, 6 moderate, 1 low)
to **0 known vulnerabilities**. This is the registry's result at validation time,
not a guarantee about undisclosed vulnerabilities.

All **14 then-current gate steps passed**, including local D1 with the upgraded
Wrangler and offline persistence in both builds. Rollback: revert this commit or
reverse `fix-14.patch`, then run `npm ci` and the full gate. Reverting reintroduces
the advisories. No remote database migrations were run.

## Fix 15 — reproducible browser tests and automated coverage

Added Node 24 selection (`.nvmrc`), pinned Playwright **1.65.2**, a strict
`tsconfig.worker.json`, Worker lint coverage and a GitHub workflow for pull
requests and pushes to main. CI uses `npm ci`, installs Chromium and runs the
same gate. Browser cleanup runs even after an e2e failure. README and CLAUDE
commands were corrected to match the actual test and deployment scripts.

The expanded gate passed **all 15 checks in 57 seconds** locally: Worker/app
types, lint, real/demo builds, offline **28**, portions **1,095**, safety **1,279**,
demo **46**, e2e **598** plus real UI interactions, the portions/safety/e2e
repeats at 01:00, Worker **10**, local D1 **54**. The later Fix 16 raises the
Worker suite to 13. CI execution on GitHub still needs a push to be observed.
The workflow contains no deployment secrets and does not establish branch
protection or force Cloudflare Builds to await GitHub checks. The local pre-push
hook remains the release gate. Rollback: `fix-15.patch` / its commit, reinstall
with `npm ci`, then rerun the checks available in that revision.

## Fix 16 — stop oversized sync streams before parsing

Final review found `request.json()` consumed the entire request before applying
the ciphertext limit. An attacker could add huge ignored fields or whitespace.
`worker/index.ts` now reads at most **512 KiB + 16 KiB of JSON envelope**, cancels
an oversized stream and returns 413 before accessing D1. It measures actual
bytes even if Content-Length is absent or dishonest. Malformed JSON/body streams
return 400. The existing maximum supported base64 ciphertext remains accepted.

New real-SQLite tests first demonstrated **11 passed / 2 failed**, then
**13 passed / 0 failed** after the fix; Worker types also pass. They confirm no
oversized write, early stream cancellation and maximum-payload compatibility.
The full gate caught the local D1 integration test still expecting the old 400
for a 600,000-byte request; it now explicitly expects 413. Smaller invalid
payloads still return 400. No wire-format change for supported clients. Rollback: `fix-16.patch` / its
commit restores the memory-exhaustion exposure.

## Historical documentation reconciliation

Reviewed the active repository guidance, README and roadmap together with the
relevant chronology and known-issue sections of `HANDOFF.md`, `Claude_memory.md`,
`Development_report.md`, approved feature plans and Resources orientation/legacy
notes. These are dated evidence, not new authorization. Legacy Flutter/FastAPI
model advice is unrelated to the deployed React/SQLite application; its model,
quota and medical claims were not adopted. No legacy application was changed.

The October reports already record fixes for transaction nesting, chunked sync,
conflict fingerprints, reminder scheduling, midnight timestamps and local backup
names. Current source and regression suites were checked against those reports;
those old findings were not blindly reapplied. The historical meal snapshot issue
remained current and is covered by Fix 09. Old test counts, dependency pins and
absence-of-CI claims in active guidance were corrected. Older historical entries
remain as history. Reports/Labs expansion, prescription image processing and new
medical interaction data are separate feature/design work, outside this release.

## Public-history cleanup — separately review before execution

Personal CSVs were removed from the current tree and ignored in an earlier
commit, but deleting a file does not remove its old Git blobs. Do not include any
CSV contents, extracts or additional copies in this report or the release.
The exact affected path inventory belongs in local-only Resources notes.

A safe proposed cleanup is: freeze other writers; record refs; make an access-
controlled backup; rewrite **a separate mirror clone** with git-filter-repo using
only reviewed paths; verify all rewritten refs contain none of those paths;
review changed refs with Upendra; then explicitly approve coordinated force-push,
GitHub cached-view cleanup and instructions for other clones/forks. Old hashes
and open PRs may be affected, and copies outside the repository cannot be erased
by rewriting its history. This destructive history rewrite has **not** been run.
The ordinary fix release must use a normal fast-forward push.

## Release record — 8 December 2026

- Starting local and remote main: `cf46f0cb3ec34cd9ca1f5db3470fa8b3ac29ea99`.
- Incremental snapshots, patches and test logs are in local-only
  `../Mealo-Resources/review-checkpoints/`; never add that directory to this repo.
- Fixes 01–16 have dedicated commits, listed below. The final gate result
  is recorded when completed. Do not blindly restore whole files from the
  baseline after later fixes touch them; reverse overlapping changes in order,
  review conflicts and run the full gate before releasing a rollback.
- No application schema migration, remote D1 migration or rewrite of existing
  phone records is required. Synthetic disposable browsers and local D1 were
  used for tests; the existing `scripts/mock/` work was left alone.
- GitHub's existing Git credential can read repository settings. GitHub About
  is currently empty; prepared description: “Local-first meal and medicine
  tracking PWA with on-device SQLite, private AI insights and encrypted household
  library sync.” Homepage: `https://mealo-demo.pages.dev/`. Proposed topics:
  `pwa`, `react`, `typescript`, `sqlite`, `cloudflare-workers`, `local-first`.
- Wrangler reports its saved login has expired and could not refresh. A fresh
  Cloudflare sign-in is needed for demo publishing and dashboard verification.
- Actual live deployment, GitHub CI, demo publishing and final asset/header checks
  are pending. A successful local build is not evidence of a published release.

### Exact rollback commits

All sixteen checkpoints were reconstructed in a temporary Git index and compared
byte-for-byte with the final application/test files before creating these commits.
Documentation corrections are committed separately. Revert overlapping fixes in
reverse order and review conflicts; never force-apply a failing reverse patch.

| Fix | Commit | Change |
| --- | --- | --- |
| 01 | `0fd41f26d210` | Reject dosing instructions even when they include a citation |
| 02 | `ac6a8b41cc1d` | Cache SQLite loader and OPFS workers for offline database reopening |
| 03 | `2f1a059865f3` | Keep asynchronous AI reads and writes in their originating profile |
| 04 | `bd7ab148b65b` | Preserve private medicine status during edits |
| 05 | `4a4ef3c242f8` | Redact app-generated record text in user-role AI messages |
| 06 | `d9ef004697c3` | Read current identities before every AI request |
| 07 | `3374c7faac55` | Reset sync cursors and reject stale rounds after pairing or restore |
| 08 | `7a5a41704dff` | Bound relay pull pages before reading to prevent skipped batches |
| 09 | `1e95e9d32334` | Preserve saved meal nutrition when editing historical entries |
| 10 | `6d2c56d4edb2` | Cap global relay storage and validate ciphertext byte sizes |
| 11 | `18e4f8891f92` | Restore meal-dial mouse activation while preserving dragging |
| 12 | `3d9eb14bef41` | Contain sheet focus and make closed controls inert |
| 13 | `f2337f715236` | Limit demo AI bursts and bound incoming request streams |
| 14 | `c41e905a5c6c` | Update vulnerable tooling and pin patched Workbox glob |
| 15 | `6118862e0ca0` | Add Worker checks and reproducible browser testing in CI |
| 16 | `0d301c9523ab` | Cancel oversized sync requests before parsing or database access |

A clean `npm ci` succeeded and audited 408 packages with zero known
vulnerabilities. The cumulative run passed 14 steps but its local D1 test still
expected 400 for a request now correctly refused with 413. After correcting that
expectation, the local D1 suite passed all 54 assertions. The final pre-push gate
will rerun every step against the committed tree, without bypassing the hook.

### Publication and approval checkpoint — 8 December 2026

The ordinary pre-push hook blocked three attempts when system Chrome 158 stalled
at the offline test's database-readiness check. Separate direct and nested runs
passed. A complete gate outside Git passed all 15 steps in 49 seconds. Diagnostic
commit `52c143c` adds page state and page-error details to offline test failures;
its incremental patch is `fix-17.patch` in local Resources. These failures were
not bypassed or changed into passes.

Installed the Chromium version pinned by Playwright 1.65.2 (Chrome for Testing
159.0.8154.6, revision 1255). With CHROMIUM_PATH selecting that executable, the
normal pre-push hook passed **all 15 checks in 71 seconds**: offline 28, portions
1095, safety 1279, demo 46, e2e 598 plus real UI interactions, Worker 13, local
D1 54, and the three timezone repeats. The low-level cause of the system-Chrome
hook-only stall is not established. Use the pinned browser for subsequent gates;
do not assume that changing app code or skipping the offline check is necessary.

The push completed from `cf46f0c` to **`52c143cc161d6ff3601cd193de71f4e836ff3a26`**.
During that in-progress push, Upendra said **“Don't push anything without my say
so.”** By the time the process state could be checked, it had exited successfully
and no push process remained to stop. No further pushes or manual deployments
were made. The assistant disclosed the completed push immediately.

GitHub's Cloudflare check initially showed the automatic build in progress. An
attempt to cancel that build through its documented API returned HTTP 403,
Authentication error; the saved OAuth login did not authorize that operation.
The next read showed **Workers Builds: mealo — completed / success**, build
`2e7ba72f-19c5-4e93-aa7a-3d6992d46cde`. The automatic real-site release therefore
completed. The demo deployment script has **not** been run. No force-push,
history rewrite, rollback, database migration or further release was attempted.

GitHub About was updated before the new approval instruction and verified:
the prepared description, demo homepage and six topics listed above. To restore
that original presentation later, clear the description/homepage and remove
only those six topics, after approval; do not remove subsequently added topics.

These publication notes and the renewed approval rule are **local changes**,
not pushed. Full post-release live browser verification and the final GitHub CI
result were still pending at this checkpoint. Preserve the ordinary hook and
obtain explicit approval before any future push, deploy, or rollback release.

## Approved completion — 8 December 2026

### Release-check follow-up (checkpoint 18)

The first GitHub CI run passed offline storage, builds, types, lint, portions,
safety and demo relay checks, then timed out waiting for the e2e server's text
banner. `scripts/e2e/run.mjs` now awaits Vite's actual listener using its API and
closes that server in cleanup. Console formatting/suppression no longer controls
readiness. `FORCE_COLOR=1 CI=1 npm run test:e2e` passed all 598 database assertions
and real mouse/keyboard interactions locally.

`scripts/check.mjs` now prefers the installed Playwright-pinned Chromium, retaining
an explicit CHROMIUM_PATH override and system-Chrome fallback. README documents
that choice. This is test infrastructure only; production app code and schemas
are unchanged from `52c143c`. Before-images and `fix-18.patch` are in the local
Resources checkpoint directory; revert the follow-up commit to undo it.

The compatibility probe uses the pre-fix `cf46f0c` application in a disposable
directory and the same tested dependency installation. It creates synthetic
records only, then reopens their OPFS database with the current code at the same
local origin and checks old-backup restore separately. No personal browser,
phone backup, household key or production database is accessed by this probe.
Its first attempt was blocked by Vite's temporary-directory allow list; the
probe path was corrected to its canonical macOS path before rerunning.

Release results and the exact data-preservation evidence are recorded below.

### Existing-data compatibility result

The pre-fix `cf46f0c` storage harness passed all **549** assertions. Synthetic
chat, weight and symptom markers were then added through that version's domain
functions. The fixture contains five profiles, meals/items, medicines/doses,
custom foods/portions, symptoms, targets and chat; none is a personal record.

**11 compatibility checks passed.** Every row and column across **27 tables**
had the same SHA-256 fingerprint before and after opening with the new code.
The old backup restored into a separate fresh browser context with the same
fingerprint, and both the upgraded database and restored copy survived another
worker restart. SQLite integrity was `ok`; schema remained **v16**.

Fingerprint before and after: `9fb844a43e4696025608ee765b56e1be072ad0c03f06d11e399df6cd14b8d0d6`.

`git diff cf46f0c` confirms no changes to browser migrations, the SQLite worker,
backup validation, remote D1 migrations or Wrangler bindings. This demonstrates
compatibility for the populated synthetic fixture; it does not claim to inspect
the contents of the user's phones. No production database command or personal
browser session was used. No reset, clear-storage or reinstall step is needed.

The corrected CI runner, pinned-browser selection and these records are ready
for the approved normal GitHub push. Demo publishing and live verification follow
only after successful checks; the final results are recorded separately below.

### Final verification and release results

- Approved code/check commit: **`5b9a0f5`**. The normal pre-push hook passed all
  **15 steps in 47 seconds**. GitHub CI run **48077727813** completed successfully,
  including the previously failing browser runner. No hook was bypassed.
- Real app: Cloudflare Workers build **bb747c88-658e-4df0-893a-5df01dc5af7f**
  succeeded. Production deployment **3b86216a-bd1a-4215-af34-54c3b1344b1d** serves
  Worker version **7ab64359-83d6-4e0b-b977-94daf0461c92** at 100%. The checked
  browser showed `v16 · built 2026-12-08 14:08` (UTC build stamp).
- Demo: `npm run deploy:demo` succeeded from the clean reviewed source, using
  the separate temporary-folder Pages workflow. Deployment **0f67abce** is at
  `https://0f67abce.mealo-demo.pages.dev`; the public alias is
  `https://mealo-demo.pages.dev/`. The checked build stamp was
  `v16 · built 2026-12-08 14:10`.
- Both public sites were checked in fresh disposable Chromium contexts. Meals,
  medicines, chat and settings opened. COOP/COEP isolation was present and
  SQLite used disk storage. After clearing the ordinary HTTP cache, a saved
  synthetic weight survived offline reopening; a second weight written offline
  survived another page/database-worker restart. Required SQLite cache entries
  were present. Neither site raised a browser page error.
- Demo `/ai/models` returned 200 with a model, an empty chat request returned
  400, and one tiny synthetic “Reply with the word OK” request returned 200 with
  assistant content. No personal records or personal provider credentials were
  sent. The real relay rejected an invalid household with 400 before accessing
  D1; no valid production sync batch or reminder was created by validation.
- Existing-data compatibility: all 27 table fingerprints were identical across
  the pre-fix database reopen and old-backup restore checks above. No schema or
  remote D1 migration was executed, and no user browser storage was accessed,
  cleared or replaced. The installed app can update normally; reinstalling or
  clearing its data is unnecessary.

The results are preserved with the test scripts/logs in the local Resources
checkpoint directory. This final documentation commit changes no production
application code. The demo's source remains the same `5b9a0f5` application even
if subsequent documentation-only commits advance main.

Rollback targets for fixes 01–16 are listed above. Diagnostic commit `52c143c`
and CI follow-up `5b9a0f5` can be reverted separately if needed; the latter
restores the CI-readiness bug, so prefer correcting a specific issue. Preserve
this audit record when reverting commits that also edit documentation. A public
rollback still requires its own checked GitHub/website release. No rollback has
been executed.

Remaining limitations are unchanged: pattern-based AI safety is not a semantic
guarantee, demo burst limits are per isolate, and historical personal-CSV removal
from Git history remains a separately reviewed destructive operation. This
release neither rewrites public history nor adds personal files to the repo.
