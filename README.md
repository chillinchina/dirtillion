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

- see the latest player reports
- add, set or remove dirt and items for one player
- give the OP loadout, fill the pet bag, rename, message, teleport to hub, and
  clear items
- message every online player, give dirt to all online players, and give one
  non-OP item to every online player
- change the admin password

In game chat, the admin can also use `/give`, `/giveall`, `/dirt`, `/announce`,
`/tp`, `/tphere`, `/goto`, `/who`, `/panel`, `/golden [hits] [minutes]`,
`/destructo [hits] [minutes]` and `/admin`.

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

## Friends and messages

Friends are for accounts (guests cannot add friends). Click a player to open
their profile and press **Add friend**, or use `/friend <player>`. The Friends
tab in your profile shows online friends and friend requests. The Friends chat
channel talks to your online friends. Use `/msg <player> <text>` to whisper and
`/r <text>` to reply.

## Trading

Two players with accounts can trade spare items. Click a player and press
**Trade** (or `/trade <player>`), they say yes, then both pick items from their
spare bag. Both press **Ready**, wait for the short countdown, then press
**Confirm** to swap. Worn gear, the tool in your hand and active pets cannot be
offered. If an offer changes during the countdown the trade unlocks and the
other player sees what was lowered. `/trade off` and `/trade on` control trade
requests. A trade ends if a player leaves.

## Guilds

Guilds are for accounts. Found a guild from your profile (Guild tab) for
10,000,000 dirt, then invite players with `/guild` or the invite button in the
guild tab. The leader can kick, hand over leadership, rename or change the
logo once a week, disband, and level the guild up with dirt when the guild has
broken enough. Each level adds 5 places (up to 50); Supporters and Super
Supporters add 20 or 30 places. Guild dirt broken counts every hit from
members. The guild leaderboard lists seeded guilds and player guilds.

## Chess

Players who own Grand Master's Piece can play chess: click a player, open
their profile and press **Chess**. The other player says yes, then a 3-minute
game starts with no dirt at stake. The server checks every move, clock time,
checkmate, stalemate, repetition and the fifty move rule.

## Voice chat

Voice chat is for accounts. Hold-to-talk uses WebRTC between the players who
are in voice chat and near each other, with `/voice-ws` on the same server as
the relay. No outside voice service is used, so players connect directly: it
works on one machine or the same local network without extra setup. Allow the
microphone in your browser to talk; you can still listen without it.

## Events

Events start by themselves while players are online: a **Golden Dirt** block
(a block near a player you hit for boxes) and **Dr. Destructor** (one player
becomes the boss and other players hit them for boxes). With one player online,
automatic events alternate between Golden Dirt and a local bot Dr. Destructor
that the player can hit. Press the event bar to teleport to it. Events also end on time. The admin can start them with
`/golden [hits] [minutes]` and `/destructo [hits] [minutes]` (run `/destructo`
again as the boss to stop), and the server starts one on its own when the world
is active.

## Shop, Supporter and content creators

This offline copy has no connection to Xsolla or any payment service, so it
uses the shop's built-in test payment: buying a concept, Supporter or Super
Supporter opens the test payment step and **Test server: mark as paid**
finishes it with no real money. Concepts go to your purchases list, where you
can add notes; Supporters get a name colour, tag and profile frame; Super
Supporters also get a pet name. The Supporters list shows all supporters.

The content creator page lets accounts with 10,000 or more views apply (the
local copy approves right away); creators can claim free packs once per UTC
day.

## Reports

Open a player's profile, press **Report**, and say what they did. Reports are
saved on the server, online admins get a chat note, and the admin panel lists
the latest reports. `/report <player> <reason>` works too.

## Commands

`/tpa <player>`, `/tpahere <player>`, `/tpaccept`, `/tpdeny`, `/tp off|on`,
`/trade <player>`, `/trade off|on`, `/friend <player>`, `/friends`,
`/msg <player> <text>`, `/r <text>`, `/report <player> <reason>`, `/rules`,
`/guild`.

## Files

- `server.mjs`: static files, WebSocket, the voice relay (`/voice-ws`) and the
  admin API (`/api/admin/*`)
- `mock-backend.mjs`, `gear.mjs`, `gear-data.mjs`, `packs.mjs`,
  `item-names.mjs`, `chess.mjs`: local game backend
- `voice-local.mjs`: local voice chat module, served at `/voice.js`
- `admin.html`, `admin.js`: admin panel
- `build.mjs`: copies the runnable files into `dist/` (`npm run build`)

State is saved in `.data/mock-state.json` (not committed).
