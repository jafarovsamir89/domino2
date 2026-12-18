import test from 'node:test';
import assert from 'node:assert/strict';
import {assessNativeBack, osFocus, packageId as p} from './native-back-evidence.mjs';
const focus = {activity:true,input:true};
const good = {before:focus,after:focus,documentSame:true,callbacks:1,rootVisible:true,profileVisible:false};
test('reads top activity and focused default-display window independently', () => {
    const activity = 'topResumedActivity=ActivityRecord{abc u0 ' + p + '/.MainActivity t72}';
    assert.deepEqual(osFocus(activity, '  FocusedWindows:\n    displayId=0, name="bc '+p+'/.MainActivity"\n    displayId=1, name="other"\n'),focus);
    assert.deepEqual(osFocus('mResumedActivity: ActivityRecord{abc u0 other/.Activity}', 'mFocusedWindow=Window{abc u0 '+p+'/.Activity}'), {activity:false,input:true});
    assert.deepEqual(osFocus('history only '+p,'FocusedApplications:\n    displayId=0, name="'+p+'"'), {activity:null,input:null});
});
test('requires native focus, same document, exactly one callback and correct navigation', () => {
    assert.equal(assessNativeBack(good),'PASS');
    for (const [change, result] of [
        [{before:{activity:true,input:null}},'INCONCLUSIVE_SETUP_FOCUS'],
        [{after:{activity:null,input:false}},'INCONCLUSIVE_OS_FOCUS'],
        [{after:{activity:false,input:false}},'FAILED_LEFT_FOREGROUND'],
        [{documentSame:false},'INCONCLUSIVE_WEBVIEW_SESSION'],
        [{callbacks:0},'INCONCLUSIVE_NO_NATIVE_CALLBACK'],
        [{callbacks:2},'FAILED_DUPLICATE_CALLBACK'],
        [{profileVisible:true},'FAILED_WRONG_SCREEN'],
        [{rootVisible:false},'FAILED_WRONG_SCREEN']
    ]) assert.equal(assessNativeBack({...good,...change}),result);
});
