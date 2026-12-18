import { StyleSheet, Text, View } from 'react-native';
import { LogOut, ShieldCheck, Video } from 'lucide-react-native';
import type { NearCallApi } from '../call/useNearCall';
import {
  Avatar,
  Button,
  ProblemBanner,
  Screen,
  StatusPill,
  colors,
  styles,
} from '../ui/kit';

/** Shown on BOTH phones once they are connected (before a call): who is on the other side + "Start call". */
export function ConnectedView({
  nc,
  leaveLabel,
}: {
  nc: NearCallApi;
  leaveLabel: string;
}) {
  return (
    <Screen>
      <StatusPill text="Connected" />
      <View style={[styles.spacer, styles.center, local.gap]}>
        <Avatar name={nc.net.peerName} size={128} />
        <Text style={styles.title}>{nc.net.peerName}</Text>
        <View style={local.secure}>
          <ShieldCheck size={16} color={colors.accent} />
          <Text style={styles.small}>Direct link on this network</Text>
        </View>
        <Text style={[styles.subtitle, styles.centerText]}>
          Either phone can start the call.
        </Text>
      </View>
      <ProblemBanner problem={nc.problem} onClose={nc.clearProblem} />
      <Button icon={Video} label="Start video call" onPress={nc.startCall} />
      <Button
        icon={LogOut}
        label={leaveLabel}
        kind="secondary"
        onPress={nc.leave}
      />
    </Screen>
  );
}

const local = StyleSheet.create({
  gap: { gap: 12 },
  secure: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
