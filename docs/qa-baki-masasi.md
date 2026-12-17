# QA gate: Bakı masası
Run `npm ci`, `npx playwright install chromium`, `npm test`, and `npm run test:e2e -- e2e/guest-practice.spec.mjs`. The guest lane overrides game/API origins to the local server and blocks other origins, then makes the fake API unavailable. Account, economy, and actual network play should also be checked separately against an isolated staging stack, never the production service. Keep screenshots and traces under Playwright's test output directory; never put account credentials, room codes, or player data in shared screenshots.

| Gate | Scenario | Pass condition |
| --- | --- | --- |
| Guest entry | Clean storage, backend unavailable, Telefon then 101 at 320×568, 390×844 and 412×915. | Start without login, readable controls and no horizontal page overflow, real local engine mounted, no economy/presence/settlement actions. |
| Android touch smoke | Playwright Chromium with the Pixel 7 device profile. Tap a legal tile, drive a terminal match fixture into the actual result screen, then tap Replay. | Tile transfers once, Replay creates a new offline session with nonempty hands, and the practice route makes no economy, presence, or result-write request. This does not install or run the APK. |
| First legal move | Start from sorted/tagged fixture; make the first legal move using a visible tile. If two legal ends are available, choose the marked end. | Exactly one played tile; hand and board remain in sync; ambiguous placement requires an explicit choice. Do not validate by calling the internal move function. |
| Telefon | Opening double, eligible side branches, divisible and indivisible sums, non-scoring legal move, target crossing. | Legal branches, displayed sum, post-deal scores, and result agree with separately approved rules. |
| 101 | Required opening double, tests on either side of the opening threshold, blocked hand/round, 2v2 standings. | Server and local engine agree; never silently apply Telefon rules to a 101 table. |
| Reconnect | Two real staging clients; disable network 5/15/30 s, background/resume and relaunch, same and expired grace window. | Correct player seat/hand/timer; no doubled move, result or reward; expired grace has visible recovery path. |
| Invitation | Two staging clients; valid link, stale/closed room, full table, no app installed. | Link previews the correct mode then offers the correct table or code; failure never claims a reserved seat. |
| Rematch | Both win and loss, 2 and 4 players, offline and staging network. | New match ID with original mode; no leftover hand, pending action, stale ranking/reward or forced ad. |
| Android acceptance | At least one agreed Redmi and a midrange Android; TalkBack, reduced motion, long chain, larger system font and replay of the same game. | Clear active player/score; legal ends identified without color alone; touch targets readable and reachable; measure frame intervals against baseline, not desktop emulation. |

Measurements are targets, not observed product telemetry. A passing simulated browser test does not establish accessibility, Android APK delivery, production server rollout, or marketplace availability.
