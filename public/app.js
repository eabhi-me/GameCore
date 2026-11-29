const SESSION_KEY = 'majority_match_session';
const NAME_KEY = 'majority_match_name';

const el = (id) => document.getElementById(id);

const ui = {
  topbarMeta: el('topbar-meta'),
  connectionPill: el('connection-pill'),
  connectionLabel: el('connection-label'),
  roomPill: el('room-pill'),
  connectionBanner: el('connection-banner'),
  connectionBannerText: el('connection-banner-text'),
  retrySyncBtn: el('retry-sync-btn'),
  toastBanner: el('toast-banner'),

  landingView: el('landing-view'),
  landingError: el('landing-error'),
  inviteNotice: el('invite-notice'),
  inviteCodePreview: el('invite-code-preview'),
  displayName: el('display-name'),
  roomCodeInput: el('room-code-input'),
  joinRoomBtn: el('join-room-btn'),
  createRoomBtn: el('create-room-btn'),

  roomView: el('room-view'),
  phaseBadge: el('phase-badge'),
  stopGameBtn: el('stop-game-btn'),
  leaveRoomBtn: el('leave-room-btn'),
  nextActionText: el('next-action-text'),
  roomError: el('room-error'),

  lobbySection: el('lobby-section'),
  lobbyRoomCode: el('lobby-room-code'),
  inviteLinkInput: el('invite-link-input'),
  copyInviteBtn: el('copy-invite-btn'),
  gameSelectorHint: el('game-selector-hint'),
  gameCatalogGrid: el('game-catalog-grid'),
  selectedGameSummary: el('selected-game-summary'),
  roundOptionsBox: el('round-options-box'),
  roundsSelect: el('rounds-select'),
  movieVibeBox: el('movie-vibe-box'),
  movieVibeSelect: el('movie-vibe-select'),
  customQuestionsBox: el('custom-questions-box'),
  customQuestionCount: el('custom-question-count'),
  questionSourceBadge: el('question-source-badge'),
  customHostControls: el('custom-host-controls'),
  allowCustomCheckbox: el('allow-custom-checkbox'),
  questionSourceSelect: el('question-source-select'),
  customGuestStatus: el('custom-guest-status'),
  customQuestionForm: el('custom-question-form'),
  customQuestionFields: el('custom-question-fields'),
  submitCustomQuestionBtn: el('submit-custom-question-btn'),
  customQuestionsList: el('custom-questions-list'),
  retentionBadge: el('retention-badge'),
  preserveRoomLabel: el('preserve-room-label'),
  preserveRoomCheckbox: el('preserve-room-checkbox'),
  preserveRoomHint: el('preserve-room-hint'),
  lobbyPlayerCount: el('lobby-player-count'),
  lobbyReadySummary: el('lobby-ready-summary'),
  lobbyPlayerList: el('lobby-player-list'),
  readyToggleBtn: el('ready-toggle-btn'),
  startGameBtn: el('start-game-btn'),
  startHint: el('start-hint'),

  votingSection: el('voting-section'),
  votingRoundLabel: el('voting-round-label'),
  votingTimerLabel: el('voting-timer-label'),
  votingTimerBar: el('voting-timer-bar'),
  questionPrompt: el('question-prompt'),
  choiceABtn: el('choice-a-btn'),
  choiceBBtn: el('choice-b-btn'),
  choiceAText: el('choice-a-text'),
  choiceBText: el('choice-b-text'),
  voteProgressText: el('vote-progress-text'),
  votingPlayerList: el('voting-player-list'),

  revealSection: el('reveal-section'),
  revealOutcomeBanner: el('reveal-outcome-banner'),
  revealOutcomeTitle: el('reveal-outcome-title'),
  revealOutcomeSubtitle: el('reveal-outcome-subtitle'),
  revealQuestionText: el('reveal-question-text'),
  resultRowA: el('result-row-a'),
  resultRowB: el('result-row-b'),
  resultALabel: el('result-a-label'),
  resultBLabel: el('result-b-label'),
  resultACount: el('result-a-count'),
  resultBCount: el('result-b-count'),
  resultABar: el('result-a-bar'),
  resultBBar: el('result-b-bar'),
  resultAVoters: el('result-a-voters'),
  resultBVoters: el('result-b-voters'),
  resultNoVoteRow: el('result-no-vote-row'),
  revealStandingsList: el('reveal-standings-list'),
  nextRoundBtn: el('next-round-btn'),
  revealWaitHint: el('reveal-wait-hint'),

  customGameSection: el('custom-game-section'),

  chatSection: el('chat-section'),
  chatMessages: el('chat-messages'),
  chatForm: el('chat-form'),
  chatInput: el('chat-input'),
  chatSendBtn: el('chat-send-btn'),

  finishedSection: el('finished-section'),
  winnerHeadline: el('winner-headline'),
  winnerSubtext: el('winner-subtext'),
  scoreboardList: el('scoreboard-list'),
  finishedExtraBox: el('finished-extra-box'),
  playAgainBtn: el('play-again-btn'),
  finishedWaitHint: el('finished-wait-hint'),

  hostLeaveModal: el('host-leave-modal'),
  hostLeaveDesc: el('host-leave-desc'),
  modalDeleteRoomBtn: el('modal-delete-room-btn'),
  modalKeepRoomBtn: el('modal-keep-room-btn'),
  modalCancelLeaveBtn: el('modal-cancel-leave-btn'),

  brandMarkBtn: el('brand-mark-btn'),
  secretAdminTrigger: el('secret-admin-trigger'),
  adminModal: el('admin-modal'),
  adminCloseBtn: el('admin-close-btn'),
  adminError: el('admin-error'),
  adminLoginForm: el('admin-login-form'),
  adminUsername: el('admin-username'),
  adminPassword: el('admin-password'),
  adminLoginBtn: el('admin-login-btn'),
  adminPanelView: el('admin-panel-view'),
  adminUserLabel: el('admin-user-label'),
  adminLogoutBtn: el('admin-logout-btn'),
  adminFilterSelect: el('admin-filter-select'),
  adminRefreshBtn: el('admin-refresh-btn'),
  adminQuestionsList: el('admin-questions-list'),
};

let session = null;
let roomState = null;
let eventSource = null;
let pollTimer = null;
let countdownTimer = null;
let clockOffsetMs = 0;
let roundTotalMs = 25_000;
let connectionLost = false;
let syncMode = 'sse';
let toastTimer = null;
let copyResetTimer = null;

// Local UI drafts so live SSE updates don't wipe user input
let secretHidden = false;
let dialDraft = 50;
let clueDraft = '';
let textDraft = '';
let lastPhaseKey = '';
let renderedCustomFormGame = '';
let adminToken = '';
let adminEditingId = null;

function createEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showToast(message) {
  clearTimeout(toastTimer);
  ui.toastBanner.textContent = message;
  ui.toastBanner.classList.remove('hidden');
  toastTimer = setTimeout(() => {
    ui.toastBanner.classList.add('hidden');
  }, 3500);
}

function showLandingError(msg) {
  if (!msg) {
    ui.landingError.classList.add('hidden');
    ui.landingError.textContent = '';
    return;
  }
  ui.landingError.textContent = msg;
  ui.landingError.classList.remove('hidden');
}

function showRoomError(msg) {
  if (!msg) {
    ui.roomError.classList.add('hidden');
    ui.roomError.textContent = '';
    return;
  }
  ui.roomError.textContent = msg;
  ui.roomError.classList.remove('hidden');
}

function setConnectionStatus(lost, reason) {
  connectionLost = lost;
  if (lost) {
    ui.connectionPill.classList.add('conn-lost');
    ui.connectionLabel.textContent = 'Reconnecting...';
    if (session) {
      ui.connectionBannerText.textContent = reason || 'Trying to reconnect to your room...';
      ui.connectionBanner.classList.remove('hidden');
    }
  } else {
    ui.connectionPill.classList.remove('conn-lost');
    ui.connectionLabel.textContent = 'Live';
    ui.connectionBanner.classList.add('hidden');
  }
}

function saveSession(nextSession) {
  session = nextSession;
  if (nextSession) {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
  } else {
    sessionStorage.removeItem(SESSION_KEY);
  }
}

function loadSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.roomCode && parsed?.playerId && parsed?.playerToken) {
      return parsed;
    }
  } catch {
    // Ignore malformed stored session.
  }
  return null;
}

async function apiRequest(url, method = 'GET', body = null) {
  const opts = { method, headers: { Accept: 'application/json' } };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status})`);
    err.code = data?.error?.code || 'REQUEST_FAILED';
    err.status = res.status;
    throw err;
  }
  return data;
}

function getInviteUrl(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  return url.toString();
}

function syncUrlRoomParam(code) {
  const url = new URL(window.location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  window.history.replaceState({}, '', url.toString());
}

function updateState(state) {
  if (!state) return;
  if (typeof state.now === 'number') {
    clockOffsetMs = state.now - Date.now();
  }
  const phaseKey = `${state.gameType}:${state.phase}:${state.round}`;
  if (phaseKey !== lastPhaseKey) {
    lastPhaseKey = phaseKey;
    clueDraft = '';
    textDraft = '';
    dialDraft = 50;
    secretHidden = false;
  }
  if (state.roundEndsAt && (!roomState || roomState.roundEndsAt !== state.roundEndsAt)) {
    const remaining = state.roundEndsAt - (Date.now() + clockOffsetMs);
    if (remaining > 1000) roundTotalMs = Math.max(remaining, 1000);
  }
  roomState = state;
  setConnectionStatus(false);
  showRoomError('');
  render();
}

function disconnectStreams() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  clearTimeout(pollTimer);
  pollTimer = null;
  clearInterval(countdownTimer);
  countdownTimer = null;
}

function schedulePoll(delayMs) {
  clearTimeout(pollTimer);
  if (!session) return;
  pollTimer = setTimeout(async () => {
    await fetchLatestState();
    const nextDelay = connectionLost ? 1500 : syncMode === 'poll' ? 1200 : 4000;
    schedulePoll(nextDelay);
  }, delayMs);
}

async function fetchLatestState() {
  if (!session) return;
  try {
    const params = new URLSearchParams({
      playerId: session.playerId,
      playerToken: session.playerToken,
    });
    const data = await apiRequest(`/api/rooms/${encodeURIComponent(session.roomCode)}/state?${params}`);
    if (data?.syncMode) syncMode = data.syncMode;
    if (data?.state) {
      if (!roomState || data.state.version > roomState.version) {
        updateState(data.state);
      } else {
        setConnectionStatus(false);
      }
    }
  } catch (err) {
    if (err.code === 'KICKED') {
      handleExpiredSession(err.message);
      return;
    }
    if (err.status === 404 || err.status === 401) {
      handleExpiredSession('Your room session ended or could not be found.');
      return;
    }
    setConnectionStatus(true, 'Connection lost — retrying automatically...');
  }
}

function connectEvents() {
  if (!session) return;
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  if (syncMode === 'poll') {
    schedulePoll(1200);
    return;
  }
  const params = new URLSearchParams({
    playerId: session.playerId,
    playerToken: session.playerToken,
  });
  const url = `/api/rooms/${encodeURIComponent(session.roomCode)}/events?${params}`;
  const es = new EventSource(url);
  eventSource = es;

  es.addEventListener('state', (evt) => {
    try {
      const parsed = JSON.parse(evt.data);
      if (!roomState || parsed.version > roomState.version) {
        updateState(parsed);
      } else {
        setConnectionStatus(false);
      }
    } catch {
      // Ignore malformed payload.
    }
  });

  es.addEventListener('kicked', (evt) => {
    try {
      const parsed = JSON.parse(evt.data);
      handleExpiredSession(parsed?.message || 'You were removed from the room by the host.');
    } catch {
      handleExpiredSession('You were removed from the room by the host.');
    }
  });

  es.addEventListener('closed', (evt) => {
    try {
      const parsed = JSON.parse(evt.data);
      handleExpiredSession(parsed?.message || 'This room was closed and deleted by the host.');
    } catch {
      handleExpiredSession('This room was closed and deleted by the host.');
    }
  });

  es.onopen = () => {
    if (connectionLost) {
      setConnectionStatus(false);
      showToast('Reconnected to room!');
    }
    fetchLatestState();
  };

  es.onerror = () => {
    if (!session) return;
    setConnectionStatus(true, 'Live sync interrupted — reconnecting...');
    schedulePoll(1500);
  };

  schedulePoll(4000);
}

function handleExpiredSession(message) {
  ui.hostLeaveModal.classList.add('hidden');
  disconnectStreams();
  saveSession(null);
  roomState = null;
  setConnectionStatus(false);
  syncUrlRoomParam(null);
  render();
  if (message) showLandingError(message);
}

function describePhaseAndAction(state) {
  const host = state.players.find((p) => p.id === state.hostId);
  const hostName = host ? host.name : 'Host';
  const gameName = state.gameMeta?.name || 'Majority Match';

  if (state.phase === 'lobby') {
    let action = '';
    if (!state.you.ready) {
      action = 'Next: Tap "Ready Up" when you are ready to play.';
    } else if (!state.canStart.ok) {
      action = `Next: ${state.canStart.reason}.`;
    } else if (state.you.isHost) {
      action = `Next: Everyone is ready — tap "Start Game" to play ${gameName}!`;
    } else {
      action = `Next: Everyone is ready — waiting for ${hostName} to start ${gameName}.`;
    }
    return { badge: `Lobby · ${gameName}`, action };
  }

  if (state.phase === 'finished') {
    return {
      badge: `${gameName} · Final Scoreboard`,
      action: state.you.isHost
        ? 'Next: Tap "Return to Lobby" to pick another game or play again.'
        : `Next: Waiting for ${hostName} to return everyone to the lobby.`,
    };
  }

  if (state.gameType === 'mafia') {
    if (state.phase === 'role_reveal') {
      return {
        badge: `Mafia · Secret Roles`,
        action: state.you.isHost
          ? 'Next: Once everyone checks their role, tap "Begin Night 1".'
          : `Next: Check your secret role — waiting for ${hostName} to start Night 1.`,
      };
    }
    if (state.phase === 'night') {
      const role = state.game?.yourRole;
      let action = 'Next: Night falls — wait quietly for dawn.';
      if (!state.you.alive) action = 'You were eliminated — watch silently until game end.';
      else if (role === 'mafia') {
        action = state.game?.hasActedNight
          ? 'Target locked in! Waiting for dawn...'
          : 'Next: Choose one player to eliminate tonight.';
      } else if (role === 'detective') {
        action = state.game?.hasActedNight
          ? 'Inspection complete! Waiting for dawn...'
          : 'Next: Pick one player to secretly inspect.';
      }
      return { badge: `Mafia · Night ${state.round}`, action };
    }
    if (state.phase === 'day_discuss') {
      return {
        badge: `Mafia · Day ${state.round} Discussion`,
        action: state.you.isHost
          ? 'Next: Discuss in chat, then tap "Open Elimination Vote".'
          : `Next: Discuss who seems suspicious — ${hostName} will open the vote.`,
      };
    }
    if (state.phase === 'day_vote') {
      return {
        badge: `Mafia · Day ${state.round} Vote`,
        action: !state.you.alive
          ? 'Eliminated players cannot vote — waiting for survivors.'
          : state.you.hasVoted
            ? 'Vote locked in! Waiting for remaining survivors...'
            : 'Next: Vote who to eliminate (or Skip Vote).',
      };
    }
    if (state.phase === 'day_result') {
      return {
        badge: `Mafia · Day ${state.round} Result`,
        action: state.you.isHost
          ? `Next: Tap "Start Night ${state.round + 1}" to continue.`
          : `Next: Waiting for ${hostName} to begin Night ${state.round + 1}.`,
      };
    }
  }

  if (state.gameType === 'oddword') {
    if (state.phase === 'discuss') {
      return {
        badge: `Odd Word Out · Round ${state.round} of ${state.totalRounds}`,
        action: state.you.isHost
          ? 'Next: Share one-word clues in chat, then tap "Open Vote".'
          : `Next: Share a clue for your secret word in chat (without saying it!).`,
      };
    }
    if (state.phase === 'voting') {
      return {
        badge: `Odd Word Out · Vote (${state.round}/${state.totalRounds})`,
        action: state.you.hasVoted
          ? 'Vote locked in! Waiting for others...'
          : 'Next: Vote for the player you think got the odd word.',
      };
    }
  }

  if (state.gameType === 'wavelength') {
    if (state.phase === 'clue') {
      return {
        badge: `Wavelength · Round ${state.round} of ${state.totalRounds}`,
        action: state.game?.isPsychic
          ? 'Next: Look at your target on the spectrum and type a clue!'
          : `Next: Waiting for ${state.game?.psychicName || 'Psychic'} to give a clue.`,
      };
    }
    if (state.phase === 'voting') {
      return {
        badge: `Wavelength · Guess (${state.round}/${state.totalRounds})`,
        action: state.game?.isPsychic
          ? 'Next: Watch everyone dial in their guesses!'
          : state.you.hasVoted
            ? 'Dial locked in! Waiting for others...'
            : 'Next: Slide the dial to match the Psychic’s clue and lock it in.',
      };
    }
  }

  if (state.gameType === 'bluff') {
    if (state.phase === 'bluffing') {
      return {
        badge: `Bluff Check · Write Bluff (${state.round}/${state.totalRounds})`,
        action: state.you.hasVoted
          ? 'Bluff submitted! Waiting for others...'
          : 'Next: Write a convincing fake answer for the blank!',
      };
    }
    if (state.phase === 'voting') {
      return {
        badge: `Bluff Check · Spot the Truth (${state.round}/${state.totalRounds})`,
        action: state.you.hasVoted
          ? 'Vote locked in! Waiting for others...'
          : 'Next: Pick which answer you think is the real truth.',
      };
    }
  }

  if (state.gameType === 'mindmeld' && state.phase === 'voting') {
    return {
      badge: `Mind Meld · Round ${state.round} of ${state.totalRounds}`,
      action: state.you.hasVoted
        ? 'Answer locked in! Waiting for others...'
        : 'Next: Type one word/answer you think another player will also pick!',
    };
  }

  if (state.gameType === 'factfiction' && state.phase === 'voting') {
    return {
      badge: `Fact or Fiction · Round ${state.round} of ${state.totalRounds}`,
      action: state.you.hasVoted
        ? 'Answer locked in! Waiting for others...'
        : 'Next: Decide whether the statement is True or False!',
    };
  }

  if (state.phase === 'voting') {
    const remainingVoters = state.players.filter((p) => !p.hasVoted).length;
    const action = state.you.hasVoted
      ? `Locked in! Waiting for ${remainingVoters} more player${remainingVoters === 1 ? '' : 's'} (or timer).`
      : state.gameType === 'movie'
        ? 'Next: Pick the movie matching the clues!'
        : state.gameType === 'mostlikely'
          ? 'Next: Vote for the player who fits the prompt best.'
          : 'Next: Pick the choice you think most people in the room will choose.';
    return {
      badge: `${gameName} · Round ${state.round} of ${state.totalRounds}`,
      action,
    };
  }

  if (state.phase === 'reveal') {
    const isLast = state.round >= state.totalRounds;
    const action = state.you.isHost
      ? isLast
        ? 'Next: Tap "See Final Scoreboard" when everyone has seen the results.'
        : `Next: Tap "Start Round ${state.round + 1}" when everyone is ready.`
      : `Next: Waiting for ${hostName} to ${isLast ? 'open the final scoreboard' : 'start the next round'}.`;
    return {
      badge: `${gameName} · Results (${state.round}/${state.totalRounds})`,
      action,
    };
  }

  return { badge: gameName, action: 'Follow the prompt below.' };
}

function buildPlayerItem(player, options = {}) {
  const li = createEl('li', 'player-item');
  const left = createEl('div', 'player-identity');
  left.appendChild(createEl('span', 'player-name', player.name));

  if (player.isHost) left.appendChild(createEl('span', 'badge badge-host', 'Host'));
  if (player.id === roomState.you.id) left.appendChild(createEl('span', 'badge badge-you', 'You'));
  if (player.connected === false) {
    left.appendChild(createEl('span', 'badge badge-offline', 'Offline'));
  }
  if (options.showAlive && player.alive === false) {
    left.appendChild(createEl('span', 'badge badge-dead', 'Eliminated'));
  }

  const right = createEl('div', 'player-identity');
  if (options.mode === 'lobby') {
    right.appendChild(
      createEl(
        'span',
        `badge ${player.ready ? 'badge-ready' : 'badge-wait'}`,
        player.ready ? 'Ready' : 'Not Ready',
      ),
    );
    if (roomState.you.isHost && !player.isHost) {
      const hostBtn = createEl('button', 'btn btn-host-ghost btn-xs', 'Make Host');
      hostBtn.type = 'button';
      hostBtn.setAttribute('aria-label', `Make ${player.name} host`);
      hostBtn.addEventListener('click', () => {
        performRoomAction('host', { targetId: player.id });
      });
      const kickBtn = createEl('button', 'btn btn-danger-ghost btn-xs', 'Kick');
      kickBtn.type = 'button';
      kickBtn.setAttribute('aria-label', `Kick ${player.name}`);
      kickBtn.addEventListener('click', () => {
        performRoomAction('kick', { targetId: player.id });
      });
      right.append(hostBtn, kickBtn);
    }
  } else if (options.mode === 'standings') {
    if (options.awarded > 0) {
      right.appendChild(createEl('span', 'badge badge-plus', `+${options.awarded}`));
    }
    right.appendChild(
      createEl('span', 'badge badge-points', `${player.score} pt${player.score === 1 ? '' : 's'}`),
    );
  } else if (options.mode === 'scoreboard') {
    if (player.isWinner) {
      right.appendChild(createEl('span', 'badge badge-host', 'Winner'));
    }
    right.appendChild(
      createEl('span', 'badge badge-points', `${player.score} pt${player.score === 1 ? '' : 's'}`),
    );
  }

  li.append(left, right);
  return li;
}

function buildTimerBlock(roundLabelText) {
  const wrap = createEl('div', 'stack-xs');
  const row = createEl('div', 'timer-row');
  row.appendChild(createEl('span', 'label-sm', roundLabelText));
  const pill = createEl('span', 'timer-pill js-timer-pill', '25s');
  row.appendChild(pill);
  const track = createEl('div', 'timer-track');
  track.setAttribute('aria-hidden', 'true');
  const fill = createEl('div', 'timer-fill js-timer-fill');
  track.appendChild(fill);
  wrap.append(row, track);
  return wrap;
}

function updateCountdown() {
  if (!roomState || !roomState.roundEndsAt) {
    clearInterval(countdownTimer);
    countdownTimer = null;
    return;
  }
  const serverNow = Date.now() + clockOffsetMs;
  const remainingMs = Math.max(0, roomState.roundEndsAt - serverNow);
  const secs = Math.ceil(remainingMs / 1000);
  const pct = Math.max(0, Math.min(100, (remainingMs / roundTotalMs) * 100));

  for (const pill of document.querySelectorAll('#voting-timer-label, .js-timer-pill')) {
    pill.textContent = `${secs}s`;
    pill.classList.toggle('timer-urgent', secs <= 5);
  }
  for (const bar of document.querySelectorAll('#voting-timer-bar, .js-timer-fill')) {
    bar.style.width = `${pct}%`;
  }
}

function startCountdownIfNeeded(state) {
  if (state.roundEndsAt) {
    updateCountdown();
    if (!countdownTimer) {
      countdownTimer = setInterval(updateCountdown, 250);
    }
  } else {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function renderLobby(state) {
  ui.lobbySection.classList.remove('hidden');
  ui.lobbyRoomCode.textContent = state.code;
  ui.inviteLinkInput.value = getInviteUrl(state.code);

  // Game selector
  ui.gameSelectorHint.textContent = state.you.isHost ? 'Host picks the game' : 'Host controls selection';
  ui.gameCatalogGrid.replaceChildren(
    ...(state.catalog || []).map((g) => {
      const btn = createEl(
        'button',
        `game-option-card ${g.id === state.gameType ? 'active' : ''}`,
      );
      btn.type = 'button';
      btn.disabled = !state.you.isHost;
      btn.dataset.gameId = g.id;
      const head = createEl('div', 'game-option-head');
      head.appendChild(createEl('span', 'game-option-title', g.name));
      head.appendChild(createEl('span', 'game-option-meta', `${g.minPlayers}+ players`));
      btn.append(head, createEl('span', 'game-option-tagline', g.tagline));
      btn.addEventListener('click', () => {
        if (state.you.isHost) {
          performRoomAction('config', { gameType: g.id });
        }
      });
      return btn;
    }),
  );

  ui.selectedGameSummary.textContent = state.gameMeta?.summary || '';

  if (state.gameMeta?.supportsRounds) {
    ui.roundOptionsBox.classList.remove('hidden');
    ui.roundsSelect.replaceChildren(
      ...(state.roundOptions || [3, 5, 7]).map((cnt) => {
        const opt = createEl('option', '', `${cnt} rounds`);
        opt.value = String(cnt);
        if (cnt === Number(state.gameOptions?.rounds || 3)) opt.selected = true;
        return opt;
      }),
    );
    ui.roundsSelect.disabled = !state.you.isHost;
  } else {
    ui.roundOptionsBox.classList.add('hidden');
  }

  if (state.gameType === 'movie') {
    ui.movieVibeBox.classList.remove('hidden');
    ui.movieVibeSelect.replaceChildren(
      ...(state.movieVibes || []).map((v) => {
        const opt = createEl('option', '', v.label);
        opt.value = v.id;
        if (v.id === (state.gameOptions?.movieVibe || 'all')) opt.selected = true;
        return opt;
      }),
    );
    ui.movieVibeSelect.disabled = !state.you.isHost;
  } else {
    ui.movieVibeBox.classList.add('hidden');
  }

  renderCustomQuestionsLobby(state);

  const preserved = Boolean(state.preserveRoom);
  ui.retentionBadge.textContent = preserved ? 'Preserved' : 'Auto-delete (24h)';
  ui.retentionBadge.className = `badge ${preserved ? 'badge-ready' : 'badge-wait'}`;
  ui.preserveRoomCheckbox.checked = preserved;
  if (state.you.isHost) {
    ui.preserveRoomLabel.classList.remove('hidden');
    ui.preserveRoomHint.textContent = preserved
      ? 'Preserved: room code stays saved even after all players leave.'
      : 'Default: room auto-deletes 24 hours after all players leave.';
  } else {
    ui.preserveRoomLabel.classList.add('hidden');
    ui.preserveRoomHint.textContent = preserved
      ? 'Host preserved this room — it will stay open after everyone leaves.'
      : 'Default: room auto-deletes 24 hours after all players leave.';
  }

  const readyCount = state.players.filter((p) => p.ready).length;
  ui.lobbyPlayerCount.textContent = String(state.players.length);
  ui.lobbyReadySummary.textContent = `${readyCount} / ${state.players.length} ready`;

  ui.lobbyPlayerList.replaceChildren(
    ...state.players.map((p) => buildPlayerItem(p, { mode: 'lobby' })),
  );

  ui.readyToggleBtn.textContent = state.you.ready ? 'Ready ✓ (Tap to cancel)' : 'Ready Up';
  ui.readyToggleBtn.className = state.you.ready
    ? 'btn btn-ready-active btn-lg'
    : 'btn btn-secondary btn-lg';

  if (state.you.isHost) {
    ui.startGameBtn.classList.remove('hidden');
    ui.startGameBtn.disabled = !state.canStart.ok;
    ui.startHint.textContent = state.canStart.ok
      ? `All players ready — tap Start Game for ${state.gameMeta?.name}!`
      : state.canStart.reason;
  } else {
    ui.startGameBtn.classList.add('hidden');
    const host = state.players.find((p) => p.id === state.hostId);
    ui.startHint.textContent = `Only ${host ? host.name : 'the host'} can start the game.`;
  }
}

function buildQuestionFields(gameType, initial = {}) {
  const wrap = createEl('div', 'stack-xs');
  const addInput = (name, placeholder, value = '') => {
    const inp = createEl('input');
    inp.type = 'text';
    inp.name = name;
    inp.placeholder = placeholder;
    inp.value = value || '';
    inp.required = true;
    wrap.appendChild(inp);
    return inp;
  };

  if (gameType === 'mostlikely') {
    addInput('prompt', 'e.g. Who is most likely to sleep through 5 alarms?', initial.prompt);
  } else if (gameType === 'majority') {
    addInput('prompt', 'Question prompt (e.g. Best weekend snack?)', initial.prompt);
    addInput('choiceA', 'Choice A', initial.choiceA);
    addInput('choiceB', 'Choice B', initial.choiceB);
  } else if (gameType === 'mindmeld') {
    addInput('prompt', 'Category prompt (e.g. Name a street food)', initial.prompt);
  } else if (gameType === 'bluff') {
    addInput('prompt', 'Trivia with ___ blank (e.g. Honey never ___.)', initial.prompt);
    addInput('answer', 'Real answer', initial.answer);
    const cat = addInput('category', 'Category (optional)', initial.category || 'Custom');
    cat.required = false;
  } else if (gameType === 'factfiction') {
    addInput('statement', 'Statement (e.g. Bananas are berries.)', initial.statement);
    const sel = createEl('select', 'select-input');
    sel.name = 'answer';
    const oTrue = createEl('option', '', 'True (Fact)');
    oTrue.value = 'true';
    const oFalse = createEl('option', '', 'False (Fiction)');
    oFalse.value = 'false';
    if (initial.answer === false) oFalse.selected = true;
    sel.append(oTrue, oFalse);
    wrap.appendChild(sel);
    const note = addInput('note', 'Short explanation (optional)', initial.note || '');
    note.required = false;
  } else if (gameType === 'oddword') {
    addInput('normal', 'Main word (e.g. Coffee)', initial.normal);
    addInput('odd', 'Odd word (e.g. Tea)', initial.odd);
    const hint = addInput('hint', 'Category hint (optional)', initial.hint || 'Custom');
    hint.required = false;
  } else if (gameType === 'wavelength') {
    addInput('left', 'Left end (0) e.g. Ice Cold', initial.left);
    addInput('right', 'Right end (100) e.g. Lava Hot', initial.right);
  }
  return wrap;
}

function readQuestionFields(container, gameType) {
  const val = (name) => container.querySelector(`[name="${name}"]`)?.value ?? '';
  if (gameType === 'mostlikely' || gameType === 'mindmeld') return { prompt: val('prompt') };
  if (gameType === 'majority') {
    return { prompt: val('prompt'), choiceA: val('choiceA'), choiceB: val('choiceB') };
  }
  if (gameType === 'bluff') {
    return { prompt: val('prompt'), answer: val('answer'), category: val('category') };
  }
  if (gameType === 'factfiction') {
    return { statement: val('statement'), answer: val('answer') === 'true', note: val('note') };
  }
  if (gameType === 'oddword') {
    return { normal: val('normal'), odd: val('odd'), hint: val('hint') };
  }
  if (gameType === 'wavelength') {
    return { left: val('left'), right: val('right') };
  }
  return {};
}

function renderCustomQuestionsLobby(state) {
  if (!state.gameMeta?.supportsCustomQuestions) {
    ui.customQuestionsBox.classList.add('hidden');
    renderedCustomFormGame = '';
    return;
  }
  ui.customQuestionsBox.classList.remove('hidden');

  const itemsForGame = (state.customQuestions || []).filter((q) => q.gameType === state.gameType);
  ui.customQuestionCount.textContent = String(itemsForGame.length);

  const srcMeta = (state.questionSources || []).find((s) => s.id === state.gameOptions?.questionSource);
  ui.questionSourceBadge.textContent = srcMeta ? srcMeta.label : 'Mixed';

  const allowCustom = Boolean(state.gameOptions?.allowCustomQuestions);
  if (state.you.isHost) {
    ui.customHostControls.classList.remove('hidden');
    ui.customGuestStatus.classList.add('hidden');
    ui.allowCustomCheckbox.checked = allowCustom;
    ui.questionSourceSelect.replaceChildren(
      ...(state.questionSources || []).map((s) => {
        const opt = createEl('option', '', s.label);
        opt.value = s.id;
        if (s.id === (state.gameOptions?.questionSource || 'mixed')) opt.selected = true;
        return opt;
      }),
    );
  } else {
    ui.customHostControls.classList.add('hidden');
    ui.customGuestStatus.classList.remove('hidden');
    ui.customGuestStatus.textContent = allowCustom
      ? 'Host enabled anonymous questions — add yours below without your name shown!'
      : 'Only the host can add custom questions right now.';
  }

  const canSubmit = state.you.isHost || allowCustom;
  if (canSubmit) {
    ui.customQuestionForm.classList.remove('hidden');
    if (renderedCustomFormGame !== state.gameType) {
      renderedCustomFormGame = state.gameType;
      ui.customQuestionFields.replaceChildren(buildQuestionFields(state.gameType));
    }
  } else {
    ui.customQuestionForm.classList.add('hidden');
    renderedCustomFormGame = '';
  }

  ui.customQuestionsList.replaceChildren(
    ...(itemsForGame.length > 0
      ? itemsForGame.map((q, idx) =>
          createEl('li', 'chip chip-done', `#${idx + 1} · ${q.preview}`),
        )
      : [createEl('li', 'muted small', 'No anonymous room questions added yet for this game.')]),
  );
}

function renderMajorityVoting(state) {
  ui.votingSection.classList.remove('hidden');
  ui.votingRoundLabel.textContent = `Round ${state.round} of ${state.totalRounds}`;
  ui.questionPrompt.textContent = state.question?.prompt || '';
  ui.choiceAText.textContent = state.question?.choices?.A || 'Option A';
  ui.choiceBText.textContent = state.question?.choices?.B || 'Option B';

  const applyChoiceCard = (btn, key) => {
    const picked = state.you.myVote === key;
    btn.classList.toggle('selected', picked);
    btn.disabled = state.you.hasVoted;
    btn.querySelector('.choice-badge').classList.toggle('hidden', !picked);
  };
  applyChoiceCard(ui.choiceABtn, 'A');
  applyChoiceCard(ui.choiceBBtn, 'B');

  const votedCount = state.players.filter((p) => p.hasVoted).length;
  ui.voteProgressText.textContent = `${votedCount} / ${state.players.length} voted`;

  ui.votingPlayerList.replaceChildren(
    ...state.players.map((p) =>
      createEl(
        'li',
        `chip ${p.hasVoted ? 'chip-done' : ''}`,
        `${p.name}: ${p.hasVoted ? 'Voted' : 'Thinking...'}`,
      ),
    ),
  );
}

function renderMajorityReveal(state) {
  ui.revealSection.classList.remove('hidden');

  const res = state.roundResult;
  if (!res) return;

  const totalVotes = res.counts.A + res.counts.B;
  const pctA = totalVotes > 0 ? Math.round((res.counts.A / totalVotes) * 100) : 0;
  const pctB = totalVotes > 0 ? Math.round((res.counts.B / totalVotes) * 100) : 0;

  ui.revealQuestionText.textContent = `Round ${res.round}: ${res.question.prompt}`;
  ui.resultALabel.textContent = res.question.choices.A;
  ui.resultBLabel.textContent = res.question.choices.B;
  ui.resultACount.textContent = `${res.counts.A} vote${res.counts.A === 1 ? '' : 's'} (${pctA}%)`;
  ui.resultBCount.textContent = `${res.counts.B} vote${res.counts.B === 1 ? '' : 's'} (${pctB}%)`;
  ui.resultABar.style.width = `${pctA}%`;
  ui.resultBBar.style.width = `${pctB}%`;

  ui.resultRowA.classList.toggle('result-majority', res.majority === 'A');
  ui.resultRowB.classList.toggle('result-majority', res.majority === 'B');

  const youEarned = res.winners.includes(state.you.id);
  ui.revealOutcomeBanner.className = `outcome-banner ${res.majority === 'tie' ? 'outcome-tie' : 'outcome-win'}`;
  if (res.majority === 'tie') {
    ui.revealOutcomeTitle.textContent = "It's a Tie — 0 points awarded";
    ui.revealOutcomeSubtitle.textContent =
      totalVotes === 0 ? 'Nobody voted before time ran out.' : 'Equal votes on both sides!';
  } else {
    const winLabel = res.question.choices[res.majority];
    ui.revealOutcomeTitle.textContent = `Majority: ${winLabel}`;
    ui.revealOutcomeSubtitle.textContent = youEarned
      ? 'You matched the majority and earned +1 point!'
      : 'Everyone who picked the majority earned +1 point.';
  }

  const votersA = res.breakdown.filter((b) => b.choice === 'A');
  const votersB = res.breakdown.filter((b) => b.choice === 'B');
  const noVotes = res.breakdown.filter((b) => b.choice === null);

  ui.resultAVoters.replaceChildren(
    ...(votersA.length > 0
      ? votersA.map((v) => createEl('span', `chip ${v.awarded > 0 ? 'chip-done' : ''}`, v.name))
      : [createEl('span', 'muted small', 'No votes')]),
  );
  ui.resultBVoters.replaceChildren(
    ...(votersB.length > 0
      ? votersB.map((v) => createEl('span', `chip ${v.awarded > 0 ? 'chip-done' : ''}`, v.name))
      : [createEl('span', 'muted small', 'No votes')]),
  );

  if (noVotes.length > 0) {
    ui.resultNoVoteRow.textContent = `Timed out without voting: ${noVotes.map((v) => v.name).join(', ')}`;
    ui.resultNoVoteRow.classList.remove('hidden');
  } else {
    ui.resultNoVoteRow.classList.add('hidden');
  }

  const awardedMap = new Map(res.breakdown.map((b) => [b.playerId, b.awarded]));
  const sortedStandings = [...state.players].sort((a, b) => b.score - a.score);
  ui.revealStandingsList.replaceChildren(
    ...sortedStandings.map((p) =>
      buildPlayerItem(p, { mode: 'standings', awarded: awardedMap.get(p.id) || 0 }),
    ),
  );

  if (state.you.isHost) {
    ui.nextRoundBtn.classList.remove('hidden');
    ui.nextRoundBtn.textContent =
      state.round < state.totalRounds ? `Start Round ${state.round + 1}` : 'See Final Scoreboard';
    ui.revealWaitHint.textContent = '';
  } else {
    ui.nextRoundBtn.classList.add('hidden');
    const host = state.players.find((p) => p.id === state.hostId);
    ui.revealWaitHint.textContent = `Waiting for ${host ? host.name : 'the host'} to continue...`;
  }
}

function appendHostNextControls(container, state, buttonText, waitText) {
  if (state.you.isHost) {
    const bar = createEl('div', 'action-bar');
    const btn = createEl('button', 'btn btn-primary btn-lg', buttonText);
    btn.type = 'button';
    btn.addEventListener('click', () => performRoomAction('next'));
    bar.appendChild(btn);
    container.appendChild(bar);
  } else {
    container.appendChild(createEl('p', 'muted small text-center', waitText));
  }
}

function appendStandingsBlock(container, state, awardedMap) {
  const wrap = createEl('div', 'stack-xs');
  wrap.appendChild(createEl('h3', '', 'Standings'));
  const ul = createEl('ul', 'player-list');
  const sorted = [...state.players].sort((a, b) => b.score - a.score);
  for (const p of sorted) {
    ul.appendChild(buildPlayerItem(p, { mode: 'standings', awarded: awardedMap.get(p.id) || 0 }));
  }
  wrap.appendChild(ul);
  container.appendChild(wrap);
}

function renderOddWord(state) {
  const c = ui.customGameSection;
  c.classList.remove('hidden');
  c.replaceChildren();
  const host = state.players.find((p) => p.id === state.hostId);

  if (state.phase === 'discuss') {
    c.appendChild(createEl('span', 'label-sm', `Round ${state.round} of ${state.totalRounds} · Category: ${state.game?.hint || ''}`));

    const secret = createEl('div', 'secret-card');
    secret.appendChild(createEl('span', 'label-sm', 'Your Secret Word'));
    secret.appendChild(
      createEl('div', 'secret-word', secretHidden ? '••••••' : state.game?.yourWord || ''),
    );
    const toggleBtn = createEl('button', 'btn btn-sm btn-outline', secretHidden ? 'Show Word' : 'Hide Word');
    toggleBtn.type = 'button';
    toggleBtn.addEventListener('click', () => {
      secretHidden = !secretHidden;
      renderOddWord(roomState);
    });
    secret.appendChild(toggleBtn);
    c.appendChild(secret);

    c.appendChild(
      createEl(
        'p',
        'muted small',
        'Give clues in the chat below without naming your word. One player has a slightly different word!',
      ),
    );
    appendHostNextControls(
      c,
      state,
      'Open Vote',
      `Waiting for ${host ? host.name : 'the host'} to open voting...`,
    );
    return;
  }

  if (state.phase === 'voting') {
    c.appendChild(buildTimerBlock(`Round ${state.round} of ${state.totalRounds} · Vote the Odd One`));
    c.appendChild(createEl('h2', 'question-prompt', 'Who has the Odd Word?'));

    const grid = createEl('div', 'target-grid');
    for (const p of state.players) {
      const btn = createEl(
        'button',
        `target-btn ${state.you.myVote === p.id ? 'selected' : ''}`,
      );
      btn.type = 'button';
      btn.disabled = state.you.hasVoted;
      btn.appendChild(createEl('span', '', p.name + (p.id === state.you.id ? ' (You)' : '')));
      if (state.you.myVote === p.id) btn.appendChild(createEl('span', 'badge badge-you', 'Voted'));
      btn.addEventListener('click', () => performRoomAction('action', { type: 'vote', targetId: p.id }));
      grid.appendChild(btn);
    }
    c.appendChild(grid);

    const chips = createEl('ul', 'chip-list');
    for (const p of state.players) {
      chips.appendChild(
        createEl('li', `chip ${p.hasVoted ? 'chip-done' : ''}`, `${p.name}: ${p.hasVoted ? 'Voted' : 'Thinking...'}`),
      );
    }
    c.appendChild(chips);
    return;
  }

  if (state.phase === 'reveal' && state.roundResult) {
    const res = state.roundResult;
    const banner = createEl('div', `outcome-banner ${res.caught ? 'outcome-win' : 'outcome-tie'}`);
    banner.appendChild(
      createEl(
        'h2',
        '',
        res.caught
          ? `${res.oddPlayerName} was caught! (+2 pts to voters)`
          : `${res.oddPlayerName} escaped! (+3 pts to Odd One)`,
      ),
    );
    banner.appendChild(
      createEl('p', 'muted', `Majority word: "${res.normalWord}" · Odd word: "${res.oddWord}"`),
    );
    c.appendChild(banner);

    const ul = createEl('ul', 'player-list');
    for (const b of res.breakdown) {
      const row = createEl('li', 'player-item');
      const left = createEl('div', 'player-identity');
      left.appendChild(createEl('span', 'player-name', b.name));
      if (b.isOdd) left.appendChild(createEl('span', 'badge badge-dead', 'Odd Word'));
      left.appendChild(
        createEl('span', 'muted small', b.votedForName ? `voted ${b.votedForName}` : 'no vote'),
      );
      const right = createEl('div', 'player-identity');
      if (b.awarded > 0) right.appendChild(createEl('span', 'badge badge-plus', `+${b.awarded}`));
      right.appendChild(createEl('span', 'badge badge-wait', `${b.votesReceived} votes`));
      row.append(left, right);
      ul.appendChild(row);
    }
    c.appendChild(ul);

    const awardedMap = new Map(res.breakdown.map((b) => [b.playerId, b.awarded]));
    appendStandingsBlock(c, state, awardedMap);
    appendHostNextControls(
      c,
      state,
      state.round < state.totalRounds ? `Start Round ${state.round + 1}` : 'See Final Scoreboard',
      `Waiting for ${host ? host.name : 'the host'} to continue...`,
    );
  }
}

function renderMafia(state) {
  const c = ui.customGameSection;
  c.classList.remove('hidden');
  c.replaceChildren();
  const g = state.game;
  const host = state.players.find((p) => p.id === state.hostId);
  if (!g) return;

  const roleBox = createEl(
    'div',
    `secret-card ${g.yourRole === 'mafia' ? 'secret-role-mafia' : g.yourRole === 'detective' ? 'secret-role-detective' : ''}`,
  );
  roleBox.appendChild(createEl('span', 'label-sm', `Your Secret Role ${g.yourAlive ? '' : '(Eliminated)'}`));
  roleBox.appendChild(
    createEl('div', 'secret-word', secretHidden ? '••••••' : g.yourRole.toUpperCase()),
  );
  if (!secretHidden) {
    const desc =
      g.yourRole === 'mafia'
        ? `Eliminate townsfolk at night without getting caught.${g.mafiaTeammates.length > 1 ? ` Teammates: ${g.mafiaTeammates.map((m) => m.name).join(', ')}` : ''}`
        : g.yourRole === 'detective'
          ? 'Inspect one player each night to learn if they are Mafia.'
          : 'Discuss clues during the day and vote out the Mafia!';
    roleBox.appendChild(createEl('p', 'small muted', desc));
  }
  const toggleBtn = createEl('button', 'btn btn-sm btn-outline', secretHidden ? 'Show Role' : 'Hide Role');
  toggleBtn.type = 'button';
  toggleBtn.addEventListener('click', () => {
    secretHidden = !secretHidden;
    renderMafia(roomState);
  });
  roleBox.appendChild(toggleBtn);
  c.appendChild(roleBox);

  if (g.yourRole === 'detective' && g.detectiveChecks?.length > 0) {
    const log = createEl('div', 'subcard stack-xs');
    log.appendChild(createEl('span', 'label-sm', 'Your Detective Notebook'));
    for (const chk of g.detectiveChecks) {
      log.appendChild(
        createEl(
          'p',
          'small',
          `Night ${chk.round}: ${chk.targetName} → ${chk.isMafia ? 'MAFIA!' : 'Innocent'}`,
        ),
      );
    }
    c.appendChild(log);
  }

  if (state.phase === 'role_reveal') {
    appendHostNextControls(
      c,
      state,
      'Begin Night 1',
      `Waiting for ${host ? host.name : 'the host'} to start Night 1...`,
    );
    return;
  }

  if (state.phase === 'night') {
    c.appendChild(buildTimerBlock(`Night ${state.round} · Secret Actions`));
    if (!g.yourAlive) {
      c.appendChild(createEl('p', 'muted', 'You have been eliminated. Watch silently until dawn.'));
      return;
    }

    if (g.yourRole === 'mafia') {
      c.appendChild(createEl('h3', '', 'Choose a player to eliminate tonight:'));
      const grid = createEl('div', 'target-grid');
      for (const p of state.players) {
        if (!p.alive || g.mafiaTeammates.some((m) => m.id === p.id)) continue;
        const btn = createEl('button', `target-btn ${g.myNightTarget === p.id ? 'selected' : ''}`);
        btn.type = 'button';
        btn.disabled = g.hasActedNight;
        btn.textContent = p.name;
        btn.addEventListener('click', () =>
          performRoomAction('action', { type: 'mafia_target', targetId: p.id }),
        );
        grid.appendChild(btn);
      }
      c.appendChild(grid);
    } else if (g.yourRole === 'detective') {
      c.appendChild(createEl('h3', '', g.hasActedNight ? 'Inspection complete — waiting for dawn.' : 'Choose a player to inspect:'));
      if (!g.hasActedNight) {
        const grid = createEl('div', 'target-grid');
        for (const p of state.players) {
          if (!p.alive || p.id === state.you.id) continue;
          const btn = createEl('button', 'target-btn');
          btn.type = 'button';
          btn.textContent = p.name;
          btn.addEventListener('click', () =>
            performRoomAction('action', { type: 'detective_inspect', targetId: p.id }),
          );
          grid.appendChild(btn);
        }
        c.appendChild(grid);
      }
    } else {
      c.appendChild(createEl('p', 'muted', 'Townspeople are asleep... waiting for Night actions to finish.'));
    }
    return;
  }

  if (state.phase === 'day_discuss') {
    const evt = g.lastNightEvent;
    const banner = createEl('div', `outcome-banner ${evt?.victimName ? 'outcome-tie' : 'outcome-win'}`);
    banner.appendChild(
      createEl(
        'h2',
        '',
        evt?.victimName
          ? `${evt.victimName} (${evt.victimRole.toUpperCase()}) was eliminated last night!`
          : 'Everyone survived the night!',
      ),
    );
    banner.appendChild(createEl('p', 'muted', 'Debate in the chat below, then open the elimination vote.'));
    c.appendChild(banner);

    const playersList = createEl('ul', 'player-list');
    for (const p of state.players) {
      playersList.appendChild(buildPlayerItem(p, { mode: 'none', showAlive: true }));
    }
    c.appendChild(playersList);

    appendHostNextControls(
      c,
      state,
      'Open Elimination Vote',
      `Waiting for ${host ? host.name : 'the host'} to open the vote...`,
    );
    return;
  }

  if (state.phase === 'day_vote') {
    c.appendChild(buildTimerBlock(`Day ${state.round} · Elimination Vote`));
    if (!g.yourAlive) {
      c.appendChild(createEl('p', 'muted', 'Eliminated players cannot vote.'));
      return;
    }
    c.appendChild(createEl('h3', '', 'Vote to eliminate a suspect (or Skip):'));
    const grid = createEl('div', 'target-grid');
    for (const p of state.players) {
      if (!p.alive) continue;
      const btn = createEl('button', `target-btn ${state.you.myVote === p.id ? 'selected' : ''}`);
      btn.type = 'button';
      btn.disabled = state.you.hasVoted;
      btn.textContent = p.name + (p.id === state.you.id ? ' (You)' : '');
      btn.addEventListener('click', () => performRoomAction('action', { type: 'vote', targetId: p.id }));
      grid.appendChild(btn);
    }
    const skipBtn = createEl('button', `target-btn ${state.you.myVote === 'skip' ? 'selected' : ''}`);
    skipBtn.type = 'button';
    skipBtn.disabled = state.you.hasVoted;
    skipBtn.textContent = 'Skip Vote';
    skipBtn.addEventListener('click', () => performRoomAction('action', { type: 'vote', targetId: 'skip' }));
    grid.appendChild(skipBtn);
    c.appendChild(grid);
    return;
  }

  if (state.phase === 'day_result' && g.lastDayEvent) {
    const evt = g.lastDayEvent;
    const banner = createEl('div', `outcome-banner ${evt.eliminatedName ? 'outcome-tie' : 'outcome-win'}`);
    banner.appendChild(
      createEl(
        'h2',
        '',
        evt.eliminatedName
          ? `${evt.eliminatedName} was voted out (${evt.eliminatedRole.toUpperCase()})`
          : 'No one was eliminated (tie or skipped)',
      ),
    );
    c.appendChild(banner);
    const votesList = createEl('ul', 'chip-list');
    for (const b of evt.breakdown) {
      votesList.appendChild(createEl('li', 'chip', `${b.voterName} → ${b.targetName}`));
    }
    c.appendChild(votesList);

    appendHostNextControls(
      c,
      state,
      `Start Night ${state.round + 1}`,
      `Waiting for ${host ? host.name : 'the host'} to start Night ${state.round + 1}...`,
    );
  }
}

function renderMovieMatch(state) {
  const c = ui.customGameSection;
  c.classList.remove('hidden');
  c.replaceChildren();
  const host = state.players.find((p) => p.id === state.hostId);

  if (state.phase === 'voting') {
    const clue = state.game?.clue;
    c.appendChild(buildTimerBlock(`Round ${state.round} of ${state.totalRounds} · ${state.game?.vibeLabel || ''}`));
    if (clue) {
      const box = createEl('div', 'subcard stack-xs');
      box.appendChild(createEl('span', 'label-sm', `Released ${clue.era} · Emoji Clue`));
      box.appendChild(createEl('div', 'emoji-clue', clue.emojis));
      box.appendChild(createEl('p', '', clue.clue));
      c.appendChild(box);

      const grid = createEl('div', 'target-grid');
      for (const opt of clue.options) {
        const picked = state.you.myVote === opt.id;
        const btn = createEl('button', `target-btn ${picked ? 'selected' : ''}`);
        btn.type = 'button';
        btn.disabled = state.you.hasVoted;
        btn.appendChild(createEl('span', '', `${opt.title} (${opt.era})`));
        if (picked) btn.appendChild(createEl('span', 'badge badge-you', 'Locked'));
        btn.addEventListener('click', () =>
          performRoomAction('action', { type: 'guess', movieId: opt.id }),
        );
        grid.appendChild(btn);
      }
      c.appendChild(grid);
    }

    const chips = createEl('ul', 'chip-list');
    for (const p of state.players) {
      chips.appendChild(
        createEl('li', `chip ${p.hasVoted ? 'chip-done' : ''}`, `${p.name}: ${p.hasVoted ? 'Guessed' : 'Thinking...'}`),
      );
    }
    c.appendChild(chips);
    return;
  }

  if (state.phase === 'reveal' && state.roundResult) {
    const res = state.roundResult;
    const youEntry = res.breakdown.find((b) => b.playerId === state.you.id);
    const banner = createEl('div', `outcome-banner ${youEntry?.correct ? 'outcome-win' : 'outcome-tie'}`);
    banner.appendChild(createEl('h2', '', `${res.movie.title} (${res.movie.era})`));
    banner.appendChild(createEl('p', 'muted', `${res.movie.emojis} — ${res.movie.pitch}`));
    if (res.fastestName) {
      banner.appendChild(createEl('p', 'small', `Fastest correct guess (+2 pts): ${res.fastestName}`));
    }
    c.appendChild(banner);

    const ul = createEl('ul', 'player-list');
    for (const b of res.breakdown) {
      const li = createEl('li', 'player-item');
      const left = createEl('div', 'player-identity');
      left.appendChild(createEl('span', 'player-name', b.name));
      left.appendChild(createEl('span', 'muted small', b.guessedTitle || 'No guess'));
      const right = createEl('div', 'player-identity');
      if (b.fastest) right.appendChild(createEl('span', 'badge badge-host', 'Fastest'));
      if (b.awarded > 0) right.appendChild(createEl('span', 'badge badge-plus', `+${b.awarded}`));
      li.append(left, right);
      ul.appendChild(li);
    }
    c.appendChild(ul);

    const awardedMap = new Map(res.breakdown.map((b) => [b.playerId, b.awarded]));
    appendStandingsBlock(c, state, awardedMap);
    appendHostNextControls(
      c,
      state,
      state.round < state.totalRounds ? `Start Round ${state.round + 1}` : 'See Final Scoreboard',
      `Waiting for ${host ? host.name : 'the host'} to continue...`,
    );
  }
}

function renderMostLikely(state) {
  const c = ui.customGameSection;
  c.classList.remove('hidden');
  c.replaceChildren();
  const host = state.players.find((p) => p.id === state.hostId);

  if (state.phase === 'voting') {
    c.appendChild(buildTimerBlock(`Round ${state.round} of ${state.totalRounds}`));
    c.appendChild(createEl('h2', 'question-prompt', state.game?.prompt || ''));

    const grid = createEl('div', 'target-grid');
    for (const p of state.players) {
      const picked = state.you.myVote === p.id;
      const btn = createEl('button', `target-btn ${picked ? 'selected' : ''}`);
      btn.type = 'button';
      btn.disabled = state.you.hasVoted;
      btn.appendChild(createEl('span', '', p.name));
      if (picked) btn.appendChild(createEl('span', 'badge badge-you', 'Picked'));
      btn.addEventListener('click', () => performRoomAction('action', { type: 'vote', targetId: p.id }));
      grid.appendChild(btn);
    }
    c.appendChild(grid);

    const chips = createEl('ul', 'chip-list');
    for (const p of state.players) {
      chips.appendChild(
        createEl('li', `chip ${p.hasVoted ? 'chip-done' : ''}`, `${p.name}: ${p.hasVoted ? 'Voted' : 'Thinking...'}`),
      );
    }
    c.appendChild(chips);
    return;
  }

  if (state.phase === 'reveal' && state.roundResult) {
    const res = state.roundResult;
    const banner = createEl('div', `outcome-banner ${res.tie ? 'outcome-tie' : 'outcome-win'}`);
    banner.appendChild(
      createEl(
        'h2',
        '',
        res.tie
          ? 'Split Vote! (0 pts awarded)'
          : `Majority Pick: ${res.winnerName}! (+1 pt to matching voters)`,
      ),
    );
    banner.appendChild(createEl('p', 'muted', res.prompt));
    c.appendChild(banner);

    const ul = createEl('ul', 'player-list');
    for (const b of res.breakdown) {
      const li = createEl('li', 'player-item');
      const left = createEl('div', 'player-identity');
      left.appendChild(createEl('span', 'player-name', b.name));
      left.appendChild(createEl('span', 'muted small', b.targetName ? `picked ${b.targetName}` : 'no vote'));
      const right = createEl('div', 'player-identity');
      if (b.awarded > 0) right.appendChild(createEl('span', 'badge badge-plus', `+${b.awarded}`));
      right.appendChild(createEl('span', 'badge badge-wait', `${b.votesReceived} votes`));
      li.append(left, right);
      ul.appendChild(li);
    }
    c.appendChild(ul);

    const awardedMap = new Map(res.breakdown.map((b) => [b.playerId, b.awarded]));
    appendStandingsBlock(c, state, awardedMap);
    appendHostNextControls(
      c,
      state,
      state.round < state.totalRounds ? `Start Round ${state.round + 1}` : 'See Final Scoreboard',
      `Waiting for ${host ? host.name : 'the host'} to continue...`,
    );
  }
}

function renderWavelength(state) {
  const c = ui.customGameSection;
  c.classList.remove('hidden');
  c.replaceChildren();
  const g = state.game;
  const host = state.players.find((p) => p.id === state.hostId);
  if (!g) return;

  const spectrumCard = (targetVal, markers = []) => {
    const box = createEl('div', 'subcard stack-xs');
    const labels = createEl('div', 'spectrum-labels');
    labels.append(createEl('span', '', g.spectrum.left), createEl('span', '', g.spectrum.right));
    const bar = createEl('div', 'spectrum-bar');
    if (typeof targetVal === 'number') {
      const t = createEl('div', 'spectrum-marker spectrum-marker-target');
      t.style.left = `${targetVal}%`;
      t.title = `Target: ${targetVal}`;
      bar.appendChild(t);
    }
    for (const m of markers) {
      const dot = createEl('div', 'spectrum-marker');
      dot.style.left = `${m.guess}%`;
      dot.title = `${m.name}: ${m.guess}`;
      bar.appendChild(dot);
    }
    box.append(labels, bar);
    return box;
  };

  if (state.phase === 'clue') {
    c.appendChild(createEl('span', 'label-sm', `Round ${state.round} of ${state.totalRounds} · Psychic: ${g.psychicName}`));
    c.appendChild(spectrumCard(g.isPsychic ? g.target : null));

    if (g.isPsychic) {
      c.appendChild(
        createEl('p', 'small', `Your secret target is ${g.target}/100. Type a short clue that hints at this spot!`),
      );
      const form = createEl('form', 'join-row');
      const input = createEl('input');
      input.type = 'text';
      input.maxLength = 60;
      input.placeholder = 'e.g. Lukewarm soup';
      input.value = clueDraft;
      input.addEventListener('input', () => {
        clueDraft = input.value;
      });
      const btn = createEl('button', 'btn btn-primary', 'Send Clue');
      btn.type = 'submit';
      form.append(input, btn);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        performRoomAction('action', { type: 'clue', clue: input.value });
      });
      c.appendChild(form);
    } else {
      c.appendChild(createEl('p', 'muted', `Waiting for ${g.psychicName} to come up with a clue...`));
    }
    return;
  }

  if (state.phase === 'voting') {
    c.appendChild(buildTimerBlock(`Round ${state.round} of ${state.totalRounds} · Psychic: ${g.psychicName}`));
    const clueBanner = createEl('div', 'outcome-banner');
    clueBanner.appendChild(createEl('span', 'label-sm', 'Psychic Clue'));
    clueBanner.appendChild(createEl('h2', '', `"${g.clue}"`));
    c.appendChild(clueBanner);

    c.appendChild(spectrumCard(g.isPsychic ? g.target : null));

    if (g.isPsychic) {
      c.appendChild(createEl('p', 'muted', 'Players are dialing in their guesses...'));
    } else {
      const currentGuess = state.you.hasVoted ? state.you.myVote : dialDraft;
      const readout = createEl('p', 'next-action text-center', `Your Dial: ${currentGuess} / 100`);
      const slider = createEl('input', 'dial-range');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '100';
      slider.value = String(currentGuess);
      slider.disabled = state.you.hasVoted;
      slider.addEventListener('input', () => {
        dialDraft = Number(slider.value);
        readout.textContent = `Your Dial: ${dialDraft} / 100`;
      });

      const lockBtn = createEl(
        'button',
        'btn btn-primary btn-lg btn-full',
        state.you.hasVoted ? `Locked In (${state.you.myVote})` : 'Lock In Dial Guess',
      );
      lockBtn.type = 'button';
      lockBtn.disabled = state.you.hasVoted;
      lockBtn.addEventListener('click', () =>
        performRoomAction('action', { type: 'dial', value: Number(slider.value) }),
      );
      c.append(readout, slider, lockBtn);
    }

    const chips = createEl('ul', 'chip-list');
    for (const p of state.players) {
      if (p.id === g.psychicId) continue;
      chips.appendChild(
        createEl('li', `chip ${p.hasVoted ? 'chip-done' : ''}`, `${p.name}: ${p.hasVoted ? 'Locked' : 'Aiming...'}`),
      );
    }
    c.appendChild(chips);
    return;
  }

  if (state.phase === 'reveal' && state.roundResult) {
    const res = state.roundResult;
    const banner = createEl('div', 'outcome-banner outcome-win');
    banner.appendChild(createEl('h2', '', `Target was ${res.target} / 100`));
    banner.appendChild(createEl('p', 'muted', `Clue from ${res.psychicName}: "${res.clue}"`));
    c.appendChild(banner);

    const markers = res.breakdown.filter((b) => !b.isPsychic && b.guess !== null);
    c.appendChild(spectrumCard(res.target, markers));

    const ul = createEl('ul', 'player-list');
    for (const b of res.breakdown) {
      const li = createEl('li', 'player-item');
      const left = createEl('div', 'player-identity');
      left.appendChild(createEl('span', 'player-name', b.name));
      left.appendChild(
        createEl(
          'span',
          'muted small',
          b.isPsychic
            ? 'Psychic'
            : b.guess !== null
              ? `guessed ${b.guess} (off by ${b.diff})`
              : 'no guess',
        ),
      );
      const right = createEl('div', 'player-identity');
      if (b.awarded > 0) right.appendChild(createEl('span', 'badge badge-plus', `+${b.awarded}`));
      li.append(left, right);
      ul.appendChild(li);
    }
    c.appendChild(ul);

    const awardedMap = new Map(res.breakdown.map((b) => [b.playerId, b.awarded]));
    appendStandingsBlock(c, state, awardedMap);
    appendHostNextControls(
      c,
      state,
      state.round < state.totalRounds ? `Start Round ${state.round + 1}` : 'See Final Scoreboard',
      `Waiting for ${host ? host.name : 'the host'} to continue...`,
    );
  }
}

function renderBluffCheck(state) {
  const c = ui.customGameSection;
  c.classList.remove('hidden');
  c.replaceChildren();
  const g = state.game;
  const host = state.players.find((p) => p.id === state.hostId);
  if (!g) return;

  if (state.phase === 'bluffing') {
    c.appendChild(buildTimerBlock(`Round ${state.round} of ${state.totalRounds} · ${g.category}`));
    c.appendChild(createEl('h2', 'question-prompt', g.prompt));

    if (state.you.hasVoted) {
      const box = createEl('div', 'subcard stack-xs');
      box.appendChild(createEl('strong', '', 'Bluff locked in!'));
      box.appendChild(createEl('p', 'small muted', `Your fake answer: "${g.myBluff || ''}"`));
      c.appendChild(box);
    } else {
      const form = createEl('form', 'join-row');
      const input = createEl('input');
      input.type = 'text';
      input.maxLength = 60;
      input.placeholder = 'Write a believable fake answer...';
      input.value = textDraft;
      input.addEventListener('input', () => {
        textDraft = input.value;
      });
      const btn = createEl('button', 'btn btn-primary', 'Submit Bluff');
      btn.type = 'submit';
      form.append(input, btn);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        performRoomAction('action', { type: 'bluff', text: input.value });
      });
      c.appendChild(form);
    }

    const chips = createEl('ul', 'chip-list');
    for (const p of state.players) {
      chips.appendChild(
        createEl('li', `chip ${p.hasVoted ? 'chip-done' : ''}`, `${p.name}: ${p.hasVoted ? 'Ready' : 'Writing...'}`),
      );
    }
    c.appendChild(chips);
    return;
  }

  if (state.phase === 'voting') {
    c.appendChild(buildTimerBlock(`Round ${state.round} of ${state.totalRounds} · Spot the Truth`));
    c.appendChild(createEl('h2', 'question-prompt', g.prompt));

    const grid = createEl('div', 'target-grid');
    for (const opt of g.options || []) {
      const picked = state.you.myVote === opt.id;
      const btn = createEl('button', `target-btn ${picked ? 'selected' : ''}`);
      btn.type = 'button';
      btn.disabled = state.you.hasVoted || opt.isYours;
      btn.appendChild(createEl('span', '', opt.text));
      if (opt.isYours) btn.appendChild(createEl('span', 'badge badge-wait', 'Your bluff'));
      else if (picked) btn.appendChild(createEl('span', 'badge badge-you', 'Picked'));
      btn.addEventListener('click', () =>
        performRoomAction('action', { type: 'vote', optionId: opt.id }),
      );
      grid.appendChild(btn);
    }
    c.appendChild(grid);

    const chips = createEl('ul', 'chip-list');
    for (const p of state.players) {
      chips.appendChild(
        createEl('li', `chip ${p.hasVoted ? 'chip-done' : ''}`, `${p.name}: ${p.hasVoted ? 'Voted' : 'Thinking...'}`),
      );
    }
    c.appendChild(chips);
    return;
  }

  if (state.phase === 'reveal' && state.roundResult) {
    const res = state.roundResult;
    const banner = createEl('div', 'outcome-banner outcome-win');
    banner.appendChild(createEl('h2', '', `Real Answer: ${res.answer}`));
    banner.appendChild(createEl('p', 'muted', res.prompt));
    c.appendChild(banner);

    const ul = createEl('ul', 'player-list');
    for (const opt of res.options) {
      const li = createEl('li', 'player-item');
      const left = createEl('div', 'player-identity');
      left.appendChild(createEl('span', 'player-name', opt.text));
      left.appendChild(
        createEl('span', `badge ${opt.isTruth ? 'badge-ready' : 'badge-wait'}`, opt.isTruth ? 'TRUTH' : `by ${opt.authorName}`),
      );
      const right = createEl('div', 'player-identity');
      right.appendChild(
        createEl(
          'span',
          'muted small',
          opt.voters.length ? `Picked by ${opt.voters.join(', ')}` : 'No votes',
        ),
      );
      li.append(left, right);
      ul.appendChild(li);
    }
    c.appendChild(ul);

    const awardedMap = new Map(res.breakdown.map((b) => [b.playerId, b.awarded]));
    appendStandingsBlock(c, state, awardedMap);
    appendHostNextControls(
      c,
      state,
      state.round < state.totalRounds ? `Start Round ${state.round + 1}` : 'See Final Scoreboard',
      `Waiting for ${host ? host.name : 'the host'} to continue...`,
    );
  }
}

function renderMindMeld(state) {
  const c = ui.customGameSection;
  c.classList.remove('hidden');
  c.replaceChildren();
  const g = state.game;
  const host = state.players.find((p) => p.id === state.hostId);
  if (!g) return;

  if (state.phase === 'voting') {
    c.appendChild(buildTimerBlock(`Round ${state.round} of ${state.totalRounds} · Mind Meld`));
    c.appendChild(createEl('h2', 'question-prompt', g.prompt));

    if (state.you.hasVoted) {
      const box = createEl('div', 'subcard stack-xs');
      box.appendChild(createEl('strong', '', 'Answer locked in!'));
      box.appendChild(createEl('p', 'small muted', `You typed: "${g.myAnswer || state.you.myVote || ''}"`));
      c.appendChild(box);
    } else {
      const form = createEl('form', 'join-row');
      const input = createEl('input');
      input.type = 'text';
      input.maxLength = 40;
      input.placeholder = 'Type one word or short answer...';
      input.value = textDraft;
      input.addEventListener('input', () => {
        textDraft = input.value;
      });
      const btn = createEl('button', 'btn btn-primary', 'Lock In');
      btn.type = 'submit';
      form.append(input, btn);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        performRoomAction('action', { type: 'answer', text: input.value });
      });
      c.appendChild(form);
    }

    const chips = createEl('ul', 'chip-list');
    for (const p of state.players) {
      chips.appendChild(
        createEl('li', `chip ${p.hasVoted ? 'chip-done' : ''}`, `${p.name}: ${p.hasVoted ? 'Locked' : 'Thinking...'}`),
      );
    }
    c.appendChild(chips);
    return;
  }

  if (state.phase === 'reveal' && state.roundResult) {
    const res = state.roundResult;
    const banner = createEl('div', `outcome-banner ${res.anyMatch ? 'outcome-win' : 'outcome-tie'}`);
    banner.appendChild(
      createEl('h2', '', res.anyMatch ? 'Mind Meld! (+2 pts to matching players)' : 'No Matches — 0 points awarded'),
    );
    banner.appendChild(createEl('p', 'muted', res.prompt));
    c.appendChild(banner);

    const ul = createEl('ul', 'player-list');
    for (const grp of res.groups) {
      const li = createEl('li', 'player-item');
      const left = createEl('div', 'player-identity');
      left.appendChild(createEl('span', 'player-name', grp.answer));
      if (grp.matched) left.appendChild(createEl('span', 'badge badge-plus', '+2 pts'));
      const right = createEl('div', 'player-identity');
      right.appendChild(createEl('span', 'muted small', grp.players.join(', ')));
      li.append(left, right);
      ul.appendChild(li);
    }
    c.appendChild(ul);

    const awardedMap = new Map(res.breakdown.map((b) => [b.playerId, b.awarded]));
    appendStandingsBlock(c, state, awardedMap);
    appendHostNextControls(
      c,
      state,
      state.round < state.totalRounds ? `Start Round ${state.round + 1}` : 'See Final Scoreboard',
      `Waiting for ${host ? host.name : 'the host'} to continue...`,
    );
  }
}

function renderFactFiction(state) {
  const c = ui.customGameSection;
  c.classList.remove('hidden');
  c.replaceChildren();
  const g = state.game;
  const host = state.players.find((p) => p.id === state.hostId);
  if (!g) return;

  if (state.phase === 'voting') {
    c.appendChild(buildTimerBlock(`Round ${state.round} of ${state.totalRounds} · Fact or Fiction`));
    c.appendChild(createEl('h2', 'question-prompt', g.statement));

    const grid = createEl('div', 'choices-grid');
    for (const val of [true, false]) {
      const label = val ? 'True (Fact)' : 'False (Fiction)';
      const picked = state.you.myVote === (val ? 'true' : 'false');
      const btn = createEl('button', `choice-card ${picked ? 'selected' : ''}`);
      btn.type = 'button';
      btn.disabled = state.you.hasVoted;
      btn.appendChild(createEl('span', 'choice-key', val ? 'T' : 'F'));
      btn.appendChild(createEl('span', 'choice-text', label));
      if (picked) btn.appendChild(createEl('span', 'choice-badge', 'Locked'));
      btn.addEventListener('click', () =>
        performRoomAction('action', { type: 'vote', choice: val }),
      );
      grid.appendChild(btn);
    }
    c.appendChild(grid);

    const chips = createEl('ul', 'chip-list');
    for (const p of state.players) {
      chips.appendChild(
        createEl('li', `chip ${p.hasVoted ? 'chip-done' : ''}`, `${p.name}: ${p.hasVoted ? 'Answered' : 'Thinking...'}`),
      );
    }
    c.appendChild(chips);
    return;
  }

  if (state.phase === 'reveal' && state.roundResult) {
    const res = state.roundResult;
    const youEntry = res.breakdown.find((b) => b.playerId === state.you.id);
    const banner = createEl('div', `outcome-banner ${youEntry?.correct ? 'outcome-win' : 'outcome-tie'}`);
    banner.appendChild(createEl('h2', '', res.answer ? 'TRUE (Fact!)' : 'FALSE (Fiction!)'));
    banner.appendChild(createEl('p', 'muted', res.note));
    if (res.fastestName) {
      banner.appendChild(createEl('p', 'small', `Fastest correct (+2 pts): ${res.fastestName}`));
    }
    c.appendChild(banner);

    const ul = createEl('ul', 'player-list');
    for (const b of res.breakdown) {
      const li = createEl('li', 'player-item');
      const left = createEl('div', 'player-identity');
      left.appendChild(createEl('span', 'player-name', b.name));
      left.appendChild(
        createEl(
          'span',
          'muted small',
          b.choice === null ? 'No answer' : b.choice ? 'guessed True' : 'guessed False',
        ),
      );
      const right = createEl('div', 'player-identity');
      if (b.fastest) right.appendChild(createEl('span', 'badge badge-host', 'Fastest'));
      if (b.awarded > 0) right.appendChild(createEl('span', 'badge badge-plus', `+${b.awarded}`));
      li.append(left, right);
      ul.appendChild(li);
    }
    c.appendChild(ul);

    const awardedMap = new Map(res.breakdown.map((b) => [b.playerId, b.awarded]));
    appendStandingsBlock(c, state, awardedMap);
    appendHostNextControls(
      c,
      state,
      state.round < state.totalRounds ? `Start Round ${state.round + 1}` : 'See Final Scoreboard',
      `Waiting for ${host ? host.name : 'the host'} to continue...`,
    );
  }
}

function renderChat(state) {
  const showChat =
    state.gameType === 'oddword' ||
    state.gameType === 'mafia' ||
    state.phase === 'lobby';
  if (!showChat) {
    ui.chatSection.classList.add('hidden');
    return;
  }
  ui.chatSection.classList.remove('hidden');

  const msgs = state.chat || [];
  if (msgs.length === 0) {
    ui.chatMessages.replaceChildren(
      createEl('li', 'chat-item muted small', 'No messages yet — say hi or drop a clue!'),
    );
  } else {
    ui.chatMessages.replaceChildren(
      ...msgs.map((m) => {
        const li = createEl('li', `chat-item ${m.system ? 'chat-item-system' : ''}`);
        if (!m.system) {
          li.appendChild(createEl('span', 'chat-author', `${m.name}:`));
        }
        li.appendChild(document.createTextNode(m.text));
        return li;
      }),
    );
    ui.chatMessages.scrollTop = ui.chatMessages.scrollHeight;
  }

  const mutedMafia =
    state.gameType === 'mafia' &&
    ((state.phase === 'night') || (!state.you.alive && state.phase !== 'lobby' && state.phase !== 'finished'));
  ui.chatInput.disabled = mutedMafia;
  ui.chatSendBtn.disabled = mutedMafia;
  ui.chatInput.placeholder = mutedMafia
    ? state.phase === 'night'
      ? 'Night silence — chat opens at dawn'
      : 'Eliminated players watch silently'
    : 'Send a clue or chat...';
}

function renderFinished(state) {
  ui.finishedSection.classList.remove('hidden');

  const board = state.scoreboard || [];
  if (state.stoppedEarly) {
    ui.winnerHeadline.textContent = 'Game Ended Early';
    ui.winnerSubtext.textContent = 'The host stopped the match — current standings below.';
  } else if (state.gameType === 'mafia' && state.game?.winningTeam) {
    const winTeam = state.game.winningTeam === 'town' ? 'Town Wins!' : 'Mafia Wins!';
    ui.winnerHeadline.textContent = winTeam;
    ui.winnerSubtext.textContent = 'All secret roles are revealed below.';
  } else {
    const winners = board.filter((p) => p.isWinner);
    if (winners.length === 0) {
      ui.winnerHeadline.textContent = 'All Tied at 0 Points!';
      ui.winnerSubtext.textContent = 'Every round was deadlocked — run it back!';
    } else if (winners.length === 1) {
      ui.winnerHeadline.textContent = `${winners[0].name} wins!`;
      ui.winnerSubtext.textContent = `Finished on top with ${winners[0].score} point${winners[0].score === 1 ? '' : 's'}.`;
    } else {
      ui.winnerHeadline.textContent = `Co-Winners: ${winners.map((w) => w.name).join(' & ')}!`;
      ui.winnerSubtext.textContent = `Tied for 1st place with ${winners[0].score} point${winners[0].score === 1 ? '' : 's'} each.`;
    }
  }

  ui.scoreboardList.replaceChildren(
    ...board.map((p) => {
      const li = buildPlayerItem(p, { mode: 'scoreboard' });
      if (state.gameType === 'mafia' && state.game?.revealedRoles?.[p.id]) {
        const identity = li.querySelector('.player-identity');
        identity.appendChild(
          createEl('span', 'badge badge-wait', state.game.revealedRoles[p.id].toUpperCase()),
        );
      }
      return li;
    }),
  );

  // Movie Match Watchlist suggestions at end of game
  if (state.gameType === 'movie' && state.game?.suggestedMovies?.length) {
    ui.finishedExtraBox.classList.remove('hidden');
    ui.finishedExtraBox.replaceChildren(
      createEl('h3', '', `Suggested Watchlist (${state.game.vibeLabel})`),
      ...state.game.suggestedMovies.map((m) => {
        const card = createEl('div', 'subcard stack-xs');
        card.appendChild(createEl('strong', '', `${m.emojis} ${m.title} (${m.era})`));
        card.appendChild(createEl('p', 'small muted', m.pitch));
        return card;
      }),
    );
  } else {
    ui.finishedExtraBox.classList.add('hidden');
    ui.finishedExtraBox.replaceChildren();
  }

  if (state.you.isHost) {
    ui.playAgainBtn.classList.remove('hidden');
    ui.finishedWaitHint.textContent = '';
  } else {
    ui.playAgainBtn.classList.add('hidden');
    const host = state.players.find((p) => p.id === state.hostId);
    ui.finishedWaitHint.textContent = `Waiting for ${host ? host.name : 'the host'} to return everyone to the lobby...`;
  }
}

function render() {
  if (!session || !roomState) {
    ui.topbarMeta.classList.add('hidden');
    ui.landingView.classList.remove('hidden');
    ui.roomView.classList.add('hidden');
    return;
  }

  ui.topbarMeta.classList.remove('hidden');
  ui.roomPill.textContent = `Room ${roomState.code}`;
  ui.landingView.classList.add('hidden');
  ui.roomView.classList.remove('hidden');

  const { badge, action } = describePhaseAndAction(roomState);
  ui.phaseBadge.textContent = badge;
  ui.nextActionText.textContent = action;

  const showStop =
    roomState.you.isHost && roomState.phase !== 'lobby' && roomState.phase !== 'finished';
  ui.stopGameBtn.classList.toggle('hidden', !showStop);

  ui.lobbySection.classList.add('hidden');
  ui.votingSection.classList.add('hidden');
  ui.revealSection.classList.add('hidden');
  ui.customGameSection.classList.add('hidden');
  ui.finishedSection.classList.add('hidden');

  if (roomState.phase === 'lobby') {
    renderLobby(roomState);
  } else if (roomState.phase === 'finished') {
    renderFinished(roomState);
  } else if (roomState.gameType === 'majority') {
    if (roomState.phase === 'voting') renderMajorityVoting(roomState);
    else if (roomState.phase === 'reveal') renderMajorityReveal(roomState);
  } else if (roomState.gameType === 'oddword') {
    renderOddWord(roomState);
  } else if (roomState.gameType === 'mafia') {
    renderMafia(roomState);
  } else if (roomState.gameType === 'movie') {
    renderMovieMatch(roomState);
  } else if (roomState.gameType === 'mostlikely') {
    renderMostLikely(roomState);
  } else if (roomState.gameType === 'wavelength') {
    renderWavelength(roomState);
  } else if (roomState.gameType === 'bluff') {
    renderBluffCheck(roomState);
  } else if (roomState.gameType === 'mindmeld') {
    renderMindMeld(roomState);
  } else if (roomState.gameType === 'factfiction') {
    renderFactFiction(roomState);
  }

  renderChat(roomState);
  startCountdownIfNeeded(roomState);
}

async function handleCreateRoom() {
  showLandingError('');
  const name = ui.displayName.value.trim();
  if (!name) {
    showLandingError('Enter your display name before creating a room.');
    ui.displayName.focus();
    return;
  }
  sessionStorage.setItem(NAME_KEY, name);
  ui.createRoomBtn.disabled = true;
  try {
    const data = await apiRequest('/api/rooms', 'POST', { name });
    if (data?.syncMode) syncMode = data.syncMode;
    saveSession({
      roomCode: data.roomCode,
      playerId: data.playerId,
      playerToken: data.playerToken,
    });
    syncUrlRoomParam(data.roomCode);
    updateState(data.state);
    connectEvents();
  } catch (err) {
    showLandingError(err.message);
  } finally {
    ui.createRoomBtn.disabled = false;
  }
}

async function handleJoinRoom() {
  showLandingError('');
  const name = ui.displayName.value.trim();
  const code = ui.roomCodeInput.value.trim().toUpperCase();
  if (!name) {
    showLandingError('Enter your display name before joining.');
    ui.displayName.focus();
    return;
  }
  if (!code) {
    showLandingError('Enter a room code to join.');
    ui.roomCodeInput.focus();
    return;
  }
  sessionStorage.setItem(NAME_KEY, name);
  ui.joinRoomBtn.disabled = true;
  try {
    const data = await apiRequest('/api/rooms/join', 'POST', { code, name });
    if (data?.syncMode) syncMode = data.syncMode;
    saveSession({
      roomCode: data.roomCode,
      playerId: data.playerId,
      playerToken: data.playerToken,
    });
    syncUrlRoomParam(data.roomCode);
    updateState(data.state);
    connectEvents();
  } catch (err) {
    showLandingError(err.message);
  } finally {
    ui.joinRoomBtn.disabled = false;
  }
}

async function performRoomAction(action, payload = {}) {
  if (!session) return;
  showRoomError('');
  try {
    const data = await apiRequest(
      `/api/rooms/${encodeURIComponent(session.roomCode)}/${action}`,
      'POST',
      {
        playerId: session.playerId,
        playerToken: session.playerToken,
        ...payload,
      },
    );
    if (data?.state) updateState(data.state);
  } catch (err) {
    if (err.code === 'KICKED') {
      handleExpiredSession(err.message);
      return;
    }
    if (err.status === 404 || err.status === 401) {
      handleExpiredSession('Your room session expired. Join or create a new room.');
      return;
    }
    if (err.status === 0 || err.name === 'TypeError') {
      setConnectionStatus(true, 'Connection lost — please wait or retry.');
    }
    showRoomError(err.message);
  }
}

async function handleCopyInvite() {
  const link = ui.inviteLinkInput.value;
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(link);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (!copied) {
    ui.inviteLinkInput.focus();
    ui.inviteLinkInput.select();
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
  }
  clearTimeout(copyResetTimer);
  ui.copyInviteBtn.textContent = copied ? 'Copied!' : 'Selected — Copy';
  copyResetTimer = setTimeout(() => {
    ui.copyInviteBtn.textContent = 'Copy Invite Link';
  }, 2000);
}

async function executeLeaveOrClose(endpoint) {
  if (!session) return;
  const activeSession = session;
  ui.hostLeaveModal.classList.add('hidden');
  disconnectStreams();
  saveSession(null);
  roomState = null;
  setConnectionStatus(false);
  syncUrlRoomParam(null);
  render();
  try {
    await apiRequest(`/api/rooms/${encodeURIComponent(activeSession.roomCode)}/${endpoint}`, 'POST', {
      playerId: activeSession.playerId,
      playerToken: activeSession.playerToken,
    });
  } catch {
    // Ignore errors when leaving or closing.
  }
}

async function handleLeaveRoom() {
  if (!session) return;
  if (roomState?.you?.isHost) {
    const othersCount = Math.max(0, (roomState.players?.length || 1) - 1);
    const preserved = Boolean(roomState.preserveRoom);
    if (othersCount > 0) {
      ui.hostLeaveDesc.textContent =
        'You are the host. Delete this room for everyone now, or leave and pass host to another player?';
      ui.modalKeepRoomBtn.textContent = 'Leave & Pass Host';
    } else if (preserved) {
      ui.hostLeaveDesc.textContent =
        'Preserve Room is checked. Delete this room now, or leave and keep it preserved?';
      ui.modalKeepRoomBtn.textContent = 'Leave & Preserve Room';
    } else {
      ui.hostLeaveDesc.textContent =
        'You are the last player. Delete this room now, or keep it open (auto-deletes 24 hours after everyone leaves)?';
      ui.modalKeepRoomBtn.textContent = 'Leave (Auto-delete in 24h)';
    }
    ui.hostLeaveModal.classList.remove('hidden');
    return;
  }
  await executeLeaveOrClose('leave');
}

function bindEvents() {
  ui.roomCodeInput.addEventListener('input', () => {
    ui.roomCodeInput.value = ui.roomCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  });

  ui.displayName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      if (ui.roomCodeInput.value.trim()) handleJoinRoom();
      else handleCreateRoom();
    }
  });

  ui.roomCodeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleJoinRoom();
  });

  ui.createRoomBtn.addEventListener('click', handleCreateRoom);
  ui.joinRoomBtn.addEventListener('click', handleJoinRoom);
  ui.copyInviteBtn.addEventListener('click', handleCopyInvite);
  ui.stopGameBtn.addEventListener('click', () => performRoomAction('stop'));
  ui.leaveRoomBtn.addEventListener('click', handleLeaveRoom);
  ui.modalDeleteRoomBtn.addEventListener('click', () => executeLeaveOrClose('close'));
  ui.modalKeepRoomBtn.addEventListener('click', () => executeLeaveOrClose('leave'));
  ui.modalCancelLeaveBtn.addEventListener('click', () => {
    ui.hostLeaveModal.classList.add('hidden');
  });

  ui.preserveRoomCheckbox.addEventListener('change', () => {
    if (roomState?.you?.isHost) {
      performRoomAction('config', {
        gameOptions: { preserveRoom: ui.preserveRoomCheckbox.checked },
      });
    }
  });

  ui.roundsSelect.addEventListener('change', () => {
    if (roomState?.you?.isHost) {
      performRoomAction('config', {
        gameOptions: { rounds: Number(ui.roundsSelect.value) },
      });
    }
  });

  ui.movieVibeSelect.addEventListener('change', () => {
    if (roomState?.you?.isHost) {
      performRoomAction('config', {
        gameOptions: { movieVibe: ui.movieVibeSelect.value },
      });
    }
  });

  ui.allowCustomCheckbox.addEventListener('change', () => {
    if (roomState?.you?.isHost) {
      performRoomAction('config', {
        gameOptions: { allowCustomQuestions: ui.allowCustomCheckbox.checked },
      });
    }
  });

  ui.questionSourceSelect.addEventListener('change', () => {
    if (roomState?.you?.isHost) {
      performRoomAction('config', {
        gameOptions: { questionSource: ui.questionSourceSelect.value },
      });
    }
  });

  ui.customQuestionForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!roomState || !session) return;
    const data = readQuestionFields(ui.customQuestionFields, roomState.gameType);
    ui.submitCustomQuestionBtn.disabled = true;
    try {
      await performRoomAction('questions', { gameType: roomState.gameType, data });
      ui.customQuestionFields.replaceChildren(buildQuestionFields(roomState.gameType));
      showToast('Anonymous question added and saved!');
    } finally {
      ui.submitCustomQuestionBtn.disabled = false;
    }
  });

  ui.secretAdminTrigger.addEventListener('click', openAdminModal);
  ui.brandMarkBtn.addEventListener('dblclick', openAdminModal);
  ui.adminCloseBtn.addEventListener('click', () => {
    ui.adminModal.classList.add('hidden');
  });
  ui.adminLoginForm.addEventListener('submit', handleAdminLogin);
  ui.adminLogoutBtn.addEventListener('click', handleAdminLogout);
  ui.adminFilterSelect.addEventListener('change', loadAdminQuestions);
  ui.adminRefreshBtn.addEventListener('click', loadAdminQuestions);

  ui.readyToggleBtn.addEventListener('click', () => {
    if (!roomState) return;
    performRoomAction('ready', { ready: !roomState.you.ready });
  });

  ui.startGameBtn.addEventListener('click', () => performRoomAction('start'));
  ui.choiceABtn.addEventListener('click', () => performRoomAction('vote', { choice: 'A' }));
  ui.choiceBBtn.addEventListener('click', () => performRoomAction('vote', { choice: 'B' }));
  ui.nextRoundBtn.addEventListener('click', () => performRoomAction('next'));
  ui.playAgainBtn.addEventListener('click', () => performRoomAction('replay'));

  ui.chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = ui.chatInput.value.trim();
    if (!text) return;
    ui.chatInput.value = '';
    await performRoomAction('chat', { text });
  });

  ui.retrySyncBtn.addEventListener('click', () => {
    connectEvents();
    fetchLatestState();
  });

  window.addEventListener('online', () => {
    if (session) {
      connectEvents();
      fetchLatestState();
    }
  });

  window.addEventListener('offline', () => {
    if (session) {
      setConnectionStatus(true, 'You appear to be offline — waiting for network...');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && session) {
      fetchLatestState();
    }
  });
}

async function init() {
  bindEvents();

  const savedName = sessionStorage.getItem(NAME_KEY);
  if (savedName) ui.displayName.value = savedName;

  const urlParams = new URLSearchParams(window.location.search);
  const invitedRoom = (urlParams.get('room') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  const existing = loadSession();
  if (existing) {
    try {
      const data = await apiRequest(
        `/api/rooms/${encodeURIComponent(existing.roomCode)}/reconnect`,
        'POST',
        {
          playerId: existing.playerId,
          playerToken: existing.playerToken,
        },
      );
      if (data?.syncMode) syncMode = data.syncMode;
      session = existing;
      syncUrlRoomParam(existing.roomCode);
      updateState(data.state);
      connectEvents();
      return;
    } catch (err) {
      if (err.status === 400 || err.status === 401 || err.status === 404 || err.code === 'KICKED') {
        saveSession(null);
      } else {
        session = existing;
        setConnectionStatus(true, 'Reconnecting to your room...');
        connectEvents();
        render();
        return;
      }
    }
  }

  if (invitedRoom) {
    ui.roomCodeInput.value = invitedRoom;
    ui.inviteCodePreview.textContent = invitedRoom;
    ui.inviteNotice.classList.remove('hidden');
  }

  render();
  if (urlParams.get('admin') === '1') {
    openAdminModal();
  }
}

/* ---------------- HIDDEN ADMIN PANEL ---------------- */

function showAdminError(msg) {
  if (!msg) {
    ui.adminError.classList.add('hidden');
    ui.adminError.textContent = '';
    return;
  }
  ui.adminError.textContent = msg;
  ui.adminError.classList.remove('hidden');
}

async function adminRequest(url, method = 'GET', body = null) {
  const opts = {
    method,
    headers: { Accept: 'application/json' },
  };
  if (adminToken) opts.headers.Authorization = `Bearer ${adminToken}`;
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.error?.code;
    throw err;
  }
  return data;
}

function formatQuestionSummary(q) {
  const d = q.data || {};
  if (q.gameType === 'mostlikely' || q.gameType === 'mindmeld') return d.prompt || '';
  if (q.gameType === 'majority') return `${d.prompt} (A: ${d.choiceA} / B: ${d.choiceB})`;
  if (q.gameType === 'bluff') return `${d.prompt} [Answer: ${d.answer}]`;
  if (q.gameType === 'factfiction') return `${d.statement} (${d.answer ? 'True' : 'False'})`;
  if (q.gameType === 'oddword') return `${d.normal} vs ${d.odd} (${d.hint || 'Custom'})`;
  if (q.gameType === 'wavelength') return `${d.left} ↔ ${d.right}`;
  return JSON.stringify(d);
}

function populateAdminFilter() {
  const current = ui.adminFilterSelect.value || 'all';
  const options = [
    { id: 'all', label: 'All Games' },
    { id: 'mostlikely', label: 'Most Likely To' },
    { id: 'majority', label: 'Majority Match' },
    { id: 'mindmeld', label: 'Mind Meld' },
    { id: 'bluff', label: 'Bluff Check' },
    { id: 'factfiction', label: 'Fact or Fiction' },
    { id: 'oddword', label: 'Odd Word Out' },
    { id: 'wavelength', label: 'Wavelength Dial' },
  ];
  ui.adminFilterSelect.replaceChildren(
    ...options.map((o) => {
      const elOpt = createEl('option', '', o.label);
      elOpt.value = o.id;
      if (o.id === current) elOpt.selected = true;
      return elOpt;
    }),
  );
}

async function openAdminModal() {
  showAdminError('');
  populateAdminFilter();
  ui.adminModal.classList.remove('hidden');
  try {
    const s = await adminRequest('/api/admin/session');
    if (s.authenticated) {
      ui.adminLoginForm.classList.add('hidden');
      ui.adminPanelView.classList.remove('hidden');
      ui.adminUserLabel.textContent = `Signed in as ${s.username}`;
      await loadAdminQuestions();
    } else {
      ui.adminLoginForm.classList.remove('hidden');
      ui.adminPanelView.classList.add('hidden');
    }
  } catch (err) {
    showAdminError(err.message);
  }
}

async function handleAdminLogin(e) {
  e.preventDefault();
  showAdminError('');
  ui.adminLoginBtn.disabled = true;
  try {
    const data = await adminRequest('/api/admin/login', 'POST', {
      username: ui.adminUsername.value.trim(),
      password: ui.adminPassword.value,
    });
    adminToken = data.token || '';
    ui.adminPassword.value = '';
    ui.adminLoginForm.classList.add('hidden');
    ui.adminPanelView.classList.remove('hidden');
    ui.adminUserLabel.textContent = `Signed in as ${data.username}`;
    await loadAdminQuestions();
  } catch (err) {
    showAdminError(err.message);
  } finally {
    ui.adminLoginBtn.disabled = false;
  }
}

async function handleAdminLogout() {
  adminToken = '';
  adminEditingId = null;
  try {
    await adminRequest('/api/admin/logout', 'POST');
  } catch {
    // Ignore.
  }
  ui.adminPanelView.classList.add('hidden');
  ui.adminLoginForm.classList.remove('hidden');
}

async function loadAdminQuestions() {
  showAdminError('');
  try {
    const filter = ui.adminFilterSelect.value || 'all';
    const data = await adminRequest(`/api/admin/questions?gameType=${encodeURIComponent(filter)}`);
    renderAdminQuestions(data.questions || []);
  } catch (err) {
    if (err.status === 401) {
      ui.adminPanelView.classList.add('hidden');
      ui.adminLoginForm.classList.remove('hidden');
    }
    showAdminError(err.message);
  }
}

function renderAdminQuestions(questions) {
  if (questions.length === 0) {
    ui.adminQuestionsList.replaceChildren(
      createEl('li', 'muted small', 'No stored custom questions match this filter.'),
    );
    return;
  }

  ui.adminQuestionsList.replaceChildren(
    ...questions.map((q) => {
      const li = createEl('li', 'admin-q-card');
      const head = createEl('div', 'section-row');
      const badges = createEl('div', 'player-identity');
      badges.appendChild(createEl('span', 'badge badge-you', q.gameType));
      if (q.roomCode) badges.appendChild(createEl('span', 'badge badge-wait', `Room ${q.roomCode}`));
      badges.appendChild(
        createEl('span', `badge ${q.enabled ? 'badge-ready' : 'badge-dead'}`, q.enabled ? 'Active' : 'Disabled'),
      );
      head.appendChild(badges);
      li.appendChild(head);

      if (adminEditingId === q.id) {
        const form = createEl('form', 'stack-xs');
        const fields = buildQuestionFields(q.gameType, q.data);
        form.appendChild(fields);
        const actions = createEl('div', 'admin-q-actions');
        const saveBtn = createEl('button', 'btn btn-primary btn-xs', 'Save');
        saveBtn.type = 'submit';
        const cancelBtn = createEl('button', 'btn btn-outline btn-xs', 'Cancel');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', () => {
          adminEditingId = null;
          loadAdminQuestions();
        });
        actions.append(saveBtn, cancelBtn);
        form.appendChild(actions);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            const updatedData = readQuestionFields(fields, q.gameType);
            await adminRequest(`/api/admin/questions/${encodeURIComponent(q.id)}`, 'PATCH', {
              data: updatedData,
            });
            adminEditingId = null;
            await loadAdminQuestions();
          } catch (err) {
            showAdminError(err.message);
          }
        });
        li.appendChild(form);
      } else {
        li.appendChild(createEl('p', 'small', formatQuestionSummary(q)));
        const actions = createEl('div', 'admin-q-actions');

        const editBtn = createEl('button', 'btn btn-outline btn-xs', 'Edit');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => {
          adminEditingId = q.id;
          renderAdminQuestions(questions);
        });

        const toggleBtn = createEl('button', 'btn btn-host-ghost btn-xs', q.enabled ? 'Disable' : 'Enable');
        toggleBtn.type = 'button';
        toggleBtn.addEventListener('click', async () => {
          try {
            await adminRequest(`/api/admin/questions/${encodeURIComponent(q.id)}`, 'PATCH', {
              enabled: !q.enabled,
            });
            await loadAdminQuestions();
          } catch (err) {
            showAdminError(err.message);
          }
        });

        const delBtn = createEl('button', 'btn btn-danger-ghost btn-xs', 'Remove');
        delBtn.type = 'button';
        delBtn.addEventListener('click', async () => {
          try {
            await adminRequest(`/api/admin/questions/${encodeURIComponent(q.id)}`, 'DELETE');
            await loadAdminQuestions();
          } catch (err) {
            showAdminError(err.message);
          }
        });

        actions.append(editBtn, toggleBtn, delBtn);
        li.appendChild(actions);
      }
      return li;
    }),
  );
}

init();
