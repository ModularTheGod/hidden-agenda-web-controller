# Hidden Agenda companion protocol

Worked out from `libUE4.so` in `com.playstation.hiddenagenda` 1.07 (UE 4.19, symbols present). The phone app and the console share the same `FSocketCommon` code, so both sides of each message were read: the `FOutboundPacket::Pack*` calls in the sender and the `FInboundPacket::Unpack*` calls in the receiver.

This has **not been checked against a real console yet**. Field order and types come straight from the code. Field *names* marked *guess* come from the client getters that read them and may be wrong.

It is not UE4 replication, Google Nearby or PlayLink SDK traffic. It is a small custom protocol over plain UDP, with no encryption or login.

## Ports

| Port | Who listens | Used for |
|---|---|---|
| 8889 | phone | Console presence broadcasts and replies to PING |
| 8890 | console | CONNECT and PING from phones |
| 8890 | phone | Everything the console sends to that phone (handshake, game data) |
| 8891 + slot | console | One socket per seat (slots 0–5). The phone sends all game traffic here after the handshake |
| 8900 | console | Broadcast listener, not needed by the bridge |

The console sends each seat's traffic from that seat's own socket (8891 + slot) to `<phone ip>:8890`. The handshake is the only exception: it comes from the 8890 socket. Seats are matched by connection ID, not by IP, so several emulated phones can share one machine and one port 8890. The bridge tells them apart by the console's source port.

## Framing

Everything is little-endian.

```
u32  type + 1000      (Initialise adds 1000, Validate subtracts it)
u32  total length     (header included; the datagram is dropped if this does not match)
...  fields
```

| Type | Size | Notes |
|---|---|---|
| Int32 / Uint32 | 4 | |
| Uint8 | 1 | Also used for bools |
| FixedPoint | 4 | int32 = value × 4096 (`fcvtzs #12`) |
| LinearColor | 16 | 4 × int32 RGBA, each × 1024 |
| String | 4 + n | u32 byte length, then UTF-8 bytes with no terminator |

Lists are written as a count field followed by the items. There is no padding.

## Connecting

1. The console broadcasts **BROADCAST (0)** to port 8889 about once a second. The phone can also send **PING (9)** to `console:8890`, and the console answers with the same BROADCAST packet.
2. The phone checks `version == 1012`, shows the six seats and sends **CONNECT (2)** to `console:8890`.
3. The console looks for a seat holding that connection ID. If there is none, it uses the requested seat when that seat is free. It then replies **HANDSHAKE (3)** to `phone:8890`, giving the seat number, the seat port (8891 + slot) and the seat colour.
4. From then on the phone sends to the seat port:
   - **HEARTBEAT (1)** every second.
   - **INITIAL_DATA (1008)** every second until **INITIAL_SETUP (1009)** comes back.
5. Each side drops the other after about 5 seconds of silence. Sending CONNECT again with the same connection ID gets the same seat back.
6. To leave, the phone sends **QUIT_REQUEST (1012)** and the console answers **QUIT_RESPONSE (1013)**.

## Messages

Direction: P = phone → console, C = console → phone.

| Type | Name | Dir | Fields |
|---|---|---|---|
| 0 | BROADCAST | C | u32 version (1012), str server name, str *(second name, unknown)*, u8 slot count (6), slot count × { color, u8 available, str player name, str connection ID }, u8 *(accepting, guess)* |
| 1 | HEARTBEAT | both | — |
| 2 | CONNECT | P | 4 × u32 machine ID, str player name, u8 requested slot, str connection ID |
| 3 | HANDSHAKE | C | i32 slot, u32 seat port, color |
| 4 | DIAGNOSTIC | both | i32 id, fixed value, fixed time |
| 5 | NETWORK_TRANSITION | C | — (loading screen) |
| 6 | GENERIC_SYNC | both | str key. The console asks and the phone shows a prompt. When the player taps it, the phone echoes the key back |
| 7 | SERVER_WAIT_REQUEST | P | str key, i32 index |
| 8 | SERVER_WAIT_RESPONSE | C | str key, i32 index |
| 9 | PING | P | — |
| 1000 | MOVEMENT | P | fixed time, u32 touching, fixed x, fixed y, fixed x / screen width, fixed y / screen height, i32 finger (−1 = none) |
| 1001 | GESTURE | P | Handled by the console, but the 1.07 app's sender is an empty function |
| 1002 | TAKEOVER_REQUEST | P | — |
| 1003 | PLAYER_STATUS | C | i32 count, count × i32 score, u32 takeover credits, fixed takeover progress, u8 show interaction icon, str interaction hint, u8 can use takeover, u8 has taken over, u8 objective status, u8 hidden agenda status, u8 pause status, str hint title, str hint text, u8 hint icon, u8 show score, u8 show pause button *(names after the takeover fields are guesses)* |
| 1004 | HIDDEN_AGENDA | C | u32 agenda ID, str hint, u8 has agenda, i32 value, u8 icon, str title |
| 1005 | HIDDEN_AGENDA_ACK | P | u32 agenda ID |
| 1006 | PREDICTIONS | C | u32 count, count × { u32 id, str, str, str, i32, u8 }, i32 last prediction UID |
| 1007 | PREDICTION_ACK | P | u32 chosen ID (0xFFFFFFFF = none) |
| 1008 | INITIAL_DATA | P | u32 player icon, str player name |
| 1009 | INITIAL_SETUP | C | u8, str, u32 agenda ID, str agenda title, i32, str, str, str, i32, i32, str, str, u8 has agenda, u32 takeover credits, str, str, u8, u8, str |
| 1010 | PAUSE_REQUEST | P | u8 |
| 1011 | PAUSE_RESPONSE | C | u8 |
| 1012 | QUIT_REQUEST | P | i32 |
| 1013 | QUIT_RESPONSE | C | i32 |
| 1014 | ROLES | C | i32 sync ID, u32 count, count × { u32 id, str title, str description } |
| 1015 | ROLE_ACK | P | u32 chosen ID |
| 1016 | TRUST_CARDS | C | i32 sync ID, u32 count, count × { u32 id, str name, color } |
| 1017 | TRUST_ACK | P | u32 chosen ID |
| 1018 / 1020 / 1022 | LOGBOOK | C | u32 ack ID, i32 category, u8 count, count × { u32 id, u8 new, str title, str subtitle, i32 picture, i32 n, n × str paragraph } |
| 1019 / 1021 / 1023 | LOGBOOK_ACK | P | u32 ack ID |
| 1024 | REFRESH_LANGUAGE | C | str language, str synopsis |
| 1025 | LANGUAGE_ACK | P | str language |
| 1026 | CLEAR_LOGBOOK | C | — |
| 1027 | CLEAR_LOGBOOK_ACK | P | — |
| 2000 | GAME_ID | C | str |
| 2001 | GAME_ENDED | C | — |

### Touch input

The app sends MOVEMENT every frame. It carries the **absolute** finger position, and the console works out the cursor motion itself. The x and y values are pixels × DPI scale × 2, where the DPI scale comes from `UIScaleRule=ShortestSide` (1.0 at 1080 px). The app is portrait only. When no finger is down, the app keeps sending the last position with `touching = 0` and `finger = −1`. The console ignores packets whose time is not newer than the last one it accepted.

### Choices

For predictions, roles and trust cards, the app stores the pick and then sends the matching ACK with the chosen ID. An empty list is acknowledged straight away with 0xFFFFFFFF.

## Still unknown (needs a console)

- Whether the console rejects connection IDs or machine IDs that do not look like the real app's (the bridge sends 32 hex characters and a hash-derived machine ID).
- What the console does when the requested seat is taken. The fake console ignores the request, and the bridge gives up after 15 tries.
- The meaning of the unnamed INITIAL_SETUP and PLAYER_STATUS fields, and the second BROADCAST string.
- When the app sends SERVER_WAIT_REQUEST. The bridge never sends it.
- Whether the console needs a steady MOVEMENT stream while nobody is touching. The bridge sends about 30 per second only while a finger is down, then a few release packets.
