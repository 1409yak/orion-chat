/* OrionWeb/js/monopoly-3d-tokens.js — Sculpted 3D Metallic Monopoly Tokens (Classic IIFE) */
(function () {
    'use strict';

    const T = (typeof window !== 'undefined' && window.THREE_MONO) ? window.THREE_MONO : null;

    let _webglSupported = null;
    function isSupported() {
        if (!T || !T.WebGLRenderer) return false;
        if (_webglSupported !== null) return _webglSupported;
        try {
            const c = document.createElement('canvas');
            const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
            _webglSupported = Boolean(gl);
        } catch (_) {
            _webglSupported = false;
        }
        return _webglSupported;
    }

    // Shared helper to build metallic materials matching classic pewter board-game pieces
    function makeMaterials(accentHex) {
        const accent = new T.Color(accentHex || '#10b981');
        return {
            metal: new T.MeshStandardMaterial({
                color: 0xd9e0e8,
                metalness: 0.82,
                roughness: 0.24
            }),
            metalDark: new T.MeshStandardMaterial({
                color: 0x3b4452,
                metalness: 0.55,
                roughness: 0.42
            }),
            rubber: new T.MeshStandardMaterial({
                color: 0x181c22,
                metalness: 0.12,
                roughness: 0.78
            }),
            glass: new T.MeshStandardMaterial({
                color: 0x9bd6ff,
                metalness: 0.6,
                roughness: 0.15,
                transparent: true,
                opacity: 0.85
            }),
            gold: new T.MeshStandardMaterial({
                color: 0xf5d07a,
                metalness: 0.88,
                roughness: 0.22
            }),
            accent: new T.MeshStandardMaterial({
                color: accent,
                metalness: 0.42,
                roughness: 0.32,
                emissive: accent.clone().multiplyScalar(0.18)
            }),
            gem: T.MeshPhysicalMaterial
                ? new T.MeshPhysicalMaterial({
                    color: accent.clone().lerp(new T.Color(0xe0f2fe), 0.45),
                    metalness: 0.25,
                    roughness: 0.08,
                    clearcoat: 1.0,
                    clearcoatRoughness: 0.06,
                    transparent: true,
                    opacity: 0.92
                })
                : new T.MeshStandardMaterial({
                    color: accent.clone().lerp(new T.Color(0xe0f2fe), 0.45),
                    metalness: 0.35,
                    roughness: 0.1,
                    transparent: true,
                    opacity: 0.92
                })
        };
    }

    function addPedestal(group, mats) {
        // Slim brushed pewter coin base + player-colored accent ring
        const base = new T.Mesh(new T.CylinderGeometry(0.42, 0.46, 0.08, 24), mats.metalDark);
        base.position.y = 0.04;
        group.add(base);

        const ring = new T.Mesh(new T.TorusGeometry(0.42, 0.045, 10, 28), mats.accent);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 0.07;
        group.add(ring);

        // Soft contact shadow disc underneath
        const shadow = new T.Mesh(
            new T.CircleGeometry(0.5, 24),
            new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.36, depthWrite: false })
        );
        shadow.rotation.x = -Math.PI / 2;
        shadow.position.y = 0.005;
        shadow.name = 'groundShadow';
        group.add(shadow);
    }

    function buildCar(mats) {
        const g = new T.Group();
        // Lower chassis
        const body = new T.Mesh(new T.BoxGeometry(0.44, 0.18, 0.78), mats.metal);
        body.position.set(0, 0.22, 0);
        g.add(body);

        // Sculpted hood taper
        const hood = new T.Mesh(new T.BoxGeometry(0.38, 0.08, 0.3), mats.metal);
        hood.position.set(0, 0.31, 0.2);
        hood.rotation.x = 0.12;
        g.add(hood);

        // Player-color racing stripe
        const stripe = new T.Mesh(new T.BoxGeometry(0.11, 0.025, 0.76), mats.accent);
        stripe.position.set(0, 0.32, 0);
        g.add(stripe);

        // Cabin
        const cabin = new T.Mesh(new T.BoxGeometry(0.36, 0.16, 0.32), mats.metal);
        cabin.position.set(0, 0.37, -0.07);
        g.add(cabin);

        // Angled windshield
        const ws = new T.Mesh(new T.BoxGeometry(0.34, 0.14, 0.04), mats.glass);
        ws.position.set(0, 0.36, 0.09);
        ws.rotation.x = -0.35;
        g.add(ws);

        // 4 wheels with rubber tires & metallic rims
        const wheelPositions = [
            [-0.22, 0.15, 0.23], [0.22, 0.15, 0.23],
            [-0.22, 0.15, -0.23], [0.22, 0.15, -0.23]
        ];
        const tireGeo = new T.CylinderGeometry(0.115, 0.115, 0.08, 16);
        const rimGeo = new T.CylinderGeometry(0.06, 0.06, 0.09, 12);
        wheelPositions.forEach(([x, y, z]) => {
            const tire = new T.Mesh(tireGeo, mats.rubber);
            tire.rotation.z = Math.PI / 2;
            tire.position.set(x, y, z);
            g.add(tire);
            const rim = new T.Mesh(rimGeo, mats.metal);
            rim.rotation.z = Math.PI / 2;
            rim.position.set(x, y, z);
            g.add(rim);
        });

        // Headlights
        const hlGeo = new T.SphereGeometry(0.048, 10, 8);
        [-0.14, 0.14].forEach((x) => {
            const hl = new T.Mesh(hlGeo, mats.gold);
            hl.position.set(x, 0.24, 0.39);
            g.add(hl);
        });

        return g;
    }

    function buildHat(mats) {
        const g = new T.Group();
        // Flared curved brim via LatheGeometry
        const pts = [
            new T.Vector2(0.0, 0.08),
            new T.Vector2(0.32, 0.09),
            new T.Vector2(0.42, 0.13),
            new T.Vector2(0.44, 0.17),
            new T.Vector2(0.38, 0.18),
            new T.Vector2(0.24, 0.14),
            new T.Vector2(0.22, 0.18),
            new T.Vector2(0.26, 0.62),
            new T.Vector2(0.29, 0.72),
            new T.Vector2(0.0, 0.73)
        ];
        const brimCrown = new T.Mesh(new T.LatheGeometry(pts, 28), mats.metal);
        brimCrown.position.y = 0.03;
        g.add(brimCrown);

        // Satin player-color ribbon band
        const band = new T.Mesh(new T.CylinderGeometry(0.245, 0.232, 0.11, 24), mats.accent);
        band.position.y = 0.26;
        g.add(band);

        // Small gold buckle
        const buckle = new T.Mesh(new T.BoxGeometry(0.11, 0.08, 0.04), mats.gold);
        buckle.position.set(0, 0.26, 0.235);
        g.add(buckle);

        return g;
    }

    function buildDog(mats) {
        const g = new T.Group();
        // Blocky Scottie torso
        const torso = new T.Mesh(new T.BoxGeometry(0.28, 0.24, 0.50), mats.metal);
        torso.position.set(0, 0.30, -0.02);
        g.add(torso);

        // 4 stubby legs
        const legGeo = new T.BoxGeometry(0.09, 0.18, 0.10);
        [[-0.085, 0.15, 0.15], [0.085, 0.15, 0.15], [-0.085, 0.15, -0.18], [0.085, 0.15, -0.18]].forEach(([x, y, z]) => {
            const leg = new T.Mesh(legGeo, mats.metal);
            leg.position.set(x, y, z);
            g.add(leg);
        });

        // Neck & player-colored collar
        const neck = new T.Mesh(new T.CylinderGeometry(0.11, 0.13, 0.14, 12), mats.metal);
        neck.position.set(0, 0.43, 0.18);
        neck.rotation.x = 0.2;
        g.add(neck);

        const collar = new T.Mesh(new T.TorusGeometry(0.125, 0.032, 8, 18), mats.accent);
        collar.rotation.x = Math.PI / 2 - 0.15;
        collar.position.set(0, 0.42, 0.18);
        g.add(collar);

        // Terrier head & snout
        const head = new T.Mesh(new T.BoxGeometry(0.22, 0.20, 0.24), mats.metal);
        head.position.set(0, 0.54, 0.22);
        g.add(head);

        const snout = new T.Mesh(new T.BoxGeometry(0.13, 0.12, 0.18), mats.metal);
        snout.position.set(0, 0.50, 0.38);
        g.add(snout);

        const nose = new T.Mesh(new T.SphereGeometry(0.035, 8, 8), mats.rubber);
        nose.position.set(0, 0.52, 0.47);
        g.add(nose);

        // Perked triangular ears
        const earGeo = new T.ConeGeometry(0.055, 0.14, 4);
        [-0.075, 0.075].forEach((x) => {
            const ear = new T.Mesh(earGeo, mats.metal);
            ear.position.set(x, 0.69, 0.18);
            ear.rotation.y = Math.PI / 4;
            g.add(ear);
        });

        // Upright tail
        const tail = new T.Mesh(new T.ConeGeometry(0.045, 0.22, 8), mats.metal);
        tail.position.set(0, 0.47, -0.25);
        tail.rotation.x = -0.35;
        g.add(tail);

        return g;
    }

    function buildShip(mats) {
        const g = new T.Group();
        // Faceted hull
        const hull = new T.Mesh(new T.BoxGeometry(0.28, 0.16, 0.66), mats.metal);
        hull.position.set(0, 0.17, 0);
        g.add(hull);

        // Pointed bow
        const bow = new T.Mesh(new T.ConeGeometry(0.20, 0.32, 4), mats.metal);
        bow.rotation.x = Math.PI / 2;
        bow.rotation.z = Math.PI / 4;
        bow.scale.set(0.95, 1, 0.56);
        bow.position.set(0, 0.17, 0.46);
        g.add(bow);

        // Waterline player-color hull stripe
        const stripe = new T.Mesh(new T.BoxGeometry(0.30, 0.045, 0.68), mats.accent);
        stripe.position.set(0, 0.12, 0);
        g.add(stripe);

        // Tiered deck & bridge
        const deck = new T.Mesh(new T.BoxGeometry(0.20, 0.12, 0.38), mats.metal);
        deck.position.set(0, 0.30, -0.02);
        g.add(deck);

        const bridge = new T.Mesh(new T.BoxGeometry(0.14, 0.14, 0.18), mats.metalDark);
        bridge.position.set(0, 0.42, 0.03);
        g.add(bridge);

        // Dual smokestacks
        const stackGeo = new T.CylinderGeometry(0.042, 0.05, 0.19, 12);
        [-0.06, -0.17].forEach((z) => {
            const stack = new T.Mesh(stackGeo, mats.metalDark);
            stack.position.set(0, 0.44, z);
            stack.rotation.x = -0.15;
            g.add(stack);
        });

        // Front turret
        const turret = new T.Mesh(new T.CylinderGeometry(0.06, 0.075, 0.07, 10), mats.metal);
        turret.position.set(0, 0.27, 0.26);
        g.add(turret);
        const barrel = new T.Mesh(new T.CylinderGeometry(0.015, 0.015, 0.20, 8), mats.metalDark);
        barrel.rotation.x = Math.PI / 2 - 0.12;
        barrel.position.set(0, 0.29, 0.35);
        g.add(barrel);

        return g;
    }

    function buildBoot(mats) {
        const g = new T.Group();
        // Sole & heel
        const sole = new T.Mesh(new T.BoxGeometry(0.26, 0.06, 0.56), mats.rubber);
        sole.position.set(0, 0.11, 0.04);
        g.add(sole);

        const heel = new T.Mesh(new T.BoxGeometry(0.25, 0.09, 0.18), mats.rubber);
        heel.position.set(0, 0.125, -0.15);
        g.add(heel);

        // Rounded toe & foot body
        const foot = new T.Mesh(new T.BoxGeometry(0.24, 0.18, 0.42), mats.metal);
        foot.position.set(0, 0.22, 0.04);
        g.add(foot);

        const toe = new T.Mesh(new T.SphereGeometry(0.125, 14, 12), mats.metal);
        toe.scale.set(0.96, 0.72, 1.15);
        toe.position.set(0, 0.20, 0.26);
        g.add(toe);

        // Ankle shaft
        const shaft = new T.Mesh(new T.CylinderGeometry(0.135, 0.125, 0.44, 16), mats.metal);
        shaft.position.set(0, 0.46, -0.11);
        shaft.rotation.x = -0.06;
        g.add(shaft);

        // Upper cuff trim in player color
        const cuff = new T.Mesh(new T.TorusGeometry(0.135, 0.042, 10, 20), mats.accent);
        cuff.rotation.x = Math.PI / 2;
        cuff.position.set(0, 0.65, -0.12);
        g.add(cuff);

        return g;
    }

    function buildDiamond(mats) {
        const g = new T.Group();
        // Metallic crown bezel setting in player color
        const bezel = new T.Mesh(new T.CylinderGeometry(0.28, 0.18, 0.18, 12), mats.accent);
        bezel.position.y = 0.20;
        g.add(bezel);

        // Prongs
        for (let i = 0; i < 4; i++) {
            const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
            const prong = new T.Mesh(new T.CylinderGeometry(0.025, 0.03, 0.26, 8), mats.gold);
            prong.position.set(Math.cos(a) * 0.23, 0.34, Math.sin(a) * 0.23);
            g.add(prong);
        }

        // Brilliant-cut diamond crystal (faceted octahedron stretched + table crown)
        const pavilion = new T.Mesh(new T.ConeGeometry(0.28, 0.30, 8), mats.gem);
        pavilion.rotation.x = Math.PI;
        pavilion.position.y = 0.34;
        g.add(pavilion);

        const crown = new T.Mesh(new T.CylinderGeometry(0.17, 0.28, 0.16, 8), mats.gem);
        crown.position.y = 0.57;
        g.add(crown);

        return g;
    }

    function createTokenMesh(tokenId, accentHex) {
        const group = new T.Group();
        const mats = makeMaterials(accentHex);
        addPedestal(group, mats);

        let model;
        switch (tokenId) {
            case 'car': model = buildCar(mats); break;
            case 'hat': model = buildHat(mats); break;
            case 'dog': model = buildDog(mats); break;
            case 'ship': model = buildShip(mats); break;
            case 'boot': model = buildBoot(mats); break;
            case 'gem':
            case 'diamond':
            default: model = buildDiamond(mats); break;
        }
        model.name = 'modelBody';
        group.add(model);
        group.userData = { tokenId, accentHex, mats };
        return group;
    }

    function setupLighting(scene) {
        const hemi = new T.HemisphereLight(0xf1f5f9, 0x1e293b, 1.35);
        scene.add(hemi);

        const key = new T.DirectionalLight(0xffffff, 2.2);
        key.position.set(5, 10, 7);
        scene.add(key);

        const rim = new T.DirectionalLight(0x93c5fd, 1.05);
        rim.position.set(-6, 5, -5);
        scene.add(rim);

        const warm = new T.DirectionalLight(0xfde68a, 0.65);
        warm.position.set(0, -3, 6);
        scene.add(warm);
    }

    // =========================================================================
    // BOARD-WIDE SINGLE WEBGL OVERLAY
    // =========================================================================
    const boardState = {
        boardEl: null,
        canvas: null,
        renderer: null,
        scene: null,
        camera: null,
        rafId: null,
        width: 0,
        height: 0,
        lowPower: false,
        tokens: new Map(), // uid -> { mesh, tokenId, color, curX, curY, curZ, targetX, targetY, targetZ, animStart, animDur, startX, startY, startZ, facing, targetFacing, isActive, inJail }
        lastRenderData: [],
        lastTime: 0
    };

    function ensureBoardRenderer(boardEl) {
        if (!isSupported() || !boardEl) return false;
        const needNewCanvas = !boardState.canvas || boardState.boardEl !== boardEl || !boardEl.contains(boardState.canvas);
        if (needNewCanvas) {
            disposeBoardCanvasOnly();
            const canvas = document.createElement('canvas');
            canvas.className = 'mp-3d-board-canvas';
            canvas.setAttribute('aria-hidden', 'true');
            boardEl.appendChild(canvas);
            boardState.boardEl = boardEl;
            boardState.canvas = canvas;

            try {
                const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: !boardState.lowPower, powerPreference: boardState.lowPower ? 'low-power' : 'high-performance' });
                renderer.setClearColor(0x000000, 0);
                if (renderer.shadowMap) renderer.shadowMap.enabled = false;
                if (T.SRGBColorSpace) renderer.outputColorSpace = T.SRGBColorSpace;
                if (T.ACESFilmicToneMapping) {
                    renderer.toneMapping = T.ACESFilmicToneMapping;
                    renderer.toneMappingExposure = 1.12;
                }
                boardState.renderer = renderer;
            } catch (_) {
                disposeBoard();
                _webglSupported = false;
                return false;
            }

            const scene = new T.Scene();
            setupLighting(scene);
            boardState.scene = scene;

            const camera = new T.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
            boardState.camera = camera;
            boardState.tokens.clear();
        }
        resizeBoardRenderer();
        return true;
    }

    function resizeBoardRenderer(force = false) {
        const boardEl = boardState.boardEl;
        const renderer = boardState.renderer;
        const camera = boardState.camera;
        if (!boardEl || !renderer || !camera) return;
        const rect = boardEl.getBoundingClientRect();
        const w = Math.max(10, Math.round(rect.width));
        const h = Math.max(10, Math.round(rect.height));
        if (!force && w === boardState.width && h === boardState.height) return;
        boardState.width = w;
        boardState.height = h;
        const isMobile = window.innerWidth <= 768;
        const dpr = boardState.lowPower ? 1.0 : Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2);
        renderer.setPixelRatio(dpr);
        renderer.setSize(w, h, false);

        // Orthographic view aligned to board pixels (100px = 1 world unit)
        const halfW = w / 2;
        const halfH = h / 2;
        camera.left = -halfW;
        camera.right = halfW;
        camera.top = halfH;
        camera.bottom = -halfH;
        camera.near = -2000;
        camera.far = 2000;
        // Tabletop camera looking slightly tilted (~38 deg from vertical)
        camera.position.set(0, 520, 400);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
    }

    // Convert board-relative pixel point (px, py) to world coords on y=0 plane
    // Because ortho camera is looking down from (0, 520, 400), world Z maps vertically with sin(angle)
    function boardPxToWorld(px, py) {
        const w = boardState.width || 600;
        const h = boardState.height || 600;
        const x = px - w / 2;
        // Inverse projection compensation for ~38° tilt
        const tiltSin = 520 / Math.hypot(520, 400); // ~0.793
        const z = (py - h / 2) / tiltSin;
        return { x, z };
    }

    function getTileCenterPx(boardEl, tileIdx) {
        const tile = boardEl.querySelector(`.mp-tile[data-space="${tileIdx}"]`);
        if (!tile) return null;
        const bRect = boardEl.getBoundingClientRect();
        const tRect = tile.getBoundingClientRect();
        return {
            px: (tRect.left - bRect.left) + tRect.width / 2,
            py: (tRect.top - bRect.top) + tRect.height / 2,
            w: tRect.width,
            h: tRect.height
        };
    }

    // Compute board walking direction angle (yaw) based on tile index
    function getFacingForTile(tileIdx) {
        if (tileIdx >= 0 && tileIdx < 10) return -Math.PI / 2; // walking left
        if (tileIdx >= 10 && tileIdx < 20) return Math.PI; // walking up
        if (tileIdx >= 20 && tileIdx < 30) return Math.PI / 2; // walking right
        return 0; // walking down
    }

    function getClusterOffset(slotIndex, totalCount, tileW) {
        if (totalCount <= 1) return { ox: 0, oz: 0 };
        const spread = Math.min(tileW * 0.25, 16);
        const offsets = totalCount === 2
            ? [[-spread * 0.7, 0], [spread * 0.7, 0]]
            : totalCount === 3
                ? [[-spread * 0.75, -spread * 0.45], [spread * 0.75, -spread * 0.45], [0, spread * 0.6]]
                : [
                    [-spread * 0.78, -spread * 0.58], [spread * 0.78, -spread * 0.58],
                    [-spread * 0.78, spread * 0.58], [spread * 0.78, spread * 0.58],
                    [0, -spread * 0.05], [0, spread * 0.9]
                ];
        const pair = offsets[slotIndex % offsets.length] || [0, 0];
        return { ox: pair[0], oz: pair[1] };
    }

    function syncBoard(boardEl, tokensData, opts = {}) {
        const nextLowPower = Boolean(opts.lowPower);
        const lowPowerChanged = nextLowPower !== boardState.lowPower;
        boardState.lowPower = nextLowPower;
        if (!ensureBoardRenderer(boardEl)) return false;
        boardState.lastRenderData = tokensData || [];
        resizeBoardRenderer(lowPowerChanged);

        // Group active tokens by tile index for neat 2x2/2x3 clustering
        const byTile = new Map();
        (tokensData || []).forEach((td) => {
            const key = Number(td.tileIdx) || 0;
            if (!byTile.has(key)) byTile.set(key, []);
            byTile.get(key).push(td);
        });

        const seenUids = new Set();
        const now = performance.now();
        const baseScale = Math.max(20, Math.min(44, (boardState.width || 600) * 0.048));

        byTile.forEach((list, tileIdx) => {
            const center = getTileCenterPx(boardEl, tileIdx);
            if (!center) return;
            list.forEach((td, i) => {
                seenUids.add(td.uid);
                const { ox, oz } = getClusterOffset(i, list.length, center.w);
                const world = boardPxToWorld(center.px + ox, center.py + oz);
                const targetFacing = getFacingForTile(tileIdx);

                let entry = boardState.tokens.get(td.uid);
                const needsRebuild = !entry || entry.tokenId !== td.tokenId || entry.color !== td.color;
                if (needsRebuild) {
                    if (entry?.mesh) boardState.scene.remove(entry.mesh);
                    const mesh = createTokenMesh(td.tokenId, td.color);
                    mesh.position.set(world.x, 0, world.z);
                    mesh.rotation.y = targetFacing;
                    mesh.scale.setScalar(baseScale);
                    boardState.scene.add(mesh);
                    entry = {
                        uid: td.uid,
                        mesh,
                        tokenId: td.tokenId,
                        color: td.color,
                        tileIdx,
                        curX: world.x, curY: 0, curZ: world.z,
                        startX: world.x, startY: 0, startZ: world.z,
                        targetX: world.x, targetY: 0, targetZ: world.z,
                        facing: targetFacing,
                        targetFacing,
                        animStart: 0,
                        animDur: 0,
                        isHopping: false,
                        isActive: Boolean(td.isActive),
                        inJail: Boolean(td.inJail)
                    };
                    boardState.tokens.set(td.uid, entry);
                } else {
                    const moved = Math.hypot(world.x - entry.targetX, world.z - entry.targetZ) > 2;
                    entry.isActive = Boolean(td.isActive);
                    entry.inJail = Boolean(td.inJail);
                    entry.mesh.scale.setScalar(entry.isActive ? baseScale * 1.12 : baseScale);
                    if (moved) {
                        entry.startX = entry.curX;
                        entry.startY = entry.curY;
                        entry.startZ = entry.curZ;
                        entry.targetX = world.x;
                        entry.targetY = 0;
                        entry.targetZ = world.z;
                        entry.targetFacing = targetFacing;
                        entry.tileIdx = tileIdx;
                        entry.animStart = now;
                        entry.animDur = (opts.hopUid === td.uid && opts.triggerHop) ? 145 : (opts.instant ? 0 : 190);
                        entry.isHopping = Boolean(opts.hopUid === td.uid && opts.triggerHop);
                    }
                }
            });
        });

        // Remove tokens no longer active on board (e.g. bankrupt)
        boardState.tokens.forEach((entry, uid) => {
            if (!seenUids.has(uid)) {
                boardState.scene.remove(entry.mesh);
                boardState.tokens.delete(uid);
            }
        });

        ensureBoardLoop();
        return true;
    }

    function lerpAngle(a, b, t) {
        let diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        return a + diff * t;
    }

    function stepBoardLoop(now) {
        if (!boardState.renderer || !boardState.scene || !boardState.camera || !boardState.boardEl) {
            boardState.rafId = null;
            return;
        }
        if (!document.body.contains(boardState.boardEl)) {
            disposeBoard();
            return;
        }

        resizeBoardRenderer();
        const tSec = now * 0.001;
        let anyAnimating = false;

        boardState.tokens.forEach((entry) => {
            let hopY = 0;
            let tiltX = 0;
            if (entry.animDur > 0 && entry.animStart > 0) {
                anyAnimating = true;
                const rawT = Math.min(1, (now - entry.animStart) / entry.animDur);
                const ease = 1 - Math.pow(1 - rawT, 3);
                entry.curX = entry.startX + (entry.targetX - entry.startX) * ease;
                entry.curZ = entry.startZ + (entry.targetZ - entry.startZ) * ease;
                // True parabolic 3D jump arc!
                hopY = Math.sin(rawT * Math.PI) * (entry.isHopping ? 34 : 18);
                tiltX = Math.sin(rawT * Math.PI * 2) * 0.14;
                entry.facing = lerpAngle(entry.facing, entry.targetFacing, 0.25);
                if (rawT >= 1) {
                    entry.animDur = 0;
                    entry.isHopping = false;
                    entry.facing = entry.targetFacing;
                }
            } else {
                entry.curX = entry.targetX;
                entry.curZ = entry.targetZ;
                if (boardState.lowPower) {
                    entry.facing = entry.targetFacing;
                } else {
                    entry.facing = lerpAngle(entry.facing, entry.targetFacing, 0.12);
                }
            }

            // Gentle idle float for active-turn piece (skipped in Low-Power 3D mode)
            const idleY = (!boardState.lowPower && entry.isActive) ? (Math.sin(tSec * 3.2) * 2.5 + 3.5) : 0;
            entry.curY = hopY + idleY;

            entry.mesh.position.set(entry.curX, entry.curY, entry.curZ);
            entry.mesh.rotation.y = entry.facing;
            const body = entry.mesh.getObjectByName('modelBody');
            if (body) body.rotation.x = tiltX;

            // Keep ground shadow pinned to board surface and scaled with jump height (hidden in Low-Power 3D)
            const shadow = entry.mesh.getObjectByName('groundShadow');
            if (shadow) {
                shadow.visible = !boardState.lowPower;
                if (!boardState.lowPower) {
                    shadow.position.y = -(entry.curY / Math.max(1, entry.mesh.scale.y)) + 0.005;
                    const sFactor = Math.max(0.55, 1 - (entry.curY / 75));
                    shadow.scale.setScalar(sFactor);
                }
            }
        });

        boardState.renderer.render(boardState.scene, boardState.camera);
        if (boardState.lowPower && !anyAnimating) {
            boardState.rafId = null;
            return;
        }
        boardState.rafId = requestAnimationFrame(stepBoardLoop);
    }

    function ensureBoardLoop() {
        if (!boardState.rafId) {
            boardState.rafId = requestAnimationFrame(stepBoardLoop);
        }
    }

    function disposeBoardCanvasOnly() {
        if (boardState.rafId) {
            cancelAnimationFrame(boardState.rafId);
            boardState.rafId = null;
        }
        if (boardState.renderer) {
            try { boardState.renderer.dispose(); } catch (_) {}
            boardState.renderer = null;
        }
        if (boardState.canvas && boardState.canvas.parentNode) {
            boardState.canvas.parentNode.removeChild(boardState.canvas);
        }
        boardState.canvas = null;
        boardState.boardEl = null;
        boardState.scene = null;
        boardState.camera = null;
        boardState.width = 0;
        boardState.height = 0;
        boardState.tokens.clear();
    }

    function disposeBoard() {
        disposeBoardCanvasOnly();
    }

    // =========================================================================
    // SHARED OFFSCREEN LOBBY 3D PREVIEWS (Zero extra WebGL contexts!)
    // =========================================================================
    const previewState = {
        renderer: null,
        scene: null,
        camera: null,
        models: new Map(), // tokenId -> { group, color }
        rafId: null,
        rootEl: null
    };

    function ensurePreviewRenderer() {
        if (!isSupported()) return false;
        if (previewState.renderer) return true;
        try {
            const offCanvas = document.createElement('canvas');
            offCanvas.width = 112;
            offCanvas.height = 112;
            const renderer = new T.WebGLRenderer({ canvas: offCanvas, alpha: true, antialias: true });
            renderer.setPixelRatio(1);
            renderer.setSize(112, 112, false);
            renderer.setClearColor(0x000000, 0);
            if (T.SRGBColorSpace) renderer.outputColorSpace = T.SRGBColorSpace;
            if (T.ACESFilmicToneMapping) {
                renderer.toneMapping = T.ACESFilmicToneMapping;
                renderer.toneMappingExposure = 1.18;
            }
            const scene = new T.Scene();
            setupLighting(scene);
            const camera = new T.PerspectiveCamera(34, 1, 0.1, 20);
            camera.position.set(0, 0.95, 2.15);
            camera.lookAt(0, 0.32, 0);
            previewState.renderer = renderer;
            previewState.scene = scene;
            previewState.camera = camera;
            return true;
        } catch (_) {
            return false;
        }
    }

    function stopLobbyPreviews() {
        if (previewState.rafId) {
            cancelAnimationFrame(previewState.rafId);
            previewState.rafId = null;
        }
        previewState.rootEl = null;
    }

    function renderLobbyPreviews(rootEl, tokenColorsMap, opts = {}) {
        const lowPower = Boolean(opts && opts.lowPower);
        if (!rootEl || !ensurePreviewRenderer()) return false;
        stopLobbyPreviews();
        previewState.rootEl = rootEl;

        const slots = Array.from(rootEl.querySelectorAll('.mp-token-3d-slot[data-token-id]'));
        if (!slots.length) return false;

        slots.forEach((slot) => {
            const tokenId = slot.dataset.tokenId;
            const color = (tokenColorsMap && tokenColorsMap[tokenId]) || '#10b981';
            let cv = slot.querySelector('canvas');
            if (!cv) {
                cv = document.createElement('canvas');
                cv.width = 112;
                cv.height = 112;
                cv.className = 'mp-token-3d-canvas';
                slot.innerHTML = '';
                slot.appendChild(cv);
            }
            if (!previewState.models.has(tokenId) || previewState.models.get(tokenId).color !== color) {
                const mesh = createTokenMesh(tokenId, color);
                previewState.models.set(tokenId, { mesh, color });
            }
        });

        const drawFrame = (angle) => {
            if (!previewState.rootEl || !document.body.contains(previewState.rootEl)) {
                stopLobbyPreviews();
                return false;
            }
            const curSlots = previewState.rootEl.querySelectorAll('.mp-token-3d-slot[data-token-id]');
            if (!curSlots.length) {
                stopLobbyPreviews();
                return false;
            }
            const { renderer, scene, camera } = previewState;
            curSlots.forEach((slot, idx) => {
                const tokenId = slot.dataset.tokenId;
                const entry = previewState.models.get(tokenId);
                const cv = slot.querySelector('canvas');
                if (!entry || !cv) return;
                const ctx = cv.getContext('2d');
                if (!ctx) return;

                // Swap single model into preview scene & draw to 2D canvas
                scene.children.filter((c) => c.userData && c.userData.isPreviewToken).forEach((c) => scene.remove(c));
                entry.mesh.userData.isPreviewToken = true;
                entry.mesh.rotation.y = angle + idx * 0.4;
                const sh = entry.mesh.getObjectByName('groundShadow');
                if (sh) sh.visible = !lowPower;
                scene.add(entry.mesh);
                renderer.render(scene, camera);

                ctx.clearRect(0, 0, cv.width, cv.height);
                ctx.drawImage(renderer.domElement, 0, 0, cv.width, cv.height);
            });
            return true;
        };

        if (lowPower) {
            drawFrame(0.65);
            return true;
        }

        const loop = (now) => {
            if (!drawFrame(now * 0.0012)) return;
            previewState.rafId = requestAnimationFrame(loop);
        };
        previewState.rafId = requestAnimationFrame(loop);
        return true;
    }

    function disposePreviewRenderer() {
        stopLobbyPreviews();
        if (previewState.renderer) {
            try { previewState.renderer.dispose(); } catch (_) {}
            previewState.renderer = null;
        }
        previewState.scene = null;
        previewState.camera = null;
        previewState.models.clear();
    }

    const monopoly3D = {
        isSupported,
        syncBoard,
        disposeBoard,
        renderLobbyPreviews,
        stopLobbyPreviews,
        disposePreviewRenderer,
        setLowPower: (val) => {
            boardState.lowPower = Boolean(val);
            if (boardState.renderer && boardState.boardEl) {
                resizeBoardRenderer(true);
                ensureBoardLoop();
            }
        }
    };

    if (typeof window !== 'undefined') {
        window.Orion = window.Orion || {};
        window.Orion.monopoly3D = monopoly3D;
    }
})();
