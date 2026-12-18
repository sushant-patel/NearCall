import {
  initialCallState,
  reduce,
  type CallEvent,
  type CallState,
} from '../src/call/callMachine';

/** Runs events in order and returns the final state plus every effect produced. */
function run(events: CallEvent[], from: CallState = initialCallState) {
  let state = from;
  const effects = [];
  for (const e of events) {
    const t = reduce(state, e);
    state = t.state;
    effects.push(...t.effects);
  }
  return { state, effects };
}

const ID = 'call123abc';
const remote = (msg: object) => ({ type: 'REMOTE', msg } as CallEvent);

describe('caller (the phone that dials)', () => {
  it('idle → outgoing sends CALL_REQUEST', () => {
    const { state, effects } = run([{ type: 'LOCAL_CALL', callId: ID }]);
    expect(state).toEqual({ phase: 'outgoing', callId: ID });
    expect(effects).toEqual([
      { kind: 'send', msg: { type: 'CALL_REQUEST', callId: ID } },
    ]);
  });

  it('accepted → connecting starts media as caller, then ICE connected → active', () => {
    const { state, effects } = run([
      { type: 'LOCAL_CALL', callId: ID },
      remote({ type: 'CALL_ACCEPT', callId: ID }),
      { type: 'ICE', state: 'checking' },
      { type: 'ICE', state: 'connected' },
    ]);
    expect(state.phase).toBe('active');
    expect(effects).toContainEqual({ kind: 'startCaller' });
  });

  it('declined → ended without media and without sending CALL_END back', () => {
    const { state, effects } = run([
      { type: 'LOCAL_CALL', callId: ID },
      remote({ type: 'CALL_REJECT', callId: ID, reason: 'declined' }),
    ]);
    expect(state).toEqual({ phase: 'ended', reason: 'Call declined' });
    expect(effects).toHaveLength(1); // only the original CALL_REQUEST
  });

  it('busy peer gives a specific reason', () => {
    const { state } = run([
      { type: 'LOCAL_CALL', callId: ID },
      remote({ type: 'CALL_REJECT', callId: ID, reason: 'busy' }),
    ]);
    expect(state).toEqual({
      phase: 'ended',
      reason: 'The other phone is busy',
    });
  });

  it('no answer within the ring timeout → ended + CALL_END so the callee stops ringing', () => {
    const { state, effects } = run([
      { type: 'LOCAL_CALL', callId: ID },
      { type: 'RING_TIMEOUT' },
    ]);
    expect(state).toEqual({ phase: 'ended', reason: 'No answer' });
    expect(effects).toContainEqual({
      kind: 'send',
      msg: { type: 'CALL_END', callId: ID },
    });
    expect(effects).not.toContainEqual({ kind: 'endMedia' });
  });

  it('ignores an ACCEPT for a different (stale) call', () => {
    const { state } = run([
      { type: 'LOCAL_CALL', callId: ID },
      remote({ type: 'CALL_ACCEPT', callId: 'oldcall999' }),
    ]);
    expect(state.phase).toBe('outgoing');
  });
});

describe('callee (the phone that rings)', () => {
  it('CALL_REQUEST rings; accept starts media as callee (CALL_ACCEPT is sent only after media is ready)', () => {
    const { state, effects } = run([
      remote({ type: 'CALL_REQUEST', callId: ID }),
      { type: 'LOCAL_ACCEPT' },
    ]);
    expect(state.phase).toBe('connecting');
    expect(effects).toEqual([{ kind: 'startCallee', callId: ID }]);
  });

  it('reject sends CALL_REJECT and returns to idle', () => {
    const { state, effects } = run([
      remote({ type: 'CALL_REQUEST', callId: ID }),
      { type: 'LOCAL_REJECT' },
    ]);
    expect(state).toEqual({ phase: 'idle' });
    expect(effects).toEqual([
      {
        kind: 'send',
        msg: { type: 'CALL_REJECT', callId: ID, reason: 'declined' },
      },
    ]);
  });

  it('caller gives up while ringing → missed call', () => {
    const { state } = run([
      remote({ type: 'CALL_REQUEST', callId: ID }),
      remote({ type: 'CALL_END', callId: ID }),
    ]);
    expect(state).toEqual({ phase: 'ended', reason: 'Missed call' });
  });

  it('a second CALL_REQUEST during a call is answered "busy" and does not disturb the call', () => {
    const inCall = run([
      remote({ type: 'CALL_REQUEST', callId: ID }),
      { type: 'LOCAL_ACCEPT' },
    ]).state;
    const { state, effects } = reduce(
      inCall,
      remote({ type: 'CALL_REQUEST', callId: 'intruder01' }),
    );
    expect(state).toBe(inCall);
    expect(effects).toEqual([
      {
        kind: 'send',
        msg: { type: 'CALL_REJECT', callId: 'intruder01', reason: 'busy' },
      },
    ]);
  });
});

describe('during a call', () => {
  const active = run([
    { type: 'LOCAL_CALL', callId: ID },
    remote({ type: 'CALL_ACCEPT', callId: ID }),
    { type: 'ICE', state: 'connected' },
  ]).state;

  it('local hang-up notifies the peer and releases media', () => {
    const { state, effects } = reduce(active, { type: 'LOCAL_HANGUP' });
    expect(state).toEqual({ phase: 'ended', reason: 'You ended the call' });
    expect(effects).toEqual([
      { kind: 'send', msg: { type: 'CALL_END', callId: ID } },
      { kind: 'endMedia' },
    ]);
  });

  it('remote hang-up releases media without echoing CALL_END', () => {
    const { state, effects } = reduce(
      active,
      remote({ type: 'CALL_END', callId: ID }),
    );
    expect(state.phase).toBe('ended');
    expect(effects).toEqual([{ kind: 'endMedia' }]);
  });

  it('ICE disconnected → reconnecting → connected again → active (brief Wi-Fi blip)', () => {
    const { state } = run([{ type: 'ICE', state: 'disconnected' }], active);
    expect(state.phase).toBe('reconnecting');
    expect(reduce(state, { type: 'ICE', state: 'connected' }).state.phase).toBe(
      'active',
    );
  });

  it('ICE failed on a connected call → reconnecting + ICE restart (media kept)', () => {
    const { state, effects } = reduce(active, { type: 'ICE', state: 'failed' });
    expect(state.phase).toBe('reconnecting');
    expect(effects).toEqual([{ kind: 'restartIce' }]);
  });

  it('ICE failed before ever connecting ends the call', () => {
    const connecting: CallState = {
      ...active,
      phase: 'connecting',
    } as CallState;
    const { state, effects } = reduce(connecting, {
      type: 'ICE',
      state: 'failed',
    });
    expect(state).toEqual({ phase: 'ended', reason: 'The connection failed' });
    expect(effects).toContainEqual({ kind: 'endMedia' });
  });

  it('losing the signaling link mid-call keeps media and waits (reconnecting)', () => {
    const { state, effects } = reduce(active, {
      type: 'PEER_LOST',
      reason: 'Connection lost',
    });
    expect(state.phase).toBe('reconnecting');
    expect(effects).toEqual([]);
  });

  it('link back → CALL_RESUME + ICE restart → ICE connected → active', () => {
    const { state, effects } = run(
      [
        { type: 'PEER_LOST', reason: 'Connection lost' },
        { type: 'LINK_BACK' },
        { type: 'ICE', state: 'connected' },
      ],
      active,
    );
    expect(state.phase).toBe('active');
    expect(effects).toEqual([
      { kind: 'send', msg: { type: 'CALL_RESUME', callId: ID } },
      { kind: 'restartIce' },
    ]);
  });

  it('no recovery within the window → RESUME_TIMEOUT ends the call and releases media', () => {
    const { state, effects } = run(
      [{ type: 'PEER_LOST', reason: 'x' }, { type: 'RESUME_TIMEOUT' }],
      active,
    );
    expect(state.phase).toBe('ended');
    expect(effects).toContainEqual({ kind: 'endMedia' });
  });

  it('RESUME_TIMEOUT is ignored once the call is active again', () => {
    expect(reduce(active, { type: 'RESUME_TIMEOUT' }).state).toBe(active);
  });

  it('LINK_BACK outside a call does nothing', () => {
    expect(run([{ type: 'LINK_BACK' }]).effects).toEqual([]);
  });

  it('CALL_RESUME for the current call is accepted silently', () => {
    const { state, effects } = reduce(
      active,
      remote({ type: 'CALL_RESUME', callId: ID }),
    );
    expect(state).toBe(active);
    expect(effects).toEqual([]);
  });

  it('CALL_RESUME for a call that already ended here → reply CALL_END', () => {
    const { state, effects } = run([
      remote({ type: 'CALL_RESUME', callId: 'oldcall999' }),
    ]);
    expect(state.phase).toBe('idle');
    expect(effects).toEqual([
      { kind: 'send', msg: { type: 'CALL_END', callId: 'oldcall999' } },
    ]);
  });

  it('losing the link while still ringing ends the call', () => {
    const { state } = run([
      { type: 'LOCAL_CALL', callId: ID },
      { type: 'PEER_LOST', reason: 'Connection lost' },
    ]);
    expect(state).toEqual({ phase: 'ended', reason: 'Connection lost' });
  });

  it('tracks the remote mute / camera flags', () => {
    const { state } = run(
      [remote({ type: 'MEDIA', callId: ID, micOn: false, camOn: false })],
      active,
    );
    expect(state).toMatchObject({ remote: { micOn: false, camOn: false } });
  });

  it('camera/mic failing to start ends the call', () => {
    const { state, effects } = reduce(active, {
      type: 'MEDIA_FAILED',
      message: 'camera in use',
    });
    expect(state.phase).toBe('ended');
    expect(effects).toContainEqual({ kind: 'endMedia' });
  });
});

describe('ended', () => {
  it('DISMISS returns to idle, and a new call can start', () => {
    const { state } = run([
      { type: 'LOCAL_CALL', callId: ID },
      { type: 'RING_TIMEOUT' },
      { type: 'DISMISS' },
    ]);
    expect(state).toEqual({ phase: 'idle' });
    expect(
      reduce(state, { type: 'LOCAL_CALL', callId: 'next12345' }).state.phase,
    ).toBe('outgoing');
  });

  it('an incoming call can ring even before the ended screen is dismissed', () => {
    const ended = run([
      { type: 'LOCAL_CALL', callId: ID },
      { type: 'RING_TIMEOUT' },
    ]).state;
    expect(
      reduce(ended, remote({ type: 'CALL_REQUEST', callId: 'fresh12345' }))
        .state.phase,
    ).toBe('incoming');
  });
});
