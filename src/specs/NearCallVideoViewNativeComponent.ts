/**
 * Contract for a native UI component: a Kotlin view (NearCallVideoView.kt, a TextureView) that React Native
 * places and sizes like any other <View>, but whose pixels are drawn by the GPU from native video
 * frames. Video never passes through JavaScript.
 *
 * Codegen rule: component spec files must end in "NativeComponent".
 */
import type { ViewProps } from 'react-native';
import { codegenNativeComponent } from 'react-native';

export interface NativeProps extends ViewProps {
  /** Which video track this view shows: 'local' (our camera) or 'remote' (the other phone). */
  streamRole?: string;
  /** Mirror horizontally, like a selfie camera. */
  mirror?: boolean;
}

export default codegenNativeComponent<NativeProps>('NearCallVideoView');
