// Test-only assessment. Never equate adb's zero exit or a lost CDP target with
// an accepted Android Back gesture. Keep full dumps/other apps out of logs.
export const packageId = 'az.simplesoft.dominotelefon.studio';
export function planNativeBack(args) {
    const [scope='profile', selectedKind] = args;
    const suites = ['profile','match','ime'];
    const kinds = ['key','left','right'];
    if (args.length>2 || ![...suites,'all'].includes(scope) ||
        (selectedKind!==undefined && (scope==='all' || !kinds.includes(selectedKind)))) {
        throw Error('Usage: node scripts/qa/native-back-probe.mjs [profile|match|ime [key|left|right] | all]');
    }
    const cases = (scope==='all' ? suites : [scope])
        .flatMap(flow=>(selectedKind ? [selectedKind] : kinds).map(kind=>({flow,kind})));
    return {scope,selectedKind:selectedKind ?? null,cases};
}
export function osFocus(activityDump, inputDump) {
    const first = (s, re) => s.split('\n').find(l => re.test(l));
    const top = first(activityDump, /topResumedActivity\s*[:=].*ActivityRecord/) ||
        first(activityDump, /mResumedActivity\s*[:=].*ActivityRecord/);
    const block = inputDump.match(/(?:^|\n)\s*FocusedWindows:\s*\n((?:\s*displayId=\d+[^\n]*\n?)+)/i)?.[1] || '';
    const focused = first(block, /displayId=0\b/) || first(inputDump, /\bmFocusedWindow\s*[:=]\s*Window\{/);
    const has = s => s ? /\baz\.simplesoft\.dominotelefon\.studio\b/.test(s) : null;
    return {activity:has(top), input:has(focused)};
}
export function osImeVisibility(windowDisplaysDump) {
    // Look at the raw display-0 WindowInsets state, not application requests,
    // historical input-method events, app viewport height or another display.
    const displays = windowDisplaysDump.split(/^\s*Display:\s+mDisplayId=(\d+)\b[^\n]*$/m);
    const sections = [];
    for (let i=1;i<displays.length;i+=2) if (displays[i]==='0') sections.push(displays[i+1]);
    if (sections.length!==1) return null;
    const raw = sections[0].match(/^[ \t]*WindowInsetsStateController\s*\n([\s\S]*?)^[ \t]*Control map:/m)?.[1];
    const rows = [...(raw || '').matchAll(/^[ \t]*InsetsSource\b[^\n]*\btype=ime\b[^\n]*\bvisible=(true|false)\b/gm)];
    return rows.length===1 ? rows[0][1]==='true' : null;
}

function assessContinuity({before, after, documentSame, callbacks}) {
    // "false" means positive evidence that another window owns focus.
    // "null" means this Android version's dump was not understood.
    if (before?.activity !== true || before?.input !== true) return 'INCONCLUSIVE_SETUP_FOCUS';
    if (after?.activity === false && after?.input === false) return 'FAILED_LEFT_FOREGROUND';
    if (after?.activity !== true || after?.input !== true) return 'INCONCLUSIVE_OS_FOCUS';
    if (documentSame !== true) return 'INCONCLUSIVE_WEBVIEW_SESSION';
    if (!Number.isInteger(callbacks) || callbacks < 0) return 'INCONCLUSIVE_CALLBACK';
    return null;
}

function oneBack(observation) {
    const common = assessContinuity(observation);
    if (common) return common;
    const {callbacks} = observation;
    if (callbacks === 0) return 'INCONCLUSIVE_NO_NATIVE_CALLBACK';
    if (callbacks !== 1) return 'FAILED_DUPLICATE_CALLBACK';
    return null;
}

export function assessNativeBack(observation) {
    const common = oneBack(observation);
    if (common) return common;
    const {rootVisible,profileVisible} = observation;
    if (rootVisible !== true || profileVisible !== false) return 'FAILED_WRONG_SCREEN';
    return 'PASS';
}

export function assessMatchBack(observation) {
    const common = oneBack(observation);
    if (common) return common;
    const {stage, matchSame, matchActive, choiceVisible, choiceCount, selected, menuVisible} = observation;
    if (![matchSame,matchActive,choiceVisible,selected,menuVisible].every(value=>typeof value==='boolean') ||
        !Number.isInteger(choiceCount)) return 'INCONCLUSIVE_MATCH_OBSERVATION';
    if (!matchSame || !matchActive) return 'FAILED_MATCH_CHANGED';
    if (choiceVisible || choiceCount !== 0 || selected) return 'FAILED_CHOICE_REMAINS';
    if (stage==='open-menu') return menuVisible ? 'PASS' : 'FAILED_MENU_NOT_OPENED';
    if (stage==='cancel-choice' || stage==='resume-match') return menuVisible ? 'FAILED_MENU_OPEN' : 'PASS';
    return 'INCONCLUSIVE_UNKNOWN_STAGE';
}

export function assessImeBack(observation) {
    const common = assessContinuity(observation);
    if (common) return common;
    const {stage,beforeIme,afterIme,callbacks,sendAttempts,chatVisible,friendsVisible,sameConversation,draftSame} = observation;
    if (stage!=='dismiss-ime' && stage!=='close-chat') return 'INCONCLUSIVE_UNKNOWN_STAGE';
    const dismiss = stage==='dismiss-ime';
    if (beforeIme !== dismiss) return 'INCONCLUSIVE_IME_SETUP';
    if (!Number.isInteger(sendAttempts) || sendAttempts < 0) return 'INCONCLUSIVE_COMPOSER_OBSERVATION';
    if (sendAttempts > 0) return 'FAILED_MESSAGE_SEND';
    if (dismiss && callbacks!==0) return 'FAILED_BACK_REACHED_CHAT_WITH_IME_OPEN';
    if (!dismiss) {
        const navigation = oneBack(observation);
        if (navigation) return navigation;
    }
    if (afterIme === null || afterIme === undefined) return 'INCONCLUSIVE_IME_VISIBILITY';
    if (afterIme !== false) return dismiss ? 'INCONCLUSIVE_IME_STILL_VISIBLE' : 'FAILED_IME_REOPENED';
    if (dismiss) {
        if (![chatVisible,sameConversation,draftSame].every(value=>typeof value==='boolean'))
            return 'INCONCLUSIVE_COMPOSER_OBSERVATION';
        return chatVisible && sameConversation && draftSame ? 'PASS' : 'FAILED_DRAFT_OR_CHAT_CHANGED';
    }
    if (![friendsVisible,chatVisible].every(value=>typeof value==='boolean')) return 'INCONCLUSIVE_COMPOSER_OBSERVATION';
    return friendsVisible && !chatVisible ? 'PASS' : 'FAILED_WRONG_SCREEN';
}
