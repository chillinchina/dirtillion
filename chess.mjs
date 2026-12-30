// Chess rules for the offline server. This is a direct port of the chess
// engine in the copied game page (main.js), so the server validates moves
// exactly the way the page does and both players see the same game.
//
// Board: 64 squares, index 0 = a1, 63 = h8. Pieces are FEN letters: uppercase
// is white, lowercase is black, "." is empty. A move is sent as a string like
// "e2e4" or "e7e8q" (from, to, promotion piece).

const KNIGHT = [-17, -15, -10, -6, 6, 10, 15, 17];
const KING = [-9, -8, -7, -1, 1, 7, 8, 9];
const DIAG = [-9, -7, 7, 9];
const ORTHO = [-8, -1, 1, 8];

const fileOf = (i) => i & 7;
const rankOf = (i) => i >> 3;
const colorOf = (piece) => (piece === '.' ? null : piece === piece.toUpperCase() ? 'w' : 'b');
const other = (color) => (color === 'w' ? 'b' : 'w');
const squareName = (i) => 'abcdefgh'[fileOf(i)] + (rankOf(i) + 1);
const squareIndex = (s) => s.charCodeAt(0) - 97 + (s.charCodeAt(1) - 49) * 8;

function step(from, delta) {
  const to = from + delta;
  if (to < 0 || to > 63 || Math.abs(fileOf(to) - fileOf(from)) > 2) return -1;
  return to;
}

export function parseMove(raw) {
  if (typeof raw !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(raw)) return null;
  return { from: squareIndex(raw.slice(0, 2)), to: squareIndex(raw.slice(2, 4)), promo: raw[4] };
}

export function moveString(move) {
  return squareName(move.from) + squareName(move.to) + (move.promo || '');
}

function positionKey(g) {
  return g.b.join('') + g.turn + g.castle + g.ep;
}

export function initialGame() {
  const back = 'RNBQKBNR';
  const b = [];
  for (let s = 0; s < 64; s++) {
    const r = rankOf(s);
    const f = fileOf(s);
    b.push(r === 0 ? back[f] : r === 1 ? 'P' : r === 6 ? 'p' : r === 7 ? back[f].toLowerCase() : '.');
  }
  const g = { b, turn: 'w', castle: 'KQkq', ep: -1, half: 0, seen: {} };
  g.seen[positionKey(g)] = 1;
  return g;
}

// Is square `at` attacked by side `by` on this board?
function attacked(b, at, by) {
  const white = by === 'w';
  for (const d of white ? [-9, -7] : [7, 9]) {
    const s = step(at, d);
    if (s >= 0 && b[s] === (white ? 'P' : 'p')) return true;
  }
  for (const d of KNIGHT) {
    const s = step(at, d);
    if (s >= 0 && b[s] === (white ? 'N' : 'n')) return true;
  }
  for (const d of KING) {
    const s = step(at, d);
    if (s >= 0 && b[s] === (white ? 'K' : 'k')) return true;
  }
  const slide = (dirs, one, two) => {
    for (const d of dirs) {
      let s = at;
      while ((s = step(s, d)) >= 0) {
        const p = b[s];
        if (p !== '.') {
          if (p === (white ? one : one.toLowerCase()) || p === (white ? two : two.toLowerCase())) return true;
          break;
        }
      }
    }
    return false;
  };
  return slide(DIAG, 'B', 'Q') || slide(ORTHO, 'R', 'Q');
}

export function kingSquare(b, color) {
  return b.indexOf(color === 'w' ? 'K' : 'k');
}

export function inCheck(g, color = g.turn) {
  return attacked(g.b, kingSquare(g.b, color), other(color));
}

// All legal moves for the side to move.
export function legalMoves(g) {
  const b = g.b;
  const out = [];
  const color = g.turn;
  const white = color === 'w';
  const mine = (p) => colorOf(p) === color;
  const theirs = (p) => colorOf(p) === other(color);
  for (let from = 0; from < 64; from++) {
    const p = b[from];
    if (!mine(p)) continue;
    const kind = p.toUpperCase();
    if (kind === 'P') {
      const dir = white ? 8 : -8;
      const lastRank = white ? 7 : 0;
      const startRank = white ? 1 : 6;
      const add = (to) => {
        if (rankOf(to) === lastRank) for (const promo of 'qrbn') out.push({ from, to, promo });
        else out.push({ from, to });
      };
      const one = from + dir;
      if (one >= 0 && one < 64 && b[one] === '.') {
        add(one);
        const two = one + dir;
        if (rankOf(from) === startRank && b[two] === '.') out.push({ from, to: two });
      }
      for (const d of white ? [7, 9] : [-9, -7]) {
        const to = step(from, d);
        if (to < 0) continue;
        if (theirs(b[to])) add(to);
        else if (to === g.ep) out.push({ from, to });
      }
    } else if (kind === 'N' || kind === 'K') {
      for (const d of kind === 'N' ? KNIGHT : KING) {
        const to = step(from, d);
        if (to >= 0 && !mine(b[to])) out.push({ from, to });
      }
      if (kind === 'K') {
        const base = white ? 0 : 56;
        const foe = other(color);
        if (from === base + 4 && !attacked(b, from, foe)) {
          if (
            g.castle.includes(white ? 'K' : 'k') &&
            b[base + 5] === '.' && b[base + 6] === '.' && b[base + 7] === (white ? 'R' : 'r') &&
            !attacked(b, base + 5, foe) && !attacked(b, base + 6, foe)
          ) out.push({ from, to: base + 6 });
          if (
            g.castle.includes(white ? 'Q' : 'q') &&
            b[base + 3] === '.' && b[base + 2] === '.' && b[base + 1] === '.' && b[base] === (white ? 'R' : 'r') &&
            !attacked(b, base + 3, foe) && !attacked(b, base + 2, foe)
          ) out.push({ from, to: base + 2 });
        }
      }
    } else {
      const dirs = kind === 'B' ? DIAG : kind === 'R' ? ORTHO : DIAG.concat(ORTHO);
      for (const d of dirs) {
        let to = from;
        while ((to = step(to, d)) >= 0 && !mine(b[to])) {
          out.push({ from, to });
          if (b[to] !== '.') break;
        }
      }
    }
  }
  return out;
}

function moveBoard(g, move) {
  const b = g.b.slice();
  const p = b[move.from];
  const kind = p.toUpperCase();
  b[move.to] = move.promo ? (colorOf(p) === 'w' ? move.promo.toUpperCase() : move.promo) : p;
  b[move.from] = '.';
  if (kind === 'P' && move.to === g.ep) b[move.to + (colorOf(p) === 'w' ? -8 : 8)] = '.';
  if (kind === 'K' && Math.abs(move.to - move.from) === 2) {
    const base = move.from - 4;
    if (move.to > move.from) {
      b[base + 5] = b[base + 7];
      b[base + 7] = '.';
    } else {
      b[base + 3] = b[base];
      b[base] = '.';
    }
  }
  return b;
}

function legalMovesSafe(g) {
  return legalMoves(g).filter((m) => {
    const next = moveBoard(g, m);
    return !attacked(next, kingSquare(next, g.turn), other(g.turn));
  });
}

function insufficientMaterial(g) {
  const rest = [];
  g.b.forEach((p, i) => {
    if (p !== '.' && p.toUpperCase() !== 'K') rest.push([p.toUpperCase(), i]);
  });
  if (rest.length === 0) return true;
  if (rest.length === 1 && (rest[0][0] === 'N' || rest[0][0] === 'B')) return true;
  if (rest.every(([k]) => k === 'B')) {
    const colors = new Set(rest.map(([, i]) => (fileOf(i) + rankOf(i)) & 1));
    return colors.size === 1;
  }
  return false;
}

// Apply a move string (or move object) for the side to move.
// Returns null when the move is not legal, else
// { game, move, take, castle, promo, check, end }.
export function applyMove(g, raw) {
  const want = typeof raw === 'string' ? parseMove(raw) : raw;
  if (!want) return null;
  const legal = legalMovesSafe(g);
  const move = legal.find(
    (m) => m.from === want.from && m.to === want.to && (m.promo || '') === (want.promo || (m.promo ? 'q' : '')),
  );
  if (!move) return null;
  const p = g.b[move.from];
  const kind = p.toUpperCase();
  const take = g.b[move.to] !== '.' || (kind === 'P' && move.to === g.ep);
  const b = moveBoard(g, move);
  let castle = g.castle;
  const drop = (c) => {
    castle = castle.replace(c, '');
  };
  if (p === 'K') {
    drop('K');
    drop('Q');
  }
  if (p === 'k') {
    drop('k');
    drop('q');
  }
  for (const sq of [move.from, move.to]) {
    if (sq === 0) drop('Q');
    if (sq === 7) drop('K');
    if (sq === 56) drop('q');
    if (sq === 63) drop('k');
  }
  const ep = kind === 'P' && Math.abs(move.to - move.from) === 16 ? (move.from + move.to) / 2 : -1;
  const next = {
    b,
    turn: other(g.turn),
    castle,
    ep,
    half: kind === 'P' || take ? 0 : g.half + 1,
    seen: { ...g.seen },
  };
  const key = positionKey(next);
  next.seen[key] = (next.seen[key] ?? 0) + 1;
  const check = inCheck(next);
  let end = null;
  if (legalMovesSafe(next).length === 0) end = check ? 'mate' : 'stalemate';
  else if (insufficientMaterial(next)) end = 'material';
  else if ((next.seen[positionKey(next)] ?? 0) >= 3) end = 'repetition';
  else if (next.half >= 100) end = 'fifty';
  return {
    game: next,
    move,
    take,
    castle: kind === 'K' && Math.abs(move.to - move.from) === 2,
    promo: !!move.promo,
    check,
    end,
  };
}

// Rebuild a game from a list of move strings; stops at the first bad move.
export function replayMoves(list) {
  let g = initialGame();
  for (const raw of Array.isArray(list) ? list : []) {
    const res = applyMove(g, raw);
    if (!res) break;
    g = res.game;
  }
  return g;
}

export function gameFromMoves(list) {
  return replayMoves(list);
}

export { legalMovesSafe };
