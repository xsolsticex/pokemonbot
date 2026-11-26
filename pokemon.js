
/* ================= CONFIGURACIÓN ================= */

const LEGACY_WALLET_CHANNEL = 'xhipicolgaox';
const CFG = {
    // --- IMÁGENES DEL ENTRENADOR ---
    // Ya incluyen tu sprite. Para cambiarlas pon una ruta, por ejemplo: idle: 'img/entrenador_idle.png'
    // (PNG con fondo transparente, los 4 del mismo tamaño y con los pies abajo). Si dejas '' se usa el diseño provisional.
    TRAINER: {
        idle: TRAINER_SPRITES.idle,       // en reposo (fotograma 1)
        idle2: TRAINER_SPRITES.idle2,     // en reposo (fotograma 2): se alterna con el 1 para animarlo. Opcional
        // preparando el lanzamiento, con la bola en la mano: una imagen por tipo (Poké, Super, Ultra). Si pones solo una, se usa siempre
        windup: [TRAINER_SPRITES.windup, TRAINER_SPRITES.windup_super, TRAINER_SPRITES.windup_ultra],
        throw: TRAINER_SPRITES.throw,     // lanzando (brazo extendido)
        height: 300,     // altura en píxeles (a pantalla de ~1100x700)
        flip: false,     // true si tus imágenes miran hacia la izquierda
        hand: { x: .584, y: .685 }, // de dónde sale la pokeball: x = a la derecha del centro, y = hacia arriba desde los pies (en fracción de la altura)
    },
    SHOT_TIMEOUT_MS: 30000,
    THROWS: 3,            // máximo de lanzamientos por turno
    START_COINS: 2000,
    START_BALLS: 5,
    INCOME_COINS: 50,
    INCOME_INTERVAL_MS: 5 * 60 * 1000,
    LEGENDARY_SPAWN_WEIGHT: 1 / 4, // peso por especie legendaria o singular frente a una normal
    SHINY_ODDS: 1 / 64,   // probabilidad de variocolor en cualquier encuentro
    QUEUE_MAX: 30,
    USER_COOLDOWN_S: 30,  // espera antes de que el mismo usuario pueda volver a la cola
    GAP_MS: 2200,         // pausa entre turnos
    COMMANDS: ['capturar', 'catch', 'atrapar'],
};
const BALLS = [
    { id: 'poke', n: 'Poké Ball', price: 50, m: 1, c: '#e8483c' },
    { id: 'super', n: 'Super Ball', price: 100, m: 1.5, c: '#3a78e0' },
    { id: 'ultra', n: 'Ultra Ball', price: 200, m: 2, c: '#f2b830' },
    { id: 'master', n: 'Master Ball', price: 5000, guaranteed: true, c: '#773cac' },
];
// La bola de la animación usa el mismo dibujo que la de tu sprite (una por tipo). Para cambiarla pon una ruta en img.
BALLS.forEach((ball, i) => {
    const sprite = TRAINER_SPRITES['ball' + i];
    if (!sprite) return;
    ball.img = new Image();
    ball.img.src = sprite;
});
const BALL_TYPES = BALLS.map(ball => ball.id).join('|');

/* ================= UTILIDADES ================= */
const $ = s => document.querySelector(s);
const now = () => Date.now();
const pick = a => a[Math.floor(Math.random() * a.length)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function anim(ms, fn) {
    return new Promise(res => {
        const t0 = performance.now();
        (function f(n) { const k = Math.min(1, (n - t0) / ms); fn(k); k < 1 ? requestAnimationFrame(f) : res(); })(t0);
    });
}
let toastT;
function toast(t, duration = 2600) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), duration); }
let sayT;
function say(t) {
    clearInterval(sayT); const el = $('#dlg'); let i = 0; el.textContent = '';
    sayT = setInterval(() => { el.textContent = t.slice(0, ++i); if (i >= t.length) clearInterval(sayT); }, 22);
}

/* ================= DATOS POKÉMON (PokeAPI) ================= */
const BASE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/';
const ART = (id, sh) => `${BASE}other/official-artwork/${sh ? 'shiny/' : ''}${id}.png`;
const SPR = (id, sh) => `${BASE}${sh ? 'shiny/' : ''}${id}.png`;
const GIF = (id, sh) => `${BASE}other/showdown/${sh ? 'shiny/' : ''}${id}.gif`;   // GIF animado
let MAXID = 1025;            // se actualiza solo con el número real de especies
const SPECIES = new Map();

async function initDex() {
    try {
        const j = await (await fetch('https://pokeapi.co/api/v2/pokemon-species?limit=1')).json();
        if (j.count > 0) MAXID = j.count;
    } catch (e) { }
    renderPanel();
}
function loadImg(url, ms = 5000) {
    return new Promise(res => {
        const i = new Image(); const to = setTimeout(() => res(null), ms);
        i.onload = () => { clearTimeout(to); res(i); };
        i.onerror = () => { clearTimeout(to); res(null); };
        i.src = url;
    });
}
async function getSpecies(id) {
    let sp = SPECIES.get(id);
    if (!sp) {
        try {
            const response = await fetch(`https://pokeapi.co/api/v2/pokemon-species/${id}`, { signal: AbortSignal.timeout(5000) });
            if (!response.ok) return null;
            const j = await response.json();
            if (!Number.isInteger(j.capture_rate) || j.capture_rate < 0 || j.capture_rate > 255) return null;
            const nm = (j.names.find(n => n.language.name === 'es') || j.names.find(n => n.language.name === 'en'));
            sp = {
                id: j.id, name: nm ? nm.name : j.name, slug: j.name.replace(/[^a-z0-9]/g, ''), rate: j.capture_rate, special: j.is_legendary || j.is_mythical,
                gen: j.generation.name.replace('generation-', '').toUpperCase()
            };
        } catch (e) { return null; }
        SPECIES.set(id, sp);
    }
    return sp;
}

async function pickMon(testEncounter) {
    let sp;
    if (testEncounter === 'legendary') {
        // Articuno, Zapdos y Moltres permiten probar sin consultar especies al azar.
        sp = await getSpecies(pick([144, 145, 146]));
        if (!sp) return null;
    } else {
        do {
            sp = await getSpecies(1 + Math.floor(Math.random() * MAXID));
            if (!sp) return null;
        } while (sp.special && Math.random() >= CFG.LEGENDARY_SPAWN_WEIGHT);
    }

    const { id } = sp;
    const shiny = testEncounter === 'shiny' || (!testEncounter && Math.random() < CFG.SHINY_ODDS);
    // 1) GIF animado de PokeAPI  2) GIF animado de Pokémon Showdown (cubre las generaciones nuevas)  3) imagen estática
    const urls = [[GIF(id, shiny), 'gif']];
    if (sp.slug) urls.push([`https://play.pokemonshowdown.com/sprites/${shiny ? 'ani-shiny' : 'ani'}/${sp.slug}.gif`, 'gif']);
    urls.push([ART(id, shiny), 'art']);
    let img = null, kind = 'art';
    for (const [u, k] of urls) { img = await loadImg(u); if (img) { kind = k; break; } }
    return { ...sp, shiny, img, kind, src: img ? img.src : '' };
}

/* ================= POKÉDEX GUARDADA ================= */
const dex = Object.create(null);
try { Object.assign(dex, JSON.parse(localStorage.getItem('poke_dex') || '{}')); } catch (e) { }
const { pokemonKey, collection, capture, trade } = Pokedex;
const hostedGame = document.documentElement.dataset.hosted === 'true';
const diskSave = hostedGame || location.origin === 'http://127.0.0.1:8787';
let gameToken = hostedGame ? new URLSearchParams(location.hash.slice(1)).get('clave') || '' : '';
if (gameToken) history.replaceState(null, '', location.pathname + location.search);
let dexRequests = Promise.resolve();

function gameFetch(url, options = {}) {
    const headers = new Headers(options.headers);
    if (hostedGame && gameToken) headers.set('Authorization', 'Bearer ' + gameToken);
    return fetch(url, { ...options, headers });
}

function requestDex(action) {
    const request = dexRequests.then(async () => {
        const options = { signal: AbortSignal.timeout(5000) };
        if (action) Object.assign(options, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(action),
        });
        const response = await gameFetch('/api/pokedex', options);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const result = await response.json();
        Object.assign(dex, action ? result.dex : result);
        return result;
    });
    dexRequests = request.catch(() => {});
    return request;
}

function saveLocalDex() {
    try { localStorage.setItem('poke_dex', JSON.stringify(dex)); } catch (error) { console.error(error); }
}

function loadLocalDex() {
    try { Object.assign(dex, JSON.parse(localStorage.getItem('poke_dex') || '{}')); }
    catch (error) { console.error(error); }
}

async function record(u, mon) {
    if (diskSave) {
        const result = await requestDex({
            type: 'capture', key: u.key, name: u.name, mon: { id: mon.id, shiny: mon.shiny },
        });
        return result.isNew;
    }
    loadLocalDex();
    const isNew = capture(dex, u.key, u.name, mon);
    saveLocalDex();
    return isNew;
}

/* ================= MONEDEROS ================= */
const WALLET_STORAGE = 'poke_wallets';
let wallets = Object.create(null);
const channelWallets = new Map();

const pendingWallets = new Map();

function saveWallets(key) {
    if (!diskSave) {
        try { localStorage.setItem(`${WALLET_STORAGE}:${chan}`, JSON.stringify(wallets)); }
        catch (error) { console.error(error); }
        return;
    }
    const pending = pendingWallets.get(chan);
    if (pending) {
        pending[key] = { wallet: wallets[key] };
        return;
    }
    const updates = Object.assign(Object.create(null), { [key]: { wallet: wallets[key] } });
    pendingWallets.set(chan, updates);
    flushWallets(chan, updates);
}

async function flushWallets(channel, pending) {
    while (Object.keys(pending).length) {
        const updates = { ...pending };
        for (const key of Object.keys(updates)) delete pending[key];
        try {
            const response = await gameFetch('/api/jugadores?canal=' + channel, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(updates),
                signal: AbortSignal.timeout(5000),
            });
            if (!response.ok) throw new Error('HTTP ' + response.status);
        } catch (error) {
            console.error(error);
            for (const [key, player] of Object.entries(updates)) {
                pending[key] ??= player;
            }
            if (channel === chan) toast('No se pudo guardar el monedero. Reintentando...');
            await sleep(3000);
        }
    }
    pendingWallets.delete(channel);
}

async function loadWallets(channel) {
    if (channelWallets.has(channel)) return channelWallets.get(channel);
    const records = Object.create(null);
    if (diskSave) {
        const response = await gameFetch('/api/jugadores?canal=' + channel, { signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        for (const [key, player] of Object.entries(await response.json())) {
            if (player.wallet) records[key] = player.wallet;
        }
    } else {
        const legacy = channel === LEGACY_WALLET_CHANNEL ? localStorage.getItem(WALLET_STORAGE) : null;
        Object.assign(records, JSON.parse(localStorage.getItem(`${WALLET_STORAGE}:${channel}`) ?? legacy ?? '{}'));
    }
    channelWallets.set(channel, records);
    return records;
}

function exportPlayers() {
    const players = Object.fromEntries(
        [...new Set([...Object.keys(dex), ...[...channelWallets.values()].flatMap(Object.keys)])]
            .map(key => [key, { dex: dex[key], wallets: Object.fromEntries(
                [...channelWallets].filter(([, records]) => records[key]).map(([channel, records]) => [channel, records[key]])
            ) }])
    );
    const link = document.createElement('a');
    link.download = 'jugadores.json';
    link.href = URL.createObjectURL(new Blob([JSON.stringify(players, null, 2)], { type: 'application/json' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/* ================= INTERCAMBIOS ================= */
let tradeOffers = new Map();
const TRADE_DURATION_MS = 10 * 60 * 1000;
const TRADE_HELP = '!ofrecer <Pokémon> <Pokémon buscado> · !aceptar <código> · !coleccion · !tengo <Pokémon>';
let tradeExpiryTimer;

async function tradePokemon(input) {
    const match = /^([a-z0-9]+(?:-[a-z0-9]+)*?)(-shiny)?$/.exec(input);
    if (!match) return null;
    const species = await getSpecies(/^\d+$/.test(match[1]) ? Number(match[1]) : match[1]);
    return species && { ...species, shiny: Boolean(match[2]) };
}

const tradeName = mon => mon.name + (mon.shiny ? ' variocolor' : '');
async function refreshDex() {
    if (!diskSave) {
        loadLocalDex();
        return true;
    }
    try {
        await requestDex();
        renderPanel();
        renderTradeOffers();
        return true;
    } catch (error) {
        console.error(error);
        toast('No se pudo consultar la Pokédex compartida.');
        return false;
    }
}
const tradeOfferPokemon = (label, mon) => `<div class="trade-offer-pokemon">
    <img src="${SPR(mon.id, mon.shiny)}" alt="" width="36" height="36">
    <div>${label} <b>${esc(tradeName(mon))}</b></div>
</div>`;

async function showPokemonCount(key, input) {
    const channel = chan;
    const mon = await tradePokemon(input);
    if (channel !== chan) return;
    if (!mon) {
        toast('No se pudo identificar el Pokémon. Usa su nombre con guiones o su número de Pokédex.');
        return;
    }
    if (!await refreshDex() || channel !== chan) return;

    const player = dex[key];
    const count = player ? (collection(player)[pokemonKey(mon)] ?? 0) : 0;
    const quantity = count === 1 ? '1 ejemplar' : `${count} ejemplares`;
    toast(`@${key} · ${tradeName(mon)} · ${quantity}`, 10000);
}

function renderTradeOffers() {
    clearTimeout(tradeExpiryTimer);
    const time = now();
    let nextExpiry = Infinity;
    const rows = [];
    for (const [code, offer] of tradeOffers) {
        const owner = dex[offer.key];
        if (offer.expiresAt <= time || !owner || !collection(owner)[pokemonKey(offer.offered)]) {
            tradeOffers.delete(code);
            continue;
        }

        nextExpiry = Math.min(nextExpiry, offer.expiresAt);
        rows.push(`<li>
            <strong>@${esc(offer.key)}</strong>
            ${tradeOfferPokemon('Ofrece', offer.offered)}
            ${tradeOfferPokemon('Busca', offer.wanted)}
            <code>!aceptar ${esc(code)}</code>
        </li>`);
    }
    $('#trade-offers').innerHTML = rows.join('') || '<li class="dim">No hay ofertas activas</li>';
    if (Number.isFinite(nextExpiry)) tradeExpiryTimer = setTimeout(renderTradeOffers, nextExpiry - time);
}

let tradeAnimation = Promise.resolve();
function animateTrade(left, right, offered, wanted, preview = false) {
    const channel = chan;
    tradeAnimation = tradeAnimation.then(async () => {
        if (channel !== chan) return;
        const screen = document.createElement('section');
        screen.className = 'trade-screen';
        screen.setAttribute('role', 'status');
        screen.innerHTML = `
            <strong class="trade-title"></strong>
            <div class="trade-tracks">
                <div class="trade-packet trade-out"><img alt=""><span></span></div>
                <div class="trade-packet trade-in"><img alt=""><span></span></div>
            </div>
            <div class="trade-trainers"><span></span><span></span></div>
        `;
        const title = screen.querySelector('.trade-title');
        title.textContent = preview ? 'Prueba de intercambio' : 'Intercambio Pokémon';
        const trainers = screen.querySelectorAll('.trade-trainers span');
        trainers[0].textContent = left;
        trainers[1].textContent = right;

        for (const [mon, selector] of [[offered, '.trade-out'], [wanted, '.trade-in']]) {
            const packet = screen.querySelector(selector);
            const image = packet.querySelector('img');
            const label = packet.querySelector('span');
            image.addEventListener('error', () => image.hidden = true, { once: true });
            image.src = SPR(mon.id, mon.shiny);
            label.textContent = tradeName(mon);
        }

        $('#stage').append(screen);
        try {
            await sleep(3300);
            title.textContent = preview ? 'Prueba completada' : '¡Intercambio completado!';
            await sleep(1500);
        } finally {
            screen.remove();
        }
    }).catch(console.error);
    return tradeAnimation;
}

async function showCollection(key, page) {
    const channel = chan;
    if (!await refreshDex() || channel !== chan) return;
    const player = dex[key];
    const entries = player ? Object.entries(collection(player)).sort(([a], [b]) =>
        parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b)) : [];
    if (!entries.length) {
        toast(`@${key}, todavía no tienes Pokémon.`);
        return;
    }

    const pageSize = 5;
    const pages = Math.ceil(entries.length / pageSize);
    if (page > pages) {
        toast(`@${key}, tu colección tiene ${pages} pág. · !coleccion <página>`, 10000);
        return;
    }

    const names = await Promise.all(entries.slice((page - 1) * pageSize, page * pageSize)
        .map(async ([entry, count]) => {
            const [number, variant] = entry.split('-');
            const species = await getSpecies(Number(number));
            const label = species ? `${species.name} #${number}` : `#${number}`;
            return `${label}${variant ? ' ✨' : ''} ×${count}`;
        }));
    if (channel !== chan) return;

    const next = page < pages ? ` · !coleccion ${page + 1}` : '';
    toast(`@${key} · ${page}/${pages} · ${names.join(' · ')}${next}`, 12000);
}

async function offerTrade(key, offeredInput, wantedInput) {
    const channel = chan;
    const [offered, wanted] = await Promise.all([tradePokemon(offeredInput), tradePokemon(wantedInput)]);
    if (channel !== chan) return;
    if (!offered || !wanted) {
        toast('No se pudo identificar un Pokémon. Usa su número de Pokédex o su nombre con guiones.');
        return;
    }
    if (pokemonKey(offered) === pokemonKey(wanted)) {
        toast('Elige Pokémon o variantes distintas para el intercambio.');
        return;
    }
    if (!await refreshDex() || channel !== chan) return;
    if (!dex[key] || !collection(dex[key])[pokemonKey(offered)]) {
        toast(`@${key}, no tienes a ${tradeName(offered)} para ofrecer.`);
        return;
    }

    const time = now();
    for (const [code, offer] of tradeOffers) {
        if (offer.key === key || offer.expiresAt <= time) tradeOffers.delete(code);
    }
    const code = crypto.randomUUID().slice(0, 8);
    tradeOffers.set(code, { key, offered, wanted, expiresAt: time + TRADE_DURATION_MS });
    renderTradeOffers();
    toast(`@${key} ofrece a ${tradeName(offered)} por ${tradeName(wanted)} · !aceptar ${code}`, 12000);
}

async function acceptTrade(key, code) {
    const offer = tradeOffers.get(code);
    if (!offer || offer.expiresAt <= now()) {
        if (tradeOffers.delete(code)) renderTradeOffers();
        toast('La oferta no está disponible.');
        return;
    }
    if (offer.key === key) {
        toast('Otro jugador tiene que aceptar tu oferta.');
        return;
    }
    if (offer.accepting) return;
    const channel = chan;
    const offers = tradeOffers;
    offer.accepting = true;
    let status;
    try {
        if (diskSave) {
            const { offered, wanted } = offer;
            const result = await requestDex({ type: 'trade', key, seller: offer.key,
                offered: { id: offered.id, shiny: offered.shiny }, wanted: { id: wanted.id, shiny: wanted.shiny } });
            status = result.status;
        } else {
            loadLocalDex();
            status = trade(dex, offer.key, key, offer.offered, offer.wanted);
            if (status === 'ok') saveLocalDex();
        }
    } catch (error) {
        console.error(error);
        offers.delete(code);
        if (channel === chan) {
            renderTradeOffers();
            toast('No se pudo confirmar el intercambio. Consulta tu colección.');
        }
        return;
    } finally {
        offer.accepting = false;
    }
    if (status !== 'missing-wanted') offers.delete(code);
    if (channel !== chan) return;
    renderTradeOffers();
    if (status === 'missing-offered') {
        toast(`@${offer.key} ya no tiene a ${tradeName(offer.offered)}.`);
        return;
    }
    if (status === 'missing-wanted') {
        toast(`@${key}, necesitas a ${tradeName(offer.wanted)} para aceptar.`);
        return;
    }

    renderPanel();
    animateTrade(`@${offer.key}`, `@${key}`, offer.offered, offer.wanted);
    toast(`Intercambio realizado. @${offer.key} recibe a ${tradeName(offer.wanted)} y @${key} recibe a ${tradeName(offer.offered)}.`);
}

function getWallet(key) {
    const time = now();
    if (!wallets[key]) {
        wallets[key] = { coins: CFG.START_COINS, stock: Object.fromEntries(BALLS.map(ball => [ball.id, ball.id === 'poke' ? CFG.START_BALLS : 0])), paidAt: time };
        saveWallets(key);
    }
    const wallet = wallets[key];
    const periods = Math.floor((time - wallet.paidAt) / CFG.INCOME_INTERVAL_MS);
    if (periods > 0) {
        wallet.coins += periods * CFG.INCOME_COINS;
        wallet.paidAt += periods * CFG.INCOME_INTERVAL_MS;
        saveWallets(key);
    }
    return wallet;
}

function findBall(type) {
    return BALLS.find(ball => ball.id === type.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
}

function buyBalls(name, key, wallet, ball, quantity) {
    if (!ball || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) {
        toast(`Uso: !comprar ${BALL_TYPES} [1–99]`);
        return;
    }
    const total = ball.price * quantity;
    if (wallet.coins < total) {
        toast(`${name}, necesitas ${total} monedas. Tienes ${wallet.coins}.`);
        return;
    }
    wallet.coins -= total;
    wallet.stock[ball.id] = (wallet.stock[ball.id] ?? 0) + quantity;
    saveWallets(key);
    toast(`${name} compró ${quantity} × ${ball.n}. Saldo: ${wallet.coins} monedas.`);
}

/* ================= COLA Y TURNOS ================= */
const battleSound = new Audio('battlesound.mp3');
battleSound.loop = true;
const queue = [];
let cooldowns = Object.create(null);
let running = false;
let pendingShot = null;
const S = { active: null, pose: 'idle', ballIdx: 0, mon: null, m: { s: 1, a: 1, flash: 0, dx: 0 }, tr: { x: 0, a: 0 }, ball: null, parts: [] };

function enqueue(name, color, ball = BALLS[0], key = name.toLowerCase(), practice = false, testEncounter) {
    if ((S.active && S.active.key === key) || queue.some(q => q.key === key)) { toast(`${name}, ya estás en la cola`); return; }
    if (cooldowns[key] && now() < cooldowns[key]) { toast(`${name}, espera ${Math.ceil((cooldowns[key] - now()) / 1000)} s`); return; }
    if (queue.length >= CFG.QUEUE_MAX) { toast('La cola está llena'); return; }
    if (!practice) getWallet(key);
    queue.push({ key, name, color: color || '#e8483c', ball, practice, testEncounter });
    toast(running ? `${name} entra en la cola (puesto ${queue.length})` : `${name} va a capturar`);
    renderPanel(); pump();
}

async function pump() {
    if (running) return;
    running = true;
    while (queue.length) {
        const u = queue.shift();
        let played = false;
        try {
            if (!u.practice) {
                battleSound.play().catch(error => {
                    if (error.name !== 'AbortError') console.warn('battlesound.mp3', error);
                });
            }
            played = await runTurn(u);
        } catch (error) {
            console.error(error);
        } finally {
            if (!u.practice) {
                battleSound.pause();
                battleSound.currentTime = 0;
            }
        }
        S.active = null; S.mon = null; S.ball = null; S.tr.a = 0;
        if (played) cooldowns[u.key] = now() + CFG.USER_COOLDOWN_S * 1000;
        renderPanel();
        await sleep(CFG.GAP_MS);
    }
    running = false;
    say('!capturar para entrar · !captura para lanzar · !tienda · !intercambio');
}

function rollCatch(mon, b) {
    if (b.guaranteed) return { caught: true, shakes: 3 };
    // Encuentro con PS al máximo y sin alteraciones de estado.
    const a = (mon.rate / 3) * b.m;
    if (a >= 255) return { caught: true, shakes: 3 };
    const bb = 65536 * (a / 255) ** .25;
    let n = 0;
    for (let i = 0; i < 4; i++) { if (Math.random() * 65536 < bb) n++; else break; }
    return { caught: n === 4, shakes: Math.min(n, 3) };
}
const FAIL = [
    '¡Oh, no! ¡El Pokémon se ha escapado!',
    '¡Vaya! ¡Parecía que lo habías atrapado!',
    '¡Aaah! ¡Casi lo has atrapado!',
    '¡Qué pena! ¡Ya casi estaba!',
];

async function runTurn(u) {
    const wallet = u.practice ? null : getWallet(u.key);
    S.active = u; S.pose = 'idle'; S.tr.a = 0; renderPanel();
    say(`¡Turno de ${u.name}!`);
    await anim(600, k => { S.tr.x = -(1 - ease(k)) * W * .3; S.tr.a = k; });
    const mon = await pickMon(u.testEncounter);
    if (!mon) {
        toast(`${u.name}, no se pudo consultar la tasa de captura. Inténtalo de nuevo.`);
        return false;
    }
    S.mon = mon; S.m = { s: 0, a: 1, flash: 1, dx: 0 };
    say(`¡Ha aparecido ${mon.name}${mon.shiny ? ' variocolor' : ''}!`);
    await anim(700, k => { S.m.s = ease(k); S.m.flash = 1 - k; });
    await sleep(700);

    let caught = false;
    for (let i = 0; i < CFG.THROWS && !caught; i++) {
        if (i > 0) await sleep(700);
        const ball = u.practice ? u.ball : await waitForShot(u, i + 1);
        if (!ball) break;
        caught = await throwBall(ball, mon, u, wallet);
    }
    if (caught) {
        let isNew = false;
        if (!u.testEncounter) {
            try { isNew = await record(u, mon); }
            catch (error) {
                console.error(error);
                say('No se pudo confirmar la captura. Consulta tu colección.');
                return true;
            }
        }
        if (!u.testEncounter) addRecent(u, mon, isNew);
        say(`¡Genial! ¡${mon.name} atrapado!${isNew ? ' Nuevo en la Pokédex.' : ''}`);
        await sleep(2200);
        await anim(400, k => { if (S.ball) S.ball.s = 1 - k; });
    } else {
        say(`¡${mon.name} ha huido!`);
        await anim(700, k => { S.m.dx = k * W * .3; S.m.a = 1 - k; });
    }
    S.ball = null;
    await anim(400, k => { S.tr.a = 1 - k; });
    renderPanel();
    return true;
}

function waitForShot(u, attempt) {
    return new Promise(resolve => {
        const finish = ball => {
            clearTimeout(timer);
            pendingShot = null;
            resolve(ball);
        };
        const timer = setTimeout(() => finish(null), CFG.SHOT_TIMEOUT_MS);
        pendingShot = { key: u.key, finish };
        say(`${u.name}, intento ${attempt}/${CFG.THROWS}. Tienes ${CFG.SHOT_TIMEOUT_MS / 1000} s: !captura tipo (${BALL_TYPES}).`);
    });
}

async function throwBall(b, mon, u, wallet) {
    const l = L(), th = CFG.TRAINER.height * l.s;
    const hx = l.tx + S.tr.x + CFG.TRAINER.hand.x * th * (CFG.TRAINER.flip ? -1 : 1), hy = l.ty - CFG.TRAINER.hand.y * th;
    const cx = l.mx, cy = l.my - H * .17, gy = l.my - 8 * l.s;
    S.ballIdx = BALLS.indexOf(b); S.pose = 'windup'; say(`¡${u.name} lanza una ${b.n}!`);
    await sleep(550);
    if (wallet) {
        wallet.stock[b.id]--;
        saveWallets(u.key);
    }
    S.pose = 'throw';
    S.ball = { type: b, x: hx, y: hy, rot: 0, s: 1 };
    setTimeout(() => S.pose = 'idle', 450);
    await anim(750, k => { S.ball.x = hx + (cx - hx) * k; S.ball.y = hy + (cy - hy) * k - Math.sin(Math.PI * k) * H * .2; S.ball.rot = k * Math.PI * 6; });
    await anim(450, k => { S.m.flash = k; S.m.s = 1 - ease(k) * .95; });
    S.m.a = 0; S.ball.rot = 0;
    await anim(500, k => {
        S.ball.y = cy + (gy - cy) * (k < .7 ? (k / .7) ** 2 : 1) - (k >= .7 ? Math.sin((k - .7) / .3 * Math.PI) * 12 * l.s : 0);
    });
    await sleep(450);
    const { caught, shakes } = rollCatch(mon, b);
    for (let i = 0; i < shakes; i++) {
        await anim(550, k => S.ball.rot = Math.sin(k * Math.PI * 2) * .45);
        S.ball.rot = 0; await sleep(420);
    }
    if (caught) {
        await sleep(300);
        for (let i = 0; i < 18; i++) S.parts.push({ x: cx, y: gy - 10 * l.s, vx: (Math.random() - .5) * 360, vy: -Math.random() * 380 - 80, life: 1, c: pick(['#ffd84a', '#fff', '#ff8fb8', '#7fd0ff']) });
        return true;
    }
    S.m.a = 1; S.m.s = .05; S.m.flash = 1;
    await anim(550, k => { S.m.s = .05 + .95 * ease(k); S.m.flash = 1 - k; S.ball.s = 1 - k; });
    S.ball = null;
    say(FAIL[shakes]);
    return false;
}

/* ================= PANEL ================= */
function addRecent(u, mon, isNew) {
    const li = document.createElement('li');
    li.innerHTML = `<img src="${GIF(mon.id, mon.shiny)}" onerror="this.onerror=null;this.src='${SPR(mon.id, mon.shiny)}'" alt=""><span><b>${esc(u.name)}</b> atrapó a ${esc(mon.name)}${mon.shiny ? ' ✨' : ''}${isNew ? ' 🆕' : ''}</span>`;
    const ul = $('#recent'); ul.prepend(li); while (ul.children.length > 8) ul.lastChild.remove();
}
function renderPanel() {
    const c = S.active;
    $('#cur').innerHTML = c ? `<span class="dot" style="background:${c.color}"></span>${esc(c.name)}` : '<span class="dim">Nadie. Escribe !capturar</span>';
    $('#qn').textContent = queue.length;
    $('#queue').innerHTML = (queue.slice(0, 10).map((u, i) => `<li><b>${i + 1}</b><span>${esc(u.name)}</span></li>`).join('')
        + (queue.length > 10 ? `<li class="dim">… y ${queue.length - 10} más</li>` : '')) || '<li class="dim">Cola vacía</li>';
    $('#rank').innerHTML = Object.values(dex).sort((a, b) => b.ids.length - a.ids.length).slice(0, 8)
        .map(d => `<li><span>${esc(d.name)}</span><span>${d.ids.length}/${MAXID}${d.shiny ? ' ✨' + d.shiny : ''}</span></li>`).join('')
        || '<li class="dim">Aún no hay capturas</li>';
}

/* ================= DIBUJO ================= */
const cv = $('#cv'), fx = $('#fx'), bgx = cv.getContext('2d'), fxx = fx.getContext('2d');
let ctx = bgx;   // contexto activo: plataformas y entrenador (cv) o efectos (fx, encima del GIF)
let W = 0, H = 0;
function resize() {
    const d = devicePixelRatio || 1;
    W = cv.clientWidth; H = cv.clientHeight;
    for (const [c, x] of [[cv, bgx], [fx, fxx]]) { c.width = W * d; c.height = H * d; x.setTransform(d, 0, 0, d, 0, 0); }
}
addEventListener('resize', resize);
const SC = () => Math.max(.55, Math.min(1.3, Math.min(W / 1100, H / 700)));
const L = () => ({ s: SC(), tx: W * .22, ty: H * .74, mx: W * .68, my: H * .56 });
const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };

const imgs = {};
for (const k of ['idle', 'idle2', 'windup', 'throw']) {
    const v = CFG.TRAINER[k]; if (!v) continue;
    imgs[k] = [].concat(v).map(src => { const i = new Image(); i.src = src; return i; });
}
const getImg = (k, n = 0) => {
    const a = imgs[k], i = a && (a[n] || a[0]);
    return i && i.complete && i.naturalWidth > 0 ? i : null;
};
const usable = k => !!getImg(k);

function drawPlatform(x, y, radius, scale, opacity) {
    if (scale <= 0 || opacity <= .01) return;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.fillStyle = '#4f9a42';
    ctx.beginPath();
    ctx.ellipse(x, y + 14 * scale, radius * scale, 40 * scale, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = '#a6e07f';
    ctx.beginPath();
    ctx.ellipse(x, y + 6 * scale, radius * scale, 38 * scale, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
}

function drawPlatforms(l) {
    if (S.active) drawPlatform(l.tx + S.tr.x, l.ty, 160, l.s, S.tr.a);
    if (S.mon?.img) drawPlatform(l.mx + S.m.dx, l.my, 190, l.s * S.m.s, S.m.a);
}

const monEl = $('#mon');
// El Pokémon es un <img> del DOM (no del canvas) para que el GIF se anime en todos los navegadores
function placeMon(l) {
    const mon = S.mon;
    if (!mon || !mon.img || S.m.a <= .01) { monEl.style.display = 'none'; return; }
    if (monEl.dataset.k !== mon.src) {
        monEl.src = mon.src; monEl.dataset.k = mon.src;
        monEl.style.imageRendering = mon.kind === 'gif' ? 'pixelated' : 'auto';
    }
    const nw = mon.img.naturalWidth, nh = mon.img.naturalHeight;
    const base = Math.min(H * .20 / nh, 5);
    const st = monEl.style;
    st.display = 'block'; st.width = nw + 'px'; st.height = nh + 'px';
    st.left = (l.mx + S.m.dx) + 'px'; st.top = (l.my - nh * base / 2) + 'px';
    st.transform = `translate(-50%,-50%) scale(${Math.max(S.m.s * base, .001)})`;
    st.opacity = S.m.a;
    st.filter = S.m.flash > 0 ? `brightness(${1 + S.m.flash * 6}) saturate(${1 - S.m.flash})` : 'none';
}

function drawLabel(l) {
    const mon = S.mon; if (!mon || S.m.s < .9 || S.m.a < .9) return;
    const t = `#${mon.id}  ${mon.name}  ·  Gen ${mon.gen}${mon.special ? '  ★' : ''}${mon.shiny ? '  ✨' : ''}`;
    ctx.font = `800 ${14 * l.s}px Nunito, sans-serif`; ctx.textAlign = 'center';
    const w = ctx.measureText(t).width + 22 * l.s;
    ctx.fillStyle = '#fffdf3'; ctx.strokeStyle = '#2b2b3a'; ctx.lineWidth = 3; rr(l.mx - w / 2, l.my + 36 * l.s, w, 26 * l.s, 13 * l.s); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#2b2b3a'; ctx.fillText(t, l.mx, l.my + 54 * l.s);
}

function drawBall(b, x, y, r, rot) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    if (b.img && b.img.complete && b.img.naturalWidth > 0) {
        ctx.drawImage(b.img, -r * 1.1, -r * 1.1, r * 2.2, r * 2.2); ctx.restore(); return;
    }
    ctx.fillStyle = b.c; ctx.beginPath(); ctx.arc(0, 0, r, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#f4f4f4'; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI); ctx.fill();
    ctx.strokeStyle = '#2b2b3a'; ctx.lineWidth = Math.max(2, r * .16);
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.moveTo(-r, 0); ctx.lineTo(r, 0); ctx.stroke();
    ctx.fillStyle = '#f4f4f4'; ctx.beginPath(); ctx.arc(0, 0, r * .3, 0, 7); ctx.fill(); ctx.stroke();
    ctx.restore();
}

// Diseño provisional del entrenador (espacio de 260 px de alto, pies en y=0, mira a la derecha)
function trainerPH(x, y, h, pose, col) {
    ctx.save(); ctx.translate(x, y); ctx.scale(h / 260, h / 260); ctx.lineCap = 'round';
    ctx.fillStyle = '#f2b830'; rr(-58, -146, 30, 66, 10); ctx.fill();
    ctx.fillStyle = '#3a4a8a'; rr(-26, -56, 22, 56, 8); ctx.fill(); rr(4, -56, 22, 56, 8); ctx.fill();
    ctx.fillStyle = '#2b2b3a'; rr(-30, -8, 28, 10, 5); ctx.fill(); rr(2, -8, 28, 10, 5); ctx.fill();
    ctx.fillStyle = col; rr(-36, -152, 72, 100, 18); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillRect(-36, -98, 72, 10);
    const hand = pose !== 'idle' ? [99, -161] : [52, -84], sh = [32, -136];
    const mid = [sh[0] + (hand[0] - sh[0]) * .55, sh[1] + (hand[1] - sh[1]) * .55];
    ctx.strokeStyle = col; ctx.lineWidth = 24; ctx.beginPath(); ctx.moveTo(...sh); ctx.lineTo(...mid); ctx.stroke();
    ctx.strokeStyle = '#ffd9b8'; ctx.lineWidth = 17; ctx.beginPath(); ctx.moveTo(...mid); ctx.lineTo(...hand); ctx.stroke();
    ctx.fillStyle = '#ffd9b8'; ctx.beginPath(); ctx.arc(hand[0], hand[1], 11, 0, 7); ctx.fill();
    if (!(pose !== 'idle' && S.ball)) drawBall(BALLS[0], hand[0] + 4, hand[1] - 6, 13, 0);
    ctx.fillStyle = '#ffd9b8'; ctx.beginPath(); ctx.arc(0, -196, 46, 0, 7); ctx.fill();
    ctx.fillStyle = '#e8483c'; ctx.beginPath(); ctx.arc(0, -204, 48, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#c93a30'; ctx.beginPath(); ctx.ellipse(36, -204, 34, 9, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(6, -230, 10, 0, 7); ctx.fill();
    ctx.fillStyle = '#2b2b3a'; ctx.beginPath(); ctx.arc(-4, -190, 5, 0, 7); ctx.arc(22, -190, 5, 0, 7); ctx.fill();
    ctx.strokeStyle = '#2b2b3a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(9, -178, 8, .2, Math.PI - .2); ctx.stroke();
    ctx.restore();
}

function drawTrainer(l) {
    if (!S.active || S.tr.a <= .01) return;

    const th = CFG.TRAINER.height * l.s;
    const x = l.tx + S.tr.x;
    const y = l.ty;

    ctx.save();
    ctx.globalAlpha = S.tr.a;

    let k = S.pose;

    // Alternar sprites de reposo cada 600 ms
    if (k === 'idle') {
        k = Math.floor(performance.now() / 600) % 2
            ? 'idle2'
            : 'idle';
    }

    // Seleccionar la imagen según la pose y la Poké Ball
    const im =
        getImg(k, k === 'windup' ? S.ballIdx : 0) ||
        getImg('idle') ||
        getImg('idle2') ||
        getImg('throw');

    // Dibujar únicamente si existe una imagen válida
    if (im) {
        const w = th * im.naturalWidth / im.naturalHeight;

        ctx.translate(x, y);

        if (CFG.TRAINER.flip) {
            ctx.scale(-1, 1);
        }

        ctx.drawImage(im, -w / 2, -th, w, th);
    }

    ctx.restore();

    // Nombre del entrenador
    ctx.save();
    ctx.globalAlpha = S.tr.a;
    ctx.font = `800 ${14 * l.s}px Nunito, sans-serif`;
    ctx.textAlign = 'center';

    const tw = ctx.measureText(S.active.name).width + 22 * l.s;

    ctx.fillStyle = S.active.color;
    ctx.strokeStyle = '#2b2b3a';
    ctx.lineWidth = 3;

    rr(x - tw / 2, y + 26 * l.s, tw, 26 * l.s, 13 * l.s);

    ctx.fill();
    ctx.stroke();

    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0007';
    ctx.strokeText(S.active.name, x, y + 44 * l.s);

    ctx.fillStyle = '#fff';
    ctx.fillText(S.active.name, x, y + 44 * l.s);

    ctx.restore();
}

let last = performance.now();
function loop(t) {
    const dt = Math.min(.1, (t - last) / 1000); last = t;
    const l = L();
    ctx = bgx; ctx.clearRect(0, 0, W, H); drawPlatforms(l); drawTrainer(l);
    placeMon(l);
    ctx = fxx; ctx.clearRect(0, 0, W, H); drawLabel(l);
    if (S.ball) drawBall(S.ball.type, S.ball.x, S.ball.y, 15 * l.s * S.ball.s, S.ball.rot);
    S.parts = S.parts.filter(p => p.life > 0);
    ctx.font = `${22 * l.s}px sans-serif`; ctx.textAlign = 'center';
    for (const p of S.parts) {
        p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 700 * dt; p.life -= dt * .8;
        ctx.globalAlpha = Math.max(0, p.life); ctx.fillStyle = p.c; ctx.fillText('✦', p.x, p.y);
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(loop);
}

/* ================= CHAT DE TWITCH ================= */
let ws, rt, chan = '', switchingChannel = false;
const channelViews = new Map();
const setStatus = s => $('#st').textContent = s;
function onChat(name, color, text, key = name.toLowerCase(), isModerator = false) {
    if (switchingChannel) return;
    const [command, type, amount, ...extra] = text.trim().toLowerCase().split(/\s+/);
    if (CFG.COMMANDS.some(alias => command === '!' + alias)) {
        if (type !== undefined) { toast('Usa !capturar para entrar en la cola y !captura para lanzar.'); return; }
        enqueue(name, color, BALLS[0], key);
    } else if (command === '!testshiny' || command === '!testlegendario') {
        if (key !== chan) return;
        if (type !== undefined) { toast(`Uso: ${command}`); return; }
        const testEncounter = command === '!testshiny' ? 'shiny' : 'legendary';
        enqueue(name, color, BALLS[0], key, true, testEncounter);
    } else if (command === '!captura') {
        if (S.active?.key !== key || S.active.practice) return;
        if (pendingShot?.key !== key) { toast(`${name}, espera al aviso del siguiente lanzamiento.`); return; }
        const ball = findBall(type ?? 'poke');
        if (!ball || amount !== undefined) { toast(`Uso: !captura [${BALL_TYPES}]`); return; }
        if (!getWallet(key).stock[ball.id]) { toast(`${name}, te faltan ${ball.n}. Usa !tienda.`); return; }
        pendingShot.finish(ball);
    } else if (command === '!add') {
        if (key !== chan && !isModerator) return;
        const target = /^@([a-z0-9_]{1,25})$/.exec(type ?? '')?.[1];
        const quantity = /^\d+$/.test(amount ?? '') ? Number(amount) : NaN;
        if (!target || !Number.isSafeInteger(quantity) || quantity < 1 || extra.length) {
            toast('Uso: !add @usuario cantidad');
            return;
        }
        const wallet = getWallet(target);
        const balance = wallet.coins + quantity;
        if (!Number.isSafeInteger(balance)) {
            toast('La cantidad supera el saldo m\u00e1ximo permitido.');
            return;
        }
        wallet.coins = balance;
        saveWallets(target);
        toast(`@${target} recibe ${quantity} monedas. Saldo: ${balance}.`);
    } else if (command === '!ofrecer') {
        if (!type || !amount || extra.length) { toast(TRADE_HELP); return; }
        return offerTrade(key, type, amount);
    } else if (command === '!aceptar') {
        if (!type || amount !== undefined) { toast(TRADE_HELP); return; }
        return acceptTrade(key, type);
    } else if (command === '!testintercambio') {
        if (key !== chan && !isModerator) return;
        if (type !== undefined) { toast('Uso: !testintercambio'); return; }
        return animateTrade(`@${key}`, 'Entrenador de prueba',
            { id: 25, name: 'Pikachu' }, { id: 133, name: 'Eevee' }, true);
    } else if (command === '!intercambio') {
        toast(TRADE_HELP);
    } else if (command === '!tengo') {
        if (!type || amount !== undefined) { toast('Uso: !tengo <Pokémon>'); return; }
        return showPokemonCount(key, type);
    } else if (command === '!coleccion' || command === '!colección') {
        const page = type === undefined ? 1 : /^\d+$/.test(type) ? Number(type) : NaN;
        if (!Number.isSafeInteger(page) || page < 1 || amount !== undefined) {
            toast('Uso: !coleccion [página]');
            return;
        }
        return showCollection(key, page);
    } else if (command === '!monedero') {
        const wallet = getWallet(key);
        const stock = BALLS.map(ball => `${ball.id}: ${wallet.stock[ball.id] ?? 0}`).join(' · ');
        toast(`${name}: ${wallet.coins} monedas · ${stock}`);
    } else if (command === '!tienda') {
        const prices = BALLS.map(ball => `${ball.id}: ${ball.price}`).join(' · ');
        toast(`Monedas · ${prices} · !comprar tipo [cantidad]`);
    } else if (command === '!comprar') {
        const quantity = amount === undefined ? 1 : /^\d+$/.test(amount) ? Number(amount) : NaN;
        if (extra.length) { toast(`Uso: !comprar ${BALL_TYPES} [1–99]`); return; }
        buyBalls(name, key, getWallet(key), findBall(type ?? ''), quantity);
    }
}
async function connect(ch) {
    const nextChannel = ch.trim().replace('#', '').toLowerCase();
    if (switchingChannel) return;
    if (!/^[a-z0-9_]{1,25}$/.test(nextChannel)) {
        toast('Escribe un nombre de canal de Twitch válido.');
        return;
    }
    if (nextChannel !== chan) {
        if (running) {
            toast('Espera a que termine la cola de capturas para cambiar de canal.');
            return;
        }
        switchingChannel = true;
        $('#go').disabled = true;
        try {
            if (hostedGame && !gameToken) {
                gameToken = $('#game-key').value.trim();
                if (!gameToken) { toast('Introduce la clave del juego.'); return; }
            }
            const nextWallets = await loadWallets(nextChannel);
            if (!await refreshDex()) return;
            const recent = $('#recent');
            if (chan) channelViews.set(chan, { tradeOffers, cooldowns, recent: recent.innerHTML });
            const view = channelViews.get(nextChannel);
            tradeOffers = view?.tradeOffers ?? new Map();
            cooldowns = view?.cooldowns ?? Object.create(null);
            wallets = nextWallets;
            recent.innerHTML = view?.recent ?? '';
            $('#stage').querySelector('.trade-screen')?.remove();
            $('#toast').classList.remove('on');
            chan = nextChannel;
            if (hostedGame) {
                $('#game-key').value = '';
                $('#game-key').hidden = true;
            }
        } catch (error) {
            console.error(error);
            if (hostedGame && !chan) {
                gameToken = '';
                $('#game-key').hidden = false;
            }
            toast('No se pudo conectar. Revisa la clave y el canal.');
            return;
        } finally {
            switchingChannel = false;
            $('#go').disabled = false;
        }
        renderTradeOffers();
        renderPanel();
    }
    clearTimeout(rt);
    if (ws) { ws.onclose = null; ws.close(); }
    setStatus('Conectando…');
    ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
    ws.onopen = () => {
        ws.send('CAP REQ :twitch.tv/tags'); ws.send('PASS SCHMOOPIIE');
        ws.send('NICK justinfan' + (10000 + Math.random() * 80000 | 0)); ws.send('JOIN #' + chan);
    };
    ws.onmessage = e => e.data.split('\r\n').forEach(line => {
        if (!line) return;
        if (line.startsWith('PING')) { ws.send('PONG :tmi.twitch.tv'); return; }
        if (line.includes(' JOIN #')) setStatus('🟢 Conectado a #' + chan);
        const m = line.match(/^(?:@(\S+) )?:(\w+)!\S+ PRIVMSG #(\S+) :(.*)$/);
        if (!m || m[3].toLowerCase() !== chan) return;
        const tags = Object.fromEntries((m[1] || '').split(';').map(p => p.split('=')));
        onChat(tags['display-name'] || m[2], tags.color || '', m[4], m[2].toLowerCase(), tags.mod === '1');
    });
    ws.onclose = () => { setStatus('Reconectando…'); rt = setTimeout(() => connect(chan), 4000); };
}

/* ================= ARRANQUE ================= */
let demoT;
$('#go').onclick = () => connect($('#ch').value);
$('#ch').onkeydown = e => { if (e.key === 'Enter' && !$('#go').disabled) connect($('#ch').value); };
$('#game-key').onkeydown = $('#ch').onkeydown;
// $('#test').onclick = () => enqueue('Prueba', '#8b7bff', BALLS[0], 'prueba', true);
// $('#demo').onclick = () => {
//     const names = ['Lucía', 'Marc', 'Pixel', 'NekoSan', 'Carla', 'Jordi', 'Mika', 'Toni'];
//     const cols = ['#e8483c', '#3a78e0', '#2fa66a', '#d98a1f', '#c04fb8'];
//     clearInterval(demoT);
//     const go = () => {
//         const name = pick(names);
//         enqueue(name, pick(cols), pick(BALLS), name.toLowerCase(), true);
//     };
//     go(); demoT = setInterval(go, 4000); setStatus('Modo demo');
// };
addEventListener('keydown', e => { if (e.target.tagName !== 'INPUT' && e.key.toLowerCase() === 'h') document.body.classList.toggle('nopanel'); });

const q = new URLSearchParams(location.search);
const urlChannel = /^\/canal\/([a-z0-9_]{1,25})\/?$/i.exec(location.pathname)?.[1] ?? q.get('channel');
if (q.get('ui') === '0') { $('#bar').style.display = 'none'; document.body.classList.add('nopanel'); }
async function start() {
    if (hostedGame) {
        $('#game-key').hidden = Boolean(gameToken);
        setStatus(gameToken ? 'Sin conectar' : 'Introduce el canal y la clave');
    } else if (diskSave) {
        setStatus('Cargando jugadores...');
        try {
            await requestDex();
        } catch (error) {
            console.error(error);
            setStatus('Error al cargar jugadores.json. Revisa el servidor y recarga.');
            return;
        }
        setStatus('Sin conectar');
    } else {
        $('#export-players').hidden = false;
        $('#export-players').onclick = exportPlayers;
    }
    $('#go').disabled = false;
    if (urlChannel) {
        $('#ch').value = urlChannel;
        if (!hostedGame || gameToken) connect(urlChannel);
    }

    resize(); renderPanel(); initDex(); say('!capturar para entrar · !captura para lanzar · !tienda · !intercambio');
    requestAnimationFrame(loop);
}
start();


