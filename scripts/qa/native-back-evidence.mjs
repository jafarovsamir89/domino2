// Test-only assessment. Never equate adb's zero exit or a lost CDP target with
// an accepted Android Back gesture. Keep full dumps/other apps out of logs.
export const packageId = 'az.simplesoft.dominotelefon.studio';
export function osFocus(activityDump, inputDump) {
    const first = (s, re) => s.split('\n').find(l => re.test(l));
    const top = first(activityDump, /topResumedActivity\s*[:=].*ActivityRecord/) ||
        first(activityDump, /mResumedActivity\s*[:=].*ActivityRecord/);
    const block = inputDump.match(/(?:^|\n)\s*FocusedWindows:\s*\n((?:\s*displayId=\d+[^\n]*\n?)+)/i)?.[1] || '';
    const focused = first(block, /displayId=0\b/) || first(inputDump, /\bmFocusedWindow\s*[:=]\s*Window\{/);
    const has = s => s ? /\baz\.simplesoft\.dominotelefon\.studio\b/.test(s) : null;
    return {activity:has(top), input:has(focused)};
}
export function assessNativeBack({before, after, documentSame, callbacks, rootVisible, profileVisible}) {
    // "false" means positive evidence that another window owns focus.
    // "null" means this Android version's dump was not understood.
    if (before.activity !== true || before.input !== true) return 'INCONCLUSIVE_SETUP_FOCUS';
    if (after.activity === false && after.input === false) return 'FAILED_LEFT_FOREGROUND';
    if (after.activity !== true || after.input !== true) return 'INCONCLUSIVE_OS_FOCUS';
    if (documentSame !== true) return 'INCONCLUSIVE_WEBVIEW_SESSION';
    if (!Number.isInteger(callbacks) || callbacks < 0) return 'INCONCLUSIVE_CALLBACK';
    if (callbacks === 0) return 'INCONCLUSIVE_NO_NATIVE_CALLBACK';
    if (callbacks !== 1) return 'FAILED_DUPLICATE_CALLBACK';
    if (rootVisible !== true || profileVisible !== false) return 'FAILED_WRONG_SCREEN';
    return 'PASS';
}
