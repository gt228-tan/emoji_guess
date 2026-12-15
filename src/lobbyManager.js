const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 5;
const INACTIVE_LOBBY_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

const DEFAULT_SETTINGS = {
  gameType: 'emoji-decoder',
  category: 'all',
  questionCount: 10,
  roundDuration: 20,
  teamMode: true,
};

class LobbyManager {
  constructor() {
    /** @type {Map<string, object>} */
    this.lobbies = new Map();
    /** @type {Map<string, string>} socketId -> roomCode */
    this.socketToRoom = new Map();
  }

  generateRoomCode() {
    let code = '';
    do {
      code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
      }
    } while (this.lobbies.has(code));
    return code;
  }

  createLobby(socketId, hostName) {
    const cleanName = String(hostName || '').trim().slice(0, 24);
    if (!cleanName) {
      throw new Error('Display name is required.');
    }

    // Leave any previous lobby first
    if (this.socketToRoom.has(socketId)) {
      this.leaveLobby(socketId);
    }

    const roomCode = this.generateRoomCode();
    const lobby = {
      roomCode,
      hostId: socketId,
      players: [
        {
          id: socketId,
          name: cleanName,
          isReady: true,
          isHost: true,
        },
      ],
      settings: { ...DEFAULT_SETTINGS },
      activeSession: null,
      lastSessionTeams: null,
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
    };

    this.lobbies.set(roomCode, lobby);
    this.socketToRoom.set(socketId, roomCode);
    return lobby;
  }

  joinLobby(roomCode, socketId, playerName) {
    const code = String(roomCode || '').trim().toUpperCase();
    const cleanName = String(playerName || '').trim().slice(0, 24);

    if (!code) throw new Error('Room code is required.');
    if (!cleanName) throw new Error('Display name is required.');

    const lobby = this.lobbies.get(code);
    if (!lobby) {
      throw new Error(`Lobby "${code}" was not found.`);
    }

    if (this.socketToRoom.has(socketId)) {
      this.leaveLobby(socketId);
    }

    const duplicate = lobby.players.some(
      (p) => p.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) {
      throw new Error(`The name "${cleanName}" is already taken in this lobby.`);
    }

    const player = {
      id: socketId,
      name: cleanName,
      isReady: false,
      isHost: false,
    };

    lobby.players.push(player);
    lobby.lastActivityAt = Date.now();
    this.socketToRoom.set(socketId, code);

    return { lobby, player };
  }

  leaveLobby(socketId) {
    const roomCode = this.socketToRoom.get(socketId);
    if (!roomCode) return null;

    this.socketToRoom.delete(socketId);
    const lobby = this.lobbies.get(roomCode);
    if (!lobby) return null;

    const index = lobby.players.findIndex((p) => p.id === socketId);
    if (index === -1) return null;

    const [removedPlayer] = lobby.players.splice(index, 1);
    lobby.lastActivityAt = Date.now();

    // Delete empty lobby from memory
    if (lobby.players.length === 0) {
      if (lobby.activeSession && typeof lobby.activeSession.cleanup === 'function') {
        lobby.activeSession.cleanup();
      }
      this.lobbies.delete(roomCode);
      return { roomCode, lobby: null, removedPlayer, newHostId: null };
    }

    // Reassign host if the host left
    let newHostId = null;
    if (lobby.hostId === socketId) {
      lobby.players[0].isHost = true;
      lobby.players[0].isReady = true;
      lobby.hostId = lobby.players[0].id;
      newHostId = lobby.hostId;
    }

    return { roomCode, lobby, removedPlayer, newHostId };
  }

  toggleReady(roomCode, socketId) {
    const lobby = this.lobbies.get(roomCode);
    if (!lobby) throw new Error('Lobby not found.');

    const player = lobby.players.find((p) => p.id === socketId);
    if (!player) throw new Error('Player not in lobby.');

    player.isReady = !player.isReady;
    lobby.lastActivityAt = Date.now();
    return lobby;
  }

  updateSettings(roomCode, hostId, updates) {
    const lobby = this.lobbies.get(roomCode);
    if (!lobby) throw new Error('Lobby not found.');
    if (lobby.hostId !== hostId) throw new Error('Only the host can update lobby settings.');

    const next = { ...lobby.settings };
    if (typeof updates.gameType === 'string') {
      next.gameType = updates.gameType;
    }
    if (typeof updates.category === 'string') {
      next.category = updates.category;
    }
    if (updates.questionCount !== undefined) {
      const count = Number(updates.questionCount);
      if (Number.isFinite(count)) {
        next.questionCount = Math.max(3, Math.min(50, Math.floor(count)));
      }
    }
    if (updates.roundDuration !== undefined) {
      const secs = Number(updates.roundDuration);
      if (Number.isFinite(secs)) {
        next.roundDuration = Math.max(10, Math.min(60, Math.floor(secs)));
      }
    }
    if (typeof updates.teamMode === 'boolean') {
      next.teamMode = updates.teamMode;
    }

    lobby.settings = next;
    lobby.lastActivityAt = Date.now();
    return lobby;
  }

  getLobby(roomCode) {
    return this.lobbies.get(String(roomCode || '').toUpperCase()) || null;
  }

  getLobbyBySocket(socketId) {
    const roomCode = this.socketToRoom.get(socketId);
    return roomCode ? this.lobbies.get(roomCode) || null : null;
  }

  getPublicLobbyState(roomCode) {
    const lobby = this.getLobby(roomCode);
    if (!lobby) return null;

    return {
      roomCode: lobby.roomCode,
      hostId: lobby.hostId,
      players: lobby.players.map((p) => ({
        id: p.id,
        name: p.name,
        isReady: p.isReady,
        isHost: p.isHost,
      })),
      settings: { ...lobby.settings },
      hasActiveSession: Boolean(lobby.activeSession),
    };
  }

  cleanupExpiredLobbies() {
    const now = Date.now();
    for (const [roomCode, lobby] of this.lobbies.entries()) {
      if (now - lobby.lastActivityAt > INACTIVE_LOBBY_TTL_MS) {
        if (lobby.activeSession && typeof lobby.activeSession.cleanup === 'function') {
          lobby.activeSession.cleanup();
        }
        for (const p of lobby.players) {
          this.socketToRoom.delete(p.id);
        }
        this.lobbies.delete(roomCode);
      }
    }
  }
}

module.exports = LobbyManager;
