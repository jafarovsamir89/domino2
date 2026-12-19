# Онлайн APK для стенда
Эта сборка устанавливается рядом с рабочим Domino, не заменяет его и не предназначена для Play. Она готовится из копии в новой папке, так что обычный `android/` и production endpoints в исходной ветке не меняются.

1. Укажите две **разные**, реально выданные HTTPS зоны стенда (игра с WebSocket и API). Ни Android SDK, ни упаковщик не выдают публичный адрес:
   ```bash
   DOMINO_STAGE_GAME_ORIGIN=https://game.staging.example.test \
   DOMINO_STAGE_API_ORIGIN=https://api.staging.example.test \
   node scripts/prepare-staging-android.mjs /absolute/new-folder
   cd /absolute/new-folder/android
   ./gradlew :app:assembleDebug
   ```
   Эти имена `.test` только пример, онлайн-игра по ним не заработает. Генератор требует установленный `node_modules` (обычный npm ci); опция `--prepare-only` оставляет проект без Capacitor sync и работает без Node-зависимостей.
2. ID: `az.simplesoft.dominotelefon.staging`, ярлык «Domino Тест», callback `domino-staging://auth-complete`. Интернет включён; WebView CSP разрешает fetch/WebSocket только к двум переданным стендам и своему локальному origin. В проект не копируются `google-services.json`, release keystore или подпись; нативный Google-вход и push не регистрируются. Использовать тестовые аккаунты; никаких рабочих ключей, платежей, данных и пользователей. Если позже включается веб OAuth, стенд должен отдавать **переписанные файлы callback** `www/mobile-auth-complete.html` и `www/auth-complete.html` из этой же папки, и OAuth должен быть настроен отдельно на стенд. Доступность backend, логины, покупки и партия не доказываются фактом сборки APK.
3. `node --test scripts/prepare-staging-android.test.mjs` проверяет запрещённые origins, генератор/CSP, ID/scheme/разрешение INTERNET, endpoints всей копии. После выпуска: проверить ID и подпись `aapt dump badging APK` и `apksigner verify --print-certs APK`. Перед передачей тестерам провести реальный Android smoke с двумя тестовыми аккаунтами и записать исходящие хосты. CSP не заменяет сетевую изоляцию backend; прежде чем давать APK, проверить, что переданные DNS-имена ведут именно на стенд.
