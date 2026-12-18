import assert from 'node:assert/strict';
import test from 'node:test';
import {studioDefaultCode,studioVersion,studioVersionName} from '../studio-demo/version.mjs';

test('the staged Android and web metadata accept later codes, never a previous distribution code', () => {
    assert.deepEqual(studioVersion(),{name:studioVersionName,code:studioDefaultCode});
    assert.deepEqual(studioVersion(String(studioDefaultCode+1)),{name:studioVersionName,code:studioDefaultCode+1});
    for (const bad of [String(studioDefaultCode-1),'0'+studioDefaultCode,'NaN','32.1','-2','100000000'])
        assert.throws(()=>studioVersion(bad),/Studio version code/);
});
