import { expect, test } from '@playwright/test';

test('table and DOM use the same counted, centered marks at phone scale', async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.addInitScript(() => sessionStorage.setItem('dominoSplashShown','1'));
  await page.emulateMedia({ reducedMotion:'reduce' });
  await page.goto('/');
  await page.waitForFunction(() => window.game?.renderer && window.Konva);

  const marks = await page.evaluate(async () => {
    const { KonvaBoardRenderer } = await import('/js/konvaBoardRenderer.js');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:240px';
    const canvas = new KonvaBoardRenderer({ containerEl:host });
    canvas.mount(host);
    const values = Array.from({length:7}, (_, i) => i);
    const orient = ['vertical','horizontal'];
    const nodes = orient.flatMap((orientation,y) => values.map((v,x)=>({
      tile:{ id:y+'-'+v,a:v,b:6-v },orientation,x:x*66,y:y*68
    })));
    const board = { nodes,openEnds:[],crossNodeId:-1,crossSidesClosed:0 };
    const results = [];
    try {
      for(const skin of ['tiles_default','tiles_onyx','tiles_micarta']) {
        window.game.renderer.setTileSkin(skin);
        canvas.render(board);
        for(const node of nodes) {
          const el = window.game.renderer.createTileEl(node.tile.a,node.tile.b,node.orientation);
          host.append(el);
          const entry=canvas.tileGroupsById.get(node.tile.id), vertical=node.orientation==='vertical';
          const box=el.getBoundingClientRect(), line=el.querySelector('.tile-divider').getBoundingClientRect();
          const centers=[line.left+line.width/2-box.left-box.width/2,line.top+line.height/2-box.top-box.height/2];
          const halves=[...el.querySelectorAll('.tile-half')];
          const counts=halves.map(h=>h.querySelectorAll('.pip:not(.hidden)').length);
          const canvasCounts=[0,9].map(k=>entry.pipCircles.slice(k,k+9).filter(x=>x.opacity()===1).length);
          const p=el.querySelector('.pip:not(.hidden)').getBoundingClientRect();
          const half=halves[0].getBoundingClientRect();
          const cp=entry.pipCircles.find(x=>x.opacity()===1);
          results.push({counts,canvasCounts,wanted:[node.tile.a,node.tile.b],centers,
            roundness:Math.abs(p.width-p.height),domPip:p.width/Math.min(half.width,half.height),
            domRule:(vertical?line.width:line.height)/Math.min(box.width,box.height),
            canvasPip:cp.radius()*2 / Math.min(entry.width,entry.height,Math.max(entry.width,entry.height)/2),
            canvasRule:(vertical?entry.divider.width():entry.divider.height())/Math.min(entry.width,entry.height)});
          el.remove();
        }
      }
    } finally { canvas.destroy(); host.remove(); }
    return results;
  });
  expect(marks).toHaveLength(42);
  for (const m of marks) {
    expect(m.counts).toEqual(m.wanted);
    expect(m.canvasCounts).toEqual(m.wanted);
    expect(Math.max(...m.centers.map(Math.abs))).toBeLessThan(.51);
    expect(m.roundness).toBeLessThan(.05);
    for (const value of [m.domPip,m.canvasPip]) expect(value).toBeCloseTo(.20,2);
    for (const value of [m.domRule,m.canvasRule]) {
      expect(value).toBeGreaterThan(.59); expect(value).toBeLessThan(.69);
    }
  }
});
