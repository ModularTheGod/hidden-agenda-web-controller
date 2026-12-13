# APK Inspection Notes (`com.playstation.hiddenagenda` v1.07)

## File & Checksum

| Field | Value |
| --- | --- |
| Filename | `Hidden Agenda_1.07.apk` |
| Package | `com.playstation.hiddenagenda` |
| Version | `1.07` |
| Signer | Supermassive Games |
| Size | `82,956,722` bytes (~79 MB) |
| MD5 | `0b2c29a5764c54c38e8ff2b4ac1e9087` |
| Source | Internet Archive `play-link-apps-archive` (`PlayLink apps archive.zip`) |

## Archive Layout

- `AndroidManifest.xml` (`10,408` bytes)
- `classes.dex` (`1,737,024` bytes)
- `assets/main.obb.png` (`55,126,037` bytes) — ZIP archive disguised with a `.png` extension (standard UE4 Android packaging). Unzips to:
  - `SMG014Client/Content/Paks/SMG014Client-Android_ETC1.pak` (`55,125,193` bytes)
- `lib/arm64-v8a/`:
  - `libUE4.so` (`92,919,552` bytes)
  - `libgnustl_shared.so` (`1,505,872` bytes)
- Note: **arm64-v8a only** — no `armeabi-v7a` or `x86`/`x86_64` native libraries. An emulator must support ARM64 translation or run on ARM64 hardware (e.g. Apple Silicon Mac).

## Engine & Networking Findings

- **Engine:** Unreal Engine `4.19.2`, internal project name `SMG014Client`.
- **Android permissions:** Requests internet access, Wi-Fi state, and Wi-Fi multicast (`CHANGE_WIFI_MULTICAST_STATE`).
- **Discovery & transport clues:**
  - Contains Google Play Games Nearby Connections discovery symbols and UE4 `IpNetDriver`.
  - No WebSocket implementation or hardcoded game port surfaced in the initial string pass.
  - SSDP / UPnP strings present in the binary are tied to router port mapping ("XPlay"), not PlayLink console discovery.

## Answers from disassembly

The real network path is the custom `FSocketCommon` / `FSocketClient` / `FSocketListener` / `ASocketConnection` code (around `0x3f38900`–`0x3f53000` in `libUE4.so`). The Nearby, `IpNetDriver` and SSDP code is unused for console play. Full details are in [`protocol.md`](protocol.md).

1. **Discovery:** both directions are used. The console broadcasts a presence packet to UDP 8889, and the app can also send a PING to `console:8890`, which gets the same packet back.
2. **Transport:** a custom binary protocol over plain UDP: a `type + 1000` and length header, then little-endian fields. It is not UE4 replication.
3. **Encryption / auth:** none. The only check is the version number (1012) in the presence packet.
4. **Multiple players from one host:** should work. The console matches seats by the connection ID string in CONNECT, and it sends each seat's traffic from its own port (8891 + slot), so one bridge can tell the players apart. This still needs confirming on a console.

### Tools used

The `.pak` was unpacked with a small UE 4.19 pak reader. `libUE4.so` was disassembled with capstone, guided by the symbol table. The pack/unpack call order of every `Send*` / `Process*` function gave the field lists, and jump tables in `FSocketListener::UpdateClientConnection` and `ASocketConnection::CheckServerMessages` gave the message dispatch.
