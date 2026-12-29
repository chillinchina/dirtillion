# Dirtillion (offline copy)

A local, playable copy of the Dirtillion digging game. The game page, art and
sounds are copied from dirtillion.com for offline use. The Node server, local
backend and admin panel in this repository are custom and make no outbound
network requests.

## Run it

```bash
npm ci
npm start
```

Open http://localhost:3000. The admin panel is at http://localhost:3000/admin.

The server listens on all network interfaces. It starts with the default admin
password below, so set `ADMIN_PASSWORD` (or run with `HOST=127.0.0.1`) before
you share your network.

## Admin account

- E-mail: `markttsun@gmail.com`
- Password: `Admin1234` (set the `ADMIN_PASSWORD` environment variable to use a
  different one)

Only the admin account starts with 100,000,000 dirt and the 9 OP items
(Shovel of Everything, Excalibur, World Eater, Dev Hoodie, Crown of the
Trillion, Wings of the Trillion, Pocket Universe, Dirt God, The Trillionth
Mole). Guests and regular accounts start with 0 dirt and no items.

The admin panel can:

- add, set or remove dirt and items for one player
- give the OP loadout, fill the pet bag, rename, message, teleport to hub, and
  clear items
- message every online player, give dirt to all online players, and give one
  non-OP item to every online player
- change the admin password

In game chat, the admin can also use `/give`, `/giveall`, `/dirt`, `/announce`,
`/tp`, `/tphere`, `/goto`, `/who`, `/panel` and `/admin`.

## Teleporting

Players can teleport to each other. Use `/tp <player>` or the TP button, and the
other player says yes or no. `/tp off` stops other players from teleporting to
you; `/tp on` turns it back on. `/tpahere <player>` asks them to come to you,
and `/tpaccept` and `/tpdeny` answer a request. On the map (M), click a place
and confirm to teleport there.

## Other players

Players who are online show up in the world and move in real time. You see
their name, clothes and tool. When you teleport to another player, you stand
next to them. They leave the world when they close the game.

## Files

- `server.mjs`: static files, WebSocket, and the admin API (`/api/admin/*`)
- `mock-backend.mjs`, `gear.mjs`, `gear-data.mjs`, `packs.mjs`,
  `item-names.mjs`: local game backend
- `admin.html`, `admin.js`: admin panel
- `build.mjs`: copies the runnable files into `dist/` (`npm run build`)

State is saved in `.data/mock-state.json` (not committed).

Parts of the live site are not included offline: trading, guilds, friends,
chess, voice chat, events, the shop, reports, support, and the content creator
program.
