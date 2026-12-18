// Local, decorative gift art. The catalog remains the authority for ownership and price.
const motifs = {
    gift_001: ['steam', '#ffbd73', 'M28 51Q13 35 29 20T31 1 M49 48Q34 33 50 17T52 0 M70 51Q55 35 71 20T73 1'],
    gift_002: ['beads', '#fbb98a', '<ellipse cx="50" cy="53" rx="40" ry="34" stroke-width="5" stroke-dasharray="1 8" transform="rotate(-26 50 53)"/>'],
    gift_003: ['regal', '#ffda79', 'M50 3v18M41 12h18 M15 27v12M9 33h12 M81 26v14M74 33h14 M16 72l13 10M84 72L71 82'],
    gift_004: ['bloom', '#ff92a2', 'M50 19c-16-26-43-3-29 16l29 33 29-33C93 16 66-7 50 19ZM14 67l9 13-9 13-9-13ZM86 61l9 13-9 13-9-13Z'],
    gift_005: ['dial', '#a6c8ff', '<circle cx="50" cy="52" r="43" stroke-dasharray="1 6"/><path d="M50 1v15m0 72v12M0 52h11m78 0h11"/>'],
    gift_006: ['ember', '#ffae70', 'M18 67q-8-17 4-30-1 12 9 18 M78 60q18-12 10-29-4 11-12 12 M39 15l4 7-4 8-4-8Z M55 2l5 8-5 9-5-9Z'],
    gift_007: ['frost', '#a9f2ff', 'M23 13v26m-11-20 22 14m0-14L12 33 M79 9v27M68 15l22 14m0-14L68 29 M27 66v19m-8-14 16 10m0-10L19 81 M78 67v23m-10-17 20 12m0-12L68 85'],
    gift_008: ['speed', '#cfacff', 'M3 36h33M13 46h20M2 60h28M62 70h33M68 80h23M57 91h31'],
    gift_009: ['roar', '#ffd46f', 'M50 0v16M20 11l9 14M3 37l14 6M80 11l-9 14M97 37l-14 6M10 79l16-5M90 79l-16-5 M35 91Q50 101 65 91'],
    gift_010: ['regal', '#e8c58a', 'M22 10v14m-7-7h14M78 29V8m-10 11h20M13 62l9 7-9 7-9-7m83-7 9 7-9 7-9-7'],
    gift_011: ['bubbles', '#f1ce9f', '<circle cx="21" cy="29" r="5"/><circle cx="30" cy="14" r="3"/><circle cx="72" cy="20" r="6"/><circle cx="85" cy="10" r="3"/><circle cx="81" cy="42" r="5"/>'],
    gift_012: ['steam', '#bba68e', 'M49 32C71 33 63 20 77 19S82 6 88 2M33 18C58 25 57 10 71 4'],
};
export function giftPresentation(gift, t) {
    const key = [gift?.assetKey, gift?.key].find((value) => Object.hasOwn(motifs, value));
    const [motif, color, shape] = key ? motifs[key] : ['star', '#bda67b', 'M50 7v20M40 17h20 M13 48v16M5 56h16 M87 48v16M79 56h16'];
    const existing = String(gift?.name || '').trim();
    const title = key && (!existing || /^gift[ _-]?\d+$/i.test(existing)) ? t('gift-studio-' + key) : existing || t('gift-button');
    return { motif, color, shape, title };
}
export function makeGiftArt(gift, t, stillPath) {
    const { motif, color, shape } = giftPresentation(gift, t);
    const art = document.createElement('span');
    art.className = 'gift-art';
    art.dataset.motif = motif;
    art.style.setProperty('--gift-accent', color);
    art.setAttribute('aria-hidden', 'true');
    const field = document.createElement('span');
    field.className = 'gift-art-field';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('class', 'gift-art-motif');
    svg.innerHTML = shape.startsWith('<') ? shape : '<path d="' + shape + '"/>';
    const img = document.createElement('img');
    img.className = 'gift-art-object';
    img.alt = '';
    img.decoding = 'async';
    if (!stillPath) {
        art.classList.add('gift-art--fallback');
        art.append(field, svg);
        return art;
    }
    img.src = stillPath;
    img.addEventListener('error', () => { img.remove(); art.classList.add('gift-art--fallback'); }, { once: true });
    art.append(field, svg, img);
    return art;
}
