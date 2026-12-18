import { newCallId, parseMessage } from '../src/call/protocol';

describe('parseMessage (untrusted network input)', () => {
  const id = 'abc123xyz';

  it('accepts each valid message type', () => {
    expect(
      parseMessage(JSON.stringify({ type: 'CALL_REQUEST', callId: id })),
    ).toEqual({ type: 'CALL_REQUEST', callId: id });
    expect(
      parseMessage(JSON.stringify({ type: 'CALL_ACCEPT', callId: id }))?.type,
    ).toBe('CALL_ACCEPT');
    expect(
      parseMessage(JSON.stringify({ type: 'CALL_END', callId: id }))?.type,
    ).toBe('CALL_END');
    expect(
      parseMessage(JSON.stringify({ type: 'CALL_RESUME', callId: id })),
    ).toEqual({ type: 'CALL_RESUME', callId: id });
    expect(
      parseMessage(
        JSON.stringify({
          type: 'MEDIA',
          callId: id,
          micOn: false,
          camOn: true,
        }),
      ),
    ).toEqual({
      type: 'MEDIA',
      callId: id,
      micOn: false,
      camOn: true,
    });
  });

  it('normalises an unknown reject reason to "declined"', () => {
    expect(
      parseMessage(
        JSON.stringify({ type: 'CALL_REJECT', callId: id, reason: 'busy' }),
      ),
    ).toMatchObject({ reason: 'busy' });
    expect(
      parseMessage(
        JSON.stringify({ type: 'CALL_REJECT', callId: id, reason: '<script>' }),
      ),
    ).toMatchObject({
      reason: 'declined',
    });
  });

  it.each([
    ['not JSON', 'hello'],
    ['JSON but not an object', '42'],
    ['null', 'null'],
    ['unknown type', JSON.stringify({ type: 'RM_RF', callId: id })],
    ['missing callId', JSON.stringify({ type: 'CALL_REQUEST' })],
    ['callId wrong type', JSON.stringify({ type: 'CALL_REQUEST', callId: 7 })],
    [
      'callId with odd characters',
      JSON.stringify({ type: 'CALL_REQUEST', callId: '../../etc' }),
    ],
    [
      'callId too long',
      JSON.stringify({ type: 'CALL_REQUEST', callId: 'a'.repeat(40) }),
    ],
    [
      'MEDIA with string flags',
      JSON.stringify({ type: 'MEDIA', callId: id, micOn: 'no', camOn: true }),
    ],
  ])('rejects %s', (_name, raw) => {
    expect(parseMessage(raw)).toBeNull();
  });

  it('generates call ids that its own parser accepts', () => {
    for (let i = 0; i < 50; i++) {
      expect(
        parseMessage(JSON.stringify({ type: 'CALL_END', callId: newCallId() })),
      ).not.toBeNull();
    }
  });
});
