# Dependencies

## Runtime

| Dependency | Version | Why |
|---|---|---|
| `react-native` | 0.89.1 | UI framework; New Architecture (TurboModules + Fabric) |
| `react` | 19.3.0 | Required by React Native |
| `react-native-safe-area-context` | ^5.5.2 | Correct insets on edge-to-edge Android 15+ screens |
| `react-native-svg` | 15.16.2 | Vector drawing on the native side: gradients in the UI, and the renderer for the icons |
| `lucide-react-native` | 1.94.0 | Line icons (mic, camera, phone…) as SVG components; ISC licence |
| `org.jitsi:webrtc` (Maven Central) | 155.0.1 | Prebuilt libwebrtc for Android: PeerConnection, camera capture, VP8/H.264/Opus, DTLS-SRTP. No transitive dependencies; arm64 libraries are 16 KB page aligned |

Everything else is the Android platform:
- `java.net` sockets
- `android.net.nsd.NsdManager`
- `org.json`
- `AudioManager`
- foreground services

There are **no** cloud SDKs, signaling servers, STUN/TURN servers or analytics.

`npm audit` reports a moderate advisory in `css-what`, reached through `react-native-svg`'s CSS parser. That parser is only used by `SvgCss`/`SvgXml` on CSS strings; NearCall never passes CSS or SVG markup to it (all icons are compiled components), so the vulnerable code path is not reachable. No fixed version exists yet.

## Development only

| Dependency | Why |
|---|---|
| TypeScript, ESLint, Prettier, Jest (`@react-native/*` presets) | Type checking, lint, formatting, unit tests |
| `tools/fake-peer.mjs` (plain Node.js, no packages) | Scriptable fake Client for protocol and fault testing |

## Toolchain

JDK 17 (Temurin), Node 24, Android SDK platform 37, build-tools 37.0.0, NDK 28.2.13676358, Gradle wrapper 9.4.1, Kotlin 2.3.21. See SETUP.md.
