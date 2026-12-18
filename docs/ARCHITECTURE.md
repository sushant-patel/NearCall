# Architecture

## High-level design

(The diagrams below render on GitHub; PNG copies are in [diagrams/](diagrams/).)

Two identical apps; the user decides which phone is the **Host** (runs the signaling server) and which is the **Client**. Three separate channels connect them:

```mermaid
flowchart LR
  subgraph A["Phone A: Host"]
    direction TB
    UIA["JS: screens, useNearCall,<br/>callMachine"] --> MODA["NearCallModule<br/>(TurboModule)"]
    MODA --> NSDA["Discovery<br/>NSD advertise"]
    MODA --> SIGA["Signaling<br/>TCP server :8888"]
    MODA --> RTCA["WebRtcEngine<br/>camera, mic, PeerConnection"]
    RTCA --> VIEWA["NearCallVideoView<br/>draws video"]
  end
  subgraph NET["Same Wi-Fi or hotspot"]
    direction TB
    MDNS(["1. mDNS discovery<br/>_nearcall._tcp"])
    TCP(["2. TCP signaling<br/>handshake, call control,<br/>OFFER, ANSWER, ICE"])
    UDP(["3. UDP media<br/>audio + video, DTLS-SRTP"])
  end
  subgraph B["Phone B: Client"]
    direction TB
    UIB["JS: screens, useNearCall,<br/>callMachine"] --> MODB["NearCallModule<br/>(TurboModule)"]
    MODB --> NSDB["Discovery<br/>NSD browse"]
    MODB --> SIGB["Signaling<br/>TCP client"]
    MODB --> RTCB["WebRtcEngine<br/>camera, mic, PeerConnection"]
    RTCB --> VIEWB["NearCallVideoView<br/>draws video"]
  end
  NSDA -.- MDNS -.- NSDB
  SIGA === TCP === SIGB
  RTCA === UDP === RTCB
```

1. **Discovery (mDNS)**: the Host announces itself on the Wi-Fi so the Client can list it. It tells *where* the Host is, never the room code.
2. **Signaling (TCP, Host is the server)**: handshake with the room code, call control (`CALL_*`, `MEDIA`), and WebRTC negotiation (`OFFER`, `ANSWER`, `ICE`). Small JSON messages only.
3. **Media (UDP, peer to peer)**: WebRTC sends encrypted audio and video directly between the phones' LAN addresses. No STUN, TURN or server.

JavaScript decides *what* should happen (call, accept, mute, end); Kotlin does the work (sockets, camera, codecs). Video frames never enter JavaScript.

## How a call works

```mermaid
sequenceDiagram
  autonumber
  participant BU as Phone B: JS
  participant BN as Phone B: Kotlin
  participant AN as Phone A: Kotlin
  participant AU as Phone A: JS
  AU->>AN: startHost()
  AN->>AN: bind TCP 8888 on Wi-Fi, room code, NSD advertise
  BN->>AN: NSD browse finds the Host
  BU->>BN: connectToHost(ip, port, roomCode)
  BN->>AN: HELLO with roomId
  AN-->>BN: WELCOME (or REJECT: wrong code, busy)
  BU->>AU: CALL_REQUEST with callId
  Note over AU: rings, user taps Accept
  AU->>AN: startCall(callee): camera, mic, PeerConnection
  AU->>BU: CALL_ACCEPT
  BU->>BN: startCall(caller)
  BN->>AN: OFFER (SDP)
  AN-->>BN: ANSWER (SDP)
  BN-)AN: ICE candidates, both directions
  Note over BN,AN: ICE connected, audio and video flow directly over UDP
  BU->>AU: MEDIA micOn / camOn (shows "muted", "camera off")
  BU->>AU: CALL_END
  Note over BN,AN: both phones release camera, mic and PeerConnection
```

JS-to-JS messages (`CALL_*`, `MEDIA`) also travel over the TCP link; the diagram draws them directly for readability. `OFFER`/`ANSWER`/`ICE` stay in Kotlin.

## Layers

```
┌──────────────────────────── JavaScript (React Native, TypeScript) ────────────────────────────┐
│  screens/*  ◄── useNearCall (hook) ◄── callMachine.reduce(state, event) → {state, effects}   │
│                    │  intents: startHost, connectToHost, startCall, setMicEnabled, ...        │
│                    ▼  events:  onSignaling, onCallEvent, onDiscovery                          │
├──────────────────── NearCallModule (TurboModule, Codegen-typed, JSI) ─────────────────────────┤
│  Signaling ── PeerLink ── Wire           Discovery (NSD)          WebRtcEngine     CallService │
│  TCP server/client, handshake,           advertise / browse       camera, mic,     foreground  │
│  heartbeat, validation                   _nearcall._tcp           PeerConnection   service     │
│        │  OFFER / ANSWER / ICE  ──────────────────────────────────►  (Kotlin → Kotlin)          │
├──────────────────────────── NearCallVideoView (Fabric native component) ──────────────────────┤
│  TextureView + EglRenderer: draws local/remote VideoTracks on the GPU. Frames never enter JS. │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Division of responsibility**

| Concern | Lives in | Why |
|---|---|---|
| UI, call flow decisions (ring, accept, reject, end) | JS: `callMachine` + `useNearCall` | Pure, unit-testable, easy to reason about |
| Sockets, framing, handshake, heartbeat, input validation | Kotlin: `net/` | Blocking I/O on dedicated threads; unauthenticated peers never reach JS |
| SDP/ICE negotiation | Kotlin: `WebRtcEngine`, routed directly by `Signaling` | SDP never needs to visit JS; less bridge traffic; fewer races |
| Video frames | Native only (camera → encoder → UDP; UDP → decoder → GPU view) | 720p30 raw is ~330 Mbit/s: it can't cross the JS bridge |

## Threads (Kotlin)

Every native component uses **thread confinement**: its mutable state is touched by exactly one thread, and other threads post work to it. There are no locks.

| Thread | Owns / does |
|---|---|
| `nearcall-signaling` | All `Signaling` state (role, server, link, handshake) |
| `nearcall-accept` | Blocks in `ServerSocket.accept()` (Host) |
| `nearcall-connect` | Blocks in `Socket.connect()` (Client, 5 s timeout) |
| `nearcall-net-read` | Blocks in `read()` for one connection; validates each line |
| `nearcall-net-write` | Serialises writes for one connection, plus a PING every 5 s |
| `nearcall-webrtc` | All `WebRtcEngine` state (tracks, PeerConnection, pending ICE) |
| main | `Discovery` (NSD) state |

## Call lifecycle

The call flow is one pure function, `callMachine.reduce(state, event)`, unit-tested in `__tests__/callMachine.test.ts`.

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> outgoing: LOCAL_CALL (I dial)
  idle --> incoming: CALL_REQUEST (they dial)
  incoming --> connecting: LOCAL_ACCEPT
  incoming --> idle: LOCAL_REJECT
  outgoing --> connecting: CALL_ACCEPT
  connecting --> active: ICE connected
  active --> reconnecting: ICE lost or link lost
  reconnecting --> active: ICE connected again
  reconnecting --> ended: 30 s without recovery
  outgoing --> ended: declined, busy, no answer in 30 s
  connecting --> ended: ICE failed, camera error
  active --> ended: hang-up or CALL_END
  ended --> idle: after 2.5 s
```

**Resuming a call after a network drop** (the `reconnecting` phase):

```mermaid
sequenceDiagram
  participant B as Client
  participant A as Host
  Note over B,A: call active, then the Client's Wi-Fi drops
  B->>B: link error: reconnecting, 30 s countdown, media kept
  A->>A: link silent: reconnecting, 30 s countdown
  loop every 2 s until the network is back
    B->>A: TCP connect + HELLO with roomId
  end
  A-->>B: WELCOME (the old, silent link is replaced)
  B->>A: CALL_RESUME with callId
  A->>B: CALL_RESUME with callId
  B->>A: OFFER with new ICE credentials (ICE restart)
  A-->>B: ANSWER
  B-)A: fresh ICE candidates, both directions
  Note over B,A: ICE connected: the same call continues. No recovery in 30 s: the call ends on both phones
```

1. The media (camera, mic, PeerConnection) is kept; a 30 s timer starts on both phones and the screen counts down.
2. The Client redials the Host every 2 s with the same room code. If the Host has not noticed the drop yet (it only hears silence), it treats a link that has been silent for 8 s as dead and lets the new connection in instead of answering `BUSY`.
3. When the link is back, both phones send `CALL_RESUME {callId}`. A phone where that call is already over replies `CALL_END`, so the other one stops waiting.
4. The Client runs an **ICE restart** (new ICE credentials, a new OFFER/ANSWER over the new link): both phones gather fresh host candidates on the network they now have. Only the Client does this, so the phones never send competing offers.
5. ICE `connected` → back to `active`. If the 30 s run out first, the call ends on both phones and every resource is released.

- **The callee creates its PeerConnection *before* sending `CALL_ACCEPT`**, so the caller's OFFER always finds one.
- **Early ICE candidates** that arrive before the remote description is applied are buffered (max 64), then added.
- **Stale messages** are ignored: every call message carries a `callId`.

## Resource management

`WebRtcEngine.endCallInternal()` is idempotent and releases everything in a fixed order: remote sinks → PeerConnection (closes UDP ports, encoder and decoder) → audio track/source → camera (**stop the producer first**, then track → source → capturer → GPU texture helper) → restore the audio mode → stop the foreground service.

The same teardown runs on every exit path:
- local hang-up
- remote `CALL_END`
- ICE failure
- signaling loss
- JS reload (`NearCallModule.invalidate()`)
- the user swiping the app away during a call (`CallService.onTaskRemoved`)

## Lifecycle: background / foreground

Since Android 11, camera and microphone are *while-in-use* permissions. During a call, `CallService` runs as a **foreground service of type `camera|microphone`** with an "ongoing call" notification. That keeps capture legal and the process alive when the user leaves the app. It starts with the call and stops when the call ends.

## Audio interruptions

`CallAudio.kt` owns the phone's audio during a call: communication mode, loudspeaker routing and **audio focus** (`AudioFocusRequest`, usage `VOICE_COMMUNICATION`).
- When another app takes the audio (an incoming phone call, an alarm, a voice assistant), Android reports focus loss. The engine then disables the local mic track and the remote audio track: the other phone hears silence and we play nothing. The video and the connection stay up. JS receives `audio: interrupted` and shows "Audio paused".
- When focus comes back, the speaker routing is re-applied (a phone call may have changed it), both tracks are re-enabled (the mic only if the user had not muted it), and JS receives `audio: resumed`.
- Focus is abandoned and the audio mode restored when the call ends.

## Connection handling

| Failure | Detected by | Result |
|---|---|---|
| Peer app killed | TCP FIN/RST: immediate | Call ends ("Connection lost"); Host keeps listening |
| Brief media hiccup | ICE `disconnected` | "Reconnecting… 30s" countdown; ICE recovers on its own when packets flow again |
| Wi-Fi drops mid-call | TCP error on the Client (immediate); silence on the Host (8–15 s); ICE `disconnected`/`failed` | Call kept for up to 30 s: Client redials, `CALL_RESUME`, ICE restart → call continues. Otherwise the call ends on both phones |
| Wi-Fi gone for good | 30 s window expires | Call ends; the Client keeps redialling the Host (every 2 s, ~1 min) so a new call can start without re-entering the code |
| Wrong room code / Host busy / protocol mismatch | Handshake `REJECT` | Clear message on the Client; Host unaffected |
| Malformed / oversized / unexpected messages | `Wire` + per-message validation | Offending connection dropped; app keeps running |

## Key decisions

| Decision | Alternatives considered | Reason |
|---|---|---|
| Raw TCP + newline-delimited JSON | WebSocket server on the phone | No extra server library; full control over framing, size limits and timeouts; trivial to test with `nc` or Node |
| Jitsi WebRTC 155 AAR | Stream WebRTC 1.3.x, building libwebrtc | Current (Oct 2026), zero transitive dependencies, 16 KB page aligned; Stream's last release was Sep 2025 |
| SDP/ICE handled natively | Route through JS | Fewer bridge hops, less JS-thread latency, no frames or SDP parsing in JS |
| Pure reducer for call flow | Logic inside components | Deterministic and unit-tested without a device |
| `targetSdk 37` + `ACCESS_LOCAL_NETWORK` runtime permission | Target 36 to avoid the new permission | Current target; the permission is requested only on API 37+ |
| Bind the server to the Wi-Fi/hotspot address only | `0.0.0.0` | Not exposed on mobile data or VPN interfaces (verified: the Pixel also had a carrier IP on `rmnet1`) |
