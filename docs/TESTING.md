# Testing

## 1. Automated unit tests (`npx jest`)

**39 tests, all passing.**
- `__tests__/callMachine.test.ts`: every call transition:
  - caller and callee flows, decline, busy, ring timeout, missed call
  - stale `callId`, hang-up from either side, ICE disconnected → reconnecting → active
  - the 30 s reconnect window: link lost mid-call keeps media, link back → `CALL_RESUME` + ICE restart, timeout ends the call, `CALL_RESUME` for an ended call is answered with `CALL_END`
  - ICE failed before connecting, media failure, and the effects emitted in each case (CALL_END sent or not, media released or not)
- `__tests__/protocol.test.ts`: runtime validation of untrusted call messages:
  - malformed JSON, wrong types, bad or oversized `callId`, unknown message types, reason normalisation

## 2. Protocol fault testing with a test double

`tools/fake-peer.mjs` is a scriptable fake Client (plain Node.js) that can be run from a laptop against a real Host phone, to check the Host's input validation and timeouts (not yet run against the final build):

```powershell
node tools/fake-peer.mjs <hostIp> 8888 <room>            # behave; type /call /accept /reject /end /bye, or raw {json}
node tools/fake-peer.mjs <hostIp> 8888 <room> silent     # stops sending → Host must give up after 15 s
node tools/fake-peer.mjs <hostIp> 8888 000000            # wrong room → REJECT BAD_ROOM
node tools/fake-peer.mjs <hostIp> 8888 <room> garbage    # non-JSON → connection dropped
node tools/fake-peer.mjs <hostIp> 8888 <room> huge       # 70 KB line → dropped at the 64 KB cap
node tools/fake-peer.mjs <hostIp> 8888 <room> nohello    # skip handshake → REJECT PROTOCOL
```

## 3. Devices

| Device | Android | API | Role in tests |
|---|---|---|---|
| Google Pixel 10 | 17 | 37 | Host (exercises the new `ACCESS_LOCAL_NETWORK` permission) |
| OPPO-family device, model CPH2473 | 14 | 34 | Client |

## 4. Verified so far (observed on devices, with logs)

| What | Result |
|---|---|
| TCP Host ↔ Client connection and handshake, Pixel (Host) ↔ CPH2473 (Client) | ✅ connected in 141 ms (client-side measurement) |
| Text messages both ways over the signaling channel (early signaling-only build) | ✅ |
| Android 17 local-network permission dialog shown on the Pixel; not shown on Android 14 | ✅ |
| Server bound to `wlan0` only, while the Pixel also had a mobile-data address on `rmnet1` | ✅ (from logs) |
| Local camera preview, front/back switch, camera released on stop (early camera-only build) | ✅ |
| Two-way video + audio call on the same Wi-Fi (release APK, no laptop) | ✅ reported by the tester; logs show OFFER/ANSWER, remote track, ICE `CONNECTED` ~0.8 s after Accept |
| Call over the Pixel's **hotspot** (OPPO joined to it), after disabling WebRTC's network monitor | ✅ reported by the tester |
| Camera off → on repeatedly: self-view stays correct on both phones | ✅ reported by the tester |
| Call resumes after Wi-Fi off → on during the call (30 s reconnect window + ICE restart) | ✅ reported by the tester |
| Media released after hang-up | ✅ logcat: `call ended, all media released` |

## 5. Assignment scenarios (two physical phones)

Results come from running DEMO_SCRIPT.md on the two devices above with the release APK (no laptop), as recorded in the demo videos linked in the README. ✅ = observed working by the tester.

| # | Scenario | Result | Notes |
|---|---|---|---|
| 1 | Host starts the local server | ✅ | logcat `state=hosting (listening on 192.168.1.35:8888)` |
| 2 | Client discovers and connects to Host | ✅ | NSD list + room code; `state=connected` |
| 3 | Client initiates a video call | ✅ | demo recording |
| 4 | Host accepts and rejects incoming calls | ✅ | Decline shows "Call declined" on the Client; Accept starts the call |
| 5 | Both devices receive live video and audio | ✅ | Wi-Fi and hotspot |
| 6 | Camera switching | ✅ | front ↔ back on both phones |
| 7 | Mic mute / unmute | ✅ | the other phone shows "… is muted" |
| 8 | Camera enable / disable | ✅ | |
| 9 | Either device can terminate the call | ✅ | ended from the Host, then from the Client |
| 10 | Network disconnects during a call | ✅ | "Reconnecting… 30s" shown, call kept |
| 11 | Network reconnects | ✅ | Same call resumed after Wi-Fi came back |
| 12 | App to background and foreground | ✅ | Home for ~10 s with the call notification, call continued |
| 13 | Permissions denied and granted again | ✅ | camera denied → banner → allowed → call works |
| 14 | Resources released after ending the call | ✅ | camera/mic privacy indicator disappears; logcat `call ended, all media released` |
| + | Audio interruption (Module 4.5): timer alarm during a call | ✅ | "Audio paused" while it rang, audio resumed after dismissing |

Useful log filter while testing:

```powershell
adb logcat -s NearCall.Signal NearCall.NSD NearCall.WebRTC NearCall.Service ReactNativeJS AndroidRuntime:E
```
