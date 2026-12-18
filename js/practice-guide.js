import { translations } from './translations.js';

const key = 'domino.practiceDifficulty.v1';
const allowed = new Set(['easy', 'medium', 'hard']);
const copy = {
    az: {
        'practice-settings': 'Məşq ayarları',
        'practice-difficulty': 'Botun səviyyəsi',
        'practice-easy': 'Asan', 'practice-medium': 'Orta', 'practice-hard': 'Çətin',
        'practice-rules': 'Qısa qaydalar', 'practice-close-rules': 'Bağla',
        'practice-telefon-title': 'Telefon 365: qısa qaydalar',
        'practice-101-title': '101: qısa qaydalar',
        'practice-match-ends': 'Daşı, rəqəmi masanın açıq uclarından birinə uyğun gələndə oynayın. İki seçim varsa, ucu özünüz seçin.',
        'practice-telefon-score': 'Telefon rejimində uyğun gedişdən sonra açıq ucların xal cəmi 5-ə bölünəndə xal yığırsınız: məsələn, 2 + 3 = 5.',
        'practice-101-score': '101 rejimində gedişə görə 5-lik xal verilmir. Xallar əl bitəndə hesablanır. Xalı açmaq üçün 13 xal toplamaq lazımdır; xal bir neçə əldə yığıla bilər.',
        'practice-turn-tip': 'Gedə bilmirsinizsə, oyun mümkün olduqda bazardan daş çəkməyi və ya gedişi ötürməyi göstərəcək.',
    },
    en: {
        'practice-settings': 'Practice settings',
        'practice-difficulty': 'Bot difficulty',
        'practice-easy': 'Easy', 'practice-medium': 'Medium', 'practice-hard': 'Hard',
        'practice-rules': 'Quick rules', 'practice-close-rules': 'Close',
        'practice-telefon-title': 'Telefon 365: quick rules',
        'practice-101-title': '101: quick rules',
        'practice-match-ends': 'Play a tile that matches an open end. If two ends are legal, choose the end yourself.',
        'practice-telefon-score': 'In Telefon, an eligible play scores when the open ends total a multiple of five: for example, 2 + 3 = 5.',
        'practice-101-score': '101 does not award All Fives points for a move. The hand is scored at the end. The usual entry threshold is 13 points, which can accumulate over more than one hand.',
        'practice-turn-tip': 'If you cannot play, the game shows when to draw from the boneyard or pass.',
    },
    ru: {
        'practice-settings': 'Настройки тренировки',
        'practice-difficulty': 'Сложность бота',
        'practice-easy': 'Легко', 'practice-medium': 'Средне', 'practice-hard': 'Сложно',
        'practice-rules': 'Краткие правила', 'practice-close-rules': 'Закрыть',
        'practice-telefon-title': 'Телефон 365: краткие правила',
        'practice-101-title': '101: краткие правила',
        'practice-match-ends': 'Ставь кость с подходящим числом на открытый конец. Если подходят два конца, выбери нужный.',
        'practice-telefon-score': 'В «Телефоне» подходящий ход приносит очки, когда сумма значений открытых концов кратна пяти. Например: 2 + 3 = 5.',
        'practice-101-score': 'В «101» за сумму концов очки не дают. Очки считают в конце раздачи. Обычный порог открытия счёта — 13 очков; их можно накопить за несколько раздач.',
        'practice-turn-tip': 'Если ходить нечем, игра подскажет, когда можно взять кость из базара или пропустить ход.',
    },
};

for (const lang of Object.keys(copy)) Object.assign(translations[lang], copy[lang]);

export function getPracticeDifficulty(storage) {
    try {
        const value = storage?.getItem(key);
        return allowed.has(value) ? value : 'easy';
    } catch {
        return 'easy';
    }
}

function localized(tag, id, t, attributes = {}) {
    const el = document.createElement(tag);
    Object.assign(el, attributes);
    el.dataset.i18n = id;
    el.textContent = t(id);
    return el;
}

export function mountPracticeGuide(app) {
    const mount = document.getElementById('account-practice-settings-mount');
    if (!mount || document.getElementById('practice-options')) return;
    const t = (id) => app.t(id);
    let storage;
    try { storage = window.localStorage; } catch { /* available as a session only */ }
    app.quickPracticeDifficulty = getPracticeDifficulty(storage);

    const details = document.createElement('details');
    details.id = 'practice-options';
    details.append(localized('summary', 'practice-settings', t));
    const group = document.createElement('div');
    group.className = 'practice-options-row';
    const label = localized('label', 'practice-difficulty', t, { htmlFor: 'practice-difficulty' });
    const difficulty = document.createElement('select');
    difficulty.id = 'practice-difficulty';
    for (const value of allowed) difficulty.append(localized('option', `practice-${value}`, t, { value }));
    difficulty.value = app.quickPracticeDifficulty;
    difficulty.addEventListener('change', () => {
        if (!allowed.has(difficulty.value)) return;
        app.quickPracticeDifficulty = difficulty.value;
        try { storage?.setItem(key, difficulty.value); } catch { /* keep the session value */ }
    });
    group.append(label, difficulty);
    details.append(group);

    const help = localized('button', 'practice-rules', t, { type: 'button', id: 'practice-rules-open' });
    help.setAttribute('aria-haspopup', 'dialog');
    const dialog = document.createElement('dialog');
    dialog.id = 'practice-rules-dialog';
    dialog.setAttribute('aria-labelledby', 'practice-rules-heading');
    const heading = document.createElement('h2');
    heading.id = 'practice-rules-heading';
    heading.tabIndex = -1;
    const format = document.createElement('p');
    const score = document.createElement('p');
    const turn = document.createElement('p');
    const close = localized('button', 'practice-close-rules', t, { type: 'button', className: 'btn' });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => help.focus());
    help.addEventListener('click', () => {
        const classic = app.getSoloStartMode() === 'classic101';
        heading.textContent = t(classic ? 'practice-101-title' : 'practice-telefon-title');
        format.textContent = t('practice-match-ends');
        score.textContent = t(classic ? 'practice-101-score' : 'practice-telefon-score');
        turn.textContent = t('practice-turn-tip');
        if (!dialog.open) {
            dialog.showModal();
            heading.focus({ preventScroll: true });
            dialog.scrollTop = 0;
        }
    });
    dialog.append(heading, format, score, turn, close);
    document.body.append(dialog);
    const bar = document.createElement('div');
    bar.className = 'practice-help-bar';
    bar.append(details, help);
    mount.append(bar);
}
