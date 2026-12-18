const TILE_W = 66;
const TILE_H = 34;
const MAX_PIXEL_RATIO = 2;
export function getBoardFrameInsets(container, board) {
    const hasSideSeats = container?.closest('#game-screen')?.dataset.boardSeats === '4';
    // Only longer chains need the full end-marker gutter; early turns can use larger stones.
    const isDense = (board?.nodes?.length || 0) > 4;
    const clubRail = container?.closest('#game-screen')?.querySelector('.club-seats');
    const side = hasSideSeats && clubRail ? 14 : hasSideSeats ? 43 : isDense ? 47 : 30;
    const vertical = isDense && container?.clientHeight >= 250 ? 46 : 22;
    return { side, vertical, pad: 7, maxScale: 1.2 };
}
const FALLBACK_TILE_FILL = '#faf6eb';
const FALLBACK_TILE_STROKE = '#b8a07a';
const FALLBACK_TILE_SHADOW = 'rgba(0, 0, 0, 0.5)';
const FALLBACK_TILE_DIVIDER = '#b8a07a';
const FALLBACK_PIP_FILL = '#1a1a1a';
const FALLBACK_PIP_SHADOW = 'rgba(0, 0, 0, 0.16)';
const LOW_POWER_USER_AGENT_RE = /Android|iPhone|iPad|iPod/i;
const TILE_FACE_ART = /^url\(["']?(\/assets\/cosmetics\/tile\/(?:walnut|satin|terrazzo|micarta)-face\.svg)["']?\)$/;

function getKonva() {
    return window.Konva || globalThis.Konva || null;
}

function getCssVar(name, fallback, styles = window.getComputedStyle(document.documentElement)) {
    const value = styles.getPropertyValue(name).trim();
    return value || fallback;
}

function readBoardMetrics() {
    const styles = window.getComputedStyle(document.documentElement);
    const read = (name, fallback) => getCssVar(name, fallback, styles);
    return {
        tileW: Number.parseFloat(read('--tile-w', String(TILE_W))) || TILE_W,
        tileH: Number.parseFloat(read('--tile-h', String(TILE_H))) || TILE_H,
        pipSize: Number.parseFloat(read('--pip-size', '6')) || 6,
        tileFill: read('--domino-set-fill', read('--tile-bg', FALLBACK_TILE_FILL)),
        tileHighlight: read('--domino-set-highlight', ''),
        tileFaceSrc: read('--domino-set-face-art', '').match(TILE_FACE_ART)?.[1] || '',
        tileHeel: read('--domino-set-heel', ''),
        tileSeam: read('--domino-set-seam', ''),
        tileRadius: Number.parseFloat(read('--domino-set-radius','4')) || 4,
        tileStroke: read('--domino-set-edge', read('--tile-border', FALLBACK_TILE_STROKE)),
        tileShadow: read('--domino-set-shadow', read('--tile-shadow', FALLBACK_TILE_SHADOW)),
        tileDivider: read('--domino-set-divider', read('--tile-border', FALLBACK_TILE_DIVIDER)),
        pipFill: read('--domino-set-pip', read('--pip', FALLBACK_PIP_FILL)),
        pipShadow: read('--domino-set-shadow', read('--tile-shadow', FALLBACK_PIP_SHADOW))
    };
}

function drawMaterialPlate(context, shape) {
    const { width, height, cornerRadius, materialPlate } = shape.getAttrs();
    context.beginPath();
    getKonva().Util.drawRoundedRectPath(context, width, height, cornerRadius);
    context.closePath();
    // The existing fill contributes the contact shadow outside the rounded clip.
    context.fillShape(shape);
    context.save();
    context.clip();
    context.setAttr('shadowColor', 'transparent');
    context.drawImage(materialPlate, 0, 0, width, height);
    context.restore();
    context.strokeShape(shape);
}

function isLowPowerMode() {
    return LOW_POWER_USER_AGENT_RE.test(navigator.userAgent || '');
}

function pipLayout(value, orient = 'horizontal') {
    const layouts = {
        0: [],
        1: [4],
        2: [2, 6],
        3: [2, 4, 6],
        4: [0, 2, 6, 8],
        5: [0, 2, 4, 6, 8],
        6: orient === 'vertical' ? [0, 2, 3, 5, 6, 8] : [0, 1, 2, 6, 7, 8]
    };
    return layouts[value] || [];
}

function getPipPosition(slotIndex, halfX, halfY, halfW, halfH) {
    const col = slotIndex % 3;
    const row = Math.floor(slotIndex / 3);
    const innerPadX = Math.max(1.5, halfW * 0.08);
    const innerPadY = Math.max(1.5, halfH * 0.08);
    const usableW = Math.max(1, halfW - innerPadX * 2);
    const usableH = Math.max(1, halfH - innerPadY * 2);
    return {
        x: halfX + innerPadX + (col + 0.5) * (usableW / 3),
        y: halfY + innerPadY + (row + 0.5) * (usableH / 3)
    };
}

function nodeBox(node, metrics = readBoardMetrics()) {
    const width = node.orientation === 'horizontal' ? metrics.tileW : metrics.tileH;
    const height = node.orientation === 'horizontal' ? metrics.tileH : metrics.tileW;
    return { width, height };
}

function measureBoard(board, metrics = readBoardMetrics()) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const node of Array.isArray(board?.nodes) ? board.nodes : []) {
        const { width, height } = nodeBox(node, metrics);
        const halfW = width / 2;
        const halfH = height / 2;
        minX = Math.min(minX, node.x - halfW);
        maxX = Math.max(maxX, node.x + halfW);
        minY = Math.min(minY, node.y - halfH);
        maxY = Math.max(maxY, node.y + halfH);
    }

    if (!Number.isFinite(minX)) {
        return {
            minX: 0,
            maxX: 0,
            minY: 0,
            maxY: 0,
            width: metrics.tileW,
            height: metrics.tileH,
            originX: 0,
            originY: 0
        };
    }

    return {
        minX,
        maxX,
        minY,
        maxY,
        width: (maxX - minX),
        height: (maxY - minY),
        originX: (maxX + minX) / 2,
        originY: (maxY + minY) / 2
    };
}

function buildSignature(board, layout, context = {}) {
    const nodesSig = Array.isArray(board?.nodes)
        ? board.nodes.map((node) => [
            node.tile?.id ?? '',
            node.x,
            node.y,
            node.orientation || '',
            node.displayA ?? node.tile?.a ?? '',
            node.displayB ?? node.tile?.b ?? ''
        ].join(':')).join('|')
        : 'none';
    const endsSig = Array.isArray(board?.openEnds)
        ? board.openEnds.map((oe) => [
            oe.nodeId ?? '',
            oe.side ?? '',
            oe.value ?? '',
            oe.growthDir ?? ''
        ].join(':')).join('|')
        : 'none';
    const pendingTravel = context?.pendingTravel?.tileId ? String(context.pendingTravel.tileId) : '';
    const animatedCount = context?.animatedBoardTileIds instanceof Set ? context.animatedBoardTileIds.size : 0;
    return [
        layout.stageWidth,
        layout.stageHeight,
        layout.scale.toFixed(4),
        layout.appearanceKey,
        Number(layout.originX || 0).toFixed(2),
        Number(layout.originY || 0).toFixed(2),
        nodesSig,
        endsSig,
        String(board?.crossNodeId ?? ''),
        String(board?.crossSidesClosed ?? ''),
        pendingTravel,
        [...(context?.pendingBatch?.keys() || [])].join(','),
        animatedCount
    ].join('::');
}

export class KonvaBoardRenderer {
    constructor({ app, containerEl = null, boardEl = null, debug = false } = {}) {
        this.app = app;
        this.containerEl = containerEl;
        this.boardEl = boardEl;
        this.debug = debug;
        this.rootEl = null;
        this.stageHostEl = null;
        this.anchorEl = null;
        this.stage = null;
        this.layer = null;
        this.resizeObserver = null;
        this.lastSignature = '';
        this.lastBoard = null;
        this.lastLayout = null;
        this.lastContext = null;
        this.nodeRects = new Map();
        this.tileRects = new Map();
        this.anchorElsByTileId = new Map();
        this.anchorElsByNodeId = new Map();
        this.animatedTileIds = new Set();
        this.activeTileAnimations = new Map();
        this.tileGroupsById = new Map();
        this.enabled = false;
        this.sceneRoot = null;
        this.boardGroup = null;
        this.overlayGroup = null;
        this.emptyTextNode = null;
        this.flightLayer = null;
        this.flightRoot = null;
        this.metrics = readBoardMetrics();
        this.tileFaceImages = new Map();
        this.lowPowerMode = isLowPowerMode();
        this._resizeTimer = null;
        this._visibilityRetryTimer = null;
    }

    log(...args) {
        if (!this.debug) return;
        console.debug('[KonvaBoard]', ...args);
    }

    mount(containerEl = this.containerEl) {
        const Konva = getKonva();
        if (!Konva) {
            throw new Error('Konva is not available');
        }
        if (!containerEl) {
            throw new Error('Board container is missing');
        }

        this.destroy();
        this.containerEl = containerEl;
        this.rootEl = document.createElement('div');
        this.rootEl.className = 'konva-board-root';
        this.rootEl.style.position = 'absolute';
        this.rootEl.style.inset = '0';
        this.rootEl.style.width = '100%';
        this.rootEl.style.height = '100%';
        this.rootEl.style.overflow = 'hidden';
        this.stageHostEl = document.createElement('div');
        this.stageHostEl.className = 'konva-board-stage-host';
        this.stageHostEl.style.position = 'absolute';
        this.stageHostEl.style.inset = '0';
        this.stageHostEl.style.zIndex = '1';
        this.stageHostEl.style.pointerEvents = 'none';
        this.anchorEl = document.createElement('div');
        this.anchorEl.className = 'board-layout konva-board-anchors';
        this.anchorEl.setAttribute('aria-hidden', 'true');
        this.anchorEl.style.zIndex = '2';
        this.anchorEl.style.pointerEvents = 'none';
        this.rootEl.appendChild(this.stageHostEl);
        this.rootEl.appendChild(this.anchorEl);
        this.containerEl.innerHTML = '';
        this.containerEl.appendChild(this.rootEl);

        const width = Math.max(1, this.containerEl.clientWidth || 1);
        const height = Math.max(1, this.containerEl.clientHeight || 1);
        const pixelRatio = Math.min(window.devicePixelRatio || 1, this.lowPowerMode ? 1.25 : MAX_PIXEL_RATIO);

        this.stage = new Konva.Stage({
            container: this.stageHostEl,
            width,
            height,
            pixelRatio
        });
        this.layer = new Konva.Layer({ listening: false });
        this.stage.add(this.layer);
        // Stage options do not propagate to the layer's scene canvas.
        this.layer.getCanvas?.()?.setPixelRatio?.(pixelRatio);

        if (window.ResizeObserver) {
            this.resizeObserver = new ResizeObserver(() => {
                clearTimeout(this._resizeTimer);
                this._resizeTimer = setTimeout(() => {
                    if (this.lastBoard) {
                        this.render(this.lastBoard, { ...this.lastContext, force: true, resized: true });
                    }
                }, 50);
            });
            this.resizeObserver.observe(this.containerEl);
        } else {
            window.addEventListener('resize', this._handleWindowResize = () => {
                if (this.lastBoard) {
                    this.render(this.lastBoard, { ...this.lastContext, force: true, resized: true });
                }
            });
        }

        this.enabled = true;
        this.log('mounted');
        return this;
    }

    destroy() {
        this.cancelTileFlights(false);
        clearTimeout(this._resizeTimer);
        this._resizeTimer = null;
        if (this._visibilityRetryTimer) {
            clearTimeout(this._visibilityRetryTimer);
            this._visibilityRetryTimer = null;
        }
        if (this.resizeObserver) {
            try { this.resizeObserver.disconnect(); } catch {}
            this.resizeObserver = null;
        }
        if (this._handleWindowResize) {
            window.removeEventListener('resize', this._handleWindowResize);
            this._handleWindowResize = null;
        }
        if (this.stage) {
            try { this.stage.destroy(); } catch {}
            this.stage = null;
        }
        if (this.rootEl?.remove) {
            this.rootEl.remove();
        }
        this.rootEl = null;
        this.stageHostEl = null;
        this.anchorEl = null;
        this.layer = null;
        this.sceneRoot = null;
        this.boardGroup = null;
        this.overlayGroup = null;
        this.emptyTextNode = null;
        this.flightLayer = null;
        this.flightRoot = null;
        this.enabled = false;
        this.lastSignature = '';
        this.lastBoard = null;
        this.lastLayout = null;
        this.lastContext = null;
        this.nodeRects.clear();
        this.tileRects.clear();
        this.anchorElsByTileId.clear();
        this.anchorElsByNodeId.clear();
        this.animatedTileIds.clear();
        this.activeTileAnimations.clear();
        this.tileGroupsById.clear();
    }

    syncStageSize() {
        if (!this.stage || !this.containerEl) return { width: 1, height: 1 };
        const width = Math.max(1, this.containerEl.clientWidth || 1);
        const height = Math.max(1, this.containerEl.clientHeight || 1);
        if (this.stage.width() !== width || this.stage.height() !== height) {
            this.stage.size({ width, height });
        }
        return { width, height };
    }

    getTileFaceImage(src) {
        if (!src) return null;
        if (!this.tileFaceImages.has(src)) {
            this.tileFaceImages.set(src, null);
            const image = new Image();
            image.addEventListener('load', () => {
                // Cache one tiny 2x bitmap of the local vector per material.
                // A direct bitmap blit avoids the expensive pattern transform on software Canvas paths.
                if (!image.naturalWidth || !image.naturalHeight) return;
                const plate = document.createElement('canvas');
                plate.width = image.naturalWidth * 2;
                plate.height = image.naturalHeight * 2;
                const context = plate.getContext('2d');
                if (!context) return;
                context.drawImage(image, 0, 0, plate.width, plate.height);
                this.tileFaceImages.set(src, plate);
                if (this.enabled && this.lastBoard && this.metrics.tileFaceSrc === src) {
                    this.render(this.lastBoard, this.lastContext);
                }
            }, { once: true });
            image.src = src;
        }
        return this.tileFaceImages.get(src);
    }

    buildLayout(board) {
        this.metrics = readBoardMetrics();
        this.lowPowerMode = isLowPowerMode();
        const { width: stageWidth, height: stageHeight } = this.syncStageSize();
        const bounds = measureBoard(board, this.metrics);
        const { side, vertical, pad, maxScale } = getBoardFrameInsets(this.containerEl, board);
        const boardWidth = (bounds.width || this.metrics.tileW) + pad * 2;
        const boardHeight = (bounds.height || this.metrics.tileH) + pad * 2;
        const viewWidth = Math.max(stageWidth - side * 2, 1);
        const viewHeight = Math.max(stageHeight - vertical * 2, 1);
        const tileFaceImage = this.getTileFaceImage(this.metrics.tileFaceSrc);
        const scale = Math.min(viewWidth / boardWidth, viewHeight / boardHeight, maxScale);

        return {
            stageWidth,
            stageHeight,
            appearanceKey: JSON.stringify([this.lowPowerMode, Boolean(tileFaceImage), ...Object.values(this.metrics)]),
            tileFaceImage,
            bounds,
            originX: bounds.originX,
            originY: bounds.originY,
            scale,
            padding: pad,
            viewWidth,
            viewHeight
        };
    }

    ensureSceneGraph(Konva, layout) {
        if (!this.sceneRoot) {
            this.sceneRoot = new Konva.Group({ listening: false });
            this.boardGroup = new Konva.Group({ listening: false });
            this.sceneRoot.add(this.boardGroup);
            this.layer.add(this.sceneRoot);
        }
        if (!this.overlayGroup) {
            this.overlayGroup = new Konva.Group({ listening: false });
            this.layer.add(this.overlayGroup);
        }
        if (!this.emptyTextNode) {
            this.emptyTextNode = new Konva.Text({
                x: layout.stageWidth / 2,
                y: layout.stageHeight / 2,
                offsetX: 110,
                offsetY: 12,
                width: 220,
                align: 'center',
                text: this.app?.t?.('board-empty') || 'Сделайте первый ход',
                fontSize: 15,
                fontFamily: 'system-ui, sans-serif',
                fill: '#e5dac0',
                opacity: 0.9,
                listening: false
            });
            this.overlayGroup.add(this.emptyTextNode);
        }
    }

    getOrCreateAnchorEl(kind, key) {
        const map = kind === 'node' ? this.anchorElsByNodeId : this.anchorElsByTileId;
        let anchor = map.get(String(key));
        if (!anchor) {
            anchor = document.createElement('div');
            anchor.className = kind === 'node' ? 'board-node-anchor' : 'board-tile-anchor';
            anchor.style.cssText = [
                'position:absolute',
                'opacity:0',
                'pointer-events:none',
                'z-index:2'
            ].join(';');
            map.set(String(key), anchor);
            this.anchorEl.appendChild(anchor);
        }
        return anchor;
    }

    pruneAnchors(activeTileIds, activeNodeIds) {
        for (const [tileId, anchor] of this.anchorElsByTileId.entries()) {
            if (activeTileIds.has(tileId)) continue;
            try { anchor.remove(); } catch {}
            this.anchorElsByTileId.delete(tileId);
        }
        for (const [nodeId, anchor] of this.anchorElsByNodeId.entries()) {
            if (activeNodeIds.has(nodeId)) continue;
            try { anchor.remove(); } catch {}
            this.anchorElsByNodeId.delete(nodeId);
        }
    }

    render(board, context = {}) {
        if (!board) return;
        if (!this.stage || !this.layer || !this.rootEl) {
            this.mount(this.containerEl);
        }

        const renderStartedAt = performance.now();
        const layout = this.buildLayout(board);
        if (this.lastLayout && (this.lastLayout.stageWidth !== layout.stageWidth
            || this.lastLayout.stageHeight !== layout.stageHeight
            || this.lastLayout.originX !== layout.originX
            || this.lastLayout.originY !== layout.originY
            || this.lastLayout.scale !== layout.scale)) {
            // A new tile may re-center the chain while the previous toss is in flight.
            this.cancelTileFlights();
        }
        const signature = buildSignature(board, layout, context);
        if (!context.force && signature === this.lastSignature) {
            return;
        }

        this.lastSignature = signature;
        this.lastBoard = board;
        this.lastLayout = layout;
        this.lastContext = context;

        if ((layout.stageWidth <= 1 || layout.stageHeight <= 1) && !this._visibilityRetryTimer) {
            this._visibilityRetryTimer = setTimeout(() => {
                this._visibilityRetryTimer = null;
                if (this.enabled && this.lastBoard) {
                    this.render(this.lastBoard, { ...this.lastContext, force: true });
                }
            }, 150);
        }

        const Konva = getKonva();
        if (!Konva) {
            throw new Error('Konva is not available');
        }

        this.ensureSceneGraph(Konva, layout);
        this.sceneRoot.setAttrs({
            x: layout.stageWidth / 2,
            y: layout.stageHeight / 2,
            scaleX: layout.scale,
            scaleY: layout.scale
        });
        this.nodeRects.clear();
        this.tileRects.clear();

        const hasNodes = Array.isArray(board.nodes) && board.nodes.length > 0;
        this.boardGroup.visible(hasNodes);
        this.emptyTextNode?.visible(!hasNodes);
        if (this.emptyTextNode) {
            this.emptyTextNode.position({
                x: layout.stageWidth / 2,
                y: layout.stageHeight / 2
            });
        }

        if (!hasNodes) {
            this.cancelTileFlights(false);
            for (const entry of this.tileGroupsById.values()) {
                try { entry.group.destroy(); } catch {}
            }
            this.tileGroupsById.clear();
            this.animatedTileIds.clear();
            this.pruneAnchors(new Set(), new Set());
            this.layer.batchDraw();
            return;
        }

        const tileStats = this.syncBoardTiles(Konva, board, layout, context);
        this.layer.batchDraw();
        const renderDuration = performance.now() - renderStartedAt;
        this.log(
            'rendered',
            board.nodes.length,
            'nodes',
            `${renderDuration.toFixed(2)}ms`,
            tileStats ? { created: tileStats.createdTiles, updated: tileStats.updatedTiles, active: this.activeTileAnimations.size } : null
        );
    }

    createTileEntry(Konva, node) {
        const { width, height } = nodeBox(node, this.metrics);
        const tile = new Konva.Rect({
            x: -width / 2,
            y: -height / 2,
            width,
            height,
            cornerRadius: 4,
            fill: this.metrics.tileFill,
            stroke: this.metrics.tileStroke,
            strokeWidth: 1.5,
            shadowColor: this.metrics.tileShadow,
            shadowBlur: this.lowPowerMode ? 0 : 3,
            shadowOffsetY: this.lowPowerMode ? 0 : 1,
            perfectDrawEnabled: false,
            shadowForStrokeEnabled: false,
            listening: false
        });
        const divider = new Konva.Rect({
            x: node.orientation === 'horizontal' ? -1 : -width / 2 + 0.5,
            y: node.orientation === 'horizontal' ? -height / 2 : -1,
            width: node.orientation === 'horizontal' ? 2 : width - 1,
            height: node.orientation === 'horizontal' ? height : 2,
            fill: this.metrics.tileDivider,
            opacity: 0.95,
            listening: false
        });
        const group = new Konva.Group({ listening: false });
        group.add(tile);
        group.add(divider);

        const pipCircles = [];
        const values = [node.displayA ?? node.tile?.a ?? 0, node.displayB ?? node.tile?.b ?? 0];
        for (let halfIndex = 0; halfIndex < values.length; halfIndex++) {
            const halfValue = Number(values[halfIndex]) || 0;
            const halfX = node.orientation === 'horizontal'
                ? (halfIndex === 0 ? -width / 2 : 0)
                : -width / 2;
            const halfY = node.orientation === 'horizontal'
                ? -height / 2
                : (halfIndex === 0 ? -height / 2 : 0);
            const halfW = node.orientation === 'horizontal' ? width / 2 : width;
            const halfH = node.orientation === 'horizontal' ? height : height / 2;
            const pips = pipLayout(halfValue, node.orientation === 'horizontal' ? 'horizontal' : 'vertical');

            for (let slotIndex = 0; slotIndex < 9; slotIndex++) {
                const position = getPipPosition(slotIndex, halfX, halfY, halfW, halfH);
                const filled = pips.includes(slotIndex);
                const circle = new Konva.Circle({
                    x: position.x,
                    y: position.y,
                    radius: Math.max(2.4, this.metrics.pipSize / 2),
                    fill: filled ? this.metrics.pipFill : 'rgba(0,0,0,0)',
                    opacity: filled ? 1 : 0,
                    listening: false
                });
                if (filled) {
                    circle.setAttrs({
                        shadowColor: this.metrics.pipShadow,
                        shadowBlur: this.lowPowerMode ? 0 : 1.4,
                        shadowOffsetY: this.lowPowerMode ? 0 : 0.6
                    });
                }
                pipCircles.push(circle);
                group.add(circle);
            }
        }

        return { group, tile, divider, pipCircles, width, height };
    }

    syncBoardTiles(Konva, board, layout, context) {
        const pendingTravelId = context?.pendingTravel?.tileId ? String(context.pendingTravel.tileId) : '';
        const lastNodeIndex = board.nodes.length - 1;
        const isReducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
        const nextTileIds = new Set();
        const nextNodeIds = new Set();
        let createdTiles = 0;
        let updatedTiles = 0;

        for (let i = 0; i < board.nodes.length; i++) {
            const node = board.nodes[i];
            const tileId = String(node.tile?.id ?? `${i}`);
            nextTileIds.add(tileId);
            nextNodeIds.add(String(i));

            let entry = this.tileGroupsById.get(tileId);
            if (!entry) {
                entry = this.createTileEntry(Konva, node);
                this.tileGroupsById.set(tileId, entry);
                this.boardGroup.add(entry.group);
                createdTiles += 1;
            } else {
                updatedTiles += 1;
            }

            const { width, height } = nodeBox(node, this.metrics);
            const localX = node.x - layout.originX;
            const localY = node.y - layout.originY;
            const rect = {
                left: ((localX - width / 2) * layout.scale) + layout.stageWidth / 2,
                top: ((localY - height / 2) * layout.scale) + layout.stageHeight / 2,
                width: width * layout.scale,
                height: height * layout.scale
            };
            rect.right = rect.left + rect.width;
            rect.bottom = rect.top + rect.height;
            rect.centerX = rect.left + rect.width / 2;
            rect.centerY = rect.top + rect.height / 2;
            this.nodeRects.set(String(i), rect);
            this.tileRects.set(tileId, rect);

            const anchor = this.getOrCreateAnchorEl('tile', tileId);
            anchor.className = `tile ${node.orientation} board-tile`;
            anchor.dataset.nodeId = String(i);
            anchor.dataset.tileId = tileId;
            anchor.dataset.displayA = String(node.displayA ?? node.tile?.a ?? 0);
            anchor.dataset.displayB = String(node.displayB ?? node.tile?.b ?? 0);
            anchor.dataset.orientation = node.orientation || 'horizontal';
            anchor.style.cssText = [
                'position:absolute',
                'transform:none',
                `left:${rect.left}px`,
                `top:${rect.top}px`,
                `width:${rect.width}px`,
                `height:${rect.height}px`,
                'opacity:0',
                'pointer-events:none',
                'z-index:2'
            ].join(';');
            this.anchorElsByTileId.set(tileId, anchor);

            const nodeAnchor = this.getOrCreateAnchorEl('node', i);
            nodeAnchor.dataset.nodeId = String(i);
            nodeAnchor.dataset.tileId = tileId;
            nodeAnchor.style.cssText = [
                'position:absolute',
                `left:${rect.left}px`,
                `top:${rect.top}px`,
                `width:${rect.width}px`,
                `height:${rect.height}px`,
                'opacity:0',
                'pointer-events:none',
                'z-index:2'
            ].join(';');
            this.anchorElsByNodeId.set(String(i), nodeAnchor);

            const isPendingTravel = (pendingTravelId && pendingTravelId === tileId) || context?.pendingBatch?.has(tileId);
            const isActiveTravel = this.activeTileAnimations.has(tileId);
            const isNewestTile = i === lastNodeIndex && board.nodes.length > 1 && !this.animatedTileIds.has(tileId);
            const shouldUpdateGeometry = !isActiveTravel;
            const values = [node.displayA ?? node.tile?.a ?? 0, node.displayB ?? node.tile?.b ?? 0];
            const isEstablishedCross = i === board.crossNodeId && board.crossSidesClosed >= 2;
            const visualKey = `${layout.appearanceKey}:${node.orientation}:${values[0]}:${values[1]}:${isEstablishedCross}`;

            if (shouldUpdateGeometry) {
                entry.group.setAttrs({
                    x: localX,
                    y: localY,
                    offsetX: 0,
                    offsetY: 0,
                    visible: true,
                    opacity: 1,
                    scaleX: 1,
                    scaleY: 1,
                    rotation: 0
                });
            }

            // Settled tiles still move with the board, but their individual pips do not need a restyle.
            if (entry.visualKey !== visualKey) {
                entry.tile.setAttrs({
                    x: -width / 2,
                    y: -height / 2,
                    width,
                    height,
                    cornerRadius: this.metrics.tileRadius,
                    fill: this.metrics.tileFill,
                    fillPriority: !layout.tileFaceImage && this.metrics.tileHighlight ? 'linear-gradient' : 'color',
                    materialPlate: layout.tileFaceImage,
                    sceneFunc: layout.tileFaceImage ? drawMaterialPlate : undefined,
                    fillLinearGradientStartPoint: this.metrics.tileHeel ? { x: 0, y: 0 } : { x: -width / 2, y: -height / 2 },
                    fillLinearGradientEndPoint: this.metrics.tileHeel ? { x: 0, y: height } : { x: width / 2, y: height / 2 },
                    fillLinearGradientColorStops: this.metrics.tileHeel
                        ? [0,this.metrics.tileHighlight,.87,this.metrics.tileFill,.88,this.metrics.tileHeel,.93,this.metrics.tileHeel,.94,this.metrics.tileSeam,1,this.metrics.tileSeam]
                        : this.metrics.tileHighlight
                        ? [0, this.metrics.tileHighlight, 0.78, this.metrics.tileFill]
                        : [],
                    stroke: isEstablishedCross ? '#ad8956' : this.metrics.tileStroke,
                    strokeWidth: isEstablishedCross ? 1.7 : 1.5,
                    shadowColor: this.metrics.tileShadow,
                    shadowBlur: this.lowPowerMode ? 0 : 3,
                    shadowOffsetY: this.lowPowerMode ? 0 : 1,
                    perfectDrawEnabled: false,
                    shadowForStrokeEnabled: false
                });

                entry.divider.setAttrs({
                    x: node.orientation === 'horizontal' ? -1 : -width / 2 + 0.5,
                    y: node.orientation === 'horizontal' ? -height / 2 : -1,
                    width: node.orientation === 'horizontal' ? 2 : width - 1,
                    height: node.orientation === 'horizontal' ? height : 2,
                    fill: this.metrics.tileDivider,
                    opacity: 0.95
                });

                let pipCursor = 0;
                for (let halfIndex = 0; halfIndex < values.length; halfIndex++) {
                    const halfValue = Number(values[halfIndex]) || 0;
                    const halfX = node.orientation === 'horizontal'
                        ? (halfIndex === 0 ? -width / 2 : 0)
                        : -width / 2;
                    const halfY = node.orientation === 'horizontal'
                        ? -height / 2
                        : (halfIndex === 0 ? -height / 2 : 0);
                    const halfW = node.orientation === 'horizontal' ? width / 2 : width;
                    const halfH = node.orientation === 'horizontal' ? height : height / 2;
                    const pips = pipLayout(halfValue, node.orientation === 'horizontal' ? 'horizontal' : 'vertical');

                    for (let slotIndex = 0; slotIndex < 9; slotIndex++) {
                        const pip = entry.pipCircles[pipCursor++];
                        const position = getPipPosition(slotIndex, halfX, halfY, halfW, halfH);
                        const filled = pips.includes(slotIndex);
                        pip.setAttrs({
                            x: position.x,
                            y: position.y,
                            radius: Math.max(2.4, this.metrics.pipSize / 2),
                            fill: filled ? this.metrics.pipFill : 'rgba(0,0,0,0)',
                            opacity: filled ? 1 : 0,
                            shadowColor: this.metrics.pipShadow,
                            shadowBlur: filled && !this.lowPowerMode ? 1.4 : 0,
                            shadowOffsetY: filled && !this.lowPowerMode ? 0.6 : 0
                        });
                    }
                }

                entry.visualKey = visualKey;
            }

            // A resize redraw may carry an old pending context; the active flight owns visibility.
            if (isPendingTravel && !isActiveTravel) {
                entry.group.visible(false);
                this.animatedTileIds.add(tileId);
            } else if (isActiveTravel) {
                this.animatedTileIds.add(tileId);
            } else if (isNewestTile && !isReducedMotion) {
                entry.group.opacity(0);
                entry.group.scale({ x: 0.84, y: 0.84 });
                entry.group.to({
                    opacity: 1,
                    scaleX: 1,
                    scaleY: 1,
                    duration: 0.24
                });
                this.animatedTileIds.add(tileId);
            } else {
                this.animatedTileIds.add(tileId);
            }

            if (entry.group.parent === this.boardGroup) entry.group.zIndex(Math.min(i, this.boardGroup.children.length - 1));
        }

        for (const [tileId, entry] of this.tileGroupsById.entries()) {
            if (nextTileIds.has(tileId)) continue;
            this.activeTileAnimations.get(tileId)?.finish(false);
            try { entry.group.destroy(); } catch {}
            this.tileGroupsById.delete(tileId);
            this.animatedTileIds.delete(tileId);
        }

        this.pruneAnchors(nextTileIds, nextNodeIds);

        return { createdTiles, updatedTiles, totalTiles: board.nodes.length };
    }

    getTileRect(tileId) {
        if (!tileId) return null;
        const local = this.tileRects.get(String(tileId));
        if (!local) return null;
        const rootRect = this.rootEl?.getBoundingClientRect?.() || { left: 0, top: 0 };
        return {
            left: local.left + rootRect.left,
            top: local.top + rootRect.top,
            width: local.width,
            height: local.height,
            right: local.right + rootRect.left,
            bottom: local.bottom + rootRect.top,
            centerX: local.centerX + rootRect.left,
            centerY: local.centerY + rootRect.top
        };
    }

    getNodeRect(nodeId) {
        if (!Number.isInteger(Number(nodeId))) return null;
        const local = this.nodeRects.get(String(nodeId));
        if (!local) return null;
        const rootRect = this.rootEl?.getBoundingClientRect?.() || { left: 0, top: 0 };
        return {
            left: local.left + rootRect.left,
            top: local.top + rootRect.top,
            width: local.width,
            height: local.height,
            right: local.right + rootRect.left,
            bottom: local.bottom + rootRect.top,
            centerX: local.centerX + rootRect.left,
            centerY: local.centerY + rootRect.top
        };
    }

    getOpenEndAnchorRect(openEnd) {
        if (!openEnd) return null;
        const rect = this.getNodeRect(openEnd.nodeId);
        if (!rect) return null;
        const side = String(openEnd.side || '').trim();
        const offset = Math.max(10, Math.min(24, Math.max(rect.width, rect.height) * 0.38));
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

    getOpenEndChoiceRect(openEnd) {
        return this.getOpenEndAnchorRect(openEnd);
    }

    getOpenEndChoicePoint(openEnd, options = {}) {
        if (!openEnd) return null;
        const rect = this.getNodeRect(openEnd.nodeId);
        if (!rect) return null;
        const buttonSize = Math.max(32, Number(options.buttonSize || 42));
        const radius = buttonSize / 2;
        const gap = Math.max(3, Number(options.gap || 4));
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
            rect: {
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
                width: rect.width,
                height: rect.height,
                centerX: rect.left + rect.width / 2,
                centerY: rect.top + rect.height / 2
            },
            nodeId: openEnd.nodeId
        };
    }

    getBoardTileRects() {
        const rects = [];
        const rootRect = this.rootEl?.getBoundingClientRect?.() || { left: 0, top: 0 };
        for (const [tileId, local] of this.tileRects.entries()) {
            rects.push({
                tileId,
                left: local.left + rootRect.left,
                top: local.top + rootRect.top,
                right: local.right + rootRect.left,
                bottom: local.bottom + rootRect.top,
                width: local.width,
                height: local.height,
                centerX: local.centerX + rootRect.left,
                centerY: local.centerY + rootRect.top
            });
        }
        return rects;
    }

    getBoardTileLocalRects() {
        return Array.from(this.tileRects.entries()).map(([tileId, rect]) => ({
            tileId,
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
            centerX: rect.centerX,
            centerY: rect.centerY
        }));
    }

    revealTile(tileId) {
        const entry = this.tileGroupsById.get(String(tileId));
        if (entry?.group) {
            entry.group.visible(true);
            entry.group.opacity(1);
            entry.group.scale({ x: 1, y: 1 });
        }
    }

    screenRectToLocalPoint(layout, rect) {
        if (!layout || !rect) return null;
        const rootRect = this.rootEl?.getBoundingClientRect?.() || { left: 0, top: 0 };
        return {
            x: (rect.left - rootRect.left + rect.width / 2 - layout.stageWidth / 2) / layout.scale,
            y: (rect.top - rootRect.top + rect.height / 2 - layout.stageHeight / 2) / layout.scale
        };
    }

    cancelTileFlights(settle = true, cue = true) {
        for (const flight of this.activeTileAnimations.values()) flight.finish(settle, cue);
    }

    async animateTileTravel(tileId, sourceRect = null, _sourceNode = null, { contact, delayMs = 0, combo = false } = {}) {
        const key = String(tileId);
        const existing = this.activeTileAnimations.get(key);
        if (existing) return existing.promise;
        const entry = this.tileGroupsById.get(key);
        if (!entry || !this.lastLayout) {
            this.revealTile(tileId);
            if (!document.hidden) contact?.();
            return Promise.resolve();
        }

        const targetRect = this.getTileRect(tileId);
        if (!targetRect) {
            this.revealTile(tileId);
            if (!document.hidden) contact?.();
            return Promise.resolve();
        }

        const Konva = getKonva();
        if (!Konva) {
            this.revealTile(tileId);
            if (!document.hidden) contact?.();
            return Promise.resolve();
        }

        const reduceMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
        if (reduceMotion) {
            this.revealTile(tileId);
            if (!document.hidden) contact?.();
            return Promise.resolve();
        }

        const layout = this.lastLayout;
        const targetLocal = {
            x: entry.group.x(),
            y: entry.group.y()
        };
        const fallbackSourceRect = sourceRect || {
            left: targetRect.left,
            top: Math.max(8, targetRect.top - Math.max(42, targetRect.height * 1.25)),
            width: targetRect.width,
            height: targetRect.height
        };
        const sourceLocal = this.screenRectToLocalPoint(layout, fallbackSourceRect);
        if (!sourceLocal) {
            this.revealTile(tileId);
            if (!document.hidden) contact?.();
            return Promise.resolve();
        }

        const dx = targetLocal.x - sourceLocal.x;
        const dy = targetLocal.y - sourceLocal.y;
        const distance = Math.hypot(dx, dy);
        if (!Number.isFinite(distance) || typeof Konva.Animation !== 'function') {
            this.revealTile(tileId);
            if (!document.hidden) contact?.();
            return;
        }

        const startScale = Math.max(.88, Math.min(1.02,
            Number(fallbackSourceRect.height || targetRect.height) / Math.max(1, targetRect.height)));
        const arc = Math.min(26, Math.max(8, distance * layout.scale * .14)) / layout.scale;
        const tilt = dx < 0 ? -7 : 7;
        const screenDistance = distance * layout.scale;
        const duration = combo ? 190 : this.lowPowerMode
            ? Math.min(260, Math.max(170, screenDistance / 1.65))
            : Math.min(290, Math.max(180, screenDistance / 1.5));
        const landAt = .85;
        // On long chains do not repaint all 20+ tiles / hundreds of pips for
        // every airborne frame. Reuse the same stone, not a bitmap clone.
        // Create the extra canvas lazily, and cap its pixel ratio as before.
        let layer = this.layer;
        const onFlightLayer = (this.lastBoard?.nodes?.length || 0) >= 12;
        if (onFlightLayer) {
            if (!this.flightLayer) {
                this.flightLayer = new Konva.Layer({ listening: false });
                this.flightRoot = new Konva.Group({ listening: false });
                this.flightLayer.add(this.flightRoot);
                this.stage.add(this.flightLayer);
                this.flightLayer.getCanvas().setPixelRatio(this.layer.getCanvas().getPixelRatio());
            }
            this.flightRoot.setAttrs({ x: layout.stageWidth / 2, y: layout.stageHeight / 2,
                scaleX: layout.scale, scaleY: layout.scale });
            entry.group.moveTo(this.flightRoot);
            this.layer.batchDraw();
            layer = this.flightLayer;
        }
        let animation, resolve, done = false;
        const promise = new Promise((complete) => { resolve = complete; });
        const onVisibility = () => { if (document.hidden) finish(); };
        const finish = (settle = true, cue = true) => {
            if (done) return;
            done = true;
            document.removeEventListener('visibilitychange', onVisibility);
            animation?.stop();
            this.activeTileAnimations.delete(key);
            try {
                if (onFlightLayer && this.boardGroup && this.tileGroupsById.get(key) === entry) {
                    entry.group.moveTo(this.boardGroup);
                    const i = this.lastBoard?.nodes?.findIndex(n => n.tile.id === key);
                    if (i >= 0) entry.group.zIndex(Math.min(i, this.boardGroup.children.length - 1));
                    this.layer?.batchDraw();
                    layer.batchDraw();
                }
                if (settle && this.tileGroupsById.get(key) === entry) {
                    entry.group.position(targetLocal);
                    entry.group.rotation(0);
                    this.revealTile(key);
                    layer?.batchDraw();
                    if (cue) contact?.();
                }
            } finally {
                resolve();
            }
        };
        const draw = (progress) => {
            const t = Math.min(1, progress / landAt);
            const slide = 1 - (1 - t) ** 2;
            const lift = Math.sin(Math.PI * slide);
            const settle = progress > landAt ? Math.sin(Math.PI * (progress - landAt) / (1 - landAt)) : 0;
            const scale = startScale + (1 - startScale) * slide;
            entry.group.position({ x: sourceLocal.x + dx * slide, y: sourceLocal.y + dy * slide - arc * lift });
            entry.group.rotation(tilt * Math.sin(2 * Math.PI * slide));
            entry.group.scale({ x: scale + .022 * settle, y: scale - .027 * settle });
        };

        this.animatedTileIds.add(key);
        this.activeTileAnimations.set(key, { promise, finish });
        try {
            entry.group.visible(true);
            entry.group.opacity(1);
            draw(0);
            animation = new Konva.Animation((frame) => {
                const progress = Math.min(1, Math.max(0, (Number(frame?.time || 0) - delayMs) / duration));
                draw(progress);
                if (progress >= landAt) contact?.();
                if (progress >= 1) { finish(); return false; }
                return true;
            }, layer);
            document.addEventListener('visibilitychange', onVisibility);
            if (document.hidden) finish();
            else animation.start();
        } catch (error) {
            this.log('animate-fallback', error);
            finish();
        }
        return promise;
    }
}
