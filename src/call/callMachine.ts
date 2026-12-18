/**
 * The call state machine: a PURE function (state, event) → { state, effects }.
 * No React, no native calls, no timers inside, so every transition can be unit-tested on a laptop.
 * The useCall hook performs the returned effects (send a message, start/end media, ...).
 *
 *            LOCAL_CALL                 CALL_ACCEPT (remote)          ICE connected
 *   idle ───────────────► outgoing ─────────────────────► connecting ───────────────► active
 *    │  CALL_REQUEST                                          ▲                         │ ▲
 *    └──────────────────► incoming ──── LOCAL_ACCEPT ─────────┘   ICE disconnected/failed │ │ ICE connected
 *                            │ LOCAL_REJECT → idle                or link lost            ▼ │
 *                                                                                   reconnecting
 *   any call state ── hang up / CALL_END / reject / failure / RESUME_TIMEOUT ──► ended ── DISMISS ──► idle
 *
 * Reconnecting = the call is kept alive (camera, mic, PeerConnection) for up to RESUME_WINDOW_MS while
 * the network recovers. When the signaling link comes back (LINK_BACK) the phones exchange CALL_RESUME and
 * the Client restarts ICE; if nothing recovers in time, RESUME_TIMEOUT ends the call.
 */
import type { CallMessage } from './protocol';

export type CallState =
  | { phase: 'idle' }
  | { phase: 'outgoing'; callId: string }
  | { phase: 'incoming'; callId: string }
  | { phase: 'connecting'; callId: string; remote: RemoteMedia }
  | { phase: 'active'; callId: string; remote: RemoteMedia }
  | { phase: 'reconnecting'; callId: string; remote: RemoteMedia }
  | { phase: 'ended'; reason: string };

export type RemoteMedia = { micOn: boolean; camOn: boolean };

export type CallEvent =
  | { type: 'LOCAL_CALL'; callId: string }
  | { type: 'LOCAL_ACCEPT' }
  | { type: 'LOCAL_REJECT' }
  | { type: 'LOCAL_HANGUP' }
  | { type: 'REMOTE'; msg: CallMessage }
  | { type: 'ICE'; state: string }
  | { type: 'MEDIA_FAILED'; message: string }
  | { type: 'RING_TIMEOUT' }
  | { type: 'PEER_LOST'; reason: string }
  | { type: 'LINK_BACK' }
  | { type: 'RESUME_TIMEOUT' }
  | { type: 'DISMISS' };

export type Effect =
  | { kind: 'send'; msg: CallMessage }
  /** callee: create the PeerConnection FIRST, then send CALL_ACCEPT (so the OFFER always finds it) */
  | { kind: 'startCallee'; callId: string }
  /** caller: create the PeerConnection and send the OFFER */
  | { kind: 'startCaller' }
  | { kind: 'endMedia' }
  /** renegotiate network paths on the existing PeerConnection (the hook runs it on the Client only) */
  | { kind: 'restartIce' };

export type Transition = { state: CallState; effects: Effect[] };

export const initialCallState: CallState = { phase: 'idle' };

const BOTH_ON: RemoteMedia = { micOn: true, camOn: true };

/** Phases in which native media (camera, mic, PeerConnection) may be running. */
const MEDIA_PHASES = new Set(['connecting', 'active', 'reconnecting']);

function end(
  state: CallState,
  reason: string,
  notifyPeer: boolean,
): Transition {
  const effects: Effect[] = [];
  if ('callId' in state && notifyPeer)
    effects.push({
      kind: 'send',
      msg: { type: 'CALL_END', callId: state.callId },
    });
  if (MEDIA_PHASES.has(state.phase)) effects.push({ kind: 'endMedia' });
  return { state: { phase: 'ended', reason }, effects };
}

const stay = (state: CallState): Transition => ({ state, effects: [] });

export function reduce(state: CallState, event: CallEvent): Transition {
  switch (event.type) {
    case 'LOCAL_CALL':
      if (state.phase !== 'idle') return stay(state);
      return {
        state: { phase: 'outgoing', callId: event.callId },
        effects: [
          { kind: 'send', msg: { type: 'CALL_REQUEST', callId: event.callId } },
        ],
      };

    case 'LOCAL_ACCEPT':
      if (state.phase !== 'incoming') return stay(state);
      return {
        state: { phase: 'connecting', callId: state.callId, remote: BOTH_ON },
        effects: [{ kind: 'startCallee', callId: state.callId }],
      };

    case 'LOCAL_REJECT':
      if (state.phase !== 'incoming') return stay(state);
      return {
        state: { phase: 'idle' },
        effects: [
          {
            kind: 'send',
            msg: {
              type: 'CALL_REJECT',
              callId: state.callId,
              reason: 'declined',
            },
          },
        ],
      };

    case 'LOCAL_HANGUP':
      if (state.phase === 'idle' || state.phase === 'ended') return stay(state);
      if (state.phase === 'incoming')
        return reduce(state, { type: 'LOCAL_REJECT' });
      return end(state, 'You ended the call', true);

    case 'REMOTE':
      return onRemote(state, event.msg);

    case 'ICE':
      if (!MEDIA_PHASES.has(state.phase) || !('remote' in state))
        return stay(state);
      if (event.state === 'connected' || event.state === 'completed') {
        return stay({
          phase: 'active',
          callId: state.callId,
          remote: state.remote,
        });
      }
      if (event.state === 'disconnected' && state.phase === 'active') {
        return stay({
          phase: 'reconnecting',
          callId: state.callId,
          remote: state.remote,
        });
      }
      if (event.state === 'failed') {
        // Never connected at all → give up. Was connected before → try to recover.
        if (state.phase === 'connecting')
          return end(state, 'The connection failed', true);
        return {
          state: {
            phase: 'reconnecting',
            callId: state.callId,
            remote: state.remote,
          },
          effects: [{ kind: 'restartIce' }],
        };
      }
      return stay(state);

    case 'MEDIA_FAILED':
      if (state.phase === 'idle' || state.phase === 'ended') return stay(state);
      return end(state, `Could not start camera/mic: ${event.message}`, true);

    case 'RING_TIMEOUT':
      return state.phase === 'outgoing'
        ? end(state, 'No answer', true)
        : stay(state);

    case 'PEER_LOST':
      if (state.phase === 'idle' || state.phase === 'ended') return stay(state);
      // Mid-call: keep the media alive and wait for the link to come back.
      if (state.phase === 'active' || state.phase === 'reconnecting')
        return stay({ ...state, phase: 'reconnecting' });
      return end(state, event.reason, false);

    case 'LINK_BACK':
      if (state.phase !== 'reconnecting') return stay(state);
      return {
        state,
        effects: [
          { kind: 'send', msg: { type: 'CALL_RESUME', callId: state.callId } },
          { kind: 'restartIce' },
        ],
      };

    case 'RESUME_TIMEOUT':
      return state.phase === 'reconnecting'
        ? end(state, 'Connection lost: could not reconnect in time', true)
        : stay(state);

    case 'DISMISS':
      return state.phase === 'ended' ? stay({ phase: 'idle' }) : stay(state);
  }
}

function onRemote(state: CallState, msg: CallMessage): Transition {
  // A new call request while we are busy: politely say "busy", keep our current state.
  if (msg.type === 'CALL_REQUEST') {
    if (state.phase === 'idle' || state.phase === 'ended') {
      return stay({ phase: 'incoming', callId: msg.callId });
    }
    return {
      state,
      effects: [
        {
          kind: 'send',
          msg: { type: 'CALL_REJECT', callId: msg.callId, reason: 'busy' },
        },
      ],
    };
  }

  // "I'm back": if that call is no longer running here, say so, so the other phone stops waiting.
  if (msg.type === 'CALL_RESUME') {
    if ('callId' in state && state.callId === msg.callId) return stay(state);
    return {
      state,
      effects: [
        { kind: 'send', msg: { type: 'CALL_END', callId: msg.callId } },
      ],
    };
  }

  // Everything else must belong to the current call; stale messages from an old call are ignored.
  if (!('callId' in state) || state.callId !== msg.callId) return stay(state);

  switch (msg.type) {
    case 'CALL_ACCEPT':
      if (state.phase !== 'outgoing') return stay(state);
      return {
        state: { phase: 'connecting', callId: state.callId, remote: BOTH_ON },
        effects: [{ kind: 'startCaller' }],
      };
    case 'CALL_REJECT':
      if (state.phase !== 'outgoing') return stay(state);
      return end(
        state,
        msg.reason === 'busy' ? 'The other phone is busy' : 'Call declined',
        false,
      );
    case 'CALL_END':
      return end(
        state,
        state.phase === 'incoming'
          ? 'Missed call'
          : 'The other phone ended the call',
        false,
      );
    case 'MEDIA':
      if (!('remote' in state)) return stay(state);
      return stay({ ...state, remote: { micOn: msg.micOn, camOn: msg.camOn } });
  }
}
