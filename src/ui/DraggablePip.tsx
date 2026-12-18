/**
 * The small self-view during a call. Drag it anywhere; when released it springs to the nearest corner
 * (inside the given top/bottom limits, so it never covers the header or the call controls).
 *
 * Built with React Native's own PanResponder (finger tracking) + Animated (movement); no extra library.
 * The children (the native video view) are never re-mounted while dragging: only a transform changes.
 */
import { useMemo, useRef, type ReactNode } from 'react';
import {
  Animated,
  PanResponder,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';

export const PIP_WIDTH = 112;
export const PIP_HEIGHT = 168;
const MARGIN = 16;

export function DraggablePip({
  children,
  minY,
  maxY,
}: {
  children: ReactNode;
  /** highest allowed top edge (below the header) */
  minY: number;
  /** lowest allowed top edge (above the controls) */
  maxY: number;
}) {
  const { width } = useWindowDimensions();
  const left = MARGIN;
  const right = width - PIP_WIDTH - MARGIN;
  const bottom = Math.max(minY, maxY);

  // Start in the top-right corner.
  const resting = useRef({ x: right, y: minY });
  const pos = useRef(new Animated.ValueXY(resting.current)).current;

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          // Movement is measured from where the PiP currently rests.
          pos.setOffset(resting.current);
          pos.setValue({ x: 0, y: 0 });
        },
        onPanResponderMove: Animated.event([null, { dx: pos.x, dy: pos.y }], {
          useNativeDriver: false,
        }),
        onPanResponderRelease: (_, g) => {
          pos.flattenOffset();
          const x = resting.current.x + g.dx + PIP_WIDTH / 2;
          const y = resting.current.y + g.dy + PIP_HEIGHT / 2;
          // Snap to the closest corner.
          const target = {
            x: x < width / 2 ? left : right,
            y: y < (minY + bottom + PIP_HEIGHT) / 2 ? minY : bottom,
          };
          resting.current = target;
          Animated.spring(pos, {
            toValue: target,
            friction: 7,
            tension: 60,
            useNativeDriver: false,
          }).start();
        },
      }),
    [pos, width, left, right, minY, bottom],
  );

  return (
    <Animated.View
      {...responder.panHandlers}
      style={[styles.pip, { transform: pos.getTranslateTransform() }]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  pip: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: PIP_WIDTH,
    height: PIP_HEIGHT,
    borderRadius: 20,
    overflow: 'hidden', // rounds the video's corners (works because the video is a TextureView)
    backgroundColor: '#11182A',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.28)',
    elevation: 10,
  },
});
