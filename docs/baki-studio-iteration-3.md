# Bakı Studio Beta 3: pace, rendering and audio

Baseline: `4eb6890873816a5bf04ad9f3972b6cc616cac189`. Changes belong on `feature/baki-masasi`. No production rollout.

## What changed

- **Guest practice pace.** The first human opening becomes available after 740 ms of staged prompts (previously 2,700 ms). With a bot opener the staged delay is 1,200 ms (previously 4,200 ms). A regular offline bot turn uses 410 ms to think and 250 ms to announce the move, instead of 1,500 + 800 ms. These are timers, not total user-visible latency; visual travel, resolution and draws add time. Server turn deadlines and game rules are unchanged.
- **Board.** Resolved tile fills, dividers and pips are reused until their appearance changes. Each position and anchor still updates so board growth, orientation and hit targets track the layout. Cross unlock, tile-value changes and theme changes invalidate their appearance. The practice score cue uses opacity and a short transform; reduced motion has no transform animation.
- **Audio.** Local synthesis replaces the bundled MP3 playlist. Six quiet event cues cover play, draw, pass, score, round win and gosha. A roughly 24-second original instrumental loop is opt-in; Effects and Music have independent saved switches and volume sliders. The mixer pauses when the tab goes to the background and lowers game audio when voice chat is joined without changing microphone or remote voice volume.
- **Offline.** New versioned assets are precached and mirrored to the Android web bundle. The three unused MP3 tracks accounted for 7,632,141 source bytes per copy; development history retains them.

## Reproducing the checks

- `npm test` for model/server/API, audio fixtures, syntax and mirror parity.
- `npm run test:e2e -- --workers=1` for the web entry point, guest/touch, keyboard, audio settings and renderer regressions.
- `DOMINO_PERF=1 DOMINO_PERF_LABEL=beta3 npm run test:e2e -- e2e/guest-perf.spec.mjs --workers=1` for the opt-in comparison with Beta 2. This uses desktop Chromium, Android viewport/touch emulation and a separate CPU-throttled profile. Frame samples are not Android WebView FPS and touch timings start inside the browser event handler. 


## Chromium comparison

Chromium 158 Pixel 7 emulation; medians of three guest Telefon touch trials per build and profile. Builds were served on separate loopback ports. No production calls.

| Profile | First turn ready, Beta 2 → Beta 3 | Touch → next human turn | Touch → board acknowledgement | Full-turn rAF p95 |
| --- | ---: | ---: | ---: | ---: |
| Standard | 3,369 → 1,313 ms | 2,654 → 1,016 ms | 20 → 17 ms | 16.8 → 16.8 ms |
| CPU throttled ×4 | 5,584 → 2,175 ms | 2,779 → 1,192 ms | 47 → 95 ms | 16.8 → 33.4 ms |

The shorter time between turns comes mostly from cutting staged waits. CPU-throttled response did **not** improve in this run. The sample windows are unequal (the old build spent longer idle), and opening positions varied, so full-turn rAF percentiles are not a controlled GPU-throughput comparison. A separate Konva regression test checks that adding a new tile does not rewrite the established tile's appearance but that values, cross status and theme still refresh it. Keep a fixed-window trace and physical Android profiling as the next performance gate.

## Device release gates

Run two physical Android phones (one budget device) for a 20-minute match with long chains, background/restore, voice plus music, low-volume speaker and headphones. Record frame-time spikes and check readable cue timing and touch targets. Verify that multiple playable ends are unambiguous with keyboard and screen reader at 320dp. Validate voice concurrently on a non-production match before any rollout.
