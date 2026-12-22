import React from 'react';
import { StyleSheet } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;
const SETTLE = { duration: 200 };

interface Props {
  uri: string;
  width: number;
  height: number;
  /** Tells the gallery to stop paging while the photo is zoomed in. */
  onZoomChange: (zoomed: boolean) => void;
  onError: () => void;
}

// Pinch to zoom, drag to look around, double tap to zoom in or back out.
export default function ZoomableImage({ uri, width, height, onZoomChange, onError }: Props) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);
  const [zoomed, setZoomed] = React.useState(false);

  const report = (z: boolean) => {
    setZoomed(z);
    onZoomChange(z);
  };

  const clamp = (v: number, s: number, size: number) => {
    'worklet';
    const max = ((s - 1) * size) / 2;
    return Math.min(max, Math.max(-max, v));
  };

  const reset = () => {
    'worklet';
    scale.value = withTiming(1, SETTLE);
    savedScale.value = 1;
    tx.value = withTiming(0, SETTLE);
    ty.value = withTiming(0, SETTLE);
    savedTx.value = 0;
    savedTy.value = 0;
    runOnJS(report)(false);
  };

  const pinch = Gesture.Pinch()
    .onUpdate(e => {
      scale.value = Math.min(MAX_SCALE, Math.max(0.8, savedScale.value * e.scale));
    })
    .onEnd(() => {
      if (scale.value <= 1.05) {
        reset();
      } else {
        savedScale.value = scale.value;
        tx.value = withTiming(clamp(tx.value, scale.value, width), SETTLE);
        ty.value = withTiming(clamp(ty.value, scale.value, height), SETTLE);
        savedTx.value = clamp(tx.value, scale.value, width);
        savedTy.value = clamp(ty.value, scale.value, height);
        runOnJS(report)(true);
      }
    });

  // Dragging only works while zoomed, so swiping between photos stays normal.
  const pan = Gesture.Pan()
    .enabled(zoomed)
    .averageTouches(true)
    .onUpdate(e => {
      tx.value = clamp(savedTx.value + e.translationX, scale.value, width);
      ty.value = clamp(savedTy.value + e.translationY, scale.value, height);
    })
    .onEnd(() => {
      savedTx.value = tx.value;
      savedTy.value = ty.value;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (savedScale.value > 1) {
        reset();
      } else {
        scale.value = withTiming(DOUBLE_TAP_SCALE, SETTLE);
        savedScale.value = DOUBLE_TAP_SCALE;
        runOnJS(report)(true);
      }
    });

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, doubleTap)}>
      <Animated.View style={[{ width, height }, styles.center, style]}>
        <ExpoImage
          source={{ uri }}
          style={{ width, height }}
          contentFit="contain"
          cachePolicy="memory-disk"
          onError={onError}
        />
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  center: { justifyContent: 'center', alignItems: 'center' },
});
