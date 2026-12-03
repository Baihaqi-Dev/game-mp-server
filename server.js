/* server/server.js — Multiplayer Server untuk game kamu
 * Stack: Node.js 18+ + ws (ringan, cocok mobile)
 * Deploy gratis di Render.com
 */
const { WebSocketServer } = require('ws');
const http = require('http');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;

const httpServer = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Multiplayer Server OK — rooms: ' + rooms.size);
});

const wss = new WebSocketServer({ server: httpServer });

// rooms: code -> { host: playerId, players: Map<id, {ws, name, color}> }
const rooms = new Map();

const COLORS = ['#ef4444','#f59e0b','#10b981','#3b82f6','#8b5cf6',
                '#ec4899','#14b8a6','#f97316','#84cc16','#06b6d4'];

function genCode() {
  let code;
  do {
    code = '';
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // hindari 0/O/1/I
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  } while (rooms.has(code));
  return code;
}

function sanitizeName(n) {
  if (!n) return 'Pemain';
  return String(n).substring(0, 14).replace(/[<>]/g, '');
}

function playerList(room) {
  return Array.from(room.players.entries()).map(([id, p]) => ({
    id, name: p.name, color: p.color
  }));
}

function broadcast(room, msg, exceptId) {
  const data = JSON.stringify(msg);
  room.players.forEach((p, pid) => {
    if (pid === exceptId) return;
    if (p.ws.readyState === 1) {
      try { p.ws.send(data); } catch (_) {}
    }
  });
}

wss.on('connection', (ws) => {
  const id = crypto.randomBytes(4).toString('hex');
  ws.id = id;
  ws.room = null;
  ws.isAlive = true;

  ws.on('pong', () => { ws.isAlive = true; });
  ws.send(JSON.stringify({ type: 'welcome', id }));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    handleMessage(ws, msg);
  });

  ws.on('close', () => handleDisconnect(ws));
  ws.on('error', () => handleDisconnect(ws));
});

function handleMessage(ws, msg) {
  switch (msg.type) {
    case 'create': {
      if (ws.room) leaveRoom(ws);
      const code = genCode();
      const color = COLORS[Math.floor(Math.random() * COLORS.length)];
      const name = sanitizeName(msg.name);
      const room = { host: ws.id, players: new Map() };
      room.players.set(ws.id, { ws, name, color });
      rooms.set(code, room);
      ws.room = code;
      ws.send(JSON.stringify({
        type: 'room-created', code,
        players: playerList(room), host: room.host
      }));
      console.log(`[ROOM] ${code} dibuat oleh ${name} (${ws.id})`);
      break;
    }
    case 'join': {
      if (ws.room) leaveRoom(ws);
      const code = String(msg.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) {
        ws.send(JSON.stringify({ type: 'error', message: 'Room tidak ditemukan' }));
        return;
      }
      if (room.players.size >= 16) {
        ws.send(JSON.stringify({ type: 'error', message: 'Room penuh (max 16)' }));
        return;
      }
      const color = COLORS[Math.floor(Math.random() * COLORS.length)];
      const name = sanitizeName(msg.name);
      room.players.set(ws.id, { ws, name, color });
      ws.room = code;
      ws.send(JSON.stringify({
        type: 'room-joined', code,
        players: playerList(room), host: room.host
      }));
      broadcast(room, {
        type: 'player-joined', id: ws.id, name, color
      }, ws.id);
      console.log(`[ROOM] ${name} (${ws.id}) join ${code}`);
      break;
    }
    case 'leave':
      if (ws.room) leaveRoom(ws);
      break;
    case 'state': {
      if (!ws.room || !msg.pos) return;
      const room = rooms.get(ws.room);
      if (!room) return;
      const p = room.players.get(ws.id);
      if (!p) return;
      // broadcast ke yang lain saja
      broadcast(room, {
        type: 'state', id: ws.id, name: p.name, color: p.color,
        pos: { x: +msg.pos.x || 0, y: +msg.pos.y || 0, z: +msg.pos.z || 0, ry: +msg.pos.ry || 0 }
      }, ws.id);
      break;
    }
    default:
      break;
  }
}

function leaveRoom(ws) {
  const code = ws.room;
  if (!code) return;
  const room = rooms.get(code);
  ws.room = null;
  if (!room) return;
  room.players.delete(ws.id);
  if (room.players.size === 0) {
    rooms.delete(code);
    console.log(`[ROOM] ${code} kosong, dihapus`);
    return;
  }
  if (room.host === ws.id) {
    room.host = room.players.keys().next().value;
    broadcast(room, { type: 'host-changed', host: room.host }, null);
    console.log(`[ROOM] ${code} host baru: ${room.host}`);
  }
  broadcast(room, { type: 'player-left', id: ws.id }, null);
}

function handleDisconnect(ws) {
  if (ws.room) leaveRoom(ws);
}

// heartbeat — deteksi koneksi mati (mobile kadang tidak close event)
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) { try { ws.terminate(); } catch (_) {} return; }
    ws.isAlive = false;
    try { ws.ping(); } catch (_) {}
  });
}, 30000);

httpServer.listen(PORT, () => {
  console.log('🎮 Multiplayer Server listening on port ' + PORT);
});