const crypto = require('crypto');

function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

class SessionManager {
  constructor() {
    /** @type {Map<string, object>} gameType -> game module */
    this.games = new Map();
  }

  registerGame(gameType, gameModule) {
    this.games.set(gameType, gameModule);
  }

  getGameModule(gameType) {
    return this.games.get(gameType) || null;
  }

  assignTeams(players, previousTeams = null, keepTeams = false) {
    const playerIds = players.map((p) => p.id);

    if (keepTeams && previousTeams) {
      const blueSet = new Set(previousTeams.blue.playerIds);
      const redSet = new Set(previousTeams.red.playerIds);
      const blueIds = playerIds.filter((id) => blueSet.has(id));
      const redIds = playerIds.filter((id) => redSet.has(id));

      // Place any newly joined players onto the smaller team
      for (const id of playerIds) {
        if (!blueSet.has(id) && !redSet.has(id)) {
          if (blueIds.length <= redIds.length) blueIds.push(id);
          else redIds.push(id);
        }
      }

      return {
        blue: { id: 'blue', name: 'Team Blue', playerIds: blueIds, score: 0 },
        red: { id: 'red', name: 'Team Red', playerIds: redIds, score: 0 },
      };
    }

    const shuffled = shuffleArray(playerIds);
    const blueIds = [];
    const redIds = [];
    shuffled.forEach((id, idx) => {
      if (idx % 2 === 0) blueIds.push(id);
      else redIds.push(id);
    });

    return {
      blue: { id: 'blue', name: 'Team Blue', playerIds: blueIds, score: 0 },
      red: { id: 'red', name: 'Team Red', playerIds: redIds, score: 0 },
    };
  }

  createSession(lobby, { keepTeams = false } = {}) {
    if (lobby.activeSession && typeof lobby.activeSession.cleanup === 'function') {
      lobby.activeSession.cleanup();
    }

    const gameType = lobby.settings.gameType;
    const gameModule = this.getGameModule(gameType);
    if (!gameModule) {
      throw new Error(`Game module "${gameType}" is not registered.`);
    }

    const teams = lobby.settings.teamMode
      ? this.assignTeams(lobby.players, lobby.lastSessionTeams, keepTeams)
      : null;

    if (teams) {
      lobby.lastSessionTeams = {
        blue: { ...teams.blue, playerIds: [...teams.blue.playerIds] },
        red: { ...teams.red, playerIds: [...teams.red.playerIds] },
      };
    }

    const scores = {};
    for (const p of lobby.players) {
      scores[p.id] = 0;
    }

    const session = {
      sessionId: crypto.randomUUID().slice(0, 8),
      gameType,
      status: 'starting', // 'starting' | 'in-progress' | 'round-ended' | 'completed'
      teamMode: Boolean(lobby.settings.teamMode),
      teams,
      scores,
      timerHandle: null,
      gameState: gameModule.initGameState(lobby.settings, lobby.players),
      cleanup() {
        if (this.timerHandle) {
          clearInterval(this.timerHandle);
          clearTimeout(this.timerHandle);
          this.timerHandle = null;
        }
      },
    };

    lobby.activeSession = session;
    lobby.lastActivityAt = Date.now();
    return session;
  }

  clearSession(lobby) {
    if (lobby.activeSession && typeof lobby.activeSession.cleanup === 'function') {
      lobby.activeSession.cleanup();
    }
    lobby.activeSession = null;
    lobby.lastActivityAt = Date.now();
  }

  getPlayerTeamId(session, playerId) {
    if (!session || !session.teams) return null;
    if (session.teams.blue.playerIds.includes(playerId)) return 'blue';
    if (session.teams.red.playerIds.includes(playerId)) return 'red';
    return null;
  }

  awardPoints(session, playerId, points) {
    if (!session) return;
    session.scores[playerId] = (session.scores[playerId] || 0) + points;
    if (session.teams) {
      const teamId = this.getPlayerTeamId(session, playerId);
      if (teamId && session.teams[teamId]) {
        session.teams[teamId].score += points;
      }
    }
  }

  getLeaderboard(lobby) {
    const session = lobby.activeSession;
    if (!session) return null;

    const players = lobby.players
      .map((p) => ({
        id: p.id,
        name: p.name,
        teamId: this.getPlayerTeamId(session, p.id),
        score: session.scores[p.id] || 0,
      }))
      .sort((a, b) => b.score - a.score);

    let teams = null;
    let winner = null;

    if (session.teams) {
      teams = [session.teams.blue, session.teams.red]
        .map((t) => ({
          id: t.id,
          name: t.name,
          score: t.score,
          playerIds: t.playerIds,
        }))
        .sort((a, b) => b.score - a.score);

      if (teams[0].score === teams[1].score) {
        winner = { type: 'tie', name: 'Tie Game!' };
      } else {
        winner = { type: 'team', id: teams[0].id, name: teams[0].name, score: teams[0].score };
      }
    } else if (players.length > 0) {
      const topScore = players[0].score;
      const topPlayers = players.filter((p) => p.score === topScore);
      if (topPlayers.length > 1) {
        winner = { type: 'tie', name: `Tie: ${topPlayers.map((p) => p.name).join(' & ')}` };
      } else {
        winner = { type: 'player', id: players[0].id, name: players[0].name, score: topScore };
      }
    }

    return { players, teams, winner };
  }

  getPublicSessionState(lobby) {
    const session = lobby.activeSession;
    if (!session) return null;

    const gameModule = this.getGameModule(session.gameType);
    const publicGame = gameModule && typeof gameModule.getPublicState === 'function'
      ? gameModule.getPublicState(session)
      : null;

    return {
      sessionId: session.sessionId,
      gameType: session.gameType,
      status: session.status,
      teamMode: session.teamMode,
      teams: session.teams,
      scores: { ...session.scores },
      game: publicGame,
    };
  }
}

module.exports = SessionManager;
