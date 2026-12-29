// Local mock of the Dirtillion game backend.
// It speaks the same WebSocket messages as the real server, but keeps every
// account, guest session, world edit, chat line, leaderboard entry, pack
// item, and piece of gear on this machine. No network requests leave this
// process.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import { buyPack, cleanItems, itemCatalog, itemInfo, itemKinds } from './packs.mjs';
import { ITEM_NAMES } from './item-names.mjs';
import {
  ADMIN_GIFT_VERSION,
  LAYOUT_COUNT,
  STARTER_GIFT_VERSION,
  applyAdminGift,
  applyStarterGift,
  equipItem,
  freeCount,
  giveOpLoadout,
  hitPlan,
  normalizeDug,
  normalizeEquipment,
  normalizeLayouts,
  packDiscount,
  petBagInfo,
  petDef,
  playerLuck,
  saveLayout,
  scrapMany,
  scrapOne,
  setPets,
  starterMe,
  useLayout,
} from './gear.mjs';

// World geometry used by the client's procedural terrain.
const TILE_X = 1_000_000;
const TILE_Y = 1_000_024;
const SURFACE = 24; // rows below this are solid dirt unless removed
const CHUNK_X = 31250; // 1e6 / 32
const CHUNK_Y = 31251; // ceil(1000024 / 32)
const SUB = 32; // client position units per tile

const WORLD_START_LEFT = 1_000_000_000_000;
const SEED_BROKEN = 90_238_000_000; // pretend past digging so the world bar looks real
const BASE_ONLINE = 1024;
const MAX_CHAT = 140;
// How long a teleport request waits for an answer (the same as the client dialog).
const TP_REQUEST_MS = 30_000;
const HUB_VERSION = 1;

// The only admin account. The e-mail names it; the account flag marks it.
export const ADMIN_EMAIL = 'markttsun@gmail.com';
export const ADMIN_NAME = 'Admin';
export const ADMIN_DEFAULT_PASSWORD = 'Admin1234';
const ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

// Starter cave: a small lit pocket at depth ~193,176 where new guests appear.
const HUB_X = 400000;
const HUB_FLOOR = 193200;
const HUB_RECTS = [
  [HUB_X - 16, HUB_FLOOR - 2, HUB_X + 18, HUB_FLOOR - 1], // floor corridor
  [HUB_X - 11, HUB_FLOOR - 5, HUB_X + 12, HUB_FLOOR - 3], // middle shelf
  [HUB_X - 14, HUB_FLOOR - 8, HUB_X + 16, HUB_FLOOR - 6], // upper opening
  [HUB_X + 19, HUB_FLOOR - 3, HUB_X + 27, HUB_FLOOR - 1], // right tunnel
  [HUB_X - 27, HUB_FLOOR - 4, HUB_X - 17, HUB_FLOOR - 1], // left pocket
];

const ADJ = [
  'Sly', 'Jolly', 'Calm', 'Brave', 'Lucky', 'Sunny', 'Quiet', 'Swift',
  'Mellow', 'Clever', 'Merry', 'Bold', 'Gentle', 'Nimble', 'Fuzzy', 'Happy',
];
const NOUN = [
  'Noodle', 'Comet', 'Badger', 'Mole', 'Pebble', 'Otter', 'Falcon', 'Walrus',
  'Cactus', 'Waffle', 'Turnip', 'Gecko', 'Panda', 'Nugget', 'Biscuit', 'Rocket',
  'Acorn', 'Gizmo', 'Pilot',
];

// Seeded leaderboard players and chat regulars.
const BOTS = [
  { id: 31001, name: 'GraniteGreta', cc: 'CA', broken: 6_892_722_450, play: 1_015_962 },
  { id: 31002, name: 'DeepDiggle', cc: 'GB', broken: 5_176_889_301, play: 881_513 },
  { id: 31003, name: 'MoltenMole', cc: 'DE', broken: 3_863_215_740, play: 694_392 },
  { id: 31004, name: 'ClayCallie', cc: 'AU', broken: 3_798_492_970, play: 674_699 },
  { id: 31005, name: 'CoreCrusher', cc: 'BR', broken: 2_923_668_228, play: 674_461 },
  { id: 31006, name: 'ShaleShark', cc: 'JP', broken: 2_603_534_697, play: 589_302 },
  { id: 31007, name: 'PebblePilot', cc: 'FR', broken: 2_587_937_550, play: 505_731 },
  { id: 31008, name: 'QuartzQuinn', cc: 'IN', broken: 1_947_813_986, play: 489_302 },
  { id: 31009, name: 'BedrockBex', cc: 'SE', broken: 1_918_003_489, play: 455_810 },
  { id: 31010, name: 'TerraTinker', cc: 'KR', broken: 1_901_544_481, play: 422_904 },
  { id: 31011, name: 'DirtDevotee', cc: 'MX', broken: 1_420_118_210, play: 398_221 },
  { id: 31012, name: 'SpadeSage', cc: 'ES', broken: 1_118_904_002, play: 377_640 },
];

const COUNTRIES = [
  { cc: 'US', players: 632, dirt: 4_821_736_550 },
  { cc: 'GB', players: 214, dirt: 1_918_400_112 },
  { cc: 'DE', players: 187, dirt: 1_720_445_020 },
  { cc: 'CA', players: 133, dirt: 1_412_603_310 },
  { cc: 'AU', players: 96, dirt: 918_304_421 },
  { cc: 'FR', players: 84, dirt: 726_118_520 },
  { cc: 'BR', players: 91, dirt: 688_231_005 },
  { cc: 'JP', players: 73, dirt: 602_914_881 },
  { cc: 'IN', players: 118, dirt: 590_130_774 },
  { cc: 'SE', players: 41, dirt: 318_230_112 },
  { cc: 'MX', players: 57, dirt: 288_130_410 },
  { cc: 'ES', players: 44, dirt: 244_012_090 },
  { cc: 'KR', players: 38, dirt: 206_310_442 },
  { cc: 'IT', players: 35, dirt: 178_402_911 },
];

const GUILDS = [
  { id: 1, name: 'Ironclad Miners', members: 48, level: 12, dirt: 8_921_300_440 },
  { id: 2, name: 'Dirt Dynasty', members: 45, level: 11, dirt: 7_310_220_110 },
  { id: 3, name: 'Deep Delvers', members: 42, level: 10, dirt: 6_150_220_440 },
  { id: 4, name: 'The Cave Crew', members: 39, level: 9, dirt: 5_320_110_009 },
  { id: 5, name: 'Mole Patrol', members: 36, level: 9, dirt: 4_781_903_320 },
  { id: 6, name: 'Shovel Society', members: 33, level: 8, dirt: 4_022_188_900 },
  { id: 7, name: 'Granite Guardians', members: 30, level: 8, dirt: 3_622_004_900 },
  { id: 8, name: 'Lava Lamp Lads', members: 27, level: 7, dirt: 3_199_442_001 },
  { id: 9, name: 'Clay Company', members: 24, level: 7, dirt: 2_710_340_099 },
  { id: 10, name: 'Bedrock Brigade', members: 21, level: 6, dirt: 2_330_118_720 },
];

// [bot index, message]
const SEED_CHAT = [
  [0, 'morning miners! the spawn cave is looking good today'],
  [1, 'anyone else digging straight down from the hub?'],
  [2, 'just passed 3 billion dirt. my mouse is tired'],
  [3, 'trade? i have a spare shovel and need dirt'],
  [4, 'the grass ledges in here are so nice'],
  [5, 'how deep is everyone right now?'],
];

const CHAT_LOOP = [
  [6, 'tip: hold the mouse on dirt to keep digging'],
  [7, 'who is going for the top 10 today?'],
  [8, 'found a nice pocket of soft dirt below the hub'],
  [9, 'my pickaxe is getting faster, level 4 now'],
  [10, 'hello everyone! new here'],
  [11, 'remember to save dirt for the top packs'],
  [0, 'the cave at spawn is a good place to start'],
  [5, 'just dug a tunnel all the way to the left pocket'],
  [4, 'has anyone tried opening the tools pack yet?'],
  [8, 'welcome to all the new diggers!'],
  [3, 'selling nothing, i need all my dirt'],
  [9, 'back to digging. see you at the bottom'],
  [2, 'offline or online, the dirt never ends'],
  [7, 'grinding for a better shovel, wish me luck'],
];

function shopInfo() {
  return { on: true, guest: true, price: '', test: false, full: false, mine: [], made: [] };
}

const NOT_AVAILABLE = {
  trade: 'Trading is not included in the offline copy.',
  tans: 'Trading is not included in the offline copy.',
  tready: 'Trading is not included in the offline copy.',
  tsay: 'Trading is not included in the offline copy.',
  tcancel: 'Trading is not included in the offline copy.',
  friend: 'Friends are not included in the offline copy.',
  guild: 'Guilds are not included in the offline copy.',
  report: 'Reports are not included in the offline copy.',
  dask: 'Chess is not included in the offline copy.',
  dans: 'Chess is not included in the offline copy.',
  dmove: 'Chess is not included in the offline copy.',
  dresign: 'Chess is not included in the offline copy.',
  sup: 'Support is not included in the offline copy.',
  cc: 'The content creator program is not included in the offline copy.',
};

function nowMs() {
  return Date.now();
}

function chunkKey(col, row) {
  return row * CHUNK_X + col;
}

function chunkCoords(key) {
  return [key % CHUNK_X, Math.floor(key / CHUNK_X)];
}

// Default 32x32 bitmap for a chunk: one bit per tile, 1 = solid dirt.
// This matches the client's own Jf() generator (bit = localY*32 + localX).
function defaultChunk(col, row) {
  const buf = Buffer.alloc(128);
  for (let ly = 0; ly < 32; ly++) {
    const y = row * 32 + ly;
    if (y < SURFACE || y >= TILE_Y) continue;
    for (let lx = 0; lx < 32; lx++) {
      const x = col * 32 + lx;
      if (x < 0 || x >= TILE_X) continue;
      const r = ly * 32 + lx;
      buf[r >> 3] |= 1 << (r & 7);
    }
  }
  return buf;
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function seedChatLog() {
  return SEED_CHAT.map(([i, m]) => ({
    ts: nowMs(),
    from: BOTS[i].name,
    cc: BOTS[i].cc,
    m,
    id: BOTS[i].id,
  }));
}

function freshState() {
  return {
    version: 1,
    nextId: 40000,
    nextAccountId: 1,
    accounts: {},
    brokenTotal: SEED_BROKEN,
    hubVersion: 0,
    world: {},
    sessions: {},
    chatLog: seedChatLog(),
    chatSeq: 900000,
  };
}

function fmtNum(n) {
  return Math.max(0, Math.floor(Number(n) || 0)).toLocaleString('en-US');
}

function dayString(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export class MockBackend {
  constructor({ dataFile, flagsDir, rng, adminPass } = {}) {
    this.dataFile = dataFile || path.join(process.cwd(), '.data', 'mock-state.json');
    this.flagsDir = flagsDir || null;
    this.rng = typeof rng === 'function' ? rng : () => crypto.randomInt(0, 0x1_0000_0000) / 0x1_0000_0000;
    this.adminPass = String(adminPass || process.env.ADMIN_PASSWORD || ADMIN_DEFAULT_PASSWORD);
    this.state = this.loadState();
    this.clients = new Set();
    this.tokensOnline = new Set();
    this.onlineSince = new Map();
    this.tpReqs = new Map();
    this.pose = new Map(); // token -> { vx, vy, f, a } of players in the world
    this.saveTimer = null;
    this.botTimer = null;
    this.botIndex = 0;
    this.closed = false;
    this.petTimer = null;
    this.petEnts = new Map();
    this.adminTokens = new Map();
    this.startedAt = Date.now();

    let changed = this.ensureHub();
    if (this.ensureAdminAccount()) changed = true;
    if (this.migrateSessions()) changed = true;
    if (changed) this.saveNow();
    this.scheduleBotChat();
    this.schedulePetTick();
  }

  // ---------------------------------------------------------------- storage

  loadState() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'));
      if (raw && typeof raw === 'object') {
        const state = {
          version: 1,
          nextId: 40000,
          nextAccountId: 1,
          accounts: {},
          brokenTotal: SEED_BROKEN,
          hubVersion: 0,
          world: {},
          sessions: {},
          chatLog: [],
          chatSeq: 900000,
          ...raw,
        };
        if (typeof raw.world !== 'object' || raw.world === null || Array.isArray(raw.world)) state.world = {};
        if (typeof raw.sessions !== 'object' || raw.sessions === null || Array.isArray(raw.sessions)) state.sessions = {};
        if (typeof raw.accounts !== 'object' || raw.accounts === null || Array.isArray(raw.accounts)) state.accounts = {};
        if (!Number.isFinite(Number(state.nextAccountId))) state.nextAccountId = 1;
        state.nextAccountId = Math.max(1, Math.floor(Number(state.nextAccountId) || 1));
        state.chatLog = Array.isArray(state.chatLog) && state.chatLog.length ? state.chatLog.slice(-60) : seedChatLog();
        if (!Number.isFinite(state.nextId)) state.nextId = 40000;
        if (!Number.isFinite(state.brokenTotal)) state.brokenTotal = SEED_BROKEN;
        if (!Number.isFinite(state.chatSeq)) state.chatSeq = 900000;
        return state;
      }
    } catch {
      // First run or unreadable file: start with a fresh world.
    }
    return freshState();
  }

  scheduleSave() {
    if (this.saveTimer || this.closed) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 150);
  }

  saveNow() {
    try {
      fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
      const tmp = `${this.dataFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state));
      fs.renameSync(tmp, this.dataFile);
    } catch (err) {
      console.error('Mock backend: could not save state:', err.message);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.botTimer) clearTimeout(this.botTimer);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    if (this.petTimer) clearInterval(this.petTimer);
    for (const sess of Object.values(this.state.sessions)) {
      if (this.onlineSince.has(sess.token)) {
        this.accruePetBag(sess, nowMs(), true);
        sess.play = this.playOf(sess);
        sess.lastSeen = nowMs();
      }
    }
    this.onlineSince.clear();
    this.saveNow();
  }

  shutdown() {
    for (const ctx of [...this.clients]) {
      try {
        ctx.ws.close(1001, 'Server shutting down');
      } catch {}
    }
    this.close();
  }

  // ---------------------------------------------------------------- world

  ensureHub() {
    if (this.state.hubVersion === HUB_VERSION) return false;
    for (const [x0, y0, x1, y1] of HUB_RECTS) this.carveRect(x0, y0, x1, y1);
    this.state.hubVersion = HUB_VERSION;
    return true;
  }

  getChunkBuffer(key) {
    const stored = this.state.world[key];
    if (typeof stored === 'string') {
      const buf = Buffer.from(stored, 'base64');
      if (buf.length === 128) return buf;
    }
    const [col, row] = chunkCoords(key);
    return defaultChunk(col, row);
  }

  carveTile(x, y) {
    if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
    if (x < 0 || y < 0 || x >= TILE_X || y >= TILE_Y) return false;
    const col = Math.floor(x / 32);
    const row = Math.floor(y / 32);
    const key = chunkKey(col, row);
    const buf = this.getChunkBuffer(key);
    const r = (y - row * 32) * 32 + (x - col * 32);
    const byte = r >> 3;
    const mask = 1 << (r & 7);
    if (!(buf[byte] & mask)) return false;
    buf[byte] &= ~mask;
    this.state.world[key] = buf.toString('base64');
    return true;
  }

  carveRect(x0, y0, x1, y1) {
    let count = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (this.carveTile(x, y)) count++;
      }
    }
    return count;
  }

  // ---------------------------------------------------------------- players

  playOf(sess) {
    const extra = this.onlineSince.has(sess.token) ? Math.floor((nowMs() - this.onlineSince.get(sess.token)) / 1000) : 0;
    return Math.max(0, Math.floor(Number(sess.play) || 0) + extra);
  }

  onlineCount() {
    return BASE_ONLINE + Math.max(0, this.tokensOnline.size - 1);
  }

  leftCount() {
    return Math.max(0, WORLD_START_LEFT - this.state.brokenTotal);
  }

  gMessage() {
    return { t: 'g', left: this.leftCount(), on: this.onlineCount() };
  }

  ccFromLang(lang) {
    const m = /[-_]([A-Za-z]{2})$/.exec(String(lang || ''));
    const cc = m ? m[1].toUpperCase() : 'US';
    if (this.flagsDir) {
      try {
        if (!fs.existsSync(path.join(this.flagsDir, `${cc.toLowerCase()}.svg`))) return 'US';
      } catch {}
    }
    return cc;
  }

  newName() {
    const used = new Set();
    for (const s of Object.values(this.state.sessions)) used.add(String(s.name).toLowerCase());
    for (const a of this.accountsList()) used.add(String(a.name).toLowerCase());
    for (const b of BOTS) used.add(b.name.toLowerCase());
    for (let i = 0; i < 200; i++) {
      const name = `${ADJ[crypto.randomInt(ADJ.length)]}${NOUN[crypto.randomInt(NOUN.length)]}${crypto.randomInt(10, 100)}*`;
      if (!used.has(name.toLowerCase())) return name;
    }
    return `Digger${this.state.nextId}*`;
  }

  pruneSessions(keepToken) {
    const tokens = Object.keys(this.state.sessions);
    if (tokens.length <= 500) return;
    let remove = tokens.length - 400;
    // Account sessions stay, even while their player is offline.
    const offline = tokens
      .filter((t) => t !== keepToken && !this.tokensOnline.has(t) && this.state.sessions[t].guest !== false)
      .sort((a, b) => (Number(this.state.sessions[a].lastSeen) || 0) - (Number(this.state.sessions[b].lastSeen) || 0));
    for (const t of offline) {
      if (remove <= 0) break;
      delete this.state.sessions[t];
      this.pose.delete(t);
      remove -= 1;
    }
  }

  spawnPoint(id) {
    const slot = ((id % 9) + 9) % 9; // -4 .. +4 along the hub floor
    const xTile = HUB_X + (slot - 4) + 0.5;
    return { x: Math.round(xTile * SUB), y: Math.round((HUB_FLOOR - 0.44) * SUB) };
  }

  allPlayers() {
    const out = BOTS.map((b) => ({
      key: `bot:${b.id}`,
      id: b.id,
      name: b.name,
      cc: b.cc,
      broken: b.broken,
      play: b.play,
      bot: true,
    }));
    for (const sess of Object.values(this.state.sessions)) {
      const me = sess.me || {};
      out.push({
        key: sess.token,
        id: sess.id,
        name: sess.name,
        cc: sess.cc || 'US',
        broken: Math.max(0, Math.floor(Number(me.broken) || 0)),
        play: this.playOf(sess),
        bot: false,
        guest: sess.guest !== false,
      });
    }
    return out;
  }

  playerBoard(kind, me, ccFilter = '') {
    const list = this.allPlayers().filter((p) => (kind === 'b' ? p.broken : p.play) > 0);
    const filtered = ccFilter ? list.filter((p) => p.cc === ccFilter) : list;
    filtered.sort((a, b) => {
      const d = kind === 'b' ? b.broken - a.broken : b.play - a.play;
      return d || a.name.localeCompare(b.name);
    });
    const rows = filtered.map((p) => [p.name, p.cc, 0, kind === 'b' ? p.broken : Math.floor(p.play)]);
    const idx = filtered.findIndex((p) => p.key === me.token);
    return {
      rows,
      total: rows.length,
      rank: idx >= 0 ? idx + 1 : 0,
      mine: idx >= 0 ? (kind === 'b' ? filtered[idx].broken : Math.floor(filtered[idx].play)) : 0,
      cc: ccFilter,
    };
  }

  countryBoard(me) {
    const map = new Map(COUNTRIES.map((c) => [c.cc, { ...c }]));
    for (const sess of Object.values(this.state.sessions)) {
      const cc = sess.cc || 'US';
      if (!map.has(cc)) map.set(cc, { cc, players: 0, dirt: 0 });
      const row = map.get(cc);
      row.players += 1;
      row.dirt += Math.max(0, Math.floor(Number(sess.me?.broken) || 0));
    }
    const list = [...map.values()].sort((a, b) => b.dirt - a.dirt || a.cc.localeCompare(b.cc));
    const rows = list.map((c) => [c.cc, c.cc, c.players, c.dirt]);
    const idx = list.findIndex((c) => c.cc === me.cc);
    const mine = idx >= 0 ? list[idx].dirt : 0;
    return {
      rows,
      total: rows.length,
      rank: idx >= 0 && mine > 0 ? idx + 1 : 0,
      mine,
      cc: me.cc,
    };
  }

  guildBoard() {
    const list = GUILDS.slice().sort((a, b) => b.dirt - a.dirt);
    return {
      rows: list.map((g) => [g.name, '', g.members, g.dirt]),
      x: list.map((g) => [g.id, g.level]),
      total: list.length,
      rank: 0,
      mine: 0,
    };
  }

  // ---------------------------------------------------------------- accounts

  accountsList() {
    return Object.values(this.state.accounts || {});
  }

  findAccountByName(name) {
    const want = String(name || '').toLowerCase();
    return this.accountsList().find((a) => String(a.name).toLowerCase() === want) || null;
  }

  findAccountByEmail(email) {
    const want = String(email || '').toLowerCase();
    return this.accountsList().find((a) => a.email && String(a.email).toLowerCase() === want) || null;
  }

  findAccountByLogin(who) {
    const s = String(who || '').trim();
    if (!s) return null;
    return s.includes('@') ? this.findAccountByEmail(s) : this.findAccountByName(s);
  }

  nameTaken(name) {
    const want = String(name || '').toLowerCase();
    if (this.accountsList().some((a) => String(a.name).toLowerCase() === want)) return true;
    return Object.values(this.state.sessions).some((s) => String(s.name).toLowerCase() === want);
  }

  emailTaken(email) {
    const want = String(email || '').toLowerCase();
    return this.accountsList().some((a) => a.email && String(a.email).toLowerCase() === want);
  }

  cleanAccountName(raw) {
    const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (name.length < 3 || name.length > 16) return null;
    if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{1,14}[A-Za-z0-9_.-]$/.test(name)) return null;
    return name;
  }

  validEmail(raw) {
    const email = String(raw || '').trim();
    return email.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  hashPass(pass, salt = crypto.randomBytes(16).toString('hex')) {
    const hash = crypto.scryptSync(String(pass), salt, 32).toString('hex');
    return { salt, hash };
  }

  checkPass(account, pass) {
    if (!account || !account.passHash || !account.salt) return false;
    try {
      const hash = crypto.scryptSync(String(pass), account.salt, 32);
      const want = Buffer.from(account.passHash, 'hex');
      return hash.length === want.length && crypto.timingSafeEqual(hash, want);
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- admin account

  isAdminAccount(acc) {
    return !!(acc && acc.admin === true);
  }

  isAdminSession(sess) {
    if (!sess) return false;
    if (sess.admin === true) return true;
    return sess.guest === false && this.isAdminAccount(this.state.accounts[sess.accountId]);
  }

  uniqueAdminName() {
    if (!this.nameTaken(ADMIN_NAME)) return ADMIN_NAME;
    for (let i = 2; i < 100; i += 1) {
      const name = `${ADMIN_NAME}${i}`;
      if (!this.nameTaken(name)) return name;
    }
    return `${ADMIN_NAME}${crypto.randomInt(100, 1000)}`;
  }

  // Make sure the admin account (e-mail markttsun@gmail.com) and its player
  // session exist. If a regular account already used that e-mail, promote it.
  ensureAdminAccount() {
    let changed = false;
    const now = nowMs();
    let acc = this.findAccountByEmail(ADMIN_EMAIL) || this.accountsList().find((a) => this.isAdminAccount(a));
    if (!acc) {
      const id = String(this.state.nextAccountId++);
      const { salt, hash } = this.hashPass(this.adminPass);
      acc = {
        id,
        name: this.uniqueAdminName(),
        email: ADMIN_EMAIL,
        salt,
        passHash: hash,
        token: '',
        created: now,
        admin: true,
      };
      this.state.accounts[id] = acc;
      changed = true;
    } else {
      if (!this.isAdminAccount(acc)) {
        // Promote an older account that used the admin e-mail, with the configured admin password.
        acc.admin = true;
        const { salt, hash } = this.hashPass(this.adminPass);
        acc.salt = salt;
        acc.passHash = hash;
        acc.resetToken = null;
        acc.resetUntil = 0;
        changed = true;
      }
      if (String(acc.email || '').toLowerCase() !== ADMIN_EMAIL) {
        acc.email = ADMIN_EMAIL;
        changed = true;
      }
    }
    let sess = acc.token ? this.state.sessions[acc.token] : null;
    if (!sess || !Number.isFinite(Number(sess.id))) {
      const token = crypto.randomBytes(24).toString('base64url');
      const id = this.state.nextId++;
      const pos = this.spawnPoint(id);
      sess = {
        token,
        id,
        name: acc.name,
        cc: 'US',
        guest: false,
        accountId: acc.id,
        email: acc.email,
        admin: true,
        tpoff: false,
        tradeoff: false,
        play: 0,
        x: pos.x,
        y: pos.y,
        me: starterMe(now, { admin: true }),
        gift: STARTER_GIFT_VERSION,
        adminGift: ADMIN_GIFT_VERSION,
        lays: normalizeLayouts(null),
        brkBy: {},
        created: now,
        lastSeen: now,
      };
      this.state.sessions[token] = sess;
      acc.token = token;
      changed = true;
    } else {
      if (sess.guest !== false) { sess.guest = false; changed = true; }
      if (sess.accountId !== acc.id) { sess.accountId = acc.id; changed = true; }
      if (sess.name !== acc.name) { sess.name = acc.name; changed = true; }
      if (sess.email !== acc.email) { sess.email = acc.email; changed = true; }
      if (sess.admin !== true) { sess.admin = true; changed = true; }
      this.normalizeSession(sess);
      if ((Number(sess.gift) || 0) < STARTER_GIFT_VERSION) { sess.gift = STARTER_GIFT_VERSION; changed = true; }
      if (applyAdminGift(sess)) changed = true;
    }
    return changed;
  }

  // Keep an account session in sync with its account: admin flag and e-mail.
  applySessionRole(sess) {
    const acc = sess.guest === false ? this.state.accounts[sess.accountId] : null;
    const admin = this.isAdminAccount(acc);
    sess.admin = admin;
    if (acc) {
      if (sess.email !== (acc.email || '')) sess.email = acc.email || '';
      if (acc.token !== sess.token) acc.token = sess.token;
    }
    return admin;
  }

  // Normalize a session and apply the gift rules for its role. Only the admin
  // gets the 100 million dirt and the OP loadout; the old free dirt and OP
  // items are taken back from other sessions.
  prepareSession(sess) {
    this.normalizeSession(sess);
    const admin = this.applySessionRole(sess);
    if (admin) {
      if ((Number(sess.gift) || 0) < STARTER_GIFT_VERSION) sess.gift = STARTER_GIFT_VERSION;
      applyAdminGift(sess);
    } else {
      applyStarterGift(sess);
    }
    return admin;
  }

  // Run the normalizer and gift rules on every saved session at startup.
  migrateSessions() {
    let changed = false;
    const snap = (s) => JSON.stringify({
      gift: s.gift, adminGift: s.adminGift, admin: s.admin, guest: s.guest, email: s.email,
      items: s.me && s.me.items, tool: s.me && s.me.tool, worn: s.me && s.me.worn, active: s.me && s.me.active, dirt: s.me && s.me.dirt,
    });
    for (const sess of Object.values(this.state.sessions)) {
      if (!sess || typeof sess !== 'object' || !Number.isFinite(Number(sess.id))) continue;
      const before = snap(sess);
      this.prepareSession(sess);
      if (snap(sess) !== before) changed = true;
    }
    return changed;
  }

  // ---------------------------------------------------------------- sessions and gear

  normalizeSession(sess) {
    const now = nowMs();
    const me = sess.me;
    me.items = cleanItems(me.items);
    me.dirt = Math.max(0, Math.floor(Number(me.dirt) || 0));
    me.life = Math.max(0, Math.floor(Number(me.life) || 0));
    me.broken = Math.max(0, Math.floor(Number(me.broken) || 0));
    me.opened = Math.max(0, Math.floor(Number(me.opened) || 0));
    me.petStore = Math.max(0, Number(me.petStore) || 0);
    me.petHaul = Math.max(0, Math.floor(Number(me.petHaul) || 0));
    if (!Number.isFinite(Number(me.petT))) me.petT = now;
    me.dug = normalizeDug(me.dug);
    normalizeEquipment(me);
    sess.lays = normalizeLayouts(sess.lays);
    sess.guest = sess.guest !== false;
    sess.cc = String(sess.cc || 'US').toUpperCase();
    sess.tpoff = sess.tpoff === true;
    sess.tradeoff = sess.tradeoff === true;
    sess.play = Math.max(0, Math.floor(Number(sess.play) || 0));
    sess.nameNext = Math.max(0, Math.floor(Number(sess.nameNext) || 0));
    const by = {};
    if (sess.brkBy && typeof sess.brkBy === 'object' && !Array.isArray(sess.brkBy)) {
      for (const [key, n] of Object.entries(sess.brkBy)) {
        const v = Math.floor(Number(n));
        if (v > 0) by[String(key)] = v;
      }
    }
    if (!Object.keys(by).length && me.broken > 0) by.hand = me.broken;
    sess.brkBy = by;
    if (!Number.isFinite(Number(sess.x)) || !Number.isFinite(Number(sess.y))) {
      const pos = this.spawnPoint(Number(sess.id));
      sess.x = pos.x;
      sess.y = pos.y;
    }
  }

  sendSession(sess, obj) {
    for (const c of this.clients) {
      if (c.player === sess) this.send(c.ws, obj);
    }
  }

  // Take this socket away from its session. If it was the last tab, the
  // session goes offline (time played stops, pet entities leave).
  detachClient(ctx) {
    const sess = ctx.player;
    if (!sess) return;
    ctx.player = null;
    const stillHere = [...this.clients].some((c) => c.player === sess);
    if (stillHere) return;
    this.accruePetBag(sess, nowMs(), this.tokensOnline.has(sess.token));
    sess.play = this.playOf(sess);
    sess.lastSeen = nowMs();
    this.onlineSince.delete(sess.token);
    this.tokensOnline.delete(sess.token);
    this.tpReqs.delete(sess.token);
    this.announceLeave(sess);
    this.pose.delete(sess.token);
    this.removePetEntities(sess);
  }

  // ---------------------------------------------------------------- pets

  // Add dirt to the pet bag for the time since petT. Time while the game is
  // open uses the online rate; time away uses the away bonuses (client Ph).
  accruePetBag(sess, now = nowMs(), online = true) {
    const me = sess && sess.me;
    if (!me) return;
    const info = petBagInfo(me, online);
    const last = Number.isFinite(Number(me.petT)) ? Number(me.petT) : now;
    const dt = Math.max(0, Math.min(30 * 24 * 3600 * 1000, now - last)) / 1000;
    me.petT = now;
    if (!(info.rate > 0) || !(info.cap > 0)) {
      me.petStore = 0;
      return;
    }
    const have = Math.max(0, Number(me.petStore) || 0);
    // A long time away can fill the bag above the online cap (the away rate
    // is higher). Keep that dirt until it is summoned: online time only
    // stops adding once the bag is full.
    me.petStore = Math.max(have, Math.min(info.cap, have + info.rate * dt));
  }

  petBagFor(sess) {
    const info = petBagInfo(sess.me, true);
    return {
      t: 'bag',
      n: Math.max(0, Math.floor(Number(sess.me.petStore) || 0)),
      cap: Math.max(0, Math.floor(info.cap)),
      asleep: false,
    };
  }

  petWire(p) {
    return { e: p.e, p: p.p, o: p.o, oid: p.oid, nm: p.nm, su: 0 };
  }

  petActWire(p) {
    return [p.e, p.x, p.y, p.tx, p.ty, p.act, p.ms];
  }

  petHome(p, sess) {
    const bx = Math.floor((Number(sess.x) || 0) / SUB);
    const by = Math.floor((Number(sess.y) || 0) / SUB);
    const ox = ((p.slot % 5) - 2) * 2;
    const oy = p.slot >= 5 ? (Math.floor(p.slot / 5) % 2 ? 1 : -1) : 0;
    return {
      x: Math.max(0, Math.min(TILE_X - 1, bx + ox)),
      y: Math.max(0, Math.min(TILE_Y - 1, by + oy)),
    };
  }

  // Match this session's pet entities to its active pets. Removed pets leave
  // with "el"; new pets arrive with "ej" and "ea". An entity id ends in the
  // pet slot number, as the client expects (e % 32 == slot).
  syncPetEntities(sess) {
    const wanted = new Map();
    if (this.tokensOnline.has(sess.token) && Array.isArray(sess.me.active)) {
      sess.me.active.forEach((petId, slot) => {
        const def = petDef(petId);
        if (def && slot < 32) wanted.set(Number(sess.id) * 32 + slot, { petId, slot, def });
      });
    }
    const gone = [];
    for (const [e, p] of [...this.petEnts]) {
      if (p.token !== sess.token) continue;
      const w = wanted.get(e);
      if (!w || w.petId !== p.p) {
        this.petEnts.delete(e);
        gone.push(e);
      }
    }
    const added = [];
    for (const [e, w] of wanted) {
      let p = this.petEnts.get(e);
      const nm = w.def.name || 'Pet';
      if (!p) {
        const home = this.petHome({ slot: w.slot }, sess);
        p = {
          e,
          p: w.petId,
          o: sess.name,
          oid: sess.id,
          nm,
          token: sess.token,
          slot: w.slot,
          x: home.x,
          y: home.y,
          tx: home.x,
          ty: home.y,
          act: w.def.fly ? 5 : 0,
          ms: 900,
        };
        this.petEnts.set(e, p);
        added.push(p);
      } else if (p.o !== sess.name || p.nm !== nm) {
        p.o = sess.name;
        p.nm = nm;
        added.push(p);
      }
    }
    if (gone.length) this.broadcast({ t: 'el', e: gone });
    if (added.length) {
      this.broadcast({ t: 'ej', e: added.map((p) => this.petWire(p)) });
      this.broadcast({ t: 'ea', a: added.flatMap((p) => this.petActWire(p)) });
    }
  }

  removePetEntities(sess) {
    const gone = [];
    for (const [e, p] of [...this.petEnts]) {
      if (p.token === sess.token) {
        this.petEnts.delete(e);
        gone.push(e);
      }
    }
    if (gone.length) this.broadcast({ t: 'el', e: gone });
  }

  schedulePetTick() {
    if (this.closed) return;
    this.petTimer = setInterval(() => this.petTick(), 1000);
    if (this.petTimer.unref) this.petTimer.unref();
  }

  // Once a second: add pet bag dirt for every online player and send the bag
  // to their tabs, then move the pets near their owners.
  petTick(now = nowMs()) {
    const byToken = new Map();
    for (const ctx of this.clients) {
      if (!ctx.player) continue;
      let tabs = byToken.get(ctx.player.token);
      if (!tabs) {
        tabs = [];
        byToken.set(ctx.player.token, tabs);
      }
      tabs.push(ctx);
    }
    if (!byToken.size) return;
    const acts = [];
    for (const [token, tabs] of byToken) {
      const sess = tabs[0].player;
      if (!sess || !sess.me) continue;
      this.accruePetBag(sess, now, true);
      const bag = this.petBagFor(sess);
      for (const ctx of tabs) this.send(ctx.ws, bag);
      for (const p of this.petEnts.values()) {
        if (p.token !== token) continue;
        p.x = p.tx;
        p.y = p.ty;
        const home = this.petHome(p, sess);
        p.tx = home.x;
        p.ty = home.y;
        const def = petDef(p.p);
        p.act = def && def.fly ? 5 : (p.tx !== p.x || p.ty !== p.y ? 1 : 0);
        p.ms = 900;
        acts.push(...this.petActWire(p));
      }
    }
    if (acts.length) this.broadcast({ t: 'ea', a: acts });
  }

  // ---------------------------------------------------------------- gear actions

  handleEquip(ctx, msg) {
    const sess = ctx.player;
    const res = equipItem(sess.me, msg.id);
    if (!res.ok) {
      this.toast(ctx.ws, res.toast);
      return;
    }
    const now = nowMs();
    if (res.patch.worn) this.accruePetBag(sess, now, true);
    Object.assign(sess.me, res.patch);
    this.sendSession(sess, { t: 'me', me: res.patch });
    this.announcePlayer(sess);
    if (res.patch.worn) {
      sess.me.petT = now;
      this.sendSession(sess, this.petBagFor(sess));
    }
    this.scheduleSave();
  }

  handleScrap(ctx, msg) {
    const sess = ctx.player;
    this.finishScrap(ctx, sess, scrapOne(sess.me, msg.id, msg.n ?? 1));
  }

  handleScraps(ctx, msg) {
    const sess = ctx.player;
    this.finishScrap(ctx, sess, scrapMany(sess.me, msg.items));
  }

  finishScrap(ctx, sess, res) {
    if (!res.ok) {
      this.toast(ctx.ws, res.toast);
      return;
    }
    sess.me.dirt = res.dirt;
    sess.me.items = res.items;
    this.sendSession(sess, { t: 'me', me: { dirt: res.dirt, items: res.items } });
    this.scheduleSave();
  }

  handlePets(ctx, msg) {
    const sess = ctx.player;
    const res = setPets(sess.me, msg.a);
    if (!res.ok) {
      this.toast(ctx.ws, res.toast);
      return;
    }
    const now = nowMs();
    this.accruePetBag(sess, now, true);
    sess.me.active = res.patch.active;
    sess.me.petT = now;
    this.sendSession(sess, { t: 'me', me: { active: sess.me.active } });
    this.sendSession(sess, this.petBagFor(sess));
    this.syncPetEntities(sess);
    this.scheduleSave();
  }

  handleSummon(ctx) {
    const sess = ctx.player;
    const now = nowMs();
    this.accruePetBag(sess, now, true);
    const hauled = Math.max(0, Math.floor(Number(sess.me.petStore) || 0));
    if (hauled <= 0) {
      this.toast(ctx.ws, 'Your pets have not found any dirt yet.');
      return;
    }
    sess.me.dirt = Math.max(0, Math.floor(Number(sess.me.dirt) || 0)) + hauled;
    sess.me.petHaul = Math.max(0, Math.floor(Number(sess.me.petHaul) || 0)) + hauled;
    sess.me.petStore = 0;
    sess.me.petT = now;
    this.sendSession(sess, { t: 'haul', d: sess.me.dirt, n: hauled, mul: 1 });
    this.sendSession(sess, this.petBagFor(sess));
    this.scheduleSave();
  }

  handleLay(ctx, msg) {
    const sess = ctx.player;
    const op = String(msg.op || '');
    if (op === 'save') {
      const res = saveLayout(sess.me, sess.lays, msg.i);
      if (!res.ok) {
        this.toast(ctx.ws, res.toast);
        return;
      }
      sess.lays = res.layouts;
      this.sendSession(sess, { t: 'lays', l: sess.lays, n: LAYOUT_COUNT });
      this.scheduleSave();
      return;
    }
    if (op === 'use') {
      const res = useLayout(sess.me, sess.lays, msg.i);
      if (!res.ok) {
        this.toast(ctx.ws, res.toast);
        return;
      }
      const now = nowMs();
      this.accruePetBag(sess, now, true);
      Object.assign(sess.me, res.patch);
      sess.me.petT = now;
      this.sendSession(sess, { t: 'me', me: res.patch });
      this.announcePlayer(sess);
      this.sendSession(sess, this.petBagFor(sess));
      this.syncPetEntities(sess);
      this.scheduleSave();
      return;
    }
    this.toast(ctx.ws, 'That layout action is not known.');
  }

  // ---------------------------------------------------------------- account actions

  handleSecure(ctx, msg) {
    const sess = ctx.player;
    if (sess.guest === false) {
      this.toast(ctx.ws, 'You are already signed in.');
      return;
    }
    const name = this.cleanAccountName(msg.name);
    if (!name) {
      this.toast(ctx.ws, 'A name: 3 to 16 letters, digits, spaces, . _ or -.');
      return;
    }
    const pass = String(msg.pass ?? '');
    if (pass.length < 6) {
      this.toast(ctx.ws, 'The password needs at least 6 characters.');
      return;
    }
    if (pass.length > 200) {
      this.toast(ctx.ws, 'That password is too long.');
      return;
    }
    const email = String(msg.email ?? '').trim();
    if (email && !this.validEmail(email)) {
      this.toast(ctx.ws, 'Type a valid e-mail address.');
      return;
    }
    if (email && email.toLowerCase() === ADMIN_EMAIL) {
      this.toast(ctx.ws, 'That e-mail belongs to the admin account.');
      return;
    }
    if (this.nameTaken(name)) {
      this.toast(ctx.ws, 'That name is already taken.');
      return;
    }
    if (email && this.emailTaken(email)) {
      this.toast(ctx.ws, 'That e-mail is already used.');
      return;
    }
    const now = nowMs();
    const id = String(this.state.nextAccountId++);
    const { salt, hash } = this.hashPass(pass);
    this.state.accounts[id] = { id, name, email, salt, passHash: hash, token: sess.token, created: now, admin: false };
    sess.accountId = id;
    sess.name = name;
    sess.email = email;
    sess.guest = false;
    sess.admin = false;
    sess.nameNext = 0;
    this.sendSession(sess, { t: 'toast', m: `Account created. Welcome, ${name}!` });
    // Every open tab gets a fresh welcome so the guest badge goes away.
    for (const c of this.clients) {
      if (c.player === sess) this.bootstrap(c, true);
    }
    this.announcePlayer(sess);
    this.broadcastG();
    this.scheduleSave();
  }

  handleLogin(ctx, msg) {
    const sess = ctx.player;
    if (sess.guest === false) {
      this.toast(ctx.ws, 'Sign out before you sign in to another account.');
      return;
    }
    const acc = this.findAccountByLogin(msg.name);
    if (!acc || !this.checkPass(acc, msg.pass)) {
      this.toast(ctx.ws, 'Wrong name or password.');
      return;
    }
    if (this.isAdminAccount(acc)) this.ensureAdminAccount();
    const target = this.state.sessions[acc.token];
    if (!target) {
      this.toast(ctx.ws, 'That account could not be opened.');
      return;
    }
    const now = nowMs();
    const wasOnline = this.tokensOnline.has(target.token);
    const old = target.me && typeof target.me === 'object' ? target.me : {};
    target.me = { ...starterMe(Number.isFinite(Number(old.petT)) ? Number(old.petT) : now), ...old };
    this.prepareSession(target);
    // Time while signed out counts toward the pet bag.
    this.accruePetBag(target, now, wasOnline);
    this.detachClient(ctx);
    ctx.player = target;
    if (!wasOnline) this.onlineSince.set(target.token, now);
    this.tokensOnline.add(target.token);
    target.lastSeen = now;
    this.bootstrap(ctx, true);
    this.syncPetEntities(target);
    if (wasOnline) this.announcePlayer(target);
    else this.announceJoin(target);
    this.broadcastG();
    this.scheduleSave();
  }

  handleLogout(ctx) {
    const sess = ctx.player;
    if (!sess) return;
    if (sess.guest !== false) {
      this.toast(ctx.ws, 'You are not signed in.');
      return;
    }
    // The client drops its saved token and reloads as a new guest. The
    // account session stays so you can log in again later.
    this.detachClient(ctx);
    this.broadcastG();
    this.scheduleSave();
  }

  handleEmail(ctx, msg) {
    const sess = ctx.player;
    const acc = sess.guest === false ? this.state.accounts[sess.accountId] : null;
    if (!acc) {
      this.toast(ctx.ws, 'Make an account first.');
      return;
    }
    const email = String(msg.email ?? '').trim();
    if (!this.validEmail(email)) {
      this.toast(ctx.ws, 'Type a valid e-mail address.');
      return;
    }
    if (!this.checkPass(acc, msg.pass)) {
      this.toast(ctx.ws, 'Wrong password.');
      return;
    }
    if (this.isAdminAccount(acc) && email.toLowerCase() !== ADMIN_EMAIL) {
      this.toast(ctx.ws, `The admin e-mail is fixed to ${ADMIN_EMAIL}.`);
      return;
    }
    const other = this.findAccountByEmail(email);
    if (other && other.id !== acc.id) {
      this.toast(ctx.ws, 'That e-mail is already used.');
      return;
    }
    acc.email = this.isAdminAccount(acc) ? ADMIN_EMAIL : email;
    sess.email = acc.email;
    this.sendSession(sess, { t: 'toast', m: 'E-mail saved.' });
    for (const c of this.clients) {
      if (c.player === sess) this.bootstrap(c, true);
    }
    this.scheduleSave();
  }

  handleRename(ctx, msg) {
    const sess = ctx.player;
    const acc = sess.guest === false ? this.state.accounts[sess.accountId] : null;
    if (!acc) {
      this.toast(ctx.ws, 'Make an account first.');
      return;
    }
    const name = this.cleanAccountName(msg.name);
    if (!name) {
      this.toast(ctx.ws, 'A name: 3 to 16 letters, digits, spaces, . _ or -.');
      return;
    }
    if (name.toLowerCase() !== String(sess.name).toLowerCase() && this.nameTaken(name)) {
      this.toast(ctx.ws, 'That name is already taken.');
      return;
    }
    const now = nowMs();
    if ((Number(sess.nameNext) || 0) > now) {
      this.toast(ctx.ws, 'You can change your name once a week.');
      return;
    }
    sess.name = name;
    sess.nameNext = now + 7 * 24 * 3600 * 1000;
    acc.name = name;
    this.sendSession(sess, { t: 'myname', name, next: sess.nameNext });
    this.announcePlayer(sess);
    this.syncPetEntities(sess);
    this.broadcastG();
    this.scheduleSave();
  }

  handleForgot(ctx, msg) {
    const who = String(msg.who ?? '').trim();
    const acc = this.findAccountByLogin(who);
    if (!acc) {
      this.toast(ctx.ws, 'No account matches that name or e-mail.');
      return;
    }
    if (this.isAdminAccount(acc)) {
      // A chat reset link would let any guest take over the admin account.
      this.toast(ctx.ws, 'The admin password is changed from the admin panel.');
      return;
    }
    const token = crypto.randomBytes(4).toString('hex').toUpperCase();
    acc.resetToken = token;
    acc.resetUntil = nowMs() + 30 * 60 * 1000;
    const link = `${ctx.origin || ''}/?reset=${token}`;
    this.send(ctx.ws, {
      t: 'chat',
      from: '',
      cc: '',
      m: `Password reset for ${acc.name}: open ${link} (code ${token}). The code works for 30 minutes.`,
      sys: true,
      id: ++this.state.chatSeq,
    });
    this.toast(ctx.ws, 'A reset link is in your chat.');
    this.scheduleSave();
  }

  handleReset(ctx, msg) {
    const pass = String(msg.pass ?? '');
    if (pass.length < 6) {
      this.toast(ctx.ws, 'The password needs at least 6 characters.');
      return;
    }
    if (pass.length > 200) {
      this.toast(ctx.ws, 'That password is too long.');
      return;
    }
    const token = String(msg.token ?? '').trim().toUpperCase();
    const now = nowMs();
    const acc = this.accountsList().find((a) => a.resetToken && a.resetToken === token && Number(a.resetUntil) > now);
    if (!acc) {
      this.toast(ctx.ws, 'That reset link is wrong or has expired.');
      return;
    }
    const { salt, hash } = this.hashPass(pass);
    acc.salt = salt;
    acc.passHash = hash;
    acc.resetToken = null;
    acc.resetUntil = 0;
    this.revokeAdminSessions(acc.id);
    this.toast(ctx.ws, 'Password changed. You can log in now.');
    this.scheduleSave();
  }

  // ---------------------------------------------------------------- admin panel

  adminLogin(who, pass) {
    const acc = this.findAccountByLogin(who);
    if (!this.isAdminAccount(acc) || !this.checkPass(acc, pass)) return null;
    const now = nowMs();
    for (const [t, row] of this.adminTokens) if (row.exp <= now) this.adminTokens.delete(t);
    const token = crypto.randomBytes(24).toString('base64url');
    this.adminTokens.set(token, { accountId: acc.id, exp: now + ADMIN_TOKEN_TTL_MS });
    return token;
  }

  adminByToken(token) {
    if (!token) return null;
    const row = this.adminTokens.get(token);
    if (!row) return null;
    if (row.exp <= nowMs()) {
      this.adminTokens.delete(token);
      return null;
    }
    const acc = this.state.accounts[row.accountId];
    if (!this.isAdminAccount(acc)) {
      this.adminTokens.delete(token);
      return null;
    }
    return acc;
  }

  adminLogout(token) {
    if (token) this.adminTokens.delete(token);
  }

  revokeAdminSessions(accountId) {
    for (const [token, row] of [...this.adminTokens]) {
      if (row.accountId === accountId) this.adminTokens.delete(token);
    }
  }

  adminPlayerRow(sess) {
    const me = sess.me || {};
    const acc = sess.guest === false ? this.state.accounts[sess.accountId] : null;
    const items = me.items && typeof me.items === 'object' ? me.items : {};
    let itemCount = 0;
    for (const n of Object.values(items)) itemCount += Math.max(0, Math.floor(Number(n) || 0));
    return {
      id: sess.id,
      name: sess.name,
      email: acc && acc.email ? acc.email : '',
      admin: this.isAdminSession(sess),
      guest: sess.guest !== false,
      online: this.tokensOnline.has(sess.token),
      dirt: Math.max(0, Math.floor(Number(me.dirt) || 0)),
      broken: Math.max(0, Math.floor(Number(me.broken) || 0)),
      kinds: itemKinds(items),
      itemCount,
      tool: me.tool || null,
      active: Array.isArray(me.active) ? me.active.length : 0,
      created: Number(sess.created) || 0,
      lastSeen: Number(sess.lastSeen) || 0,
      play: this.playOf(sess),
    };
  }

  adminPlayers(q = '') {
    const query = String(q || '').trim().toLowerCase();
    return Object.values(this.state.sessions)
      .filter((s) => s && Number.isFinite(Number(s.id)))
      .map((s) => this.adminPlayerRow(s))
      .filter((p) => !query || p.name.toLowerCase().includes(query) || p.email.toLowerCase().includes(query) || String(p.id) === query)
      .sort((a, b) => Number(b.admin) - Number(a.admin) || Number(b.online) - Number(a.online) || b.lastSeen - a.lastSeen || a.name.localeCompare(b.name));
  }

  adminStats() {
    const sessions = Object.values(this.state.sessions).filter((s) => s && Number.isFinite(Number(s.id)));
    let totalDirt = 0;
    let totalBroken = 0;
    let items = 0;
    let online = 0;
    for (const sess of sessions) {
      const me = sess.me || {};
      totalDirt += Math.max(0, Math.floor(Number(me.dirt) || 0));
      totalBroken += Math.max(0, Math.floor(Number(me.broken) || 0));
      if (me.items && typeof me.items === 'object') {
        for (const n of Object.values(me.items)) items += Math.max(0, Math.floor(Number(n) || 0));
      }
      if (this.tokensOnline.has(sess.token)) online += 1;
    }
    return {
      online,
      sessions: sessions.length,
      accounts: this.accountsList().length,
      guests: sessions.filter((s) => s.guest !== false).length,
      totalDirt,
      totalBroken,
      items,
      worldBroken: Math.max(0, Math.floor(Number(this.state.brokenTotal) || 0)),
      worldLeft: this.leftCount(),
      worldTotal: WORLD_START_LEFT,
      uptimeSec: Math.max(0, Math.floor((nowMs() - this.startedAt) / 1000)),
    };
  }

  adminCatalog() {
    return itemCatalog();
  }

  adminTarget(raw) {
    if (raw === undefined || raw === null || raw === '') return null;
    const all = Object.values(this.state.sessions).filter((s) => s && Number.isFinite(Number(s.id)));
    const id = Number(raw);
    if (Number.isFinite(id)) {
      const byId = all.find((s) => Number(s.id) === id);
      if (byId) return byId;
    }
    const want = String(raw).trim().toLowerCase();
    const exact = all.find((s) => String(s.name).toLowerCase() === want);
    if (exact) return exact;
    const bare = want.replace(/\*+$/, '');
    const matches = all.filter((s) => String(s.name).toLowerCase().replace(/\*+$/, '') === bare);
    return matches.length === 1 ? matches[0] : null;
  }

  notifyPlayer(sess, text) {
    this.sendSession(sess, { t: 'toast', m: text });
  }

  sysChat(ws, text) {
    this.send(ws, { t: 'chat', from: '', cc: '', m: text, sys: true, id: ++this.state.chatSeq });
  }

  sysChatTo(sess, text) {
    const msg = { t: 'chat', from: '', cc: '', m: text, sys: true, id: ++this.state.chatSeq };
    for (const c of this.clients) if (c.player === sess) this.send(c.ws, msg);
  }

  nameUsedByOther(name, sess) {
    const want = String(name).toLowerCase();
    const accId = sess.guest === false ? sess.accountId : null;
    if (this.accountsList().some((a) => a.id !== accId && String(a.name).toLowerCase() === want)) return true;
    return Object.values(this.state.sessions).some((s) => s.token !== sess.token && String(s.name).toLowerCase() === want);
  }

  catalogName(id) {
    return ITEM_NAMES[id] || String(id);
  }

  resolveItem(raw) {
    const q = String(raw || '').trim();
    if (!q) return null;
    if (itemInfo(q)) return itemInfo(q);
    const low = q.toLowerCase();
    if (itemInfo(low)) return itemInfo(low);
    const list = itemCatalog();
    const exact = list.find((i) => i.name.toLowerCase() === low);
    if (exact) return itemInfo(exact.id);
    const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const compact = norm(low);
    const byCompact = list.find((i) => norm(i.id) === compact || norm(i.name) === compact);
    if (byCompact) return itemInfo(byCompact.id);
    const partial = list.filter((i) => i.name.toLowerCase().includes(low) || i.id.toLowerCase().includes(low));
    return partial.length === 1 ? itemInfo(partial[0].id) : null;
  }

  setDirt(sess, dirt) {
    const me = sess.me;
    me.dirt = Math.max(0, Math.floor(Number(dirt) || 0));
    this.sendSession(sess, { t: 'me', me: { dirt: me.dirt } });
    return me.dirt;
  }

  pushGearPatch(sess, patch) {
    this.sendSession(sess, { t: 'me', me: patch });
    this.announcePlayer(sess);
  }

  // All admin panel changes go through here. Returns { ok, message } or
  // { ok: false, error } so the HTTP layer can show a clear reply.
  adminAction(body, actor = null) {
    const action = String((body && body.action) || '');
    const fail = (error) => ({ ok: false, error });
    if (action === 'password') {
      if (!this.isAdminAccount(actor)) return fail('Sign in first.');
      if (!this.checkPass(actor, String((body && body.current) || ''))) return fail('Wrong current password.');
      const next = String((body && body.next) || '');
      if (next.length < 6) return fail('The password needs at least 6 characters.');
      if (next.length > 200) return fail('That password is too long.');
      const { salt, hash } = this.hashPass(next);
      actor.salt = salt;
      actor.passHash = hash;
      actor.resetToken = null;
      actor.resetUntil = 0;
      this.revokeAdminSessions(actor.id);
      this.scheduleSave();
      return { ok: true, message: 'Password changed. Sign in with the new password.', passwordChanged: true };
    }
    if (action === 'dirt-all' || action === 'item-all' || action === 'announce') {
      return this.adminGlobalAction(action, body || {});
    }
    const sess = this.adminTarget(body && body.target);
    if (!sess) return fail('Pick a player first.');
    this.prepareSession(sess);
    const me = sess.me;
    const who = sess.name;
    if (action === 'dirt') {
      const amount = Math.floor(Number(body.amount));
      if (!Number.isFinite(amount) || Math.abs(amount) > 1e15) return fail('Type a dirt amount.');
      const mode = body.mode === 'set' ? 'set' : 'add';
      if (mode === 'set' && amount < 0) return fail('Dirt cannot be negative.');
      const before = Math.max(0, Math.floor(Number(me.dirt) || 0));
      const dirt = this.setDirt(sess, mode === 'set' ? amount : before + amount);
      const delta = dirt - before;
      const text = mode === 'set'
        ? `Admin set your dirt to ${fmtNum(dirt)}.`
        : delta >= 0 ? `Admin gave you ${fmtNum(delta)} dirt.` : `Admin took ${fmtNum(-delta)} dirt.`;
      this.notifyPlayer(sess, text);
      this.scheduleSave();
      return { ok: true, message: `${who}: dirt is now ${fmtNum(dirt)}.`, dirt };
    }
    if (action === 'item') {
      const info = itemInfo(String(body.id || ''));
      if (!info) return fail('Pick a real item.');
      const mode = body.mode === 'set' ? 'set' : body.mode === 'remove' ? 'remove' : 'add';
      const amount = Math.floor(Number(body.count ?? 1));
      if (!Number.isFinite(amount) || amount < 0) return fail('Count must be 0 or more.');
      if (mode === 'add' && amount < 1) return fail('Count must be 1 or more.');
      if (amount > 1e9) return fail('That is too many copies.');
      const items = cleanItems(me.items);
      const before = Math.floor(Number(items[info.id]) || 0);
      if (mode === 'remove' && before === 0) return fail(`That player has no ${this.catalogName(info.id)}.`);
      const next = mode === 'set' ? amount : mode === 'remove' ? Math.max(0, before - amount) : before + amount;
      if (next > 1e9) return fail('That is too many copies.');
      if (next > 0) items[info.id] = next;
      else delete items[info.id];
      me.items = items;
      normalizeEquipment(me);
      this.pushGearPatch(sess, { items: me.items, tool: me.tool, worn: me.worn, active: me.active });
      this.syncPetEntities(sess);
      this.sendSession(sess, this.petBagFor(sess));
      const name = this.catalogName(info.id);
      const delta = mode === 'remove' ? before - next : next - before;
      const text = mode === 'remove'
        ? `Admin removed ${fmtNum(delta)} × ${name} from your bag.`
        : mode === 'set' ? `Admin set your ${name} count to ${fmtNum(next)}.` : `Admin gave you ${fmtNum(delta)} × ${name}.`;
      this.notifyPlayer(sess, text);
      this.scheduleSave();
      return { ok: true, message: `${who}: ${name} is now ×${fmtNum(next)}.`, count: next };
    }
    if (action === 'op') {
      const patch = giveOpLoadout(me);
      this.pushGearPatch(sess, patch);
      this.syncPetEntities(sess);
      this.sendSession(sess, this.petBagFor(sess));
      this.notifyPlayer(sess, 'Admin gave you the OP loadout.');
      this.scheduleSave();
      return { ok: true, message: `Gave the OP loadout to ${who}.` };
    }
    if (action === 'all') {
      const amount = Math.floor(Number(body.count ?? 1));
      if (!Number.isFinite(amount) || amount < 1 || amount > 1e6) return fail('Count must be 1 or more.');
      const items = cleanItems(me.items);
      const list = itemCatalog();
      for (const row of list) items[row.id] = Math.max(Math.floor(Number(items[row.id]) || 0), amount);
      me.items = items;
      normalizeEquipment(me);
      this.pushGearPatch(sess, { items: me.items, tool: me.tool, worn: me.worn, active: me.active });
      this.syncPetEntities(sess);
      this.sendSession(sess, this.petBagFor(sess));
      this.notifyPlayer(sess, `Admin gave you every item ×${fmtNum(amount)}.`);
      this.scheduleSave();
      return { ok: true, message: `Gave ${who} all ${list.length} items ×${fmtNum(amount)}.`, count: list.length };
    }
    if (action === 'fillbag') {
      const info = petBagInfo(me, true);
      if (!(info.cap > 0)) return fail('That player has no active pets.');
      me.petStore = info.cap;
      me.petT = nowMs();
      this.sendSession(sess, this.petBagFor(sess));
      this.notifyPlayer(sess, 'Admin filled your pet bag.');
      this.scheduleSave();
      return { ok: true, message: `Filled ${who}'s pet bag.` };
    }
    if (action === 'rename') {
      const name = this.cleanAccountName(body.name);
      if (!name) return fail('A name: 3 to 16 letters, digits, spaces, . _ or -.');
      if (name.toLowerCase() !== String(sess.name).toLowerCase() && this.nameUsedByOther(name, sess)) return fail('That name is already taken.');
      sess.name = name;
      const acc = sess.guest === false ? this.state.accounts[sess.accountId] : null;
      if (acc) acc.name = name;
      this.sendSession(sess, { t: 'myname', name, next: Number(sess.nameNext) || 0 });
      this.announcePlayer(sess);
      this.syncPetEntities(sess);
      this.broadcastG();
      this.scheduleSave();
      return { ok: true, message: `Renamed to ${name}.` };
    }
    if (action === 'message') {
      const text = String(body.text ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 300);
      if (!text) return fail('Type a message.');
      this.notifyPlayer(sess, `Admin: ${text}`);
      this.sysChatTo(sess, `Admin: ${text}`);
      return { ok: true, message: `Message sent to ${who}.` };
    }
    if (action === 'teleport') {
      const pos = this.spawnPoint(Number(sess.id) || 0);
      this.teleportPlayer(sess, pos.x, pos.y);
      this.notifyPlayer(sess, 'Admin teleported you to the hub.');
      this.scheduleSave();
      return { ok: true, message: `Teleported ${who} to the hub.` };
    }
    if (action === 'clearitems') {
      me.items = {};
      me.tool = null;
      me.worn = {};
      me.active = [];
      normalizeEquipment(me);
      this.pushGearPatch(sess, { items: me.items, tool: me.tool, worn: me.worn, active: me.active });
      this.syncPetEntities(sess);
      this.sendSession(sess, this.petBagFor(sess));
      this.notifyPlayer(sess, 'Admin cleared your items.');
      this.scheduleSave();
      return { ok: true, message: `Cleared ${who}'s items and gear.` };
    }
    return fail(`Unknown action: ${action}`);
  }

  // Actions that touch every online player (or everyone, for announce).
  adminGlobalAction(action, body) {
    const fail = (error) => ({ ok: false, error });
    const online = [];
    const seen = new Set();
    for (const c of this.clients) {
      if (!c.player || seen.has(c.player.token)) continue;
      seen.add(c.player.token);
      online.push(c.player);
    }
    if (action === 'announce') {
      const text = String(body.text ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200);
      if (!text) return fail('Type an announcement.');
      const msg = { t: 'chat', from: '', cc: '', m: `Admin: ${text}`, sys: true, id: ++this.state.chatSeq };
      for (const c of this.clients) if (c.player) this.send(c.ws, msg);
      return { ok: true, message: `Announcement sent to ${online.length} online player${online.length === 1 ? '' : 's'}.`, players: online.length };
    }
    if (action === 'dirt-all') {
      const amount = Math.floor(Number(body.amount));
      if (!Number.isFinite(amount) || Math.abs(amount) > 1e15) return fail('Type a dirt amount.');
      const mode = body.mode === 'set' ? 'set' : 'add';
      if (mode === 'set' && amount < 0) return fail('Dirt cannot be negative.');
      for (const sess of online) {
        this.prepareSession(sess);
        const me = sess.me;
        const before = Math.max(0, Math.floor(Number(me.dirt) || 0));
        const dirt = this.setDirt(sess, mode === 'set' ? amount : before + amount);
        const delta = dirt - before;
        const text = mode === 'set'
          ? `Admin set your dirt to ${fmtNum(dirt)}.`
          : delta >= 0 ? `Admin gave you ${fmtNum(delta)} dirt.` : `Admin took ${fmtNum(-delta)} dirt.`;
        this.notifyPlayer(sess, text);
      }
      this.scheduleSave();
      return { ok: true, message: `Updated dirt for ${online.length} online player${online.length === 1 ? '' : 's'}.`, players: online.length };
    }
    if (action === 'item-all') {
      const info = itemInfo(String(body.id || ''));
      if (!info) return fail('Pick a real item.');
      // OP items stay one-player-at-a-time so they never go out to a whole lobby by mistake.
      if (info.r >= 18) return fail('OP items cannot be given to everyone. Give them to one player at a time.');
      const amount = Math.floor(Number(body.count ?? 1));
      if (!Number.isFinite(amount) || amount < 1 || amount > 1e6) return fail('Count must be 1 or more.');
      for (const sess of online) {
        this.prepareSession(sess);
        const me = sess.me;
        const items = cleanItems(me.items);
        items[info.id] = Math.floor(Number(items[info.id]) || 0) + amount;
        me.items = items;
        normalizeEquipment(me);
        this.pushGearPatch(sess, { items: me.items, tool: me.tool, worn: me.worn, active: me.active });
        this.syncPetEntities(sess);
        this.sendSession(sess, this.petBagFor(sess));
        this.notifyPlayer(sess, `Admin gave you ${fmtNum(amount)} × ${this.catalogName(info.id)}.`);
      }
      this.scheduleSave();
      return { ok: true, message: `Gave the item to ${online.length} online player${online.length === 1 ? '' : 's'}.`, players: online.length };
    }
    return fail(`Unknown action: ${action}`);
  }

  // Data for the client's own /panel window (mock numbers from this server).
  adminPanelData() {
    const now = new Date();
    const sessions = Object.values(this.state.sessions).filter((s) => s && Number.isFinite(Number(s.id)));
    const accounts = this.accountsList();
    const online = this.tokensOnline.size;
    let play = 0;
    let broken = 0;
    let packs = 0;
    for (const s of sessions) {
      const me = s.me || {};
      play += this.playOf(s);
      broken += Math.max(0, Math.floor(Number(me.broken) || 0));
      packs += Math.max(0, Math.floor(Number(me.opened) || 0));
    }
    const today = dayString(now);
    const days = [];
    for (let i = 29; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const day = dayString(d);
      const k = day === today
        ? {
            players: online,
            visitors: Math.max(online, sessions.length),
            new: sessions.filter((s) => dayString(new Date(Number(s.created) || 0)) === day).length,
            accounts: accounts.filter((a) => dayString(new Date(Number(a.created) || 0)) === day).length,
            peak: online,
            play_s: play,
            broken,
            packs,
          }
        : {};
      days.push({ day, k });
    }
    const seenWithin = (ms) => sessions.filter((s) => nowMs() - (Number(s.lastSeen || s.created) || 0) <= ms).length;
    return {
      online,
      days,
      uniq: { d7: seenWithin(7 * 86400000), d30: seenWithin(30 * 86400000) },
      totals: {
        players: sessions.length,
        accounts: accounts.length,
        broken: Math.max(0, Math.floor(Number(this.state.brokenTotal) || 0)),
        packs,
      },
      mem: Math.round(process.memoryUsage().rss / 1048576),
      memMax: 0,
      memWarn: 0,
      lag: 0,
      up: Math.max(0, Math.floor((nowMs() - this.startedAt) / 1000)),
      tz: 0,
    };
  }

  // ---------------------------------------------------------------- sockets

  handleConnection(ws, req) {
    const h = req && req.headers ? req.headers : {};
    const proto = String(h['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
    // A reverse proxy may rewrite Host; the forwarded host keeps links public.
    const forwardedHost = String(h['x-forwarded-host'] || '').split(',')[0].trim();
    const host = forwardedHost || String(h.host || '');
    // Prefer the browser's Origin header: proxies often rewrite Host to an internal address.
    let origin = '';
    const headerOrigin = String(h.origin || '').trim();
    if (headerOrigin) {
      try {
        const parsed = new URL(headerOrigin);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') origin = parsed.origin;
      } catch {
        origin = '';
      }
    }
    if (!origin) origin = host ? `${proto}://${host}` : '';
    const ctx = { ws, player: null, closed: false, origin };
    this.clients.add(ctx);
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      try {
        this.handleMessage(ctx, msg);
      } catch (err) {
        console.error('Mock backend message error:', msg.t, err.message);
      }
    });
    ws.on('close', () => this.dropClient(ctx));
    ws.on('error', () => {});
  }

  dropClient(ctx) {
    if (ctx.closed) return;
    ctx.closed = true;
    this.clients.delete(ctx);
    const sess = ctx.player;
    if (!sess) return;
    const stillHere = [...this.clients].some((c) => c.player === sess);
    if (stillHere) return;
    this.accruePetBag(sess, nowMs(), true);
    sess.play = this.playOf(sess);
    sess.lastSeen = nowMs();
    this.onlineSince.delete(sess.token);
    this.tokensOnline.delete(sess.token);
    this.tpReqs.delete(sess.token);
    this.announceLeave(sess);
    this.pose.delete(sess.token);
    this.removePetEntities(sess);
    this.scheduleSave();
    this.broadcastG();
  }

  send(ws, obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }

  broadcast(obj, except = null) {
    for (const ctx of this.clients) {
      if (ctx.player && ctx.ws !== except) this.send(ctx.ws, obj);
    }
  }

  broadcastG() {
    if (this.tokensOnline.size === 0) return;
    this.broadcast(this.gMessage());
  }

  toast(ws, m) {
    this.send(ws, { t: 'toast', m });
  }

  // ---------------------------------------------------------------- protocol

  handleMessage(ctx, msg) {
    const sess = ctx.player;
    switch (msg.t) {
      case 'hello':
        this.handleHello(ctx, msg);
        break;
      case 'p':
        if (sess) this.movePlayer(sess, msg);
        break;
      case 'pq':
        if (sess && Array.isArray(msg.a)) this.movePlayerBatch(sess, msg.a);
        break;
      case 'view':
        if (sess) this.sendView(ctx, msg);
        break;
      case 'hit':
        if (sess) this.handleHit(ctx, msg);
        break;
      case 'buy':
        if (sess) this.handleBuy(ctx, msg);
        break;
      case 'chat':
        if (sess) this.handleChat(ctx, msg);
        break;
      case 'board':
        if (sess) this.handleBoard(ctx, msg);
        break;
      case 'pinfo':
        if (sess) this.handlePinfo(ctx, msg);
        break;
      case 'brk':
        if (sess) this.handleBrk(ctx);
        break;
      case 'equip':
        if (sess) this.handleEquip(ctx, msg);
        break;
      case 'scrap':
        if (sess) this.handleScrap(ctx, msg);
        break;
      case 'scraps':
        if (sess) this.handleScraps(ctx, msg);
        break;
      case 'pets':
        if (sess) this.handlePets(ctx, msg);
        break;
      case 'summon':
        if (sess) this.handleSummon(ctx);
        break;
      case 'lay':
        if (sess) this.handleLay(ctx, msg);
        break;
      case 'secure':
        if (sess) this.handleSecure(ctx, msg);
        break;
      case 'login':
        if (sess) this.handleLogin(ctx, msg);
        break;
      case 'logout':
        if (sess) this.handleLogout(ctx);
        break;
      case 'email':
        if (sess) this.handleEmail(ctx, msg);
        break;
      case 'rename':
        if (sess) this.handleRename(ctx, msg);
        break;
      case 'forgot':
        this.handleForgot(ctx, msg);
        break;
      case 'reset':
        this.handleReset(ctx, msg);
        break;
      case 'ping':
        this.send(ctx.ws, { t: 'pong', n: msg.n });
        break;
      case 'items':
        this.send(ctx.ws, { t: 'items', n: sess ? itemKinds(sess.me.items) : 0 });
        break;
      case 'ach':
        if (sess) this.send(ctx.ws, { t: 'ach', name: String(msg.name || sess.name), got: {}, v: {} });
        break;
      case 'names': {
        const q = String(msg.q || '').trim().toLowerCase();
        const out = [];
        if (q) {
          const seen = new Set();
          for (const p of this.allPlayers()) {
            if (out.length >= 8) break;
            const low = p.name.toLowerCase();
            if (!low.includes(q) || seen.has(low)) continue;
            seen.add(low);
            out.push(p.name);
          }
        }
        this.send(ctx.ws, { t: 'names', q: msg.q, n: out });
        break;
      }
      case 'clog':
        if (sess) this.handleClog(ctx);
        break;
      case 'shop':
        if (sess) this.send(ctx.ws, { t: 'shop', d: shopInfo() });
        break;
      case 'panel':
        if (sess && this.isAdminSession(sess)) this.send(ctx.ws, { t: 'panel', d: this.adminPanelData() });
        break;
      case 'prefs':
        if (sess) this.handlePrefs(ctx, msg);
        break;
      case 'tpa':
        if (sess) this.requestTeleport(sess, msg.name, msg.here === true, { viaCommand: false });
        break;
      case 'tpr':
        if (sess) this.answerTeleport(sess, msg.ok === true);
        break;
      case 'warp':
        if (sess) this.handleWarp(ctx, msg);
        break;
      case 'perf':
      case 'voice':
      case 'room':
      case 'evgo':
      case 'ph':
      case 'blink':
      case 'kiss':
      case 'pound':
      case 'mv':
      case 'glogo':
      case 'lop':
      case 'lined':
      case 'ccdo':
      case 'ccrm':
      case 'cdo':
        break;
      default:
        if (NOT_AVAILABLE[msg.t]) this.toast(ctx.ws, NOT_AVAILABLE[msg.t]);
        break;
    }
  }

  handleHello(ctx, msg) {
    if (ctx.player) return;
    const now = nowMs();
    let sess = typeof msg.token === 'string' ? this.state.sessions[msg.token] : null;
    if (!sess || !Number.isFinite(Number(sess.id))) {
      const token = crypto.randomBytes(24).toString('base64url');
      const id = this.state.nextId++;
      const pos = this.spawnPoint(id);
      sess = {
        token,
        id,
        name: this.newName(),
        cc: this.ccFromLang(msg.lang),
        guest: true,
        tpoff: false,
        tradeoff: false,
        play: 0,
        x: pos.x,
        y: pos.y,
        me: starterMe(now),
        gift: STARTER_GIFT_VERSION,
        admin: false,
        lays: normalizeLayouts(null),
        brkBy: {},
        created: now,
        lastSeen: now,
      };
      this.state.sessions[token] = sess;
      this.pruneSessions(token);
    } else {
      const old = sess.me && typeof sess.me === 'object' ? sess.me : {};
      const petT = Number.isFinite(Number(old.petT)) ? Number(old.petT) : now;
      sess.me = { ...starterMe(petT), ...old };
      this.prepareSession(sess);
      // Time spent away from the game counts toward the pet bag.
      this.accruePetBag(sess, now, this.tokensOnline.has(sess.token));
    }

    ctx.player = sess;
    const wasOnline = this.tokensOnline.has(sess.token);
    if (!this.onlineSince.has(sess.token)) this.onlineSince.set(sess.token, nowMs());
    this.tokensOnline.add(sess.token);
    sess.lastSeen = nowMs();
    this.bootstrap(ctx, !!msg.back);
    if (!wasOnline) this.announceJoin(sess);
    this.scheduleSave();
    this.broadcastG();
  }

  bootstrap(ctx, replaying = false) {
    const ws = ctx.ws;
    const sess = ctx.player;
    this.send(ws, {
      t: 'welcome',
      // Returning the token lets the client save the session on first join or
      // when its stored token is unknown (for example after switching servers).
      token: sess.token,
      id: sess.id,
      name: sess.name,
      cc: sess.cc,
      guest: sess.guest !== false,
      role: this.isAdminSession(sess) ? 2 : 0,
      mail: sess.email || '',
      nameNext: Number(sess.nameNext) || 0,
      me: JSON.parse(JSON.stringify(sess.me)),
      x: sess.x,
      y: sess.y,
      left: this.leftCount(),
      on: this.onlineCount(),
      now: nowMs(),
      voice: false,
    });

    const b = this.playerBoard('b', sess, '');
    this.send(ws, {
      t: 'lb',
      top: b.rows.slice(0, 10).map((r) => [r[0], r[1], r[3]]),
      rank: b.rank,
      mine: b.mine,
    });

    this.send(ws, { t: 'tag' });
    this.send(ws, { t: 'shop', d: shopInfo() });
    this.send(ws, this.petBagFor(sess));
    this.send(ws, { t: 'friends', list: [], req: [], sent: [] });
    this.send(ws, { t: 'prefs', tpoff: sess.tpoff === true, tradeoff: sess.tradeoff === true });
    this.send(ws, { t: 'lays', l: sess.lays, n: LAYOUT_COUNT });
    this.send(ws, this.gMessage());
    // Send every pet that is out, own pets too, so the HUD and the world show them.
    this.syncPetEntities(sess);
    const ents = [...this.petEnts.values()];
    if (ents.length) {
      this.send(ws, { t: 'ej', e: ents.map((p) => this.petWire(p)) });
      this.send(ws, { t: 'ea', a: ents.flatMap((p) => this.petActWire(p)) });
    }
    // A live page that reconnects already shows its chat log; only send history on a fresh join.
    if (!replaying) this.sendChatHistory(ws, 6);
    if (this.isAdminSession(sess)) {
      this.send(ws, {
        t: 'chat',
        from: '',
        cc: '',
        m: `Admin account: open ${ctx.origin || ''}/admin for the admin panel. Type / for the admin commands.`,
        sys: true,
        id: ++this.state.chatSeq,
      });
    }
    this.sendWorldPlayers(ws, sess);
  }

  // A move message from the game page: { x, y, vx, vy, f, a }. Keep the
  // position, remember the motion, and show it to the other players.
  movePlayer(sess, msg) {
    const nx = Number(msg.x);
    const ny = Number(msg.y);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
    this.setPosition(sess, nx, ny);
    this.movePose(sess, msg.vx, msg.vy, msg.f, msg.a);
    this.announcePos(sess);
  }

  // The batched form of a move: 6 numbers per sample (x, y, vx, vy, f, a).
  movePlayerBatch(sess, arr) {
    let last = -1;
    for (let i = 0; i + 5 < arr.length; i += 6) {
      if (!Number.isFinite(Number(arr[i])) || !Number.isFinite(Number(arr[i + 1]))) continue;
      this.setPosition(sess, arr[i], arr[i + 1]);
      last = i;
    }
    if (last < 0) return;
    this.movePose(sess, arr[last + 2], arr[last + 3], arr[last + 4], arr[last + 5]);
    this.announcePos(sess);
  }

  setPosition(sess, x, y) {
    const nx = Number(x);
    const ny = Number(y);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
    sess.x = clampInt(nx, 0, TILE_X * SUB - 1, sess.x);
    sess.y = clampInt(ny, 0, TILE_Y * SUB - 1, sess.y);
    this.scheduleSave();
  }

  sendView(ctx, msg) {
    const x0 = clampInt(msg.x0, 0, CHUNK_X - 1, 0);
    const y0 = clampInt(msg.y0, 0, CHUNK_Y - 1, 0);
    const x1 = clampInt(msg.x1, 0, CHUNK_X - 1, x0);
    const y1 = clampInt(msg.y1, 0, CHUNK_Y - 1, y0);
    const k = [];
    const keys = Object.keys(this.state.world)
      .map(Number)
      .filter((key) => Number.isFinite(key))
      .sort((a, b) => a - b);
    for (const key of keys) {
      const [col, row] = chunkCoords(key);
      if (col >= x0 && col <= x1 && row >= y0 && row <= y1) k.push(key, this.state.world[key]);
    }
    this.send(ctx.ws, { t: 'ch', k, v: [x0, y0, x1, y1] });
  }

  // Carve many tiles at once. Chunks are read once, changed in memory, and
  // written back once. Returns the flat list of tiles that were solid dirt.
  carveCells(cells) {
    const chunks = new Map();
    const broken = [];
    for (let i = 0; i + 1 < cells.length; i += 2) {
      const x = cells[i];
      const y = cells[i + 1];
      if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
      if (x < 0 || y < 0 || x >= TILE_X || y >= TILE_Y) continue;
      const col = Math.floor(x / 32);
      const row = Math.floor(y / 32);
      const key = chunkKey(col, row);
      let c = chunks.get(key);
      if (!c) {
        let buf = null;
        const stored = this.state.world[key];
        if (typeof stored === 'string') {
          const b = Buffer.from(stored, 'base64');
          if (b.length === 128) buf = b;
        }
        if (!buf) buf = defaultChunk(col, row);
        c = { buf, col, row, changed: false };
        chunks.set(key, c);
      }
      const r = (y - c.row * 32) * 32 + (x - c.col * 32);
      const byte = r >> 3;
      const mask = 1 << (r & 7);
      if (!(c.buf[byte] & mask)) continue;
      c.buf[byte] &= ~mask;
      c.changed = true;
      broken.push(x, y);
    }
    for (const [key, c] of chunks) {
      if (c.changed) this.state.world[key] = c.buf.toString('base64');
    }
    return broken;
  }

  handleHit(ctx, msg) {
    const sess = ctx.player;
    const me = sess.me;
    const px = Number.isFinite(Number(msg.px)) ? Number(msg.px) : sess.x / SUB;
    const py = Number.isFinite(Number(msg.py)) ? Number(msg.py) : sess.y / SUB;
    const plan = hitPlan(me, { x: msg.x, y: msg.y, px, py });
    if (!plan) return;
    const dist = Math.hypot(px - (plan.x + 0.5), py - (plan.y + 0.5));
    if (dist > plan.reach + plan.seek + 3) return; // out of reach
    const broken = this.carveCells(plan.tiles);
    const pieces = broken.length / 2;
    if (pieces < 1) return;

    // The same yield multiplier the client shows (1 + yield mods, plus the
    // expected extra dirt from jackpot and nugget clothes).
    const gain = Math.max(pieces, Math.round(pieces * plan.yieldMult));
    me.dirt = Math.max(0, Math.floor(Number(me.dirt) || 0)) + gain;
    me.life = Math.max(0, Math.floor(Number(me.life) || 0)) + gain;
    me.broken = Math.max(0, Math.floor(Number(me.broken) || 0)) + pieces;
    const key = plan.toolId || 'hand';
    if (!sess.brkBy || typeof sess.brkBy !== 'object') sess.brkBy = {};
    sess.brkBy[key] = (Number(sess.brkBy[key]) || 0) + pieces;
    let dug = 0;
    if (plan.toolId) {
      dug = Math.floor(Number(me.dug[plan.toolId]) || 0) + pieces;
      me.dug[plan.toolId] = dug;
    }
    this.state.brokenTotal += pieces;

    this.broadcast({ t: 'op', o: [{ c: broken }], by: sess.id });
    this.send(ctx.ws, {
      t: 'gain',
      n: gain,
      b: pieces,
      d: me.dirt,
      l: me.life,
      j: 0,
      x: plan.x,
      y: plan.y,
    });
    if (plan.toolId) this.send(ctx.ws, { t: 'mst', id: plan.toolId, x: dug });
    // Other tabs of this player get the same dirt and tool progress.
    for (const other of this.clients) {
      if (other !== ctx && other.player === sess) {
        this.send(other.ws, { t: 'me', me: { dirt: me.dirt, life: me.life, broken: me.broken } });
        if (plan.toolId) this.send(other.ws, { t: 'mst', id: plan.toolId, x: dug });
      }
    }
    this.broadcastG();
    this.scheduleSave();
  }

  // ---------------------------------------------------------------- packs

  handleBuy(ctx, msg) {
    const sess = ctx.player;
    // "Scrap & again" can only give up a spare copy, never worn gear.
    if (typeof msg.scrap === 'string' && msg.scrap && itemInfo(msg.scrap) && freeCount(sess.me, msg.scrap) < 1) {
      this.toast(ctx.ws, 'Unequip it first.');
      return;
    }
    const result = buyPack(
      sess.me,
      msg.c,
      msg.k,
      { scrap: msg.scrap, auto: msg.auto, discount: packDiscount(sess.me), luck: playerLuck(sess.me) },
      this.rng,
    );
    if (!result.ok) {
      this.toast(ctx.ws, result.toast);
      return;
    }
    sess.me.dirt = result.dirt;
    sess.me.items = result.items;
    sess.me.opened = result.opened;
    for (const out of result.messages) this.send(ctx.ws, out);
    // Other open tabs of this guest get the new bag without opening the pack
    // opener. The buyer's tab already applied the reveal locally.
    for (const other of this.clients) {
      if (other !== ctx && other.player === sess) {
        this.send(other.ws, { t: 'me', me: { dirt: result.dirt, items: result.items, opened: result.opened } });
      }
    }
    this.scheduleSave();
  }

  // ---------------------------------------------------------------- players in the world

  // What the game page needs to draw another player: id, name, country
  // colour, role, the clothes they wear and the tool in their hand.
  playerInfo(sess) {
    const me = sess.me || {};
    return {
      id: sess.id,
      name: sess.name,
      cc: sess.cc || '',
      guest: sess.guest !== false,
      role: this.isAdminSession(sess) ? 2 : 0,
      tool: me.tool ?? null,
      worn: { ...(me.worn || {}) },
    };
  }

  // Speed, facing and action bits the game page sends with its position.
  // These stay in memory only and start at standing still.
  poseOf(sess) {
    let p = this.pose.get(sess.token);
    if (!p) {
      p = { vx: 0, vy: 0, f: 1, a: 0 };
      this.pose.set(sess.token, p);
    }
    return p;
  }

  movePose(sess, vx, vy, f, a) {
    const p = this.poseOf(sess);
    const nx = Number(vx);
    const ny = Number(vy);
    const nf = Number(f);
    const na = Number(a);
    if (Number.isFinite(nx)) p.vx = Math.max(-2000, Math.min(2000, Math.round(nx)));
    if (Number.isFinite(ny)) p.vy = Math.max(-2000, Math.min(2000, Math.round(ny)));
    if (nf === -1 || nf === 1) p.f = nf;
    if (Number.isFinite(na)) p.a = Math.max(0, Math.min(0xffff, Math.floor(na)));
  }

  // [id, x, y, vx, vy, facing, action bits] for one player in a `ps` message.
  playerPosWire(sess) {
    const p = this.poseOf(sess);
    return [sess.id, Math.round(sess.x), Math.round(sess.y), p.vx, p.vy, p.f, p.a];
  }

  // Send one message to every online player except this session.
  sendToOtherPlayers(sess, obj) {
    for (const c of this.clients) {
      if (c.player && c.player !== sess && this.tokensOnline.has(c.player.token)) this.send(c.ws, obj);
    }
  }

  // Tell one socket about every other player who is online now.
  sendWorldPlayers(ws, sess) {
    const infos = [];
    const pos = [];
    const seen = new Set();
    for (const c of this.clients) {
      const p = c.player;
      if (!p || p.token === sess.token || seen.has(p.token) || !this.tokensOnline.has(p.token)) continue;
      seen.add(p.token);
      infos.push(this.playerInfo(p));
      pos.push(...this.playerPosWire(p));
    }
    if (infos.length) this.send(ws, { t: 'pj', p: infos });
    if (pos.length) this.send(ws, { t: 'ps', a: pos });
  }

  // Tell the other players this player is here (name, role, gear).
  announcePlayer(sess) {
    if (!sess || !this.tokensOnline.has(sess.token)) return;
    this.sendToOtherPlayers(sess, { t: 'pj', p: [this.playerInfo(sess)] });
  }

  // Tell the other players this player joined: who they are and where.
  announceJoin(sess) {
    if (!sess || !this.tokensOnline.has(sess.token)) return;
    this.sendToOtherPlayers(sess, { t: 'pj', p: [this.playerInfo(sess)] });
    this.sendToOtherPlayers(sess, { t: 'ps', a: this.playerPosWire(sess) });
  }

  // Tell the other players where this player is now.
  announcePos(sess) {
    if (!sess || !this.tokensOnline.has(sess.token)) return;
    this.sendToOtherPlayers(sess, { t: 'ps', a: this.playerPosWire(sess) });
  }

  // Tell the other players this player left the world.
  announceLeave(sess) {
    if (!sess) return;
    this.sendToOtherPlayers(sess, { t: 'pl', i: [sess.id] });
  }

  // Move a player to a new spot. The player gets `tp`; the other players see
  // them jump there. Speed and action reset so they stand still.
  teleportPlayer(sess, x, y) {
    sess.x = clampInt(x, 0, TILE_X * SUB - 1, sess.x);
    sess.y = clampInt(y, 0, TILE_Y * SUB - 1, sess.y);
    const p = this.pose.get(sess.token);
    if (p) {
      p.vx = 0;
      p.vy = 0;
      p.a = 0;
    }
    this.sendSession(sess, { t: 'tp', x: sess.x, y: sess.y });
    this.announcePos(sess);
  }

  // ---------------------------------------------------------------- teleporting

  // Find a player session by name. A guest name typed without its * also works.
  findSessionByName(raw) {
    const want = String(raw || '').trim().toLowerCase();
    if (!want) return null;
    const all = Object.values(this.state.sessions).filter((s) => s && Number.isFinite(Number(s.id)));
    const exact = all.find((s) => String(s.name).toLowerCase() === want);
    if (exact) return exact;
    const bare = want.replace(/\*+$/, '');
    const matches = all.filter((s) => String(s.name).toLowerCase().replace(/\*+$/, '') === bare);
    return matches.length === 1 ? matches[0] : null;
  }

  // Ask to teleport: here=false means "let me come to you", here=true means
  // "please come to me". The other player answers with tpr or /tpaccept.
  requestTeleport(sess, rawName, here, { viaCommand = false } = {}) {
    const name = String(rawName || '').trim();
    const fail = (text) => this.sysChatTo(sess, text);
    if (!name) {
      fail(here ? 'Use: /tpahere <player>.' : viaCommand ? 'Use: /tp <player> | off | on.' : 'Choose a player to teleport to.');
      return false;
    }
    const target = this.findSessionByName(name);
    if (!target) {
      fail(`Player not found: ${name}.`);
      return false;
    }
    if (target.token === sess.token) {
      fail('You cannot teleport to yourself.');
      return false;
    }
    if (!this.tokensOnline.has(target.token)) {
      fail(`${target.name} is not online.`);
      return false;
    }
    if (!here && target.tpoff === true) {
      fail(`${target.name} has teleports turned off.`);
      return false;
    }
    const existing = this.tpReqs.get(target.token);
    if (existing && existing.from !== sess.token) {
      const prev = this.state.sessions[existing.from];
      if (prev && this.tokensOnline.has(prev.token)) this.sysChatTo(prev, `Your teleport request to ${target.name} was replaced.`);
    }
    this.tpReqs.set(target.token, { from: sess.token, name: sess.name, here: !!here, at: nowMs() });
    this.sendSession(target, { t: 'tpq', from: sess.name, here: !!here });
    fail(here ? `Asked ${target.name} to come over.` : `Teleport request sent to ${target.name}.`);
    return true;
  }

  answerTeleport(sess, ok) {
    const req = this.tpReqs.get(sess.token);
    if (!req) {
      this.notifyPlayer(sess, 'There is no teleport request to answer.');
      return;
    }
    this.tpReqs.delete(sess.token);
    const from = this.state.sessions[req.from];
    if (nowMs() - req.at > TP_REQUEST_MS) {
      this.notifyPlayer(sess, 'That teleport request has expired.');
      if (from && this.tokensOnline.has(from.token)) this.sysChatTo(from, `${sess.name} did not answer the teleport request.`);
      return;
    }
    const alive = !!(from && from !== sess && this.tokensOnline.has(from.token));
    if (!ok) {
      if (alive) this.sysChatTo(from, `${sess.name} declined your teleport request.`);
      return;
    }
    if (!alive) {
      this.notifyPlayer(sess, `${req.name} is no longer online.`);
      return;
    }
    // here: the player who was asked comes over to the one who asked.
    const mover = req.here ? sess : from;
    const host = req.here ? from : sess;
    this.teleportPlayer(mover, host.x, host.y);
    this.sysChatTo(mover, `Teleported to ${host.name}.`);
    this.notifyPlayer(host, `${mover.name} teleported to you.`);
    this.scheduleSave();
  }

  setTpPref(ctx, sess, off) {
    sess.tpoff = !!off;
    this.sendSession(sess, { t: 'prefs', tpoff: sess.tpoff, tradeoff: sess.tradeoff === true });
    this.sysChat(ctx.ws, off ? 'Teleports to you are now off.' : 'Teleports to you are now on.');
    this.scheduleSave();
  }

  // The "Teleports to me" setting in the settings window.
  handlePrefs(ctx, msg) {
    const sess = ctx.player;
    if (!sess) return;
    let changed = false;
    if (typeof msg.tpoff === 'boolean' && sess.tpoff !== msg.tpoff) {
      sess.tpoff = msg.tpoff;
      changed = true;
    }
    if (typeof msg.tradeoff === 'boolean' && sess.tradeoff !== msg.tradeoff) {
      sess.tradeoff = msg.tradeoff;
      changed = true;
    }
    this.sendSession(sess, { t: 'prefs', tpoff: sess.tpoff === true, tradeoff: sess.tradeoff === true });
    if (changed) this.scheduleSave();
  }

  // The map screen asks the server to jump to a tile column and row.
  handleWarp(ctx, msg) {
    const sess = ctx.player;
    if (!sess) return;
    const x = Math.floor(Number(msg.x));
    const y = Math.floor(Number(msg.y));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const tx = Math.max(0, Math.min(TILE_X - 1, x));
    const ty = Math.max(23, Math.min(TILE_Y - 1, y));
    this.teleportPlayer(sess, Math.round((tx + 0.5) * SUB), Math.round((ty + 0.2) * SUB));
    this.scheduleSave();
  }

  // ---------------------------------------------------------------- chat

  recordChat(msg) {
    const entry = { ts: nowMs(), from: msg.from, cc: msg.cc || '', m: msg.m, id: msg.id, role: Number(msg.role) || 0 };
    this.state.chatLog.push(entry);
    if (this.state.chatLog.length > 60) this.state.chatLog.splice(0, this.state.chatLog.length - 60);
    this.scheduleSave();
  }

  sendChatHistory(ws, count) {
    const lines = this.state.chatLog.slice(-count);
    for (const l of lines) {
      this.send(ws, { t: 'chat', from: l.from, cc: l.cc || '', m: l.m, id: l.id, ...(l.role ? { role: l.role } : {}) });
    }
  }

  handleChat(ctx, msg) {
    const sess = ctx.player;
    if (typeof msg.m !== 'string') return;
    const m = msg.m.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_CHAT);
    if (!m) return;
    const ch = Number(msg.ch);
    const channel = ch === 1 || ch === 2 ? ch : 0;

    if (m.startsWith('/')) {
      this.handleCommand(ctx, m);
      return;
    }

    if (channel === 1) {
      this.send(ctx.ws, { t: 'chat', from: '', cc: '', m: 'You are not in a guild.', sys: true, id: ++this.state.chatSeq });
      return;
    }

    const role = this.isAdminSession(sess) ? 2 : 0;
    const out = { t: 'chat', from: sess.name, cc: sess.cc, m, id: sess.id, ...(role ? { role } : {}) };
    if (channel === 2) {
      // Friends channel: no friends are online in the mock, so echo to the sender.
      this.send(ctx.ws, { ...out, ch: 2 });
      return;
    }
    this.recordChat(out);
    this.broadcast(out);
  }

  // Slash commands. The client sends them as chat text; /help and /ping are
  // handled by the client itself. Teleport commands work for every player;
  // the other admin commands work only for the admin account.
  handleCommand(ctx, raw) {
    const sess = ctx.player;
    const say = (text) => this.sysChat(ctx.ws, text);
    const parts = raw.slice(1).trim().split(/\s+/).filter(Boolean);
    const cmd = String(parts.shift() || '').toLowerCase();
    const rest = parts.join(' ');
    if (!cmd) return;
    const admin = this.isAdminSession(sess);
    if (cmd === 'tpaccept' || cmd === 'tpdeny') {
      this.answerTeleport(sess, cmd === 'tpaccept');
      return;
    }
    if (cmd === 'tp' || cmd === 'tpa') {
      const arg = rest.trim();
      if (/^off$/i.test(arg)) {
        this.setTpPref(ctx, sess, true);
        return;
      }
      if (/^on$/i.test(arg)) {
        this.setTpPref(ctx, sess, false);
        return;
      }
      // Only the admin's /tp goes straight to a player; everyone else asks.
      if (!admin) {
        this.requestTeleport(sess, arg, false, { viaCommand: true });
        return;
      }
    }
    if (cmd === 'tpahere') {
      this.requestTeleport(sess, rest.trim(), true, { viaCommand: true });
      return;
    }
    if (!admin) {
      say('Offline copy: that command is not available. /help and /ping work.');
      return;
    }
    if (cmd === 'admin' || cmd === 'panel') {
      if (cmd === 'panel') this.send(ctx.ws, { t: 'panel', d: this.adminPanelData() });
      say(`Admin panel: ${ctx.origin || ''}/admin (sign in with ${ADMIN_EMAIL}).`);
      return;
    }
    if (cmd === 'modhelp') {
      say('Admin commands: /admin, /panel, /give <item> [n], /giveall [n], /dirt [n], /announce <text>, /tphere <player>, /tp <player>, /goto <x> <y>, /who <player>.');
      return;
    }
    if (cmd === 'give') {
      let count = 1;
      let query = rest;
      const mLast = /^(.*\S)\s+(\d+)$/.exec(rest);
      if (mLast) {
        query = mLast[1];
        count = Math.floor(Number(mLast[2]));
      }
      if (!(count >= 1) || count > 1e9) {
        say('Use: /give <item> [count].');
        return;
      }
      const info = this.resolveItem(query);
      if (!info) {
        say(`Item not found: "${query}". Use the item id or full name, like /give t_worldeater 10.`);
        return;
      }
      this.adminAction({ action: 'item', target: sess.id, id: info.id, count, mode: 'add' });
      say(`Gave you ${fmtNum(count)} × ${this.catalogName(info.id)}.`);
      return;
    }
    if (cmd === 'giveall') {
      const count = parts[0] ? Math.floor(Number(parts[0])) : 1;
      if (!(count >= 1) || count > 1e6) {
        say('Use: /giveall [count].');
        return;
      }
      this.adminAction({ action: 'all', target: sess.id, count });
      say(`Gave you every item ×${fmtNum(count)}.`);
      return;
    }
    if (cmd === 'dirt') {
      const amount = parts[0] ? Math.floor(Number(parts[0])) : 1_000_000;
      if (!Number.isFinite(amount) || Math.abs(amount) > 1e15) {
        say('Use: /dirt <amount> (adds dirt).');
        return;
      }
      const res = this.adminAction({ action: 'dirt', target: sess.id, amount, mode: 'add' });
      say(res.ok ? `Dirt is now ${fmtNum(res.dirt)}.` : res.error);
      return;
    }
    if (cmd === 'announce') {
      if (!rest) {
        say('Use: /announce <text>.');
        return;
      }
      const res = this.adminAction({ action: 'announce', text: rest });
      say(res.ok ? res.message : res.error);
      return;
    }
    if (cmd === 'who') {
      const target = this.adminTarget(rest);
      if (!target) {
        say(`Player not found: ${rest || '(nobody)'}.`);
        return;
      }
      const row = this.adminPlayerRow(target);
      say(`${row.name}: ${row.admin ? 'admin' : row.guest ? 'guest' : 'account'}, ${fmtNum(row.dirt)} dirt, ${fmtNum(row.broken)} broken, ${row.online ? 'online' : 'offline'}, ${row.kinds} item kinds.`);
      return;
    }
    if (cmd === 'tphere') {
      const target = this.adminTarget(rest);
      if (!target) {
        say(`Player not found: ${rest || '(nobody)'}.`);
        return;
      }
      this.teleportPlayer(target, sess.x, sess.y);
      this.notifyPlayer(target, 'Admin brought you over.');
      say(`Brought ${target.name} to you.`);
      this.scheduleSave();
      return;
    }
    if (cmd === 'goto') {
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        say('Use: /goto <x> <y> in blocks.');
        return;
      }
      const tx = Math.max(0, Math.min(TILE_X - 1, Math.floor(x)));
      const ty = Math.max(0, Math.min(TILE_Y - 1, Math.floor(y)));
      this.teleportPlayer(sess, Math.round((tx + 0.5) * SUB), Math.round((ty + 0.2) * SUB));
      say(`Teleported to ${tx}, ${ty}.`);
      this.scheduleSave();
      return;
    }
    if (cmd === 'tp' || cmd === 'tpa') {
      // Admin /tp <player> goes straight there.
      const target = this.adminTarget(rest);
      if (!target) {
        say(`Player not found: ${rest || '(nobody)'}.`);
        return;
      }
      this.teleportPlayer(sess, target.x, target.y);
      say(`Teleported to ${target.name}.`);
      this.scheduleSave();
      return;
    }
    say(`The offline copy does not have /${cmd}. Open /admin for the admin panel.`);
  }

  botSay([botIdx, m]) {
    const bot = BOTS[botIdx];
    const out = { t: 'chat', from: bot.name, cc: bot.cc, m, id: bot.id };
    this.recordChat(out);
    this.broadcast(out);
  }

  scheduleBotChat() {
    if (this.closed) return;
    const delay = 9000 + crypto.randomInt(0, 5000);
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      if (this.closed) return;
      if (this.tokensOnline.size > 0) {
        this.botSay(CHAT_LOOP[this.botIndex % CHAT_LOOP.length]);
        this.botIndex += 1;
      }
      this.scheduleBotChat();
    }, delay);
    if (this.botTimer.unref) this.botTimer.unref();
  }

  handleClog(ctx) {
    const l = this.state.chatLog.slice(-60).map((c) => ({ t: c.ts, n: c.from, m: c.m }));
    this.send(ctx.ws, { t: 'clog', l });
  }

  // ---------------------------------------------------------------- boards

  handleBoard(ctx, msg) {
    const sess = ctx.player;
    const k = ['b', 'p', 'c', 'g'].includes(msg.k) ? msg.k : 'b';
    const from = clampInt(msg.from, 0, 10000, 0);
    const n = clampInt(msg.n, 1, 100, 10);

    if (k === 'g') {
      const res = this.guildBoard();
      this.send(ctx.ws, {
        t: 'board',
        k,
        from,
        rows: res.rows.slice(from, from + n),
        x: res.x.slice(from, from + n),
        total: res.total,
        rank: res.rank,
        mine: res.mine,
      });
      return;
    }
    if (k === 'c') {
      const res = this.countryBoard(sess);
      this.send(ctx.ws, {
        t: 'board',
        k,
        from,
        rows: res.rows.slice(from, from + n),
        total: res.total,
        rank: res.rank,
        mine: res.mine,
        cc: res.cc,
      });
      return;
    }
    const ccFilter = String(msg.cc || '').trim().toUpperCase().slice(0, 2);
    const res = this.playerBoard(k, sess, ccFilter);
    this.send(ctx.ws, {
      t: 'board',
      k,
      from,
      rows: res.rows.slice(from, from + n),
      total: res.total,
      rank: res.rank,
      mine: res.mine,
      cc: res.cc,
    });
  }

  handlePinfo(ctx, msg) {
    const sess = ctx.player;
    const raw = String(msg.name || '').trim();
    if (!raw) return;
    const want = raw.toLowerCase();
    const bare = want.replace(/\*+$/g, '');

    const base = {
      role: 0,
      su: 0,
      cr: 0,
      guest: false,
      online: true,
      me: false,
      opened: 0,
      ach: 0,
      kinds: 0,
      all: 229,
      friend: 'no',
      guild: [-1, '', ''],
    };

    const self = want === String(sess.name).toLowerCase();
    if (self) {
      const b = this.playerBoard('b', sess, '');
      const p = this.playerBoard('p', sess, '');
      this.send(ctx.ws, {
        t: 'pinfo',
        p: {
          me: true,
          name: sess.name,
          guest: sess.guest !== false,
          broken: Math.max(0, Math.floor(Number(sess.me.broken) || 0)),
          rankB: b.rank,
          play: this.playOf(sess),
          rankP: p.rank,
          kinds: itemKinds(sess.me.items),
          all: 229,
          ach: 0,
          opened: Number(sess.me.opened) || 0,
        },
      });
      return;
    }

    const all = this.allPlayers();
    const bSorted = all.filter((x) => x.broken > 0).sort((a, b) => b.broken - a.broken || a.name.localeCompare(b.name));
    const pSorted = all.filter((x) => x.play > 0).sort((a, b) => b.play - a.play || a.name.localeCompare(b.name));
    const bot = BOTS.find((x) => x.name.toLowerCase() === bare || x.name.toLowerCase() === want);
    const other = Object.values(this.state.sessions).find((s) => String(s.name).toLowerCase() === want);
    const found = bot
      ? {
          name: bot.name,
          cc: bot.cc,
          broken: bot.broken,
          play: bot.play,
          id: bot.id,
          guest: false,
          online: true,
          created: Date.UTC(2026, 5, 12),
          seen: nowMs(),
        }
      : other
        ? {
            name: other.name,
            cc: other.cc || 'US',
            broken: Math.max(0, Math.floor(Number(other.me?.broken) || 0)),
            play: this.playOf(other),
            id: other.id,
            guest: other.guest !== false,
            online: this.tokensOnline.has(other.token),
            role: this.isAdminSession(other) ? 2 : 0,
            created: other.created || nowMs(),
            seen: other.lastSeen || nowMs(),
          }
        : null;

    if (!found) {
      this.send(ctx.ws, {
        t: 'pinfo',
        p: {
          ...base,
          name: raw,
          cc: '',
          online: false,
          broken: 0,
          rankB: 0,
          play: 0,
          rankP: 0,
          created: 0,
          seen: 0,
        },
      });
      return;
    }

    const rankB = bSorted.findIndex((x) => x.id === found.id || x.name === found.name) + 1;
    const rankP = pSorted.findIndex((x) => x.id === found.id || x.name === found.name) + 1;
    this.send(ctx.ws, {
      t: 'pinfo',
      p: {
        ...base,
        name: found.name,
        cc: found.cc,
        online: found.online,
        guest: found.guest,
        role: found.role || 0,
        broken: found.broken,
        rankB,
        play: found.play,
        rankP,
        created: found.created,
        seen: found.seen,
      },
    });
  }

  handleBrk(ctx) {
    const sess = ctx.player;
    const broken = Math.max(0, Math.floor(Number(sess.me.broken) || 0));
    const by = Object.entries(sess.brkBy || {})
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);
    this.send(ctx.ws, {
      t: 'brk',
      you: broken,
      pets: 0,
      by,
      world: this.leftCount(),
      total: WORLD_START_LEFT,
    });
  }
}

export default MockBackend;
