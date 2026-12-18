import { StyleSheet, Text, View } from 'react-native';
import { Wifi, X } from 'lucide-react-native';
import type { NearCallApi } from '../call/useNearCall';
import {
  Button,
  ProblemBanner,
  Pulse,
  Screen,
  StatusPill,
  colors,
  styles,
} from '../ui/kit';
import { ConnectedView } from './ConnectedView';

/** Host side: shows the room code and waits; once a Client joins, shows who is connected. */
export function HostScreen({ nc }: { nc: NearCallApi }) {
  if (nc.net.state === 'connected') {
    return <ConnectedView nc={nc} leaveLabel="Stop hosting" />;
  }

  const code = nc.hostInfo?.roomId ?? '------';
  return (
    <Screen>
      <StatusPill text="Waiting for the other phone…" tone="warn" />
      <View style={[styles.center, local.waiting]}>
        <Pulse size={76}>
          <View style={local.waitIcon}>
            <Wifi size={34} color={colors.accent} strokeWidth={2.2} />
          </View>
        </Pulse>
      </View>
      <Text style={[styles.title, styles.centerText]}>Your room is open</Text>
      <Text style={[styles.subtitle, styles.centerText]}>
        On the other phone tap “Join a call”, pick this phone and type the code.
      </Text>

      <View style={[styles.card, local.codeCard]}>
        <Text style={styles.label}>Room code</Text>
        <View
          style={local.digits}
          accessibilityLabel={`Room code ${code.split('').join(' ')}`}
        >
          {code.split('').map((d, i) => (
            <View key={i} style={local.digit}>
              <Text style={local.digitText}>{d}</Text>
            </View>
          ))}
        </View>
        {nc.hostInfo && (
          <Text style={styles.small}>
            Not in their list? Address {nc.hostInfo.ip} : {nc.hostInfo.port}
          </Text>
        )}
      </View>

      {!!nc.net.detail && !nc.net.detail.startsWith('listening') && (
        <Text style={[styles.small, styles.centerText]}>
          Last phone left: {nc.net.detail}
        </Text>
      )}
      <ProblemBanner problem={nc.problem} onClose={nc.clearProblem} />
      <View style={styles.spacer} />
      <Button
        icon={X}
        label="Stop hosting"
        kind="secondary"
        onPress={nc.leave}
      />
    </Screen>
  );
}

const local = StyleSheet.create({
  waiting: { marginTop: -8, marginBottom: -8 },
  waitIcon: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#0F2A2C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeCard: { alignItems: 'center', paddingVertical: 22, gap: 14 },
  digits: { flexDirection: 'row', gap: 8 },
  digit: {
    width: 46,
    height: 60,
    borderRadius: 14,
    backgroundColor: 'rgba(45,212,191,0.08)',
    borderWidth: 1.5,
    borderColor: 'rgba(45,212,191,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  digitText: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
});
