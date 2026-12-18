/**
 * The typed contract between JavaScript and our Kotlin module.
 *
 * Codegen reads this file at build time and generates a Kotlin abstract class
 * (NativeNearCallSpec). Our Kotlin module must extend it, so if this contract and
 * the Kotlin code disagree, the Gradle build fails instead of the app crashing later.
 *
 * Rules Codegen enforces:
 *  - the file name must start with "Native"
 *  - the interface must be called `Spec` and extend `TurboModule`
 *  - only Codegen-supported types are allowed (string, number, boolean, object
 *    type aliases, arrays, Promise<...>, callbacks, EventEmitter<...>)
 */
import type { CodegenTypes, TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/*
 * The brief's example API → where it lives here:
 *   startLocalServer() / stopLocalServer()  → startHost() / stopSignaling()
 *   connectToHost(ip, port)                 → connectToHost(ip, port, roomId)   (the room code is required)
 *   startVideoCall / acceptCall / rejectCall / endCall
 *                                           → call messages decided by src/call/callMachine.ts, plus
 *                                             startCall(isCaller) / endCall() here for the media
 *   switchCamera() / toggleMicrophone() / toggleCamera()
 *                                           → switchCamera() / setMicEnabled(b) / setCameraEnabled(b)
 */
export interface Spec extends TurboModule {
  // ---- 1. Connection: local signaling over TCP (Kotlin owns sockets + handshake; JS sees only checked messages)

  /** Host: listen on the Wi-Fi address. Resolves with what the Client must type in. */
  startHost(): Promise<HostInfo>;
  /** Client: connect + handshake. Resolves with the Host's display name. */
  connectToHost(ip: string, port: number, roomId: string): Promise<string>;
  /** Send one JSON object (as a string) to the other phone. Rejects if not connected or invalid. */
  sendMessage(json: string): Promise<void>;
  /** Stop hosting / connecting entirely (polite BYE to the other phone). */
  stopSignaling(): void;
  /** kind = 'state' (value = idle|hosting|connecting|connected|disconnected) or 'message' (value = JSON). */
  readonly onSignaling: CodegenTypes.EventEmitter<SignalingEvent>;

  // ---- 2. Discovery: find Hosts on the same Wi-Fi with Android NSD (mDNS)

  startDiscovery(): void;
  stopDiscovery(): void;
  /** kind = 'found' | 'lost' | 'error'; ip/port are empty/0 for 'lost' and 'error'. */
  readonly onDiscovery: CodegenTypes.EventEmitter<DiscoveryEvent>;

  // ---- 3. The call: Kotlin creates the PeerConnection and exchanges SDP/ICE over the signaling socket
  //         itself; JS only decides WHEN (after accept) and controls mic / camera.

  /** Opens camera + mic and creates the PeerConnection. Resolves with true if the front camera is used. */
  startCall(isCaller: boolean): Promise<boolean>;
  /** Releases everything (PeerConnection, camera, mic, audio mode, foreground service). Safe to call twice. */
  endCall(): void;
  /** After a reconnect: renegotiate network paths on the existing call (called by the Client only). */
  restartIce(): void;
  setMicEnabled(enabled: boolean): void;
  setCameraEnabled(enabled: boolean): void;
  /** Flip front/back camera. Resolves with true when the front camera is active. */
  switchCamera(): Promise<boolean>;
  /** kind = 'ice' (new|checking|connected|completed|disconnected|failed|closed), 'remoteVideo', 'audio' (interrupted|resumed), 'error'. */
  readonly onCallEvent: CodegenTypes.EventEmitter<CallEvent>;
}

export type DiscoveryEvent = {
  kind: string;
  name: string;
  ip: string;
  port: number;
};

export type CallEvent = {
  kind: string;
  value: string;
};

export type HostInfo = {
  ip: string;
  port: number;
  roomId: string;
};

export type SignalingEvent = {
  kind: string;
  value: string;
  detail: string;
};

// 'NearCall' is the module's registered name; Kotlin must use the same name.
export default TurboModuleRegistry.getEnforcing<Spec>('NearCall');
