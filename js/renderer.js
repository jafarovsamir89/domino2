import { focusNamedOverlay } from './overlay-keyboard.js';
import { KonvaBoardRenderer, getBoardFrameInsets } from './konvaBoardRenderer.js?v=club-board-9';

import { initClubTable, updateClubHud, decorateClubSeat, buildClubReceipt, syncClubInspector } from './club-table.js';
import { CLUB_TABLES, isEquippableTileSkin } from './cosmetics-catalog.js';
const gradedTableSurfaces = new Set(CLUB_TABLES.map(cover => cover.assetUrl));

const gsap = window.gsap;
const END_TARGET_SIZE = 44;
const END_TARGET_GAP = 4;

function boardDisplayName(app, value, fallback) {
    const label = String(value || fallback).trim();
    // The local bot labels are seat names, not human first and last names.
    if (/^(?:bot|бот) [1-4]$/iu.test(label)) return label;
    return app?.getFirstNameDisplayName?.(label, fallback) || label;
}

function isKonvaBoardEnabled() {
    try {
        const url = new URL(window.location.href);
        const queryFlag = url.searchParams.get('konvaBoard');

        if (queryFlag === '1') {
            window.localStorage?.setItem('dominoKonvaBoard', 'true');
            return true;
        }

        if (queryFlag === '0') {
            window.localStorage?.setItem('dominoKonvaBoard', 'false');
            return false;
        }

        const stored = window.localStorage?.getItem('dominoKonvaBoard');
        if (stored === 'false') return false;
        if (stored === 'true') return true;

        if (window.DOMINO_KONVA_BOARD_ENABLED === false) return false;
        return true;
    } catch {
        return true;
    }
}

export class Renderer {
    constructor(app) {
        this.app = app;
        this.clubTable = initClubTable(app);
        this.boardEl = document.getElementById('board');
        this.boardContainerEl = document.getElementById('board-container');
        this.handEl = document.getElementById('player-hand');
        this.scoresEl = document.getElementById('scores-bar');
        this.messageEl = document.getElementById('message-area');
        this.roundInfoEl = document.getElementById('round-info');
        this.stakeInfoEl = document.getElementById('stake-info');
        this.boneyardInfoEl = document.getElementById('boneyard-info');
        this.boneyardVisual = document.getElementById('boneyard-visual');
        if (this.boneyardVisual) this.boardContainerEl?.append(this.boneyardVisual);
        this.roundStageBannerEl = document.getElementById('round-stage-banner');
        this.drawBtn = document.getElementById('draw-btn');
        this.passBtn = document.getElementById('pass-btn');
        this._pendingBoardTileTravel = null;
        this._activeTileTravel = null;
        this._batchTileTravels = new Map();
        this._activeDomTravels = new Map();
        this._animatedBoardTileIds = new Set();
        this._lastAnimatedBoardTileId = null;
        this._timeoutForfeitCountdownTimer = null;
        this._konvaBoardRenderer = null;
        this._konvaBoardDisabled = false;
        this._konvaBoardMounted = false;
    }

    renderRoundStage(stage = {}) {
        if (!this.roundStageBannerEl) {
            this.roundStageBannerEl = document.getElementById('round-stage-banner');
        }
        if (!this.roundStageBannerEl) return;

        const phase = stage.phase || '';
        const title = stage.title || '';
        const subtitle = stage.subtitle || '';
        const tile = stage.tile;

        this.roundStageBannerEl.className = 'round-stage-overlay';
        if (phase) {
            this.roundStageBannerEl.classList.add(`stage-${phase}`);
        }

        const titleEl = this.roundStageBannerEl.querySelector('.stage-title');
        const subtitleEl = this.roundStageBannerEl.querySelector('.stage-subtitle');
        const graphicEl = this.roundStageBannerEl.querySelector('.stage-tile-graphic');

        if (titleEl) titleEl.textContent = title;
        if (subtitleEl) subtitleEl.textContent = subtitle;

        if (graphicEl) {
            graphicEl.innerHTML = '';
            graphicEl.style.display = 'none';

            if (tile) {
                graphicEl.style.display = '';
                const tileNode = this.createTileEl(tile.a, tile.b, tile.a === tile.b ? 'vertical' : 'horizontal', false, tile.id);
                tileNode.classList.add('domino-tile-stage');
                graphicEl.appendChild(tileNode);
            }
        }

        this.roundStageBannerEl.style.display = 'flex';
        this.roundStageBannerEl.classList.add('visible');

        // Also sync the input-locked class on hand container
        const handContainer = this.handEl?.parentElement || document.querySelector('.hand-container');
        if (handContainer) {
            if (stage.blocksInput || phase === 'final-move' || phase === 'counting') {
                handContainer.classList.add('input-locked');
            } else {
                handContainer.classList.remove('input-locked');
            }
        }
    }

    clearRoundStage() {
        if (!this.roundStageBannerEl) {
            this.roundStageBannerEl = document.getElementById('round-stage-banner');
        }
        if (this.roundStageBannerEl) {
            this.roundStageBannerEl.classList.remove('visible');
            setTimeout(() => {
                if (!this.roundStageBannerEl.classList.contains('visible')) {
                    this.roundStageBannerEl.style.display = 'none';
                }
            }, 300);
        }

        const handContainer = this.handEl?.parentElement || document.querySelector('.hand-container');
        if (handContainer) {
            handContainer.classList.remove('input-locked');
        }
    }

    setTableSkin(assetUrl) {
        const skinValue = assetUrl ? `url("${assetUrl}")` : 'none';
        const target = document.getElementById('game-screen') || document.documentElement;
        target.style.setProperty('--table-skin-image', skinValue);
        target.classList.toggle('is-classic-felt', !assetUrl || assetUrl === CLUB_TABLES.find(skin => skin.key === 'table_skin_default')?.assetUrl);
        // Archived owners keep their actual artwork; unlike the authored collection,
        // that art can be nearly white. Do not print a pale scoreboard directly on it.
        target.classList.toggle('has-ungraded-cover', Boolean(assetUrl) && !gradedTableSurfaces.has(assetUrl));
        if (window.DOMINO_DEBUG_RENDERER === true) {
            console.debug('[Renderer] setTableSkin', {
                assetUrl,
                skinValue: target.style.getPropertyValue('--table-skin-image')
            });
        }
    }

    setTileSkin(skin) {
        const root = document.documentElement;
        const key = isEquippableTileSkin(skin) ? skin : '';
        if (key === (root.dataset.dominoTileSkin || '')) return key;
        if (key) root.dataset.dominoTileSkin = key;
        else delete root.dataset.dominoTileSkin;

        // DOM inherits the palette instantly; repaint canvas without resetting a flight.
        const displayedBoard = this._konvaBoardRenderer?.lastBoard;
        if (displayedBoard) this.renderBoard(displayedBoard);
        return key;
    }

    pipLayout(v, orient = 'horizontal') {
        const layouts = {
            0: [],
            1: [4],
            2: [2, 6],
            3: [2, 4, 6],
            4: [0, 2, 6, 8],
            5: [0, 2, 4, 6, 8],
            6: orient === 'vertical' ? [0, 2, 3, 5, 6, 8] : [0, 1, 2, 6, 7, 8],
        };
        return layouts[v] || [];
    }

    createTileEl(a, b, orient = 'horizontal', small = false, id = null) {
        const el = document.createElement('div');
        el.className = `tile stone-face ${orient}${small ? ' small' : ''}`;
        if (id) el.dataset.tileId = id;

        let halfIdx = 0;
        for (const v of [a, b]) {
            const half = document.createElement('div');
            half.className = 'tile-half';
            const pos = this.pipLayout(v, orient);
            for (let i = 0; i < 9; i++) {
                const p = document.createElement('div');
                p.className = pos.includes(i) ? 'pip' : 'pip hidden';
                half.appendChild(p);
            }
            el.appendChild(half);
            if (halfIdx === 0) {
                const d = document.createElement('div');
                d.className = 'tile-divider';
                el.appendChild(d);
            }
            halfIdx++;
        }
        return el;
    }

    getBankIconMarkup() {
        return `
            <span class="stake-info-bank-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
                    <path d="M12 2 3 6v2h18V6l-9-4Zm-7 8v8h2v-8H5Zm4 0v8h2v-8H9Zm4 0v8h2v-8h-2Zm4 0v8h2v-8h-2ZM3 20v2h18v-2H3Z"/>
                </svg>
            </span>`;
    }

    renderOpponentHands(hands, hi, playersOrNames, cur = -1) {
        const gs = document.getElementById('game-screen');
        if (gs) gs.dataset.boardSeats = String(hands.length);
        document.getElementById('opp-top').innerHTML = '';
        document.getElementById('opp-left').innerHTML = '';
        document.getElementById('opp-right').innerHTML = '';
        document.getElementById('opp-top').classList.remove('active-turn');
        document.getElementById('opp-left').classList.remove('active-turn');
        document.getElementById('opp-right').classList.remove('active-turn');

        for (let i = 0; i < hands.length; i++) {
            if (i === hi) continue;
            const playerRef = Array.isArray(playersOrNames) ? (playersOrNames[i] || {}) : {};
            const fallbackName = this.app?.playerNames?.[i] || `Player ${i + 1}`;
            const rawLabelText = typeof playerRef === 'string'
                ? playerRef
                : (playerRef?.name || playerRef?.displayName || fallbackName);
            const labelText = boardDisplayName(this.app, rawLabelText, fallbackName);
            const playerId = typeof playerRef === 'object'
                ? String(playerRef?.playerId || playerRef?.userId || playerRef?.id || '')
                : '';
            const isBot = Boolean(playerRef?.isBot);
            const g = document.createElement('div');
            g.className = 'opp-hand-group';
            g.style.cssText = 'display:flex;align-items:center;gap:4px;pointer-events:auto;position:relative;z-index:3;';
            const l = document.createElement(playerId && !isBot ? 'button' : 'span');
            l.className = playerId && !isBot ? 'opp-label opp-label-button' : 'opp-label';
            l.textContent = labelText;
            l.title = l.textContent;
            if (playerId && !isBot) {
                l.type = 'button';
                l.style.cssText = 'pointer-events:auto;position:relative;z-index:4;cursor:pointer;';
                l.addEventListener('click', () => {
                    this.app.openPlayerProfileModal({ id: playerId, displayName: labelText, playerId });
                });
            }
            g.appendChild(l);
            const pile = document.createElement('div');
            pile.className = 'opp-tile-pile';
            for (let j = 0; j < (hands[i] || []).length; j++) {
                const t = document.createElement('div');
                t.className = 'opp-tile';
                pile.appendChild(t);
            }
            g.appendChild(pile);

            const casualBot = isBot && this.app?.currentRoomState?.casualBotTable === true;
            if (casualBot || this.app?.isBotTakeoverSeat?.(playerRef)) {
                const takeoverBadge = document.createElement('span');
                takeoverBadge.className = 'opp-bot-badge';
                takeoverBadge.textContent = this.app?.t?.(casualBot ? 'casual-bot-label' : 'bot-takeover-playing') || 'Bot';
                g.appendChild(takeoverBadge);
            }

            decorateClubSeat(this.clubTable, this.app, g, i, hi, (hands[i] || []).length, cur);
            if (hands.length === 4) {
                const relativeSeat = (i - hi + hands.length) % hands.length;
                if (relativeSeat === 1) {
                    g.classList.add('side-seat');
                    pile.classList.add('vertical-pile');
                    const cont = document.getElementById('opp-left');
                    cont.appendChild(g);
                    if (i === cur) cont.classList.add('active-turn');
                } else if (relativeSeat === 2) {
                    const cont = document.getElementById('opp-top');
                    cont.appendChild(g);
                    if (i === cur) cont.classList.add('active-turn');
                } else if (relativeSeat === 3) {
                    g.classList.add('side-seat');
                    pile.classList.add('vertical-pile');
                    const cont = document.getElementById('opp-right');
                    cont.appendChild(g);
                    if (i === cur) cont.classList.add('active-turn');
                }
            } else {
                g.style.margin = '0 10px';
                const cont = document.getElementById('opp-top');
                cont.appendChild(g);
                if (i === cur) cont.classList.add('active-turn');
            }
        }
    }

    getBoardOpenEndChoiceRect(openEnd) {
        if (!openEnd) return null;
        if (this.shouldUseKonvaBoard()) {
            return this._konvaBoardRenderer?.getOpenEndChoiceRect?.(openEnd)
                || this._konvaBoardRenderer?.getOpenEndAnchorRect?.(openEnd)
                || null;
        }
        const tileEl = this.boardEl.querySelector(`.board-layout [data-node-id="${openEnd.nodeId}"] > .board-tile`);
        const rect = tileEl?.getBoundingClientRect?.() || null;
        if (!rect) return null;
        const side = String(openEnd.side || '').trim();
        const offset = Math.max(12, Math.min(26, Math.max(rect.width, rect.height) * 0.38));
        const result = {
            left: rect.left,
            top: rect.top,
            width: 18,
            height: 18
        };
        if (side === 'left') {
            result.left = rect.left - offset;
            result.top = rect.top + rect.height / 2 - 9;
        } else if (side === 'right') {
            result.left = rect.right + offset - 18;
            result.top = rect.top + rect.height / 2 - 9;
        } else if (side === 'top') {
            result.left = rect.left + rect.width / 2 - 9;
            result.top = rect.top - offset;
        } else {
            result.left = rect.left + rect.width / 2 - 9;
            result.top = rect.bottom + offset - 18;
        }
        result.right = result.left + result.width;
        result.bottom = result.top + result.height;
        result.centerX = result.left + result.width / 2;
        result.centerY = result.top + result.height / 2;
        return result;
    }

    getArrowButtonSize() {
        return END_TARGET_SIZE;
    }

    getBoardOpenEndChoicePoint(openEnd, options = {}) {
        if (!openEnd) return null;
        if (this.shouldUseKonvaBoard()) {
            return this._konvaBoardRenderer?.getOpenEndChoicePoint?.(openEnd, options) || null;
        }
        const rect = this.boardEl.querySelector(`.board-layout [data-node-id="${openEnd.nodeId}"] > .board-tile`)?.getBoundingClientRect();
        if (!rect) return null;
        const buttonSize = Math.max(32, Number(options.buttonSize || this.getArrowButtonSize()));
        const radius = buttonSize / 2;
        const gap = Math.max(3, Number(options.gap || END_TARGET_GAP));
        const side = String(openEnd.side || '').trim();
        let x = rect.left + rect.width / 2;
        let y = rect.top + rect.height / 2;
        if (side === 'left') {
            x = rect.left - radius - gap;
        } else if (side === 'right') {
            x = rect.right + radius + gap;
        } else if (side === 'top') {
            x = rect.left + rect.width / 2;
            y = rect.top - radius - gap;
        } else {
            x = rect.left + rect.width / 2;
            y = rect.bottom + radius + gap;
        }
        return {
            x,
            y,
            buttonSize,
            radius,
            side,
            rect,
            nodeId: openEnd.nodeId
        };
    }

    collectBoardTileRects() {
        if (this.shouldUseKonvaBoard()) {
            return Array.from(this._konvaBoardRenderer?.getBoardTileRects?.() || []);
        }
        return Array.from(this.boardEl.querySelectorAll('.board-layout [data-tile-id]'))
            .map((el) => el.getBoundingClientRect?.())
            .filter(Boolean);
    }

    rectIntersectsRect(a, b) {
        return Boolean(a && b
            && a.left < b.right
            && a.right > b.left
            && a.top < b.bottom
            && a.bottom > b.top);
    }

    isSameRectApprox(a, b, epsilon = 2) {
        if (!a || !b) return false;
        const acx = Number(a.centerX ?? (Number(a.left || 0) + Number(a.width || 0) / 2));
        const acy = Number(a.centerY ?? (Number(a.top || 0) + Number(a.height || 0) / 2));
        const bcx = Number(b.centerX ?? (Number(b.left || 0) + Number(b.width || 0) / 2));
        const bcy = Number(b.centerY ?? (Number(b.top || 0) + Number(b.height || 0) / 2));
        return Math.abs(acx - bcx) <= epsilon && Math.abs(acy - bcy) <= epsilon;
    }

    filterArrowCollisionRects(tileRects, sourceRect = null) {
        const rects = Array.isArray(tileRects) ? tileRects.filter(Boolean) : [];
        if (!sourceRect) return rects;
        return rects.filter((rect) => !this.isSameRectApprox(rect, sourceRect));
    }

    countArrowCollisions(point, buttonSize, tileRects = []) {
        const radius = buttonSize / 2;
        const arrowRect = {
            left: point.x - radius,
            top: point.y - radius,
            right: point.x + radius,
            bottom: point.y + radius
        };
        return (Array.isArray(tileRects) ? tileRects : []).reduce((count, rect) => count + (this.rectIntersectsRect(arrowRect, rect) ? 1 : 0), 0);
    }

    getArrowViewportBounds(buttonSize) {
        const radius = buttonSize / 2;
        const gameRect = this.boardContainerEl?.getBoundingClientRect?.() || null;
        const minX = gameRect ? gameRect.left + radius + 8 : radius + 8;
        const maxX = gameRect ? gameRect.right - radius - 8 : window.innerWidth - radius - 8;
        const minY = gameRect ? gameRect.top + radius + 8 : radius + 8;
        const maxY = gameRect ? gameRect.bottom - radius - 8 : window.innerHeight - radius - 8;
        return {
            minX,
            maxX: Math.max(minX, maxX),
            minY,
            maxY: Math.max(minY, maxY)
        };
    }

    clampArrowPointToBounds(point, bounds) {
        return {
            x: Math.min(Math.max(point.x, bounds.minX), bounds.maxX),
            y: Math.min(Math.max(point.y, bounds.minY), bounds.maxY)
        };
    }

    scoreArrowCandidate(candidate, rawPoint, buttonSize, tileRects = [], side = '', bounds = null) {
        const safeBounds = bounds || this.getArrowViewportBounds(buttonSize);
        const clamped = this.clampArrowPointToBounds(candidate, safeBounds);
        const collisions = this.countArrowCollisions(clamped, buttonSize, tileRects);
        const horizontalSide = side === 'left' || side === 'right';
        const normalDelta = horizontalSide ? Math.abs(clamped.x - rawPoint.x) : Math.abs(clamped.y - rawPoint.y);
        const perpendicularDelta = horizontalSide ? Math.abs(clamped.y - rawPoint.y) : Math.abs(clamped.x - rawPoint.x);
        const outOfBoundsPenalty = (candidate.x !== clamped.x || candidate.y !== clamped.y) ? 250 : 0;
        return {
            point: clamped,
            collisions,
            score: (collisions * 1000) + (perpendicularDelta * 20) + (normalDelta * 2) + outOfBoundsPenalty,
            normalDelta,
            perpendicularDelta,
            outOfBoundsPenalty
        };
    }

    adjustArrowPointForCollision(point, buttonSize, tileRects = [], side = '') {
        const rawPoint = {
            x: Number(point?.x || 0),
            y: Number(point?.y || 0)
        };
        const rawRect = point?.rect || null;
        const sourceRect = rawRect ? {
            left: Number(rawRect.left || 0),
            top: Number(rawRect.top || 0),
            right: Number(rawRect.right ?? (Number(rawRect.left || 0) + Number(rawRect.width || 0))),
            bottom: Number(rawRect.bottom ?? (Number(rawRect.top || 0) + Number(rawRect.height || 0))),
            width: Number(rawRect.width || Math.max(0, Number(rawRect.right || 0) - Number(rawRect.left || 0))),
            height: Number(rawRect.height || Math.max(0, Number(rawRect.bottom || 0) - Number(rawRect.top || 0))),
            centerX: Number(rawRect.centerX ?? (Number(rawRect.left || 0) + Number(rawRect.width || 0) / 2)),
            centerY: Number(rawRect.centerY ?? (Number(rawRect.top || 0) + Number(rawRect.height || 0) / 2))
        } : null;
        const relevantTileRects = this.filterArrowCollisionRects(tileRects, sourceRect);
        const bounds = this.getArrowViewportBounds(buttonSize);
        const verticalSide = side === 'top' || side === 'bottom';
        const normalSign = side === 'left' || side === 'top' ? -1 : 1;
        const normalSteps = [0, 8, 16, 24, 32, 40, 52];
        const emergencySteps = [-10, 10, -20, 20, -32, 32, -46, 46, -62, 62];
        const rawClamped = this.clampArrowPointToBounds(rawPoint, bounds);
        const rawCollisions = this.countArrowCollisions(rawClamped, buttonSize, relevantTileRects);
        if (rawCollisions === 0 && rawClamped.x === rawPoint.x && rawClamped.y === rawPoint.y) {
            if (window.DOMINO_DEBUG_BOARD_RENDERER === true) {
                console.debug('[ArrowChoiceCoords]', {
                    side,
                    rawPoint,
                    adjustedPoint: rawClamped,
                    sourceRect,
                    relevantTileRectsCount: relevantTileRects.length,
                    rawCollisions,
                    finalCollisions: rawCollisions,
                    usedEmergencyPerpendicular: false,
                    coordinateSpace: 'viewport'
                });
            }
            return rawClamped;
        }

        const clampNormalOnly = (candidate) => {
            const clamped = { x: candidate.x, y: candidate.y };
            if (verticalSide) {
                clamped.y = Math.min(Math.max(clamped.y, bounds.minY), bounds.maxY);
            } else {
                clamped.x = Math.min(Math.max(clamped.x, bounds.minX), bounds.maxX);
            }
            return clamped;
        };

        const tryNormalAxis = () => {
            for (const normalStep of normalSteps) {
                const candidate = verticalSide
                    ? { x: rawPoint.x, y: rawPoint.y + (normalStep * normalSign) }
                    : { x: rawPoint.x + (normalStep * normalSign), y: rawPoint.y };
                const clamped = clampNormalOnly(candidate);
                const collisions = this.countArrowCollisions(clamped, buttonSize, relevantTileRects);
                const axisStable = verticalSide
                    ? Math.abs(clamped.x - rawPoint.x) <= 1
                    : Math.abs(clamped.y - rawPoint.y) <= 1;
                if (collisions === 0 && axisStable) {
                    return clamped;
                }
            }
            return null;
        };

        const normalAxisPoint = tryNormalAxis();
        if (normalAxisPoint) {
            if (window.DOMINO_DEBUG_BOARD_RENDERER === true) {
                console.debug('[ArrowChoiceCoords]', {
                    side,
                    rawPoint,
                    adjustedPoint: normalAxisPoint,
                    sourceRect,
                    relevantTileRectsCount: relevantTileRects.length,
                    rawCollisions,
                    finalCollisions: this.countArrowCollisions(normalAxisPoint, buttonSize, relevantTileRects),
                    usedEmergencyPerpendicular: false,
                    coordinateSpace: 'viewport'
                });
            }
            return normalAxisPoint;
        }

        let best = null;
        let usedEmergencyPerpendicular = true;
        for (const perpendicularStep of emergencySteps) {
            for (const normalStep of normalSteps) {
                const candidate = verticalSide
                    ? { x: rawPoint.x + perpendicularStep, y: rawPoint.y + (normalStep * normalSign) }
                    : { x: rawPoint.x + (normalStep * normalSign), y: rawPoint.y + perpendicularStep };
                const scored = this.scoreArrowCandidate(candidate, rawPoint, buttonSize, relevantTileRects, side, bounds);
                if (!best || scored.collisions < best.collisions || (scored.collisions === best.collisions && scored.score < best.score)) {
                    best = scored;
                }
            }
        }

        const adjustedPoint = best?.point || rawClamped;
        if (window.DOMINO_DEBUG_BOARD_RENDERER === true) {
            console.debug('[ArrowChoiceCoords]', {
                side,
                rawPoint,
                adjustedPoint,
                sourceRect,
                relevantTileRectsCount: relevantTileRects.length,
                rawCollisions,
                finalCollisions: this.countArrowCollisions(adjustedPoint, buttonSize, relevantTileRects),
                usedEmergencyPerpendicular,
                coordinateSpace: 'viewport'
            });
        }
        return adjustedPoint;
    }

    renderBoneyard(count) {
        if (!this.boneyardVisual) return;
        this.boneyardVisual.innerHTML = '';
        if (!count) return;

        const stack = document.createElement('div');
        stack.className = 'boneyard-stack';
        for (let i = 0; i < Math.min(count, 4); i++) {
            const t = document.createElement('div');
            t.className = 'stack-tile';
            t.style.cssText = `top:${i * 2}px;left:${i}px;`;
            stack.appendChild(t);
        }
        const lbl = document.createElement('div');
        lbl.className = 'boneyard-count';
        lbl.textContent = count;
        this.boneyardVisual.appendChild(stack);
        this.boneyardVisual.appendChild(lbl);
    }

    shouldUseKonvaBoard() {
        return !this._konvaBoardDisabled && isKonvaBoardEnabled() && Boolean(window.Konva);
    }

    ensureKonvaBoardRenderer() {
        if (!this.shouldUseKonvaBoard()) {
            return null;
        }
        if (!this._konvaBoardRenderer) {
            this._konvaBoardRenderer = new KonvaBoardRenderer({
                app: this.app,
                containerEl: this.boardEl,
                boardEl: this.boardEl,
                debug: Boolean(window.DOMINO_DEBUG_BOARD_RENDERER)
            });
        }
        if (!this._konvaBoardMounted) {
            this._konvaBoardRenderer.mount(this.boardEl);
            this._konvaBoardMounted = true;
        }
        return this._konvaBoardRenderer;
    }

    disableKonvaBoardForSession(error) {
        if (this._konvaBoardDisabled) return;
        this._konvaBoardDisabled = true;
        this._konvaBoardMounted = false;
        try {
            this._konvaBoardRenderer?.destroy?.();
        } catch {}
        this._konvaBoardRenderer = null;
        console.warn('[KonvaBoard] Falling back to DOM renderer', error);
    }

    getBoardTileElement(tileId) {
        if (this.shouldUseKonvaBoard()) {
            return this.boardEl.querySelector(`[data-tile-id="${String(tileId)}"]`);
        }
        return this.boardEl.querySelector(`[data-tile-id="${String(tileId)}"]`);
    }

    getBoardOpenEndRect(openEnd) {
        if (this.shouldUseKonvaBoard()) {
            return this._konvaBoardRenderer?.getOpenEndAnchorRect?.(openEnd) || null;
        }
        const wrapper = this.boardEl.querySelector(`.board-layout [data-node-id="${openEnd.nodeId}"]`);
        return wrapper?.getBoundingClientRect?.() || null;
    }

    renderBoard(board) {
        syncClubInspector(this.clubTable, this, board);
        if (this.shouldUseKonvaBoard()) {
            try {
                const renderer = this.ensureKonvaBoardRenderer();
                if (renderer) {
                    if (this._settledSnapshotIds) {
                        this._settledSnapshotIds.forEach(id => renderer.animatedTileIds.add(id));
                        this._settledSnapshotIds = null;
                    }
                    renderer.render(board, {
                        pendingTravel: this._pendingBoardTileTravel,
                        pendingBatch: this._batchTileTravels,
                        animatedBoardTileIds: this._animatedBoardTileIds,
                        lastAnimatedBoardTileId: this._lastAnimatedBoardTileId
                    });
                    this._lastScale = renderer.lastLayout?.scale || this._lastScale;
                    this._lastOx = renderer.lastLayout?.bounds?.originX ?? this._lastOx;
                    this._lastOy = renderer.lastLayout?.bounds?.originY ?? this._lastOy;
                    return;
                }
            } catch (error) {
                this.disableKonvaBoardForSession(error);
            }
        }
        this._settledSnapshotIds = null;
        this.renderBoardDom(board);
    }

    renderBoardDom(board) {
        const bc = document.getElementById('board-container');
        if (!board.nodes.length) {
            this.cancelActiveTileTravel();
            this._lastAnimatedBoardTileId = null;
            this._pendingBoardTileTravel = null;
            this._animatedBoardTileIds.clear();
            this.boardEl.innerHTML = '';
            const ph = document.createElement('div');
            ph.className = 'board-empty-placeholder';
            ph.style.cssText = 'color:var(--text-dim);font-size:0.85rem;text-align:center;padding:40px;width:100%;height:100%;display:flex;align-items:center;justify-content:center;';
            ph.textContent = this.app.t('board-empty');
            this.boardEl.appendChild(ph);
            return;
        }

        this.boardEl.querySelector('.board-empty-placeholder')?.remove();

        let container = this.boardEl.querySelector('.board-layout');
        if (!container) {
            container = document.createElement('div');
            container.className = 'board-layout';
            this.boardEl.appendChild(container);
        }

        let mnX = Infinity;
        let mxX = -Infinity;
        let mnY = Infinity;
        let mxY = -Infinity;

        for (const n of board.nodes) {
            const hw = (n.orientation === 'horizontal' ? 66 : 34) / 2;
            const hh = (n.orientation === 'horizontal' ? 34 : 66) / 2;
            mnX = Math.min(mnX, n.x - hw);
            mxX = Math.max(mxX, n.x + hw);
            mnY = Math.min(mnY, n.y - hh);
            mxY = Math.max(mxY, n.y + hh);
        }

        const { side, vertical, pad, maxScale } = getBoardFrameInsets(bc, board);
        const lw = (mxX - mnX) + pad * 2;
        const lh = (mxY - mnY) + pad * 2;
        const bcRect = bc.getBoundingClientRect();
        const vw = Math.max(bcRect.width - side * 2, 1);
        const vh = Math.max(bcRect.height - vertical * 2, 1);
        const scale = Math.min(vw / lw, vh / lh, maxScale);

        this._lastScale = scale;
        container.style.cssText = `position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(${scale});transform-origin:center center;`;

        const ox = (mxX + mnX) / 2;
        const oy = (mxY + mnY) / 2;
        this._lastOx = ox;
        this._lastOy = oy;
        const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
        const useGsap = !!gsap && !reduceMotion;
        const pendingTravel = this._pendingBoardTileTravel;

        const existingWrappers = new Map();
        for (const wrapper of container.children) {
            const tileId = wrapper.querySelector('[data-tile-id]')?.dataset.tileId;
            if (tileId) {
                existingWrappers.set(tileId, wrapper);
            }
        }

        const last = board.nodes.length - 1;
        for (let i = 0; i < board.nodes.length; i++) {
            const n = board.nodes[i];
            const tileId = String(n.tile.id);
            let wrapper = existingWrappers.get(tileId);
            
            if (!wrapper) {
                wrapper = document.createElement('div');
                wrapper.dataset.nodeId = String(i);
                wrapper.style.cssText = `position:absolute;left:${n.x - ox}px;top:${n.y - oy}px;`;
                
                const el = this.createTileEl(n.displayA, n.displayB, n.orientation, false, n.tile.id);
                el.classList.add('board-tile');
                
                const alreadyAnimated = this._animatedBoardTileIds.has(n.tile.id);
                if (pendingTravel?.tileId === n.tile.id || this._batchTileTravels.has(tileId)) {
                    el.style.visibility = 'hidden';
                } else if (i === last && board.nodes.length > 1 && !alreadyAnimated) {
                    if (useGsap && this._lastAnimatedBoardTileId !== n.tile.id) {
                        this.animateBoardTileEntry(wrapper);
                        this._lastAnimatedBoardTileId = n.tile.id;
                    } else if (!reduceMotion) {
                        el.classList.add('just-played');
                    }
                    this._animatedBoardTileIds.add(n.tile.id);
                }
                
                if (i === board.crossNodeId && board.crossSidesClosed >= 2) {
                    el.classList.add('telephone-highlight');
                }
                wrapper.appendChild(el);
                container.appendChild(wrapper);
            } else {
                wrapper.style.cssText = `position:absolute;left:${n.x - ox}px;top:${n.y - oy}px;`;
                wrapper.dataset.nodeId = String(i);
                const el = wrapper.querySelector('.board-tile');
                if (el) {
                    el.className = `tile stone-face ${n.orientation} board-tile`;
                    if (i === board.crossNodeId && board.crossSidesClosed >= 2) {
                        el.classList.add('telephone-highlight');
                    }
                }
            }
        }

        for (const [tileId, wrapper] of existingWrappers) {
            if (!board.nodes.some(n => String(n.tile.id) === tileId)) {
                wrapper.remove();
            }
        }

    }

    animateBoardTileEntry(wrapper) {
        if (!wrapper) return;

        gsap.fromTo(
            wrapper,
            { opacity: 0, scale: 0.45, y: -10 },
            {
                opacity: 1,
                scale: 1,
                y: 0,
                duration: 0.42,
                ease: 'back.out(1.9)',
                clearProps: 'transform,opacity'
            }
        );
    }

    settleBoardSnapshot(board) {
        // A saved/reconnected board is a photograph of state, not a new move.
        this.cancelActiveTileTravel();
        this._pendingBoardTileTravel = null;
        this._settledSnapshotIds = new Set(board.nodes.map(node => node.tile.id));
        this._animatedBoardTileIds = new Set(this._settledSnapshotIds);
    }

    // Stage every destination before the one authoritative board render. The
    // paired trajectories never perform moves or adjust points themselves.
    stageTileBatch(entries) {
        this._batchTileTravels.clear();
        for (const item of entries) this._batchTileTravels.set(item.tileId, item);
    }

    animateTileTravel(tileId, { onContact, delayMs = 0, combo = false } = {}) {
        const pending = this._batchTileTravels.get(tileId) ||
            (this._pendingBoardTileTravel?.tileId === tileId ? this._pendingBoardTileTravel : null);
        let contacted = false;
        const contact = () => {
            if (contacted) return;
            contacted = true;
            if (!document.hidden) onContact?.();
        };
        if (!pending) { contact(); return Promise.resolve(); }
        this._batchTileTravels.delete(tileId);
        if (this._pendingBoardTileTravel === pending) this._pendingBoardTileTravel = null;
        const { sourceRect, sourceNode } = pending;

        if (this.shouldUseKonvaBoard()) {
            const konvaRenderer = this._konvaBoardRenderer;
            if (konvaRenderer?.lastContext?.pendingTravel === pending) konvaRenderer.lastContext.pendingTravel = null;
            if (konvaRenderer?.animateTileTravel) {
                return konvaRenderer.animateTileTravel(tileId, sourceRect, sourceNode, { contact, delayMs, combo });
            }
            this.revealBoardTile(tileId);
            contact();
            return Promise.resolve();
        }

        const skip = () => {
            this.revealBoardTile(tileId);
            contact();
            return Promise.resolve();
        };
        const targetEl = this.getBoardTileElement(tileId);
        const targetRect = targetEl?.getBoundingClientRect();
        const isOnscreen = (rect) => rect &&
            [rect.left, rect.top, rect.width, rect.height].every(Number.isFinite) &&
            rect.width > 0 && rect.height > 0 &&
            rect.left + rect.width / 2 >= 0 && rect.left + rect.width / 2 <= window.innerWidth &&
            rect.top + rect.height / 2 >= 0 && rect.top + rect.height / 2 <= window.innerHeight;
        if (!gsap || document.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ||
            !isOnscreen(sourceRect) || !isOnscreen(targetRect)) return skip();
        const dx = targetRect.left + targetRect.width / 2 - sourceRect.left - sourceRect.width / 2;
        const dy = targetRect.top + targetRect.height / 2 - sourceRect.top - sourceRect.height / 2;
        const distance = Math.hypot(dx, dy);
        if (distance < 4 || !document.body) return skip();

        // Use the placed face and tile-sized target, not a seat-wide source rack.
        const realSource = sourceNode?.classList?.contains('tile');
        const sourceOrientation = realSource ? sourceNode.dataset.orientation : '';
        const targetOrientation = targetEl.dataset.orientation;
        const swapAxes = Boolean(sourceOrientation && targetOrientation && sourceOrientation !== targetOrientation);
        const turn = swapAxes ? (targetOrientation === 'horizontal' ? 90 : -90) : 0;
        const scaleX = realSource ? (swapAxes ? sourceRect.height : sourceRect.width) / targetRect.width : 1;
        const scaleY = realSource ? (swapAxes ? sourceRect.width : sourceRect.height) / targetRect.height : 1;
        const clone = this.createTravelClone(targetEl);
        clone.classList.remove('board-tile');
        clone.classList.add('domino-set-toss');
        clone.removeAttribute('data-tile-id');
        clone.setAttribute('aria-hidden', 'true');
        clone.dataset.tileToss = '';
        Object.assign(clone.style, {
            position: 'fixed', left: `${targetRect.left}px`, top: `${targetRect.top}px`,
            width: `${targetRect.width}px`, height: `${targetRect.height}px`, boxSizing: 'border-box',
            margin: '0', zIndex: '220', pointerEvents: 'none', transformOrigin: 'center',
            visibility: 'visible', opacity: '1',
            transition: 'none', willChange: 'transform'
        });

        const state = { progress: 0 };
        const lift = Math.min(26, Math.max(8, distance * .085));
        const wobble = Math.min(8, Math.max(3, distance / 55)) * (dx < 0 ? -1 : 1);
        const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
        const duration = combo ? .19 : mobile ? Math.min(.26, Math.max(.17, distance / 1650))
            : Math.min(.29, Math.max(.18, distance / 1500));
        const renderFrame = () => {
            if (state.progress >= 1) { clone.style.transform = 'none'; contact(); return; }
            const t = Math.min(1, state.progress / .85);
            const move = 1 - (1 - t) ** 2;
            const arc = Math.sin(Math.PI * move);
            const settle = state.progress > .85 ? Math.sin(Math.PI * (state.progress - .85) / .15) : 0;
            const x = dx * (move - 1);
            const y = dy * (move - 1) - lift * arc;
            const rotation = turn * (1 - move) + wobble * Math.sin(2 * Math.PI * move);
            const sx = 1 + (scaleX - 1) * (1 - move) + .022 * settle;
            const sy = 1 + (scaleY - 1) * (1 - move) - .027 * settle;
            clone.style.transform = `translate3d(${x}px,${y}px,0) rotate(${rotation}deg) scale(${sx},${sy})`;
            if (state.progress >= .85) contact();
        };
        renderFrame();
        document.body.appendChild(clone);
        targetEl.style.visibility = 'hidden';
        return new Promise((resolve) => {
            const run = { tween: null, finish: null, tileId, silent: false };
            const abortMotion = () => { run.tween?.kill(); run.finish(); };
            const onVisibility = () => { if (document.hidden) abortMotion(); };
            run.finish = () => {
                if (this._activeDomTravels.get(tileId) !== run) return;
                this._activeDomTravels.delete(tileId);
                if (this._activeTileTravel === run) this._activeTileTravel = [...this._activeDomTravels.values()].at(-1) || null;
                window.removeEventListener('resize', abortMotion);
                window.removeEventListener('scroll', abortMotion, true);
                document.removeEventListener('visibilitychange', onVisibility);
                this.revealBoardTile(tileId);
                if (!run.silent && this.getBoardTileElement(tileId)) contact();
                clone.remove();
                resolve();
            };
            this._activeDomTravels.set(tileId, run);
            this._activeTileTravel = run;
            window.addEventListener('resize', abortMotion, { passive: true });
            window.addEventListener('scroll', abortMotion, { passive: true, capture: true });
            document.addEventListener('visibilitychange', onVisibility);
            try {
                run.tween = gsap.to(state, {
                    progress: 1, duration, delay: delayMs / 1000, ease: 'none', onUpdate: renderFrame,
                    onComplete: run.finish, onInterrupt: run.finish
                });
            } catch {
                run.finish();
            }
        });
    }

    cancelActiveTileTravel() {
        this._konvaBoardRenderer?.cancelTileFlights?.(true, false);
        this._batchTileTravels.clear();
        for (const run of [...this._activeDomTravels.values()]) {
            run.silent = true;
            run.tween?.kill();
            run.finish();
        }
    }

    revealBoardTile(tileId) {
        if (this.shouldUseKonvaBoard()) {
            if (this._pendingBoardTileTravel?.tileId === tileId) this._pendingBoardTileTravel = null;
            this._konvaBoardRenderer?.revealTile?.(tileId);
            return;
        }
        const tileEl = this.boardEl.querySelector(`[data-tile-id="${tileId}"]`);
        if (!tileEl) return;
        tileEl.style.removeProperty('visibility');
        tileEl.style.removeProperty('opacity');
    }

    createTravelClone(nodeEl) {
        if (!nodeEl) {
            const fallback = document.createElement('div');
            fallback.className = 'tile vertical';
            return fallback;
        }
        if (nodeEl.dataset?.displayA !== undefined && nodeEl.dataset?.displayB !== undefined) {
            const clone = this.createTileEl(
                Number(nodeEl.dataset.displayA || 0),
                Number(nodeEl.dataset.displayB || 0),
                nodeEl.dataset.orientation || 'horizontal',
                false,
                nodeEl.dataset.tileId || null
            );
            clone.classList.add('board-tile');
            return clone;
        }
        const clone = nodeEl.cloneNode(true);
        clone.classList.remove('board-tile', 'just-played', 'telephone-highlight', 'playable', 'selected');
        return clone;
    }

    inspectEndPlacement(board, endIndex, tile) {
        // Simulate the exact same legal placement on a disposable board. In particular,
        // doubles can land perpendicular to the edge; side/growthDir are not orientation.
        if (!tile || endIndex < 0) return null;
        const clone = this.app.cloneBoardForSnapshot(board);
        if (!clone?.openEnds[endIndex] || !tile.hasValue(clone.openEnds[endIndex].value)) return null;
        const parentId = clone.openEnds[endIndex].nodeId;
        clone.placeTile(tile, endIndex);
        if (clone.nodes.length !== board.nodes.length + 1) return null;
        const next = clone.nodes.at(-1), parent = board.nodes[parentId];
        const useKonva = this.shouldUseKonvaBoard();
        const r = useKonva ? this._konvaBoardRenderer?.getNodeRect(parentId)
            : this.boardEl.querySelector(`.board-layout [data-node-id="${parentId}"] > .board-tile`)?.getBoundingClientRect();
        const result = { a: next.displayA, b: next.displayB, orientation: next.orientation, rect: null };
        if (!r || !parent || !this._lastScale) return result;
        // In landscape Qoşa can consume an entire rack row. A regular move near
        // this offer can change the height of the stage even with unchanged bounds.
        // Don't promise a screen point if a combo control may disappear or appear.
        if (this.app.mode !== 'classic101') {
            const handAfter = this.app.getHumanHandForRender().filter(t => t?.id !== tile.id);
            if (document.querySelector('#game-screen #gosha-btn')
                || handAfter.filter(t => t.isDouble).length >= 2
                    && (this.app.network?.isMultiplayer || clone.getGoshaCombo(handAfter))) return result;
        }
        const swap = next.orientation !== parent.orientation;
        const width = swap ? r.height : r.width, height = swap ? r.width : r.height;
        const cx = r.left + r.width / 2 + (next.x - parent.x) * this._lastScale;
        const cy = r.top + r.height / 2 + (next.y - parent.y) * this._lastScale;
        const rect = { left: cx - width / 2, top: cy - height / 2, width, height };
        // If the camera will fit new bounds or change frame insets, do NOT paint a false
        // destination over the current board. Only the orientation sample is meaningful.
        const rects = this.collectBoardTileRects();
        const frame = b => Object.values(getBoardFrameInsets(this.boardContainerEl, b)).join(':');
        if (rects.length && frame(board) === frame(clone) && width >= 10 && height >= 10
            && rect.left >= Math.min(...rects.map(b => b.left)) - .25
            && rect.top >= Math.min(...rects.map(b => b.top)) - .25
            && rect.left + width <= Math.max(...rects.map(b => b.right)) + .25
            && rect.top + height <= Math.max(...rects.map(b => b.bottom)) + .25) result.rect = rect;
        return result;
    }

    showSelectedTileEnds(board, matchingEnds, onChoose, onCancel) {
        return this.showArrowChoices(board, matchingEnds, onChoose, onCancel, { liveSelection: true });
    }

    showArrowChoices(board, matchingEnds, onChoose, onCancel, { liveSelection = false } = {}) {
        this.removeArrows();
        const host = this.boardContainerEl;
        const indexes = [...new Set(Array.isArray(matchingEnds) ? matchingEnds.map(Number) : [])]
            .filter((index) => Number.isInteger(index) && board?.openEnds?.[index]);
        if (!host || !indexes.length) {
            onCancel?.();
            return;
        }

        const trigger = this.handEl.querySelector('.tile.selected');
        const returnFocus = () => {
            const id = trigger?.dataset.tileId;
            if (id) [...this.handEl.querySelectorAll('.tile.playable')].find(el => el.dataset.tileId === id)?.focus();
        };
        const overlay = document.createElement('div');
        overlay.id = 'arrow-overlay';
        overlay.className = 'board-end-choices';
        overlay.setAttribute('role', 'group');
        overlay.setAttribute('aria-label', this.app.t('board-end-choose'));
        const caption = document.createElement('span');
        caption.className = 'board-choice-caption';
        caption.setAttribute('role', 'status');
        caption.textContent = this.app.t('board-end-choose');
        overlay.appendChild(caption);
        host.appendChild(overlay);

        const buttonSize = this.getArrowButtonSize();
        const konva = this.shouldUseKonvaBoard();
        // Indexes can change when the authoritative board is reconstructed. Identify an
        // end by its physical connection and the piece at it, never by pip value alone.
        const endKey = (b, end) => [end.nodeId, b.nodes[end.nodeId]?.tile?.id, end.side, end.value].join(':');
        // Board-only render previews intentionally use the board supplied by their caller.
        // Real gameplay always opts into live input guards through showSelectedTileEnds.
        const activeBoard = () => liveSelection ? this.app.board : board;
        const stateKey = () => {
            const g = this.app;
            const b = activeBoard();
            if (!liveSelection) return JSON.stringify(b.openEnds.map(e => endKey(b, e)).sort());
            const hand = g.getHumanHandForRender();
            if (!b || !g.gameActive || g.roundOver || g.matchOver || g.isInputBlockedByStage()
                || g.currentPlayer !== g.humanPlayerIndex || g.isLocalSeatBotControlled()
                || g.turnInProgress || g.postMoveWindowActive
                || !hand?.[g.selectedTileIndex] || g.network.isMultiplayer && !g.canSendMultiplayerAction()) return null;
            return JSON.stringify([g.mode, g.currentRoomState?.roomId, g._turnCycleId, g.matchRound, g.deal, g.currentPlayer, g.selectedTileIndex,
                hand[g.selectedTileIndex].id, b.nodes.map(n => n.tile.id), b.openEnds.map(e => endKey(b, e)).sort()]);
        };
        const initialState = stateKey();
        const isCurrent = () => initialState !== null && initialState === stateKey() && overlay.isConnected;
        const invalidate = () => {
            this.removeArrows();
            if (!liveSelection) return;
            const g = this.app;
            g.selectedTileIndex = -1;
            this.renderHand(g.getHumanHandForRender(), g.validMoves, -1);
            g.syncMoveHintSelectionUiState();
            this.showMessage(g.t('board-end-choice-expired'), 1300);
            returnFocus();
        };
        let contact = null;
        let readyButton = null;
        const resetContact = () => { contact = null; readyButton = null; };
        // A WebView can be hidden without blur/pointercancel. Drop the finger, not
        // the selected tile, so returning requires a new deliberate target press.
        const resetWhenHidden = () => { if (document.hidden) resetContact(); };
        const detectSecondPointer = e => { if (contact && e.pointerId !== contact.id) resetContact(); };
        const rejectDrag = e => {
            if (contact?.id === e.pointerId && Math.hypot(e.clientX - contact.x, e.clientY - contact.y) > 12) resetContact();
        };
        const losePointer = e => { if (contact?.id === e.pointerId) resetContact(); };
        let printed = null;
        const stamp = (placement) => {
            const el = document.createElement('span');
            el.className = 'board-placement-print';
            el.dataset.orientation = placement.orientation;
            el.dataset.a = String(placement.a); el.dataset.b = String(placement.b);
            el.setAttribute('aria-hidden', 'true');
            return el;
        };
        const clearPrint = () => {
            printed?.remove();
            printed = null;
            caption.querySelector('.board-placement-print')?.remove();
            overlay.classList.remove('has-end-inspection');
        };
        const inspect = button => {
            clearPrint();
            if (!liveSelection || !document.documentElement.classList.contains('has-club-table') || !isCurrent()) return;
            const b = activeBoard(), h = this.app.getHumanHandForRender();
            const i = b.openEnds.findIndex(e => endKey(b, e) === button.dataset.endKey);
            const placement = this.inspectEndPlacement(b, i, h[this.app.selectedTileIndex]);
            if (!placement) return;
            button.setAttribute('aria-description', this.app.format(`board-placement-${placement.orientation}`, {
                first: placement.a, second: placement.b
            }));
            overlay.classList.add('has-end-inspection');
            caption.append(stamp(placement));
            if (!placement.rect) return;
            const r = placement.rect, box = host.getBoundingClientRect();
            printed = stamp(placement);
            printed.classList.add('board-placement-ghost');
            printed.style.left = `${r.left - box.left - host.clientLeft}px`;
            printed.style.top = `${r.top - box.top - host.clientTop}px`;
            printed.style.width = `${r.width}px`;
            printed.style.height = `${r.height}px`;
            host.append(printed);
        };
        const buttons = indexes.map((index) => {
            const end = board.openEnds[index];
            const key = endKey(board, end);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `board-end-marker ${konva ? 'konva-open-end-highlight' : 'arrow-btn'} arrow-${end.side}`;
            button.dataset.openEndIndex = String(index);
            button.dataset.endKey = key;
            button.dataset.side = String(end.side || '');
            button.dataset.value = String(end.value ?? '');
            const ambiguous = indexes.some(other => other !== index && board.openEnds[other].side === end.side
                && board.openEnds[other].value === end.value);
            const parentTile = board.nodes[end.nodeId].tile;
            const direction = this.app.t(`board-end-side-${end.side}`)
                + (ambiguous ? ` · ${parentTile.a}|${parentTile.b}` : '');
            button.title = `${this.app.format('arrow-place-to', { value: end.value })} · ${direction}`;
            button.setAttribute('aria-label', button.title);
            const face = document.createElement('span');
            face.className = 'board-end-marker-face';
            face.setAttribute('aria-hidden', 'true');
            face.textContent = String(end.value);
            button.appendChild(face);
            const desc = document.createElement('span');
            desc.className = 'board-end-dock-label';
            desc.setAttribute('aria-hidden', 'true');
            desc.dataset.label = direction;
            button.appendChild(desc);

            // A cancelled contact (system Back/tab switch), slide, or a control that moved
            // beneath a pressed finger must not later turn a compatibility click into play.
            if (liveSelection) {
                button.addEventListener('focus', () => inspect(button));
                button.addEventListener('blur', clearPrint);
                button.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') inspect(button); });
                button.addEventListener('pointerleave', () => { if (document.activeElement !== button) clearPrint(); });
                button.addEventListener('pointerdown', () => inspect(button));
                button.addEventListener('pointercancel', clearPrint);
            }
            button.addEventListener('pointerdown', e => {
                readyButton = null;
                contact = e.isPrimary && e.button === 0 ? { id: e.pointerId, button, x: e.clientX, y: e.clientY } : null;
            });
            button.addEventListener('pointerup', e => {
                readyButton = contact?.id === e.pointerId && contact.button === button
                    && Math.hypot(e.clientX - contact.x, e.clientY - contact.y) <= 12
                    && document.elementFromPoint(e.clientX, e.clientY)?.closest('.board-end-marker') === button ? button : null;
                contact = null;
            });
            button.addEventListener('click', e => {
                if (!overlay.isConnected || overlay.classList.contains('is-reflowing')
                    || e.detail > 0 && window.PointerEvent && readyButton !== button) return;
                resetContact();
                if (!isCurrent()) return invalidate();
                const current = activeBoard().openEnds.findIndex(e => endKey(activeBoard(), e) === key);
                if (current < 0) return invalidate();
                this.removeArrows();
                onChoose?.(current);
            });
            overlay.appendChild(button);
            return { end, key, button };
        });

        const chooseCancel = (event) => {
            const keyboard = event.type === 'keydown';
            if (keyboard ? event.key !== 'Escape' : overlay.contains(event.target)) return;
            if (keyboard) event.preventDefault();
            this.removeArrows();
            onCancel?.();
            if (keyboard) returnFocus();
        };
        host.addEventListener('click', chooseCancel);
        document.addEventListener('keydown', chooseCancel);
        let resizeTimer = null;
        let observer = null;
        const screen = host.closest('#game-screen') || host;
        const placeChoices = () => {
            if (!isCurrent()) return invalidate();
            const focused = document.activeElement?.closest('.board-end-marker');
            if (overlay.parentNode !== host) host.append(overlay);
            overlay.classList.remove('is-docked', 'is-reflowing');
            const hostRect = host.getBoundingClientRect();
            const collisions = this.collectBoardTileRects();
            const sideSeats = screen.querySelectorAll('.opp-container.side:not(:empty), .opp-hand-group.side-seat');
            for (const seat of sideSeats) collisions.push(seat.getBoundingClientRect());
            let needsDock = false;
            for (const { key, button } of buttons) {
                const active = activeBoard();
                const i = active.openEnds.findIndex(e => endKey(active, e) === key);
                if (i < 0) return invalidate();
                const end = active.openEnds[i];
                button.dataset.openEndIndex = String(i);
                const raw = this.getBoardOpenEndChoicePoint(end, { buttonSize, gap: END_TARGET_GAP });
                if (!raw) { needsDock = true; continue; }
                const point = this.adjustArrowPointForCollision({ x: raw.x, y: raw.y }, buttonSize, collisions, end.side);
                const radius = buttonSize / 2;
                const rect = { left: point.x - radius, top: point.y - radius, right: point.x + radius, bottom: point.y + radius };
                needsDock ||= rect.left < hostRect.left || rect.top < hostRect.top || rect.right > hostRect.right || rect.bottom > hostRect.bottom
                    || collisions.some(other => this.rectIntersectsRect(rect, other));
                button.style.left = `${point.x - hostRect.left - host.clientLeft}px`;
                button.style.top = `${point.y - hostRect.top - host.clientTop}px`;
                collisions.push(rect);
            }
            // DOM stacking/children can extend beyond the seat container's own rect.
            // Validate the actual touch surface, not only our predicted geometry.
            if (!needsDock) {
                needsDock = buttons.some(({ button }) => {
                    const b = button.getBoundingClientRect();
                    return [[.5,.5],[.05,.05],[.95,.05],[.05,.95],[.95,.95]].some(([x,y]) =>
                        document.elementFromPoint(b.left + b.width*x, b.top + b.height*y)?.closest('.board-end-marker') !== button);
                });
            }
            if (needsDock) {
                // Deliberately separate actions from the miniature board; no invisible
                // overlapping hit areas and no attempt to fix wrong input with z-index alone.
                screen.append(overlay);
                overlay.classList.add('is-docked');
                overlay.style.setProperty('--choice-dock-left', `${hostRect.left + hostRect.width / 2}px`);
                overlay.style.setProperty('--choice-dock-bottom', `${Math.max(0, window.innerHeight - hostRect.bottom) + 3}px`);
            }
            if (focused && overlay.contains(focused)) {
                if (focused !== document.activeElement) focused.focus({ preventScroll: true });
                else inspect(focused);
            } else clearPrint();
        };
        const schedule = () => {
            resetContact();
            overlay.classList.add('is-reflowing');
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                if (!konva) this.renderBoard(activeBoard());
                placeChoices();
            }, 75);
        };
        document.addEventListener('pointerdown', detectSecondPointer, true);
        overlay.addEventListener('pointermove', rejectDrag);
        overlay.addEventListener('pointercancel', losePointer);
        overlay.addEventListener('lostpointercapture', losePointer);
        window.addEventListener('blur', resetContact);
        document.addEventListener('visibilitychange', resetWhenHidden);
        window.addEventListener('pagehide', resetContact);
        this._boardChoiceCleanup = () => {
            clearPrint();
            resetContact();
            document.removeEventListener('pointerdown', detectSecondPointer, true);
            window.removeEventListener('blur', resetContact);
            document.removeEventListener('visibilitychange', resetWhenHidden);
            window.removeEventListener('pagehide', resetContact);
            clearTimeout(resizeTimer);
            observer?.disconnect();
            window.removeEventListener('resize', schedule);
            host.removeEventListener('click', chooseCancel);
            document.removeEventListener('keydown', chooseCancel);
            this.refreshBoardChoices = null;
        };
        this.refreshBoardChoices = placeChoices;
        placeChoices();
        if (!overlay.isConnected) return;
        window.addEventListener('resize', schedule, { passive: true });
        if (window.ResizeObserver) {
            let last = [host.clientWidth, host.clientHeight].join(':');
            observer = new ResizeObserver(() => {
                const next = [host.clientWidth, host.clientHeight].join(':');
                if (last !== next) { last = next; schedule(); }
            });
            observer.observe(host);
        }
        // Keyboard activation re-rendered the hand. Put focus on the first choice without
        // bringing up a keyboard or drawing a focus ring on Android touch.
        if (this._keyboardEndPicker && !buttons[0].button.hidden) {
            buttons[0].button.focus({ preventScroll: true });
        }
    }

    removeArrows() {
        this._boardChoiceCleanup?.();
        this._boardChoiceCleanup = null;
        document.getElementById('arrow-overlay')?.remove();
    }

    renderHand(hand, validMoves = [], sel = -1, isCurrent = this.app?.currentPlayer === this.app?.humanPlayerIndex) {
        this.handEl.innerHTML = '';
        if (isCurrent) this.handEl.parentElement.classList.add('active-turn');
        else this.handEl.parentElement.classList.remove('active-turn');

        const handContainer = this.handEl.parentElement;
        const locked = Boolean(this.app?.isInputBlockedByStage?.());
        const legalTiles = new Set(isCurrent && !locked && this.app.gameActive && !this.app.roundOver && !this.app.matchOver
            ? validMoves.map(move => move.tileIndex) : []);
        handContainer?.classList.toggle('input-locked', locked);
        this.handEl.classList.toggle('has-playable', legalTiles.size > 0);

        const tiles = Array.isArray(hand) ? hand : [];
        for (let i = 0; i < tiles.length; i++) {
            const t = tiles[i];
            if (!t || typeof t.a !== 'number' || typeof t.b !== 'number') continue;
            const el = this.createTileEl(t.a, t.b, 'vertical', false, t.id);
            if (legalTiles.has(i)) {
                el.classList.add('playable');
                el.dataset.handIndex = i;
                el.setAttribute('role', 'button');
                el.setAttribute('aria-label', this.app.format('domino-tile-values', { first: t.a, second: t.b }));
                el.setAttribute('aria-pressed', String(i === sel));
                el.tabIndex = 0;
                el.addEventListener('keydown', (event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    if (!event.repeat) {
                        this._keyboardEndPicker = true;
                        try { this.app?.onHandTileClick?.(i); } finally { this._keyboardEndPicker = false; }
                    }
                });
                if (window.PointerEvent) {
                    el.addEventListener('click', (event) => {
                        if (event.detail === 0) this.app?.onHandTileClick?.(i);
                    });
                }
            }
            if (i === sel && legalTiles.has(i)) el.classList.add('selected');
            this.handEl.appendChild(el);
        }
    }

    renderScores(players, cur) {
        this.scoresEl.innerHTML = '';
        for (const p of players) {
            const fallbackName = this.app?.playerNames?.[p?.index] || 'Player';
            const rawName = String(p?.name || fallbackName);
            const safeName = rawName.split('\n').map((part) =>
                boardDisplayName(this.app, part, fallbackName)
            ).filter(Boolean).join(' / ');
            const safeScore = Number.isFinite(Number(p?.score)) ? Number(p.score) : 0;
            const safeRoundWins = Number.isFinite(Number(p?.roundWins)) ? Number(p.roundWins) : 0;
            const it = document.createElement('div');
            it.className = 'score-item';
            if (p.index === cur) {
                it.classList.add('current-player');
                it.setAttribute('aria-current', 'true');
            }
            if (p.team) {
                const teamTag = document.createElement('span');
                teamTag.style.fontSize = '0.6rem';
                teamTag.style.color = 'var(--text-dim)';
                teamTag.textContent = `[${p.team}] `;
                it.appendChild(teamTag);
            }
            const playerId = String(p?.playerId || '').trim();
            // The candidate team total represents two people, not the first member's profile.
            // Each individual remains reachable through their own seat.
            const canOpenProfile = Boolean(playerId && !p?.isBot && !(this.clubTable && this.app.isTeamMode));
            const name = document.createElement(canOpenProfile ? 'button' : 'span');
            name.className = canOpenProfile ? 'score-name score-name-button' : 'score-name';
            name.textContent = safeName;
            name.title = safeName;
            if (canOpenProfile) {
                name.type = 'button';
                name.addEventListener('click', () => {
                    this.app.openPlayerProfileModal({ id: playerId, displayName: safeName, playerId });
                });
            }
            const value = document.createElement('span');
            value.className = 'score-value';
            value.textContent = String(safeScore);
            value.title = this.app.format('domino-score-points', { count: safeScore });
            value.setAttribute('aria-label', value.title);
            const wins = document.createElement('span');
            wins.className = 'score-wins';
            wins.textContent = ` · ${safeRoundWins}`;
            wins.title = this.app.format('domino-score-wins', { count: safeRoundWins });
            wins.setAttribute('aria-label', wins.title);
            const tally = document.createElement('span');
            tally.className = 'score-tally';
            tally.append(value, wins);
            it.append(name, tally);
            this.scoresEl.appendChild(it);
        }
        updateClubHud(this.clubTable, this.app, players, cur);
    }

    renderInfo(mr, deal, by, sum, stakeLabel = '') {
        const rText = this.app.t('label-round-short');
        const sText = this.app.t('label-deal-short');
        this.roundInfoEl.textContent = `${rText}${mr}/3 · ${sText}${deal}`;
        if (!this.stakeInfoEl) this.stakeInfoEl = document.getElementById('stake-info');
        if (this.stakeInfoEl) {
            const hud = this.app?.getTopRightHudState?.() || null;
            const labelKey = hud?.labelKey || 'label-stake-short';
            const isBankHud = Boolean(stakeLabel);
            const bankText = Number(hud?.value || 0).toLocaleString('en-US');
            this.stakeInfoEl.classList.toggle('is-hidden', !stakeLabel);
            this.stakeInfoEl.classList.toggle('is-bank-hud', Boolean(stakeLabel));
            this.stakeInfoEl.innerHTML = stakeLabel
                ? `${this.getBankIconMarkup()}<span class="stake-info-bank-value">${bankText}</span>`
                : '';
            const ariaLabel = isBankHud ? this.app.t('label-bank-short') : this.app.t(labelKey);
            this.stakeInfoEl.title = ariaLabel;
            this.stakeInfoEl.setAttribute('aria-label', ariaLabel);
            this.stakeInfoEl.dataset.source = hud?.sourceField || '';
            this.stakeInfoEl.dataset.value = stakeLabel || '';
        }
        this.boneyardInfoEl.textContent = `${this.app.t('label-boneyard-short')}: ${by}`;
        const previousHint = this._openEndsHint || '';
        const total = Number(sum);
        this._openEndsHint = this.app.mode === 'telefon' && this.app.board?.nodes?.length && Number.isFinite(total)
            ? this.app.format('domino-score-open-ends', { total }) : '';
        if (this.messageEl && (!this.messageEl.textContent || this.messageEl.textContent === previousHint)) {
            this.messageEl.textContent = this._openEndsHint;
        }
        this.renderBoneyard(by);
    }

    showGoshaBtn(combo, onGoshaClick, disabled = false) {
        let btn = document.getElementById('gosha-btn');
        if (!combo) {
            if (btn) btn.remove();
            return;
        }
        if (!btn) {
            btn = document.createElement('button');
            btn.id = 'gosha-btn';
            btn.type = 'button';
            btn.className = 'btn btn-gosha';
            const rack = this.handEl?.parentElement;
            if (rack) rack.before(btn);
            else document.querySelector('.action-bar')?.append(btn);
        }
        btn.textContent = this.app.format('gosha-button-detail', { count: combo.matches.length, score: combo.score });
        btn.disabled = disabled;
        btn.onclick = () => {
            if (onGoshaClick) onGoshaClick();
        };
    }

    showMessage(t, dur = 0) {
        this.messageEl.textContent = t;
        if (dur > 0) {
            setTimeout(() => {
                if (this.messageEl.textContent === t) this.messageEl.textContent = this._openEndsHint || '';
            }, dur);
        }
    }

    clearMessage() {
        this.messageEl.textContent = this._openEndsHint || '';
    }

    showScorePopup(pts) {
        const p = document.createElement('div');
        p.className = 'score-pop';
        p.textContent = `+${pts}`;
        p.style.cssText = 'position:absolute;left:50%;top:35%;transform:translateX(-50%);font-size:1.8rem;font-weight:800;color:var(--accent);text-shadow:0 2px 12px rgba(240,192,64,0.5);pointer-events:none;z-index:50;animation:scorePopUp 1.4s ease-out forwards;';
        document.getElementById('game-screen').appendChild(p);
        setTimeout(() => p.remove(), 1500);
    }

    setDrawEnabled(e) {
        this.drawBtn.disabled = !e;
    }

    setPassEnabled(e) {
        this.passBtn.disabled = !e;
    }

    renderDealEnd(wn, players, fish, bonus, _finishInfo = {}, kind = 'deal') {
        const title = document.getElementById('round-end-title');
        const details = document.getElementById('round-end-details');
        const action = document.getElementById('next-round-btn');
        if (title) title.textContent = fish ? this.app.t('msg-fish') : `${wn} ${this.app.t('out-suffix')}`;
        if (details && !buildClubReceipt(this.clubTable, this, wn, players || [], fish, bonus, kind)) {
            details.innerHTML = '';
            const orderedPlayers = [...(players || [])].sort(
                (a, b) => (b?.isWinner ? 1 : 0) - (a?.isWinner ? 1 : 0)
            );
            for (const p of orderedPlayers) {
                const row = document.createElement('div');
                row.className = 'detail-row';
                if (p?.isWinner) row.classList.add('round-end-winner-row');
                row.style.flexDirection = 'column';
                row.style.alignItems = 'flex-start';
                row.style.gap = '6px';

                const top = document.createElement('div');
                top.style.display = 'flex';
                top.style.justifyContent = 'space-between';
                top.style.width = '100%';

                const name = document.createElement('span');
                name.textContent = p.name;

                const value = document.createElement('span');
                value.className = 'detail-value';
                const parts = [];
                if (!p.isWinner) {
                    parts.push(`${this.app.t('label-hand-points')}: ${p.handPoints || 0}`);
                }
                if (p.isWinner) parts.push(`${this.app.t('label-bonus')}: +${bonus || 0}`);
                parts.push(`${this.app.t('label-total')}: ${p.score || 0}`);
                value.textContent = parts.join(' · ');

                top.appendChild(name);
                top.appendChild(value);
                row.appendChild(top);

                if (!p.isWinner && Array.isArray(p.leftoverHands) && p.leftoverHands.length) {
                    const handsDiv = document.createElement('div');
                    handsDiv.style.display = 'flex';
                    handsDiv.style.flexWrap = 'wrap';
                    handsDiv.style.gap = '4px';
                    for (const h of p.leftoverHands) {
                        for (const t of h || []) {
                            const tel = this.createTileEl(t.a, t.b, 'vertical', true);
                            handsDiv.appendChild(tel);
                        }
                    }
                    if (handsDiv.children.length > 0) row.appendChild(handsDiv);
                }
                details.appendChild(row);
            }
        }
        if (action) action.style.display = 'none';
        const screen = document.getElementById('round-end-screen');
        if (screen) {
            const justOpened = !screen.classList.contains('active');
            screen.classList.add('active');
            if (this.clubTable && justOpened) focusNamedOverlay(screen, title);
        }
    }

    clearTimeoutForfeitUi() {
        if (this._timeoutForfeitCountdownTimer) {
            clearInterval(this._timeoutForfeitCountdownTimer);
            this._timeoutForfeitCountdownTimer = null;
        }
        this._timeoutForfeitContinueBtn = null;
        this._timeoutForfeitTopUpBtn = null;
        this._timeoutForfeitExitBtn = null;
        this._timeoutForfeitCountdownEl = null;
    }

    renderRoundEnd(wn, players, wins, mr, over, options = {}) {
        void mr;
        const action = document.getElementById('next-round-btn');
        const details = document.getElementById('round-end-details');
        const title = document.getElementById('round-end-title');
        this.clearTimeoutForfeitUi();
        if (action) action.style.display = over ? '' : 'none';

        document.getElementById('round-end-screen')?.classList.remove('club-result');
        if (options?.timeoutForfeit) {
            this.clubTable?.dialog?.close();
            const isTimeoutLoser = Boolean(options.isTimeoutLoser);
            const loserName = String(options.loserName || wn || '').trim() || wn;
            const requiredStakeAmount = Math.max(0, Number(options.requiredStakeAmount || options.bankAmount || 0));
            if (title) {
                title.textContent = isTimeoutLoser
                    ? (this.app.t('timeout-forfeit-title-loser') || `${wn} timed out`)
                    : (this.app.format('timeout-forfeit-title-waiting', { player: loserName }) || `${loserName} timed out`);
            }
            if (details) {
                details.innerHTML = '';
                const baseSummary = document.createElement('div');
                baseSummary.className = 'detail-row';
                const baseLabel = document.createElement('span');
                baseLabel.textContent = isTimeoutLoser
                    ? (this.app.t('timeout-forfeit-desc-loser') || 'Timeout forfeit')
                    : (this.app.t('timeout-forfeit-waiting-other') || 'Waiting for the player to continue');
                const baseValue = document.createElement('span');
                baseValue.className = 'detail-value';
                baseValue.textContent = isTimeoutLoser
                    ? (this.app.t('timeout-forfeit-desc-loser') || 'You lost the round by timeout')
                    : (this.app.format('timeout-forfeit-desc-waiting', { player: loserName }) || 'Waiting for the player to continue');
                baseSummary.appendChild(baseLabel);
                baseSummary.appendChild(baseValue);
                details.appendChild(baseSummary);

                if (isTimeoutLoser && Number(requiredStakeAmount) > 0) {
                    const stakeRow = document.createElement('div');
                    stakeRow.className = 'detail-row';
                    const stakeLabel = document.createElement('span');
                    stakeLabel.textContent = this.app.t('summary-coins');
                    const stakeValue = document.createElement('span');
                    stakeValue.className = 'detail-value';
                    stakeValue.textContent = `${this.app.t('timeout-forfeit-topup') || 'Top up'}: ${requiredStakeAmount}`;
                    stakeRow.appendChild(stakeLabel);
                    stakeRow.appendChild(stakeValue);
                    details.appendChild(stakeRow);
                }

                const countdownRow = document.createElement('div');
                countdownRow.className = 'detail-row';
                const countdownLabel = document.createElement('span');
                countdownLabel.textContent = this.app.t('timeout-forfeit-countdown') || 'Continue window';
                const countdownValue = document.createElement('span');
                countdownValue.className = 'detail-value';
                countdownValue.id = 'timeout-forfeit-countdown';
                countdownRow.appendChild(countdownLabel);
                countdownRow.appendChild(countdownValue);
                details.appendChild(countdownRow);
                this._timeoutForfeitCountdownEl = countdownValue;

                const actionRow = document.createElement('div');
                actionRow.className = 'game-over-actions';
                if (isTimeoutLoser) {
                    const continueBtn = document.createElement('button');
                    continueBtn.className = 'btn btn-primary';
                    continueBtn.type = 'button';
                    continueBtn.textContent = this.app.t('timeout-forfeit-continue') || 'Continue';
                    continueBtn.addEventListener('click', () => {
                        if (continueBtn.disabled) return;
                        continueBtn.disabled = true;
                        options.onContinue?.();
                    });
                    actionRow.appendChild(continueBtn);
                    this._timeoutForfeitContinueBtn = continueBtn;

                    if (options.hasInsufficientBalance) {
                        const topUpBtn = document.createElement('button');
                        topUpBtn.className = 'btn btn-action';
                        topUpBtn.type = 'button';
                        topUpBtn.textContent = this.app.t('timeout-forfeit-topup') || 'Top up balance';
                        topUpBtn.addEventListener('click', () => options.onTopUp?.());
                        actionRow.appendChild(topUpBtn);
                        this._timeoutForfeitTopUpBtn = topUpBtn;
                    }
                }

                const exitBtn = document.createElement('button');
                exitBtn.className = 'btn btn-menu';
                exitBtn.type = 'button';
                exitBtn.textContent = this.app.t('timeout-forfeit-exit') || 'Exit';
                exitBtn.addEventListener('click', () => options.onExit?.());
                actionRow.appendChild(exitBtn);
                this._timeoutForfeitExitBtn = exitBtn;
                details.appendChild(actionRow);

                const updateCountdown = () => {
                    if (!this._timeoutForfeitCountdownEl) return;
                    const expiresAt = Number(options.continueExpiresAt || 0);
                    const remainingMs = Math.max(0, expiresAt - Date.now());
                    const remainingSec = Math.ceil(remainingMs / 1000);
                    this._timeoutForfeitCountdownEl.textContent = expiresAt
                        ? `${remainingSec}s`
                        : (this.app.t('timeout-forfeit-countdown') || 'Waiting');
                    if (remainingMs <= 0 && this._timeoutForfeitContinueBtn) {
                        this._timeoutForfeitContinueBtn.disabled = true;
                    }
                };
                updateCountdown();
                if (Number(options.continueExpiresAt || 0) > 0) {
                    this._timeoutForfeitCountdownTimer = setInterval(updateCountdown, 1000);
                }
            }
            document.getElementById('round-end-screen')?.classList.add('active');
            return;
        }

        if (!over) {
            this.renderDealEnd(wn, players, false, wins, {}, 'round');
        }
    }

    showInstantWin(pn, s) {
        this.showMessage(this.app.format('instant-win-title', { player: pn, score: s }), 1400);
        document.getElementById('round-end-screen')?.classList.remove('active');
    }

    renderGameOver(wn, players, economySummary = null, options = {}) {
        this.clubTable?.dialog?.close();
        this.clearTimeoutForfeitUi();
        const title = options?.titleText || `${wn} ${this.app.t('won-suffix')}`;
        document.getElementById('game-over-title').textContent = title;
        const d = document.getElementById('game-over-details');
        d.innerHTML = '';
        if (economySummary) {
            const summary = document.createElement('div');
            summary.className = 'detail-row';
            const spent = Math.max(0, Number(economySummary.spent || 0));
            const won = Math.max(0, Number(economySummary.won || 0));
            const net = won - spent;
            const label = document.createElement('span');
            label.textContent = this.app.t('summary-coins');
            const value = document.createElement('span');
            value.className = 'detail-value';
            value.textContent = economySummary.pending ? this.app.t('summary-coins-pending') : `${this.app.t('summary-won')}: ${won} · ${this.app.t('summary-lost')}: ${spent} · ${this.app.t('summary-net')}: ${net >= 0 ? '+' : ''}${net}`;
            summary.appendChild(label);
            summary.appendChild(value);
            d.appendChild(summary);
        }
        for (const p of [...players].sort((a, b) => {
            const aScore = Number(a?.score ?? Number.NEGATIVE_INFINITY);
            const bScore = Number(b?.score ?? Number.NEGATIVE_INFINITY);
            if (aScore !== bScore) return bScore - aScore;
            return (b.roundWins || 0) - (a.roundWins || 0);
        })) {
            const r = document.createElement('div');
            r.className = 'detail-row';
            const name = document.createElement('span');
            name.textContent = p.name;
            const value = document.createElement('span');
            value.className = 'detail-value';
            const parts = [];
            if (Number.isFinite(Number(p.score))) parts.push(`${this.app.t('label-score')}: ${p.score}`);
            parts.push(`${p.roundWins} ${this.app.t('label-rounds').toLowerCase()}`);
            value.textContent = parts.join(' · ');
            r.appendChild(name);
            r.appendChild(value);
            d.appendChild(r);
        }
        document.getElementById('game-over-screen').classList.add('active');
    }

    onTimeoutContinueResult(payload = {}) {
        const ok = Boolean(payload?.ok);
        if (this._timeoutForfeitContinueBtn) {
            if (ok) {
                this._timeoutForfeitContinueBtn.disabled = true;
                this._timeoutForfeitContinueBtn.textContent = this.app.t('timeout-forfeit-continue-in-progress') || 'Continuing...';
            } else {
                this._timeoutForfeitContinueBtn.disabled = false;
                this._timeoutForfeitContinueBtn.textContent = this.app.t('timeout-forfeit-continue') || 'Continue';
            }
        }
    }
}

