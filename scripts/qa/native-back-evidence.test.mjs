import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {assessImeBack, assessMatchBack, assessNativeBack, osFocus, osImeVisibility, planNativeBack, packageId as p} from './native-back-evidence.mjs';
import {expression,matchFixtureOwnership} from './native-back-scenarios.mjs';
const focus = {activity:true,input:true};
const good = {before:focus,after:focus,documentSame:true,callbacks:1,rootVisible:true,profileVisible:false};
test('a selected IME-left plan contains no prior profile, match, key, or right cases', () => {
    assert.deepEqual(planNativeBack(['ime','left']),{scope:'ime',selectedKind:'left',cases:[{flow:'ime',kind:'left'}]});
    assert.deepEqual(planNativeBack([]).cases,['key','left','right'].map(kind=>({flow:'profile',kind})));
    assert.deepEqual(planNativeBack(['match']).cases,['key','left','right'].map(kind=>({flow:'match',kind})));
    assert.equal(planNativeBack(['all']).cases.length,9);
    for (const invalid of [['all','left'],['ime','swipe'],['ime','left','right'],['bad','left'],['ime','']])
        assert.throws(()=>planNativeBack(invalid),/Usage:/);
});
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

const windowDisplay = (id,imeLines,{control=true}={}) => `  Display: mDisplayId=${id} (organized)\n`+
    '    mRequestedVisibleTypes=ime\n    WindowInsetsStateController\n     InsetsState\n'+imeLines+'\n'+
    (control?'     Control map:\n      InsetsSource id=31 type=ime frame=[0,0][200,300] visible=true\n':'');
const imeSource = state => `      InsetsSource id=31 type=ime frame=[0,140][200,300] visible=${state} flags= sideHint=BOTTOM`;

test('IME parser needs one unambiguous raw insets observation on display 0', () => {
    assert.equal(osImeVisibility(windowDisplay(0,imeSource(true))),true);
    assert.equal(osImeVisibility(windowDisplay(1,imeSource(true))+windowDisplay(0,imeSource(false))),false);
    assert.equal(osImeVisibility(windowDisplay(0,imeSource(false))+windowDisplay(1,imeSource(true))),false);
    assert.equal(osImeVisibility(windowDisplay(0,imeSource(true)+'\n'+imeSource(false))),null);
    assert.equal(osImeVisibility(windowDisplay(0,'      InsetsSource id=31 type=ime frame=[0,0][0,0]')),null);
    assert.equal(osImeVisibility(windowDisplay(0,'      InsetsSource id=11 type=navigationBars visible=true')),null);
    assert.equal(osImeVisibility(windowDisplay(0,imeSource(true),{control:false})),null);
    assert.equal(osImeVisibility(windowDisplay(2,imeSource(false))),null);
    assert.equal(osImeVisibility('mInputShown=true\nmRequestedVisibleTypes=ime\n'+imeSource(true)),null);
});

test('active match Back must cancel, open menu and resume without moving stones or changing the match', () => {
    const match = {before:focus,after:focus,documentSame:true,callbacks:1,matchSame:true,matchActive:true,
        choiceVisible:false,choiceCount:0,selected:false,menuVisible:false,stage:'cancel-choice'};
    assert.equal(assessMatchBack(match),'PASS');
    assert.equal(assessMatchBack({...match,stage:'open-menu',menuVisible:true}),'PASS');
    assert.equal(assessMatchBack({...match,stage:'resume-match'}),'PASS');
    for (const [change,result] of [
        [{callbacks:0},'INCONCLUSIVE_NO_NATIVE_CALLBACK'],
        [{after:{activity:false,input:false}},'FAILED_LEFT_FOREGROUND'],
        [{documentSame:false},'INCONCLUSIVE_WEBVIEW_SESSION'],
        [{matchSame:null},'INCONCLUSIVE_MATCH_OBSERVATION'],
        [{matchSame:false},'FAILED_MATCH_CHANGED'],
        [{matchActive:false},'FAILED_MATCH_CHANGED'],
        [{selected:true},'FAILED_CHOICE_REMAINS'],
        [{choiceCount:1},'FAILED_CHOICE_REMAINS'],
        [{menuVisible:true},'FAILED_MENU_OPEN'],
        [{stage:'open-menu'},'FAILED_MENU_NOT_OPENED'],
    ]) assert.equal(assessMatchBack({...match,...change}),result);
});

test('IME first Back hides the OS keyboard with zero bridge callbacks and preserves the draft', () => {
    const ime = {before:focus,after:focus,documentSame:true,callbacks:0,beforeIme:true,afterIme:false,sendAttempts:0,
        chatVisible:true,friendsVisible:false,sameConversation:true,draftSame:true,stage:'dismiss-ime'};
    assert.equal(assessImeBack(ime),'PASS');
    for (const [change,result] of [
        [{beforeIme:null},'INCONCLUSIVE_IME_SETUP'],
        [{beforeIme:false},'INCONCLUSIVE_IME_SETUP'],
        [{afterIme:null},'INCONCLUSIVE_IME_VISIBILITY'],
        [{afterIme:true},'INCONCLUSIVE_IME_STILL_VISIBLE'],
        [{after:{activity:null,input:true}},'INCONCLUSIVE_OS_FOCUS'],
        [{documentSame:false},'INCONCLUSIVE_WEBVIEW_SESSION'],
        [{callbacks:1},'FAILED_BACK_REACHED_CHAT_WITH_IME_OPEN'],
        [{sendAttempts:1},'FAILED_MESSAGE_SEND'],
        [{sameConversation:false},'FAILED_DRAFT_OR_CHAT_CHANGED'],
        [{draftSame:false},'FAILED_DRAFT_OR_CHAT_CHANGED'],
        [{chatVisible:false},'FAILED_DRAFT_OR_CHAT_CHANGED'],
    ]) assert.equal(assessImeBack({...ime,...change}),result);
});

test('IME second Back only leaves the conversation, must reach the bridge and keep the IME hidden', () => {
    const chat = {before:focus,after:focus,documentSame:true,callbacks:1,beforeIme:false,afterIme:false,sendAttempts:0,
        chatVisible:false,friendsVisible:true,stage:'close-chat'};
    assert.equal(assessImeBack(chat),'PASS');
    assert.equal(assessImeBack({...chat,callbacks:0}),'INCONCLUSIVE_NO_NATIVE_CALLBACK');
    assert.equal(assessImeBack({...chat,callbacks:2}),'FAILED_DUPLICATE_CALLBACK');
    assert.equal(assessImeBack({...chat,afterIme:true}),'FAILED_IME_REOPENED');
    assert.equal(assessImeBack({...chat,friendsVisible:false}),'FAILED_WRONG_SCREEN');
});

test('fixture reset cannot clear an online, unowned, active, or non-Studio save', () => {
    let stored={kind:'solo',offlinePractice:true,sessionId:'synthetic-owned'}, cleared=0, studio=true;
    const keys = new Map([['domino.qa.native.practice-owner','synthetic-owned'],['unrelated','keep']]);
    const game={authResolved:true,network:{},account:{getStoredGameResumeState:()=>stored,clearStoredGameResumeState:()=>{cleared++;stored=null;}},refreshResumeBanner:()=>{}};
    const fixture=()=>runInNewContext(expression(matchFixtureOwnership,'prepare'),{
        document:{querySelector:()=>studio?{}:null},window:{game},localStorage:{getItem:k=>keys.get(k),removeItem:k=>keys.delete(k)},
    });
    studio=false; assert.equal(fixture(),'STUDIO_UNAVAILABLE'); studio=true;
    game.network.getStoredReconnectionToken=()=> 'synthetic-online';
    assert.equal(fixture(),'ONLINE_RESUME_PROTECTED'); delete game.network.getStoredReconnectionToken;
    game.gameActive=true; assert.equal(fixture(),'ACTIVE_MATCH_PROTECTED'); game.gameActive=false;
    stored.sessionId='not-owned'; assert.equal(fixture(),'UNKNOWN_RESUME_PROTECTED'); stored.sessionId='synthetic-owned';
    stored.kind='online'; assert.equal(fixture(),'UNKNOWN_RESUME_PROTECTED'); stored.kind='solo';
    assert.equal(cleared,0);
    assert.equal(fixture(),'OWNED_PRACTICE_RESET'); assert.equal(cleared,1); assert.equal(stored,null);
    assert.equal(keys.get('unrelated'),'keep'); assert.equal(fixture(),'PRACTICE_READY');
});
