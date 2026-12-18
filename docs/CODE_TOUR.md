# Code tour

A guided route through the source: what each file does, which order to read them in, and how one call travels through the code.

## The big picture

```
┌──────────────────────── JavaScript (React Native, TypeScript) ────────────────────────┐
│ screens/*            what you see; read state, call actions                           │
│ call/useNearCall.ts  the ONE place app state lives; turns native events into          │
│                      state-machine events and state-machine effects into native calls │
│ call/callMachine.ts  pure call logic: (state, event) → (new state, effects)           │
│ call/protocol.ts     call messages between phones + validation                        │
└───────────────────────────────▲─────────────────────────┬─────────────────────────────┘
          events (onSignaling,  │                         │ methods (startHost, startCall, …)
          onCallEvent, …)       │   specs/NativeNearCall.ts = the typed contract
┌───────────────────────────────┴─────────────────────────▼─────────────────────────────┐
│ bridge/NearCallModule.kt   thin adapter: JS method → Kotlin object, Kotlin event → JS │
├──────────────────────── Kotlin (native Android) ──────────────────────────────────────┤
│ net/Signaling.kt   TCP server (Host) / client, handshake, routing    net/Discovery.kt │
│ net/PeerLink.kt    one connection: read thread, write queue, PING    (NSD find/adv.)  │
│ net/Wire.kt        framing: one JSON per line, 64 KiB max                             │
│ webrtc/WebRtcEngine.kt  camera, mic, PeerConnection, SDP/ICE         call/CallService │
│ webrtc/CallAudio.kt     speaker, call audio mode, audio focus        (keeps call alive│
│ webrtc/NearCallVideoView.kt  draws video frames (TextureView)         in background) │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

Two rules make the code predictable:
1. **Video never touches JavaScript.** Frames go camera → WebRTC → `NearCallVideoView`, all native. JS only places the view on screen.
2. **Each Kotlin object owns one thread.** `Signaling`, `WebRtcEngine` and `Discovery` each do all their work on a single thread of their own, so their fields never need locks.

## Reading order

| # | File | Read it for |
|---|---|---|
| 1 | `App.tsx` | Which screen shows: call phase first, then role (host/client), else home |
| 2 | `src/call/callMachine.ts` | The heart of the call flow. The diagram at the top is the whole story. Then read `__tests__/callMachine.test.ts`: each test is one scenario |
| 3 | `src/call/protocol.ts` | The JSON messages the two phones exchange, and how untrusted input is checked |
| 4 | `src/call/useNearCall.ts` | How everything is wired: five numbered sections (state, effects, subscriptions, timers, actions) |
| 5 | `src/specs/NativeNearCall.ts` | Every native method and event JS can use, grouped: connection, discovery, call |
| 6 | `src/screens/*` | The UI. `HomeScreen` → `HostScreen` / `JoinScreen` → `ConnectedView` → `IncomingCallScreen` / `CallScreen` |
| 7 | `android/.../bridge/NearCallModule.kt` | Shows each JS method mapping to one Kotlin call |
| 8 | `android/.../net/Wire.kt` → `PeerLink.kt` → `Signaling.kt` | The network, bottom-up: bytes → one connection → server/client + handshake |
| 9 | `android/.../net/Discovery.kt` | How the Join screen finds Hosts |
| 10 | `android/.../webrtc/WebRtcEngine.kt` | The media engine. Sections: camera controls, the call, sinks, setup/teardown |
| 11 | `android/.../webrtc/CallAudio.kt`, `call/CallService.kt` | Audio routing and interruptions; the foreground service that keeps a call alive in the background |
| 12 | `android/.../webrtc/NearCallVideoView.kt` | How a frame reaches the screen |

`src/ui/` holds reusable UI pieces (`kit.tsx`), colours (`theme.ts`), the draggable self-view (`DraggablePip.tsx`) and clock hooks (`timers.ts`). `src/permissions.ts` wraps Android's permission dialogs.

## Follow one call through the code

**1. Host starts**: `HomeScreen` "Host a call" → `useNearCall.startHosting` (asks for the local-network permission) → `NearCall.startHost()` → `NearCallModule.startHost` → `Signaling.startHostImpl` binds a TCP server to the Wi-Fi address and creates the 6-digit room code; `Discovery.advertise` announces it on the network.

**2. Client finds it and joins**: `JoinScreen` → `startJoining` → `Discovery.startDiscovery` emits `found` events → the user picks the Host, types the code → `join()` → `Signaling.connectImpl` → the socket connects → `HELLO {roomId}`. On the Host, `Signaling.onIncoming` → `handshake()` compares the code in constant time → `WELCOME`. Both phones emit state `connected`; the screens switch to `ConnectedView`.

**3. Client calls**: "Start video call" → `useNearCall.startCall` (camera + mic permission) → `dispatch(LOCAL_CALL)` → `callMachine.reduce` returns `outgoing` + effect *send CALL_REQUEST* → `runEffect` → `NearCall.sendMessage` → over TCP → on the Host, `Signaling.onLinkMessage` forwards it to JS → `parseMessage` validates it → `REMOTE` event → phase `incoming` → `IncomingCallScreen` rings.

**4. Host accepts**: `accept()` → `LOCAL_ACCEPT` → effect `startCallee` → `NearCall.startCall(false)` → `WebRtcEngine.startCall` opens camera and mic, creates the PeerConnection, starts `CallAudio` and `CallService` → only **then** JS sends `CALL_ACCEPT` (so the coming OFFER always finds a PeerConnection).

**5. WebRTC negotiation (all in Kotlin)**: the caller gets `CALL_ACCEPT` → effect `startCaller` → `WebRtcEngine.startCall(true)` → `createAndSend(offer)` → `OFFER` travels over the same TCP link but `Signaling` routes it straight to `WebRtcEngine.onSignal`, never to JS → the Host answers → both sides trade `ICE` candidates (their own LAN addresses; no STUN/TURN) → ICE `connected` → `onCallEvent('ice','connected')` → JS phase `active`.

**6. Video appears**: `pcObserver.onTrack` stores the remote video track → `NearCallVideoView` (mounted by `CallScreen`) is attached as its sink → frames are drawn by `EglRenderer` into the TextureView.

**7. In the call**: Mute → `setMicEnabled(false)` disables the audio track and sends `MEDIA {micOn:false}` so the other phone shows "muted". Camera off → `setCameraEnabled(false)` stops the camera hardware. Flip → `switchCamera`.

**8. Network drops**: the link closes or ICE fails → phase `reconnecting` (media kept, 30 s countdown) → the Client redials every 2 s → link back → `LINK_BACK` → both send `CALL_RESUME`, the Client calls `restartIce()` → ICE `connected` → `active` again. If 30 s pass first: `RESUME_TIMEOUT` → the call ends.

**9. Hang up**: End → `LOCAL_HANGUP` → effects *send CALL_END* + `endMedia` → `WebRtcEngine.endCallInternal` releases everything in a fixed order (see ARCHITECTURE.md, Resource management). The other phone receives `CALL_END` and does the same.

## Where to look when…

| You want to… | Look at |
|---|---|
| change a timeout | `useNearCall.ts` (ring, reconnect window, redial) and `PeerLink.kt` / `Signaling.kt` (heartbeat, handshake) |
| add a call message | `protocol.ts` (type + `parseMessage`), `callMachine.ts` (what it does), add a test |
| add a native method | `NativeNearCall.ts` (spec) → rebuild (Codegen) → implement it in `NearCallModule.kt` |
| change colours or spacing | `src/ui/theme.ts` |
| debug on a phone | `adb logcat -s NearCall.Signal NearCall.WebRTC NearCall.Audio NearCall.NSD ReactNativeJS` |
