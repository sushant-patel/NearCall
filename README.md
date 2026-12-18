# NearCall

Offline peer-to-peer video calling between two Android phones on the same Wi-Fi network (or one phone's hotspot).
No internet, no cloud, no STUN/TURN, no external server: one phone **hosts** a tiny signaling server, the other **joins** it, and audio/video then flow directly between the phones over WebRTC.

- **UI:** React Native 0.89 (New Architecture) + TypeScript
- **Native:** Kotlin TurboModule + Fabric native view (Codegen)
- **Media:** WebRTC (`org.jitsi:webrtc:155.0.1`), VP8/H.264 + Opus, DTLS-SRTP encrypted
- **Signaling:** raw TCP, newline-delimited JSON, served by the Host phone
- **Discovery:** Android NSD (mDNS / DNS-SD), with manual IP entry as a fallback

## Demo

- [Live demo: both phones filmed during a call](https://drive.google.com/file/d/1AVv7fgvo0J76SHeDiAX4RibPiL0n_j8o/view?usp=sharing)
- [Screen recordings of both phones, side by side](https://drive.google.com/file/d/1hG_4s8iNCRHBaB_te1w1YYCXOXbvDkbk/view?usp=sharing)

## How it works (one minute)

```
 Phone A (Host)                                         Phone B (Client)
 ┌───────────────────────┐   1. NSD: "_nearcall._tcp"   ┌───────────────────────┐
 │ TCP server :8888      │ ◄──────── discovery ──────── │ finds A, user types   │
 │ room code 482913      │ ◄── 2. TCP + HELLO(room) ─── │ the 6-digit room code │
 │                       │ ─── WELCOME ───────────────► │                       │
 │                       │ ◄── 3. CALL_REQUEST ──────── │ taps "Start call"     │
 │ rings: Accept/Decline │ ─── CALL_ACCEPT ───────────► │                       │
 │                       │ ◄═ 4. OFFER / ANSWER / ICE ═►│  (over the same TCP)  │
 └───────────────────────┘                              └───────────────────────┘
            ▲════════════ 5. audio + video: direct UDP, DTLS-SRTP ═══════════▲
```

The full high-level design, call sequence and state machine (drawn as diagrams) are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start

1. Install the APK on both phones: `adb install NearCall-release.apk`. Both phones must be on the **same Wi-Fi**; alternatively, one phone can run a hotspot that the other joins.
2. **Phone A:** **Host a call**, then allow *devices on your local network* (Android 17+). It shows a room code.
3. **Phone B:** **Join a call**, pick Phone A from the list (or enter its IP), enter the room code, then **Join**.
4. Either phone: **Start video call**. The other phone rings: **Accept**.
5. During the call: Mute, Camera off/on, Flip camera, End call.

Building from source: see [docs/SETUP.md](docs/SETUP.md).

## Assignment deliverables

| # | Deliverable | Where |
|---|---|---|
| 1 | React Native source code | `App.tsx`, `src/` |
| 2 | Native Android Kotlin implementation | `android/app/src/main/java/com/nearcall/` |
| 3 | README with setup instructions | this file, [docs/SETUP.md](docs/SETUP.md) |
| 4 | Architecture and signaling flow diagram | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (diagrams; PNGs in [docs/diagrams/](docs/diagrams/)), [docs/SIGNALING.md](docs/SIGNALING.md) |
| 5 | List of dependencies | [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) |
| 6 | APK for testing | the GitHub Release of this repository: `NearCall-release.apk` |
| 7 | Screen recording of a two-device call | [Live demo (both phones filmed)](https://drive.google.com/file/d/1AVv7fgvo0J76SHeDiAX4RibPiL0n_j8o/view?usp=sharing) · [Screen recordings of both phones, side by side](https://drive.google.com/file/d/1hG_4s8iNCRHBaB_te1w1YYCXOXbvDkbk/view?usp=sharing) |
| 8 | Connection handling and lifecycle management | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): Connection handling, Resource management, Lifecycle, Audio interruptions |
| 9 | Known limitations and unresolved issues | [docs/LIMITATIONS.md](docs/LIMITATIONS.md) |
| + | Test results on two physical phones | [docs/TESTING.md](docs/TESTING.md) |

## Documentation

| Doc | What's inside |
|---|---|
| [CODE_TOUR.md](docs/CODE_TOUR.md) | Start here to read the code: file map, reading order, one call traced through every layer |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Layers, threads, lifecycle and resource management, key decisions |
| [SIGNALING.md](docs/SIGNALING.md) | Wire format, handshake, call messages, timeouts, validation rules |
| [TESTING.md](docs/TESTING.md) | Unit tests, protocol fault tests, two-device scenario results |
| [LIMITATIONS.md](docs/LIMITATIONS.md) | Known limitations and what I would do next |
| [SETUP.md](docs/SETUP.md) | Toolchain, build, install, release signing |
| [DEPENDENCIES.md](docs/DEPENDENCIES.md) | Every dependency and why |
| [DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) | How to record the demo, and the scene order covering all 14 scenarios |

## Project layout

```
App.tsx                         screen router (derived from call state + role)
src/call/callMachine.ts         pure call state machine (unit-tested)
src/call/protocol.ts            call message types + runtime validation (unit-tested)
src/call/useNearCall.ts         hook: native events → state, effects → native calls
src/screens/                    Home, Host, Join, Connected, Incoming call, Call
src/ui/                         reusable UI: kit (buttons, avatar…), theme (colours), DraggablePip, timers
src/permissions.ts              runtime permission requests
src/specs/                      Codegen specs: TurboModule + native video view
android/app/src/main/java/com/nearcall/
  bridge/                       NearCallModule (TurboModule), NearCallPackage
  net/                          Signaling (TCP), PeerLink (one connection), Wire (framing), Discovery (NSD), LanAddress
  webrtc/                       WebRtcEngine (camera, mic, PeerConnection), CallAudio (speaker, audio focus),
                                NearCallVideoView(+Manager) (draws video)
  call/                         CallService (foreground service during calls)
tools/fake-peer.mjs             test double: a scriptable fake Client for protocol fault testing
__tests__/                      Jest unit tests
```
