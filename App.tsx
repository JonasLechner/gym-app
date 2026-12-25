import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, SafeAreaView, Text, View } from 'react-native';
import { C } from './src/theme';
import { s } from './src/styles';
import { StoreProvider, useStore } from './src/store';
import { ExercisesScreen } from './src/features/exercises/ExercisesScreen';
import { HistoryScreen } from './src/features/history/HistoryScreen';
import { MoreScreen } from './src/features/more/MoreScreen';
import { ProgressScreen } from './src/features/progress/ProgressScreen';
import { HostedWorkout } from './src/features/workout/HostedWorkout';
import { WorkoutScreen } from './src/features/workout/WorkoutScreen';
import { useRestTimer } from './src/useRestTimer';

type Tab = 'Workout' | 'History' | 'Exercises' | 'Progress' | 'More';
const tabIcons: Record<Tab, keyof typeof Ionicons.glyphMap> = {
  Workout: 'barbell',
  History: 'calendar',
  Exercises: 'list',
  Progress: 'stats-chart',
  More: 'ellipsis-horizontal',
};
function Shell() {
  const { ready, data } = useStore();
  const [tab, setTab] = useState<Tab>('Workout');
  const restTimer = useRestTimer(ready && data.settings.timerEnabled);
  if (!ready)
    return (
      <View style={[s.screen, s.center]}>
        <Text style={s.loading}>LIFTNOTES</Text>
      </View>
    );
  const localWorkout = (
    <WorkoutScreen
      restTimer={restTimer}
      onSaved={() => {
        restTimer.stop();
        setTab('History');
      }}
    />
  );
  const accountsEnabled =
    Platform.OS === 'web' && process.env.EXPO_PUBLIC_ACCOUNT_SYNC_PREVIEW === '1';
  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {tab === 'Workout' &&
          (accountsEnabled ? <HostedWorkout local={localWorkout} /> : localWorkout)}
        {tab === 'History' &&
          (accountsEnabled ? (
            <HostedWorkout key="history" history local={<HistoryScreen />} />
          ) : (
            <HistoryScreen />
          ))}
        {tab === 'Exercises' &&
          (accountsEnabled ? (
            <HostedWorkout key="exercises" local={<ExercisesScreen />}>
              <ExercisesScreen />
            </HostedWorkout>
          ) : (
            <ExercisesScreen />
          ))}
        {tab === 'Progress' &&
          (accountsEnabled ? (
            <HostedWorkout key="progress" local={<ProgressScreen />}>
              <ProgressScreen />
            </HostedWorkout>
          ) : (
            <ProgressScreen />
          ))}
        {tab === 'More' && <MoreScreen />}
      </KeyboardAvoidingView>
      <View style={s.tabs}>
        {(Object.keys(tabIcons) as Tab[]).map((t) => (
          <Pressable key={t} style={s.tab} onPress={() => setTab(t)}>
            <Ionicons name={tabIcons[t]} size={22} color={tab === t ? C.blue : C.muted} />
            <Text style={[s.tabLabel, tab === t && { color: C.blue }]}>{t}</Text>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}
export default function App() {
  return (
    <GestureHandlerRootView style={s.flex}>
      <StoreProvider>
        <StatusBar style="light" />
        <Shell />
      </StoreProvider>
    </GestureHandlerRootView>
  );
}
