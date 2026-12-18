import { expect, test } from "@playwright/test";

const url = process.env.DOMINO_STUDIO_DEMO_URL || "";
test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== "1", "requires the unpacked, offline Studio APK");
test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/*", r => new URL(r.request().url()).origin === new URL(url).origin ? r.continue() : r.abort());
});

test("cold startup plays the entire branded domino reveal before opening the game", async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => {
        const snapshots = [];
        let begin = NaN;
        const loop = t => {
            const splash = document.querySelector("#splash-screen");
            if (splash && !Number.isFinite(begin)) begin = t;
            if (!Number.isFinite(begin)) return requestAnimationFrame(loop);
            const opacity = selector => {
                const el = document.querySelector(selector);
                return el ? +getComputedStyle(el).opacity : -1;
            };
            if (splash) snapshots.push({ t: t - begin, hidden: splash.classList.contains("is-hidden"),
                spinner: opacity(".splash-spinner"), arm: opacity(".splash-arm-right"), brand: opacity(".splash-brand") });
            if (splash) requestAnimationFrame(loop);
        };
        window.launchRevealFrames = snapshots;
        requestAnimationFrame(loop);
    });
    await page.goto(url + "/index.html", { waitUntil: "domcontentloaded" });
    await expect.poll(() => page.evaluate(() => window.launchRevealFrames.some(f =>
        !f.hidden && f.spinner > 0.95 && f.arm > 0.95 && f.brand > 0.95
    ))).toBe(true);
    if (await page.locator("#splash-screen").isVisible()) {
        await page.screenshot({ path: info.outputPath("branded-cold-start.png") });
    }
    await expect(page.locator("#splash-screen")).toHaveCount(0);
    const hidden = await page.evaluate(() => window.launchRevealFrames.find(f => f.hidden));
    expect(hidden?.t).toBeGreaterThan(1050);
    expect(hidden?.t).toBeLessThan(2100);
    await expect(page.getByTestId("guest-play")).toBeEnabled();
    await page.reload();
    await expect(page.locator("#splash-screen")).toHaveCount(0);
    await expect(page.getByTestId("guest-play")).toBeEnabled();
});

test("the operating system's reduced motion setting skips the animated wait", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
        const watch = new MutationObserver(() => {
            if (document.querySelector("#splash-screen.is-hidden") && !window.splashExitAt) {
                window.splashExitAt = performance.now();
            }
        });
        document.addEventListener("DOMContentLoaded", () => watch.observe(document.body, { subtree: true, attributes: true }));
    });
    await page.goto(url + "/index.html");
    await expect(page.locator("#splash-screen")).toHaveCount(0);
    await expect(page.getByTestId("guest-play")).toBeEnabled();
    const elapsed = await page.evaluate(() => window.splashExitAt);
    expect(elapsed).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(900);
});
