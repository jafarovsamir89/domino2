import { defineConfig } from "@playwright/test";
export default defineConfig({
    testDir: "./e2e",
    outputDir: process.env.DOMINO_STUDIO_QA_ARTIFACTS || "./qa-artifacts/studio-demo",
    use: {
        serviceWorkers: "block",
        actionTimeout: 9000,
        trace: process.env.DOMINO_STUDIO_QA_TRACE === "off" ? "off" : "retain-on-failure",
        launchOptions: {
            executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
            args: ["--disable-gpu", "--host-resolver-rules=MAP *.simplesoft.az ~NOTFOUND"],
        },
    },
});
