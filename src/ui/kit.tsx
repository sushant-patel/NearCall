/**
 * The app's small set of reusable UI pieces: background, buttons, logo, avatar, pulse rings, pills, banners.
 * Colours and shared styles live in ./theme.ts.
 * Icons come from lucide-react-native and gradients from react-native-svg (both drawn as vectors, so they
 * stay sharp on every screen density). Animations use React Native's built-in Animated API.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, {
  Defs,
  LinearGradient,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import { AlertTriangle, type LucideIcon } from 'lucide-react-native';
import { openAppSettings } from '../permissions';
import type { Problem } from '../call/useNearCall';
import { colors, styles } from './theme';

export { colors, styles }; // screens import everything UI-related from './kit'

// ---------------------------------------------------------------- backgrounds

/** Full-screen dark background with a soft teal glow at the top. Purely decorative. */
export function Backdrop() {
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <RadialGradient id="glow" cx="50%" cy="0%" r="75%">
          <Stop offset="0" stopColor={colors.accent} stopOpacity="0.22" />
          <Stop offset="1" stopColor={colors.bg} stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={colors.bg} />
      <Rect width="100%" height="100%" fill="url(#glow)" />
    </Svg>
  );
}

/** A screen = backdrop + safe-area padding + a vertical stack. */
export function Screen({ children }: { children: ReactNode }) {
  return (
    <View style={styles.screen}>
      <Backdrop />
      <SafeAreaView style={styles.flex}>
        <View style={styles.body}>{children}</View>
      </SafeAreaView>
    </View>
  );
}

/** Fills its parent with a diagonal teal gradient (used behind primary buttons and the logo). */
function AccentGradient() {
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <LinearGradient id="accent" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#5EEAD4" />
          <Stop offset="1" stopColor={colors.accentDeep} />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#accent)" />
    </Svg>
  );
}

// ---------------------------------------------------------------- buttons

type ButtonKind = 'primary' | 'secondary' | 'danger';

/** Full-width button with an optional leading icon. Primary = teal gradient. */
export function Button({
  label,
  icon: Icon,
  onPress,
  kind = 'primary',
  disabled,
  style,
}: {
  label: string;
  icon?: LucideIcon;
  onPress: () => void;
  kind?: ButtonKind;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const fg = kind === 'primary' ? colors.onAccent : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        styles[kind],
        pressed && styles.pressed,
        disabled && styles.dim,
        style,
      ]}
    >
      {kind === 'primary' && <AccentGradient />}
      {Icon && <Icon size={20} color={fg} strokeWidth={2.4} />}
      <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

/** Round call-control button: icon in a circle, label underneath. */
export function RoundButton({
  icon: Icon,
  label,
  onPress,
  active = false,
  tone = 'neutral',
  size = 60,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  /** "active" = the user switched this feature OFF (muted, camera off): shown as a white circle. */
  active?: boolean;
  tone?: 'neutral' | 'danger' | 'success';
  size?: number;
  disabled?: boolean;
}) {
  const bg =
    tone === 'danger'
      ? colors.danger
      : tone === 'success'
      ? colors.success
      : active
      ? colors.text
      : 'rgba(255,255,255,0.14)';
  const fg = tone === 'neutral' && active ? colors.bg : '#FFFFFF';
  return (
    <View style={styles.roundWrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !!disabled, selected: active }}
        onPress={onPress}
        disabled={disabled}
        style={({ pressed }) => [
          styles.round,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: bg,
          },
          pressed && styles.pressed,
          disabled && styles.dim,
        ]}
      >
        <Icon size={size * 0.4} color={fg} strokeWidth={2.2} />
      </Pressable>
      <Text style={styles.roundLabel}>{label}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- identity

/** Rounded-square app logo with the gradient and an icon inside. */
export function Logo({
  icon: Icon,
  size = 96,
}: {
  icon: LucideIcon;
  size?: number;
}) {
  return (
    <View
      style={[
        styles.logo,
        { width: size, height: size, borderRadius: size * 0.3 },
      ]}
    >
      <AccentGradient />
      <Icon size={size * 0.46} color={colors.onAccent} strokeWidth={2.2} />
    </View>
  );
}

/** Circle with the person's initials, e.g. "Pixel 10" → "P1". */
export function Avatar({ name, size = 112 }: { name: string; size?: number }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(w => w[0]?.toUpperCase())
      .join('') || '?';
  return (
    <View
      style={[
        styles.avatar,
        { width: size, height: size, borderRadius: size / 2 },
      ]}
    >
      <Text style={[styles.avatarText, { fontSize: size * 0.34 }]}>
        {initials}
      </Text>
    </View>
  );
}

/**
 * Expanding rings behind its child ("waiting" / "ringing" feel).
 * Uses the native driver, so the animation runs on the UI thread even if JS is busy.
 */
export function Pulse({
  children,
  size,
}: {
  children: ReactNode;
  size: number;
}) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(t, {
        toValue: 1,
        duration: 2200,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop(); // no leaked animation when the screen goes away
  }, [t]);

  const ring = (delay: number) => {
    const p = Animated.modulo(Animated.add(t, delay), 1);
    return (
      <Animated.View
        style={[
          styles.ring,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            opacity: p.interpolate({
              inputRange: [0, 1],
              outputRange: [0.5, 0],
            }),
            transform: [
              {
                scale: p.interpolate({
                  inputRange: [0, 1],
                  outputRange: [1, 1.9],
                }),
              },
            ],
          },
        ]}
      />
    );
  };

  return (
    <View style={[styles.center, { width: size * 2, height: size * 2 }]}>
      {ring(0)}
      {ring(0.5)}
      {children}
    </View>
  );
}

// ---------------------------------------------------------------- status

export function StatusPill({
  text,
  tone = 'accent',
}: {
  text: string;
  tone?: 'accent' | 'warn' | 'muted';
}) {
  const dot =
    tone === 'accent'
      ? colors.accent
      : tone === 'warn'
      ? colors.warn
      : colors.faint;
  return (
    <View style={styles.pill}>
      <View style={[styles.dot, { backgroundColor: dot }]} />
      <Text style={styles.pillText}>{text}</Text>
    </View>
  );
}

/** Red card for errors; shows "Open settings" when a permission is permanently denied. */
export function ProblemBanner({
  problem,
  onClose,
}: {
  problem: Problem;
  onClose: () => void;
}) {
  if (!problem) return null;
  return (
    <View style={styles.problem} accessibilityRole="alert">
      <View style={styles.problemRow}>
        <AlertTriangle size={20} color="#FDA4AF" />
        <Text style={styles.problemText}>{problem.message}</Text>
      </View>
      <View style={styles.row}>
        {problem.blocked && (
          <Button
            label="Open settings"
            onPress={openAppSettings}
            style={styles.flex}
          />
        )}
        <Button
          label="Dismiss"
          kind="secondary"
          onPress={onClose}
          style={styles.flex}
        />
      </View>
    </View>
  );
}
