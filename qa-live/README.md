# Loopback multiplayer acceptance

Run after installing repository and server dependencies, with Node.js 22 or later:

    node qa-live/online-sdk.mjs classic101 telefon

This launches the actual Colyseus game service from the working tree on a loopback-only ephemeral HTTP/WebSocket port. The scripts use temporary identities signed with a newly generated, isolated secret. The match API in this mode is a loopback acknowledgement fixture, not verification of database writes.

For a separately running isolated game and real Nest/Postgres test stack, supply `DOMINO_LOOPBACK_GAME`, `DOMINO_LOOPBACK_API` (includes /api), `DOMINO_LOOPBACK_WEB`, and the two disposable session tokens in `DOMINO_SESSION_A` and `DOMINO_SESSION_B`. All origins must be on 127.0.0.1. This mode obtains genuine game tokens from the API and does not start the acknowledgement fixture. Verify the resulting database match and turn-side ratings independently. Keep disposable session tokens out of logs.

For each selected mode, the fixture creates a free two-player private room, resolves the invite code through the game-server route, joins a second player, verifies automatic start, waits for the other client to see a simulated drop, and reconnects with the actual SDK. It verifies original seat, private hand, board and turn, continues with ordinary legal moves until both clients see the same winner, and verifies a newly created second table starts with deal 1 and zero scores. This is not the same as testing visual controls, invitations through the social API, same-room rematch behavior, a physical phone or long-running network conditions.

No production authentication, services or accounts are used. Final legal moves can be confirmed by the authoritative final board event rather than a separate successful action acknowledgment.

## Run the complete isolated stack

Set `DOMINO_PG_BIN` to a directory containing `initdb` and `pg_ctl` (or have them on `PATH`). Run as a non-root user, with loopback ports 45432 and 4560–4562 available. Install Prisma clients and build the API for the current checkout first (`npm run build -w @domino2/api`). Keep each command on a separate newly generated test database:

    bash qa-live/run-real-stack.sh "$PWD" node scripts/online-beta5-api-smoke.mjs
    bash qa-live/run-real-stack.sh "$PWD" npx playwright test --config=qa-beta5-playwright-loopback.config.mjs

To check game results against database records before the isolated database stops:

    bash qa-live/run-real-stack.sh "$PWD" bash -c 'set -o pipefail; f=$(mktemp); node qa-live/online-sdk.mjs classic101 telefon | tee "$f" && node scripts/online-beta5-match-receipt.mjs "$f"; rc=$?; rm -f "$f"; exit "$rc"'

For the synthetic 200-coin forfeit check, add `DOMINO_FIXTURE_STAKE=stake_200 DOMINO_FIXTURE_FORFEIT=1` before the same command and run only the `classic101` mode. These scenarios never use real purchases.

### Cross-mode room entries and social reports

    bash qa-live/run-real-stack.sh "$PWD" node qa-live/explicit-room-routes.mjs

This browser suite creates synthetic local accounts. It submits a text-chat report, checks that the API stored category `chat`, accepts and cancels a no-table invitation in Russian, then opens a 101 link from Telefon and a closed Telefon table from 101 via Mail. It verifies cancel/retry, permanent home preference, game-server table ID, own connected seat, and the invitation's final server status. The older room-invitation endpoint is tested separately. All browser traffic is restricted to the local origins.

    DOMINO_FOUR_PLAYER_BROWSER=1 bash qa-live/run-real-stack.sh "$PWD" npx playwright test -c qa-beta5-playwright-loopback.config.mjs e2e/four-player-loopback.spec.mjs --workers=1

For each four-seat mode, one mobile browser hosts and three SDK peers join. The fourth intentionally drops its transport, confirms the server saw the disconnect, reconnects, and verifies the same private hand, board and turn before all four resume ordinary play. This is not a physical device, production load test or real voice/media check.

### Offline direct text and friendship controls

    node --test server/test/chat-offline-outbox.test.js
    bash qa-live/run-real-stack.sh "$PWD" npx playwright test -c qa-beta5-playwright-loopback.config.mjs e2e/social-beta9-loopback.spec.mjs --workers=1

Mobile browser coverage uses real local API sessions and PostgreSQL: an offline text is stored under its sender's canonical player ID; a different session token cannot trigger its replay; reconnect sends it once under the same client message ID; a block received while the sender is offline rejects replay, displays the outcome and never sends the text after unblocking. Removing the friend through the Friends screen is checked on both accounts. These checks do not use a device microphone or a production account.


### Recovering results after a lost connection

    NODE_ENV=test DOMINO_MATCH_TEST_SEED=29121 \
      NODE_OPTIONS="--require=$PWD/qa-live/loopback-only.cjs --require=$PWD/qa-live/seeded-shuffle.cjs" \
      bash qa-live/run-real-stack.sh "$PWD" node qa-live/match-result-recovery.mjs

One mobile browser and one real SDK peer play a free 101 match on the disposable stack. The browser starts in Telefon and confirms the live mode of the public link. The QA hook withholds the terminal event from the browser UI and closes its real socket. The native SDK reconnects; the browser must restore the original seat, board, winner and points from the authoritative snapshot. A second snapshot cannot remove the result or create a duplicate match record or stake. The online action opens the main menu, as labeled in AZ/RU/EN; there is no same-table rematch.

**Contract for a future online rematch:** the server offers a new match to the same two participants with the mode and terms displayed; both must explicitly accept this offer before a new game is created. Decline, exit or expiry cancels the offer for both. A disconnect does not accept the offer; a reconnect within the offer window restores the matching state without restarting or extending it. Retries use one server-issued rematch ID. The completed match remains final, and no new stake or repeated debit is made on offer, replay or reconnect. Any stake for a new game requires fresh agreement and an idempotent new reservation.

### Delayed private invitations

    DOMINO_STALE_INVITES_ONLY=1 bash qa-live/run-real-stack.sh "$PWD" node qa-live/explicit-room-routes.mjs

Checks the ordinary Mail flow with two disposable accounts after the recipient changes modes: expired mail, temporarily unavailable Mail, a cancellation before confirmation, and entry to a different table by manually entered code. The client checks its authenticated invite list again before seating, and doesn't infer cancellation from a failed read. This is a client-side freshness check, not an atomic reservation or a change to sharing a room code.
