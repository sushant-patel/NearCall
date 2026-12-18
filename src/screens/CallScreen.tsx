import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Lock,
  Mic,
  MicOff,
  PhoneOff,
  SwitchCamera,
  Video,
  VideoOff,
  VolumeX,
  type LucideIcon,
} from 'lucide-react-native';
import { RESUME_WINDOW_MS, type NearCallApi } from '../call/useNearCall';
import NearCallVideoView from '../specs/NearCallVideoViewNativeComponent';
import { DraggablePip, PIP_HEIGHT } from '../ui/DraggablePip';
import { useCallTimer, useCountdown } from '../ui/timers';
import {
  Avatar,
  Pulse,
  RoundButton,
  Screen,
  colors,
  styles as kit,
} from '../ui/kit';

/**
 * The call screen, for every phase after dialling: ringing (outgoing), connecting, active, reconnecting, ended.
 *
 * Layers, back to front:
 *   1. the other phone's video, full screen (or an avatar placeholder covering it)
 *   2. top bar: name + timer / status, and small notices (muted, audio paused)
 *   3. my own camera: small, draggable
 *   4. the control bar: mute, camera, flip, end
 *
 * Video is drawn natively (NearCallVideoView); JS only places the views. Both video views stay MOUNTED for
 * the whole call and "camera off" is shown by covering a view, not removing it: re-creating a native video
 * view mid-call caused flicker and layering bugs.
 */
export function CallScreen({ nc }: { nc: NearCallApi }) {
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const { call } = nc;
  const name = nc.net.peerName || 'Nearby phone';
  const inCall = call.phase === 'active' || call.phase === 'reconnecting';
  const duration = useCallTimer(inCall);
  const secondsLeft = useCountdown(
    call.phase === 'reconnecting',
    RESUME_WINDOW_MS,
  );

  if (call.phase === 'ended') {
    return (
      <Screen>
        <View style={[kit.spacer, kit.center, styles.gap]}>
          <Avatar name={name} />
          <Text style={kit.title}>Call ended</Text>
          {duration && <Text style={styles.endedTime}>{duration}</Text>}
          <Text style={[kit.subtitle, kit.centerText]}>{call.reason}</Text>
        </View>
      </Screen>
    );
  }

  const mediaRunning = call.phase === 'connecting' || inCall;
  const remote = 'remote' in call ? call.remote : null;
  const status =
    call.phase === 'outgoing'
      ? 'Ringing…'
      : call.phase === 'connecting'
      ? 'Connecting…'
      : call.phase === 'reconnecting'
      ? `Reconnecting… ${secondsLeft}s`
      : duration ?? '00:00';

  return (
    <View style={styles.root}>
      {/* layer 1: the other person's video (or a placeholder covering it) */}
      {mediaRunning && (
        <NearCallVideoView
          streamRole="remote"
          mirror={false}
          style={StyleSheet.absoluteFill}
        />
      )}
      {(!inCall || remote?.camOn === false) && (
        <View style={[StyleSheet.absoluteFill, styles.placeholder]}>
          {call.phase === 'outgoing' ? (
            <Pulse size={128}>
              <Avatar name={name} size={128} />
            </Pulse>
          ) : (
            <Avatar name={name} size={128} />
          )}
          {remote?.camOn === false && (
            <View style={styles.camOffRow}>
              <VideoOff size={18} color={colors.muted} />
              <Text style={kit.subtitle}>{name} turned off the camera</Text>
            </View>
          )}
        </View>
      )}

      {/* layer 2: top bar (name, timer / status) + notices */}
      <View style={[styles.top, { paddingTop: insets.top + 10 }]}>
        <View style={styles.header}>
          <Text style={styles.headerName} numberOfLines={1}>
            {name}
          </Text>
          <View style={styles.headerSub}>
            <Lock size={12} color={colors.accent} />
            <Text style={styles.headerStatus}>{status}</Text>
          </View>
        </View>
        {nc.audioPaused && mediaRunning && (
          <Notice
            icon={VolumeX}
            text="Audio paused · another app is using sound"
          />
        )}
        {remote && !remote.micOn && (
          <Notice icon={MicOff} text={`${name} is muted`} />
        )}
      </View>

      {/* layer 3: my own camera, small and draggable (snaps to a corner) */}
      {mediaRunning && (
        <DraggablePip
          minY={insets.top + 84}
          maxY={
            screenHeight - insets.bottom - CONTROLS_HEIGHT - PIP_HEIGHT - 16
          }
        >
          <NearCallVideoView
            streamRole="local"
            mirror={nc.isFront}
            style={StyleSheet.absoluteFill}
          />
          {!nc.camOn && (
            <View style={[StyleSheet.absoluteFill, styles.pipOff]}>
              <VideoOff size={22} color={colors.muted} />
              <Text style={styles.pipOffText}>Camera off</Text>
            </View>
          )}
        </DraggablePip>
      )}

      {/* layer 4: controls */}
      <View style={[styles.controls, { paddingBottom: insets.bottom + 18 }]}>
        {mediaRunning && (
          <>
            <RoundButton
              icon={nc.micOn ? Mic : MicOff}
              label={nc.micOn ? 'Mute' : 'Unmute'}
              active={!nc.micOn}
              onPress={nc.toggleMic}
            />
            <RoundButton
              icon={nc.camOn ? Video : VideoOff}
              label={nc.camOn ? 'Camera' : 'Camera on'}
              active={!nc.camOn}
              onPress={nc.toggleCam}
            />
            <RoundButton
              icon={SwitchCamera}
              label="Flip"
              onPress={nc.switchCamera}
              disabled={!nc.camOn}
            />
          </>
        )}
        <RoundButton
          icon={PhoneOff}
          label={call.phase === 'outgoing' ? 'Cancel' : 'End'}
          tone="danger"
          onPress={nc.hangUp}
        />
      </View>
    </View>
  );
}

function Notice({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <View style={styles.notice}>
      <Icon size={14} color={colors.warn} />
      <Text style={styles.noticeText}>{text}</Text>
    </View>
  );
}

/** Height of the control bar without the bottom inset: round button + label + padding. */
const CONTROLS_HEIGHT = 112;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  gap: { gap: 14 },
  endedTime: {
    color: colors.muted,
    fontSize: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    backgroundColor: colors.bg,
  },
  camOffRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  top: {
    position: 'absolute',
    left: 16,
    right: 16,
    gap: 8,
    alignItems: 'center',
  },
  header: {
    alignItems: 'center',
    backgroundColor: colors.glass,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 20,
    maxWidth: '80%',
  },
  headerName: { color: colors.text, fontSize: 17, fontWeight: '700' },
  headerSub: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  headerStatus: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.glass,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  noticeText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  pipOff: {
    backgroundColor: '#11182A',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pipOffText: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  controls: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    paddingTop: 18,
    backgroundColor: colors.glass,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
});
