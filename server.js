'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');

// ============================================================================
// KOLAY DÜZENLENEBİLİR AYARLAR (Render Environment Variables destekli)
// ============================================================================
const TIKTOK_USERNAME = process.env.TIKTOK_USERNAME || 'user2z9ul5v6wa'; // Canlı yayın yapan TikTok kullanıcı adı (@ olmadan)
const TEST_MODE = process.env.TEST_MODE !== undefined ? process.env.TEST_MODE === 'true' : false; // true iken TikTok'a bağlanmaz, ekranda test paneli açılır
const PORT = process.env.PORT || 3000;
const TARGET_SCORE = Number(process.env.TARGET_SCORE) || 3000;
const CELEBRATION_DURATION_MS = 5000;

// ============================================================================
// 5 TAKIM TANIMI VE SABİT 1 COİNLİK HEDİYE EŞLEŞMELERİ
// ============================================================================
const TEAM_ORDER = ['GS', 'FB', 'BJK', 'AMED', 'TS'];

const TEAM_CONFIG = {
  GS: {
    id: 'GS',
    name: 'Galatasaray',
    shortName: 'GS',
    primary: '#A90432',
    secondary: '#FDB912',
    textColor: '#FFFFFF',
    giftLabel: 'Gül (Rose)',
    giftIcon: '🌹',
  },
  FB: {
    id: 'FB',
    name: 'Fenerbahçe',
    shortName: 'FB',
    primary: '#002D72',
    secondary: '#FFED00',
    textColor: '#FFFFFF',
    giftLabel: 'TikTok',
    giftIcon: '🎵',
  },
  BJK: {
    id: 'BJK',
    name: 'Beşiktaş',
    shortName: 'BJK',
    primary: '#111111',
    secondary: '#FFFFFF',
    textColor: '#FFFFFF',
    giftLabel: 'GG',
    giftIcon: '🎮',
  },
  AMED: {
    id: 'AMED',
    name: 'Amedspor',
    shortName: 'AMED',
    primary: '#008000',
    secondary: '#D21034',
    textColor: '#FFFFFF',
    giftLabel: 'Kalp',
    giftIcon: '🫰',
  },
  TS: {
    id: 'TS',
    name: 'Trabzonspor',
    shortName: 'TS',
    primary: '#800000',
    secondary: '#00BFFF',
    textColor: '#FFFFFF',
    giftLabel: 'Dondurma',
    giftIcon: '🍦',
  },
};

// Popüler 1 coinlik TikTok hediyeleri -> Takım eşleşmesi
const FIXED_GIFT_RULES = [
  { teamId: 'GS', keywords: ['rose', 'gül', 'gul'] },
  { teamId: 'FB', keywords: ['tiktok'] },
  { teamId: 'BJK', keywords: ['gg'] },
  { teamId: 'AMED', keywords: ['finger heart', 'kalp', 'heart me', 'heart'] },
  { teamId: 'TS', keywords: ['ice cream', 'dondurma', 'ice cream cone'] },
];

// ============================================================================
// OYUN DURUMU (STATE)
// ============================================================================
const state = {
  round: 1,
  roundActive: true,
  celebration: null,
  teams: {},
  // Her turda takımlara puan kazandıran kullanıcılar: teamId -> Map<uniqueId, contributor>
  contributors: {},
  // Kullanıcının son seçtiği takım: uniqueId -> teamId
  userTeams: new Map(),
  // Hediye streak tekrar sayacı (çift sayımı önlemek için): `${uniqueId}:${giftId}` -> lastCount
  giftStreaks: new Map(),
};

function initTeams() {
  for (const id of TEAM_ORDER) {
    state.teams[id] = {
      ...TEAM_CONFIG[id],
      score: 0,
      trophies: 0,
      topContributor: null,
    };
    state.contributors[id] = new Map();
  }
}
initTeams();

// ============================================================================
// EXPRESS & WEBSOCKET SUNUCUSU
// ============================================================================
const app = express();
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/state', (_req, res) => {
  res.json(getPublicState());
});

app.get('/healthz', (_req, res) => {
  res.status(200).send('ok');
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// Render gibi bulut proxy'lerinin boşta kalan WebSocket bağlantısını koparmaması için 25 sn heartbeat
setInterval(() => {
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.ping();
    }
  }
}, 25000);

function getPublicState() {
  const teams = TEAM_ORDER.map((id) => ({ ...state.teams[id] }));
  return {
    testMode: TEST_MODE,
    tiktokUsername: TIKTOK_USERNAME,
    targetScore: TARGET_SCORE,
    round: state.round,
    roundActive: state.roundActive,
    celebration: state.celebration,
    teams,
  };
}

function broadcast(payload) {
  const serialized = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(serialized);
    }
  }
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'init', data: getPublicState() }));

  ws.on('message', (raw) => {
    if (!TEST_MODE) return;
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'test_action') {
        handleTestAction(msg);
      }
    } catch (err) {
      console.error('WebSocket mesaj hatası:', err.message);
    }
  });
});

// ============================================================================
// YARDIMCI FONKSİYONLAR (TAKIM TESPİTİ, HEDİYE EŞLEŞME, PUANLAMA, TUR SONU)
// ============================================================================
function detectTeamFromMessage(text) {
  if (!text || typeof text !== 'string') return null;
  const normalized = text.toLocaleLowerCase('tr-TR').trim();

  // Önce tam takım kodlarını kelime sınırı ile kontrol et
  const codeRegex = /(^|[^a-zçğıöşü0-9])(gs|fb|bjk|amed|ts)(?=$|[^a-zçğıöşü0-9])/i;
  const codeMatch = normalized.match(codeRegex);
  if (codeMatch) {
    return codeMatch[2].toUpperCase();
  }

  // Alternatif tam isim desteği
  if (/\bgalatasaray\b|\bcimbom\b/.test(normalized)) return 'GS';
  if (/\bfenerbahçe\b|\bfenerbahce\b|\bfener\b/.test(normalized)) return 'FB';
  if (/\bbeşiktaş\b|\bbesiktas\b|\bkartal\b/.test(normalized)) return 'BJK';
  if (/\bamedspor\b/.test(normalized)) return 'AMED';
  if (/\btrabzonspor\b|\btrabzon\b/.test(normalized)) return 'TS';

  return null;
}

function detectTeamFromGiftName(giftName) {
  if (!giftName || typeof giftName !== 'string') return null;
  const normalized = giftName.toLocaleLowerCase('tr-TR').trim();

  for (const rule of FIXED_GIFT_RULES) {
    for (const kw of rule.keywords) {
      if (normalized === kw || normalized.includes(kw)) {
        return rule.teamId;
      }
    }
  }
  return null;
}

function getRandomTeamId() {
  return TEAM_ORDER[Math.floor(Math.random() * TEAM_ORDER.length)];
}

function updateTopContributor(teamId, user, points) {
  if (!user || !user.uniqueId) return;
  const map = state.contributors[teamId];
  const existing = map.get(user.uniqueId) || {
    uniqueId: user.uniqueId,
    nickname: user.nickname || user.uniqueId,
    profilePictureUrl: user.profilePictureUrl || '',
    points: 0,
  };

  existing.points += points;
  if (user.nickname) existing.nickname = user.nickname;
  if (user.profilePictureUrl) existing.profilePictureUrl = user.profilePictureUrl;
  map.set(user.uniqueId, existing);

  const currentTop = state.teams[teamId].topContributor;
  if (!currentTop || existing.points > currentTop.points) {
    state.teams[teamId].topContributor = { ...existing };
  }
}

let celebrationTimer = null;

function awardPoints({ teamId, points, source, user, giftName = null }) {
  if (!state.roundActive) return;
  if (!state.teams[teamId] || points <= 0) return;

  const team = state.teams[teamId];
  team.score = Math.min(TARGET_SCORE, team.score + points);

  updateTopContributor(teamId, user, points);

  broadcast({
    type: 'score',
    data: {
      teamId,
      points,
      newScore: team.score,
      source, // 'chat' | 'like' | 'gift'
      giftName,
      user: {
        uniqueId: user.uniqueId,
        nickname: user.nickname || user.uniqueId,
        profilePictureUrl: user.profilePictureUrl || '',
      },
      topContributor: team.topContributor,
    },
  });

  if (team.score >= TARGET_SCORE) {
    triggerRoundWin(teamId);
  }
}

function triggerRoundWin(winnerTeamId) {
  if (!state.roundActive) return;
  state.roundActive = false;

  const winner = state.teams[winnerTeamId];
  winner.trophies += 1;

  const mvp = winner.topContributor || {
    uniqueId: 'taraftar',
    nickname: `${winner.name} Taraftarı`,
    profilePictureUrl: '',
    points: winner.score,
  };

  state.celebration = {
    round: state.round,
    team: {
      id: winner.id,
      name: winner.name,
      shortName: winner.shortName,
      primary: winner.primary,
      secondary: winner.secondary,
      trophies: winner.trophies,
    },
    mvp,
    durationMs: CELEBRATION_DURATION_MS,
  };

  broadcast({
    type: 'round_win',
    data: {
      celebration: state.celebration,
      teams: TEAM_ORDER.map((id) => ({ ...state.teams[id] })),
    },
  });

  if (celebrationTimer) clearTimeout(celebrationTimer);
  celebrationTimer = setTimeout(() => {
    startNewRound();
  }, CELEBRATION_DURATION_MS);
}

function startNewRound() {
  state.round += 1;
  state.roundActive = true;
  state.celebration = null;
  state.giftStreaks.clear();

  for (const id of TEAM_ORDER) {
    state.teams[id].score = 0;
    state.teams[id].topContributor = null;
    state.contributors[id].clear();
  }

  broadcast({
    type: 'round_reset',
    data: getPublicState(),
  });
}

// ============================================================================
// TEST MODU SİMÜLASYONU
// ============================================================================
const TEST_USERS = [
  { uniqueId: 'aslan_1905', nickname: 'Aslan 1905', initials: 'A5', bg: '#A90432' },
  { uniqueId: 'kanarya_1907', nickname: 'Sarı Kanarya', initials: 'SK', bg: '#002D72' },
  { uniqueId: 'kartal_1903', nickname: 'Kara Kartal', initials: 'KK', bg: '#222222' },
  { uniqueId: 'amed_21', nickname: 'Diyar 21', initials: 'D2', bg: '#008000' },
  { uniqueId: 'firtina_61', nickname: 'Fırtına 61', initials: 'F6', bg: '#800000' },
  { uniqueId: 'tribun_lideri', nickname: 'Tribün Lideri', initials: 'TL', bg: '#4f46e5' },
  { uniqueId: 'canli_destek', nickname: 'Canlı Destek', initials: 'CD', bg: '#0f766e' },
];

function makeAvatarDataUri(initials, bgColor) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bgColor}"/>
        <stop offset="100%" stop-color="#0b1020"/>
      </linearGradient>
    </defs>
    <circle cx="48" cy="48" r="46" fill="url(#g)" stroke="#ffffff" stroke-width="4"/>
    <text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="system-ui, sans-serif" font-size="34" font-weight="800">${initials}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function handleTestAction({ teamId, action, points }) {
  if (!TEAM_CONFIG[teamId]) return;
  const sample = TEST_USERS[Math.floor(Math.random() * TEST_USERS.length)];
  const user = {
    uniqueId: `${sample.uniqueId}_${teamId.toLowerCase()}`,
    nickname: sample.nickname,
    profilePictureUrl: makeAvatarDataUri(sample.initials, TEAM_CONFIG[teamId].primary),
  };

  state.userTeams.set(user.uniqueId, teamId);

  const numericPoints = Number(points) || (action === 'gift' ? 100 : 10);
  const source = action === 'gift' ? 'gift' : 'chat';
  const giftName = source === 'gift' ? TEAM_CONFIG[teamId].giftLabel : null;

  awardPoints({
    teamId,
    points: numericPoints,
    source,
    user,
    giftName,
  });
}

// ============================================================================
// TIKTOK LIVE BAĞLANTISI (TEST_MODE = false İKEN AKTİF)
// ============================================================================
function extractUser(data) {
  const u = data.user || data;
  return {
    uniqueId: u.uniqueId || data.uniqueId || 'anonim',
    nickname: u.nickname || data.nickname || u.uniqueId || 'İzleyici',
    profilePictureUrl:
      u.profilePictureUrl ||
      data.profilePictureUrl ||
      (u.profilePicture && u.profilePicture.url && u.profilePicture.url[0]) ||
      '',
  };
}

let tiktokReconnectTimer = null;
let tiktokConnecting = false;

function scheduleTikTokReconnect(delayMs = 8000) {
  if (tiktokReconnectTimer) return;
  tiktokReconnectTimer = setTimeout(() => {
    tiktokReconnectTimer = null;
    startTikTokConnection();
  }, delayMs);
}

function startTikTokConnection() {
  if (TEST_MODE) {
    console.log('[TEST_MODE] Aktif: TikTok Live bağlantısı devre dışı.');
    return;
  }
  if (tiktokConnecting) return;
  tiktokConnecting = true;

  let TikTokConnector;
  try {
    const pkg = require('tiktok-live-connector');
    TikTokConnector = pkg.TikTokLiveConnection || pkg.WebcastPushConnection;
  } catch (err) {
    tiktokConnecting = false;
    console.error('[TikTok] tiktok-live-connector yüklenemedi:', err.message);
    return;
  }

  const connection = new TikTokConnector(TIKTOK_USERNAME, {
    processInitialData: false,
    enableExtendedGiftInfo: true,
    requestPollingIntervalMs: 1000,
  });

  connection
    .connect()
    .then((connState) => {
      tiktokConnecting = false;
      console.log(`[TikTok] @${TIKTOK_USERNAME} yayınına bağlandı (Room ID: ${connState.roomId})`);
    })
    .catch((err) => {
      tiktokConnecting = false;
      const msg = err && err.message ? err.message : String(err);
      if (msg.includes('Failed to retrieve Room ID')) {
        console.warn(
          `[TikTok] @${TIKTOK_USERNAME} şu an canlı yayında bulunamadı (Room ID alınamadı). Yayın açıldığında otomatik bağlanmak için 8 sn sonra tekrar denenecek...`
        );
      } else {
        console.error(`[TikTok] Bağlantı hatası (@${TIKTOK_USERNAME}):`, msg);
      }
      scheduleTikTokReconnect(8000);
    });

  // 1. YORUM (CHAT): Takım kodu geçiyorsa +2 Puan ve kullanıcının takımını kaydet
  connection.on('chat', (data) => {
    const user = extractUser(data);
    const detectedTeam = detectTeamFromMessage(data.comment);
    if (!detectedTeam) return;

    state.userTeams.set(user.uniqueId, detectedTeam);
    awardPoints({
      teamId: detectedTeam,
      points: 2,
      source: 'chat',
      user,
    });
  });

  // 2. BEĞENİ (LIKE): Kullanıcının seçtiği takım varsa her beğeni +1 Puan
  connection.on('like', (data) => {
    const user = extractUser(data);
    const chosenTeam = state.userTeams.get(user.uniqueId);
    if (!chosenTeam) return;

    const count = Math.max(1, Number(data.likeCount) || 1);
    awardPoints({
      teamId: chosenTeam,
      points: count,
      source: 'like',
      user,
    });
  });

  // 3. HEDİYE (GIFT): Seçili takım > Sabit 1 coinlik hediye eşleşmesi > Rastgele, coin * 25 Puan
  connection.on('gift', (data) => {
    const user = extractUser(data);
    const giftDetails = data.giftDetails || data.extendedGiftInfo || {};
    const giftId = data.giftId || giftDetails.id || data.giftName || 'gift';
    const giftName = data.giftName || giftDetails.giftName || giftDetails.name || 'Hediye';
    const diamondCount = Math.max(
      1,
      Number(data.diamondCount || giftDetails.diamondCount || giftDetails.diamond_count || 1)
    );
    const repeatCount = Math.max(1, Number(data.repeatCount) || 1);
    const isStreakable = data.giftType === 1 || giftDetails.giftType === 1;
    const streakKey = `${user.uniqueId}:${giftId}`;

    let deltaCount = repeatCount;
    if (isStreakable) {
      const prevCount = state.giftStreaks.get(streakKey) || 0;
      deltaCount = Math.max(0, repeatCount - prevCount);
      if (data.repeatEnd) {
        state.giftStreaks.delete(streakKey);
      } else {
        state.giftStreaks.set(streakKey, repeatCount);
      }
      if (deltaCount <= 0) return;
    }

    // Takım belirleme önceliği:
    // 1) Kullanıcının chat'te seçtiği takım
    // 2) Sabit 1 coinlik hediye eşleşmesi (Gül->GS, TikTok->FB, GG->BJK, Kalp->AMED, Dondurma->TS)
    // 3) Rastgele takım
    const chosenTeam =
      state.userTeams.get(user.uniqueId) ||
      detectTeamFromGiftName(giftName) ||
      getRandomTeamId();

    const points = diamondCount * deltaCount * 25;

    awardPoints({
      teamId: chosenTeam,
      points,
      source: 'gift',
      user,
      giftName,
    });
  });

  connection.on('disconnected', () => {
    tiktokConnecting = false;
    console.warn('[TikTok] Bağlantı koptu. 5 saniye içinde yeniden bağlanmayı deneyecek...');
    scheduleTikTokReconnect(5000);
  });

  connection.on('error', (err) => {
    const info = err && err.info ? err.info : '';
    const excMsg = err && err.exception && err.exception.message ? err.exception.message : '';
    if (excMsg.includes('Failed to retrieve Room ID') || info.includes('Failed to retrieve Room ID')) {
      return; // .catch() bloğu zaten temiz mesajla yeniden deniyor
    }
    console.error('[TikTok] Hata:', excMsg || info || err.message || err);
  });
}

// ============================================================================
// SUNUCUYU BAŞLAT
// ============================================================================
server.listen(PORT, () => {
  console.log(`========================================================`);
  console.log(`  TikTok 5 Takım Futbol Yarışı Sunucusu Başlatıldı!`);
  console.log(`  Adres     : http://localhost:${PORT}`);
  console.log(`  TEST_MODE : ${TEST_MODE ? 'AÇIK (Test Paneli Aktif)' : 'KAPALI (Canlı TikTok)'}`);
  console.log(`  Hedef     : ${TARGET_SCORE} Puan`);
  console.log(`========================================================`);
  startTikTokConnection();
});
