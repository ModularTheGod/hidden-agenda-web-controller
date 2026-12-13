# Hidden Agenda Web Controller

Play *Hidden Agenda* (the PS4 PlayLink game, which also runs on PS5) from a phone's web browser, without the delisted companion app.

You run one small script on a computer on your home network. Each player then opens a web page on their phone (iPhone Safari, Android, anything with a browser) and joins as if they had the app.

<p>
  <img src="docs/screenshots/join.png" alt="Join screen: name field, six coloured seats and a Join button, styled as a case file" width="260">
  <img src="docs/screenshots/play.png" alt="In game: takeover alert, a classified hidden agenda card and the touch pad" width="260">
</p>

> **Status:** partly tested on a real console. The bridge has found a PS5 running Hidden Agenda and read its six seats, but joining and playing a full game are not confirmed yet. The protocol was reverse-engineered from the Android app (see [`docs/protocol.md`](docs/protocol.md)) and works end to end against a fake console built from the same code.

This is an unofficial fan project. It is not affiliated with or endorsed by Sony Interactive Entertainment or Supermassive Games. It contains no game code or assets, so you still need your own copy of the game.

## What you need

- A computer on the same Wi-Fi/network as the PlayStation (Mac, Windows or Linux).
- [Node.js](https://nodejs.org/) 18 or newer. There are no other dependencies and no `npm install`.
- The game's network ports free on that computer: UDP **8889** and **8890** in. If the firewall asks, click **Allow**.

## Play

```sh
node bin/hidden-agenda-bridge.js
```

The script prints one or more addresses such as `http://192.168.1.20:8080/`.

1. Start Hidden Agenda on the PlayStation and go to the screen where players join with their phones.
2. On each phone, open the address the script printed.
3. Type a name, pick a seat and tap **Join**. The PlayStation should show you joining.
4. In game:
   - Drag on the big pad to move your cursor. Hold it on a choice to vote.
   - **Takeover** lights up when you have one.
   - Your hidden agenda appears in the red "Classified" card. It stays hidden until you tap **Show**, so nobody can read it over your shoulder.
   - Predictions, roles and trust choices appear as buttons when the game asks.

If a phone locks or the page reloads, open it again: you keep your seat. A seat is freed 5 minutes after its last page closes, or straight away when you tap **Leave**.

### Options

```
--port <n>        Web page port (default 8080)
--console <ip>    PlayStation address, if it is not found by itself
--broadcast <ip>  Where to send the discovery ping (default 255.255.255.255)
--demo            Use a built-in fake console (no PlayStation needed)
--verbose         Log every unhandled packet
```

### Try it without a PlayStation

```sh
node bin/hidden-agenda-bridge.js --demo
```

This starts a fake console on the same computer and feeds it sample content (a hidden agenda, predictions, trust cards, a prompt and a case log entry), so you can check the phone page.

## If it does not work

- **"Looking for the PlayStation…" never goes away.** Check that the computer and the PlayStation are on the same network (not a guest network) and that the firewall allows UDP 8889/8890. Then try `--console <PlayStation IP>`. The IP is shown under Settings → Network → Connection Status.
- **Join spins, then fails.** The game may not be on the join screen, or that seat is taken. Run with `--verbose` and send the log.
- **Port 8890 is taken.** Another copy of the bridge (or an emulator running the app) is using it. Close it.

## How it works

```
phone browser ──WebSocket──▶ bridge (Node) ──UDP 8890/8891+──▶ PlayStation
                               one emulated companion app per phone
```

- `src/protocol.js`: packet format, with every message's fields in wire order.
- `src/bridge.js`: discovery and one emulated app per player (connect, heartbeat, setup, acknowledgements, touch input).
- `src/server.js`, `src/ws.js`: web page and WebSocket server (no dependencies).
- `public/`: the phone page.
- `src/fake-console.js`, `src/demo.js`: stand-in console for tests and `--demo`.
- `docs/protocol.md`: the protocol write-up. `docs/apk-analysis.md` covers the APK.

Run the tests with `npm test`. The WebSocket test needs Node's built-in WebSocket client (Node 22+, or Node 20 with `node --experimental-websocket --test`) and is skipped without it.

## APK provenance

Do **not** commit the APK, `.so` or extracted `.pak` files (all are gitignored).

- **Package:** `com.playstation.hiddenagenda` 1.07 (signed by Supermassive Games)
- **MD5:** `0b2c29a5764c54c38e8ff2b4ac1e9087`, `82,956,722` bytes
- **Source:** a public archive of PlayLink apps

## License

MIT, see [`LICENSE`](LICENSE). *Hidden Agenda* and PlayLink are trademarks of their owners.
