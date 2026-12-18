import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  ArrowLeft,
  Check,
  Keyboard,
  Link,
  ScanSearch,
  Smartphone,
  WifiOff,
} from 'lucide-react-native';
import type { FoundHost, NearCallApi } from '../call/useNearCall';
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

/**
 * Client side. Three states:
 *  connected → the shared ConnectedView;  reconnecting → "connection lost" view;
 *  otherwise → pick a Host (found by NSD, or typed by hand) + type the 6-digit room code.
 */
export function JoinScreen({ nc }: { nc: NearCallApi }) {
  const [selected, setSelected] = useState<FoundHost | null>(null);
  const [manual, setManual] = useState(false);
  const [ip, setIp] = useState('');
  const [port, setPort] = useState('8888');
  const [room, setRoom] = useState('');

  if (nc.net.state === 'connected') {
    return <ConnectedView nc={nc} leaveLabel="Disconnect" />;
  }

  if (nc.reconnecting) {
    return (
      <Screen>
        <StatusPill
          text={`Reconnecting · attempt ${nc.reconnecting.attempt}`}
          tone="warn"
        />
        <View style={[styles.spacer, styles.center, local.gap]}>
          <Pulse size={76}>
            <View style={local.circleIcon}>
              <WifiOff size={32} color={colors.warn} />
            </View>
          </Pulse>
          <Text style={styles.title}>Connection lost</Text>
          <Text style={[styles.subtitle, styles.centerText]}>
            Trying to reach {nc.net.peerName || 'the Host'} again. Keep both
            phones on the same Wi-Fi.
          </Text>
        </View>
        <Button
          icon={ArrowLeft}
          label="Stop and go back"
          kind="secondary"
          onPress={nc.leave}
        />
      </Screen>
    );
  }

  const connecting = nc.net.state === 'connecting' || nc.busy;
  const target = manual ? { ip: ip.trim(), port: Number(port) } : selected;
  const canJoin = !!target && /^\d{6}$/.test(room) && !connecting;

  return (
    <Screen>
      <Text style={styles.title}>Join a call</Text>
      <ScrollView
        contentContainerStyle={local.list}
        keyboardShouldPersistTaps="handled"
      >
        {manual ? (
          <>
            <Text style={styles.label}>Host address</Text>
            <View style={styles.row}>
              <TextInput
                style={[styles.input, styles.flex]}
                value={ip}
                onChangeText={setIp}
                placeholder="192.168.1.35"
                placeholderTextColor={colors.faint}
                keyboardType="numeric"
                accessibilityLabel="Host IP address"
              />
              <TextInput
                style={[styles.input, local.port]}
                value={port}
                onChangeText={setPort}
                placeholder="8888"
                placeholderTextColor={colors.faint}
                keyboardType="number-pad"
                accessibilityLabel="Port"
              />
            </View>
          </>
        ) : (
          <>
            <Text style={styles.label}>Phones hosting nearby</Text>
            {nc.found.length === 0 && (
              <View style={[styles.card, local.searching]}>
                <ScanSearch size={30} color={colors.accent} />
                <Text style={[styles.small, styles.centerText]}>
                  Searching this network… keep the Host’s room screen open.
                </Text>
              </View>
            )}
            {nc.found.map(h => (
              <HostRow
                key={h.name}
                host={h}
                selected={selected?.name === h.name}
                onPress={() => setSelected(h)}
              />
            ))}
          </>
        )}

        <Pressable
          onPress={() => setManual(!manual)}
          accessibilityRole="button"
          style={local.linkRow}
        >
          {manual ? (
            <ScanSearch size={16} color={colors.accent} />
          ) : (
            <Keyboard size={16} color={colors.accent} />
          )}
          <Text style={local.link}>
            {manual
              ? 'Search automatically'
              : 'Can’t see it? Enter the address'}
          </Text>
        </Pressable>

        <Text style={styles.label}>Room code</Text>
        <TextInput
          style={[styles.input, local.code]}
          value={room}
          onChangeText={t => setRoom(t.replace(/\D/g, ''))}
          placeholder="••••••"
          placeholderTextColor={colors.faint}
          keyboardType="number-pad"
          maxLength={6}
          accessibilityLabel="6-digit room code"
        />
        <ProblemBanner problem={nc.problem} onClose={nc.clearProblem} />
      </ScrollView>
      <Button
        icon={Link}
        label={connecting ? 'Connecting…' : 'Join'}
        onPress={() => target && nc.join(target.ip, target.port, room)}
        disabled={!canJoin}
      />
      <Button
        icon={ArrowLeft}
        label="Back"
        kind="secondary"
        onPress={nc.leave}
      />
    </Screen>
  );
}

/** One discovered Host in the list (radio-button style). */
function HostRow({
  host,
  selected,
  onPress,
}: {
  host: FoundHost;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={[styles.card, local.hostRow, selected && local.selected]}
    >
      <View style={local.phoneIcon}>
        <Smartphone size={22} color={colors.accent} />
      </View>
      <View style={styles.flex}>
        <Text style={local.hostName}>
          {host.name.replace(/^NearCall /, '')}
        </Text>
        <Text style={styles.small}>
          {host.ip} : {host.port}
        </Text>
      </View>
      <View style={[local.radio, selected && local.radioOn]}>
        {selected && (
          <Check size={14} color={colors.onAccent} strokeWidth={3} />
        )}
      </View>
    </Pressable>
  );
}

const local = StyleSheet.create({
  gap: { gap: 12 },
  list: { gap: 12, paddingBottom: 8 },
  circleIcon: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: 'rgba(251,191,36,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searching: { alignItems: 'center', paddingVertical: 26 },
  hostRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  selected: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  phoneIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostName: { color: colors.text, fontSize: 17, fontWeight: '700' },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.faint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { borderColor: colors.accent, backgroundColor: colors.accent },
  port: { width: 96 },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  link: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  code: {
    fontSize: 28,
    letterSpacing: 12,
    textAlign: 'center',
    fontWeight: '800',
  },
});
