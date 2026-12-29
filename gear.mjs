// Gear rules for the offline server: equipment, scrapping, pets, layouts,
// the starter loadout, and digging with tools. The item tables and formulas
// copy the client (main.js) so the offline copy behaves like the live game.
// No I/O here.
import { cleanItems, itemInfo, scrapValue } from './packs.mjs';
import { TOOLS, CLOTH, PETS, SLOTS } from './gear-data.mjs';

export { SLOTS };

// The dirt gift for the admin account only. Guests and regular accounts
// start with 0 dirt and earn it by digging.
export const ADMIN_DIRT = 100_000_000;
// Version 1 gave the OP items and 100 million dirt to every session. Version 2
// took the OP items back from everyone except the admin account. Version 3
// takes the 100 million dirt gift back from everyone except the admin.
export const STARTER_GIFT_VERSION = 3;
export const ADMIN_GIFT_VERSION = 1;
export const STARTER_TOOL = 't_worldeater';
// The OP items, only for the admin account: rarity 18 tools (10 copies each,
// the most a tool level counts), the best cloth pieces and the best pets.
export const STARTER_ITEMS = Object.freeze({
  t_devshovel: 10,
  t_excalibur: 10,
  t_worldeater: 10,
  c_devhoodie: 1,
  c_trillioncrown: 1,
  c_trillionwings: 1,
  c_pocketuniverse: 1,
  p_dirtgod: 1,
  p_trillionmole: 1,
});
export const STARTER_WORN = Object.freeze({
  head: 'c_trillioncrown',
  body: 'c_devhoodie',
  back: 'c_trillionwings',
  neck: 'c_pocketuniverse',
});
export const STARTER_ACTIVE = Object.freeze(['p_dirtgod', 'p_trillionmole']);

export const LAYOUT_COUNT = 3;
export const MAX_PET_SLOTS = 24;
const BASE_PET_SLOTS = 3;
const BASE_PET_CAP_H = 4;
const MAX_HIT_TILES = 24_000;

const HAND = { r: 0, kind: 'melee', cd: 0.25, reach: 3.5, shape: { k: 'dot' } };

export function itemClass(id) {
  return itemInfo(id)?.cat || null;
}

export function clothSlot(id) {
  return CLOTH[id]?.slot || null;
}

export function toolDef(id) {
  return TOOLS[id] || null;
}

export function petDef(id) {
  return PETS[id] || null;
}

export function normalizeDug(raw) {
  const dug = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return dug;
  for (const [id, n] of Object.entries(raw)) {
    if (!TOOLS[id]) continue;
    const count = Math.floor(Number(n));
    if (Number.isFinite(count) && count > 0) dug[id] = count;
  }
  return dug;
}

// Drop equipment that points at items the player does not own.
export function normalizeEquipment(me) {
  const items = me.items || {};
  if (me.tool !== null && (!TOOLS[me.tool] || !(items[me.tool] > 0))) me.tool = null;
  if (me.tool === undefined) me.tool = null;
  const worn = {};
  if (me.worn && typeof me.worn === 'object' && !Array.isArray(me.worn)) {
    for (const slot of SLOTS) {
      const id = me.worn[slot];
      if (typeof id === 'string' && CLOTH[id]?.slot === slot && items[id] > 0) worn[slot] = id;
    }
  }
  me.worn = worn;
  const active = [];
  const used = {};
  if (Array.isArray(me.active)) {
    for (const id of me.active) {
      if (active.length >= MAX_PET_SLOTS) break;
      if (typeof id !== 'string' || !PETS[id] || !(items[id] > 0)) continue;
      used[id] = (used[id] || 0) + 1;
      if (used[id] > items[id]) continue;
      active.push(id);
    }
  }
  me.active = active;
  return me;
}

export function normalizeLayouts(raw) {
  const out = new Array(LAYOUT_COUNT).fill(null);
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < LAYOUT_COUNT; i += 1) {
    const l = raw[i];
    if (!l || typeof l !== 'object') continue;
    const tool = typeof l.tool === 'string' && TOOLS[l.tool] ? l.tool : null;
    const worn = {};
    if (l.worn && typeof l.worn === 'object') {
      for (const slot of SLOTS) {
        const id = l.worn[slot];
        if (typeof id === 'string' && CLOTH[id]?.slot === slot) worn[slot] = id;
      }
    }
    const pets = Array.isArray(l.pets)
      ? l.pets.filter((id) => typeof id === 'string' && PETS[id]).slice(0, MAX_PET_SLOTS)
      : [];
    out[i] = { tool, worn, pets };
  }
  return out;
}

// A brand new player: no dirt and no items. Only the admin account gets the
// 100 million dirt and the OP loadout, worn and out.
export function starterMe(now = Date.now(), { admin = false } = {}) {
  return {
    dirt: admin ? ADMIN_DIRT : 0,
    life: 0,
    broken: 0,
    items: admin ? { ...STARTER_ITEMS } : {},
    tool: admin ? STARTER_TOOL : null,
    worn: admin ? { ...STARTER_WORN } : {},
    active: admin ? [...STARTER_ACTIVE] : [],
    petStore: 0,
    petHaul: 0,
    petT: now,
    opened: 0,
    dug: {},
    wild: null,
  };
}

// Upgrade an older session to gift version 3. Version 1 gave everyone the OP
// items and 100 million dirt for free; version 2 gave everyone the dirt (and
// took the OP items back). Take the gift back, so only the admin keeps it:
// remove the OP copies from version 1, then remove the 100 million dirt gift
// from versions 1 and 2. Dirt the player earned beyond the gift stays.
// Returns true on change.
export function applyStarterGift(sess) {
  if (!sess || !sess.me) return false;
  const version = Number(sess.gift) || 0;
  if (version >= STARTER_GIFT_VERSION) return false;
  const me = sess.me;
  me.items = cleanItems(me.items);
  if (version === 1) {
    for (const [id, n] of Object.entries(STARTER_ITEMS)) {
      const left = Math.floor(Number(me.items[id]) || 0) - n;
      if (left > 0) me.items[id] = left;
      else delete me.items[id];
    }
  }
  let dirt = Math.max(0, Math.floor(Number(me.dirt) || 0));
  if (version >= 1) dirt = Math.max(0, dirt - ADMIN_DIRT);
  me.dirt = dirt;
  me.life = Math.max(0, Math.floor(Number(me.life) || 0));
  me.broken = Math.max(0, Math.floor(Number(me.broken) || 0));
  me.petStore = Math.max(0, Number(me.petStore) || 0);
  me.petHaul = Math.max(0, Math.floor(Number(me.petHaul) || 0));
  me.dug = normalizeDug(me.dug);
  normalizeEquipment(me);
  sess.gift = STARTER_GIFT_VERSION;
  return true;
}

// The admin account gets the full OP loadout and at least 100 million dirt
// once: items, clothes, pets, equipment and dirt. Later changes the admin
// makes are kept.
export function applyAdminGift(sess) {
  if (!sess || !sess.me) return false;
  if ((Number(sess.adminGift) || 0) >= ADMIN_GIFT_VERSION) return false;
  const me = sess.me;
  me.items = cleanItems(me.items);
  for (const [id, n] of Object.entries(STARTER_ITEMS)) {
    me.items[id] = Math.max(Math.floor(Number(me.items[id]) || 0), n);
  }
  me.dirt = Math.max(Math.floor(Number(me.dirt) || 0), ADMIN_DIRT);
  me.life = Math.max(0, Math.floor(Number(me.life) || 0));
  me.broken = Math.max(0, Math.floor(Number(me.broken) || 0));
  me.petStore = Math.max(0, Number(me.petStore) || 0);
  me.petHaul = Math.max(0, Math.floor(Number(me.petHaul) || 0));
  me.dug = normalizeDug(me.dug);
  me.tool = STARTER_TOOL;
  me.worn = { ...STARTER_WORN };
  const active = [...STARTER_ACTIVE];
  if (Array.isArray(me.active)) {
    for (const id of me.active) if (typeof id === 'string' && !active.includes(id)) active.push(id);
  }
  me.active = active;
  normalizeEquipment(me);
  sess.adminGift = ADMIN_GIFT_VERSION;
  if ((Number(sess.gift) || 0) < STARTER_GIFT_VERSION) sess.gift = STARTER_GIFT_VERSION;
  return true;
}

// Give the full OP loadout to any player now (admin panel or commands) and
// equip it. Returns the fields to send to the client.
export function giveOpLoadout(me) {
  if (!me || typeof me !== 'object') return null;
  me.items = cleanItems(me.items);
  for (const [id, n] of Object.entries(STARTER_ITEMS)) {
    me.items[id] = Math.max(Math.floor(Number(me.items[id]) || 0), n);
  }
  me.tool = STARTER_TOOL;
  me.worn = { ...STARTER_WORN };
  const active = [...STARTER_ACTIVE];
  if (Array.isArray(me.active)) {
    for (const id of me.active) if (typeof id === 'string' && !active.includes(id)) active.push(id);
  }
  me.active = active;
  normalizeEquipment(me);
  return { items: me.items, tool: me.tool, worn: me.worn, active: me.active };
}

// ---------------------------------------------------------------- mods

const ADD_MODS = ['yield', 'speed', 'reach', 'size', 'dmg', 'crit', 'echo', 'luck', 'petPct', 'petCapH', 'petSlots', 'petAway', 'discount', 'run', 'jump', 'airJumps'];
const MAX_MODS = ['fly', 'climb', 'dashBreak', 'pound'];

// Sum the stat modifiers of worn clothes, the same way the client's gF does.
export function wornMods(worn) {
  const t = {};
  const add = (key, n) => {
    t[key] = (t[key] ?? 0) + n;
  };
  for (const id of Object.values(worn || {})) {
    const m = CLOTH[id]?.mods;
    if (!m) continue;
    for (const key of ADD_MODS) if (m[key]) add(key, m[key]);
    for (const key of MAX_MODS) if (m[key]) t[key] = Math.max(t[key] ?? 0, m[key]);
    if (m.dash && (!t.dash || m.dash.v / m.dash.cd > t.dash.v / t.dash.cd)) t.dash = m.dash;
    if (m.triggers) t.triggers = Math.max(t.triggers ?? 1, m.triggers);
    if (m.petCapMul) t.petCapMul = (t.petCapMul ?? 1) * m.petCapMul;
    if (m.jackpot) {
      t.jackpot = { p: (t.jackpot?.p ?? 0) + m.jackpot.p, n: Math.max(t.jackpot?.n ?? 0, m.jackpot.n) };
    }
    if (m.nugget) {
      t.nugget = { p: (t.nugget?.p ?? 0) + m.nugget.p, n: Math.max(t.nugget?.n ?? 0, m.nugget.n) };
    }
    if (m.everyBig) t.everyBig = m.everyBig;
  }
  return t;
}

export function packDiscount(me) {
  const d = Number(wornMods(me?.worn).discount) || 0;
  return Math.min(0.5, Math.max(0, d));
}

// ---------------------------------------------------------------- pets

// Pet bag rate, cap, slots and luck (client Ph). online=true is the rate while
// the player has the game open; online=false adds the away bonuses.
function petInfoFor(activeIds, mods, online = true) {
  const ids = activeIds.filter((id) => !!PETS[id]);
  let capH = BASE_PET_CAP_H + (mods.petCapH ?? 0);
  let slots = BASE_PET_SLOTS + (mods.petSlots ?? 0);
  let capMul = 1;
  let luck = 0;
  const seen = new Set();
  for (const id of ids) {
    const p = PETS[id];
    capH += p.trait?.capH ?? 0;
    luck += p.trait?.luck ?? 0;
    slots += p.trait?.slots ?? 0;
    if (p.trait?.capMul && !seen.has(id)) {
      seen.add(id);
      capMul *= p.trait.capMul;
    }
  }
  const pct = 1 + (mods.petPct ?? 0);
  const rates = ids.map((id, i) => {
    const p = PETS[id];
    let team = 0;
    let family = 1;
    for (let j = 0; j < ids.length; j += 1) {
      if (j === i) continue;
      const tr = PETS[ids[j]].trait;
      if (tr?.team) team += tr.team;
      if (tr?.family && p.tag === tr.family.tag && !p.trait?.family) {
        family = Math.max(family, tr.family.mul);
      }
    }
    let rate = p.rate * (1 + team) * family;
    if (online && p.trait?.online) rate *= p.trait.online;
    if (!online && p.trait?.offline) rate *= p.trait.offline;
    if (!online && mods.petAway) rate *= 1 + mods.petAway;
    return rate * pct;
  });
  const rate = rates.reduce((a, b) => a + b, 0);
  const capSec = Math.max(0.5, capH) * 3600 * capMul;
  return {
    rate,
    perPet: rates,
    capSec,
    cap: rate * capSec,
    slots: Math.min(MAX_PET_SLOTS, slots),
    luck,
  };
}

export function petSlotsFor(activeIds, mods = {}) {
  let slots = BASE_PET_SLOTS + (mods.petSlots ?? 0);
  for (const id of activeIds) slots += PETS[id]?.trait?.slots ?? 0;
  return Math.min(MAX_PET_SLOTS, slots);
}

export function petBagInfo(me, online = true) {
  const mods = wornMods(me?.worn);
  const ids = Array.isArray(me?.active) ? me.active.filter((id) => typeof id === 'string') : [];
  const info = petInfoFor(ids, mods, online);
  return { ...info, mods };
}

// Pack luck: worn gear luck plus the luck trait of active pets (client b1).
export function playerLuck(me) {
  const mods = wornMods(me?.worn);
  const ids = Array.isArray(me?.active) ? me.active.filter((id) => typeof id === 'string') : [];
  return Math.max(0, (mods.luck ?? 0) + petInfoFor(ids, mods, true).luck);
}

// ---------------------------------------------------------------- actions

export function equipItem(me, rawId) {
  const id = typeof rawId === 'string' ? rawId : '';
  const info = itemInfo(id);
  const owned = Math.floor(Number(me.items?.[id]) || 0);
  if (!info || owned < 1) return { ok: false, toast: 'You do not own that item.' };
  if (info.cat === 'tool') {
    if (!TOOLS[id]) return { ok: false, toast: 'That item cannot be equipped.' };
    return { ok: true, patch: { tool: me.tool === id ? null : id } };
  }
  if (info.cat === 'cloth') {
    const slot = CLOTH[id]?.slot;
    if (!slot || !SLOTS.includes(slot)) return { ok: false, toast: 'That item cannot be equipped.' };
    const worn = {};
    if (me.worn && typeof me.worn === 'object') {
      for (const s of SLOTS) if (me.worn[s] && CLOTH[me.worn[s]]?.slot === s) worn[s] = me.worn[s];
    }
    if (worn[slot] === id) delete worn[slot];
    else worn[slot] = id;
    // The client clears its "swapping" lock when a "me" reply has tool.
    return { ok: true, patch: { tool: me.tool ?? null, worn } };
  }
  return { ok: false, toast: 'Use the pet panel to send out pets.' };
}

function inUse(me, id) {
  let n = 0;
  if (me.tool === id) n += 1;
  if (me.worn && typeof me.worn === 'object') {
    for (const v of Object.values(me.worn)) if (v === id) n += 1;
  }
  if (Array.isArray(me.active)) {
    for (const v of me.active) if (v === id) n += 1;
  }
  return n;
}

export function freeCount(me, id) {
  return Math.max(0, Math.floor(Number(me.items?.[id]) || 0) - inUse(me, id));
}

export function scrapOne(me, rawId, rawCount = 1) {
  const id = typeof rawId === 'string' ? rawId : '';
  return scrapMany(me, { [id]: rawCount });
}

// Scrap one or more items for dirt. Equipped copies and active pets stay.
export function scrapMany(me, rawMap) {
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
    return { ok: false, toast: 'Nothing to scrap.' };
  }
  const entries = [];
  for (const [id, raw] of Object.entries(rawMap)) {
    const info = itemInfo(id);
    const n = Math.floor(Number(raw));
    const owned = Math.floor(Number(me.items?.[id]) || 0);
    if (!info || owned < 1) return { ok: false, toast: 'That item cannot be scrapped.' };
    if (!Number.isFinite(n) || n < 1) return { ok: false, toast: 'Nothing to scrap.' };
    if (n > owned) return { ok: false, toast: 'You do not have that many to scrap.' };
    if (n > owned - inUse(me, id)) return { ok: false, toast: 'Unequip it first.' };
    entries.push([id, n, scrapValue(info)]);
  }
  if (!entries.length) return { ok: false, toast: 'Nothing to scrap.' };
  const items = { ...(me.items || {}) };
  let dirt = Math.max(0, Math.floor(Number(me.dirt) || 0));
  let gained = 0;
  for (const [id, n, worth] of entries) {
    const left = Math.floor(Number(items[id]) || 0) - n;
    if (left > 0) items[id] = left;
    else delete items[id];
    dirt += worth * n;
    gained += worth * n;
  }
  return { ok: true, dirt, items, gained };
}

export function setPets(me, rawList) {
  if (!Array.isArray(rawList) || rawList.length > MAX_PET_SLOTS) {
    return { ok: false, toast: 'Those pets are not available.' };
  }
  const list = [];
  const counts = {};
  for (const id of rawList) {
    if (typeof id !== 'string' || !PETS[id] || !(me.items?.[id] > 0)) {
      return { ok: false, toast: 'You do not own that pet.' };
    }
    counts[id] = (counts[id] || 0) + 1;
    if (counts[id] > Math.floor(Number(me.items[id]) || 0)) {
      return { ok: false, toast: 'You do not own that many of that pet.' };
    }
    list.push(id);
  }
  if (list.length > petSlotsFor(list, wornMods(me.worn))) {
    return { ok: false, toast: 'All pet slots are busy.' };
  }
  return { ok: true, patch: { active: list } };
}

export function saveLayout(me, layouts, rawIndex) {
  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0 || index >= LAYOUT_COUNT) {
    return { ok: false, toast: 'That layout does not exist.' };
  }
  const next = normalizeLayouts(layouts);
  next[index] = {
    tool: me.tool ?? null,
    worn: { ...(me.worn || {}) },
    pets: Array.isArray(me.active) ? [...me.active] : [],
  };
  return { ok: true, layouts: next };
}

export function useLayout(me, layouts, rawIndex) {
  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0 || index >= LAYOUT_COUNT) {
    return { ok: false, toast: 'That layout does not exist.' };
  }
  const lay = layouts?.[index];
  if (!lay) return { ok: false, toast: `Layout ${index + 1} is empty. Save one in your bag.` };
  const items = me.items || {};
  const tool = lay.tool && TOOLS[lay.tool] && items[lay.tool] > 0 ? lay.tool : null;
  const worn = {};
  for (const slot of SLOTS) {
    const id = lay.worn?.[slot];
    if (id && CLOTH[id]?.slot === slot && items[id] > 0) worn[slot] = id;
  }
  const pets = [];
  const used = {};
  for (const id of lay.pets || []) {
    if (!PETS[id] || !(items[id] > 0)) continue;
    used[id] = (used[id] || 0) + 1;
    if (used[id] > items[id]) continue;
    pets.push(id);
  }
  while (pets.length > petSlotsFor(pets, wornMods(worn))) pets.pop();
  return { ok: true, patch: { tool, worn, active: pets } };
}

// ---------------------------------------------------------------- digging

const fF = { 30: 0.96592583, 45: 0.92387953, 60: 0.8660254, 75: 0.79335334, 90: 0.70710678, 105: 0.60876143, 120: 0.5, 135: 0.38268343, 150: 0.25881905, 165: 0.13052619, 180: 0 };

function q2(a, t) {
  const e = Math.abs(a);
  const s = Math.abs(t);
  if (e === 0 && s === 0) return [1, 0];
  if (e > s * 2.414) return [Math.sign(a), 0];
  if (s > e * 2.414) return [0, Math.sign(t)];
  return [Math.sign(a), Math.sign(t)];
}

// Grow a tool shape by the clothes' size bonus (client Dl).
function growShape(a, t) {
  if (!(t > 0)) return a;
  switch (a.k) {
    case 'dot':
      return t === 1 ? { k: 'cross', r: 1 } : t === 2 ? { k: 'sq', r: 1 } : { k: 'circ', r: t - 0.5 };
    case 'sq':
      return { k: 'sq', r: a.r + t };
    case 'circ':
      return { k: 'circ', r: a.r + t };
    case 'cross':
      return { k: 'cross', r: a.r + t };
    case 'line':
      return { k: 'line', len: a.len + t, w: (a.w ?? 1) > 1 ? (a.w ?? 1) + 2 * t : 1 + (t >= 2 ? 2 : 0) };
    case 'beam':
      return a.thin
        ? { k: 'beam', len: a.len + 2 * t, w: a.w ?? 1, thin: true }
        : { k: 'beam', len: a.len + 2 * t, w: (a.w ?? 1) + 2 * t };
    case 'cone':
      return { k: 'cone', len: a.len + 2 * t, deg: Math.min(180, a.deg + 15 * t) };
    case 'oval':
      return { k: 'oval', len: a.len + 2 * t, w: a.w + 2 * t };
    case 'glitch':
      return a.far
        ? { ...a, lo: (a.lo ?? 2) + 2 * t, hi: (a.hi ?? 6) + 2 * t, far: a.far + t }
        : { ...a, n: a.n + 2 * t };
    default:
      return a;
  }
}

// Tiles covered by a shape at (tx,ty), pointing from (px,py) (client $8).
function shapeCells(shape, tx, ty, px, py, out, seen) {
  const put = (x, y) => {
    const key = y * 2_000_000 + x;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(x, y);
  };
  switch (shape.k) {
    case 'dot':
      put(tx, ty);
      break;
    case 'sq':
      for (let o = -shape.r; o <= shape.r; o += 1) {
        for (let r = -shape.r; r <= shape.r; r += 1) put(tx + r, ty + o);
      }
      break;
    case 'circ': {
      const o = Math.ceil(shape.r);
      const rr = (shape.r + 0.5) * (shape.r + 0.5);
      for (let h = -o; h <= o; h += 1) {
        for (let l = -o; l <= o; l += 1) if (l * l + h * h < rr) put(tx + l, ty + h);
      }
      break;
    }
    case 'cross':
      put(tx, ty);
      for (let o = 1; o <= shape.r; o += 1) {
        put(tx + o, ty);
        put(tx - o, ty);
        put(tx, ty + o);
        put(tx, ty - o);
      }
      break;
    case 'line': {
      const [ox, oy] = q2(tx + 0.5 - px, ty + 0.5 - py);
      const w = shape.w ?? 1;
      const l = (w - 1) >> 1;
      for (let c = 0; c < shape.len; c += 1) {
        for (let f = -l; f <= l; f += 1) {
          const u = tx + ox * c - oy * f;
          const d = ty + oy * c + ox * f;
          put(u, d);
          if (ox !== 0 && oy !== 0 && f < l) put(u - oy, d);
        }
      }
      break;
    }
    case 'beam': {
      let ox = tx + 0.5 - px;
      let oy = ty + 0.5 - py;
      const h = Math.hypot(ox, oy) || 1;
      ox /= h;
      oy /= h;
      const w = shape.w ?? 1;
      const c = (w - 1) / 2;
      const from = shape.from ?? 0;
      for (let step = 0.35; step <= shape.len; step += 0.35) {
        if (step < from) continue;
        const kx = px + ox * step;
        const ky = py + oy * step;
        for (let v = -c; v <= c + 1e-9; v += 0.5) {
          put(Math.floor(kx - oy * v) | 0, Math.floor(ky + ox * v) | 0);
        }
      }
      break;
    }
    case 'cone': {
      let ox = tx + 0.5 - px;
      let oy = ty + 0.5 - py;
      const h = Math.hypot(ox, oy) || 1;
      ox /= h;
      oy /= h;
      const l = fF[Math.round((shape.deg ?? 90) / 15) * 15] ?? 0.70710678;
      const c = shape.len;
      const c2 = c * c;
      const from2 = (shape.from ?? 0) ** 2;
      const x0 = Math.floor(px - c);
      const x1 = Math.floor(px + c);
      const y0 = Math.floor(py - c);
      const y1 = Math.floor(py + c);
      for (let gy = y0; gy <= y1; gy += 1) {
        for (let gx = x0; gx <= x1; gx += 1) {
          const wx = gx + 0.5 - px;
          const wy = gy + 0.5 - py;
          const dist = wx * wx + wy * wy;
          if (dist > c2 || dist < 0.8 || dist < from2) continue;
          if (wx * ox + wy * oy >= l * Math.sqrt(dist)) put(gx, gy);
        }
      }
      break;
    }
    case 'oval': {
      let ox = tx + 0.5 - px;
      let oy = ty + 0.5 - py;
      const h = Math.hypot(ox, oy) || 1;
      ox /= h;
      oy /= h;
      const len = Math.min(shape.len, Math.max(Math.min(h, 110) + 3, shape.w * 0.5)) / 2;
      const wid = Math.min(shape.w / 2, len);
      const f = len + 1;
      const u = px + ox * len;
      const d = py + oy * len;
      for (let gy = Math.floor(d - f); gy <= Math.floor(d + f); gy += 1) {
        for (let gx = Math.floor(u - f); gx <= Math.floor(u + f); gx += 1) {
          const kx = gx + 0.5 - u;
          const ky = gy + 0.5 - d;
          const a = (kx * ox + ky * oy) / len;
          const bb = (ky * ox - kx * oy) / wid;
          if (a * a + bb * bb <= 1) put(gx, gy);
        }
      }
      break;
    }
    default:
      put(tx, ty);
  }
}

// Sword cuts with more than one blade fan out from the player (client FB).
function slashCores(px, py, tx, ty, n, spread) {
  if (!(n > 1) || !spread) return [[tx, ty]];
  let ox = tx + 0.5 - px;
  let oy = ty + 0.5 - py;
  const h = Math.hypot(ox, oy) || 1;
  ox /= h;
  oy /= h;
  const out = [];
  for (let c = 0; c < n; c += 1) {
    const f = (c - (n - 1) / 2) * spread;
    const u = f / 2;
    const d = 1 + u * u;
    const p = (1 - u * u) / d;
    const m = (2 * u) / d;
    const bx = ox * p - oy * m;
    const by = ox * m + oy * p;
    out.push([Math.floor(px + bx * 64), Math.floor(py + by * 64)]);
  }
  return out;
}

export function effectiveTool(me) {
  const toolId = me?.tool && TOOLS[me.tool] ? me.tool : null;
  return { toolId, tool: toolId ? TOOLS[toolId] : HAND };
}

// Tool levels (client xF / Tn / Gb): digging with a tool unlocks its levels,
// one copy of the tool per level, up to 10. Each level adds dirt.
const TOOL_MAX_LEVEL = 10;
const TOOL_DUG_FOR_LV10 = [400, 1600, 3600, 1e4, 24e3, 6e4, 18e4, 4e5, 12e5, 32e5, 108e5, 24e6, 72e6, 16e7, 4e8, 7e8, 11e8, 17e8, 26e8];
const TOOL_LV_PCT = [70, 60, 55, 80, 90, 65, 105, 85, 95, 70, 115, 85, 75, 80, 60, 28, 35, 40, 75];
const TOOL_LV_EXP = Math.log10(400);

function toolRarity(tool) {
  return Math.max(0, Math.min(TOOL_DUG_FOR_LV10.length - 1, tool.keepR ?? tool.r ?? 0));
}

function toolDugForLevel(rarity, level) {
  const lv = Math.max(0, Math.min(TOOL_MAX_LEVEL, level));
  if (lv <= 0) return 0;
  if (lv >= TOOL_MAX_LEVEL) return TOOL_DUG_FOR_LV10[rarity];
  return Math.ceil(TOOL_DUG_FOR_LV10[rarity] * (lv / TOOL_MAX_LEVEL) ** TOOL_LV_EXP - 1e-6);
}

function toolLevelFromDug(rarity, dug) {
  let lv = 0;
  while (lv < TOOL_MAX_LEVEL && dug >= toolDugForLevel(rarity, lv + 1)) lv += 1;
  return lv;
}

// Level of a tool: limited by tiles dug with it and by the copies owned.
export function toolLevel(toolId, items, dug) {
  const tool = TOOLS[toolId];
  if (!tool) return 0;
  const tiles = Math.max(0, Number(dug?.[toolId]) || 0);
  const copies = Math.floor(Number(items?.[toolId]) || 0);
  return Math.max(0, Math.min(toolLevelFromDug(toolRarity(tool), tiles), copies, TOOL_MAX_LEVEL));
}

// Dirt multiplier from tool levels (client Gb): +8% at Lv 1, +75% at Lv 10
// for the best tools. The 1,000-copy spoon awakens and uses its own forms.
export function toolLevelFactor(toolId, items, dug) {
  const tool = TOOLS[toolId];
  if (!tool) return 1;
  if (toolId === 't_spoon' && (Number(items?.t_spoon) || 0) >= 1000) return 1;
  const pct = Math.round((TOOL_LV_PCT[toolRarity(tool)] * toolLevel(toolId, items, dug)) / TOOL_MAX_LEVEL);
  return 1 + pct / 100;
}

// Work out which tiles one hit breaks and how much dirt each broken tile
// gives. Returns { x, y, px, py, reach, toolId, tiles, yieldMult } or null.
export function hitPlan(me, msg) {
  const x = Math.trunc(Number(msg?.x));
  const y = Math.trunc(Number(msg?.y));
  const px = Number(msg?.px);
  const py = Number(msg?.py);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(px) || !Number.isFinite(py)) return null;
  const mods = wornMods(me?.worn);
  const { toolId, tool } = effectiveTool(me);
  const reach = tool.reach + (mods.reach ?? 0);
  const size = mods.size ?? 0;
  const shape = growShape(tool.shape || { k: 'dot' }, size);
  const tiles = [];
  const seen = new Set();
  const add = (cells) => {
    for (let i = 0; i + 1 < cells.length; i += 2) {
      if (tiles.length / 2 >= MAX_HIT_TILES) return;
      const key = cells[i + 1] * 2_000_000 + cells[i];
      if (seen.has(key)) continue;
      seen.add(key);
      tiles.push(cells[i], cells[i + 1]);
    }
  };
  if (tool.kind === 'sword') {
    const slash = tool.slash || {};
    for (const [cx, cy] of slashCores(px, py, x, y, slash.n ?? 1, slash.spread ?? 0)) {
      const cells = [];
      shapeCells(shape, cx, cy, px, py, cells, new Set());
      add(cells);
      if (tiles.length / 2 >= MAX_HIT_TILES) break;
    }
  } else {
    const cells = [];
    shapeCells(shape, x, y, px, py, cells, new Set());
    add(cells);
  }
  // Client Vb: yield mods plus the expected jackpot and nugget dirt, with
  // clothes that trigger effects more often (c_twinsocks). Then tool levels.
  const triggers = mods.triggers ?? 1;
  let yieldMult = 1 + (mods.yield ?? 0);
  if (mods.jackpot) yieldMult += mods.jackpot.p * mods.jackpot.n * triggers;
  if (mods.nugget) yieldMult += mods.nugget.p * mods.nugget.n * triggers;
  yieldMult *= toolLevelFactor(toolId, me?.items, me?.dug);
  return { x, y, px, py, reach, seek: tool.seek ?? 0, toolId, tiles, yieldMult };
}
