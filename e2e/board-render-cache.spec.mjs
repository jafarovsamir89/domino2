import { expect, test } from "@playwright/test";

test("settled Konva tiles keep their appearance until pips, cross, or theme change", async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.addInitScript(() => sessionStorage.setItem("dominoSplashShown", "1"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.waitForFunction(() => !!window.Konva);

  const result = await page.evaluate(async () => {
    const { KonvaBoardRenderer } = await import("/js/konvaBoardRenderer.js");
    const host = Object.assign(document.createElement("div"), { id: "test-board-cache" });
    host.style.cssText = "position:fixed;width:380px;height:300px";
    document.body.append(host);
    const renderer = new KonvaBoardRenderer({ containerEl: host });
    renderer.mount(host);
    const nodes = Array.from({ length: 14 }, (_, i) => ({
      tile: { id: String(i), a: 1, b: 2 },
      orientation: "horizontal", x: i % 7 * 66, y: Math.floor(i / 7) * 34
    }));
    const board = { nodes, openEnds: [], crossNodeId: 0, crossSidesClosed: 0 };
    renderer.render(board);
    const first = renderer.tileGroupsById.get("0");
    let changed = 0;
    const apply = first.tile.setAttrs.bind(first.tile);
    first.tile.setAttrs = (attrs) => { changed++; return apply(attrs); };
    renderer.render({ ...board, nodes: [...nodes, { ...nodes[0], x: -66, tile: { id: "14", a: 3, b: 2 } }] });
    const writesWhenNewTileLands = changed;
    nodes[0].tile.a = 6;
    renderer.render(board);
    const dotCount = first.pipCircles.filter((circle) => circle.opacity() === 1).length;
    renderer.render({ ...board, crossSidesClosed: 2 });
    const unlockedCrossStroke = first.tile.stroke();
    document.documentElement.style.setProperty("--domino-set-fill", "#FFEEDD");
    renderer.render({ ...board, crossSidesClosed: 2 });
    const newTileFill = first.tile.fill();
    renderer.destroy();
    host.remove();
    return { writesWhenNewTileLands, dotCount, unlockedCrossStroke, newTileFill };
  });

  expect(result).toEqual({
    writesWhenNewTileLands: 0,
    dotCount: 8,
    unlockedCrossStroke: "#ad8956",
    newTileFill: "#FFEEDD",
  });
});
