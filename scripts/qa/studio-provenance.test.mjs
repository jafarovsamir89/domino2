import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {includeStudioAndroidEntry,studioSourceRevision,studioBuildTimestamp} from '../studio-demo/provenance.mjs';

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

test('a Git-ignored Android input is not stamped as part of HEAD; tracked raw assets and excluded caches retain provenance', async () => {
    const dir = await mkdtemp(join(tmpdir(),'studio-android-provenance-'));
    try {
        const raw=join(dir,'android/app/src/main/res/raw');
        const generated=join(dir,'android/app/build/outputs');
        await mkdir(raw,{recursive:true});await mkdir(generated,{recursive:true});
        await writeFile(join(dir,'.gitignore'),'*.log\nandroid/app/build/\n');
        await writeFile(join(raw,'tracked_asset.log'),'legitimate raw input');
        await writeFile(join(generated,'excluded_cache.log'),'not a build input');
        const git=(...args)=>execFileSync('git',['-C',dir,'-c','user.name=Local Test','-c','user.email=test@example.invalid','-c','commit.gpgSign=false',...args],{encoding:'utf8'}).trim();
        git('init','-q');git('add','.gitignore');git('add','-f','android/app/src/main/res/raw/tracked_asset.log');git('commit','-qm','Fixture');
        const sha=git('rev-parse','HEAD');
        assert.equal(includeStudioAndroidEntry(join(raw,'tracked_asset.log')),true);
        assert.equal(includeStudioAndroidEntry(join(dir,'android/app/build')),false);
        assert.equal(studioSourceRevision(dir),sha);
        const extra='android/app/src/main/res/raw/ignored_asset.log';
        await writeFile(join(dir,extra),'synthetic unexpected resource');
        assert.equal(git('status','--short'),'');
        assert.equal(git('check-ignore',extra),extra);
        assert.equal(includeStudioAndroidEntry(join(dir,extra)),true);
        assert.equal(studioSourceRevision(dir),'unknown');
        await rm(join(dir,extra));
        assert.equal(studioSourceRevision(dir),sha);
    } finally {await rm(dir,{recursive:true,force:true});}
});
