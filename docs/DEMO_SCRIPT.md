# Demo script (two phones, release APK, no laptop)

Phone **A** = Host (Pixel 10, Android 17), phone **B** = Client (CPH2473, Android 14). Both run the release APK and are on the same Wi-Fi.

## How to record

Use **both** methods if you can; method 1 is the minimum.

1. **Screen recording on each phone** (built-in): pull down Quick Settings → *Screen record* → choose **"Microphone"** as the audio source → Start, on both phones, before scene 1.
   - Android does not let other apps capture *call* audio, so "device audio" may come out silent. With "Microphone", the recorder hears the speakerphone, so both voices end up in the recording.
   - Optional: turn on "Show touches" so viewers see the taps.
2. **A third camera** (a laptop webcam or another phone) filming both phones side by side. It proves that two real devices are talking, and it captures the sound in the room. No editing needed.

Tips:
- Mobile data **off** on both phones, and say so on camera: everything runs on the local Wi-Fi.
- Keep each scene short; the whole run takes about 6 to 8 minutes.
- Before you start: in Settings → Apps → NearCall → Permissions, set the camera to "Don't allow" on phone B, so scene 3 can show the permission flow.
- Upload the videos to Google Drive (link access: "Anyone with the link") or as an unlisted YouTube video, and put the link in the README and the email.

## Scenes

| Step | Do | Show | Scenario # |
|---|---|---|---|
| 0 | Show both phones: Wi-Fi on, mobile data off | No internet is needed | |
| 1 | A: **Host a call** (allow "devices on your local network" on Android 17) | Room code, address, "Waiting…" with pulse | 1 |
| 2 | B: **Join a call** → A appears in the list → type the code → **Join** | Both show *Connected* with the other phone's name | 2 |
| 3 | B: **Start video call** → B **denies** the camera permission | The red banner explains why; if blocked, **Open settings** | 13 |
| 4 | B: allow the permission (dialog again or Settings) → **Start video call** again | It works once granted | 13 |
| 5 | A rings → A: **Decline** | B shows "Call declined" | 3, 4 |
| 6 | B: Start video call → A: **Accept** | Live video both ways; talk to show audio; call timer runs | 3, 4, 5 |
| 7 | Drag the small self-view to another corner | It moves and snaps to a corner | (UI) |
| 8 | Flip camera on each phone | Front ↔ back | 6 |
| 9 | Mute on A → B shows "… is muted"; unmute | | 7 |
| 10 | Camera off on B → A shows "turned off the camera"; B's camera privacy dot goes off; camera on again | | 8 |
| 11 | A: press **Home** for ~10 s (the "call in progress" notification is visible), then reopen NearCall | The call continues; video and audio resume | 12 |
| 12 | During the call, start a 1-minute timer on A and let it ring; dismiss it | A shows "Audio paused"; audio comes back after | audio interruption |
| 13 | B: turn Wi-Fi **off** | Both phones show "Reconnecting… 30s" counting down; the call stays open | 10 |
| 14 | B: turn Wi-Fi **on** within ~20 s | The same call continues by itself (no new call) | 11 |
| 15 | (optional) Wi-Fi off on B again and wait > 30 s | The call ends on both phones ("could not reconnect in time"); B reconnects to A by itself | 10, 11 |
| 16 | End the call from **A**; start a new call and end it from **B** | Both return to the connected screen | 9 |
| 17 | After ending: the green camera/mic indicator in the status bar disappears on both | Resources released | 14 |
| 18 | A: **Stop hosting**; B goes back | Clean exit | 1 |

## Scenario checklist (from the assignment, section 8)

1 Host starts server · 2 Client discovers and connects · 3 Client initiates a call · 4 Host accepts and rejects · 5 live video + audio both ways · 6 camera switching · 7 mic mute/unmute · 8 camera enable/disable · 9 either device ends the call · 10 network disconnect during a call · 11 network reconnect · 12 background/foreground · 13 permissions denied then granted · 14 resources released.
