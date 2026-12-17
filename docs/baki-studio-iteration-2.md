# Bakı Studio, iteration 2

Scope: the separate `feature/baki-masasi` branch. No merge into main, production deployment, Play listing change, or production audio/account test.

## Two play-test loops

1. **Play and compare.** Started guest Telefon and 101 on small mobile viewports and reviewed the first screen, pause/settings, table, scoring and game-over. The Google Play research already showed that local competitors provide fast play, invites and voice: merely duplicating those features would not distinguish this game. The useful targets are faster access, a readable board, explainable rules, and a trustworthy mic state.
2. **Fix and replay.** Tested guest start before auth, an actual legal touch move, validated settings and the rules dialog in multiple languages, a controlled bot-win fixture and real Replay, a warmed offline run, an invitation preview, and voice with a fake mic. Rechecked known regressions against the current project rather than dropping meaningful assertions or assuming stale selectors were product bugs.

| Direction | Change or outcome | What remains |
|---|---|---|
| Typography | Inter is bundled locally with its OFL license and Latin, Latin Extended and Cyrillic subsets. No Google Fonts CSS is required at startup. | Recheck glyphs and default font scaling on a physical Android. |
| Menu, settings and layout | Guest play stays first; compact hero, clearer pause/resume/quit, 48px key controls and a compact difficulty picker. | Device-specific safe areas, landscape and long online states. |
| Table/background/shadows | Simplified stage card and kept ornament at the edge. Fixed the offset of Konva's invisible tile anchor and applied the backing canvas DPR cap. | Redmi frame time and actual TalkBack; do not infer FPS gains from CSS. |
| Rules and difficulty | Localized offline guide for each mode; saved difficulty settings; clear AI hand-memory when the known cards can change. | A paced practice-only tutorial for spinner branches and 101 pending score. |
| Score and replay | End totals reflect the engine, Bazaar shows tile count, bot wins are not attributed to player 0. Scores and round wins have distinct accessible labels. | Check long-team-table score layout and explanations for any special awards. |
| Invite | Android shares a usable public HTTPS address, not its private WebView localhost; preview shows code and never auto-joins. | Live matching server must deploy the new web behavior separately; native App Links and real two-device joining untested. |
| Voice | Explicit opt-in joins mic muted. Hold-to-talk releases on pointer loss, focus loss, backgrounding and reset. | Verify physical permission prompts, two-way audio, Bluetooth and moderation. |
| Chat | Confirmed server-side deletion is reflected in the inbox and local thread cache; older in-flight responses are ignored. | Real two-account staging passes, including a new incoming post after deletion. |
| Localization and access | AZ/RU/EN, rule focus return and 320px/200% font treatment are tested in browser. | Complete audit of settings and app-wide TalkBack support. |
| Release regression | Restored meaningful fixtures for the older profile/invites/lobby/bonus cases. Keep legacy snapshots out of repository writes. | No promotion before staged physical Android and online checks. |

## Repeat on the next pass

Run `npm ci`, `npm --prefix server ci`, `npm test`, and `npm run test:e2e` against local fixtures. For already installed Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. On the same two physical Android phones and build: play Telefon and 101, invite to a real private staging room, drop one connection for 5/15/30 seconds, return, talk while held, leave and rematch. Record actual resumption, seats, audio directions, p95 frame times and no lost or double settlement before approving a release. No real-money features are proposed.
