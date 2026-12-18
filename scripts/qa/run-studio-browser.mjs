// One process namespace, system-chosen loopback port, generated offline assets only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'domino-studio-gate-'));
const web = join(temporary, 'www');
const run = async (args, env = process.env) => {
    const child = spawn(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
    const [code, signal] = await once(child, 'close');
    assert.equal(code, 0, 'Child failed: ' + (signal || code));
};
const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.cjs':'text/javascript',
    '.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp',
    '.woff2':'font/woff2','.mp3':'audio/mpeg','.webmanifest':'application/manifest+json'};
const server = createServer(async (req, res) => {
    try {
        const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        const path = resolve(web, '.' + (pathname === '/' ? '/index.html' : pathname));
        if (!path.startsWith(web + sep) || req.method !== 'GET') { res.writeHead(403).end(); return; }
        const data = await readFile(path);
        res.writeHead(200, {'Content-Type':mime[extname(path)] || 'application/octet-stream','Cache-Control':'no-store'}).end(data);
    } catch { res.writeHead(404).end(); }
});
try {
    await run(['scripts/prepare-studio-demo.mjs', web]);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const specs = process.argv.slice(2);
    for (const spec of specs) assert.match(spec, /^e2e\/[\w-]+\.spec\.mjs$/);
    await run([fileURLToPath(import.meta.resolve('@playwright/test/cli')), 'test', '-c', 'qa-studio-demo-playwright.config.mjs',
        '--workers=1', ...(specs.length ? specs : ['e2e/studio-release-gate.spec.mjs'])], {
        ...process.env, DOMINO_STUDIO_DEMO_QA:'1', DOMINO_STUDIO_DEMO_URL:'http://127.0.0.1:' + server.address().port
    });
} finally {
    server.closeAllConnections();
    if (server.listening) await new Promise(done => server.close(done));
    await rm(temporary, {recursive:true,force:true});
}
