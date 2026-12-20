import React, { useMemo } from 'react';
import { Modal, SafeAreaView } from 'react-native';
import { accountWorkoutCommand, accountWorkoutView } from '../../accountWorkoutAdapter';
import type { Workspace } from '../../accountWorkspace';
import type { SyncCommand } from '../../accountSync';
import type { AppData } from '../../types';
import { useRestTimer } from '../../useRestTimer';
import { Button } from '../../ui';
import { C } from '../../theme';
import { WorkoutScreen } from '../workout/WorkoutScreen';

export function AccountWorkoutScreen({
  workspace,
  save,
  close,
}: {
  workspace: Workspace;
  save: (command: SyncCommand) => Promise<void>;
  close: () => void;
}) {
  const timer = useRestTimer(true);
  const data = useMemo<AppData>(
    () => ({
      workouts: workspace.workouts.map(({ id, value }) => accountWorkoutView(id, value, workspace)),
      exercises: workspace.exercises
        .filter(({ value }) => !value.archived)
        .map(({ id, value }) => ({
          id,
          name: value.name,
          category: workspace.labels.categories[value.category_id]!,
        })),
      routines: [],
      customCategories: [],
      settings: { timerEnabled: true, backupAfterWorkout: false, exerciseDefaultsVersion: 0 },
    }),
    [workspace],
  );
  function cancel() {
    if (window.confirm('Close the workout editor? Changes not queued will be lost.')) close();
  }
  return (
    <Modal visible onRequestClose={cancel}>
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
        <Button label="Back to account sync" kind="ghost" onPress={cancel} />
        <WorkoutScreen
          restTimer={timer}
          onSaved={close}
          account={{
            data,
            save: async (workout) => {
              await save(
                accountWorkoutCommand(workout, workspace, () => globalThis.crypto.randomUUID()),
              );
            },
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}
