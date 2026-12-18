/**
 * useNearCall: the ONE place where the app's state lives. Screens only read from it and call its actions.
 *
 *   native events (onSignaling / onCallEvent / onDiscovery) ──► this hook ──► React state ──► screens
 *   screen buttons ──► actions ──► dispatch(event) ──► callMachine.reduce() ──► effects ──► native calls
 *
 * Read it in this order:
 *   1. state       : role (host/client), network link, call state, mic/camera flags, error banner
 *   2. effects     : runEffect() turns the state machine's decisions into native calls / messages
 *   3. subscriptions: native events are turned into state machine events (registered once, removed on unmount)
 *   4. timers      : ring timeout, "call ended" screen, the 30 s reconnect window, Client auto-redial
 *   5. actions     : what the buttons call (host, join, call, accept, mute, ...)
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import NearCall, { type HostInfo } from '../specs/NativeNearCall';
import {
  MEDIA_PERMISSIONS,
  localNetworkPermissions,
  notificationPermissions,
  requestPermissions,
} from '../permissions';
import {
  initialCallState,
  reduce,
  type CallEvent,
  type CallState,
  type Effect,
} from './callMachine';
import { newCallId, parseMessage, type CallMessage } from './protocol';

export type Role = 'none' | 'host' | 'client';
export type NetState =
  | 'idle'
  | 'hosting'
  | 'connecting'
  | 'connected'
  | 'disconnected';
export type FoundHost = { name: string; ip: string; port: number };
export type Problem = { message: string; blocked: boolean } | null;

const RING_TIMEOUT_MS = 30_000;
const ENDED_SCREEN_MS = 2_500;
const RECONNECT_DELAY_MS = 2_000;
const RECONNECT_ATTEMPTS = 30; // about one minute of retrying
/** How long a call is kept alive while the network recovers (see callMachine "reconnecting"). */
export const RESUME_WINDOW_MS = 30_000;

export function useNearCall() {
  // ---- 1. state ----
  const [role, setRole] = useState<Role>('none');
  const [net, setNet] = useState<{
    state: NetState;
    detail: string;
    peerName: string;
  }>({
    state: 'idle',
    detail: '',
    peerName: '',
  });
  const [hostInfo, setHostInfo] = useState<HostInfo | null>(null);
  const [found, setFound] = useState<FoundHost[]>([]);
  const [call, setCall] = useState<CallState>(initialCallState);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [isFront, setIsFront] = useState(true);
  // true while a phone call / alarm has taken the audio (native pauses mic + speaker)
  const [audioPaused, setAudioPaused] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [busy, setBusy] = useState(false);
  const [reconnecting, setReconnecting] = useState<{ attempt: number } | null>(
    null,
  );

  // Latest role and last successful join target, readable from event handlers registered once.
  const roleRef = useRef<Role>('none');
  roleRef.current = role;
  const lastJoinRef = useRef<{
    ip: string;
    port: number;
    roomId: string;
  } | null>(null);

  // Event handlers registered once need the LATEST call state, so it also lives in a ref.
  const callRef = useRef<CallState>(initialCallState);
  const dispatchRef = useRef<(e: CallEvent) => void>(() => {});

  // ---- 2. effects: carry out what the state machine decided ----

  const send = (msg: CallMessage) => {
    NearCall.sendMessage(JSON.stringify(msg)).catch(() => {
      /* not connected: the PEER_LOST path ends the call */
    });
  };

  const runEffect = (effect: Effect) => {
    switch (effect.kind) {
      case 'send':
        return send(effect.msg);
      case 'startCaller':
        setMicOn(true);
        setCamOn(true);
        setAudioPaused(false);
        NearCall.startCall(true)
          .then(setIsFront)
          .catch(e =>
            dispatchRef.current({
              type: 'MEDIA_FAILED',
              message: errorText(e),
            }),
          );
        return;
      case 'startCallee':
        setMicOn(true);
        setCamOn(true);
        setAudioPaused(false);
        // Create the PeerConnection BEFORE saying "accepted", so the caller's OFFER always finds it.
        NearCall.startCall(false)
          .then(front => {
            setIsFront(front);
            const now = callRef.current;
            if ('callId' in now && now.callId === effect.callId) {
              send({ type: 'CALL_ACCEPT', callId: effect.callId });
            } else {
              NearCall.endCall(); // the caller hung up while our camera was starting
            }
          })
          .catch(e =>
            dispatchRef.current({
              type: 'MEDIA_FAILED',
              message: errorText(e),
            }),
          );
        return;
      case 'endMedia':
        NearCall.endCall();
        return;
      case 'restartIce':
        // Only the Client restarts, so the two phones never send competing offers.
        if (roleRef.current === 'client') NearCall.restartIce();
        return;
    }
  };

  const dispatch = useCallback((event: CallEvent) => {
    const { state, effects } = reduce(callRef.current, event);
    callRef.current = state;
    setCall(state);
    effects.forEach(runEffect);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  dispatchRef.current = dispatch;

  // ---- 3. native → JS subscriptions (once; removed on unmount so listeners never pile up) ----
  useEffect(() => {
    const subs = [
      NearCall.onSignaling(ev => {
        if (ev.kind === 'state') {
          const state = ev.value as NetState;
          setNet(prev => ({
            state,
            detail: ev.detail,
            peerName: state === 'connected' ? ev.detail : prev.peerName,
          }));
          if (state === 'connected') {
            dispatch({ type: 'LINK_BACK' }); // resumes a call that was waiting for the network
          } else {
            dispatch({
              type: 'PEER_LOST',
              reason: `Connection lost: ${ev.detail}`,
            });
          }
          if (state === 'idle') setHostInfo(null);
          // Client lost the Host unexpectedly (Wi-Fi dropped, Host restarted...): retry automatically.
          if (
            state === 'disconnected' &&
            roleRef.current === 'client' &&
            lastJoinRef.current
          ) {
            setReconnecting({ attempt: 1 });
          }
        } else {
          const msg = parseMessage(ev.value);
          if (msg) dispatch({ type: 'REMOTE', msg });
        }
      }),
      NearCall.onCallEvent(ev => {
        if (ev.kind === 'ice') dispatch({ type: 'ICE', state: ev.value });
        if (ev.kind === 'audio') setAudioPaused(ev.value === 'interrupted');
        if (ev.kind === 'error')
          dispatch({ type: 'MEDIA_FAILED', message: ev.value });
      }),
      NearCall.onDiscovery(ev => {
        if (ev.kind === 'found') {
          setFound(list => [
            ...list.filter(h => h.name !== ev.name),
            { name: ev.name, ip: ev.ip, port: ev.port },
          ]);
        } else if (ev.kind === 'lost') {
          setFound(list => list.filter(h => h.name !== ev.name));
        }
      }),
    ];
    return () => {
      subs.forEach(s => s.remove());
      NearCall.endCall();
      NearCall.stopDiscovery();
      NearCall.stopSignaling();
    };
  }, [dispatch]);

  // ---- 4a. timers driven by the call phase ----
  useEffect(() => {
    if (call.phase === 'outgoing') {
      const t = setTimeout(
        () => dispatch({ type: 'RING_TIMEOUT' }),
        RING_TIMEOUT_MS,
      );
      return () => clearTimeout(t);
    }
    if (call.phase === 'reconnecting') {
      const t = setTimeout(
        () => dispatch({ type: 'RESUME_TIMEOUT' }),
        RESUME_WINDOW_MS,
      );
      return () => clearTimeout(t);
    }
    if (call.phase === 'ended') {
      const t = setTimeout(
        () => dispatch({ type: 'DISMISS' }),
        ENDED_SCREEN_MS,
      );
      return () => clearTimeout(t);
    }
    return undefined;
  }, [call.phase, dispatch]);

  // ---- 4b. automatic reconnection (Client side; the Host simply keeps listening with the same room code) ----
  useEffect(() => {
    const target = lastJoinRef.current;
    if (!reconnecting || !target) return undefined;
    const t = setTimeout(async () => {
      try {
        await NearCall.connectToHost(target.ip, target.port, target.roomId);
        setReconnecting(null);
      } catch {
        if (roleRef.current !== 'client') return setReconnecting(null);
        if (reconnecting.attempt >= RECONNECT_ATTEMPTS) {
          setReconnecting(null);
          setProblem({
            message:
              'Lost the connection to the Host and could not reconnect. Check that both phones are on the same Wi-Fi, then join again.',
            blocked: false,
          });
        } else {
          setReconnecting({ attempt: reconnecting.attempt + 1 });
        }
      }
    }, RECONNECT_DELAY_MS);
    return () => clearTimeout(t);
  }, [reconnecting]);

  // ---- 5. actions for the screens ----

  const withNetworkPermission = async (): Promise<boolean> => {
    const outcome = await requestPermissions(localNetworkPermissions());
    if (outcome !== 'granted') {
      setProblem({
        message:
          'NearCall needs "devices on your local network" to reach the other phone.',
        blocked: outcome === 'blocked',
      });
    }
    return outcome === 'granted';
  };

  const withMediaPermission = async (): Promise<boolean> => {
    const outcome = await requestPermissions(MEDIA_PERMISSIONS);
    if (outcome !== 'granted') {
      setProblem({
        message: 'A video call needs the camera and the microphone.',
        blocked: outcome === 'blocked',
      });
    }
    return outcome === 'granted';
  };

  const startHosting = async () => {
    setProblem(null);
    if (!(await withNetworkPermission())) return;
    await requestPermissions(notificationPermissions()); // optional: result ignored
    setBusy(true);
    try {
      setHostInfo(await NearCall.startHost());
      setRole('host');
    } catch (e) {
      setProblem({ message: errorText(e), blocked: false });
    } finally {
      setBusy(false);
    }
  };

  const startJoining = async () => {
    setProblem(null);
    if (!(await withNetworkPermission())) return;
    await requestPermissions(notificationPermissions()); // optional: result ignored
    setFound([]);
    NearCall.startDiscovery();
    setRole('client');
  };

  const join = async (ip: string, port: number, roomId: string) => {
    setProblem(null);
    setBusy(true);
    try {
      await NearCall.connectToHost(ip, port, roomId);
      lastJoinRef.current = { ip, port, roomId };
      NearCall.stopDiscovery();
    } catch (e) {
      setProblem({ message: errorText(e), blocked: false });
    } finally {
      setBusy(false);
    }
  };

  const leave = () => {
    dispatch({ type: 'LOCAL_HANGUP' });
    setReconnecting(null);
    lastJoinRef.current = null;
    NearCall.stopDiscovery();
    NearCall.stopSignaling();
    setRole('none');
    setHostInfo(null);
    setFound([]);
    setProblem(null);
    setNet({ state: 'idle', detail: '', peerName: '' });
  };

  const startCall = async () => {
    setProblem(null);
    if (await withMediaPermission())
      dispatch({ type: 'LOCAL_CALL', callId: newCallId() });
  };

  const accept = async () => {
    setProblem(null);
    if (await withMediaPermission()) dispatch({ type: 'LOCAL_ACCEPT' });
    else dispatch({ type: 'LOCAL_REJECT' });
  };

  const sendMedia = (mic: boolean, cam: boolean) => {
    const now = callRef.current;
    if ('callId' in now)
      send({ type: 'MEDIA', callId: now.callId, micOn: mic, camOn: cam });
  };

  const toggleMic = () => {
    const next = !micOn;
    setMicOn(next);
    NearCall.setMicEnabled(next);
    sendMedia(next, camOn);
  };

  const toggleCam = () => {
    const next = !camOn;
    setCamOn(next);
    NearCall.setCameraEnabled(next);
    sendMedia(micOn, next);
  };

  const switchCamera = () => {
    NearCall.switchCamera()
      .then(setIsFront)
      .catch(() => {});
  };

  return {
    role,
    net,
    hostInfo,
    found,
    call,
    micOn,
    camOn,
    isFront,
    audioPaused,
    problem,
    busy,
    reconnecting,
    clearProblem: () => setProblem(null),
    startHosting,
    startJoining,
    join,
    leave,
    startCall,
    accept,
    reject: () => dispatch({ type: 'LOCAL_REJECT' }),
    hangUp: () => dispatch({ type: 'LOCAL_HANGUP' }),
    toggleMic,
    toggleCam,
    switchCamera,
  };
}

export type NearCallApi = ReturnType<typeof useNearCall>;

function errorText(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e)
    return String((e as { message: unknown }).message);
  return String(e);
}
