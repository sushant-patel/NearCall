/**
 * Android runtime permissions, asked at the moment they are needed (never all at app start):
 *   Host / Join        → local network (Android 17+) and notifications (optional, Android 13+)
 *   Start / accept call → camera + microphone
 * Each request ends as 'granted', 'denied' (can ask again) or 'blocked' (only the Settings page can fix it).
 */
import {
  Linking,
  PermissionsAndroid,
  Platform,
  type Permission,
} from 'react-native';

export type PermissionOutcome = 'granted' | 'denied' | 'blocked';

const { PERMISSIONS, RESULTS } = PermissionsAndroid;

export const MEDIA_PERMISSIONS: Permission[] = [
  PERMISSIONS.CAMERA,
  PERMISSIONS.RECORD_AUDIO,
];

/** Android 17 (API 37) added a runtime permission for ANY local-network traffic. Older versions don't have it. */
export function localNetworkPermissions(): Permission[] {
  return Platform.OS === 'android' && Number(Platform.Version) >= 37
    ? [PERMISSIONS.ACCESS_LOCAL_NETWORK]
    : [];
}

/**
 * 'blocked' = the user chose "Don't ask again" (or denied twice): Android will no longer show the dialog,
 * so the only way back is the app's system settings page.
 */
export async function requestPermissions(
  permissions: Permission[],
): Promise<PermissionOutcome> {
  if (permissions.length === 0) return 'granted';
  const result = await PermissionsAndroid.requestMultiple(permissions);
  const values = permissions.map(p => result[p]);
  if (values.every(v => v === RESULTS.GRANTED)) return 'granted';
  if (values.some(v => v === RESULTS.NEVER_ASK_AGAIN)) return 'blocked';
  return 'denied';
}

/** Android 13+: allows the "call in progress" notification to be visible. Optional: calls work without it. */
export function notificationPermissions(): Permission[] {
  return Platform.OS === 'android' && Number(Platform.Version) >= 33
    ? [PERMISSIONS.POST_NOTIFICATIONS]
    : [];
}

export const openAppSettings = () => Linking.openSettings();
