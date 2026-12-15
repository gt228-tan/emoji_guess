const emojiData = require('../../data/emojiQuestions.json');

const ROUND_INTERMISSION_MS = 3500;

const ALL_ANSWERS = Array.from(
  new Set(
    (emojiData.categories || []).flatMap((cat) =>
      (cat.questions || []).map((q) => q.answer)
    )
  )
);

function shuffle(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function normalizeAnswer(text, { dropAmpersand = false } = {}) {
  let s = String(text || '').toLowerCase().trim();
  s = s.replace(/['’]/g, '');
  s = dropAmpersand ? s.replace(/&/g, ' ') : s.replace(/&/g, ' and ');
  s = s.replace(/[^a-z0-9\s]/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

function isAnswerMatch(guess, expected) {
  const cleanGuess = normalizeAnswer(guess);
  if (!cleanGuess) return false;

  if (cleanGuess === normalizeAnswer(expected)) return true;
  if (normalizeAnswer(guess, { dropAmpersand: true }) === normalizeAnswer(expected, { dropAmpersand: true })) {
    return true;
  }
  return false;
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  let curr = new Array(n + 1);

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function getSpellingSuggestions(guess, limit = 3) {
  const cleanGuess = normalizeAnswer(guess);
  if (cleanGuess.length < 3) return [];

  const scored = [];
  for (const candidate of ALL_ANSWERS) {
    const cleanCand = normalizeAnswer(candidate);
    if (!cleanCand || cleanCand === cleanGuess) continue;

    const maxLen = Math.max(cleanGuess.length, cleanCand.length);
    const dist = levenshtein(cleanGuess, cleanCand);
    const sim = 1 - dist / maxLen;

    const words = cleanCand.split(' ');
    const hasCloseWord =
      cleanGuess.length >= 4 &&
      words.some((w) => w.length >= 4 && levenshtein(cleanGuess, w) <= 1);

    if (sim >= 0.6 || (cleanGuess.length >= 4 && dist <= 2) || hasCloseWord) {
      scored.push({ candidate, sim, dist });
    }
  }

  scored.sort((a, b) => b.sim - a.sim || a.dist - b.dist);
  return scored.slice(0, limit).map((s) => s.candidate);
}

function selectQuestions(categoryId, count) {
  let pool = [];
  const categories = emojiData.categories || [];

  if (!categoryId || categoryId === 'all') {
    for (const cat of categories) {
      for (const q of cat.questions) {
        pool.push({
          ...q,
          category: cat.name,
          categoryId: cat.id,
        });
      }
    }
  } else {
    const chosen = categories.find((c) => c.id === categoryId);
    if (chosen) {
      pool = chosen.questions.map((q) => ({
        ...q,
        category: chosen.name,
        categoryId: chosen.id,
      }));
    }
  }

  return shuffle(pool).slice(0, Math.min(count, pool.length));
}

function initGameState(settings) {
  const questions = selectQuestions(settings.category, settings.questionCount || 10);
  return {
    questions,
    currentRoundIndex: -1,
    roundDuration: settings.roundDuration || 20,
    timeRemaining: settings.roundDuration || 20,
    roundWinners: [], // [{ playerId, playerName, points }]
    answeredCorrectlyIds: new Set(),
  };
}

function getCurrentQuestion(session) {
  const { questions, currentRoundIndex } = session.gameState;
  if (currentRoundIndex < 0 || currentRoundIndex >= questions.length) return null;
  return questions[currentRoundIndex];
}

function getPublicState(session) {
  const gs = session.gameState;
  const q = getCurrentQuestion(session);

  return {
    currentRound: gs.currentRoundIndex + 1,
    totalRounds: gs.questions.length,
    timeRemaining: gs.timeRemaining,
    roundDuration: gs.roundDuration,
    question: q
      ? {
          emoji: q.emoji,
          category: q.category,
          categoryId: q.categoryId,
          industry: q.industry || null,
          points: q.points || 10,
        }
      : null,
    roundWinners: gs.roundWinners,
  };
}

function clearTimers(session) {
  if (session.timerHandle) {
    clearInterval(session.timerHandle);
    clearTimeout(session.timerHandle);
    session.timerHandle = null;
  }
}

function endRound(ctx) {
  const { lobby, session, sessionManager, io, broadcastSession } = ctx;
  clearTimers(session);

  if (session.status !== 'in-progress') return;
  session.status = 'round-ended';

  const gs = session.gameState;
  const q = getCurrentQuestion(session);

  io.to(lobby.roomCode).emit('round-ended', {
    roundNumber: gs.currentRoundIndex + 1,
    totalRounds: gs.questions.length,
    correctAnswer: q ? q.answer : '',
    winners: gs.roundWinners,
    scores: { ...session.scores },
    teams: session.teams,
  });

  broadcastSession();

  const isLastRound = gs.currentRoundIndex + 1 >= gs.questions.length;
  session.timerHandle = setTimeout(() => {
    if (!lobby.activeSession || lobby.activeSession.sessionId !== session.sessionId) return;

    if (isLastRound) {
      session.status = 'completed';
      const leaderboard = sessionManager.getLeaderboard(lobby);
      io.to(lobby.roomCode).emit('game-ended', {
        sessionId: session.sessionId,
        leaderboard,
      });
      broadcastSession();
    } else {
      startNextRound(ctx);
    }
  }, ROUND_INTERMISSION_MS);
}

function startNextRound(ctx) {
  const { lobby, session, io, broadcastSession } = ctx;
  clearTimers(session);

  const gs = session.gameState;
  gs.currentRoundIndex += 1;

  if (gs.currentRoundIndex >= gs.questions.length) {
    session.status = 'completed';
    const leaderboard = ctx.sessionManager.getLeaderboard(lobby);
    io.to(lobby.roomCode).emit('game-ended', {
      sessionId: session.sessionId,
      leaderboard,
    });
    broadcastSession();
    return;
  }

  gs.timeRemaining = gs.roundDuration;
  gs.roundWinners = [];
  gs.answeredCorrectlyIds = new Set();
  session.status = 'in-progress';

  const publicState = getPublicState(session);
  io.to(lobby.roomCode).emit('round-started', {
    roundNumber: publicState.currentRound,
    totalRounds: publicState.totalRounds,
    timeRemaining: publicState.timeRemaining,
    question: publicState.question,
  });
  broadcastSession();

  session.timerHandle = setInterval(() => {
    if (!lobby.activeSession || lobby.activeSession.sessionId !== session.sessionId) {
      clearTimers(session);
      return;
    }

    gs.timeRemaining -= 1;
    io.to(lobby.roomCode).emit('timer-tick', {
      timeRemaining: Math.max(0, gs.timeRemaining),
    });

    if (gs.timeRemaining <= 0) {
      endRound(ctx);
    }
  }, 1000);
}

function start(ctx) {
  const { session } = ctx;
  session._ctx = ctx;
  startNextRound(ctx);
}

function handleAnswer({ lobby, session, playerId, answer, sessionManager, io }) {
  if (session.status !== 'in-progress') {
    return { accepted: false, correct: false, reason: 'Round is not active.' };
  }

  const gs = session.gameState;
  if (gs.answeredCorrectlyIds.has(playerId)) {
    return { accepted: false, correct: true, alreadySolved: true };
  }

  const q = getCurrentQuestion(session);
  if (!q) {
    return { accepted: false, correct: false, reason: 'No active question.' };
  }

  if (!isAnswerMatch(answer, q.answer)) {
    return {
      accepted: true,
      correct: false,
      suggestions: getSpellingSuggestions(answer),
    };
  }

  gs.answeredCorrectlyIds.add(playerId);

  const isFirst = gs.roundWinners.length === 0;
  const basePoints = q.points || 10;
  const speedBonus = isFirst ? 5 : 0;
  const pointsEarned = basePoints + speedBonus;

  sessionManager.awardPoints(session, playerId, pointsEarned);

  const player = lobby.players.find((p) => p.id === playerId);
  const winnerEntry = {
    playerId,
    playerName: player ? player.name : 'Player',
    points: pointsEarned,
    isFirst,
  };
  gs.roundWinners.push(winnerEntry);

  io.to(lobby.roomCode).emit('player-answered-correct', {
    winner: winnerEntry,
    scores: { ...session.scores },
    teams: session.teams,
  });

  // End round early if all active players solved it
  if (gs.answeredCorrectlyIds.size >= lobby.players.length && session._ctx) {
    endRound(session._ctx);
  }

  return { accepted: true, correct: true, pointsEarned };
}

module.exports = {
  initGameState,
  getPublicState,
  start,
  handleAnswer,
  isAnswerMatch,
  selectQuestions,
  getSpellingSuggestions,
};
