# Signaling protocol (v1)

Transport: one TCP connection, Client → Host, port **8888** (if busy, the Host falls back to an OS-chosen port, shown on screen and advertised over NSD).
Framing: **one JSON object per line**, UTF-8, terminated by `\n`. **Max 64 KiB per line.**

## Discovery (NSD / mDNS)

The Host advertises the service type `_nearcall._tcp` with the name `NearCall <device model>` and its port. The Client browses, then resolves each result to an IPv4 address and port.
**The room code is never advertised**, because anyone on the network can read mDNS.

## Handshake (enforced in Kotlin; nothing reaches JS before it succeeds)

```
Client → {"type":"HELLO","v":1,"roomId":"482913","name":"Pixel 10"}
Host   → {"type":"WELCOME","v":1,"name":"CPH2473"}
   or  → {"type":"REJECT","reason":"BAD_ROOM" | "BUSY" | "VERSION" | "PROTOCOL"}   then close
```

- The Client must send HELLO within **5 s** of connecting, or the Host closes the connection.
- The room code is compared in constant time.
- The Host serves **one peer at a time**; a second Client gets `REJECT BUSY`. Exception: if the current link has been silent for 8 s (PINGs come every 5 s, so it is almost certainly dead), it is dropped and the newcomer may complete the handshake. This lets a Client whose Wi-Fi blinked rejoin before the 15 s read timeout fires. The newcomer still needs the room code.

## Messages after the handshake

| Type | Direction | Handled by | Fields |
|---|---|---|---|
| `PING` | both, every 5 s | Kotlin (`PeerLink`) | none |
| `BYE` | either | Kotlin | none (polite close) |
| `OFFER` / `ANSWER` | caller → callee / callee → caller; after a reconnect the **Client** sends an ICE-restart OFFER | Kotlin → `WebRtcEngine` | `sdp` (must start with `v=0`, ≤ 32 KiB) |
| `ICE` | both | Kotlin → `WebRtcEngine` | `candidate` (≤ 1024 chars), `sdpMid` (≤ 32), `sdpMLineIndex` (0–15) |
| `CALL_REQUEST` | caller → callee | JS | `callId` |
| `CALL_ACCEPT` | callee → caller | JS | `callId` |
| `CALL_REJECT` | callee → caller | JS | `callId`, `reason`: `declined` \| `busy` |
| `CALL_END` | either | JS | `callId` |
| `CALL_RESUME` | either, after a reconnect | JS | `callId`. Reply `CALL_END` if that call is not running |
| `MEDIA` | either | JS | `callId`, `micOn`, `camOn` (shows "muted" / "camera off" on the other phone) |

`callId` must match `^[a-z0-9]{6,32}$`. Messages for a different `callId` than the current call are ignored.

## Call sequence

```
Caller (Client or Host)                Callee
CALL_REQUEST ───────────────────────► rings
                                      [Accept] → create PeerConnection (camera + mic)
             ◄─────────────────────── CALL_ACCEPT
create PeerConnection, createOffer
OFFER ──────────────────────────────► setRemoteDescription, createAnswer
             ◄─────────────────────── ANSWER
ICE ◄──────────────────────────────► ICE        (buffered until the remote description is set)
═════════════ media: UDP host candidates, DTLS-SRTP ═════════════
CALL_END ───────────────────────────► release everything
```

## Timeouts

| What | Value |
|---|---|
| TCP connect | 5 s |
| Handshake (HELLO → WELCOME) | 5 s |
| Heartbeat interval | 5 s |
| Peer declared lost after silence | 15 s |
| Ring (no answer) | 30 s |
| Client auto-reconnect | every 2 s, 30 attempts (about 1 min) |
| Call kept alive while reconnecting | 30 s |
| Host treats a silent link as dead (only when a new Client knocks) | 8 s |

## Validation rules (all input from the network is untrusted)

1. A line longer than 64 KiB → the connection is dropped before the line is buffered in full.
2. A line that is not a JSON object, or has a missing/odd `type` (`^[A-Z][A-Z_]{1,31}$`) → dropped as a protocol violation.
3. Before the handshake, only `HELLO` (Host side) or `WELCOME`/`REJECT` (Client side) are accepted.
4. Control types (`HELLO`, `WELCOME`, `REJECT`, `PING`, `BYE`) after the handshake → connection dropped.
5. JS cannot send control or SDP/ICE types (`sendMessage` rejects them), so a JS bug cannot spoof the protocol.
6. JS validates every call message field by field (`src/call/protocol.ts`); unknown messages are ignored.
7. Nothing received is ever executed or used as a file path. IP input is accepted only as an IPv4 literal (no DNS lookups).
