import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {studioSourceRevision,studioBuildTimestamp} from '../studio-demo/provenance.mjs';

test('only an exact clean project checkout gets a commit; exported, nested and dirty sources get unknown', async () => {
    const dir = await mkdtemp(join(tmpdir(),'studio-provenance-'));
    try {
        const web=join(dir,'www');await mkdir(web);await writeFile(join(web,'index.html'),'one');
        assert.equal(studioSourceRevision(dir),'unknown');
        const git=(...args)=>execFileSync('git',['-C',dir,'-c','user.name=Local Test','-c','user.email=test@example.invalid','-c','commit.gpgSign=false',...args],{encoding:'utf8'}).trim();
        git('init','-q');git('add','www');git('commit','-qm','Fixture');
        const sha=git('rev-parse','HEAD');assert.equal(studioSourceRevision(dir),sha);
        assert.equal(studioSourceRevision(web),'unknown');
        await writeFile(join(web,'extra.html'),'new');assert.equal(studioSourceRevision(dir),'unknown');
        await rm(join(web,'extra.html'));await writeFile(join(web,'index.html'),'two');
        assert.equal(studioSourceRevision(dir),'unknown');
    } finally {await rm(dir,{recursive:true,force:true});}
});
test('build date is captured once at staging; SOURCE_DATE_EPOCH is explicit and validated', () => {
    assert.equal(studioBuildTimestamp('1700000000'), '2023-11-14T22:13:20.000Z');
    assert.equal(studioBuildTimestamp('0'), '1970-01-01T00:00:00.000Z');
    assert.throws(()=>studioBuildTimestamp('yesterday'));
});
