// Studio design candidate. Viewing the other layout must never change gameplay or player settings.
const labels = {
    az: { team: 'Biz', other: 'Onlar', mate: 'Tərəfdaş', turn: 'Gediş', yours: 'Sizin gedişiniz', goal: 'Hədəf', result: 'Payın nəticəsi', round: 'Raundun nəticəsi', total: 'Hesab', bonus: 'Pay üçün', raw: 'Əldə qalan xal', tiles: 'Qalan daş', win: 'Qalib', before: 'Əvvəl', after: 'İndi', roundsWon: 'Qazanılan raund', draw: 'Bağlı oyun', board: 'Masaya bax', seat: 'Yer', waiting: 'Oyunçular gözlənilir' },
    ru: { team: 'Мы', other: 'Они', mate: 'Напарник', turn: 'Ход', yours: 'Ваш ход', goal: 'Цель', result: 'Итог раздачи', round: 'Итог раунда', total: 'Счёт', bonus: 'За раздачу', raw: 'Очки на руках', tiles: 'Осталось костей', win: 'Победитель', before: 'Было', after: 'Стало', roundsWon: 'Выиграно раундов', draw: 'Игра заблокирована', board: 'Посмотреть стол', seat: 'Место', waiting: 'Ожидание игроков' },
    en: { team: 'Us', other: 'Them', mate: 'Partner', turn: 'Turn', yours: 'Your turn', goal: 'Target', result: 'Hand result', round: 'Round result', total: 'Score', bonus: 'Hand award', raw: 'Pips remaining', tiles: 'Tiles left', win: 'Winner', before: 'Before', after: 'Now', roundsWon: 'Rounds won', draw: 'Blocked board', board: 'View table', seat: 'Seat', waiting: 'Waiting for players' }
};
const lex = app => labels[app.currentLang] || labels.en;
function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
}
const validCount = x => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x)) && Number(x) >= 0;
const display = (a, n) => n === a.humanPlayerIndex ? (a.playerNames?.[n] || a.playerName) : a.playerNames?.[n];

const preferenceKey = 'dominoStudio:tableLayout';
const stylesCopy = {
    az:['Masa görünüşü', 'Klub masası','Əvvəlki masa','Tətbiqi yenidən açandan sonra dəyişəcək.'],
    ru:['Оформление стола', 'Клубный стол','Прежний стол','Изменится после перезапуска приложения.'],
    en:['Table design', 'Club table','Previous table','Applies the next time the app opens.']
};

function studioPreference(app) {
    let saved = '';
    try { saved = localStorage.getItem(preferenceKey); } catch { /* storage is optional */ }
    const panel=document.querySelector('#menu-screen .menu-panel');
    if (!panel || panel.querySelector('.club-preference')) return saved;
    const box=el('details','club-preference');
    const summary=el('summary','');
    const select=el('select','');
    const title=el('label',''); title.htmlFor='club-layout-select';
    select.id=title.htmlFor;
    const club=el('option',''), classic=el('option',''); club.value='club'; classic.value='classic';
    select.append(club,classic); select.value=saved==='classic'?'classic':'club';
    const note=el('small',''); title.append(select); box.append(summary,title,note);
    panel.querySelector('#menu-quit')?.before(box);
    const translate=()=>{
        const w=stylesCopy[app.currentLang] || stylesCopy.en;
        summary.textContent=w[0]; select.setAttribute('aria-label',w[0]);
        club.textContent=w[1]; classic.textContent=w[2]; note.textContent=w[3];
    };
    box.addEventListener('toggle',translate);
    // Game language can change after the menu was created.
    new MutationObserver(translate).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
    translate();
    select.addEventListener('change',()=>{
        try { localStorage.setItem(preferenceKey,select.value); }
        catch { select.value=saved==='classic'?'classic':'club'; select.disabled=true; }
    });
    return saved;
}

export function initClubTable(app) {
    const choice = new URL(location.href).searchParams.get('tableDesign');
    const studio=!!document.querySelector('meta[name="domino-studio-build"]');
    const saved=studio?studioPreference(app):'';
    if (choice !== 'club' && (choice === 'classic' || !studio || saved==='classic')) return null;
    const game = document.getElementById('game-screen');
    if (!game) return null;
    if (game._clubHud) return game._clubHud;
    document.documentElement.classList.add('has-club-table');
    const header = game.querySelector('.game-header');
    const meta = el('div', 'club-meta');
    const goal = el('span', 'club-goal');
    const status = el('span', 'club-turn');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-atomic', 'true');
    meta.append(goal, status);
    const seats = el('div', 'club-seats');
    header.after(meta, seats);
    for (const id of ['opp-left', 'opp-top', 'opp-right']) seats.append(document.getElementById(id));
    const rack = el('div', 'club-rack');
    const hand = game.querySelector('.hand-container');
    const actions = game.querySelector('.action-bar');
    hand.before(rack); rack.append(hand, actions);
    const inspect = el('button','club-inspect');
    inspect.type = 'button'; inspect.hidden = true; inspect.setAttribute('aria-haspopup','dialog');
    header.append(inspect);
    return (game._clubHud = { game, goal, status, inspect });
}

export function updateClubHud(club, app, players, cur) {
    if (!club) return;
    const t = lex(app), hi = app.humanPlayerIndex;
    const target = app.ruleset?.matchTarget;
    const mode = app.mode === 'classic101' ? '101' : 'Telefon';
    const format = app.isTeamMode ? ' · 2×2' : '';
    club.goal.textContent = mode + format + (validCount(target) ? '  ·  ' + t.goal + '\u00a0' + target : '');
    let turn = '';
    if (app.isWaitingInOpenRoom?.(app.currentRoomState)) turn = t.waiting;
    else if (app.gameActive && Number.isInteger(cur) && cur >= 0 && cur < app.playerCount) {
        turn = cur === hi ? t.yours : t.turn + ': ' + (display(app, cur) || (t.seat + ' ' + (cur + 1)));
    }
    if (club.status.textContent !== turn) club.status.textContent = turn;
    club.status.hidden = !turn;
    club.game.classList.toggle('club-ffa', !app.isTeamMode && players.length > 2);
    if (app.isTeamMode) [...document.querySelectorAll('#scores-bar .score-name')].forEach((name, i) => {
        // Preserve the full (localized) roster and profile action; only shorten the visible heading.
        const roster = name.textContent;
        name.textContent = app.getTeam(hi) === i ? t.team : t.other;
        name.setAttribute('aria-label', name.textContent + ': ' + roster);
    });
}

export function decorateClubSeat(club, app, group, index, hi, count, cur) {
    if (!club) return;
    const t = lex(app);
    const tag = el('span', 'club-seat-caption');
    const isMate = app.isTeamMode && app.getTeam(hi) === app.getTeam(index);
    // Number the physical seat exactly as the lobby does, not relative to the local player's screen.
    tag.textContent = isMate ? t.mate : (t.seat + ' ' + (index + 1));
    group.prepend(tag);
    const stock = el('span', 'club-stock', String(count));
    stock.setAttribute('role','img'); stock.setAttribute('aria-label', t.tiles + ': ' + count);
    group.append(stock);
    if (index === cur) group.classList.add('club-seat-playing');
}

// Only use settled totals and the award provided by the rules engine/server.
// Per-player contributions are not in all receipts; never invent them.
// Round wins are NOT points. Pass kind explicitly when adapting legacy round-end.
export function buildClubReceipt(club, renderer, wn, players, fish, bonus, kind) {
    if (!club) return false;
    club.dialog?.close();
    const a = renderer.app, t = lex(a), details = document.getElementById('round-end-details');
    const screen = document.getElementById('round-end-screen');
    const ordinary = kind !== 'round';
    const heading = document.getElementById('round-end-title');
    heading.textContent = ordinary ? t.result : t.round;
    screen.classList.add('club-result');
    const reviewButton=screen.querySelector('.btn-review-toggle');
    reviewButton.setAttribute('aria-label', t.board);
    // Static, single-colour icon (no system emoji variation across phones).
    if (!reviewButton.querySelector('svg')) reviewButton.innerHTML='<svg aria-hidden="true" focusable="false" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12c2.8-4.2 5.9-6.3 9.5-6.3s6.7 2.1 9.5 6.3c-2.8 4.2-5.9 6.3-9.5 6.3s-6.7-2.1-9.5-6.3Z"/><circle cx="12" cy="12" r="2.7"/></svg>';
    const shownName=String(wn || '').replace(/\n/g,' / ');
    const byline = el('p','club-result-lead',fish ? t.draw : shownName ? t.win + ': ' + shownName : '');
    const output = document.createDocumentFragment();
    output.append(byline);
    for (const p of [...players].sort((x, y) => Number(!!y?.isWinner) - Number(!!x?.isWinner))) {
        const row = el('section', 'detail-row club-result-row' + (p.isWinner ? ' round-end-winner-row' : ''));
        const name = el('h3', 'club-result-name', String(p.name ?? '').split('\n').filter(Boolean).join(' / '));
        const score = el('strong', 'club-total', validCount(p.score) ? String(p.score) : '—');
        score.setAttribute('aria-label', t.total + ': ' + score.textContent);
        row.append(name, score);
        if (!ordinary && validCount(p.roundWins)) row.append(el('span','club-ledger',t.roundsWon + ': ' + p.roundWins));
        if (ordinary && p.isWinner && validCount(bonus)) {
            if (a.mode === 'telefon' && validCount(p.score) && Number(p.score) >= Number(bonus)) {
                const eq = el('div', 'club-ledger club-equation');
                eq.setAttribute('aria-label', t.before + ': ' + (Number(p.score)-Number(bonus)) + '; ' + t.bonus + ': +' + bonus + '; ' + t.after + ': ' + p.score);
                eq.append(el('span','',t.before + ' ' + (Number(p.score)-Number(bonus))), el('b','', '+ ' + bonus + ' · ' + t.bonus), el('span','', '= ' + p.score));
                row.append(eq);
            } else row.append(el('span','club-ledger',t.bonus + ': +' + bonus));
        }
        if (ordinary && !p.isWinner && validCount(p.handPoints)) row.append(el('span','club-ledger',t.raw + ': ' + p.handPoints));
        const hands = Array.isArray(p.leftoverHands) ? p.leftoverHands : [];
        if (ordinary && hands.some(h => Array.isArray(h) && h.length)) {
            const tray = el('div', 'club-remainders');
            for (const hand of hands) {
                if (!Array.isArray(hand) || !hand.length) continue;
                const pile = el('div', 'club-remainder-hand');
                const ids = [];
                for (const tile of hand) {
                    if (!Number.isInteger(tile?.a) || !Number.isInteger(tile?.b)) continue;
                    const stone = renderer.createTileEl(tile.a, tile.b, 'horizontal', true);
                    stone.setAttribute('aria-hidden', 'true'); pile.append(stone); ids.push(tile.a + ':' + tile.b);
                }
                if (ids.length) {
                    pile.setAttribute('role', 'img'); pile.setAttribute('aria-label', t.tiles + ': ' + ids.join(', ')); tray.append(pile);
                }
            }
            if (tray.children.length) row.append(tray);
        }
        output.append(row);
    }
    const next = {az: ['Növbəti pay avtomatik başlayacaq.', 'Növbəti payı gözləyirik.'], ru: ['Следующая раздача начнётся автоматически.', 'Ждём следующую раздачу.'], en: ['The next deal starts automatically.', 'Waiting for the next deal.']};
    output.append(el('p','club-result-next',(next[a.currentLang] || next.en)[a.network?.isMultiplayer ? 1 : 0]));
    details.replaceChildren(output);
    return true;
}

const inspectCopy = {
    az:['Böyüt','Masanı böyüt','Gediş etmək üçün masaya qayıdın.','Qayıt'],
    ru:['Увеличить','Стол крупным планом','Чтобы сделать ход, вернитесь за стол.','Вернуться'],
    en:['Zoom','Table close-up','Return to the table to play a tile.','Return']
};
// A deliberately read-only inspection surface. Never scale the interactive board: renderer,
// hitboxes, and flights keep the same coordinate system throughout selection/confirmation.
export function syncClubInspector(club, renderer, board) {
    if (!club) return;
    const copy = inspectCopy[renderer.app.currentLang] || inspectCopy.en;
    const button=club.inspect, nodes=board?.nodes || [];
    const key = nodes.length + ':' + (nodes.at(-1)?.tile?.id ?? '');
    if (club.snapshot !== key && club.dialog?.open) club.dialog.close();
    club.snapshot=key;
    club.board=board;
    button.hidden = nodes.length < 14 || typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal;
    if (button.textContent !== copy[0]) { button.textContent = copy[0]; button.setAttribute('aria-label',copy[1]); }
    if (button.hidden || button.onclick) return;
    button.onclick=e=>{
        e.stopPropagation();
        if (!club.board || club.dialog?.open) return;
        const words=inspectCopy[renderer.app.currentLang] || inspectCopy.en;
        const dialog=el('dialog','club-inspect-dialog'); club.dialog=dialog;
        const title=el('h2','',words[1]); title.id='club-inspect-title';
        dialog.setAttribute('aria-labelledby',title.id);
        const close=el('button','',words[3]); close.type='button'; close.autofocus=true;
        close.onclick=()=>dialog.close();
        const bar=el('div','club-inspect-bar'); bar.append(title,close);
        const hint=el('p','',words[2]);
        const scroller=el('div','club-inspect-scroll'); scroller.tabIndex=0;
        const field=el('div','club-inspect-field'); scroller.append(field);
        const items=club.board.nodes.filter(n=>Number.isFinite(n.x)&&Number.isFinite(n.y));
        if (!items.length) return;
        const dims=n=> n.orientation==='horizontal' ? [66,34] : [34,66];
        const xMin=Math.min(...items.map(n=>n.x-dims(n)[0]/2));
        const yMin=Math.min(...items.map(n=>n.y-dims(n)[1]/2));
        const xMax=Math.max(...items.map(n=>n.x+dims(n)[0]/2));
        const yMax=Math.max(...items.map(n=>n.y+dims(n)[1]/2));
        const pad=12;
        field.style.width=(xMax-xMin+pad*2)+'px'; field.style.height=(yMax-yMin+pad*2)+'px';
        items.forEach(n=>{
            const first=n.displayA??n.tile.a,second=n.displayB??n.tile.b;
            const stone=renderer.createTileEl(first,second,n.orientation);
            stone.setAttribute('role','img'); stone.setAttribute('aria-label',first+' : '+second);
            const [w,h]=dims(n); stone.style.width=w+'px'; stone.style.height=h+'px';
            stone.style.left=(n.x-xMin+pad-w/2)+'px'; stone.style.top=(n.y-yMin+pad-h/2)+'px';
            field.append(stone);
        });
        dialog.append(bar,hint,scroller); document.body.append(dialog);
        dialog.addEventListener('close',()=>{dialog.remove();club.dialog=null; if(!button.hidden)button.focus({preventScroll:true});},{once:true});
        dialog.showModal();
        const last=items.at(-1); // Open on the most recent committed contact, not an empty corner.
        scroller.scrollLeft=last.x-xMin+pad-scroller.clientWidth/2;
        scroller.scrollTop=last.y-yMin+pad-scroller.clientHeight/2;
    };
}
