# Overlap final debugging and responsiveness pass

All changes are uncommitted. No dependencies, schema migrations, credentials, or deployment settings were added or changed. Existing colors, fonts, and Venn artwork are retained.

## Verification

- `cd backend && uv run pytest`: **120 passed** (101 original tests plus 19 regressions).
- `cd backend && uv run black --check .`: **passed**, 51 files unchanged.
- `cd frontend && npx tsc --noEmit`: **passed**.
- `cd frontend && npm run lint`: **passed**.
- `cd frontend && npx prettier --check src`: **passed**.
- `cd frontend && node --test tests/*.test.mjs`: **11 passed**. Uses Node's test runner and the existing TypeScript dependency.
- `git diff --check`: **passed**.

**Verification limits:** The browser tool returned “The browser access host is unavailable.” Consequently, real-user browser flows, screenshots at **320 / 375 / 390 / 768 / 1024 / 1440 px**, DevTools console/hydration/key-warning inspection, clipboard behavior, and physical mobile keyboard/reduced-motion checks could not be completed. Responsive findings below come from source/CSS review, not rendered measurements. API flows and WebSocket delivery were exercised through FastAPI's test client; client restart/gap recovery was exercised using deterministic sockets and timers. The simulator was not run through a browser.

The extra `npm run build` check is **blocked by the environment**: its first attempt could not fetch Google Fonts; permission-enabled retries reached Turbopack's CSS worker but failed binding its local communication port with `Operation not permitted`. This is not a successful production-build verification. No build configuration was changed to conceal it.

## Bugs fixed

| Reproduction / trigger | Cause | Fix |
| --- | --- | --- |
| Log in with a crafted `?next=/\\external-host` or a slash/control-character variant. | The old string-prefix check missed URL normalization into an external origin. | Parse the destination as a URL and require the same origin; retain legitimate invite/query/hash destinations. |
| Disconnect/restart the backend while a board snapshot is pending, or fail the snapshot request while the socket connects. | Old HTTP replies could win; failed requests had no recovery; buffered gaps could still report Live. | One snapshot per connection, cancellation, generation checks, bounded buffering, request timeout, retries, and ordered gap replay. Live is shown only after synchronization. |
| Update a repo's file list while a dashboard is disconnected. | Reconnection refreshed cards but not the repository map. | Invalidate and refetch file lists on each successful resync. |
| Connect/disconnect a repo in Settings, then use the header/board or another open dashboard. | Repository metadata loaded only once and mutations emitted no invalidation. | Publish `repos.updated`; refresh metadata and the board together, validating the selected repo. |
| Switch organizations, repositories, or branch-filtered boards while requests are pending. | Component state and late requests retained the previous scope. | Remount state by org/repo, abort stale history requests, and reset board selection/branch filters by repo. |
| Open Sessions for an org with no repositories, or fail its history request. | A permanent skeleton or a misleading empty state hid the actual condition. | Empty no-repo state plus visible request errors and retry. |
| Navigate between session/turn deep links, or press arrow keys while typing in Venn. | Replay initialized selection only once, accepted stale requests, and ignored only input elements in its global key handler. | Key replay by session/turn URL, abort old requests, expose load failures/retry, and ignore editable/dialog keyboard events. |
| Open a flag link for another selected repo or a closed flag. | Selection searched only the current repo's open flags and silently chose another flag. | Add a membership-scoped individual-flag lookup, select the correct repo/tab, and include directly linked closed flags outside the seven-day list window. Invalid links show errors. |
| Keep the Closed tab open during flag changes or switch repos while it loads. | Refresh depended on a list of open IDs; prior-repo results could remain visible. | Track flag updates/resyncs explicitly, scope fetched results by repo, reject late responses, and expose errors/retry. |
| Ask Venn about a flag during another request; follow a session/flag reference; switch repo; start New chat after a failure. | Requests and chat state were not tied to context, links left the modal open, and reset left draft text behind. | Cancel superseded requests, reset chat by org/repo, close on reference navigation, clear the draft on New chat, and guard duplicate sends. |
| Send a follow-up after a board summary exceeding 8,000 characters. | The displayed answer was resent verbatim despite the backend's per-history-message limit. | Bound transmitted history to 20 messages of 8,000 characters while preserving complete displayed answers. |
| Log out from an org and return to the persistent outer navbar. | Client navigation retained its previous user state; logout failures were uncaught. | Clear shared navbar authentication state and cancel stale user lookups before navigation; display failures through a toast. |
| Two sessions first edit the same file concurrently. | Each transaction could miss the other's uncommitted edit; uniqueness constraints alone did not help detection. | Serialize the short ingest transaction per repo with a row lock; different repos remain independent. A two-transaction regression verifies blocking and detection. |
| A prompt without `prompt_id` follows a lost Stop; Bash reports duplicate/long changed paths. | Prompt lookup reused the open turn; changed-file deduplication used untruncated inputs. | Always open a new unidentified prompt turn and deduplicate paths in their stored representation. |
| Send malformed optional tool input or overlong/wrong-type hook identifiers/branch metadata. | Adapter assumptions and database length constraints caused uncaught failures. | Defensively extract optional tool fields and reject invalid identifiers/lengths with 422. |
| A pre-tool push arrives, or an old post-tool push is retried after a new flag appears. | Push lifecycle processing ran on pre-tool events and duplicate stored events. | Apply push transitions only to newly stored post-tool events. The documented failed-push limitation remains. |
| A flag gains files, closes, or disappears while its analyst call is pending. | An obsolete verdict could overwrite newer details. | Lock briefly when saving and compare the original flag version; discard obsolete results. Release each lock before another analyst call. Serialize lifecycle updates as well. |
| Two tabs accept the same invitation simultaneously. | Check-then-insert raced against membership uniqueness. | Use an idempotent membership insert that preserves existing roles. |
| Read the repository disconnect confirmation. | It promised preserved history, but the existing database cascades delete sessions, turns, and flags. | Correct the confirmation to describe the existing destructive behavior; disable mutation triggers while busy. |

Organization-boundary regressions additionally verify that membership in two organizations does not permit mixing one org's URL with another org's session, repo, flag, or token ID. Member/admin restrictions and expired/signed-out invite behavior are covered. No cross-org read leak was found in the reviewed routes.

## Responsive and accessibility corrections

These are source-verified fixes; the indicated widths still require a rendered smoke test.

| Page / intended widths | Problem | Change |
| --- | --- | --- |
| Ask Venn; 320, 375, 390 | Generic full-width classes lost to the sheet's side-specific 75% width rule. Small send/close targets, keyboard overlap, focus stealing after replies, and IME Enter handling also needed attention. | Match the side-specific width selector; follow the visual viewport; preserve keyboard focus; allow composition Enter; add a named mobile trigger, safe-area padding, and phone-sized controls/input text. |
| Org header; 768, 1024 | Desktop navigation and repo/status/account controls competed for a single row. | Keep navigation in its existing second-row layout through tablet widths, with matching sticky-sidebar and scroll offsets. At 1440 the desktop row remains. |
| Sessions; 768 | Fixed desktop table columns left very little width for session goals. | Keep the compact row layout until 1024. |
| Team board/map; 320–1024 | Repo/branch toolbar could squeeze its contents; at 1024 the sidebar left too little room for two map columns. Deep folder indentation consumed available space. | Wrap the toolbar, use one map column beside the tablet sidebar, cap tree indentation, and expose full paths in titles. |
| Flags; 320, 375, 390, 768 | Selecting a row above the details left the result below the viewport. | Scroll selected details below the sticky header on stacked layouts; retain the existing bounded list. |
| Replay; 320, 375, 390 | Fixed loading skeleton, long directory labels, deep nesting, and many badges could overflow or squeeze filenames. | Bound skeleton width and indentation, wrap header/badges, and truncate directory labels with full-path titles. |
| All pages/dialogs; 320–1440 | Long unbroken names/paths could overflow; small phones had compact desktop button sizes, and dialogs lacked viewport-height bounds. | Wrap long text, constrain menus/dialogs, enlarge phone button/menu targets to at least 40px, and use 16px mobile input text to avoid focus zoom. Long outer-navbar names truncate with titles. |
| All animated pages; all widths | Reduced motion was implemented for Venn blinking/drifting but not consistently for UI motion, CSS pulses, or scripted scrolling. | Add Motion's user-preference policy, suppress CSS animation/transition repetition, disable smooth scripted scrolling when requested, and suppress Venn hover scale/repeated drift under reduced motion. |

## Performance and remaining demo risks

Live cards previously hydrated every historical turn before taking five in Python. SQL now loads only the requested recent turns and counts history separately. A 120-turn regression verifies **5 loaded Turn objects**, the correct total of **120**, and **all 120 turns** in replay. This is a verified reduction in ORM work, not a measured end-user latency claim.

- The real browser/mobile/console matrix and a production build remain unverified for the environment reasons above. Run those before the demo.
- Per-repo transaction serialization trades some same-repo write concurrency for correct overlap detection. No AI call runs while holding that repo lock; production load was not benchmarked.
- Live Anthropic behavior was not exercised or charged; mock behavior and fake-provider regressions were tested.
- The documented limitations remain: pushes outside agent sessions are not detected, failed pushes count as landed, overlap is per file, and short simulator sessions close flags quickly.

Suggested commit message:

```text
fix: harden Overlap live updates, scope handling, and responsive layouts

- recover board snapshots across disconnects and repository changes
- prevent ingest, invite, and analyst races; validate hook metadata
- fix session/flag deep links, Venn follow-ups, and login redirects
- improve mobile controls, dialogs, keyboard handling, and reduced motion
- bound live-card turn queries and add regression coverage
```
