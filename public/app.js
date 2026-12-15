const RENDER_BACKEND_URL = 'https://guess-the-emoji-a2ll.onrender.com';
const isLocalOrRender =
  window.location.hostname === 'localhost' ||
  window.location.hostname === '127.0.0.1' ||
  window.location.hostname.endsWith('.onrender.com');
const API_BASE = isLocalOrRender ? '' : RENDER_BACKEND_URL;

const socket = io(API_BASE || undefined);

const state = {
  myId: null,
  lobby: null,
  session: null,
  roundDuration: 20,
  solvedThisRound: false,
};

const els = {
  views: {
    home: document.getElementById('view-home'),
    lobby: document.getElementById('view-lobby'),
    game: document.getElementById('view-game'),
    gameover: document.getElementById('view-gameover'),
  },
  topbarRoom: document.getElementById('topbar-room'),
  topbarRoomCode: document.getElementById('topbar-room-code'),
  copyRoomBtn: document.getElementById('copy-room-btn'),
  btnLeaveLobby: document.getElementById('btn-leave-lobby'),
  toastContainer: document.getElementById('toast-container'),

  createForm: document.getElementById('create-lobby-form'),
  createName: document.getElementById('create-name'),
  joinForm: document.getElementById('join-lobby-form'),
  joinCode: document.getElementById('join-code'),
  joinName: document.getElementById('join-name'),

  playerCount: document.getElementById('player-count'),
  playerList: document.getElementById('player-list'),
  readyBtn: document.getElementById('ready-btn'),
  hostOnlyNote: document.getElementById('host-only-note'),
  settingCategory: document.getElementById('setting-category'),
  settingCount: document.getElementById('setting-count'),
  settingDuration: document.getElementById('setting-duration'),
  settingTeams: document.getElementById('setting-teams'),
  startGameBtn: document.getElementById('start-game-btn'),
  waitingHostMsg: document.getElementById('waiting-host-msg'),

  hudRound: document.getElementById('hud-round'),
  hudTimer: document.getElementById('hud-timer'),
  timerBarFill: document.getElementById('timer-bar-fill'),
  hudMyTeam: document.getElementById('hud-my-team'),
  btnIngameBackLobby: document.getElementById('btn-ingame-back-lobby'),
  clueCategory: document.getElementById('clue-category'),
  clueIndustry: document.getElementById('clue-industry'),
  cluePoints: document.getElementById('clue-points'),
  clueEmoji: document.getElementById('clue-emoji'),
  answerForm: document.getElementById('answer-form'),
  answerInput: document.getElementById('answer-input'),
  answerSubmitBtn: document.getElementById('answer-submit-btn'),
  answerFeedback: document.getElementById('answer-feedback'),
  spellingSuggestions: document.getElementById('spelling-suggestions'),
  roundSolvers: document.getElementById('round-solvers'),
  roundOverlay: document.getElementById('round-overlay'),
  revealAnswer: document.getElementById('reveal-answer'),
  revealWinners: document.getElementById('reveal-winners'),
  teamScores: document.getElementById('team-scores'),
  scoreBlue: document.getElementById('score-blue'),
  scoreRed: document.getElementById('score-red'),
  livePlayerScores: document.getElementById('live-player-scores'),

  winnerTitle: document.getElementById('winner-title'),
  winnerSubtitle: document.getElementById('winner-subtitle'),
  finalTeams: document.getElementById('final-teams'),
  finalLeaderboard: document.getElementById('final-leaderboard'),
  hostPostgameActions: document.getElementById('host-postgame-actions'),
  guestPostgameMsg: document.getElementById('guest-postgame-msg'),
  btnNewGame: document.getElementById('btn-new-game'),
  btnRematch: document.getElementById('btn-rematch'),
  btnBackLobby: document.getElementById('btn-back-lobby'),
};

function showView(name) {
  Object.entries(els.views).forEach(([key, el]) => {
    el.classList.toggle('active', key === name);
  });
}

function showToast(message, isError = false) {
  const div = document.createElement('div');
  div.className = `toast${isError ? ' error' : ''}`;
  div.textContent = message;
  els.toastContainer.appendChild(div);
  setTimeout(() => div.remove(), 3500);
}

function isHost() {
  return Boolean(state.lobby && state.myId && state.lobby.hostId === state.myId);
}

function getTeamForPlayer(teams, playerId) {
  if (!teams) return null;
  if (teams.blue && teams.blue.playerIds.includes(playerId)) return 'blue';
  if (teams.red && teams.red.playerIds.includes(playerId)) return 'red';
  return null;
}

async function loadCategories() {
  try {
    const res = await fetch(`${API_BASE}/api/categories`);
    const data = await res.json();
    for (const cat of data.categories || []) {
      const opt = document.createElement('option');
      opt.value = cat.id;
      opt.textContent = `${cat.name} (${cat.count})`;
      els.settingCategory.appendChild(opt);
    }
  } catch {
    // Fallback already has "All Categories"
  }
}

function renderLobby() {
  const lobby = state.lobby;
  if (!lobby) return;

  els.topbarRoom.classList.remove('hidden');
  els.topbarRoomCode.textContent = lobby.roomCode;
  els.playerCount.textContent = lobby.players.length;

  els.playerList.innerHTML = '';
  for (const p of lobby.players) {
    const li = document.createElement('li');
    li.className = 'player-item';

    const nameSpan = document.createElement('span');
    nameSpan.textContent = p.id === state.myId ? `${p.name} (You)` : p.name;

    const tags = document.createElement('div');
    tags.className = 'player-tags';

    if (p.isHost) {
      const hostBadge = document.createElement('span');
      hostBadge.className = 'badge';
      hostBadge.textContent = 'Host';
      tags.appendChild(hostBadge);
    }

    const readyBadge = document.createElement('span');
    readyBadge.className = `badge ${p.isReady ? 'badge-accent' : 'badge-muted'}`;
    readyBadge.textContent = p.isReady ? 'Ready' : 'Waiting';
    tags.appendChild(readyBadge);

    li.appendChild(nameSpan);
    li.appendChild(tags);
    els.playerList.appendChild(li);

    if (p.id === state.myId) {
      els.readyBtn.textContent = p.isReady ? 'Unready' : 'Ready';
    }
  }

  const host = isHost();
  els.settingCategory.value = lobby.settings.category;
  els.settingCount.value = lobby.settings.questionCount;
  els.settingDuration.value = lobby.settings.roundDuration;
  els.settingTeams.checked = lobby.settings.teamMode;

  els.settingCategory.disabled = !host;
  els.settingCount.disabled = !host;
  els.settingDuration.disabled = !host;
  els.settingTeams.disabled = !host;

  els.hostOnlyNote.classList.toggle('hidden', host);
  els.startGameBtn.classList.toggle('hidden', !host);
  els.waitingHostMsg.classList.toggle('hidden', host);
  els.btnIngameBackLobby.classList.toggle('hidden', !host);
}

function renderScoreboard(scores, teams) {
  if (!state.lobby) return;

  if (teams) {
    els.teamScores.classList.remove('hidden');
    els.scoreBlue.textContent = teams.blue.score;
    els.scoreRed.textContent = teams.red.score;
  } else {
    els.teamScores.classList.add('hidden');
  }

  const sorted = [...state.lobby.players]
    .map((p) => ({
      ...p,
      score: (scores && scores[p.id]) || 0,
      teamId: getTeamForPlayer(teams, p.id),
    }))
    .sort((a, b) => b.score - a.score);

  els.livePlayerScores.innerHTML = '';
  for (const p of sorted) {
    const li = document.createElement('li');
    li.className = 'score-item';

    const left = document.createElement('span');
    if (p.teamId === 'blue') left.className = 'dot-blue';
    if (p.teamId === 'red') left.className = 'dot-red';
    left.textContent = p.id === state.myId ? `${p.name} (You)` : p.name;

    const right = document.createElement('strong');
    right.textContent = `${p.score}`;

    li.appendChild(left);
    li.appendChild(right);
    els.livePlayerScores.appendChild(li);
  }

  const myTeam = getTeamForPlayer(teams, state.myId);
  if (myTeam) {
    els.hudMyTeam.classList.remove('hidden', 'team-blue', 'team-red');
    els.hudMyTeam.classList.add(myTeam === 'blue' ? 'team-blue' : 'team-red');
    els.hudMyTeam.textContent = myTeam === 'blue' ? 'Team Blue' : 'Team Red';
  } else {
    els.hudMyTeam.classList.add('hidden');
  }
}

function updateTimerUI(timeRemaining) {
  const total = state.roundDuration || 20;
  const pct = Math.max(0, Math.min(100, (timeRemaining / total) * 100));
  els.hudTimer.textContent = `${timeRemaining}s`;
  els.timerBarFill.style.width = `${pct}%`;
}

function renderEmojiWithFlags(container, emojiStr) {
  container.innerHTML = '';
  const flagPairRegex = /([\u{1F1E6}-\u{1F1FF}]{2})/gu;
  const parts = String(emojiStr || '').split(flagPairRegex);

  for (const part of parts) {
    if (!part) continue;
    const cps = Array.from(part).map((c) => c.codePointAt(0));
    if (cps.length === 2 && cps.every((cp) => cp >= 0x1f1e6 && cp <= 0x1f1ff)) {
      const img = document.createElement('img');
      img.className = 'emoji-flag';
      img.alt = part;
      img.draggable = false;
      img.src = `https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg/${cps[0].toString(16)}-${cps[1].toString(16)}.svg`;
      img.onerror = () => img.replaceWith(document.createTextNode(part));
      container.appendChild(img);
    } else {
      container.appendChild(document.createTextNode(part));
    }
  }
}

function renderRoundStart({ roundNumber, totalRounds, timeRemaining, question }) {
  showView('game');
  state.solvedThisRound = false;
  els.roundOverlay.classList.add('hidden');
  els.hudRound.textContent = `${roundNumber} / ${totalRounds}`;
  updateTimerUI(timeRemaining);

  els.clueCategory.textContent = question.category;
  if (question.industry) {
    els.clueIndustry.textContent = question.industry;
    els.clueIndustry.classList.remove('hidden');
  } else {
    els.clueIndustry.classList.add('hidden');
  }
  els.cluePoints.textContent = `+${question.points} pts`;
  els.btnIngameBackLobby.classList.toggle('hidden', !isHost());
  renderEmojiWithFlags(els.clueEmoji, question.emoji);

  els.answerInput.value = '';
  els.answerInput.disabled = false;
  els.answerSubmitBtn.disabled = false;
  els.answerFeedback.textContent = '';
  els.answerFeedback.className = 'answer-feedback';
  els.spellingSuggestions.innerHTML = '';
  els.spellingSuggestions.classList.add('hidden');
  els.roundSolvers.innerHTML = '';
  els.answerInput.focus();
}

function renderGameOver(leaderboard) {
  showView('gameover');
  const { players, teams, winner } = leaderboard;

  els.winnerTitle.textContent = winner ? winner.name : 'Game Over!';
  els.winnerSubtitle.textContent =
    winner && winner.score !== undefined ? `Winning Score: ${winner.score} pts` : 'Final Standings';

  if (teams && teams.length) {
    els.finalTeams.classList.remove('hidden');
    els.finalTeams.innerHTML = teams
      .map(
        (t) => `
      <div class="team-box team-${t.id}">
        <span>${t.name}</span>
        <strong>${t.score}</strong>
      </div>`
      )
      .join('');
  } else {
    els.finalTeams.classList.add('hidden');
  }

  els.finalLeaderboard.innerHTML = '';
  players.forEach((p, idx) => {
    const li = document.createElement('li');
    li.className = 'leaderboard-item';

    const left = document.createElement('span');
    if (p.teamId === 'blue') left.className = 'dot-blue';
    if (p.teamId === 'red') left.className = 'dot-red';
    left.textContent = `#${idx + 1} ${p.name}`;

    const right = document.createElement('strong');
    right.textContent = `${p.score} pts`;

    li.appendChild(left);
    li.appendChild(right);
    els.finalLeaderboard.appendChild(li);
  });

  const host = isHost();
  els.hostPostgameActions.classList.toggle('hidden', !host);
  els.guestPostgameMsg.classList.toggle('hidden', host);
}

// Event Listeners
els.createForm.addEventListener('submit', (e) => {
  e.preventDefault();
  socket.emit('create-lobby', { playerName: els.createName.value }, (res) => {
    if (!res.ok) return showToast(res.error, true);
    state.lobby = res.lobby;
    renderLobby();
    showView('lobby');
  });
});

els.joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  socket.emit(
    'join-lobby',
    { roomCode: els.joinCode.value.toUpperCase(), playerName: els.joinName.value },
    (res) => {
      if (!res.ok) return showToast(res.error, true);
      state.lobby = res.lobby;
      renderLobby();
      showView('lobby');
    }
  );
});

els.copyRoomBtn.addEventListener('click', async () => {
  if (!state.lobby) return;
  try {
    await navigator.clipboard.writeText(state.lobby.roomCode);
    showToast(`Copied room code ${state.lobby.roomCode}`);
  } catch {
    showToast(`Room code: ${state.lobby.roomCode}`);
  }
});

els.readyBtn.addEventListener('click', () => {
  socket.emit('toggle-ready');
});

function pushHostSettings() {
  if (!isHost()) return;
  socket.emit('update-settings', {
    category: els.settingCategory.value,
    questionCount: Number(els.settingCount.value),
    roundDuration: Number(els.settingDuration.value),
    teamMode: els.settingTeams.checked,
  });
}

els.settingCategory.addEventListener('change', pushHostSettings);
els.settingCount.addEventListener('change', pushHostSettings);
els.settingDuration.addEventListener('change', pushHostSettings);
els.settingTeams.addEventListener('change', pushHostSettings);

els.startGameBtn.addEventListener('click', () => {
  socket.emit('start-game', {}, (res) => {
    if (res && !res.ok) showToast(res.error, true);
  });
});

function renderSuggestions(suggestions) {
  els.spellingSuggestions.innerHTML = '';
  if (!suggestions || suggestions.length === 0) {
    els.spellingSuggestions.classList.add('hidden');
    return;
  }

  const label = document.createElement('span');
  label.className = 'spelling-label';
  label.textContent = 'Did you mean:';
  els.spellingSuggestions.appendChild(label);

  for (const word of suggestions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'suggestion-chip';
    btn.textContent = word;
    btn.addEventListener('click', () => {
      els.answerInput.value = word;
      els.answerForm.requestSubmit();
    });
    els.spellingSuggestions.appendChild(btn);
  }
  els.spellingSuggestions.classList.remove('hidden');
}

els.answerForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (state.solvedThisRound) return;
  const answer = els.answerInput.value.trim();
  if (!answer) return;

  socket.emit('submit-answer', { answer }, (res) => {
    if (!res || !res.ok) {
      return showToast((res && res.error) || 'Could not submit answer.', true);
    }
    if (res.correct) {
      state.solvedThisRound = true;
      els.answerInput.disabled = true;
      els.answerSubmitBtn.disabled = true;
      els.answerFeedback.textContent = `Correct! +${res.pointsEarned} pts`;
      els.answerFeedback.className = 'answer-feedback feedback-ok';
      renderSuggestions([]);
    } else {
      els.answerFeedback.textContent = 'Not quite! Try again.';
      els.answerFeedback.className = 'answer-feedback feedback-bad';
      renderSuggestions(res.suggestions);
      els.answerInput.select();
    }
  });
});

els.btnNewGame.addEventListener('click', () => socket.emit('new-game'));
els.btnRematch.addEventListener('click', () => socket.emit('rematch'));
els.btnBackLobby.addEventListener('click', () => socket.emit('back-to-lobby'));
els.btnIngameBackLobby.addEventListener('click', () => socket.emit('back-to-lobby'));

els.btnLeaveLobby.addEventListener('click', () => {
  socket.emit('leave-lobby', {}, () => {
    state.lobby = null;
    state.session = null;
    els.topbarRoom.classList.add('hidden');
    showView('home');
  });
});

// Socket Listeners
socket.on('connect', () => {
  state.myId = socket.id;
});

socket.on('lobby-updated', (lobby) => {
  state.lobby = lobby;
  renderLobby();
});

socket.on('player-joined', ({ player }) => {
  if (player && player.id !== state.myId) {
    showToast(`${player.name} joined the lobby.`);
  }
});

socket.on('player-left', ({ player }) => {
  if (player) {
    showToast(`${player.name} left the lobby.`);
  }
});

socket.on('session-updated', (session) => {
  state.session = session;
  if (!session) return;
  if (session.game && session.game.roundDuration) {
    state.roundDuration = session.game.roundDuration;
  }
  renderScoreboard(session.scores, session.teams);
});

socket.on('round-started', (payload) => {
  renderRoundStart(payload);
});

socket.on('timer-tick', ({ timeRemaining }) => {
  updateTimerUI(timeRemaining);
});

socket.on('player-answered-correct', ({ winner, scores, teams }) => {
  renderScoreboard(scores, teams);
  const chip = document.createElement('span');
  chip.className = 'badge badge-accent';
  chip.textContent = `${winner.playerName} +${winner.points}`;
  els.roundSolvers.appendChild(chip);
});

socket.on('round-ended', ({ correctAnswer, winners, scores, teams }) => {
  renderScoreboard(scores, teams);
  els.answerInput.disabled = true;
  els.answerSubmitBtn.disabled = true;
  renderSuggestions([]);
  els.revealAnswer.textContent = correctAnswer;
  els.revealWinners.innerHTML =
    winners && winners.length
      ? winners
          .map((w) => `<span class="badge badge-accent">${w.playerName} (+${w.points})</span>`)
          .join('')
      : '<span class="badge badge-muted">No one guessed it in time!</span>';
  els.roundOverlay.classList.remove('hidden');
});

socket.on('game-ended', ({ leaderboard }) => {
  renderGameOver(leaderboard);
});

socket.on('returned-to-lobby', ({ lobby }) => {
  state.lobby = lobby;
  state.session = null;
  renderLobby();
  showView('lobby');
});

socket.on('error-message', ({ message }) => {
  showToast(message, true);
});

loadCategories();
