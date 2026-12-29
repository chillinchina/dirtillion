// Pack catalog, prices, drop odds, and the purchase transaction.
// Every table and rule here copies the client (main.js) so the offline packs
// cost the same and drop from the same pools as the live game. No I/O here.
import { ITEM_NAMES } from './item-names.mjs';

export const PACK_CATS = ['tool', 'cloth', 'pet'];
export const PACK_TIERS = 16; // I .. XVI

// Pack items (client Dm, Tm, rC). Each row is a rarity, 0 (Trash) to
// 18 (Unobtainable). Limited and unknown items are left out, so every listed
// item can drop from its category's packs.
const PACK_ITEMS = {
  tool: [
    ['t_spoon', 't_stick', 't_rock'], // 0
    ['t_woodpick', 't_trowel'], // 1
    ['t_stonepick', 't_shovel'], // 2
    ['t_drill', 't_boomerang', 't_glitchspoon'], // 3
    ['t_dynamite', 't_zaprod', 't_gamablade', 't_voidspear'], // 4
    ['t_claw', 't_bouncyhalo', 't_moledrill', 't_prospick'], // 5
    ['t_laser', 't_meteor', 't_steak', 't_skewer', 't_klewang'], // 6
    ['t_telekinesis', 't_worm', 't_shuriken', 't_goldsledge', 't_lavaspear', 't_holyspoon', 't_sundrawn'], // 7
    ['t_thor', 't_starcannon', 't_sunkatana', 't_ghosticle', 't_typhoon'], // 8
    ['t_comet', 't_ricochethalo', 't_blackhole', 't_mikubeam', 't_darksword', 't_nukepowder', 't_dragonhead'], // 9
    ['t_eraser', 't_mirrorpick', 't_grandmaster', 't_plasmasaber', 't_wishstar', 't_dracostaff', 't_universe'], // 10
    ['t_scythe', 't_fractal', 't_titancannon', 't_baguette', 't_shattered', 't_earthblade'], // 11
    ['t_endless', 't_halosaw', 't_busterslab', 't_dragonblade', 't_stik', 't_hopeharp', 't_voidsword', 't_mandate', 't_decree'], // 12
    ['t_glitchpick', 't_meteorhalo', 't_nebulasaw', 't_frostgrave', 't_moonfang', 't_soulreaper', 't_dirtdestiny', 't_infblade'], // 13
    ['t_bigbang', 't_lantern', 't_dragonbreath', 't_hellking', 't_yoru', 't_sealblade'], // 14
    ['t_deletekey', 't_wildcard', 't_codecutter'], // 15
    ['t_justice', 't_hollowblue', 't_voidbreaker', 't_worldslash'], // 16
    ['t_apogee', 't_nikafruit', 't_secretblade', 't_deathbringer'], // 17
    ['t_devshovel', 't_excalibur', 't_worldeater'], // 18
  ],
  cloth: [
    ['c_paperhat', 'c_sock', 'c_petrock'], // 0
    ['c_minercap', 'c_workgloves', 'c_sneakers', 'c_prospecthat'], // 1
    ['c_goggles', 'c_springboots', 'c_petwhistle', 'c_pocketportal', 'c_canary'], // 2
    ['c_buddyband', 'c_goldgloves', 'c_overalls', 'c_paperwings', 'c_goldvest'], // 3
    ['c_echo', 'c_petbell', 'c_gecko', 'c_blinkband', 'c_goldpan', 'c_tabi', 'c_pawnboots'], // 4
    ['c_neighbor', 'c_glider', 'c_dashers', 'c_shinobimask', 'c_ratcrown'], // 5
    ['c_mirrormask', 'c_petpack', 'c_thunderboots', 'c_riftscarf', 'c_shinobigarb', 'c_knighthelm'], // 6
    ['c_halo', 'c_domino', 'c_jetpack', 'c_bishopstole', 'c_goldboots'], // 7
    ['c_seraph', 'c_twinsocks', 'c_kennel', 'c_warpvisor', 'c_shadowcloak', 'c_kiss', 'c_godcape', 'c_napoleon'], // 8
    ['c_starcrown', 'c_orbit', 'c_cometboots', 'c_rookplate', 'c_titanvisor', 'c_fallencrown'], // 9
    ['c_voidvisor', 'c_nebulacloak', 'c_gravbelt', 'c_starstep', 'c_titangauntlets', 'c_dragonboots'], // 10
    ['c_omnigloves', 'c_kaleido', 'c_aurorawings', 'c_queenmantle', 'c_dragonclaws'], // 11
    ['c_crimsonblade', 'c_hourglass', 'c_phoenix', 'c_arkcloak', 'c_phaseboots', 'c_reactorcore', 'c_dragonarmor', 'c_bloofgaze'], // 12
    ['c_whitevow', 'c_mobius', 'c_infinitylens', 'c_infinityboots', 'c_titanjets', 'c_dragonwings'], // 13
    ['c_paradoxhat', 'c_glitchshoes', 'c_paradoxsuit', 'c_glitchkey'], // 14
    ['c_zeroday', 'c_noclip'], // 15
    ['c_shattercrown', 'c_hollowred'], // 16
    ['c_fruit', 'c_aurorablades'], // 17
    ['c_devhoodie', 'c_trillioncrown', 'c_trillionwings', 'c_pocketuniverse'], // 18
  ],
  pet: [
    ['p_dustbunny', 'p_grub'], // 0
    ['p_snail', 'p_mouse'], // 1
    ['p_mole', 'p_beetle'], // 2
    ['p_badger', 'p_ferret'], // 3
    ['p_armadillo', 'p_hamster'], // 4
    ['p_golem', 'p_fox'], // 5
    ['p_dragon', 'p_sloth'], // 6
    ['p_angelbunny', 'p_holycow', 'p_beanstalk'], // 7
    ['p_thunderbird', 'p_moleking', 'p_cutie'], // 8
    ['p_starwhale', 'p_mooncat', 'p_meat'], // 9
    ['p_nebulajelly', 'p_voidkitten', 'p_blackhole'], // 10
    ['p_prismfox', 'p_astralstag'], // 11
    ['p_timeturtle', 'p_wyrm', 'p_fiona'], // 12
    ['p_ouroboros', 'p_fractalfly'], // 13
    ['p_paradoxpenguin', 'p_glitchcat'], // 14
    ['p_trojan', 'p_daemon'], // 15
    ['p_bug', 'p_kintsugi'], // 16
    ['p_cerberus', 'p_blacksun'], // 17
    ['p_dirtgod', 'p_trillionmole'], // 18
  ],
};

const MAX_AUTO_RARITY = 13; // the client's "Auto-scrap up to" slider ends at Infinite
const RARITY_COUNT = 19; // 0 .. 18
const SPOON_ID = 't_spoon';
const SPOON_KEEP = 1000;
const TOOL_KEEP = 10;

// Life needed to unlock each pack tier (client iF).
const LIFE_FOR_TIER = [
  0, 280, 1_000, 3_100, 8_500, 21_000, 110_000, 330_000, 1_400_000, 5_900_000, 29_000_000, 120_000_000, 390_000_000,
  1_500_000_000, 6_500_000_000, 25_000_000_000,
];
// Base price of each tier (client fB); cloth costs 1.5x and pets 2.5x.
const BASE_PRICE = [
  14, 50, 160, 430, 1_100, 5_500, 17_000, 70_000, 300_000, 1_500_000, 6_000_000, 20_000_000, 78_000_000, 260_000_000,
  1_100_000_000, 3_500_000_000,
];
const PRICE_MULT = { tool: 1, cloth: 1.5, pet: 2.5 };
// Scrap value of an item (client Kc): a share of the base price at its rarity,
// and 58.5M times 3 per step from Infinite upward.
const SCRAP_RATE = [0.25, 0.25, 0.25, 0.16, 0.16, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15];
const SCRAP_TOP_RARITY = 13;
const SCRAP_TOP_VALUE = 58_500_000;

const ITEM_INFO = new Map();
const ITEM_POOLS = { tool: [], cloth: [], pet: [] };
for (const cat of PACK_CATS) {
  PACK_ITEMS[cat].forEach((ids, r) => {
    ITEM_POOLS[cat][r] = ids;
    for (const id of ids) ITEM_INFO.set(id, { id, cat, r, keepR: r });
  });
}
// These three use a lower rarity for scrap value and tool levels (client keepR).
for (const [id, keepR] of [['t_hellking', 13], ['c_crimsonblade', 11], ['c_whitevow', 12]]) {
  const info = ITEM_INFO.get(id);
  if (info) info.keepR = keepR;
}

// Pack rarity tables copied from the client's b1() (see packOdds below).
const ODD_STEP = { [-1]: 25, 0: 55, 1: 15, 2: 4, 3: 1.1, 4: 0.3, 5: 0.07, 6: 0.015 };
const ODD_CAP = { 12: 0.6, 13: 0.25, 14: 0.04 };
const ODD_TOP_DIV = [10, 72, 432];
const ODD_SPECIAL = {
  13: { 12: 2.4, 13: 0, 14: 32, 15: 330, 16: 7_800, 17: 48_000, 18: 290_000 },
  14: { 13: 2.4, 14: 0, 15: 21, 16: 530, 17: 11_500, 18: 73_000 },
  15: { 14: 2.4, 15: 0, 16: 42, 17: 960, 18: 21_000 },
};

function clampInt(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function roundPrice(value) {
  if (value < 100) return Math.round(value);
  const step = 10 ** (Math.floor(Math.log10(value)) - 1);
  return Math.round(value / step) * step;
}

export function packPrice(cat, tier, discount = 0) {
  const base = BASE_PRICE[clampInt(tier, 0, PACK_TIERS - 1)];
  const cut = Math.min(0.5, Math.max(0, Number(discount) || 0));
  return roundPrice(base * (PRICE_MULT[cat] || 1) * (1 - cut));
}

export function maxPackTier(life) {
  const l = Number(life) || 0;
  let tier = 0;
  while (tier + 1 < PACK_TIERS && l >= LIFE_FOR_TIER[tier + 1]) tier += 1;
  return tier;
}

export function scrapValue(item) {
  if (!item) return 0;
  const r = item.keepR ?? item.r;
  if (r >= SCRAP_TOP_RARITY) return SCRAP_TOP_VALUE * 3 ** (r - SCRAP_TOP_RARITY);
  return Math.max(1, Math.floor(BASE_PRICE[Math.max(0, r)] * SCRAP_RATE[Math.max(0, r)]));
}

export function itemInfo(id) {
  return ITEM_INFO.get(id) || null;
}

// Every item in the game, with its display name, for the admin panel.
export function itemCatalog() {
  const order = { tool: 0, cloth: 1, pet: 2 };
  return [...ITEM_INFO.values()]
    .map((i) => ({ id: i.id, cat: i.cat, r: i.r, keepR: i.keepR, name: ITEM_NAMES[i.id] || i.id }))
    .sort((a, b) => order[a.cat] - order[b.cat] || b.r - a.r || a.name.localeCompare(b.name));
}

// Rarity odds for a pack (client b1). luck comes from worn gear and active
// pets. It raises the chance of rarities above the pack tier.
export function packOdds(tier, luck = 0) {
  const t = clampInt(tier, 0, PACK_TIERS - 1);
  const l = Math.max(0, Number(luck) || 0);
  const odds = new Array(RARITY_COUNT).fill(0);
  const special = ODD_SPECIAL[t];
  if (special) {
    let rest = 1;
    for (const [key, oneIn] of Object.entries(special)) {
      if (oneIn) {
        odds[Number(key)] = 1 / oneIn;
        rest -= 1 / oneIn;
      }
    }
    for (const [key, oneIn] of Object.entries(special)) {
      const r = Number(key);
      if (!oneIn) odds[r] = rest;
      odds[r] *= (1 + l) ** Math.max(0, Math.min(3, r - t));
    }
    const total = odds.reduce((a, b) => a + b, 0);
    return odds.map((x) => x / total);
  }
  for (let o = 0; o <= 14; o += 1) {
    const step = ODD_STEP[o - t];
    if (step === undefined) continue;
    const up = o - t;
    let boost = 1;
    if (up > 0) {
      if (t >= 12) boost = (1 + l) ** Math.min(3, up);
      else if (up === 1) boost = 1 + l;
    }
    odds[o] = step * (ODD_CAP[o] ?? 1) * boost;
  }
  if (t >= 9) {
    const far = ODD_STEP[15 - t];
    if (far !== undefined) {
      const top = 15 - t;
      const boost = t >= 12 ? (1 + l) ** Math.min(3, top) : 1;
      const base = ODD_STEP[14 - t] * ODD_CAP[14] * boost;
      ODD_TOP_DIV.forEach((div, i) => {
        odds[15 + i] = base / div;
      });
      odds[18] = far * 56e-6 * boost;
    }
  }
  const total = odds.reduce((a, b) => a + b, 0);
  return odds.map((x) => x / total);
}

// Owned items only count if they are real pack items with a positive count.
export function cleanItems(raw) {
  const items = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return items;
  for (const [id, n] of Object.entries(raw)) {
    const count = Math.floor(Number(n));
    if (ITEM_INFO.has(id) && Number.isFinite(count) && count > 0) items[id] = count;
  }
  return items;
}

export function itemKinds(items) {
  if (!items || typeof items !== 'object') return 0;
  let kinds = 0;
  for (const n of Object.values(items)) if (Number(n) > 0) kinds += 1;
  return kinds;
}

function keepCount(id) {
  if (id === SPOON_ID) return SPOON_KEEP;
  return ITEM_INFO.get(id)?.cat === 'tool' ? TOOL_KEEP : 1;
}

// Short dirt numbers in the same style as the client's gs(): 14, 1,250, 12.5K.
function formatShort(value) {
  const n = Math.floor(Number(value) || 0);
  if (n < 10_000) return n.toLocaleString('en-US');
  for (const [suffix, unit] of [['T', 1e12], ['B', 1e9], ['M', 1e6], ['K', 1e3]]) {
    if (n >= unit) {
      const v = n / unit;
      const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
      let out = (Math.floor(v * 10 ** digits) / 10 ** digits).toFixed(digits);
      if (digits) out = out.replace(/\.?0+$/, '');
      return out + suffix;
    }
  }
  return String(n);
}

// Roll one item: first a rarity from the tier's odds, then a uniform item from
// that category's pool at that rarity. rng() returns a number in [0, 1).
export function rollPackItem(cat, tier, rng = Math.random, luck = 0) {
  const odds = packOdds(tier, luck);
  const pick = rng();
  let acc = 0;
  let rarity = odds.length - 1;
  for (let r = 0; r < odds.length; r += 1) {
    acc += odds[r];
    if (pick < acc) {
      rarity = r;
      break;
    }
  }
  const pool = ITEM_POOLS[cat][rarity];
  const idx = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
  return ITEM_INFO.get(pool[Math.max(0, idx)]);
}

// Work out one pack purchase without touching any stored state. Returns either
// { ok: false, toast } or { ok: true, dirt, items, opened, messages, got }.
// messages are the WebSocket replies in order: an optional bag update ("me")
// when a copy is scrapped to help pay, then the reveal ("got").
//
// scrap      scrap item id from the opener's "Scrap & again" (optional)
// auto       auto-scrap rarity ceiling 0..13 from the opener's slider (optional)
// discount   pack discount 0..0.5 from worn clothes (optional)
// luck       pack luck from worn clothes and active pets (optional)
export function buyPack(me, rawCat, rawTier, { scrap, auto, discount = 0, luck = 0 } = {}, rng = Math.random) {
  const cat = typeof rawCat === 'string' ? rawCat : '';
  const tier = Number(rawTier);
  if (!PACK_CATS.includes(cat) || !Number.isInteger(tier) || tier < 0 || tier >= PACK_TIERS) {
    return { ok: false, toast: 'That pack is not available.' };
  }
  if (tier > maxPackTier(me?.life)) {
    return { ok: false, toast: 'That pack tier is not unlocked yet.' };
  }
  const cost = packPrice(cat, tier, discount);
  let dirt = Math.max(0, Math.floor(Number(me?.dirt) || 0));
  const baseItems = cleanItems(me?.items);

  // "Scrap & again" sends the item it will give up for dirt.
  let scrapId = null;
  let scrapWorth = 0;
  if (scrap !== undefined && scrap !== null && scrap !== '') {
    scrapId = String(scrap);
    const info = ITEM_INFO.get(scrapId);
    const owned = Math.floor(Number(baseItems[scrapId]) || 0);
    if (!info || owned < 1) {
      return { ok: false, toast: 'That item cannot be scrapped.' };
    }
    scrapWorth = scrapValue(info);
  }
  if (dirt + scrapWorth < cost) {
    // The opener shows this toast and clears its waiting flag.
    return { ok: false, toast: `You need ${formatShort(cost - dirt - scrapWorth)} more dirt.` };
  }

  const items = { ...baseItems };
  const messages = [];
  if (scrapId) {
    const left = Math.floor(Number(items[scrapId]) || 0) - 1;
    if (left > 0) items[scrapId] = left;
    else delete items[scrapId];
    dirt += scrapWorth;
    // The client's "got" handler only adds the new item. Send the bag after
    // the scrap first, so the scrapped copy also leaves the bag on screen.
    messages.push({ t: 'me', me: { items: { ...items } } });
  }
  dirt -= cost;

  const item = rollPackItem(cat, tier, rng, luck);
  const ownedBefore = Math.floor(Number(items[item.id]) || 0);
  const autoCap = Number(auto);
  const autoOn = Number.isInteger(autoCap) && autoCap >= 0 && autoCap <= MAX_AUTO_RARITY;
  let sc = 0;
  let isNew = false;
  // Auto-scrap turns spare copies (past 10 tools, 1 cloth or pet, 1000 spoons)
  // up to the chosen rarity into dirt as they come out of the pack.
  if (autoOn && item.r <= autoCap && ownedBefore >= keepCount(item.id)) {
    sc = scrapValue(item);
    dirt += sc;
  } else {
    isNew = ownedBefore === 0;
    items[item.id] = ownedBefore + 1;
  }

  const got = { t: 'got', c: cat, k: tier, id: item.id, d: dirt, isNew };
  if (sc > 0) got.sc = sc;
  messages.push(got);
  const opened = Math.max(0, Math.floor(Number(me?.opened) || 0)) + 1;
  return { ok: true, dirt, items, opened, sc, got, messages };
}
