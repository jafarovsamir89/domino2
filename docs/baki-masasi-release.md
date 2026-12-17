# Bakı masası: test branch

Branch: `feature/baki-masasi`, based on `release/play-prep` at `e56d80d275bbef929251203dc1d463da4fe574a0`. No merge, server deployment, signing, or Play Console upload is part of this branch.

## Play it

On desktop: `node e2e/static-server.cjs` and open `http://127.0.0.1:4173`. For isolated QA use the automated guest suite below: it substitutes a local unavailable API and rejects external origins. Do not use real accounts or production tables for QA.

On the landing screen choose **Telefon** or **101** and **Botla oyna**. Quick practice is a two-player bot game using the existing rules, board, scoring and result flow, without account, stakes or result reporting. If a saved online seat or an in-progress game needs recovery, the landing screen keeps the resume path rather than silently overwriting it. Account/online features remain separate.

## Changed

- AZ-first copy with AZ/RU/EN labels, practice above sign-in, full-width mobile layout, dark blue felt/ivory tiles, visible turn and keyboard focus. Theme lives in `css/baku.css`; the existing game and all modes keep their shared engine.
- Both renderers support native button activation of the exact legal end. Playable tiles can be focused and activated with Enter/Space. Konva's heavy always-on glow is replaced by a mint outline and arrows. Physical Android and TalkBack still need their own pass.
- Reconnection coalesces duplicate handshakes, drops late events from the old room, honors leaving, and blocks moves until state matches the active room/seat. This is client behavior, not a change to server match/settlement rules.
- Browser entry and Capacitor mirror are updated together. Test screenshot paths are portable and in the ignored QA directory.

## Reproduce

```sh
npm ci
npm --prefix server ci
npm test
npx playwright install chromium
npm run test:e2e -- e2e/guest-practice.spec.mjs
```

For an already installed Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. For an Android debug build, verify `npm run check:web-mirror`, provision JDK and SDK 36, then run `npx cap sync android` and Gradle `:app:assembleDebug`. A debug APK is not a Play update and may not install over a differently signed build; do not uninstall the existing app just to test. A real release needs the normal owner signing and isolated staging checks.

## Before public release

1. Two staging Android clients: open invitations, real seats, rejoin after 5/15/30 seconds, process death, expired room, and simultaneous rematch. Verify no duplicate movement or settlement.
2. Physical budget Android and TalkBack: long four-lane board, focus order, orientation, reduced motion, FPS baseline comparison and visible score.
3. Future product scope: end-to-end visual score explanation, link-to-seat after an install, full voice moderation, store asset refresh and invitation conversion telemetry. Existing online lobby, rating, monetization and gifts are not new implementations in this branch. No real-money stakes/cash-out.
4. Follow the [QA matrix](qa-baki-masasi.md) and recheck actual AZ install track and server SHA before publication.

## Cloud verification

- Server: 207 passing tests (including six reconnect cases); API: 127 passing. Android web mirror: 10 matching files.
- Focused Chromium: seven guest tests passed after the offline-cache changes, including Telefon and 101 with unavailable API, first legal move, three viewport sizes and a fully offline reload after the first load. A separate Konva target-size regression check passed.
- The older comprehensive browser suite was not all green in this environment. Several failures reproduce on the base checkout (including the old Konva rect comparison and missing open-room UI selectors); authentication, invites, bonus and whole live match flows are not signed off. Do not promote this commit directly to production.
