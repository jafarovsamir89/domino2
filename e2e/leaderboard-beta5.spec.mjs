import { test, expect } from "@playwright/test";

test("leaderboard keeps the latest AZ/RU mode and scope; weekly numbers are weekly", async ({ page }) => {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    return /^(localhost|127\.0\.0\.1)$/.test(url.hostname) ? route.continue() : route.abort();
  });
  await page.addInitScript(() => localStorage.setItem("domino-lang", "az"));
  await page.goto("/index.html");
  await page.waitForFunction(() => Boolean(window.game));
  await page.evaluate(() => {
    const game = window.game;
    window.__ratingCalls = [];
    game.account.getLeaderboard = (_limit, scope, mode) => new Promise((resolve, reject) => {
      window.__ratingCalls.push({ scope, mode, resolve, reject });
    });
    document.getElementById("open-leaderboard-btn").click();
  });
  await expect(page.locator("#leaderboard-modal")).toHaveClass(/active/);
  const mode = page.locator('[data-leaderboard-mode="classic101"]');
  await mode.click();
  await expect(mode).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-leaderboard-scope="weekly"]').click();
  await page.waitForFunction(() => window.__ratingCalls?.length === 3);
  await page.evaluate(() => {
    window.__ratingCalls[2].resolve([{rank:1,id:"x",name:"Weekly 101",rating:1200,
      matchesPlayed:99,wins:55,weeklyMatchesPlayed:3,weeklyWins:2,weeklyRatingDelta:-7,isSelf:true}]);
    window.__ratingCalls[1].reject(Error("old error"));
    window.__ratingCalls[0].resolve([{rank:1,name:"Stale Telefon",rating:1800}]);
  });
  expect(await page.evaluate(() => window.__ratingCalls.map(x => [x.scope, x.mode]))).toEqual([
    ["overall", "telefon"], ["overall", "classic101"], ["weekly", "classic101"]
  ]);
  const list = page.locator("#leaderboard-list");
  await expect(list).toContainText("Weekly 101");
  await expect(list).toContainText("Oyunlar: 3");
  await expect(list).toContainText("Qələbələr: 2");
  await expect(list).toContainText("-7 bu həftə");
  await expect(list).not.toContainText(/Stale Telefon|old error|Oyunlar: 99/);

  await page.evaluate(() => window.game.setLanguage("ru"));
  await page.waitForFunction(() => window.__ratingCalls?.length === 4);
  await page.evaluate(() => window.__ratingCalls[3].resolve([{
    rank:1,name:"Weekly 101",rating:1200,weeklyMatchesPlayed:4,weeklyWins:2,weeklyRatingDelta:0
  }]));
  await expect(page.locator("#leaderboard-mode-tabs")).toHaveAttribute("aria-label", "Режим игры");
  await expect(page.locator("#leaderboard-modal-close")).toHaveAttribute("aria-label", "Закрыть");
  await expect(mode).toHaveAttribute("aria-pressed", "true");
  await expect(list).toContainText("Игры: 4");
  await expect(list).toContainText("0 за неделю");

  // A guest Friends state supersedes a pending network read.
  await page.locator('[data-leaderboard-scope="overall"]').click();
  await page.waitForFunction(() => window.__ratingCalls?.length === 5);
  await page.locator('[data-leaderboard-scope="friends"]').click();
  await page.evaluate(() => window.__ratingCalls[4].resolve([{rank:1,name:"Stale overall"}]));
  await expect(list).toContainText(await page.evaluate(() => window.game.t("friends-login-required")));
  await expect(list).not.toContainText("Stale overall");
});
