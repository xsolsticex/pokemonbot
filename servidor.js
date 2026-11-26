const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { timingSafeEqual } = require('node:crypto');
const { capture, trade } = require('./pokedex');

const configuredOrigin = process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL;
if (process.env.RENDER === 'true' && !configuredOrigin) {
    throw new Error('No se encontró la URL pública de Render. Usa un Web Service o configura PUBLIC_ORIGIN.');
}
const publicOrigin = configuredOrigin ? new URL(configuredOrigin) : null;
const token = process.env.GAME_TOKEN;
if (publicOrigin && (publicOrigin.protocol !== 'https:' || !token || token.length < 32 || !process.env.DATA_FILE)) {
    throw new Error('El modo público requiere una URL HTTPS, GAME_TOKEN (mínimo 32 caracteres) y DATA_FILE.');
}
const host = publicOrigin ? '0.0.0.0' : '127.0.0.1';
const port = Number(process.env.PORT || 8787);
const origin = publicOrigin?.origin || 'http://' + host + ':' + port;
const dataFile = process.env.DATA_FILE ? path.resolve(process.env.DATA_FILE) : path.join(__dirname, 'jugadores.json');
const tokenBytes = token && Buffer.from('Bearer ' + token);
const legacyChannel = 'xhipicolgaox';
const validKey = value => typeof value === 'string' && /^[a-z0-9_]{1,25}$/.test(value);
const validPokemon = mon => mon && Number.isSafeInteger(mon.id) && mon.id > 0 && typeof mon.shiny === 'boolean';
const assets = {
    '/captura_pokemon.html': 'text/html; charset=utf-8',
    '/pokemon.css': 'text/css; charset=utf-8',
    '/pokemon.js': 'text/javascript; charset=utf-8',
    '/pokedex.js': 'text/javascript; charset=utf-8',
    '/battlesound.mp3': 'audio/mpeg',
};

function readPlayers() {
    try {
        const data = JSON.parse(fs.readFileSync(dataFile, 'utf8').replace(/^\uFEFF/, ''));
        if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('JSON de jugadores inválido');
        return Object.assign(Object.create(null), data);
    } catch (error) {
        if (error.code === 'ENOENT') return Object.create(null);
        throw error;
    }
}

const server = http.createServer(async (req, res) => {
    if (!publicOrigin && req.headers.host !== host + ':' + port) return res.writeHead(403).end();
    try {
        const { pathname, searchParams } = new URL(req.url, origin);
        if (pathname === '/api/jugadores' || pathname === '/api/pokedex') {
            if (publicOrigin) {
                const authorization = Buffer.from(req.headers.authorization ?? '');
                if (authorization.length !== tokenBytes.length || !timingSafeEqual(authorization, tokenBytes)) {
                    return res.writeHead(401, { 'Cache-Control': 'no-store' }).end();
                }
            }
            const channel = searchParams.get('canal');
            if (channel !== null && !validKey(channel)) return res.writeHead(400).end();
            if (req.method === 'GET') {
                const players = readPlayers();
                if (pathname === '/api/pokedex') return sendJson(res, getDex(players));
                return sendJson(res, Object.fromEntries(Object.entries(players).map(([key, player]) => [
                    key, {
                        dex: player.dex,
                        wallet: player.wallets && Object.hasOwn(player.wallets, channel) ? player.wallets[channel] :
                            channel === legacyChannel ? player.wallet : undefined,
                    },
                ])));
            }
            if (req.method !== 'POST') return res.writeHead(405).end();
            if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json') {
                return res.writeHead(403).end();
            }

            let body = '';
            req.setEncoding('utf8');
            for await (const chunk of req) body += chunk;
            let updates;
            try { updates = JSON.parse(body); } catch { return res.writeHead(400).end(); }
            if (pathname === '/api/pokedex') {
                return updateDex(res, updates);
            }
            if (!validKey(channel) || !updates || Array.isArray(updates) || typeof updates !== 'object' ||
                Object.entries(updates).some(([key, player]) => !validKey(key) ||
                    !player?.wallet || Array.isArray(player.wallet) || typeof player.wallet !== 'object')) {
                return res.writeHead(400).end();
            }

            const players = readPlayers();
            for (const [key, player] of Object.entries(updates)) {
                const existing = players[key] ??= {};
                existing.wallets = { ...existing.wallets, [channel]: player.wallet };
            }
            savePlayers(players);
            return res.writeHead(204).end();
        }

        const channelPage = /^\/canal\/[a-z0-9_]{1,25}\/?$/i.test(pathname);
        const asset = pathname === '/' || channelPage ? '/captura_pokemon.html' : pathname;
        const contentType = assets[asset];
        if (req.method !== 'GET' || !Object.hasOwn(assets, asset)) return res.writeHead(404).end();
        let content = fs.readFileSync(path.join(__dirname, asset.slice(1)));
        if (asset === '/captura_pokemon.html') {
            content = content.toString('utf8');
            if (publicOrigin) content = content.replace('<html lang="es">', '<html lang="es" data-hosted="true">');
            if (channelPage) content = content.replace('<head>', '<head><base href="/">');
        }
        res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' }).end(content);
    } catch (error) {
        console.error(error);
        res.writeHead(500).end();
    }
});

function sendJson(res, body) {
    return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
}

function getDex(players) {
    return Object.assign(Object.create(null), Object.fromEntries(Object.entries(players)
        .filter(([, player]) => player.dex).map(([key, player]) => [key, player.dex])));
}

function updateDex(res, action) {
    if (!action || !validKey(action.key)) return res.writeHead(400).end();
    const players = readPlayers();
    const dex = getDex(players);
    if (action.type === 'capture' && validPokemon(action.mon) && typeof action.name === 'string') {
        const isNew = capture(dex, action.key, action.name, action.mon);
        (players[action.key] ??= {}).dex = dex[action.key];
        savePlayers(players);
        return sendJson(res, { dex, isNew });
    }
    if (action.type === 'trade' && validKey(action.seller) && action.seller !== action.key &&
        validPokemon(action.offered) && validPokemon(action.wanted) &&
        (action.offered.id !== action.wanted.id || action.offered.shiny !== action.wanted.shiny)) {
        const status = trade(dex, action.seller, action.key, action.offered, action.wanted);
        if (status === 'ok') savePlayers(players);
        return sendJson(res, { dex, status });
    }
    return res.writeHead(400).end();
}

function savePlayers(players) {
    const temporary = dataFile + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(players, null, 2) + '\n', { flush: true });
    fs.renameSync(temporary, dataFile);
}

server.listen(port, host, () => console.log(origin + '/captura_pokemon.html'));

