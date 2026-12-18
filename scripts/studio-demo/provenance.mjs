// Package-time only. Do not ship the checkout path, author, remote or host name.
import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';

export function studioSourceRevision(projectRoot) {
    try {
        const env = {...process.env, GIT_OPTIONAL_LOCKS:'0'};
        for (const name of ['GIT_DIR','GIT_INDEX_FILE','GIT_WORK_TREE','GIT_COMMON_DIR']) delete env[name];
        const git = (...args) => execFileSync('git',['-C',projectRoot,...args],
            {env,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:4000,maxBuffer:262144}).trim();
        // ZIP extracts may live under an unrelated checkout. Never inherit its HEAD.
        if (realpathSync(git('rev-parse','--show-toplevel')) !== realpathSync(projectRoot)) return 'unknown';
        const sha = git('rev-parse','--verify','HEAD^{commit}');
        if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) return 'unknown';
        // Reject modified tracked files and untracked extra inputs that could enter the staged APK.
        if (git('status','--porcelain=v1','--untracked-files=no')) return 'unknown';
        if (git('ls-files','--others','--','www')) return 'unknown';
        if (git('ls-files','--others','--exclude-standard','--','android','scripts','package.json','package-lock.json')) return 'unknown';
        return sha;
    } catch { return 'unknown'; }
}
export function studioBuildTimestamp(epoch = process.env.SOURCE_DATE_EPOCH, now = Date.now()) {
    if (epoch !== undefined && !/^(?:0|[1-9][0-9]{0,9})$/.test(String(epoch))) {
        throw Error('Invalid SOURCE_DATE_EPOCH');
    }
    return new Date(epoch === undefined ? now : Number(epoch)*1000).toISOString();
}
