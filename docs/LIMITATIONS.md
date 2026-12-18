# Known limitations

## Security
- **The signaling channel is not encrypted or authenticated beyond the room code.** Media is DTLS-SRTP encrypted by WebRTC. However, the DTLS fingerprints travel inside the SDP over plain TCP, so an active attacker on the same Wi-Fi could in principle tamper with them (man-in-the-middle).
  - *Next step:* derive a key from the room code (for example with SPAKE2/PAKE), then authenticate the SDP fingerprints, or wrap signaling in TLS-PSK.
- **The 6-digit room code is not rate-limited.** One guess per TCP connection, no lockout.
  - *Next step:* rotate the code after N failed attempts and add a backoff.

## Networking
- **Same subnet only.** There is no STUN/TURN by design, so the two phones must reach each other directly: the same Wi-Fi with no client isolation, or one phone's hotspot. Guest networks with "AP isolation" will block it.
- **IPv4 only** for signaling and discovery.
- **Reconnection:**
  - A call survives a network outage of up to **30 s**: camera, mic and the PeerConnection are kept, the Client redials the Host every 2 s, then the two phones exchange `CALL_RESUME` and the Client performs an **ICE restart**. After 30 s without recovery the call ends on both phones.
  - Resuming depends on both phones getting the same kind of path back (same Wi-Fi or hotspot). The device test results in TESTING.md say what was verified; untested cases should be assumed to end the call.
  - After the call has ended, the Client keeps redialling the Host for about a minute, so the users can start a new call without re-entering the code.
  - If the Host's IP changes (a new DHCP lease), the Client must join again: the auto-reconnect retries the old address.
- **NSD** can be slow or blocked on some routers. Manual IP entry is the fallback.

## Media
- **Speakerphone only.** No earpiece/Bluetooth/wired-headset routing UI.
- **Fixed capture at 1280×720@30.** No adaptive resolution UI; WebRTC still adapts the encoder bitrate.
- **One-to-one calls only.**
- **Audio interruptions pause, they don't hand over.** When a phone call or alarm takes the audio, NearCall silences both directions (video keeps running) and resumes when Android returns the audio focus. It does not detect a cellular call directly (that would need the phone-state permission).
- **Video is drawn into a TextureView** (not a SurfaceView) so the self-view can be rounded and dragged. This costs a little more GPU work and battery than a SurfaceView.

## Platform
- Android only (minSdk 24). There is no iOS implementation.
- During a call, the foreground service keeps camera and mic working in the background. On Android 13+, the notification is hidden if notification permission is denied, but the call still works.
- The release build is unminified (R8 off), to avoid stripping classes that WebRTC's JNI looks up by name. Shrinking would need proper keep rules.

## Testing
- Automated tests cover the pure JS logic (state machine and message validation). The native layer was tested manually and with the `tools/fake-peer.mjs` test double; there are no instrumented Android tests yet.
- Tested on two devices only (see TESTING.md for the exact models and results).
