import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { AppState, Platform, Pressable, Text, View } from 'react-native';
import { elapsedRestSeconds, formatRestTime } from '../../restTimer';
import { C } from '../../theme';
import { fs } from './styles';

export function RestTimer({
  startedAt,
  onReset,
  onStop,
}: {
  startedAt: number;
  onReset: () => void;
  onStop: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    refresh();
    const interval = setInterval(refresh, 250);
    if (Platform.OS === 'web') {
      document.addEventListener('visibilitychange', refresh);
      window.addEventListener('focus', refresh);
      return () => {
        clearInterval(interval);
        document.removeEventListener('visibilitychange', refresh);
        window.removeEventListener('focus', refresh);
      };
    }
    const subscription = AppState.addEventListener('change', refresh);
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [startedAt]);
  const time = formatRestTime(elapsedRestSeconds(startedAt, now));
  return (
    <View style={fs.timer} testID="rest-timer">
      <Ionicons name="timer-outline" size={22} color={C.blue} />
      <View style={fs.timerDisplay}>
        <Text style={fs.timerLabel}>REST TIMER</Text>
        <Text
          testID="rest-timer-value"
          accessibilityLabel={`Elapsed rest time ${time}`}
          aria-live="off"
          style={fs.timerText}
        >
          {time}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Reset rest timer"
        onPress={onReset}
        style={({ pressed }) => [fs.timerReset, pressed && { opacity: 0.6 }]}
      >
        <Text style={fs.timerResetText}>Reset</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Stop rest timer"
        onPress={onStop}
        style={fs.timerStop}
      >
        <Ionicons name="close" size={20} color={C.muted} />
      </Pressable>
    </View>
  );
}
