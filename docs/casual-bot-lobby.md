# Opt-in casual bot lobby

The public lobby lists human-created tables first, then two **practice
playlists** (Telefon and 101). A playlist entry is not an allocated room or
a player count. Selecting it joins or creates a normal live four-seat FFA
match on the existing Domino engine. Two humans may sit; the first can
also choose **Start with bots**. An already reserved human seat is never
replaced. The AI fills only empty seats at the start, and those bot seats
stay fixed throughout the match. Regular two- and four-seat player tables,
ranked results, and the offline practice flow are unchanged.

Bot display identities are read from standalone `CasualBotProfile` rows.
They have stable identifiers and explicit `isBot`; they do not have
Player/User records, credentials, avatars, social IDs, wallets, ads or
gifts. The two playlist entries have their own count, and bot matches do
not write match histories, ratings, quests or money. The human users in
these matches can still appear as humans in presence. Only a compatible
lobby opts into the separate cards. Missing profiles or temporary Nest
failure suppresses the practice entries without substituting fake users.

## Local/staging verification

1. Use a disposable loopback database named `domino_casual_qa` (optional
   underscore suffix for an isolated run). Apply Prisma migrations, including
   `20261218_000024_casual_bot_profiles`. The migration creates the table
   only and does not populate it.
2. From the repository root, run
   `DOMINO_ALLOW_LOCAL_BOT_SEED=true node packages/db/scripts/seed-casual-bots-local.mjs`
   twice using that database. Expect **3 inserted** and then **0 inserted**.
   The command refuses production mode, non-loopback addresses, and
   non-test database names. Never configure live credentials for the command.
3. Start the migrated Nest API and two game processes with
   `DOMINO_CASUAL_BOTS_ENABLED=true`, pointing game instances at this API,
   and a third game process leaving the flag unset/false. Use test-only
   sessions A, B, and Catalog. Run `node qa-live/casual-bot-lobby.mjs` with
   explicit loopback `DOMINO_LOOPBACK_WEB`, `DOMINO_LOOPBACK_API` (including
   `/api`), `DOMINO_LOOPBACK_GAME`, `DOMINO_QA_GAME_SECOND`,
   `DOMINO_QA_GAME_OFF`, `DOMINO_SESSION_A`, `DOMINO_SESSION_B`,
   `DOMINO_SESSION_CATALOG`, and `NODE_ENV=test`. Use shared Redis presence
   and matchmaking when validating entry through multiple game instances.
   In that setup, point the SDK at each node with the normal per-process
   socket routing and run `node qa-live/casual-bot-distributed.mjs` to
   confirm simultaneous telephone and 101 admissions use one table per pair.
4. Keep the flag **off** by default and deploy the empty schema first if
   separately approved. Validate the fully opted-in stack on staging,
   including simultaneous admission via different Redis-backed game nodes,
   and revisit emergency/drain procedures before opting in elsewhere.
   Provisioning a non-test bot roster, deployment and publishing require
   separate approval; this seed is intentionally not the production path.

The current scope is four-seat FFA practice for both rulesets, not a new
two-seat or team practice mode. The live same-process Colyseus reconnect
flow can resume seats, but a complete game-process restart does not
restore an unranked practice match into the regular room factory.


## Resume boundary

The authenticated client keeps a casual marker with the saved seat. A live
process can return the same seat through the normal Colyseus reconnect.
A definite missing room or expired seat ends casual resume without
calling the ranked restore factory. Temporary network or gateway failures
do not clear the saved seat. The home screen explains why the prior
match is unavailable and links back to the normal table list. A legacy
snapshot without a room-type marker cannot be classified after the server
has gone; the normal restore endpoint still requires a durable server
snapshot and will not recreate an old casual match.

`qa-live/casual-bot-resume.mjs` uses the same loopback environment as the
other QA scripts. Additionally provide `DOMINO_QA_GAME_RESTART_DIR`, a
disposable run directory named `domino-loopback.<random>`. The test
supervisor watches for `restart-game.request` in that directory and
restarts **only** its already launched game worker on the same address.
After that worker passes `/health`, the supervisor writes
`restart-game.complete`. Leave Nest, PostgreSQL and Redis running and
use no external microphone or voice services.
