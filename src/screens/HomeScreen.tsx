import { StyleSheet, Text, View } from 'react-native';
import {
  Lock,
  RadioTower,
  ScanSearch,
  Video,
  WifiOff,
  type LucideIcon,
} from 'lucide-react-native';
import type { NearCallApi } from '../call/useNearCall';
import { Button, Logo, ProblemBanner, Screen, colors, styles } from '../ui/kit';

/** First screen: choose to Host (be the server) or Join (be the client). */
export function HomeScreen({ nc }: { nc: NearCallApi }) {
  return (
    <Screen>
      <View style={[styles.spacer, styles.center, local.hero]}>
        <Logo icon={Video} size={104} />
        <Text style={[styles.title, local.brand]}>NearCall</Text>
        <Text style={[styles.subtitle, styles.centerText]}>
          Face-to-face video calls between two phones on the same Wi-Fi or
          hotspot.
        </Text>
        <View style={local.features}>
          <Feature icon={WifiOff} text="No internet" />
          <Feature icon={RadioTower} text="Phone to phone" />
          <Feature icon={Lock} text="Encrypted" />
        </View>
      </View>
      <ProblemBanner problem={nc.problem} onClose={nc.clearProblem} />
      <Button
        icon={RadioTower}
        label="Host a call"
        onPress={nc.startHosting}
        disabled={nc.busy}
      />
      <Button
        icon={ScanSearch}
        label="Join a call"
        kind="secondary"
        onPress={nc.startJoining}
        disabled={nc.busy}
      />
      <Text style={[styles.small, styles.centerText]}>
        One phone hosts, the other joins with the room code.
      </Text>
    </Screen>
  );
}

function Feature({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <View style={local.feature}>
      <View style={local.featureIcon}>
        <Icon size={20} color={colors.accent} strokeWidth={2.2} />
      </View>
      <Text style={local.featureText}>{text}</Text>
    </View>
  );
}

const local = StyleSheet.create({
  hero: { gap: 14 },
  brand: { fontSize: 38, marginTop: 10 },
  features: { flexDirection: 'row', gap: 22, marginTop: 18 },
  feature: { alignItems: 'center', gap: 8 },
  featureIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureText: { color: colors.muted, fontSize: 12, fontWeight: '600' },
});
