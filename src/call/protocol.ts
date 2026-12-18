/**
 * App-level messages that travel over the signaling socket and reach JS.
 * (HELLO/WELCOME/PING/BYE are handled by Kotlin; OFFER/ANSWER/ICE go straight to WebRtcEngine.)
 *
 * Everything arriving from the network is untrusted: TypeScript types do not exist at runtime,
 * so parseMessage() checks every field before the rest of the app sees it.
 */

export type CallMessage =
  | { type: 'CALL_REQUEST'; callId: string }
  | { type: 'CALL_ACCEPT'; callId: string }
  | { type: 'CALL_REJECT'; callId: string; reason: RejectReason }
  | { type: 'CALL_END'; callId: string }
  /** sent after the connection came back mid-call: "I'm back, is this call still on?" */
  | { type: 'CALL_RESUME'; callId: string }
  | { type: 'MEDIA'; callId: string; micOn: boolean; camOn: boolean };

export type RejectReason = 'declined' | 'busy';

const CALL_ID = /^[a-z0-9]{6,32}$/;

export function newCallId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function parseMessage(json: string): CallMessage | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.callId !== 'string' || !CALL_ID.test(m.callId)) return null;
  const callId = m.callId;

  switch (m.type) {
    case 'CALL_REQUEST':
    case 'CALL_ACCEPT':
    case 'CALL_END':
    case 'CALL_RESUME':
      return { type: m.type, callId };
    case 'CALL_REJECT':
      return {
        type: 'CALL_REJECT',
        callId,
        reason: m.reason === 'busy' ? 'busy' : 'declined',
      };
    case 'MEDIA':
      if (typeof m.micOn !== 'boolean' || typeof m.camOn !== 'boolean')
        return null;
      return { type: 'MEDIA', callId, micOn: m.micOn, camOn: m.camOn };
    default:
      return null;
  }
}
