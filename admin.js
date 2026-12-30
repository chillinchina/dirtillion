// Dirtillion admin panel: sign in as the admin account, pick a player, and
// grant dirt, items and other actions through the local server API.
'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const nf = new Intl.NumberFormat('en-US');

  let catalog = [];
  let players = [];
  let selectedId = null;
  let signedIn = false;
  let lastPlayersSig = '';
  let lastCatalogSig = '';
  let acting = false;
  let flashTimer = 0;
  let refreshTimer = 0;

  const fmt = (n) => nf.format(Math.max(0, Math.floor(Number(n) || 0)));

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else node.setAttribute(key, value === true ? '' : String(value));
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function fmtUptime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
    return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
  }

  function fmtPlay(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)} min`;
    return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  }

  function timeAgo(ms) {
    if (!ms) return '—';
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 45) return 'just now';
    if (s < 3600) return `${Math.max(1, Math.floor(s / 60))} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return `${Math.floor(s / 86400)} days ago`;
  }

  function badge(text, kind) {
    return el('span', { class: `badge ${kind}` }, text);
  }

  // ------------------------------------------------------------ API

  async function api(path, { method = 'GET', body } = {}) {
    const init = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await fetch(path, init);
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (res.status === 401 && path !== '/api/admin/login') {
      showLogin();
      throw new Error((data && data.error) || 'Sign in first.');
    }
    if (!res.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || `Request failed (${res.status}).`);
    }
    return data;
  }

  // ------------------------------------------------------------ login / shell

  function showLoginError(text) {
    const box = $('login-error');
    box.textContent = text || '';
    box.hidden = !text;
  }

  function showLogin() {
    signedIn = false;
    clearInterval(refreshTimer);
    $('app-view').hidden = true;
    $('login-view').hidden = false;
    $('login-pass').value = '';
    showLoginError('');
  }

  function flash(text, bad = false) {
    const box = $('flash');
    box.textContent = text;
    box.hidden = false;
    box.classList.toggle('bad', !!bad);
    box.classList.toggle('good', !bad);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { box.hidden = true; }, bad ? 8000 : 4500);
  }

  async function enterApp(admin) {
    signedIn = true;
    $('login-view').hidden = true;
    $('app-view').hidden = false;
    $('admin-who').textContent = `${admin.name} · ${admin.email}`;
    lastPlayersSig = '';
    lastCatalogSig = '';
    await loadState(false);
    clearInterval(refreshTimer);
    refreshTimer = setInterval(() => {
      if (signedIn && document.visibilityState === 'visible') loadState(true);
    }, 8000);
  }

  async function loadState(silent = true) {
    let data;
    try {
      data = await api('/api/admin/state');
    } catch (err) {
      if (signedIn) flash(err.message, true);
      return false;
    }
    if (!signedIn) return false;
    catalog = Array.isArray(data.catalog) ? data.catalog : [];
    players = Array.isArray(data.players) ? data.players : [];
    if (data.admin) $('admin-who').textContent = `${data.admin.name} · ${data.admin.email}`;
    renderStats(data.stats || {});
    renderReports(Array.isArray(data.reports) ? data.reports : []);
    if (!selectedId) {
      const admin = players.find((p) => p.admin);
      selectedId = admin ? admin.id : null;
    }
    if (selectedId !== null && !players.some((p) => p.id === selectedId)) selectedId = null;
    const catSig = catalog.length ? `${catalog.length}:${catalog[0].id}:${catalog[catalog.length - 1].id}` : '0';
    if (catSig !== lastCatalogSig) {
      lastCatalogSig = catSig;
      renderCatalog(true);
    }
    renderSelection(false);
    const sig = JSON.stringify([selectedId, players.map((p) => [p.id, p.name, p.email, p.admin, p.guest, p.online, p.dirt, p.kinds, p.itemCount])]);
    if (sig !== lastPlayersSig) {
      lastPlayersSig = sig;
      renderPlayers();
    }
    return true;
  }

  // ------------------------------------------------------------ stats

  function renderStats(stats) {
    const tiles = [
      ['Online now', fmt(stats.online)],
      ['Accounts', fmt(stats.accounts)],
      ['Players', fmt(stats.sessions)],
      ['Guests', fmt(stats.guests)],
      ['Total dirt', fmt(stats.totalDirt)],
      ['Items held', fmt(stats.items)],
      ['Dirt broken', fmt(stats.worldBroken)],
      ['Uptime', fmtUptime(stats.uptimeSec)],
    ];
    const wrap = $('stats');
    wrap.replaceChildren(...tiles.map(([label, value]) => el('div', { class: 'stat' }, el('span', {}, label), el('b', { title: value }, value))));
  }

  function renderReports(reports) {
    const panel = $('reports-panel');
    const list = $('reports-list');
    if (!panel || !list) return;
    panel.hidden = reports.length === 0;
    $('reports-count').textContent = reports.length ? `${reports.length} newest first` : '';
    list.replaceChildren(
      ...reports.map((r) =>
        el(
          'li',
          {},
          el('span', { class: 'n' }, `${r.from || '?'} reported ${r.target || '?'}`),
          el('small', { class: 'muted' }, `${r.why || 'no reason given'} · ${new Date(Number(r.at) || 0).toLocaleString()}`),
        ),
      ),
    );
  }

  // ------------------------------------------------------------ players list

  function filteredPlayers() {
    const q = $('player-search').value.trim().toLowerCase();
    const filter = $('player-filter').value;
    return players.filter((p) => {
      if (filter === 'online' && !p.online) return false;
      if (filter === 'accounts' && p.guest) return false;
      if (filter === 'guests' && !p.guest) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || (p.email || '').toLowerCase().includes(q) || String(p.id) === q;
    });
  }

  function renderPlayers() {
    const list = $('player-list');
    const shown = filteredPlayers();
    $('players-count').textContent = `${shown.length} of ${players.length}`;
    $('players-empty').hidden = shown.length > 0;
    list.replaceChildren(...shown.map((p) => {
      const badges = [];
      if (p.admin) badges.push(badge('Admin', 'admin'));
      else if (p.guest) badges.push(badge('Guest', 'guest'));
      else badges.push(badge('Account', 'account'));
      const nameRow = el('div', { class: 'player-name' }, p.name, ...badges);
      const sub = el('div', { class: 'player-sub' }, `${fmt(p.dirt)} dirt · ${fmt(p.kinds)} kinds · ${p.online ? 'online' : 'offline'}`);
      const btn = el(
        'button',
        { type: 'button', class: `player-btn${p.id === selectedId ? ' selected' : ''}`, 'aria-pressed': p.id === selectedId ? 'true' : 'false' },
        el('span', { class: `dot${p.online ? ' online' : ''}`, 'aria-hidden': 'true' }),
        el('span', { class: 'player-main' }, nameRow, sub),
      );
      btn.addEventListener('click', () => selectPlayer(p.id));
      return el('li', {}, btn);
    }));
  }

  function selectPlayer(id) {
    if (selectedId === id) return;
    selectedId = id;
    $('rename-input').value = '';
    $('message-input').value = '';
    lastPlayersSig = '';
    renderSelection(true);
    renderPlayers();
  }

  // ------------------------------------------------------------ selected player

  function renderSelection(resetInputs) {
    const controls = $('player-controls');
    const none = $('no-player');
    const player = players.find((p) => p.id === selectedId) || null;
    if (!player) {
      controls.hidden = true;
      none.hidden = false;
      return;
    }
    none.hidden = true;
    controls.hidden = false;
    $('sel-name').textContent = player.name;
    $('sel-sub').textContent = player.email || (player.guest ? 'Guest session (not signed up)' : 'Account');
    const badges = [];
    if (player.admin) badges.push(badge('Admin', 'admin'));
    else if (player.guest) badges.push(badge('Guest', 'guest'));
    else badges.push(badge('Account', 'account'));
    badges.push(player.online ? badge('Online', 'online') : badge('Offline', 'offline'));
    $('sel-badges').replaceChildren(...badges);
    $('sel-dirt').textContent = fmt(player.dirt);
    $('sel-broken').textContent = fmt(player.broken);
    $('sel-items').textContent = `${fmt(player.kinds)} kinds · ${fmt(player.itemCount)} total`;
    $('sel-pets').textContent = fmt(player.active);
    const toolRow = catalog.find((i) => i.id === player.tool);
    $('sel-tool').textContent = player.tool ? (toolRow ? toolRow.name : player.tool) : 'Bare hand';
    $('sel-played').textContent = fmtPlay(player.play);
    $('sel-seen').textContent = player.online ? 'Online now' : timeAgo(player.lastSeen);
    $('sel-id').textContent = String(player.id);
    if (resetInputs) {
      $('rename-input').value = '';
      $('message-input').value = '';
    }
  }

  // ------------------------------------------------------------ catalog pickers

  const CAT_LABEL = { tool: 'Tools', cloth: 'Clothes', pet: 'Pets' };

  function itemLabel(row) {
    return `${row.name} · ${row.r >= 18 ? 'OP' : `rarity ${row.r}`} · ${row.id}`;
  }

  function fillItemSelect(select, rows) {
    const prev = select.value;
    select.replaceChildren();
    for (const cat of ['tool', 'cloth', 'pet']) {
      const part = rows.filter((row) => row.cat === cat);
      if (!part.length) continue;
      const group = document.createElement('optgroup');
      group.label = CAT_LABEL[cat] || cat;
      for (const row of part) {
        const opt = document.createElement('option');
        opt.value = row.id;
        opt.textContent = itemLabel(row);
        group.append(opt);
      }
      select.append(group);
    }
    if (prev && [...select.options].some((o) => o.value === prev)) select.value = prev;
    else if (select.options.length) select.selectedIndex = 0;
  }

  function renderCatalog(forceAll) {
    if (!catalog.length) return;
    const q = ($('item-filter').value || '').trim().toLowerCase();
    const rows = q
      ? catalog.filter((row) => row.name.toLowerCase().includes(q) || row.id.toLowerCase().includes(q) || (row.r >= 18 && 'op'.includes(q)))
      : catalog;
    fillItemSelect($('item-select'), rows);
    // The everyone picker leaves out OP items so they only go to one player at a time.
    if (forceAll || !$('all-item-select').options.length) fillItemSelect($('all-item-select'), catalog.filter((row) => row.r < 18));
  }

  // ------------------------------------------------------------ actions

  async function act(body) {
    if (acting) return null;
    acting = true;
    document.body.classList.add('busy');
    try {
      const res = await api('/api/admin/action', { method: 'POST', body });
      flash(res.message || 'Done.');
      lastPlayersSig = '';
      await loadState(true);
      return res;
    } catch (err) {
      flash(err.message, true);
      return null;
    } finally {
      acting = false;
      document.body.classList.remove('busy');
    }
  }

  function targetId() {
    if (selectedId === null) {
      flash('Pick a player first.', true);
      return null;
    }
    return selectedId;
  }

  function dirtAmount(input) {
    const amount = Math.floor(Number(input.value));
    if (!Number.isFinite(amount) || amount < 0) {
      flash('Type a dirt amount of 0 or more.', true);
      return null;
    }
    return amount;
  }

  function itemCount() {
    const count = Math.floor(Number($('item-count').value));
    if (!Number.isFinite(count) || count < 1) {
      flash('Type an item count of 1 or more.', true);
      return null;
    }
    return count;
  }

  async function login(event) {
    event.preventDefault();
    showLoginError('');
    const btn = $('login-btn');
    btn.disabled = true;
    btn.textContent = 'Signing in…';
    try {
      const res = await api('/api/admin/login', {
        method: 'POST',
        body: { who: $('login-who').value.trim(), pass: $('login-pass').value },
      });
      $('login-pass').value = '';
      await enterApp(res.admin);
    } catch (err) {
      showLoginError(err.message);
      $('login-pass').select();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  }

  async function logout() {
    try {
      await api('/api/admin/logout', { method: 'POST', body: {} });
    } catch {
      // Signing out locally is enough if the cookie was already gone.
    }
    selectedId = null;
    lastPlayersSig = '';
    showLogin();
    showLoginError('');
  }

  function bind() {
    $('login-form').addEventListener('submit', login);
    $('btn-logout').addEventListener('click', logout);
    $('btn-refresh').addEventListener('click', async () => {
      const ok = await loadState(false);
      if (ok) flash('Player list refreshed.');
    });
    $('player-search').addEventListener('input', renderPlayers);
    $('player-filter').addEventListener('change', renderPlayers);

    // Dirt
    $('btn-dirt-add').addEventListener('click', () => {
      const target = targetId();
      const amount = dirtAmount($('dirt-amount'));
      if (target === null || amount === null) return;
      act({ action: 'dirt', target, mode: 'add', amount });
    });
    $('btn-dirt-set').addEventListener('click', () => {
      const target = targetId();
      const amount = dirtAmount($('dirt-amount'));
      if (target === null || amount === null) return;
      act({ action: 'dirt', target, mode: 'set', amount });
    });
    $('btn-dirt-zero').addEventListener('click', () => {
      const target = targetId();
      if (target === null) return;
      act({ action: 'dirt', target, mode: 'set', amount: 0 });
    });
    for (const btn of document.querySelectorAll('[data-dirt-quick]')) {
      btn.addEventListener('click', () => {
        const target = targetId();
        if (target === null) return;
        const amount = Math.floor(Number(btn.dataset.dirtQuick));
        $('dirt-amount').value = String(amount);
        act({ action: 'dirt', target, mode: 'add', amount });
      });
    }

    // Items
    $('item-filter').addEventListener('input', () => renderCatalog(false));
    $('btn-item-give').addEventListener('click', () => {
      const target = targetId();
      const count = itemCount();
      const id = $('item-select').value;
      if (target === null || count === null) return;
      if (!id) return flash('Pick an item first.', true);
      act({ action: 'item', target, mode: 'add', id, count });
    });
    $('btn-item-remove').addEventListener('click', () => {
      const target = targetId();
      const count = itemCount();
      const id = $('item-select').value;
      if (target === null || count === null) return;
      if (!id) return flash('Pick an item first.', true);
      act({ action: 'item', target, mode: 'remove', id, count });
    });
    $('btn-give-op').addEventListener('click', () => {
      const target = targetId();
      if (target === null) return;
      const player = players.find((p) => p.id === target);
      if (player && !player.admin && !window.confirm(`Give the OP loadout to ${player.name}? Other players normally do not get OP items.`)) return;
      act({ action: 'op', target });
    });
    $('btn-give-all').addEventListener('click', () => {
      const target = targetId();
      const count = itemCount();
      const player = players.find((p) => p.id === target);
      if (target === null || count === null) return;
      if (!window.confirm(`Give every item ×${fmt(count)} to ${player ? player.name : 'this player'}?`)) return;
      act({ action: 'all', target, count });
    });
    $('btn-fill-bag').addEventListener('click', () => {
      const target = targetId();
      if (target === null) return;
      act({ action: 'fillbag', target });
    });

    // Other player actions
    $('btn-rename').addEventListener('click', async () => {
      const target = targetId();
      if (target === null) return;
      const name = $('rename-input').value.trim();
      if (!name) return flash('Type a new name first.', true);
      const res = await act({ action: 'rename', target, name });
      if (res) $('rename-input').value = '';
    });
    $('btn-message').addEventListener('click', async () => {
      const target = targetId();
      if (target === null) return;
      const text = $('message-input').value.trim();
      if (!text) return flash('Type a message first.', true);
      const res = await act({ action: 'message', target, text });
      if (res) $('message-input').value = '';
    });
    $('btn-teleport').addEventListener('click', () => {
      const target = targetId();
      if (target === null) return;
      act({ action: 'teleport', target });
    });
    $('btn-clear-items').addEventListener('click', () => {
      const target = targetId();
      const player = players.find((p) => p.id === target);
      if (target === null) return;
      if (!window.confirm(`Remove every item and all gear from ${player ? player.name : 'this player'}? This cannot be undone.`)) return;
      act({ action: 'clearitems', target });
    });

    // Everyone
    $('btn-announce').addEventListener('click', async () => {
      const text = $('announce-input').value.trim();
      if (!text) return flash('Type an announcement first.', true);
      const res = await act({ action: 'announce', text });
      if (res) $('announce-input').value = '';
    });
    $('btn-all-dirt').addEventListener('click', () => {
      const amount = dirtAmount($('all-dirt-amount'));
      if (amount === null) return;
      act({ action: 'dirt-all', mode: 'add', amount });
    });
    $('btn-all-item').addEventListener('click', () => {
      const id = $('all-item-select').value;
      const count = Math.floor(Number($('all-item-count').value));
      if (!id) return flash('Pick an item first.', true);
      if (!Number.isFinite(count) || count < 1) return flash('Type an item count of 1 or more.', true);
      act({ action: 'item-all', id, count });
    });

    // Admin account password
    $('btn-password').addEventListener('click', async () => {
      if (acting) return;
      const current = $('pw-current').value;
      const next = $('pw-new').value;
      const again = $('pw-again').value;
      if (!current) return flash('Type your current password.', true);
      if (next.length < 6) return flash('The new password needs at least 6 characters.', true);
      if (next.length > 200) return flash('That password is too long.', true);
      if (next !== again) return flash('The new passwords do not match.', true);
      acting = true;
      document.body.classList.add('busy');
      try {
        const res = await api('/api/admin/action', { method: 'POST', body: { action: 'password', current, next } });
        $('pw-current').value = '';
        $('pw-new').value = '';
        $('pw-again').value = '';
        selectedId = null;
        lastPlayersSig = '';
        lastCatalogSig = '';
        showLogin();
        showLoginError(res.message || 'Password changed. Sign in with the new password.');
      } catch (err) {
        flash(err.message, true);
      } finally {
        acting = false;
        document.body.classList.remove('busy');
      }
    });
  }

  async function boot() {
    bind();
    try {
      const res = await api('/api/admin/session');
      await enterApp(res.admin);
    } catch {
      showLogin();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
