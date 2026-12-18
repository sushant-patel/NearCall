import { StyleSheet, Text, View } from 'react-native';
import { PhoneIncoming, PhoneOff, Video } from 'lucide-react-native';
import type { NearCallApi } from '../call/useNearCall';
import {
  Avatar,
  Pulse,
  RoundButton,
  Screen,
  colors,
  styles as kit,
} from '../ui/kit';

/** Incoming ringing screen (shown on the phone being called). */
export function IncomingCallScreen({ nc }: { nc: NearCallApi }) {
  const name = nc.net.peerName || 'Nearby phone';
  return (
    <Screen>
      <View style={[kit.spacer, kit.center, styles.gap]}>
        <View style={styles.incomingLabel}>
          <PhoneIncoming size={16} color={colors.accent} />
          <Text style={kit.label}>Incoming video call</Text>
        </View>
        <Pulse size={136}>
          <Avatar name={name} size={136} />
        </Pulse>
        <Text style={kit.title}>{name}</Text>
      </View>
      <View style={styles.answerRow}>
        <RoundButton
          icon={PhoneOff}
          label="Decline"
          tone="danger"
          size={74}
          onPress={nc.reject}
        />
        <RoundButton
          icon={Video}
          label="Accept"
          tone="success"
          size={74}
          onPress={nc.accept}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 14 },
  incomingLabel: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  answerRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingBottom: 24,
  },
});
