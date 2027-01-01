// Local mock of the Dirtillion game backend.
// It speaks the same WebSocket messages as the real server, but keeps every
// account, guest session, world edit, chat line, leaderboard entry, pack
// item, and piece of gear on this machine. No network requests leave this
// process.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import { PACK_CATS, buyPack, cleanItems, itemCatalog, itemInfo, itemKinds, maxPackTier, rollPackItem } from './packs.mjs';
import { ITEM_NAMES } from './item-names.mjs';
import { applyMove, initialGame, moveString } from './chess.mjs';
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

// Social features: trade, guilds, friends, chess, events, shop and reports.
const TRADE_REQUEST_MS = 45_000;
const TRADE_LOCK_MS = 3_000;
const DUEL_REQUEST_MS = 45_000;
const DUEL_CLOCK_MS = 180_000;
const DUEL_START_MS = 3_000;
const GUILD_FOUND_COST = 10_000_000;
const GUILD_CHANGE_MS = 7 * 24 * 3600 * 1000;
const GUILD_BASE_CAP = 10;
const GUILD_CAP_STEP = 5;
const GUILD_MAX_CAP = 50;
const GUILD_LEVELS = [
  { need: 2e7, cost: 5e6 },
  { need: 6e7, cost: 1e7 },
  { need: 15e7, cost: 2e7 },
  { need: 35e7, cost: 4e7 },
  { need: 7e8, cost: 75e6 },
  { need: 125e7, cost: 125e6 },
  { need: 2e9, cost: 2e8 },
  { need: 3e9, cost: 3e8 },
];
const GUILD_MAX_LEVEL = GUILD_LEVELS.length + 1;
const SUPPORT_PLACES = [0, 20, 30];
const SUP_COLOR_COUNT = 8;
const SUP_THEME_COUNT = 8;
const SHOP_PRICES = { sup: '$4.99', super: '$9.99', up: '$4.99' };
const CONCEPT_PRICE = '$9.99';
const CC_MIN_VIEWS = 10_000;
const EVENT_FIRST_DELAY_MS = 20_000;
const EVENT_GAP_MS = 45_000;
const GOLD_EVENT_MS = 150_000;
const BOSS_EVENT_MS = 180_000;
// Example Special Concepts shown in the shop's "Examples" box.
const SHOP_MADE = [
  { item: 't_grandmaster', kind: 'tool', who: 'GraniteGreta', done: Date.UTC(2026, 9, 14) },
  { item: 'c_dragonarmor', kind: 'cloth', who: 'DeepDiggle', done: Date.UTC(2026, 9, 22) },
  { item: 'p_prismfox', kind: 'pet', who: 'MoltenMole', done: Date.UTC(2026, 10, 3) },
];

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

// Supporter tag value: the page reads this number next to a name.
// tier 1 = Supporter, tier 2 = Super Supporter; look packs colors and switches.
function suTag(tier, look) {
  if (tier !== 1 && tier !== 2) return 0;
  const l = Number(look) || 0;
  const plain = !!(l & 256);
  const superStyle = tier === 2 && !plain;
  const c = l & 15;
  const u = (l >> 4) & 15;
  const idx = Math.min(superStyle ? u : c, (superStyle ? SUP_THEME_COUNT : SUP_COLOR_COUNT) - 1);
  return (
    (superStyle ? 2 : 1) |
    (idx << 2) |
    (l & 512 ? 0 : 64) |
    (l & 1024 ? 0 : 256) |
    (tier === 2 ? 128 | (l & 2048 ? 0 : 512) | (l & 4096 ? 0 : 1024) : 0)
  );
}

function cleanLook(raw) {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 0) return 0;
  return n & 0x1fff;
}

function validGuildName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (name.length < 3 || name.length > 16) return null;
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9]| (?! ))*$/.test(name) || name.endsWith(' ')) return null;
  return name;
}

function inBadge(idx) {
  const x = (idx % 16) + 0.5 - 8;
  const y = Math.floor(idx / 16) + 0.5 - 8;
  return x * x + y * y <= 64;
}

// A guild logo is 256 characters: "." or a hex digit for one of 16 colors.
// Only the round badge can hold color, and it needs a visible picture.
function validGuildLogo(raw) {
  const logo = String(raw ?? '');
  if (!/^[.0-9a-f]{256}$/.test(logo)) return false;
  for (let i = 0; i < 256; i++) if ((logo[i] !== '.') !== inBadge(i)) return false;
  const counts = new Map();
  for (let i = 0; i < 256; i++) {
    if (!inBadge(i) || logo[i] === '.') continue;
    counts.set(logo[i], (counts.get(logo[i]) ?? 0) + 1);
  }
  let bg = '.';
  let bgN = 0;
  for (const [c, n] of counts) if (n > bgN) ((bgN = n), (bg = c));
  let n = 0;
  let minX = 16;
  let maxX = -1;
  let minY = 16;
  let maxY = -1;
  for (let i = 0; i < 256; i++) {
    if (!inBadge(i) || logo[i] === '.' || logo[i] === bg) continue;
    n++;
    const x = i % 16;
    const y = Math.floor(i / 16);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return n >= 24 && maxX - minX + 1 >= 6 && maxY - minY + 1 >= 6;
}

// A round badge logo for the seeded guilds (ids 1..10): rings of colour
// inside the round badge, "." outside it.
function seedLogo(id) {
  const n = Math.max(1, Math.floor(Number(id) || 1));
  const colors = '0123456789abcdef';
  const ring = colors[(n * 3 + 1) % 16];
  const mid = colors[(n * 5 + 7) % 16];
  const core = colors[(n * 7 + 11) % 16];
  let s = '';
  for (let i = 0; i < 256; i++) {
    const x = (i % 16) + 0.5 - 8;
    const y = Math.floor(i / 16) + 0.5 - 8;
    const d2 = x * x + y * y;
    if (d2 > 64) s += '.';
    else if (d2 > 42) s += ring;
    else if (d2 > 14) s += mid;
    else s += core;
  }
  return s;
}

function validConceptName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return name.length >= 2 && name.length <= 24 && /^[\p{L}\p{N}][\p{L}\p{N} '\-.!&]*$/u.test(name) ? name : null;
}

function guildNeed(level) {
  return GUILD_LEVELS[Math.max(1, level | 0) - 1] ?? null;
}

function guildCapFor(level) {
  return Math.min(GUILD_MAX_CAP, GUILD_BASE_CAP + GUILD_CAP_STEP * (Math.max(1, Math.min(GUILD_MAX_LEVEL, level | 0)) - 1));
}

function dayKey(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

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
    guilds: {},
    nextGuildId: 101,
    reports: [],
    nextReportId: 1,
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
    this.trades = new Map(); // active trades
    this.tradeSeq = 0;
    this.tradeReqs = new Map(); // target token -> request to trade
    this.duels = new Map(); // active chess games
    this.duelSeq = 0;
    this.duelReqs = new Map(); // target token -> chess challenge
    this.event = null; // current Golden Dirt or Dr. Destructor event
    this.botBoss = null; // in-memory Dr. Destructor bot for solo automatic events
    this.botBossSeq = 0;
    this.eventSeq = 0;
    this.eventCount = 0;
    this.eventNextAt = 0;
    this.tickTimer = setInterval(() => this.slowTick(), 1000);
    if (this.tickTimer.unref) this.tickTimer.unref();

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
          guilds: {},
          nextGuildId: 101,
          reports: [],
          nextReportId: 1,
          ...raw,
        };
        if (typeof state.guilds !== 'object' || state.guilds === null || Array.isArray(state.guilds)) state.guilds = {};
        if (!Array.isArray(state.reports)) state.reports = [];
        if (!Number.isFinite(Number(state.nextGuildId))) state.nextGuildId = 101;
        state.nextGuildId = Math.max(101, Math.floor(Number(state.nextGuildId) || 101));
        if (!Number.isFinite(Number(state.nextReportId))) state.nextReportId = 1;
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
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.trades.clear();
    this.tradeReqs.clear();
    this.duels.clear();
    this.duelReqs.clear();
    this.event = null;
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

  guildBoard(sess) {
    const acc = this.accountOf(sess);
    const own = this.guildOfAccount(acc);
    const list = this.allGuildsSorted();
    const idx = own ? list.findIndex((g) => g.id === own.id) : -1;
    const ranked = idx >= 0 && (list[idx].broken || 0) > 0;
    return {
      rows: list.map((g) => [g.name, '', g.seed ? g.seed.members : (g.members || []).length, g.broken || 0]),
      x: list.map((g) => [g.id, g.level || 1]),
      total: list.length,
      rank: ranked ? idx + 1 : 0,
      mine: ranked ? list[idx].broken || 0 : 0,
    };
  }

  // ---------------------------------------------------------------- accounts

  accountsList() {
    return Object.values(this.state.accounts || {});
  }

  // The account behind a signed-in session, or null for guests.
  accountOf(sess) {
    if (!sess || sess.guest !== false) return null;
    const acc = this.state.accounts[sess.accountId];
    return acc ? this.ensureAccount(acc) : null;
  }

  // Fill in the social fields on an account (friends, guild, supporter, shop).
  ensureAccount(acc) {
    if (!acc || typeof acc !== 'object') return acc;
    if (!Array.isArray(acc.friends)) acc.friends = [];
    if (!Array.isArray(acc.freq)) acc.freq = [];
    if (!Array.isArray(acc.fsent)) acc.fsent = [];
    if (!Array.isArray(acc.ginv)) acc.ginv = [];
    if (!Number.isFinite(Number(acc.guildId))) acc.guildId = 0;
    if (!acc.sup || typeof acc.sup !== 'object' || Array.isArray(acc.sup)) acc.sup = { tier: 0, look: 0, pet: '', at: 0 };
    if (!Number.isFinite(Number(acc.sup.tier))) acc.sup.tier = 0;
    if (!Number.isFinite(Number(acc.sup.look))) acc.sup.look = 0;
    if (typeof acc.sup.pet !== 'string') acc.sup.pet = '';
    if (!Number.isFinite(Number(acc.sup.at))) acc.sup.at = 0;
    if (!Array.isArray(acc.supBuys)) acc.supBuys = [];
    if (!Array.isArray(acc.concepts)) acc.concepts = [];
    if (!Number.isFinite(Number(acc.nextConceptId))) acc.nextConceptId = 1;
    if (typeof acc.creator !== 'boolean') acc.creator = acc.creator === 1 || acc.creator === true;
    if (!Number.isFinite(Number(acc.creatorSince))) acc.creatorSince = 0;
    if (typeof acc.ccClaim !== 'string') acc.ccClaim = '';
    if (!acc.ccApp || typeof acc.ccApp !== 'object' || Array.isArray(acc.ccApp)) acc.ccApp = null;
    if (!acc.pendingPay || typeof acc.pendingPay !== 'object' || Array.isArray(acc.pendingPay)) acc.pendingPay = null;
    return acc;
  }

  suOfAccount(acc) {
    if (!acc) return 0;
    this.ensureAccount(acc);
    return suTag(acc.sup.tier, acc.sup.look);
  }

  creatorOfAccount(acc) {
    return !!(acc && acc.creator === true);
  }

  roleOfAccount(acc) {
    return this.isAdminAccount(acc) ? 2 : 0;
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
    this.ensureAccount(acc);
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
    this.sessionGone(sess);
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
    this.state.accounts[id] = this.ensureAccount({ id, name, email, salt, passHash: hash, token: sess.token, created: now, admin: false });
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
    else {
      this.announceJoin(target);
      this.notifyFriendsOf(target);
    }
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

  adminReports() {
    return (Array.isArray(this.state.reports) ? this.state.reports : []).slice(-100).reverse();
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
    this.sessionGone(sess);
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
      case 'friend':
        if (sess) this.handleFriend(ctx, msg);
        break;
      case 'guild':
        if (sess) this.handleGuild(ctx, msg);
        break;
      case 'report':
        if (sess) this.handleReport(ctx, msg);
        break;
      case 'trade':
        if (sess) this.requestTrade(ctx, msg.name);
        break;
      case 'tans':
        if (sess) this.answerTrade(ctx, msg.ok === true);
        break;
      case 'tready':
        if (sess) this.tradeReady(ctx, msg);
        break;
      case 'toffer':
        if (sess) this.tradeOffer(ctx, msg);
        break;
      case 'tcancel':
        if (sess) this.cancelTradeOf(sess);
        break;
      case 'tsay':
        if (sess) this.tradeSay(ctx, msg);
        break;
      case 'dask':
        if (sess) this.requestChess(ctx, msg.name);
        break;
      case 'dans':
        if (sess) this.answerChess(ctx, msg.ok === true);
        break;
      case 'dmove':
        if (sess) this.chessMove(ctx, msg);
        break;
      case 'dresign':
        if (sess) this.chessResign(ctx, msg);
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
        if (sess) this.handleShop(ctx, msg);
        break;
      case 'sup':
        if (sess) this.handleSup(ctx, msg);
        break;
      case 'cc':
        if (sess) this.handleCc(ctx, msg);
        break;
      case 'voice':
        if (sess) this.handleVoice(ctx);
        break;
      case 'evgo':
        if (sess) this.eventGo(ctx);
        break;
      case 'glogo':
        if (sess) this.handleGlogo(ctx, msg);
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
      case 'room':
      case 'ph':
      case 'blink':
      case 'kiss':
      case 'pound':
      case 'mv':
      case 'lop':
      case 'lined':
      case 'ccdo':
      case 'ccrm':
      case 'cdo':
        break;
      default:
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
    if (!wasOnline) {
      this.announceJoin(sess);
      this.notifyFriendsOf(sess);
    }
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
      voice: sess.guest === false,
    });

    const b = this.playerBoard('b', sess, '');
    this.send(ws, {
      t: 'lb',
      top: b.rows.slice(0, 10).map((r) => [r[0], r[1], r[3]]),
      rank: b.rank,
      mine: b.mine,
    });

    const bOwn = this.guildOfSess(sess);
    const bAcc = this.accountOf(sess);
    this.send(ws, { t: 'tag', g: bOwn ? bOwn.id : 0, cr: this.creatorOfAccount(bAcc) ? 1 : 0, gl: 0, su: this.suOfAccount(bAcc) });
    this.send(ws, { t: 'shop', d: this.shopInfo(sess) });
    this.send(ws, this.supMessage(sess));
    this.send(ws, this.petBagFor(sess));
    this.send(ws, this.friendsMessage(sess));
    const bDuel = this.duelOfToken(sess.token);
    if (bDuel) this.send(ws, this.duelPayloadFor(bDuel, sess.token));
    // A player who joins while an event is running must still see its bar,
    // and the golden dirt's position so it can be drawn and hit.
    if (this.event) {
      this.send(ws, this.eventWire());
      if (this.event.k === 'gold') this.send(ws, { t: 'gd', x: this.event.x, y: this.event.y });
      else if (this.event.k === 'boss' && this.event.bot) for (const m of this.botBossWire() || []) this.send(ws, m);
    }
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

  // Batched form of a move: 6 numbers per sample (x, y, vx, vy, f, a).
  // The offline page does not send it, but older pages can; use the last sample.
  movePlayerBatch(sess, arr) {
    for (let i = arr.length - 6; i >= 0; i -= 6) {
      const x = Number(arr[i]);
      const y = Number(arr[i + 1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      this.setPosition(sess, x, y);
      this.movePose(sess, arr[i + 2], arr[i + 3], arr[i + 4], arr[i + 5]);
      this.announcePos(sess);
      return;
    }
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
    if (this.event && this.hitEvent(sess, plan, px, py, dist)) return;
    const broken = this.carveCells(plan.tiles);
    const pieces = broken.length / 2;
    if (pieces < 1) return;

    // The same yield multiplier the client shows (1 + yield mods, plus the
    // expected extra dirt from jackpot and nugget clothes).
    const gain = Math.max(pieces, Math.round(pieces * plan.yieldMult));
    me.dirt = Math.max(0, Math.floor(Number(me.dirt) || 0)) + gain;
    me.life = Math.max(0, Math.floor(Number(me.life) || 0)) + gain;
    me.broken = Math.max(0, Math.floor(Number(me.broken) || 0)) + pieces;
    const ownGuild = this.guildOfSess(sess);
    if (ownGuild) {
      ownGuild.xp = Math.max(0, Math.floor(Number(ownGuild.xp) || 0)) + pieces;
      ownGuild.broken = Math.max(0, Math.floor(Number(ownGuild.broken) || 0)) + pieces;
    }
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
    const acc = this.accountOf(sess);
    const ownGuild = this.guildOfSess(sess);
    const info = {
      id: sess.id,
      name: sess.name,
      cc: sess.cc || '',
      guest: sess.guest !== false,
      role: this.isAdminSession(sess) ? 2 : 0,
      tool: me.tool ?? null,
      worn: { ...(me.worn || {}) },
      su: this.suOfAccount(acc),
      g: ownGuild ? ownGuild.id : 0,
      gl: 0,
      cr: this.creatorOfAccount(acc) ? 1 : 0,
    };
    if (this.event && this.event.k === 'boss' && this.event.bossToken === sess.token) info.boss = true;
    return info;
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
    this.announcePlayer(sess);
    this.announcePos(sess);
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

  setTradePref(ctx, sess, off) {
    sess.tradeoff = !!off;
    this.sendSession(sess, { t: 'prefs', tpoff: sess.tpoff === true, tradeoff: sess.tradeoff === true });
    this.sysChat(ctx.ws, off ? 'Trade requests to you are now off.' : 'Trade requests to you are now on.');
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

  // ---------------------------------------------------------------- friends

  accountSession(acc) {
    if (!acc || !acc.token) return null;
    const sess = this.state.sessions[acc.token];
    return sess && sess.guest === false && String(sess.accountId) === String(acc.id) ? sess : null;
  }

  friendEntry(acc, id) {
    const other = this.state.accounts[String(id)];
    if (!other) return null;
    this.ensureAccount(other);
    const sess = this.accountSession(other);
    const on = !!(sess && this.tokensOnline.has(sess.token));
    return {
      id: String(other.id),
      name: other.name,
      cc: (sess && sess.cc) || 'US',
      on,
      role: this.roleOfAccount(other),
      su: this.suOfAccount(other),
      seen: on ? nowMs() : (sess && sess.lastSeen) || other.created || nowMs(),
    };
  }

  friendsMessage(sess) {
    const acc = this.accountOf(sess);
    if (!acc) return { t: 'friends', list: [], req: [], sent: [] };
    const keep = (list) => list.filter((id) => this.state.accounts[String(id)]);
    acc.friends = keep(acc.friends);
    acc.freq = keep(acc.freq);
    acc.fsent = keep(acc.fsent);
    const list = acc.friends
      .map((id) => this.friendEntry(acc, id))
      .filter(Boolean)
      .map(({ id, ...row }) => row);
    const req = acc.freq
      .map((id) => this.friendEntry(acc, id))
      .filter(Boolean)
      .map((row) => [row.name, row.cc]);
    const sent = acc.fsent
      .map((id) => this.state.accounts[String(id)]?.name)
      .filter(Boolean);
    return { t: 'friends', list, req, sent };
  }

  sendFriends(sess) {
    if (sess) this.sendSession(sess, this.friendsMessage(sess));
  }

  // Tell a player's friends that they came online or left.
  notifyFriendsOf(sess) {
    const acc = this.accountOf(sess);
    if (!acc) return;
    for (const id of acc.friends) {
      const other = this.state.accounts[String(id)];
      const otherSess = other ? this.accountSession(other) : null;
      if (otherSess && this.tokensOnline.has(otherSess.token)) this.sendFriends(otherSess);
    }
  }

  friendStatus(sess, targetAcc) {
    const acc = this.accountOf(sess);
    if (!acc || !targetAcc) return 'no';
    this.ensureAccount(targetAcc);
    if (acc.friends.includes(targetAcc.id)) return 'yes';
    if (acc.fsent.includes(targetAcc.id)) return 'sent';
    if (acc.freq.includes(targetAcc.id)) return 'got';
    return 'no';
  }

  handleFriend(ctx, msg) {
    const sess = ctx.player;
    const acc = this.accountOf(sess);
    if (!acc) {
      this.toast(ctx.ws, 'Make an account to add friends. It is free and keeps everything you have.');
      return;
    }
    const action = String(msg.a || '');
    const name = String(msg.name || '').trim().replace(/\*+$/, '');
    if (!name) return;
    const other = this.findAccountByName(name);
    if (!other) {
      this.toast(ctx.ws, `Player not found: ${name} (friends are for accounts).`);
      return;
    }
    this.ensureAccount(other);
    if (other.id === acc.id) {
      this.toast(ctx.ws, 'That is you.');
      return;
    }
    const drop = (list, id) => list.filter((x) => String(x) !== String(id));
    let changed = false;
    const otherSess = this.accountSession(other);
    const otherOnline = !!(otherSess && this.tokensOnline.has(otherSess.token));
    if (action === 'add') {
      if (acc.friends.includes(other.id)) {
        this.toast(ctx.ws, `You and ${other.name} are already friends.`);
        return;
      }
      if (acc.fsent.includes(other.id)) {
        this.toast(ctx.ws, `You already asked ${other.name}.`);
        return;
      }
      if (acc.freq.includes(other.id)) {
        // They already asked: adding them accepts the request.
        acc.freq = drop(acc.freq, other.id);
        other.fsent = drop(other.fsent, acc.id);
        acc.friends.push(other.id);
        other.friends.push(acc.id);
        this.toast(ctx.ws, `You and ${other.name} are now friends.`);
        if (otherOnline) this.sendSession(otherSess, { t: 'toast', m: `${acc.name} accepted your friend request.` });
      } else {
        acc.fsent.push(other.id);
        other.freq.push(acc.id);
        this.toast(ctx.ws, `Friend request sent to ${other.name}.`);
        if (otherOnline) this.sendSession(otherSess, { t: 'toast', m: `${acc.name} wants to be your friend.` });
      }
      changed = true;
    } else if (action === 'accept') {
      if (!acc.freq.includes(other.id)) {
        this.toast(ctx.ws, `${other.name} did not ask to be friends.`);
        return;
      }
      acc.freq = drop(acc.freq, other.id);
      other.fsent = drop(other.fsent, acc.id);
      if (!acc.friends.includes(other.id)) acc.friends.push(other.id);
      if (!other.friends.includes(acc.id)) other.friends.push(acc.id);
      this.toast(ctx.ws, `You and ${other.name} are now friends.`);
      if (otherOnline) this.sendSession(otherSess, { t: 'toast', m: `${acc.name} accepted your friend request.` });
      changed = true;
    } else if (action === 'deny') {
      if (!acc.freq.includes(other.id)) return;
      acc.freq = drop(acc.freq, other.id);
      other.fsent = drop(other.fsent, acc.id);
      changed = true;
    } else if (action === 'remove') {
      const had = acc.friends.includes(other.id) || acc.fsent.includes(other.id) || acc.freq.includes(other.id);
      if (!had) return;
      acc.friends = drop(acc.friends, other.id);
      acc.fsent = drop(acc.fsent, other.id);
      acc.freq = drop(acc.freq, other.id);
      other.friends = drop(other.friends, acc.id);
      other.fsent = drop(other.fsent, acc.id);
      other.freq = drop(other.freq, acc.id);
      this.toast(ctx.ws, `Removed ${other.name}.`);
      changed = true;
    } else {
      return;
    }
    if (changed) {
      this.sendFriends(sess);
      if (otherOnline) this.sendFriends(otherSess);
      this.scheduleSave();
    }
  }

  // ---------------------------------------------------------------- guilds

  guildOfAccount(acc) {
    if (!acc) return null;
    this.ensureAccount(acc);
    const g = acc.guildId ? this.state.guilds[String(acc.guildId)] : null;
    return g && Array.isArray(g.members) && g.members.some((id) => String(id) === String(acc.id)) ? g : null;
  }

  guildOfSess(sess) {
    return this.guildOfAccount(this.accountOf(sess));
  }

  guildLeaderAccount(g) {
    return this.state.accounts[String(g.leaderId)] || null;
  }

  guildExtra(g) {
    const lead = this.guildLeaderAccount(g);
    if (!lead) return 0;
    this.ensureAccount(lead);
    return SUPPORT_PLACES[lead.sup.tier] || 0;
  }

  guildCap(g) {
    return guildCapFor(g.level || 1) + this.guildExtra(g);
  }

  allGuildsSorted() {
    const rows = [];
    for (const sg of GUILDS) rows.push({ id: sg.id, name: sg.name, logo: seedLogo(sg.id), level: sg.level, xp: 0, broken: sg.dirt, members: [], seed: sg, created: Date.UTC(2026, 2, 1) });
    for (const g of Object.values(this.state.guilds)) {
      if (!g || !Array.isArray(g.members)) continue;
      rows.push({ id: g.id, name: g.name, logo: g.logo || '', level: g.level || 1, xp: g.xp || 0, broken: g.broken || 0, members: g.members, created: g.created || nowMs() });
    }
    rows.sort((a, b) => b.broken - a.broken || a.name.localeCompare(b.name));
    return rows;
  }

  guildWire(g, viewerAcc, view = false) {
    const sorted = this.allGuildsSorted();
    const rank = sorted.findIndex((x) => x.id === g.id) + 1;
    const leader = this.guildLeaderAccount(g);
    const tier = leader ? this.ensureAccount(leader).sup.tier || 0 : 0;
    const extra = SUPPORT_PLACES[tier] || 0;
    const base = guildCapFor(g.level || 1);
    const members = [];
    for (const id of g.members || []) {
      const a = this.state.accounts[String(id)];
      if (!a) continue;
      this.ensureAccount(a);
      const sess = this.accountSession(a);
      const on = !!(sess && this.tokensOnline.has(sess.token));
      members.push({
        name: a.name,
        cc: (sess && sess.cc) || 'US',
        role: this.roleOfAccount(a),
        su: this.suOfAccount(a),
        cr: this.creatorOfAccount(a) ? 1 : 0,
        leader: String(a.id) === String(g.leaderId),
        on,
        broken: Math.max(0, Math.floor(Number(sess && sess.me ? sess.me.broken : 0) || 0)),
      });
    }
    members.sort((a, b) => Number(b.leader) - Number(a.leader) || Number(b.on) - Number(a.on) || b.broken - a.broken || a.name.localeCompare(b.name));
    return {
      id: g.id,
      name: g.name,
      logo: g.logo || '',
      level: g.level || 1,
      xp: g.xp || 0,
      cap: base + extra,
      extra,
      broken: g.broken || 0,
      rank: rank > 0 ? rank : 0,
      leader: leader ? leader.name : '-',
      created: g.created || nowMs(),
      lead: !!(viewerAcc && String(g.leaderId) === String(viewerAcc.id)),
      mine: !!(viewerAcc && (g.members || []).some((id) => String(id) === String(viewerAcc.id))),
      members,
      nameNext: Number(g.nameNext) || 0,
      logoNext: Number(g.logoNext) || 0,
    };
  }

  guildInvites(acc) {
    if (!acc) return [];
    this.ensureAccount(acc);
    const out = [];
    for (const inv of acc.ginv) {
      const g = this.state.guilds[String(inv.id)];
      if (!g) continue;
      out.push([g.id, g.name, g.logo || '', inv.by || '']);
    }
    return out;
  }

  sendGuildState(sess) {
    const acc = this.accountOf(sess);
    const g = this.guildOfAccount(acc);
    this.sendSession(sess, { t: 'guild', g: g ? this.guildWire(g, acc) : null, inv: this.guildInvites(acc) });
  }

  broadcastGuild(g) {
    for (const id of g.members || []) {
      const a = this.state.accounts[String(id)];
      const sess = a ? this.accountSession(a) : null;
      if (sess && this.tokensOnline.has(sess.token)) this.sendGuildState(sess);
    }
  }

  announceGuildLogo(g) {
    this.broadcast({ t: 'glogo', g: [[g.id, g.name, g.logo || '', 0]] });
  }

  sendTag(sess) {
    const acc = this.accountOf(sess);
    const g = this.guildOfSess(sess);
    this.sendSession(sess, {
      t: 'tag',
      g: g ? g.id : 0,
      cr: this.creatorOfAccount(acc) ? 1 : 0,
      gl: 0,
      su: this.suOfAccount(acc),
    });
  }

  guildAddMember(g, acc) {
    if (!g.members.some((id) => String(id) === String(acc.id))) g.members.push(acc.id);
    acc.guildId = g.id;
    acc.ginv = acc.ginv.filter((inv) => String(inv.id) !== String(g.id));
    const sess = this.accountSession(acc);
    if (sess) {
      this.sendTag(sess);
      this.announcePlayer(sess);
    }
  }

  guildRemoveMember(g, acc) {
    g.members = g.members.filter((id) => String(id) !== String(acc.id));
    if (String(acc.guildId) === String(g.id)) acc.guildId = 0;
    const sess = this.accountSession(acc);
    if (sess) {
      this.sendTag(sess);
      this.announcePlayer(sess);
    }
  }

  guildChatTo(g, out) {
    for (const id of g.members || []) {
      const a = this.state.accounts[String(id)];
      const sess = a ? this.accountSession(a) : null;
      if (sess && this.tokensOnline.has(sess.token)) this.sendSession(sess, out);
    }
  }

  handleGuild(ctx, msg) {
    const sess = ctx.player;
    const acc = this.accountOf(sess);
    const action = String(msg.a || 'get');
    const say = (text) => this.toast(ctx.ws, text);
    if (action === 'view') {
      const id = Number(msg.id);
      const g = this.state.guilds[String(id)];
      if (g && Array.isArray(g.members)) {
        this.send(ctx.ws, { t: 'guild', view: true, g: this.guildWire(g, acc, true) });
        return;
      }
      const sg = GUILDS.find((x) => x.id === id);
      if (sg) {
        const sorted = this.allGuildsSorted();
        const rank = sorted.findIndex((x) => x.id === sg.id) + 1;
        this.send(ctx.ws, {
          t: 'guild',
          view: true,
          g: {
            id: sg.id, name: sg.name, logo: seedLogo(sg.id), level: sg.level, xp: 0, cap: guildCapFor(sg.level), extra: 0, broken: sg.dirt,
            rank, leader: '-', created: Date.UTC(2026, 2, 1), lead: false, mine: false, members: [], nameNext: 0, logoNext: 0,
          },
        });
        return;
      }
      this.send(ctx.ws, { t: 'guild', view: true, g: null });
      return;
    }
    if (action === 'get') {
      this.sendGuildState(sess);
      return;
    }
    if (!acc) {
      say('Guilds are for accounts: make an account first.');
      this.sendGuildState(sess);
      return;
    }
    const g = this.guildOfAccount(acc);
    const now = nowMs();
    if (action === 'create') {
      if (g) return say('You are already in a guild.');
      const name = validGuildName(msg.name);
      if (!name) return say('A guild name: 3 to 16 letters, digits or spaces.');
      if (!validGuildLogo(msg.logo)) return say('Draw something on your badge: at least 24 squares in another colour than its background, 6 wide and 6 tall.');
      const taken = Object.values(this.state.guilds).some((x) => String(x.name).toLowerCase() === name.toLowerCase()) || GUILDS.some((x) => x.name.toLowerCase() === name.toLowerCase());
      if (taken) return say('That guild name is taken.');
      if (Math.floor(Number(sess.me.dirt) || 0) < GUILD_FOUND_COST) return say(`Founding a guild costs ${fmtNum(GUILD_FOUND_COST)} dirt.`);
      sess.me.dirt = Math.floor(Number(sess.me.dirt) || 0) - GUILD_FOUND_COST;
      this.sendSession(sess, { t: 'me', me: { dirt: sess.me.dirt } });
      const id = this.state.nextGuildId++;
      const ng = { id, name, logo: String(msg.logo), level: 1, xp: 0, broken: 0, created: now, leaderId: acc.id, members: [acc.id], nameNext: 0, logoNext: 0 };
      this.state.guilds[String(id)] = ng;
      acc.ginv = acc.ginv.filter((inv) => String(inv.id) !== String(id));
      this.guildAddMember(ng, acc);
      this.announceGuildLogo(ng);
      this.broadcastGuild(ng);
      say(`Founded ${name}!`);
      this.scheduleSave();
      return;
    }
    if (action === 'accept' || action === 'decline') {
      if (g) return say('Leave your guild first.');
      const id = Number(msg.id);
      const inv = acc.ginv.find((x) => Number(x.id) === id);
      if (!inv) return say('That invitation is gone.');
      const target = this.state.guilds[String(id)];
      acc.ginv = acc.ginv.filter((x) => Number(x.id) !== id);
      if (action === 'decline' || !target) {
        this.sendGuildState(sess);
        this.scheduleSave();
        return;
      }
      if (target.members.length >= this.guildCap(target)) {
        say(`${target.name} is full right now.`);
        this.sendGuildState(sess);
        return;
      }
      this.guildAddMember(target, acc);
      this.guildChatTo(target, { t: 'chat', from: '', cc: '', m: `${acc.name} joined the guild.`, sys: true, ch: 1, id: ++this.state.chatSeq });
      this.broadcastGuild(target);
      say(`You joined ${target.name}!`);
      this.scheduleSave();
      return;
    }
    if (!g) {
      say('You are not in a guild.');
      this.sendGuildState(sess);
      return;
    }
    const isLead = String(g.leaderId) === String(acc.id);
    if (action === 'invite') {
      const name = String(msg.name || '').trim().replace(/\*+$/, '');
      const target = this.findAccountByName(name);
      if (!target) return say(`Player not found: ${name} (guilds are for accounts).`);
      this.ensureAccount(target);
      if (String(target.id) === String(acc.id)) return say('That is you.');
      if (this.guildOfAccount(target)) return say(`${target.name} is already in a guild.`);
      if (target.ginv.some((x) => String(x.id) === String(g.id))) return say(`You already invited ${target.name}.`);
      target.ginv.push({ id: g.id, by: acc.name, at: now });
      const tsess = this.accountSession(target);
      if (tsess && this.tokensOnline.has(tsess.token)) {
        this.sendSession(tsess, { t: 'toast', m: `${acc.name} invited you to ${g.name}.` });
        this.sendGuildState(tsess);
      }
      say(`Invited ${target.name} to ${g.name}.`);
      this.scheduleSave();
      return;
    }
    if (action === 'leave') {
      if (isLead && g.members.length > 1) return say('Make someone else the leader first.');
      const name = g.name;
      this.guildRemoveMember(g, acc);
      if (g.members.length === 0) {
        // The last member left: the guild is gone.
        delete this.state.guilds[String(g.id)];
        say(`You left ${name}. The guild is gone.`);
      } else {
        this.broadcastGuild(g);
        this.guildChatTo(g, { t: 'chat', from: '', cc: '', m: `${acc.name} left the guild.`, sys: true, ch: 1, id: ++this.state.chatSeq });
        say(`You left ${name}.`);
      }
      this.sendGuildState(sess);
      this.scheduleSave();
      return;
    }
    if (action === 'disband') {
      if (!isLead) return say('Only the leader can disband the guild.');
      const name = g.name;
      const former = [...g.members];
      for (const id of former) {
        const a = this.state.accounts[String(id)];
        if (a) this.guildRemoveMember(g, a);
      }
      delete this.state.guilds[String(g.id)];
      for (const id of former) {
        const a = this.state.accounts[String(id)];
        const s = a ? this.accountSession(a) : null;
        if (!s || !this.tokensOnline.has(s.token)) continue;
        if (a !== acc) this.notifyPlayer(s, `${name} was disbanded by the leader.`);
        this.sendGuildState(s);
      }
      say(`${name} was disbanded.`);
      this.scheduleSave();
      return;
    }
    if (!isLead) {
      if (action === 'up' || action === 'kick' || action === 'lead' || action === 'rename' || action === 'logo') {
        return say('Only the leader can do that.');
      }
    }
    if (action === 'kick' || action === 'lead') {
      const name = String(msg.name || '').trim().replace(/\*+$/, '');
      const target = this.memberAccountByName(g, name);
      if (!target) return say(`Player not found in your guild: ${name}.`);
      if (String(target.id) === String(g.leaderId)) return say('That is the leader.');
      if (action === 'kick') {
        this.guildRemoveMember(g, target);
        const ts = this.accountSession(target);
        if (ts) {
          this.sendGuildState(ts);
          this.notifyPlayer(ts, `You were removed from ${g.name}.`);
        }
        say(`Removed ${target.name} from ${g.name}.`);
        this.broadcastGuild(g);
      } else {
        g.leaderId = target.id;
        say(`${target.name} is the new leader of ${g.name}.`);
        this.broadcastGuild(g);
        const ts = this.accountSession(target);
        if (ts) this.notifyPlayer(ts, `You are the leader of ${g.name} now.`);
      }
      this.scheduleSave();
      return;
    }
    if (action === 'rename') {
      const name = validGuildName(msg.name);
      if (!name) return say('A guild name: 3 to 16 letters, digits or spaces.');
      if ((Number(g.nameNext) || 0) > now) return say('You can rename the guild once a week.');
      if (name.toLowerCase() !== String(g.name).toLowerCase()) {
        const taken = Object.values(this.state.guilds).some((x) => x.id !== g.id && String(x.name).toLowerCase() === name.toLowerCase()) || GUILDS.some((x) => x.name.toLowerCase() === name.toLowerCase());
        if (taken) return say('That guild name is taken.');
      }
      g.name = name;
      g.nameNext = now + GUILD_CHANGE_MS;
      this.announceGuildLogo(g);
      this.broadcastGuild(g);
      say(`The guild is called ${name} now.`);
      this.scheduleSave();
      return;
    }
    if (action === 'logo') {
      if (!validGuildLogo(msg.logo)) return say('Draw something on your badge: at least 24 squares in another colour than its background, 6 wide and 6 tall.');
      if ((Number(g.logoNext) || 0) > now) return say('You can change the logo once a week.');
      g.logo = String(msg.logo);
      g.logoNext = now + GUILD_CHANGE_MS;
      this.announceGuildLogo(g);
      this.broadcastGuild(g);
      say('The guild logo is saved.');
      this.scheduleSave();
      return;
    }
    if (action === 'up') {
      const to = Number(msg.to);
      if (to !== (g.level || 1) + 1) return say('That level is not next.');
      const lv = guildNeed(g.level || 1);
      if (!lv) return say('Your guild is at the top level.');
      if ((g.xp || 0) < lv.need) return say(`Your guild needs ${fmtNum(lv.need - (g.xp || 0))} more dirt broken to level up.`);
      if (Math.floor(Number(sess.me.dirt) || 0) < lv.cost) return say(`You need ${fmtNum(lv.cost)} dirt to level the guild up.`);
      sess.me.dirt = Math.floor(Number(sess.me.dirt) || 0) - lv.cost;
      g.level = to;
      this.sendSession(sess, { t: 'me', me: { dirt: sess.me.dirt } });
      this.broadcastGuild(g);
      this.guildChatTo(g, { t: 'chat', from: '', cc: '', m: `${g.name} is level ${to} now!`, sys: true, ch: 1, id: ++this.state.chatSeq });
      this.scheduleSave();
      return;
    }
    say('That guild action is not known.');
  }

  memberAccountByName(g, name) {
    const want = String(name || '').toLowerCase();
    if (!want) return null;
    for (const id of g.members || []) {
      const a = this.state.accounts[String(id)];
      if (a && String(a.name).toLowerCase() === want) return a;
    }
    return null;
  }

  handleGlogo(ctx, msg) {
    const ids = Array.isArray(msg.ids) ? msg.ids.slice(0, 100) : [];
    const out = [];
    for (const raw of ids) {
      const id = Number(raw);
      const g = this.state.guilds[String(id)];
      if (g) {
        out.push([g.id, g.name, g.logo || '', 0]);
        continue;
      }
      const sg = GUILDS.find((x) => x.id === id);
      if (sg) out.push([sg.id, sg.name, seedLogo(sg.id), 0]);
    }
    if (out.length) this.send(ctx.ws, { t: 'glogo', g: out });
  }

  // ---------------------------------------------------------------- reports and private messages

  handleReport(ctx, msg) {
    const sess = ctx.player;
    const target = String(msg.name || '').trim().slice(0, 40);
    const why = String(msg.why || '').trim().slice(0, 80);
    if (!target) return;
    const now = nowMs();
    const report = { id: this.state.nextReportId++, at: now, from: sess.name, fromId: sess.id, target, why };
    this.state.reports.push(report);
    if (this.state.reports.length > 500) this.state.reports.splice(0, this.state.reports.length - 500);
    this.toast(ctx.ws, 'Thank you. The moderators will look at it.');
    const note = { t: 'chat', from: '', cc: '', m: `Report from ${sess.name} about ${target}: ${why || '(no reason given)'}`, sys: true, id: ++this.state.chatSeq };
    for (const c of this.clients) {
      if (c.player && this.isAdminSession(c.player) && c.player !== sess) this.send(c.ws, note);
    }
    this.scheduleSave();
  }

  sendPrivate(sess, target, text) {
    const m = String(text || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_CHAT);
    if (!m) return false;
    if (!target) {
      this.sysChatTo(sess, 'Player not found or not online.');
      return false;
    }
    const gA = this.guildOfSess(sess);
    const gB = this.guildOfSess(target);
    const accA = this.accountOf(sess);
    const accB = this.accountOf(target);
    this.sendSession(target, {
      t: 'pm', mine: false, from: sess.name, cc: sess.cc, g: gA ? gA.id : 0,
      role: this.isAdminSession(sess) ? 2 : 0, su: this.suOfAccount(accA), m,
    });
    this.sendSession(sess, {
      t: 'pm', mine: true, to: target.name, cc: target.cc, g: gB ? gB.id : 0,
      role: this.isAdminSession(target) ? 2 : 0, su: this.suOfAccount(accB), m,
    });
    sess.pmTo = target.name;
    target.pmTo = sess.name;
    this.scheduleSave();
    return true;
  }

  // ---------------------------------------------------------------- voice chat

  voicePeer(token) {
    const sess = this.state.sessions[String(token || '')];
    if (!sess || sess.guest !== false) return null;
    this.ensureAccount(this.state.accounts[sess.accountId]);
    return { id: sess.id, name: sess.name, token: sess.token };
  }

  handleVoice(ctx) {
    const sess = ctx.player;
    if (!sess) return;
    if (sess.guest !== false) {
      this.send(ctx.ws, { t: 'voice', no: 'guest' });
      return;
    }
    this.send(ctx.ws, { t: 'voice', url: '/voice-ws', token: sess.token });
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

    const acc = this.accountOf(sess);
    const role = this.isAdminSession(sess) ? 2 : 0;
    const g = this.guildOfSess(sess);
    const su = this.suOfAccount(acc);
    if (channel === 1) {
      if (!g) {
        this.sysChat(ctx.ws, 'You are not in a guild.');
        return;
      }
      const out = { t: 'chat', from: sess.name, cc: sess.cc, m, id: ++this.state.chatSeq, ch: 1, g: g.id, su, ...(role ? { role } : {}) };
      this.guildChatTo(g, out);
      return;
    }
    if (channel === 2) {
      const out = { t: 'chat', from: sess.name, cc: sess.cc, m, id: ++this.state.chatSeq, ch: 2, g: g ? g.id : 0, su, ...(role ? { role } : {}) };
      const targets = new Set([sess.token]);
      if (acc) {
        for (const id of acc.friends) {
          const a = this.state.accounts[String(id)];
          const s = a ? this.accountSession(a) : null;
          if (s) targets.add(s.token);
        }
      }
      for (const token of targets) {
        const s = this.state.sessions[token];
        if (s && this.tokensOnline.has(s.token)) this.sendSession(s, out);
      }
      return;
    }
    const out = { t: 'chat', from: sess.name, cc: sess.cc, m, id: sess.id, su, ...(g ? { g: g.id } : {}), ...(role ? { role } : {}) };
    this.recordChat(out);
    this.broadcast(out);
  }

  // ---------------------------------------------------------------- trading

  spareCount(sess, id) {
    const me = sess.me || {};
    const owned = Math.floor(Number(me.items && me.items[id]) || 0);
    let used = me.tool === id ? 1 : 0;
    if (me.worn && typeof me.worn === 'object') for (const v of Object.values(me.worn)) if (v === id) used += 1;
    if (Array.isArray(me.active)) for (const v of me.active) if (v === id) used += 1;
    return Math.max(0, owned - used);
  }

  sanitizeOffer(sess, raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    for (const [id, n] of Object.entries(raw)) {
      if (!itemInfo(id)) return null;
      const count = Math.floor(Number(n));
      if (!Number.isFinite(count)) return null;
      if (count < 1) continue;
      if (count > this.spareCount(sess, id)) return null;
      out[id] = count;
    }
    return out;
  }

  findTradeOf(token) {
    for (const tr of this.trades.values()) if (tr.a.token === token || tr.b.token === token) return tr;
    return null;
  }

  tradeStateFor(tr, token) {
    const mineA = token === tr.a.token;
    const other = mineA ? tr.b : tr.a;
    return {
      t: 'ts',
      with: other.name,
      lock: !!tr.lock,
      wait: tr.lock ? Math.max(0, tr.lockUntil - nowMs()) : 0,
      mine: { items: { ...(mineA ? tr.offerA : tr.offerB) } },
      theirs: { items: { ...(mineA ? tr.offerB : tr.offerA) } },
      low: { ...(mineA ? tr.lowForA : tr.lowForB) },
      ready: mineA ? [!!tr.readyA, !!tr.readyB] : [!!tr.readyB, !!tr.readyA],
    };
  }

  sendTrade(tr) {
    for (const side of [tr.a, tr.b]) {
      const sess = this.state.sessions[side.token];
      if (sess && this.tokensOnline.has(sess.token)) this.sendSession(sess, this.tradeStateFor(tr, side.token));
    }
  }

  requestTrade(ctx, rawName) {
    const sess = ctx.player;
    const name = String(rawName || '').trim();
    const fail = (m) => this.toast(ctx.ws, m);
    if (!name) return fail('Choose a player to trade with.');
    if (sess.guest !== false) return fail('Make an account to trade. It is free and keeps everything you have.');
    const target = this.findSessionByName(name);
    if (!target) return fail(`Player not found: ${name}.`);
    if (target.token === sess.token) return fail('You cannot trade with yourself.');
    if (target.guest !== false) return fail(`${target.name} is a guest: they need an account first.`);
    if (!this.tokensOnline.has(target.token)) return fail(`${target.name} is not online.`);
    if (this.findTradeOf(sess.token)) return fail('You are already in a trade.');
    if (this.findTradeOf(target.token)) return fail(`${target.name} is already trading.`);
    if (target.tradeoff === true) return fail(`${target.name} has trade requests turned off.`);
    this.tradeReqs.set(target.token, { from: sess.token, name: sess.name, at: nowMs() });
    this.sendSession(target, { t: 'tq', from: sess.name });
    fail(`Trade request sent to ${target.name}.`);
    return true;
  }

  answerTrade(ctx, ok) {
    const sess = ctx.player;
    const req = this.tradeReqs.get(sess.token);
    if (!req) return this.toast(ctx.ws, 'There is no trade request to answer.');
    this.tradeReqs.delete(sess.token);
    const from = this.state.sessions[req.from];
    if (!ok) {
      if (from && this.tokensOnline.has(from.token)) this.notifyPlayer(from, `${sess.name} declined the trade.`);
      return;
    }
    if (!from || !this.tokensOnline.has(from.token)) return this.toast(ctx.ws, `${req.name || 'That player'} is no longer online.`);
    if (this.findTradeOf(from.token) || this.findTradeOf(sess.token)) return this.toast(ctx.ws, 'One of you is already trading.');
    const tr = {
      id: ++this.tradeSeq,
      a: { token: from.token, name: from.name },
      b: { token: sess.token, name: sess.name },
      offerA: {}, offerB: {}, readyA: false, readyB: false,
      lock: false, lockUntil: 0, lowForA: {}, lowForB: {}, at: nowMs(),
    };
    this.trades.set(tr.id, tr);
    this.sendTrade(tr);
  }

  tradeOffer(ctx, msg) {
    const sess = ctx.player;
    const tr = this.findTradeOf(sess.token);
    if (!tr) return;
    const isA = tr.a.token === sess.token;
    const offer = this.sanitizeOffer(sess, msg.items);
    if (!offer) {
      this.toast(ctx.ws, 'You can only offer spare items you have.');
      this.sendSession(sess, this.tradeStateFor(tr, sess.token));
      return;
    }
    const old = isA ? tr.offerA : tr.offerB;
    if (JSON.stringify(old) === JSON.stringify(offer)) return;
    const low = {};
    if (tr.lock) {
      for (const [id, n] of Object.entries(old)) {
        const nowN = offer[id] || 0;
        if (nowN < n) low[id] = n;
      }
    }
    if (isA) {
      tr.offerA = offer;
      tr.lowForB = low;
      tr.lowForA = {};
    } else {
      tr.offerB = offer;
      tr.lowForA = low;
      tr.lowForB = {};
    }
    tr.readyA = false;
    tr.readyB = false;
    tr.lock = false;
    tr.lockUntil = 0;
    this.sendTrade(tr);
  }

  tradeReady(ctx, msg) {
    const sess = ctx.player;
    const tr = this.findTradeOf(sess.token);
    if (!tr) return;
    const isA = tr.a.token === sess.token;
    const on = msg.on === true;
    if (tr.lock) {
      if (isA) tr.readyA = on;
      else tr.readyB = on;
      if (tr.readyA && tr.readyB) {
        this.executeTrade(tr);
        return;
      }
      this.sendTrade(tr);
      return;
    }
    if (isA) tr.readyA = on;
    else tr.readyB = on;
    if (tr.readyA && tr.readyB) {
      tr.lock = true;
      tr.lockUntil = nowMs() + TRADE_LOCK_MS;
      tr.readyA = false;
      tr.readyB = false;
      tr.lowForA = {};
      tr.lowForB = {};
    }
    this.sendTrade(tr);
  }

  executeTrade(tr) {
    const sa = this.state.sessions[tr.a.token];
    const sb = this.state.sessions[tr.b.token];
    if (!sa || !sb || !this.tokensOnline.has(sa.token) || !this.tokensOnline.has(sb.token)) {
      this.endTrade(tr, 'Trade canceled: a player left.', false);
      return;
    }
    const oa = this.sanitizeOffer(sa, tr.offerA);
    const ob = this.sanitizeOffer(sb, tr.offerB);
    if (!oa || !ob) {
      this.endTrade(tr, 'Trade canceled: items changed.', false);
      return;
    }
    const itemsA = { ...cleanItems(sa.me.items) };
    const itemsB = { ...cleanItems(sb.me.items) };
    for (const [id, n] of Object.entries(oa)) {
      itemsA[id] = (itemsA[id] || 0) - n;
      if (itemsA[id] <= 0) delete itemsA[id];
      itemsB[id] = (itemsB[id] || 0) + n;
    }
    for (const [id, n] of Object.entries(ob)) {
      itemsB[id] = (itemsB[id] || 0) - n;
      if (itemsB[id] <= 0) delete itemsB[id];
      itemsA[id] = (itemsA[id] || 0) + n;
    }
    sa.me.items = itemsA;
    sb.me.items = itemsB;
    this.sendSession(sa, { t: 'me', me: { items: { ...itemsA } } });
    this.sendSession(sb, { t: 'me', me: { items: { ...itemsB } } });
    this.endTrade(tr, 'Trade done!', true);
    this.scheduleSave();
  }

  endTrade(tr, m, ok) {
    if (!this.trades.has(tr.id)) return;
    this.trades.delete(tr.id);
    for (const side of [tr.a, tr.b]) {
      const sess = this.state.sessions[side.token];
      if (sess) this.sendSession(sess, { t: 'tend', m, ok: !!ok });
    }
  }

  tradeSay(ctx, msg) {
    const sess = ctx.player;
    const tr = this.findTradeOf(sess.token);
    if (!tr) return;
    const m = String(msg.m ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_CHAT);
    if (!m) return;
    const mineA = tr.a.token === sess.token;
    const other = mineA ? tr.b : tr.a;
    const otherSess = this.state.sessions[other.token];
    if (otherSess) this.sendSession(otherSess, { t: 'tsaid', m, mine: false });
    this.sendSession(sess, { t: 'tsaid', m, mine: true });
  }

  cancelTradeOf(sess, text) {
    const tr = this.findTradeOf(sess.token);
    if (tr) this.endTrade(tr, text || 'Trade canceled.', false);
  }

  // ---------------------------------------------------------------- chess

  duelOfToken(token) {
    for (const d of this.duels.values()) if (d.a.token === token || d.b.token === token) return d;
    return null;
  }

  duelPayloadFor(d, token) {
    const side = d.a.token === token ? d.a : d.b;
    const opp = side === d.a ? d.b : d.a;
    return {
      t: 'duel',
      d: {
        id: d.id,
        you: side.color,
        me: { name: side.name, cc: side.cc || 'US' },
        opp: { name: opp.name, cc: opp.cc || 'US' },
        moves: d.moves.slice(),
        clock: d.clock.slice(),
        turnAt: d.turnAt,
        start: d.start,
        now: nowMs(),
        friendly: true,
        stake: [0, 0],
      },
    };
  }

  sendDuel(d, onlyToken = null) {
    for (const side of [d.a, d.b]) {
      if (onlyToken && side.token !== onlyToken) continue;
      const sess = this.state.sessions[side.token];
      if (sess && this.tokensOnline.has(sess.token)) this.sendSession(sess, this.duelPayloadFor(d, side.token));
    }
  }

  requestChess(ctx, rawName) {
    const sess = ctx.player;
    const name = String(rawName || '').trim();
    const fail = (m) => this.toast(ctx.ws, m);
    if (!name) return fail('Choose a player to play chess with.');
    if (((sess.me.items && sess.me.items.t_grandmaster) || 0) < 1) return fail("You need Grand Master's Piece to play");
    const target = this.findSessionByName(name);
    if (!target) return fail(`Player not found: ${name}.`);
    if (target.token === sess.token) return fail('You cannot play chess with yourself.');
    if (!this.tokensOnline.has(target.token)) return fail(`${target.name} is not online.`);
    if (this.duelOfToken(sess.token)) return fail('You are already playing chess.');
    if (this.duelOfToken(target.token)) return fail(`${target.name} is already playing chess.`);
    this.duelReqs.set(target.token, { from: sess.token, name: sess.name, at: nowMs() });
    this.sendSession(target, { t: 'dq', from: sess.name });
    fail(`Chess request sent to ${target.name}.`);
    return true;
  }

  answerChess(ctx, ok) {
    const sess = ctx.player;
    const req = this.duelReqs.get(sess.token);
    if (!req) return this.toast(ctx.ws, 'There is no chess request to answer.');
    this.duelReqs.delete(sess.token);
    const from = this.state.sessions[req.from];
    if (!ok) {
      if (from && this.tokensOnline.has(from.token)) this.notifyPlayer(from, `${sess.name} declined the chess game.`);
      return;
    }
    if (!from || !this.tokensOnline.has(from.token)) return this.toast(ctx.ws, `${req.name || 'That player'} is no longer online.`);
    if (this.duelOfToken(from.token) || this.duelOfToken(sess.token)) return this.toast(ctx.ws, 'One of you is already playing chess.');
    const now = nowMs();
    const start = now + DUEL_START_MS;
    const d = {
      id: ++this.duelSeq,
      moves: [],
      game: initialGame(),
      clock: [DUEL_CLOCK_MS, DUEL_CLOCK_MS],
      turnAt: start,
      start,
      friendly: true,
      a: { token: from.token, id: from.id, name: from.name, cc: from.cc || 'US', color: 'w' },
      b: { token: sess.token, id: sess.id, name: sess.name, cc: sess.cc || 'US', color: 'b' },
    };
    this.duels.set(d.id, d);
    this.sendDuel(d);
  }

  chessMove(ctx, msg) {
    const sess = ctx.player;
    const d = this.duels.get(Number(msg.id));
    if (!d) return;
    const side = d.a.token === sess.token ? d.a : d.b.token === sess.token ? d.b : null;
    if (!side) return;
    const now = nowMs();
    if (d.moves.length !== Number(msg.n)) return;
    if (d.game.turn !== side.color || now < d.start) return;
    const idx = side.color === 'w' ? 0 : 1;
    const base = Math.max(d.turnAt, d.start);
    const elapsed = now > base ? now - base : 0;
    const left = d.clock[idx] - elapsed;
    if (left <= 0) {
      d.clock[idx] = 0;
      this.endDuel(d, side.color === 'w' ? 'b' : 'w', 'time');
      return;
    }
    const res = applyMove(d.game, msg.m);
    if (!res) {
      this.toast(ctx.ws, 'That move is not allowed.');
      return;
    }
    d.game = res.game;
    d.moves.push(moveString(res.move));
    d.clock[idx] = left;
    d.turnAt = now;
    const out = { t: 'dmove', id: d.id, m: d.moves[d.moves.length - 1], n: d.moves.length, clock: d.clock.slice(), at: now };
    for (const s of [d.a, d.b]) {
      const ss = this.state.sessions[s.token];
      if (ss) this.sendSession(ss, out);
    }
    if (res.end) {
      const win = res.end === 'mate' ? side.color : null;
      this.endDuel(d, win, res.end);
    }
  }

  chessResign(ctx, msg) {
    const sess = ctx.player;
    const d = this.duels.get(Number(msg.id));
    if (!d) return;
    const side = d.a.token === sess.token ? d.a : d.b.token === sess.token ? d.b : null;
    if (!side) return;
    this.endDuel(d, side.color === 'w' ? 'b' : 'w', 'resign');
  }

  endDuel(d, win, why) {
    if (!this.duels.has(d.id)) return;
    this.duels.delete(d.id);
    const out = { t: 'dend', id: d.id, win, why, n: 0, clock: d.clock.slice() };
    for (const s of [d.a, d.b]) {
      const ss = this.state.sessions[s.token];
      if (ss) this.sendSession(ss, out);
    }
  }

  duelTick(now) {
    for (const d of [...this.duels.values()]) {
      if (now < d.start) continue;
      const idx = d.game.turn === 'w' ? 0 : 1;
      const base = Math.max(d.turnAt, d.start);
      const elapsed = now > base ? now - base : 0;
      if (d.clock[idx] - elapsed <= 0) {
        d.clock[idx] = 0;
        this.endDuel(d, d.game.turn === 'w' ? 'b' : 'w', 'time');
      }
    }
  }

  // ---------------------------------------------------------------- shop and supporter

  shopInfo(sess) {
    const acc = this.accountOf(sess);
    let mine = [];
    let supMine = [];
    if (acc) {
      mine = acc.concepts.map((c) => ({
        id: c.id,
        title: c.title,
        kind: c.kind,
        status: c.status,
        paid: c.paid || 0,
        acc: c.acc || 0,
        done: c.done || 0,
        ask: c.ask || '',
        note: c.note || '',
        about: c.about || '',
        extra: Array.isArray(c.extra) ? c.extra.map((x) => ({ t: x.t, m: x.m })) : [],
      }));
      supMine = acc.supBuys.map((b) => ({ k: b.k, paid: b.paid || 0, back: !!b.back }));
    }
    return {
      on: true,
      guest: !acc,
      dev: true,
      test: true,
      full: false,
      price: CONCEPT_PRICE,
      mine,
      made: SHOP_MADE,
      sup: { ...SHOP_PRICES },
      supMine,
    };
  }

  sendShop(sess) {
    this.sendSession(sess, { t: 'shop', d: this.shopInfo(sess) });
  }

  supportersList() {
    const out = [];
    for (const acc of this.accountsList()) {
      this.ensureAccount(acc);
      if (acc.sup.tier > 0) out.push([acc.name, this.suOfAccount(acc), this.roleOfAccount(acc)]);
    }
    return out;
  }

  handleShop(ctx, msg) {
    const sess = ctx.player;
    const acc = this.accountOf(sess);
    const a = String(msg.a || 'get');
    const now = nowMs();
    const say = (m) => this.toast(ctx.ws, m);
    if (a === 'get') return this.sendShop(sess);
    if (a === 'thanks') return this.send(ctx.ws, { t: 'thanks', l: this.supportersList() });
    if (!acc) {
      say('Make an account to buy. It is free and keeps everything you have.');
      this.sendShop(sess);
      return;
    }
    if (a === 'buy') {
      const kind = String(msg.kind || '');
      if (!PACK_CATS.includes(kind)) return say('Pick what kind of item it is first: Tool, Clothing or Pet.');
      const name = validConceptName(msg.name);
      if (!name) return say('The name: 2-24 letters and numbers.');
      const about = String(msg.about ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
      if (about.length < 15) return say('Tell us a bit more about how it looks.');
      acc.pendingPay = { type: 'concept', kind, name, about, at: now };
      this.send(ctx.ws, { t: 'pay', token: 'dev', test: true });
      this.scheduleSave();
      return;
    }
    if (a === 'sup') {
      const k = String(msg.k || '');
      const tier = acc.sup.tier || 0;
      if (!['sup', 'super', 'up'].includes(k)) return;
      if (k === 'sup' && tier >= 1) return say('You are already a Supporter.');
      if (k === 'super' && tier >= 2) return say('You are already a Super Supporter.');
      if (k === 'up' && tier !== 1) return say(tier === 2 ? 'You are already a Super Supporter.' : 'Get Supporter first.');
      acc.pendingPay = { type: 'sup', k, at: now };
      this.send(ctx.ws, { t: 'pay', token: 'dev', test: true });
      this.scheduleSave();
      return;
    }
    if (a === 'devpaid') {
      const pending = acc.pendingPay;
      if (!pending) return say('There is no payment to finish.');
      acc.pendingPay = null;
      if (pending.type === 'sup') {
        const tier = pending.k === 'sup' ? 1 : 2;
        acc.sup.tier = Math.max(acc.sup.tier || 0, tier);
        acc.sup.at = now;
        acc.supBuys.push({ k: pending.k, paid: now, back: false });
        this.send(ctx.ws, { t: 'paid', title: tier === 2 ? 'Super Supporter' : 'Supporter', sup: tier });
        this.sendSup(sess);
        this.sendTag(sess);
        this.announcePlayer(sess);
        this.sendShop(sess);
        this.scheduleSave();
        return;
      }
      if (pending.type === 'concept') {
        const title = `${acc.name}'s ${pending.name}`;
        acc.concepts.push({
          id: acc.nextConceptId++,
          title,
          name: pending.name,
          kind: pending.kind,
          about: pending.about,
          status: 'paid',
          paid: now,
          acc: 0,
          done: 0,
          ask: '',
          note: '',
          extra: [],
        });
        this.send(ctx.ws, { t: 'paid', title, sup: 0 });
        this.sendShop(sess);
        this.scheduleSave();
        return;
      }
      return;
    }
    if (a === 'add') {
      const id = Number(msg.id);
      const c = acc.concepts.find((x) => Number(x.id) === id);
      if (!c) return say('That purchase was not found.');
      if (c.status !== 'paid' && c.status !== 'working') return say('That purchase can not take more details.');
      c.extra = Array.isArray(c.extra) ? c.extra : [];
      if (c.extra.length >= 5) return say('You added all you can.');
      const m = String(msg.m ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
      if (m.length < 3) return say('Write what you want to add.');
      c.extra.push({ t: now, m });
      this.sendShop(sess);
      this.scheduleSave();
      return;
    }
    this.sendShop(sess);
  }

  supMessage(sess) {
    const acc = this.accountOf(sess);
    if (!acc) return { t: 'sup', tier: 0, at: 0, look: 0, pet: '' };
    return { t: 'sup', tier: acc.sup.tier || 0, at: acc.sup.at || 0, look: acc.sup.look || 0, pet: acc.sup.pet || '' };
  }

  sendSup(sess) {
    this.sendSession(sess, this.supMessage(sess));
  }

  handleSup(ctx, msg) {
    const sess = ctx.player;
    const acc = this.accountOf(sess);
    if (!acc) return;
    let changed = false;
    const tier = acc.sup.tier || 0;
    if (Object.prototype.hasOwnProperty.call(msg, 'look') && tier > 0) {
      const look = cleanLook(msg.look);
      if (look !== acc.sup.look) {
        acc.sup.look = look;
        changed = true;
      }
    }
    if (Object.prototype.hasOwnProperty.call(msg, 'pet') && tier === 2) {
      const pet = String(msg.pet ?? '').replace(/[^\p{L}\p{N} _\-]/gu, '').trim().slice(0, 16);
      if (pet !== acc.sup.pet) {
        acc.sup.pet = pet;
        changed = true;
      }
    }
    this.sendSup(sess);
    if (changed) {
      this.sendTag(sess);
      this.announcePlayer(sess);
      this.scheduleSave();
    }
  }

  // ---------------------------------------------------------------- content creators

  ccData(sess) {
    const acc = this.accountOf(sess);
    const now = nowMs();
    const tier = Math.max(0, Math.min(15, maxPackTier(sess.me.life)));
    if (!acc) return { tier, next: 0, creator: false, since: 0, claimed: false, guest: true, app: null };
    const d = new Date(now);
    const next = Math.max(0, Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - now);
    return {
      tier,
      next: acc.creator ? next : 0,
      creator: !!acc.creator,
      since: acc.creatorSince || 0,
      claimed: !!acc.creator && acc.ccClaim === dayKey(d),
      guest: false,
      app: acc.ccApp ? JSON.parse(JSON.stringify(acc.ccApp)) : null,
    };
  }

  sendCc(sess) {
    this.sendSession(sess, { t: 'cc', d: this.ccData(sess) });
  }

  handleCc(ctx, msg) {
    const sess = ctx.player;
    const acc = this.accountOf(sess);
    const a = String(msg.a || 'get');
    const now = nowMs();
    const say = (m) => this.toast(ctx.ws, m);
    if (a === 'get') return this.sendCc(sess);
    if (!acc) {
      say('Make an account to apply. It is free and keeps everything you have.');
      this.sendCc(sess);
      return;
    }
    if (a === 'apply') {
      if (acc.creator) return this.sendCc(sess);
      const links = (Array.isArray(msg.links) ? msg.links : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 5);
      const okLink = (u) => /^https?:\/\/[^\s/]+\.[^\s/]+(\/\S*)?$/i.test(u) && u.length <= 200;
      if (!links.length || !links.every(okLink)) return say('Links start with https:// (copy them from your browser).');
      const views = Math.max(0, Math.floor(Number(msg.views) || 0));
      if (acc.ccApp && acc.ccApp.status === 'new') return say('Your application is waiting.');
      if (acc.ccApp && acc.ccApp.status === 'no' && Number(acc.ccApp.again) > now) return say('You can apply again in 7 days.');
      if (views < CC_MIN_VIEWS) {
        acc.ccApp = { status: 'no', why: 'views', t: now, again: now + GUILD_CHANGE_MS, links, views };
      } else {
        acc.creator = true;
        acc.creatorSince = now;
        acc.ccApp = null;
        say('You are a Dirtillion content creator now!');
        this.sendTag(sess);
        this.announcePlayer(sess);
      }
      this.sendCc(sess);
      this.scheduleSave();
      return;
    }
    if (a === 'claim') {
      if (!acc.creator) return say('Only content creators can claim packs.');
      const today = dayKey(new Date(now));
      if (acc.ccClaim === today) return say("You took today's packs. New packs come tomorrow.");
      acc.ccClaim = today;
      const tier = Math.max(0, Math.min(15, maxPackTier(sess.me.life)));
      const made = [];
      for (const cat of PACK_CATS) {
        const info = rollPackItem(cat, tier, this.rng, 0);
        if (!info) continue;
        sess.me.items[info.id] = Math.floor(Number(sess.me.items[info.id]) || 0) + 1;
        made.push(ITEM_NAMES[info.id] || info.id);
      }
      this.sendSession(sess, { t: 'me', me: { items: { ...sess.me.items } } });
      say(`Your daily packs: ${made.join(', ')}.`);
      this.sendCc(sess);
      this.scheduleSave();
      return;
    }
    say('That creator action is not known.');
  }

  // ---------------------------------------------------------------- events

  onlineSessions() {
    const out = [];
    const seen = new Set();
    for (const sess of Object.values(this.state.sessions)) {
      if (!sess || seen.has(sess.token) || !this.tokensOnline.has(sess.token)) continue;
      seen.add(sess.token);
      out.push(sess);
    }
    return out;
  }

  eventWire() {
    const e = this.event;
    if (!e) return { t: 'ev', e: null };
    return { t: 'ev', e: { id: e.id, k: e.k, hp: e.hp, max: e.max, n: e.n, end: e.end, name: e.name } };
  }

  broadcastEvent(withGd = false) {
    this.broadcast(this.eventWire());
    if (withGd && this.event && this.event.k === 'gold') this.broadcast({ t: 'gd', x: this.event.x, y: this.event.y });
  }

  tileSolid(x, y) {
    if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
    if (x < 0 || y < 0 || x >= TILE_X || y >= TILE_Y) return false;
    const col = Math.floor(x / 32);
    const row = Math.floor(y / 32);
    const buf = this.getChunkBuffer(chunkKey(col, row));
    const r = (y - row * 32) * 32 + (x - col * 32);
    return !!(buf[r >> 3] & (1 << (r & 7)));
  }

  pickEventTile(sess) {
    const bx = Math.floor((Number(sess.x) || 0) / SUB);
    const by = Math.floor((Number(sess.y) || 0) / SUB);
    const okSpot = (x, y) => x >= 1 && y >= SURFACE + 2 && x < TILE_X - 1 && y < TILE_Y - 1 && this.tileSolid(x, y);
    // Look around the player first, then scan down row by row until dirt is found.
    for (let radius = 3; radius <= 80; radius++) {
      for (let dy = -6; dy <= 12; dy++) {
        for (const dx of [radius, -radius]) {
          if (okSpot(bx + dx, by + dy)) return { x: bx + dx, y: by + dy };
        }
      }
    }
    for (let dy = 1; dy < 400; dy++) {
      for (let dx = 0; dx <= 60; dx++) {
        for (const sx of dx === 0 ? [0] : [dx, -dx]) {
          if (okSpot(bx + sx, by + dy)) return { x: bx + sx, y: by + dy };
        }
      }
    }
    return null;
  }

  startGoldEvent(sess, hits = 180, minutes = 2.5) {
    if (!sess || this.event) return false;
    const spot = this.pickEventTile(sess);
    if (!spot) return false;
    const now = nowMs();
    const max = Math.max(1, Math.floor(hits));
    this.event = {
      k: 'gold', id: sess.id, name: sess.name, hp: max, max, n: 0,
      end: now + Math.round(minutes * 60000), x: spot.x, y: spot.y,
      hitters: new Map(), seq: ++this.eventSeq,
    };
    this.broadcastEvent(true);
    return true;
  }

  startBossEvent(sess, hits = 300, minutes = 3) {
    if (!sess || this.event) return false;
    const now = nowMs();
    const max = Math.max(1, Math.floor(hits));
    this.event = {
      k: 'boss', id: sess.id, bossToken: sess.token, name: 'Dr. Destructor', hp: max, max, n: 0,
      end: now + Math.round(minutes * 60000), hitters: new Map(), seq: ++this.eventSeq,
    };
    this.broadcastEvent(false);
    this.announcePlayer(sess);
    return true;
  }

  // A local bot can be Dr. Destructor when only one player is online, so an
  // automatic boss event still starts and that player can hit it.
  openStandSpot(tx0, ty0) {
    const air = (x, y) => x >= 1 && y >= 1 && x < TILE_X - 1 && y < TILE_Y - 1 && !this.tileSolid(x, y);
    for (const dx of [2, -2, 3, -3, 1, -1, 4, -4, 5, -5, 6, -6]) {
      const tx = tx0 + dx;
      for (const dy of [0, 1, -1, 2]) {
        const ty = ty0 + dy;
        if (!air(tx, ty) || !air(tx, ty - 1) || !this.tileSolid(tx, ty + 1)) continue;
        return { x: Math.round((tx + 0.5) * SUB), y: Math.round((ty + 0.56) * SUB) };
      }
    }
    return null;
  }

  startBotBossEvent(sess, hits = 300, minutes = 3) {
    if (!sess || this.event) return false;
    const spot = this.openStandSpot(Math.floor((Number(sess.x) || 0) / SUB), Math.floor((Number(sess.y) || 0) / SUB));
    if (!spot) return false;
    const now = nowMs();
    const max = Math.max(1, Math.floor(hits));
    const id = 900000 + (++this.botBossSeq);
    const token = `bot-boss:${id}`;
    this.botBoss = {
      token, id, name: 'Dr. Destructor', cc: '', virtual: true, guest: true,
      x: spot.x, y: spot.y,
      me: {
        tool: null,
        worn: {
          head: 'c_dd_helm', face: 'c_dd_goggles', body: 'c_dd_coat',
          hands: 'c_dd_gauntlets', feet: 'c_dd_boots', back: 'c_dd_rockets',
        },
      },
    };
    this.event = {
      k: 'boss', id, bossToken: token, bot: true, name: 'Dr. Destructor', hp: max, max, n: 0,
      end: now + Math.round(minutes * 60000), hitters: new Map(), seq: ++this.eventSeq,
    };
    this.broadcastEvent(false);
    for (const m of this.botBossWire() || []) this.broadcast(m);
    return true;
  }

  bossSession(e) {
    if (!e || e.k !== 'boss') return null;
    return this.state.sessions[e.bossToken] || (this.botBoss && this.botBoss.token === e.bossToken ? this.botBoss : null);
  }

  bossAlive(e) {
    const b = this.bossSession(e);
    return !!b && (b.virtual === true || this.tokensOnline.has(b.token));
  }

  // Tell clients about the solo boss bot (player info then position).
  botBossWire() {
    const e = this.event;
    const b = e && e.k === 'boss' && e.bot ? this.bossSession(e) : null;
    if (!b) return null;
    return [{ t: 'pj', p: [this.playerInfo(b)] }, { t: 'ps', a: this.playerPosWire(b) }];
  }

  stopEvent(win) {
    const e = this.event;
    if (!e) return;
    let x = 0;
    let y = 0;
    const boss = e.k === 'boss' ? this.bossSession(e) : null;
    if (e.k === 'gold') {
      x = e.x;
      y = e.y;
    } else if (boss) {
      x = Math.floor(boss.x / SUB);
      y = Math.floor(boss.y / SUB);
    }
    this.event = null;
    this.eventNextAt = nowMs() + EVENT_GAP_MS;
    this.broadcast({ t: 'evend', k: e.k, x, y, win: !!win });
    this.broadcast({ t: 'ev', e: null });
    if (e.k === 'boss' && boss) {
      if (e.bot) {
        this.broadcast({ t: 'pl', i: [boss.id] });
        if (this.botBoss && this.botBoss.token === e.bossToken) this.botBoss = null;
        this.pose.delete(e.bossToken);
      } else {
        this.announcePlayer(boss);
      }
    }
    if (win) this.giveEventRewards(e);
    if (win && e.k === 'gold') {
      const broken = this.carveCells([e.x, e.y]);
      if (broken.length) this.broadcast({ t: 'op', o: [{ c: broken }] });
    }
  }

  giveEventRewards(e) {
    const tier = e.k === 'gold' ? 9 : 11;
    for (const row of e.hitters.values()) {
      const sess = this.state.sessions[row.token];
      if (!sess || !sess.me) continue;
      const maxN = e.k === 'gold' ? 3 : 4;
      const n = Math.max(1, Math.min(maxN, Math.ceil(row.hits / (e.k === 'gold' ? 12 : 35))));
      const items = [];
      for (let i = 0; i < n; i++) {
        const cat = PACK_CATS[(i + row.id + e.seq) % PACK_CATS.length];
        const info = rollPackItem(cat, tier, this.rng, 0);
        if (!info) continue;
        const owned = Math.floor(Number(sess.me.items[info.id]) || 0);
        sess.me.items[info.id] = owned + 1;
        items.push({ id: info.id, c: info.cat, k: tier, isNew: owned === 0, n: owned + 1 });
      }
      if (!items.length) continue;
      this.sendSession(sess, { t: 'me', me: { items: { ...sess.me.items } } });
      this.sendSession(sess, { t: 'reward', k: e.k, items, keep: 0 });
    }
    this.scheduleSave();
  }

  // Does this hit land on the running event? Returns true when it was used.
  hitEvent(sess, plan, px, py, dist) {
    const e = this.event;
    if (!e) return false;
    if (e.k === 'gold') {
      const tiles = plan.tiles || [];
      for (let i = 0; i + 1 < tiles.length; i += 2) {
        if (tiles[i] === e.x && tiles[i + 1] === e.y) {
          this.eventHit(sess, e.x, e.y);
          this.sendSession(sess, this.fixChunksMessage(e.x, e.y, tiles));
          return true;
        }
      }
      return false;
    }
    if (e.k === 'boss') {
      if (e.bossToken === sess.token) return true;
      const b = this.bossSession(e);
      if (!b) return false;
      const bx = Math.floor(b.x / SUB);
      const by = Math.floor(b.y / SUB);
      const near = Math.abs(plan.x - bx) <= 1 && Math.abs(plan.y - by) <= 1;
      const reach = Math.hypot(px - b.x / SUB, py - b.y / SUB) <= plan.reach + plan.seek + 6;
      if (near && reach) {
        this.eventHit(sess, bx, by);
        this.sendSession(sess, this.fixChunksMessage(plan.x, plan.y, plan.tiles));
        return true;
      }
      return false;
    }
    return false;
  }

  eventHit(sess, x, y) {
    const e = this.event;
    if (!e) return;
    let row = e.hitters.get(sess.token);
    if (!row) {
      row = { hits: 0, token: sess.token, id: sess.id };
      e.hitters.set(sess.token, row);
      e.n = e.hitters.size;
    }
    row.hits += 1;
    e.hp = Math.max(0, e.hp - 1);
    this.broadcast({ t: 'evh', n: row.hits, x, y });
    this.broadcast(this.eventWire());
    if (e.hp <= 0) this.stopEvent(true);
  }

  // Event hits do not carve the world, so put the server's copy of every
  // chunk touched by the hit back on the hitter's client. Without this the
  // client's local prediction breaks the event tile and stops sending hits,
  // and wide tools leave ghost holes in neighboring chunks. Build the reset
  // after eventHit/stopEvent so a winning gold hit keeps the golden tile carved.
  fixChunksMessage(x, y, tiles = []) {
    const keys = new Set();
    const add = (tx, ty) => {
      if (tx < 0 || ty < 0 || tx >= TILE_X || ty >= TILE_Y) return;
      keys.add(chunkKey(Math.floor(tx / 32), Math.floor(ty / 32)));
    };
    add(x, y);
    for (let i = 0; i + 1 < tiles.length; i += 2) add(tiles[i], tiles[i + 1]);
    const k = [];
    for (const key of keys) k.push(key, this.getChunkBuffer(key).toString('base64'));
    return { t: 'fix', k };
  }

  eventGo(ctx) {
    const sess = ctx.player;
    const e = this.event;
    if (!e) return this.toast(ctx.ws, 'There is no event right now.');
    if (e.k === 'boss') {
      if (e.id === sess.id) return;
      const b = this.bossSession(e);
      if (!b || !this.bossAlive(e)) return this.toast(ctx.ws, 'The event is over.');
      if (e.bot) {
        const spot = this.openStandSpot(Math.floor(b.x / SUB), Math.floor(b.y / SUB));
        if (!spot) return this.toast(ctx.ws, 'No free spot near Dr. Destructor.');
        this.teleportPlayer(sess, spot.x, spot.y);
      } else {
        const side = sess.x <= b.x ? -1 : 1;
        this.teleportPlayer(sess, b.x + side * 3 * SUB, b.y);
      }
    } else {
      this.teleportPlayer(sess, Math.round((e.x + 0.5) * SUB), Math.round((e.y - 0.44) * SUB));
    }
    this.notifyPlayer(sess, 'Teleported to the event.');
  }

  eventTick(now) {
    if (this.event) {
      if (this.event.k === 'boss' && !this.bossAlive(this.event)) {
        this.stopEvent(false);
        return;
      }
      if (now >= this.event.end) this.stopEvent(false);
      return;
    }
    const online = this.onlineSessions();
    if (!online.length) {
      this.eventNextAt = 0;
      return;
    }
    if (!this.eventNextAt) {
      this.eventNextAt = now + EVENT_FIRST_DELAY_MS;
      return;
    }
    if (now < this.eventNextAt) return;
    const nextCount = this.eventCount + 1;
    const pick = online[crypto.randomInt(online.length)];
    const mins = (ms) => Math.round(ms / 60000);
    if (nextCount % 2 === 0 && online.length >= 2) {
      if (this.startBossEvent(pick, 300, mins(BOSS_EVENT_MS))) this.eventCount = nextCount;
      else this.eventNextAt = now + 10000;
      return;
    }
    if (nextCount % 2 === 0) {
      // With one player online, a local bot is Dr. Destructor so the boss
      // event still starts and the solo player can hit it. If there is no
      // open spot near the player, give them a Golden Dirt and try again on
      // the next turn.
      if (this.startBotBossEvent(pick, 300, mins(BOSS_EVENT_MS))) this.eventCount = nextCount;
      else if (!this.startGoldEvent(pick, 180, mins(GOLD_EVENT_MS))) this.eventNextAt = now + 10000;
      return;
    }
    if (this.startGoldEvent(pick, 180, mins(GOLD_EVENT_MS))) this.eventCount = nextCount;
    else this.eventNextAt = now + 10000;
  }

  // Clean up a session that went offline: trades, chess, events, friends.
  sessionGone(sess) {
    const tr = this.findTradeOf(sess.token);
    if (tr) this.endTrade(tr, `${sess.name} left the trade.`, false);
    this.tradeReqs.delete(sess.token);
    for (const [token, req] of [...this.tradeReqs]) {
      if (req.from !== sess.token) continue;
      this.tradeReqs.delete(token);
      const t = this.state.sessions[token];
      if (t && this.tokensOnline.has(t.token)) this.notifyPlayer(t, `${sess.name} is no longer online.`);
    }
    this.duelReqs.delete(sess.token);
    for (const [token, req] of [...this.duelReqs]) {
      if (req.from === sess.token) this.duelReqs.delete(token);
    }
    const d = this.duelOfToken(sess.token);
    if (d) this.endDuel(d, (d.a.token === sess.token ? d.b : d.a).color, 'resign');
    if (this.event && this.event.k === 'boss' && this.event.bossToken === sess.token) this.stopEvent(false);
    this.notifyFriendsOf(sess);
  }

  slowTick() {
    if (this.closed) return;
    const now = nowMs();
    for (const [token, req] of [...this.tradeReqs]) {
      if (now - req.at <= TRADE_REQUEST_MS) continue;
      this.tradeReqs.delete(token);
      const from = this.state.sessions[req.from];
      if (from && this.tokensOnline.has(from.token)) this.notifyPlayer(from, 'Your trade request ran out.');
    }
    for (const [token, req] of [...this.duelReqs]) {
      if (now - req.at <= DUEL_REQUEST_MS) continue;
      this.duelReqs.delete(token);
      const from = this.state.sessions[req.from];
      if (from && this.tokensOnline.has(from.token)) this.notifyPlayer(from, 'Your chess request ran out.');
    }
    this.duelTick(now);
    this.eventTick(now);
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
    if (cmd === 'msg' || cmd === 'm' || cmd === 'w' || cmd === 'tell' || cmd === 'whisper' || cmd === 'pm') {
      const m = /^(\S+)(?:\s+([\s\S]+))?$/.exec(rest.trim());
      if (!m) return say('Use: /msg <player> <text>.');
      const target = this.findSessionByName(m[1]);
      if (!target) return say(`Player not found: ${m[1]}.`);
      if (target.token === sess.token) return say('That is you.');
      if (!this.tokensOnline.has(target.token)) return say(`${target.name} is not online.`);
      this.sendPrivate(sess, target, m[2] || '');
      return;
    }
    if (cmd === 'r' || cmd === 'reply') {
      const target = sess.pmTo ? this.findSessionByName(sess.pmTo) : null;
      if (!target) return say('No one has messaged you yet.');
      if (!this.tokensOnline.has(target.token)) return say(`${target.name} is not online.`);
      this.sendPrivate(sess, target, rest);
      return;
    }
    if (cmd === 'trade') {
      const arg = rest.trim();
      if (/^off$/i.test(arg)) return this.setTradePref(ctx, sess, true);
      if (/^on$/i.test(arg)) return this.setTradePref(ctx, sess, false);
      this.requestTrade(ctx, arg);
      return;
    }
    if (cmd === 'friend' || cmd === 'friends') {
      const arg = rest.trim();
      if (cmd === 'friend' && arg && !/^list$/i.test(arg)) {
        if (/^(accept|add)$/i.test(arg)) return say('Use /friend <player> to add someone.');
        this.handleFriend(ctx, { a: 'add', name: arg });
        return;
      }
      this.sendFriends(sess);
      say('Open your profile, Friends tab, to see and accept friend requests.');
      return;
    }
    if (cmd === 'report') {
      const m = /^(\S+)(?:\s+([\s\S]+))?$/.exec(rest.trim());
      if (!m) return say('Use: /report <player> <what they did>.');
      this.handleReport(ctx, { name: m[1], why: m[2] || '' });
      return;
    }
    if (cmd === 'rules') {
      say('Rules: 1. Be kind; no slurs, spam or scams. 2. No cheating or bug abuse. 3. No advertising. 4. Do not share accounts. 5. Report bad players with /report <player> <reason>.');
      return;
    }
    if (cmd === 'guild') {
      this.sendGuildState(sess);
      say('Open your profile, Guild tab, to see guilds.');
      return;
    }
    if (cmd === 'help') {
      say('Commands: /tpa <player>, /tpahere <player>, /tpaccept, /tpdeny, /tp off|on, /trade <player>, /trade off|on, /friend <player>, /friends, /msg <player> <text>, /r <text>, /report <player> <reason>, /rules, /guild.');
      return;
    }
    if (!admin) {
      say('That command is not available. /help lists the commands.');
      return;
    }
    if (cmd === 'admin' || cmd === 'panel') {
      if (cmd === 'panel') this.send(ctx.ws, { t: 'panel', d: this.adminPanelData() });
      say(`Admin panel: ${ctx.origin || ''}/admin (sign in with ${ADMIN_EMAIL}).`);
      return;
    }
    if (cmd === 'modhelp') {
      say('Admin commands: /admin, /panel, /give <item> [n], /giveall [n], /dirt [n], /announce <text>, /tphere <player>, /tp <player>, /goto <x> <y>, /who <player>, /golden [hits], /destructo [hits] [minutes].');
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
    if (cmd === 'golden' || cmd === 'gold') {
      if (this.event) return say('An event is already running.');
      const hits = parts[0] ? Math.floor(Number(parts[0])) : 180;
      if (!(hits >= 1) || hits > 100000) return say('Use: /golden [hits].');
      const mins = parts[1] ? Number(parts[1]) : Math.max(1, Math.ceil(hits / 30));
      if (!(mins >= 1) || mins > 60) return say('Use: /golden [hits] [minutes].');
      if (this.startGoldEvent(sess, hits, mins)) say(`Golden Dirt spawned with ${fmtNum(Math.floor(hits))} hits.`);
      else if (!this.event) say('There is no solid dirt near you for the Golden Dirt.');
      return;
    }
    if (cmd === 'destructo' || cmd === 'boss' || cmd === 'destructor') {
      if (this.event) {
        if (this.event.k === 'boss' && (this.event.bossToken === sess.token || this.event.bot)) {
          this.stopEvent(false);
          say('Dr. Destructor is gone.');
        } else {
          say('Another event is already running.');
        }
        return;
      }
      const hits = parts[0] ? Math.floor(Number(parts[0])) : 300;
      const mins = parts[1] ? Number(parts[1]) : 3;
      if (!(hits >= 1) || hits > 100000) return say('Use: /destructo [hits] [minutes].');
      if (!(mins >= 1) || mins > 60) return say('Use: /destructo [hits] [minutes].');
      if (this.startBossEvent(sess, hits, mins)) say('You are Dr. Destructor! Other players can hit you with boxes.');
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
    say(`That command is not known: /${cmd}. Use /help.`);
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
    if (k === 'g') {
      const res = this.guildBoard(sess);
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
      guild: null,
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
    let friend = 'no';
    let guild = null;
    let gl = false;
    let su = 0;
    let supT = 0;
    let cr = 0;
    const targetAcc = bot ? null : this.findAccountByName(found.name);
    if (targetAcc) {
      this.ensureAccount(targetAcc);
      friend = this.friendStatus(sess, targetAcc);
      const og = this.guildOfAccount(targetAcc);
      if (og) {
        guild = [og.id, og.name, og.logo || ''];
        gl = String(og.leaderId) === String(targetAcc.id);
      }
      su = this.suOfAccount(targetAcc);
      supT = targetAcc.sup.at || 0;
      cr = this.creatorOfAccount(targetAcc) ? 1 : 0;
    }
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
        friend,
        guild,
        gl,
        su,
        supT,
        cr,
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
