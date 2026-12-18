// The offline tester has a separate application id and release cadence.
// Never derive an Android version from a display label or from the wall clock.
export const studioVersionName = '1.23.0-studio-test';
export const studioDefaultCode = 32;
export function studioVersion(versionCode = String(studioDefaultCode)) {
    if (!/^[1-9][0-9]{0,7}$/.test(String(versionCode)) || Number(versionCode) < studioDefaultCode) {
        throw new Error('Studio version code must be an integer ≥ ' + studioDefaultCode);
    }
    return { name: studioVersionName, code: Number(versionCode) };
}
