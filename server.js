const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const LobbyManager = require('./src/lobbyManager');
const SessionManager = require('./src/sessionManager');
const emojiData = require('./data/emojiQuestions.json');

const PORT = process.env.PORT || 3000;
const allowedOrigins = process.env.FRONTEND_URL
  ? process.env.FRONTEND_URL.split(',').map((s) => s.trim()).filter(Boolean)
  : '*';

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
  },
});

const lobbyManager = new LobbyManager();
const sessionManager = new SessionManager();

// Register available game modules (Phase 3 adds ./src/games/emojiDecoder)
try {
  const emojiDecoder = require('./src/games/emojiDecoder');
  sessionManager.registerGame('emoji-decoder', emojiDecoder);
} catch (err) {
  if (err.code !== 'MODULE_NOT_FOUND') throw err;
}

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (allowedOrigins === '*') {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    activeLobbies: lobbyManager.lobbies.size,
    registeredGames: Array.from(sessionManager.games.keys()),
  });
});

app.get('/api/categories', (_req, res) => {
  const categories = emojiData.categories.map((c) => ({
    id: c.id,
    name: c.name,
    count: c.questions.length,
  }));
  res.json({ categories });
});

function broadcastLobbyState(roomCode) {
  const state = lobbyManager.getPublicLobbyState(roomCode);
  if (state) {
    io.to(roomCode).emit('lobby-updated', state);
  }
}

function startSession(lobby, { keepTeams = false } = {}) {
  const session = sessionManager.createSession(lobby, { keepTeams });
  const gameModule = sessionManager.getGameModule(session.gameType);

  if (session.teams) {
    io.to(lobby.roomCode).emit('teams-assigned', {
      teams: session.teams,
    });
  }

  io.to(lobby.roomCode).emit('session-updated', sessionManager.getPublicSessionState(lobby));

  if (typeof gameModule.start === 'function') {
    gameModule.start({
      lobby,
      session,
      sessionManager,
      io,
      broadcastSession: () => {
        io.to(lobby.roomCode).emit('session-updated', sessionManager.getPublicSessionState(lobby));
      },
    });
  }
}

io.on('connection', (socket) => {
  socket.on('create-lobby', ({ playerName } = {}, ack) => {
    try {
      const lobby = lobbyManager.createLobby(socket.id, playerName);
      socket.join(lobby.roomCode);

      const lobbyState = lobbyManager.getPublicLobbyState(lobby.roomCode);
      socket.emit('lobby-updated', lobbyState);
      if (typeof ack === 'function') ack({ ok: true, lobby: lobbyState });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
      else socket.emit('error-message', { message: err.message });
    }
  });

  socket.on('join-lobby', ({ roomCode, playerName } = {}, ack) => {
    try {
      const { lobby, player } = lobbyManager.joinLobby(roomCode, socket.id, playerName);
      socket.join(lobby.roomCode);

      const lobbyState = lobbyManager.getPublicLobbyState(lobby.roomCode);
      io.to(lobby.roomCode).emit('player-joined', { player, lobby: lobbyState });
      broadcastLobbyState(lobby.roomCode);

      const sessionState = sessionManager.getPublicSessionState(lobby);
      if (sessionState) {
        socket.emit('session-updated', sessionState);
      }

      if (typeof ack === 'function') ack({ ok: true, lobby: lobbyState });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
      else socket.emit('error-message', { message: err.message });
    }
  });

  socket.on('toggle-ready', (_payload, ack) => {
    try {
      const lobby = lobbyManager.getLobbyBySocket(socket.id);
      if (!lobby) throw new Error('You are not in a lobby.');

      lobbyManager.toggleReady(lobby.roomCode, socket.id);
      broadcastLobbyState(lobby.roomCode);
      if (typeof ack === 'function') ack({ ok: true });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
      else socket.emit('error-message', { message: err.message });
    }
  });

  socket.on('update-settings', (settings = {}, ack) => {
    try {
      const lobby = lobbyManager.getLobbyBySocket(socket.id);
      if (!lobby) throw new Error('You are not in a lobby.');

      lobbyManager.updateSettings(lobby.roomCode, socket.id, settings);
      broadcastLobbyState(lobby.roomCode);
      if (typeof ack === 'function') ack({ ok: true });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
      else socket.emit('error-message', { message: err.message });
    }
  });

  socket.on('start-game', (_payload, ack) => {
    try {
      const lobby = lobbyManager.getLobbyBySocket(socket.id);
      if (!lobby) throw new Error('You are not in a lobby.');
      if (lobby.hostId !== socket.id) throw new Error('Only the host can start the game.');

      startSession(lobby, { keepTeams: false });
      broadcastLobbyState(lobby.roomCode);
      if (typeof ack === 'function') ack({ ok: true });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
      else socket.emit('error-message', { message: err.message });
    }
  });

  socket.on('submit-answer', ({ answer } = {}, ack) => {
    try {
      const lobby = lobbyManager.getLobbyBySocket(socket.id);
      if (!lobby || !lobby.activeSession) {
        throw new Error('No active game session.');
      }

      const session = lobby.activeSession;
      const gameModule = sessionManager.getGameModule(session.gameType);
      if (!gameModule || typeof gameModule.handleAnswer !== 'function') {
        throw new Error('Active game does not accept answers.');
      }

      const result = gameModule.handleAnswer({
        lobby,
        session,
        playerId: socket.id,
        answer,
        sessionManager,
        io,
      });

      if (typeof ack === 'function') ack({ ok: true, ...result });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
      else socket.emit('error-message', { message: err.message });
    }
  });

  socket.on('new-game', (_payload, ack) => {
    try {
      const lobby = lobbyManager.getLobbyBySocket(socket.id);
      if (!lobby) throw new Error('You are not in a lobby.');
      if (lobby.hostId !== socket.id) throw new Error('Only the host can start a new game.');

      startSession(lobby, { keepTeams: false });
      broadcastLobbyState(lobby.roomCode);
      if (typeof ack === 'function') ack({ ok: true });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
      else socket.emit('error-message', { message: err.message });
    }
  });

  socket.on('rematch', (_payload, ack) => {
    try {
      const lobby = lobbyManager.getLobbyBySocket(socket.id);
      if (!lobby) throw new Error('You are not in a lobby.');
      if (lobby.hostId !== socket.id) throw new Error('Only the host can start a rematch.');

      startSession(lobby, { keepTeams: true });
      broadcastLobbyState(lobby.roomCode);
      if (typeof ack === 'function') ack({ ok: true });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
      else socket.emit('error-message', { message: err.message });
    }
  });

  socket.on('back-to-lobby', (_payload, ack) => {
    try {
      const lobby = lobbyManager.getLobbyBySocket(socket.id);
      if (!lobby) throw new Error('You are not in a lobby.');
      if (lobby.hostId !== socket.id) throw new Error('Only the host can return to the lobby.');

      sessionManager.clearSession(lobby);
      io.to(lobby.roomCode).emit('returned-to-lobby', {
        lobby: lobbyManager.getPublicLobbyState(lobby.roomCode),
      });
      broadcastLobbyState(lobby.roomCode);
      if (typeof ack === 'function') ack({ ok: true });
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: err.message });
      else socket.emit('error-message', { message: err.message });
    }
  });

  socket.on('leave-lobby', (_payload, ack) => {
    const result = lobbyManager.leaveLobby(socket.id);
    if (result) {
      socket.leave(result.roomCode);
      if (result.lobby) {
        const lobbyState = lobbyManager.getPublicLobbyState(result.roomCode);
        io.to(result.roomCode).emit('player-left', {
          player: result.removedPlayer,
          newHostId: result.newHostId,
          lobby: lobbyState,
        });
        broadcastLobbyState(result.roomCode);
      }
    }
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('disconnect', () => {
    const result = lobbyManager.leaveLobby(socket.id);
    if (!result || !result.lobby) return;

    const lobbyState = lobbyManager.getPublicLobbyState(result.roomCode);
    io.to(result.roomCode).emit('player-left', {
      player: result.removedPlayer,
      newHostId: result.newHostId,
      lobby: lobbyState,
    });
    broadcastLobbyState(result.roomCode);
  });
});

// Periodic cleanup for stale lobbies every 15 minutes
setInterval(() => {
  lobbyManager.cleanupExpiredLobbies();
}, 15 * 60 * 1000).unref();

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

module.exports = { app, server, io, lobbyManager, sessionManager };
