'use strict';

(() => {
  // ==========================================================================
  // 1. EKRAN ÖLÇEKLENDİRME (720x1280 9:16 SAHNEYİ HER EKRANA ORANTILI SIĞDIR)
  // ==========================================================================
  const STAGE_W = 720;
  const STAGE_H = 1280;
  const stageEl = document.getElementById('stage');

  function fitStageToViewport() {
    const scale = Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H);
    stageEl.style.transform = `scale(${scale})`;
  }

  window.addEventListener('resize', fitStageToViewport);
  fitStageToViewport();

  // ==========================================================================
  // 2. WEB AUDIO API SES SENTEZLEYİCİ (HARİCİ SES DOSYASI YOK)
  // ==========================================================================
  class StadiumAudio {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.lastTickAt = 0;
    }

    ensureContext() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    setMuted(muted) {
      this.muted = muted;
    }

    // Yorum / beğeni geldiğinde hafif, kulağı yormayan tık sesi
    playChatTick() {
      const nowMs = performance.now();
      if (nowMs - this.lastTickAt < 90) return;
      this.lastTickAt = nowMs;

      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.06);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.07, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.09);
    }

    // Hediye geldiğinde coşkulu stadyum korna + kısa tribün alkışı sentezi
    playGiftHornAndCheer() {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime;

      // 1) Stadyum Korna Akoru (çift sawtooth + lowpass filtre)
      const hornFreqs = [293.66, 440.0, 587.33]; // D4 - A4 - D5 güçlü korna akoru
      const hornFilter = ctx.createBiquadFilter();
      hornFilter.type = 'lowpass';
      hornFilter.frequency.setValueAtTime(1600, now);
      hornFilter.frequency.exponentialRampToValueAtTime(950, now + 0.45);

      const hornMaster = ctx.createGain();
      hornMaster.gain.setValueAtTime(0.001, now);
      hornMaster.gain.linearRampToValueAtTime(0.14, now + 0.04);
      hornMaster.gain.setValueAtTime(0.12, now + 0.25);
      hornMaster.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

      hornFilter.connect(hornMaster);
      hornMaster.connect(ctx.destination);

      for (const freq of hornFreqs) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, now);
        osc.detune.setValueAtTime((Math.random() - 0.5) * 14, now);
        osc.connect(hornFilter);
        osc.start(now);
        osc.stop(now + 0.5);
      }

      // 2) Kısa tribün alkış / tezahürat gürültü katmanı
      this._playCrowdBurst(ctx, now + 0.05, 0.55, 0.08);
    }

    // Tur kazanıldığında şampiyonluk fanfarı + uzun tribün coşkusu
    playChampionFanfare() {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      // C5 - E5 - G5 - C6 zafer fanfarı
      const notes = [
        { freq: 523.25, start: 0.0, dur: 0.16 },
        { freq: 659.25, start: 0.16, dur: 0.16 },
        { freq: 783.99, start: 0.32, dur: 0.18 },
        { freq: 1046.5, start: 0.52, dur: 0.72 },
      ];

      for (const n of notes) {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();

        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(n.freq, now + n.start);
        osc2.frequency.setValueAtTime(n.freq * 0.5, now + n.start);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(2400, now + n.start);

        gain.gain.setValueAtTime(0.001, now + n.start);
        gain.gain.linearRampToValueAtTime(0.16, now + n.start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + n.start + n.dur);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);

        osc1.start(now + n.start);
        osc2.start(now + n.start);
        osc1.stop(now + n.start + n.dur + 0.03);
        osc2.stop(now + n.start + n.dur + 0.03);
      }

      this._playCrowdBurst(ctx, now + 0.25, 1.8, 0.11);
    }

    _playCrowdBurst(ctx, startTime, duration, peakGain) {
      const sampleRate = ctx.sampleRate;
      const frameCount = Math.floor(sampleRate * duration);
      const buffer = ctx.createBuffer(1, frameCount, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < frameCount; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.setValueAtTime(1100, startTime);
      bandpass.Q.setValueAtTime(0.9, startTime);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      noise.connect(bandpass);
      bandpass.connect(gain);
      gain.connect(ctx.destination);

      noise.start(startTime);
      noise.stop(startTime + duration + 0.02);
    }
  }

  const audio = new StadiumAudio();

  // Tarayıcı ses kilidini ilk tıklamada otomatik aç
  const unlockAudioOnce = () => {
    audio.ensureContext();
    window.removeEventListener('pointerdown', unlockAudioOnce);
    window.removeEventListener('keydown', unlockAudioOnce);
  };
  window.addEventListener('pointerdown', unlockAudioOnce);
  window.addEventListener('keydown', unlockAudioOnce);

  const soundToggleBtn = document.getElementById('sound-toggle');
  soundToggleBtn.addEventListener('click', () => {
    audio.setMuted(!audio.muted);
    soundToggleBtn.classList.toggle('muted', audio.muted);
    soundToggleBtn.textContent = audio.muted ? '🔇 Ses Kapalı' : '🔊 Ses Açık';
    if (!audio.muted) audio.playChatTick();
  });

  // ==========================================================================
  // 3. DOM REFERANSLARI VE OYUN DURUMU
  // ==========================================================================
  const modeBadgeEl = document.getElementById('mode-badge');
  const roundNumberEl = document.getElementById('round-number');
  const targetScoreEl = document.getElementById('target-score');
  const trophyBoardEl = document.getElementById('trophy-board');
  const lanesGridEl = document.getElementById('lanes-grid');
  const testPanelEl = document.getElementById('test-panel');
  const testButtonsGridEl = document.getElementById('test-buttons-grid');

  const championOverlayEl = document.getElementById('champion-overlay');
  const confettiLayerEl = document.getElementById('confetti-layer');
  const champRoundTagEl = document.getElementById('champ-round-tag');
  const champCrestEl = document.getElementById('champ-crest');
  const champTeamNameEl = document.getElementById('champ-team-name');
  const champTrophyTotalEl = document.getElementById('champ-trophy-total');
  const mvpAvatarEl = document.getElementById('mvp-avatar');
  const mvpNameEl = document.getElementById('mvp-name');
  const mvpPointsEl = document.getElementById('mvp-points');
  const nextRoundFillEl = document.getElementById('next-round-fill');

  let ws = null;
  let targetScore = 3000;
  let testMode = false;
  let uiBuilt = false;
  const teamEls = {}; // teamId -> DOM element references
  const teamScores = {}; // teamId -> current score

  function makeFallbackAvatar(name, color) {
    const letter = (name || '?').trim().charAt(0).toUpperCase() || '?';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80">
      <circle cx="40" cy="40" r="38" fill="${color || '#334155'}" stroke="#fff" stroke-width="3"/>
      <text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#fff" font-family="system-ui,sans-serif" font-size="32" font-weight="800">${letter}</text>
    </svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  }

  // ==========================================================================
  // 4. ARAYÜZÜ BİR KEZ OLUŞTUR (EVENT-DRIVEN HAFİF DOM)
  // ==========================================================================
  function buildUI(teams) {
    if (uiBuilt) return;
    uiBuilt = true;

    trophyBoardEl.innerHTML = '';
    lanesGridEl.innerHTML = '';
    testButtonsGridEl.innerHTML = '';

    for (const team of teams) {
      // 1) Üst Kupa Kartı
      const trophyCard = document.createElement('div');
      trophyCard.className = 'trophy-card';
      trophyCard.style.setProperty('--team-primary', team.primary);
      trophyCard.style.setProperty('--team-secondary', team.secondary);
      trophyCard.innerHTML = `
        <div class="trophy-team-code">${team.shortName}</div>
        <div class="trophy-count">🏆 <span class="trophy-val">${team.trophies}</span></div>
      `;
      trophyBoardEl.appendChild(trophyCard);

      // 2) Yarış Kulvarı
      const lane = document.createElement('div');
      lane.className = 'lane';
      lane.style.setProperty('--team-primary', team.primary);
      lane.style.setProperty('--team-secondary', team.secondary);
      const badgeExtraClass = team.shortName.length >= 4 ? 'small-text' : '';

      lane.innerHTML = `
        <div class="lane-score-box">
          <div class="lane-score">0</div>
          <div class="lane-percent">0%</div>
        </div>
        <div class="track-area">
          <div class="track-bar-mask">
            <div class="track-bar-fill"></div>
          </div>
          <div class="racer-track">
            <div class="racer-anchor">
              <div class="racer-badge ${badgeExtraClass}">${team.shortName}</div>
            </div>
          </div>
          <div class="bubbles-layer"></div>
        </div>
        <div class="lane-footer">
          <div class="lane-team-name">${team.name}</div>
          <div class="lane-gift-tag">${team.giftIcon} ${team.giftLabel}</div>
        </div>
      `;
      lanesGridEl.appendChild(lane);

      // 3) Test Modu Butonları (Her 5 takım için +10 Yorum ve +100 Hediye)
      const testCol = document.createElement('div');
      testCol.className = 'test-team-col';
      testCol.style.setProperty('--team-primary', team.primary);
      testCol.style.setProperty('--team-secondary', team.secondary);

      const chatBtn = document.createElement('button');
      chatBtn.type = 'button';
      chatBtn.className = 'test-btn';
      chatBtn.textContent = `${team.shortName} +10 Yorum`;
      chatBtn.addEventListener('click', () => sendTestAction(team.id, 'chat', 10));

      const giftBtn = document.createElement('button');
      giftBtn.type = 'button';
      giftBtn.className = 'test-btn gift-btn';
      giftBtn.textContent = `${team.shortName} +100 Hediye`;
      giftBtn.addEventListener('click', () => sendTestAction(team.id, 'gift', 100));

      testCol.appendChild(chatBtn);
      testCol.appendChild(giftBtn);
      testButtonsGridEl.appendChild(testCol);

      teamEls[team.id] = {
        team,
        trophyVal: trophyCard.querySelector('.trophy-val'),
        lane,
        scoreEl: lane.querySelector('.lane-score'),
        percentEl: lane.querySelector('.lane-percent'),
        barFill: lane.querySelector('.track-bar-fill'),
        racerTrack: lane.querySelector('.racer-track'),
        racerAnchor: lane.querySelector('.racer-anchor'),
        racerBadge: lane.querySelector('.racer-badge'),
        bubblesLayer: lane.querySelector('.bubbles-layer'),
      };
    }
  }

  function sendTestAction(teamId, action, points) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'test_action', teamId, action, points }));
  }

  // ==========================================================================
  // 5. GPU TRANSLATEY GÜNCELLEMELERİ VE UÇAN BALONCUKLAR
  // ==========================================================================
  function updateTeamVisual(teamId, score, trophies, pulse = false) {
    const refs = teamEls[teamId];
    if (!refs) return;

    teamScores[teamId] = score;
    const clamped = Math.max(0, Math.min(targetScore, score));
    const ratio = targetScore > 0 ? clamped / targetScore : 0;
    const pct = Math.round(ratio * 100);

    refs.scoreEl.textContent = clamped;
    refs.percentEl.textContent = `${pct}%`;

    if (typeof trophies === 'number') {
      refs.trophyVal.textContent = trophies;
    }

    // İlerleme çubuğu: 0% -> translateY(100%), 100% -> translateY(0%)
    const barOffsetPct = (1 - ratio) * 100;
    refs.barFill.style.transform = `translateY(${barOffsetPct}%)`;

    // Yarışçı ikonu: pist yüksekliğine göre yukarı doğru translateY(-px)
    const trackHeight = refs.racerTrack.clientHeight || 520;
    const usableTravel = Math.max(0, trackHeight - 60);
    const yPx = Math.round(ratio * usableTravel);
    refs.racerAnchor.style.transform = `translate3d(-50%, ${-yPx}px, 0)`;

    if (pulse) {
      refs.racerBadge.classList.remove('pulse');
      // Kısa animasyonu yeniden tetikle
      void refs.racerBadge.offsetWidth;
      refs.racerBadge.classList.add('pulse');
    }

    updateLeaderHighlight();
  }

  function updateLeaderHighlight() {
    let maxScore = 0;
    for (const id of Object.keys(teamScores)) {
      if (teamScores[id] > maxScore) maxScore = teamScores[id];
    }
    for (const id of Object.keys(teamEls)) {
      const isLeader = maxScore > 0 && teamScores[id] === maxScore;
      teamEls[id].lane.classList.toggle('leader', isLeader);
    }
  }

  function spawnScoreBubble({ teamId, points, source, user }) {
    const refs = teamEls[teamId];
    if (!refs) return;

    const layer = refs.bubblesLayer;
    // Yoğun canlı yayında DOM'u hafif tutmak için kulvar başına en fazla 8 aktif baloncuk
    while (layer.childElementCount >= 8) {
      layer.removeChild(layer.firstElementChild);
    }

    const bubble = document.createElement('div');
    const isGift = source === 'gift';
    bubble.className = `score-bubble${isGift ? ' gift-bubble' : ''}`;

    // Hafif yatay dağılım
    const jitter = Math.round((Math.random() - 0.5) * 26);
    bubble.style.left = `calc(50% + ${jitter}px)`;

    if (isGift || (user && user.profilePictureUrl)) {
      const img = document.createElement('img');
      img.className = 'bubble-avatar';
      img.alt = user?.nickname || 'Destekçi';
      img.src =
        (user && user.profilePictureUrl) ||
        makeFallbackAvatar(user?.nickname, refs.team.primary);
      img.onerror = () => {
        img.src = makeFallbackAvatar(user?.nickname, refs.team.primary);
      };
      bubble.appendChild(img);
    }

    const textSpan = document.createElement('span');
    textSpan.textContent = `+${points}`;
    bubble.appendChild(textSpan);

    bubble.addEventListener('animationend', () => bubble.remove(), { once: true });
    layer.appendChild(bubble);
  }

  // ==========================================================================
  // 6. ŞAMPİYONLUK KUTLAMASI VE HAFİF CSS KONFETİ
  // ==========================================================================
  function showCelebration(celebration) {
    if (!celebration) return;
    const { round, team, mvp } = celebration;

    championOverlayEl.style.setProperty('--champ-primary', team.primary);
    championOverlayEl.style.setProperty('--champ-secondary', team.secondary);

    champRoundTagEl.textContent = `${round}. TUR ŞAMPİYONU`;
    champCrestEl.textContent = team.shortName;
    champTeamNameEl.textContent = team.name;
    champTrophyTotalEl.textContent = `Toplam Kupa: 🏆 ${team.trophies}`;

    mvpNameEl.textContent = mvp?.nickname || `${team.name} Taraftarı`;
    mvpPointsEl.textContent = `+${mvp?.points || targetScore} Puan Katkı`;
    mvpAvatarEl.src =
      (mvp && mvp.profilePictureUrl) || makeFallbackAvatar(mvp?.nickname, team.primary);
    mvpAvatarEl.onerror = () => {
      mvpAvatarEl.src = makeFallbackAvatar(mvp?.nickname, team.primary);
    };

    // 5 saniyelik geri sayım çubuğunu sıfırla ve başlat
    nextRoundFillEl.classList.remove('counting');
    void nextRoundFillEl.offsetWidth;
    nextRoundFillEl.classList.add('counting');

    spawnConfetti([team.primary, team.secondary, '#fbbf24', '#ffffff']);
    championOverlayEl.classList.remove('hidden');
  }

  function hideCelebration() {
    championOverlayEl.classList.add('hidden');
    confettiLayerEl.innerHTML = '';
    nextRoundFillEl.classList.remove('counting');
  }

  function spawnConfetti(colors) {
    confettiLayerEl.innerHTML = '';
    const count = 38;
    for (let i = 0; i < count; i++) {
      const piece = document.createElement('span');
      piece.className = 'confetti-piece';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.backgroundColor = colors[i % colors.length];
      piece.style.setProperty('--drift', `${Math.round((Math.random() - 0.5) * 180)}px`);
      piece.style.animationDuration = `${2.2 + Math.random() * 2.3}s`;
      piece.style.animationDelay = `${Math.random() * 0.8}s`;
      confettiLayerEl.appendChild(piece);
    }
  }

  // ==========================================================================
  // 7. STATE UYGULAMA & WEBSOCKET BAĞLANTISI
  // ==========================================================================
  function applyFullState(data) {
    targetScore = data.targetScore || 3000;
    testMode = Boolean(data.testMode);

    roundNumberEl.textContent = data.round || 1;
    targetScoreEl.textContent = targetScore;
    modeBadgeEl.textContent = testMode ? 'TEST MODU' : 'CANLI YAYIN';
    testPanelEl.classList.toggle('hidden', !testMode);

    buildUI(data.teams);

    // Layout yerleştikten sonra translateY konumlarını güncelle
    requestAnimationFrame(() => {
      for (const team of data.teams) {
        updateTeamVisual(team.id, team.score, team.trophies, false);
      }
    });

    if (data.celebration) {
      showCelebration(data.celebration);
    } else {
      hideCelebration();
    }
  }

  function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}`;
    ws = new WebSocket(wsUrl);

    ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'init') {
        applyFullState(msg.data);
      } else if (msg.type === 'score') {
        const { teamId, points, newScore, source, user } = msg.data;
        updateTeamVisual(teamId, newScore, undefined, true);
        spawnScoreBubble({ teamId, points, source, user });

        if (source === 'gift') {
          audio.playGiftHornAndCheer();
        } else {
          audio.playChatTick();
        }
      } else if (msg.type === 'round_win') {
        for (const team of msg.data.teams) {
          updateTeamVisual(team.id, team.score, team.trophies, false);
        }
        audio.playChampionFanfare();
        showCelebration(msg.data.celebration);
      } else if (msg.type === 'round_reset') {
        applyFullState(msg.data);
      }
    });

    ws.addEventListener('close', () => {
      setTimeout(connectWebSocket, 1500);
    });
  }

  connectWebSocket();
})();
