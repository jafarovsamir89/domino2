const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../js/app.js'), 'utf8');
const body = source.slice(source.indexOf('class DominoGame {'), source.indexOf('\nlet game = null;'));

function fixture() {
    const storage = new Map();
    const sent = [], visible = [];
    const browser = { onLine: false };
    const identity = { playerId: 'alpha', token: 'token-alpha', verifiedId: 'alpha' };
    const DominoGame = vm.runInNewContext(body + '\nDominoGame', {
        navigator: browser,
        debugLog() {},
        localforage: {
            getItem: async key => storage.get(key),
            setItem: async (key, rows) => storage.set(key, rows)
        }
    });
    const game = Object.assign(Object.create(DominoGame.prototype), {
        account: {
            getPlatformAuthToken: () => identity.token,
            platformRequest: async (endpoint, options) => {
                assert.equal(endpoint, '/platform/game-token');
                assert.equal(options.credentials, 'omit');
                assert.equal(options.headers.Authorization, 'Bearer ' + identity.token);
                return { player: { id: identity.verifiedId } };
            },
            sendDirectMessage: async (...args) => {
                sent.push(args);
                return { item: { id: 'server-id' } };
            }
        },
        getCurrentAccountPlayerId: () => identity.playerId,
        hasAuthenticatedAccount: () => true,
        socialCenterView: 'conversation',
        accountMessagesState: {
            activePlayerId: 'bravo',
            messages: [{ id: 'temp-one', localStatus: 'pending' }]
        },
        applyRealtimeDirectMessage: item => visible.push(item),
        renderAccountMessagesPanel() {},
        t: key => key
    });
    return { game, sent, visible, storage, identity, browser };
}

test('offline text is owned by the authenticated profile and resumes with its original client message ID', async () => {
    const f = fixture();
    const queued = await f.game.sendOrQueueChatText('alpha', 'bravo', 'one', 'temp-one');
    assert.equal(queued.queued, true);
    assert.equal(f.storage.get('chat_outbox_alpha')[0].tempId, 'temp-one');
    assert.equal(f.sent.length, 0);
    f.browser.onLine = true;
    await Promise.all([f.game.processOfflineOutbox(), f.game.processOfflineOutbox()]);
    await f.game.processOfflineOutbox();
    assert.deepEqual(f.sent, [['bravo', 'one', 'temp-one', 'token-alpha']]);
    assert.equal(f.visible.length, 1);
    assert.equal(f.storage.get('chat_outbox_alpha').length, 0);
});

test('a stale displayed profile cannot replay its queue with a different account token', async () => {
    const f = fixture();
    await f.game.sendOrQueueChatText('alpha', 'bravo', 'private', 'temp-one');
    f.browser.onLine = true;
    f.identity.token = 'token-charlie';
    f.identity.verifiedId = 'charlie';
    await f.game.processOfflineOutbox();
    assert.equal(f.sent.length, 0);
    assert.equal(f.storage.get('chat_outbox_alpha').length, 1);
});

test('a connection recovery during token verification is retried when the original replay becomes idle', async () => {
    const f = fixture();
    await f.game.sendOrQueueChatText('alpha', 'bravo', 'private', 'temp-one');
    f.browser.onLine = true;
    f.identity.token = 'token-charlie';
    let announceVerification, releaseOld, announceSent;
    const begun = new Promise(resolve => { announceVerification = resolve; });
    const old = new Promise(resolve => { releaseOld = resolve; });
    const sent = new Promise(resolve => { announceSent = resolve; });
    f.game.account.platformRequest = async (_path, options) => {
        if (options.headers.Authorization === 'Bearer token-charlie') {
            announceVerification();
            return old;
        }
        return { player: { id: 'alpha' } };
    };
    f.game.applyRealtimeDirectMessage = announceSent;
    const originalReplay = f.game.processOfflineOutbox();
    await begun;
    f.identity.token = 'token-alpha';
    await f.game.processOfflineOutbox();
    releaseOld({ player: { id: 'charlie' } });
    await originalReplay;
    await sent;
    assert.deepEqual(f.sent, [['bravo', 'private', 'temp-one', 'token-alpha']]);
    assert.equal(f.storage.get('chat_outbox_alpha').length, 0);
});

test('after authoritative HTTP 403 the text is discarded from the queue and the failed state is visible', async () => {
    const f = fixture();
    await f.game.sendOrQueueChatText('alpha', 'bravo', 'private', 'temp-one');
    f.browser.onLine = true;
    let attempts = 0;
    f.game.account.sendDirectMessage = async () => { attempts++; throw Object.assign(new Error('blocked'), {status:403}); };
    await f.game.processOfflineOutbox();
    await f.game.processOfflineOutbox();
    assert.equal(attempts, 1);
    assert.equal(f.storage.get('chat_outbox_alpha').length, 0);
    assert.equal(f.game.accountMessagesState.deliveryNotice, 'chat-offline-rejected');
    assert.equal(f.game.accountMessagesState.messages[0].localStatus, 'rejected');
});

test('Android packages the same outbox and translations as web', () => {
    for (const file of ['js/app.js', 'js/account.js', 'js/translations.js', 'css/style.css']) {
        assert(fs.readFileSync(path.join(__dirname, '../..', file))
            .equals(fs.readFileSync(path.join(__dirname, '../../www', file))), file);
    }
});
