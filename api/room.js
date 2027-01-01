// API de la sala: guarda el estado del juego en Upstash Redis (Vercel Marketplace).
// Sin variables de entorno usa memoria (solo sirve para probar en local).
const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const TTL = 60 * 60 * 24; // las salas duran 24 horas
const MAX_PLAYERS = 100;
const VER = '10'; // igual que en index.html
const mem = globalThis.__salasTB || (globalThis.__salasTB = new Map());

// prefijo propio: permite compartir la base de datos con otros juegos
const K = {
  room: c => 'tb:room:' + c,
  hk: c => 'tb:hk:' + c,
  players: c => 'tb:players:' + c,
  ans: (c, r) => `tb:ans:${c}:${r.rid}:${r.qi}`,
};

async function pipe(cmds) {
  if (!DB_URL) return cmds.map(memCmd);
  const r = await fetch(DB_URL.replace(/\/$/, '') + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + DB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('Base de datos no disponible (' + r.status + ')');
  const j = await r.json();
  return j.map(x => { if (x.error) throw new Error(x.error); return x.result; });
}

function memCmd([c, k, ...a]) {
  if (c === 'GET') return mem.has(k) ? mem.get(k) : null;
  if (c === 'SET') { mem.set(k, a[0]); return 'OK'; }
  if (c === 'EXISTS') return mem.has(k) ? 1 : 0;
  if (c === 'EXPIRE') return 1;
  if (c === 'DEL') { let n = 0; for (const x of [k, ...a]) n += mem.delete(x) ? 1 : 0; return n; }
  if (c === 'HSET') { const h = mem.get(k) || {}; for (let i = 0; i < a.length; i += 2) h[a[i]] = a[i + 1]; mem.set(k, h); return 1; }
  if (c === 'HGETALL') return Object.entries(mem.get(k) || {}).flat();
  return null;
}

const toObj = a => { const o = {}; for (let i = 0; i < (a || []).length; i += 2) o[a[i]] = a[i + 1]; return o; };
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => CH[x % CH.length]).join('');
const codeOk = c => /^[A-Z0-9]{4}$/.test(c || '');

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  let s = '';
  for await (const ch of req) s += ch;
  return s ? JSON.parse(s) : {};
}

export default async function handler(req, res) {
  try {
    const u = new URL(req.url, 'http://local');
    const a = u.searchParams.get('a');
    const b = req.method === 'POST' ? await readBody(req) : {};

    // una página vieja calcularía mal los puntos o mostraría otras preguntas
    if (a !== 'close' && u.searchParams.get('ver') !== VER)
      return send(res, 409, { code: 'version', error: 'Hay una versión nueva del juego. Recarga esta página.' });

    if (a === 'create') {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code = rnd(4);
        const [ex] = await pipe([['EXISTS', K.room(code)]]);
        if (!ex) break;
      }
      const hk = rnd(20);
      const room = { code, set: 'biblia', phase: 'lobby', qi: 0, rid: 0, marks: {}, deadline: 0, locked: false };
      await pipe([
        ['SET', K.room(code), JSON.stringify(room), 'EX', TTL],
        ['SET', K.hk(code), hk, 'EX', TTL],
      ]);
      return send(res, 200, { code, hk, room, now: Date.now() });
    }

    const code = clean(b.code || u.searchParams.get('code'), 4).toUpperCase();
    if (!codeOk(code)) return send(res, 400, { error: 'Ese código de sala no es válido.' });

    if (a === 'close' || a === 'host') {
      const [hkStored] = await pipe([['GET', K.hk(code)]]);
      if (!hkStored || b.hk !== hkStored) return send(res, 403, { error: 'Solo el anfitrión puede controlar la sala.' });

      if (a === 'close') {
        // queda una marca una hora para avisar a los celulares
        await pipe([
          ['DEL', K.hk(code), K.players(code)],
          ['SET', K.room(code), JSON.stringify({ closed: true }), 'EX', 60 * 60],
        ]);
        return send(res, 200, { ok: true });
      }

      const r = b.room || {};
      const room = {
        code, set: /^[a-z]{1,20}$/.test(r.set || '') ? r.set : 'biblia',
        phase: ['lobby', 'question', 'reveal', 'final'].includes(r.phase) ? r.phase : 'lobby',
        qi: r.qi | 0, rid: r.rid | 0, marks: r.marks || {}, deadline: +r.deadline || 0, locked: !!r.locked,
      };
      const s = JSON.stringify(room);
      if (s.length > 60000) return send(res, 400, { error: 'Estado demasiado grande.' });
      await pipe([['SET', K.room(code), s, 'EX', TTL], ['EXPIRE', K.hk(code), TTL]]);
      return send(res, 200, { ok: true, now: Date.now() });
    }

    // lo demás necesita una sala abierta
    const hk = u.searchParams.get('hk');
    const [rs, pl, hkStored] = await pipe([
      ['GET', K.room(code)],
      ...(a === 'answer' ? [] : [['HGETALL', K.players(code)]]),
      ...(a === 'state' && hk ? [['GET', K.hk(code)]] : []),
    ]);
    if (!rs) return send(res, 404, { error: 'Sala no encontrada' });
    const room = JSON.parse(rs);
    if (room.closed) return send(res, 410, { error: 'El anfitrión cerró esta sala.' });

    if (a === 'state') {
      const players = Object.entries(toObj(pl)).map(([id, name]) => ({ id, name }));
      let answers = {};
      if (room.phase === 'question' || room.phase === 'reveal') {
        const [an] = await pipe([['HGETALL', K.ans(code, room)]]);
        const full = toObj(an);
        const me = clean(u.searchParams.get('id'), 8);
        if (hk && hk === hkStored) answers = full;
        else if (me && me in full) answers[me] = full[me]; // cada quien solo ve su propia respuesta
      }
      return send(res, 200, { room, players, answers, now: Date.now() });
    }

    if (a === 'join') {
      const name = clean(b.name, 30).replace(/\s+/g, ' ');
      if (!name) return send(res, 400, { error: 'Escribe tu nombre.' });
      const players = Object.entries(toObj(pl));
      const same = players.find(([, n]) => n.toLowerCase() === name.toLowerCase());
      // "force" deja volver a entrar a quien salió sin querer y conserva sus puntos
      if (same && !b.force) return send(res, 409, { code: 'taken', error: `Ya hay alguien con el nombre ${same[1]}.` });
      if (same) return send(res, 200, { id: same[0], name: same[1] });
      if (players.length >= MAX_PLAYERS) return send(res, 400, { error: 'La sala está llena.' });
      const id = rnd(6);
      await pipe([['HSET', K.players(code), id, name], ['EXPIRE', K.players(code), TTL]]);
      return send(res, 200, { id, name });
    }

    if (a === 'answer') {
      if (room.phase !== 'question' || room.rid !== b.rid || room.qi !== b.qi)
        return send(res, 409, { error: 'Esa pregunta ya cerró.' });
      if (room.locked || Date.now() > room.deadline + 1500)
        return send(res, 409, { error: 'Se acabó el tiempo.' });
      const id = clean(b.id, 8), v = String(b.v);
      if (!id || !/^[0-3]$/.test(v)) return send(res, 400, { error: 'Respuesta no válida.' });
      // se guarda la hora de llegada: los más rápidos ganan más puntos
      const key = K.ans(code, room);
      await pipe([['HSET', key, id, v + ':' + Date.now()], ['EXPIRE', key, TTL]]);
      return send(res, 200, { ok: true });
    }

    return send(res, 400, { error: 'Acción desconocida.' });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: 'Error del servidor' });
  }
}
