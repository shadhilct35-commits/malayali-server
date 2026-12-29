'use strict';
const http = require('http');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 8080;
const MAX_PLAYERS = 8, LAPS = 2;
const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('Malayali Racing server OK\n'); });
const wss = new WebSocketServer({ server });
const rooms = new Map();
let nextId = 1;
const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
const list = r => [...r.players.values()].map(p => ({ id: p.id, name: p.name, car: p.car }));
const bcast = (r, o, except) => { for (const p of r.players.values()) if (p.ws !== except) send(p.ws, o); };
const cleanName = n => String(n || 'Racer').replace(/[^A-Za-z0-9_ .\-\u0D00-\u0D7F]/g, '').slice(0, 14) || 'Racer';
function newCode() { for (let i = 0; i < 200; i++) { const c = String(Math.floor(1000 + Math.random() * 9000)); if (!rooms.has(c)) return c; } return null; }
function leave(ws) {
  const r = ws.room; if (!r) return;
  r.players.delete(ws.pid); ws.room = null;
  if (r.players.size === 0) { rooms.delete(r.code); return; }
  if (r.host === ws.pid) r.host = r.players.keys().next().value;
  if (r.state === 'racing') bcast(r, { t: 'left', id: ws.pid });
  bcast(r, { t: 'players', players: list(r), host: r.host });
}
wss.on('connection', ws => {
  ws.pid = nextId++; ws.room = null; ws.alive = true;
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    const r = ws.room;
    switch (m.t) {
      case 'create': {
        if (r) leave(ws);
        const code = newCode(); if (!code) return send(ws, { t: 'err', msg: 'Server busy, try again', fatal: true });
        const room = { code, host: ws.pid, state: 'lobby', players: new Map() };
        room.players.set(ws.pid, { id: ws.pid, ws, name: cleanName(m.name), car: m.car | 0 });
        rooms.set(code, room); ws.room = room;
        send(ws, { t: 'created', code, you: ws.pid, host: room.host, players: list(room) });
        break;
      }
      case 'join': {
        if (r) leave(ws);
        const room = rooms.get(String(m.code || ''));
        if (!room) return send(ws, { t: 'err', msg: 'Room not found', fatal: true });
        if (room.state !== 'lobby') return send(ws, { t: 'err', msg: 'Race already started', fatal: true });
        if (room.players.size >= MAX_PLAYERS) return send(ws, { t: 'err', msg: 'Room is full', fatal: true });
        room.players.set(ws.pid, { id: ws.pid, ws, name: cleanName(m.name), car: m.car | 0 });
        ws.room = room;
        send(ws, { t: 'joined', code: room.code, you: ws.pid, host: room.host, players: list(room) });
        bcast(room, { t: 'players', players: list(room), host: room.host }, ws);
        break;
      }
      case 'start': {
        if (!r || r.host !== ws.pid || r.state !== 'lobby') return;
        r.state = 'racing'; r.done = null;
        bcast(r, { t: 'go', order: list(r), laps: LAPS });
        break;
      }
      case 's': {
        if (!r || r.state !== 'racing') return;
        bcast(r, { t: 's', id: ws.pid, d: +m.d || 0, x: +m.x || 0, v: +m.v || 0, b: m.b ? 1 : 0 }, ws);
        break;
      }
      case 'fin': {
        if (!r) return;
        bcast(r, { t: 'fin', id: ws.pid, time: +m.time || 0 }, ws);
        r.done = r.done || new Set(); r.done.add(ws.pid);
        if ([...r.players.keys()].every(id => r.done.has(id))) { r.state = 'lobby'; r.done = null; bcast(r, { t: 'players', players: list(r), host: r.host }); }
        break;
      }
      case 'leave': leave(ws); break;
      case 'ping': send(ws, { t: 'pong' }); break;
    }
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => { });
  ws.on('pong', () => { ws.alive = true; });
});
setInterval(() => { for (const r of rooms.values()) if (r.state === 'racing') { r.raceAge = (r.raceAge || 0) + 1; if (r.raceAge > 15) { r.state = 'lobby'; r.raceAge = 0; } } }, 60000);
setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; try { ws.ping(); } catch (e) { } } }, 30000);
server.listen(PORT, () => console.log('Malayali Racing server listening on ' + PORT));
