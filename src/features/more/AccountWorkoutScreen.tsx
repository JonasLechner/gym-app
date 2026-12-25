import React, { useMemo } from 'react';
import { accountWorkoutCommand, accountWorkoutView } from '../../accountWorkoutAdapter';
import { createAccountExercise, exerciseEdit, type Workspace } from '../../accountWorkspace';
import { ScopedStore, type Store } from '../../store';
import { exerciseNameKey } from '../../exercises';
import { BUILT_IN_CATEGORIES } from '../../categories';
import type { SyncCommand } from '../../accountSync';
import type { AppData } from '../../types';
import { C } from '../../theme';

export function AccountWorkoutScreen({
  workspace,
  save,
  children,
  syncStatus,
  refreshAccount,
}: {
  syncStatus?: string;
  refreshAccount?: () => void;
  workspace: Workspace;
  save: (command: SyncCommand) => Promise<void>;
  children: React.ReactNode;
}) {
  const data = useMemo<AppData>(
    () => ({
      workouts: workspace.workouts.map(({ id, value }) => accountWorkoutView(id, value, workspace)),
      exercises: workspace.exercises
        .filter(({ value }) => !value.archived)
        .map(({ id, value, aliases }) => ({
          id,
          aliases,
          customized: true,
          name: value.name,
          category: workspace.labels.categories[value.category_id]!,
        })),
      routines: [],
      customCategories: Object.entries(workspace.labels.categories).map(([id, name]) => ({
        id,
        name,
        color: BUILT_IN_CATEGORIES.find((item) => item.name === name)?.color ?? C.blue,
      })),
      settings: { timerEnabled: true, backupAfterWorkout: false, exerciseDefaultsVersion: 0 },
    }),
    [workspace],
  );
  const account = {
    data,
    save: async (workout: AppData['workouts'][number]) => {
      await save(accountWorkoutCommand(workout, workspace, () => globalThis.crypto.randomUUID()));
    },
    remove: async (id: string) => {
      const existing = workspace.workouts.find((item) => item.id === id);
      if (!existing) throw new Error('Refresh History before deleting this workout.');
      await save({
        kind: 'workout',
        payload: {
          workout_id: id,
          operation: 'delete',
          base_revision: existing.revision,
          mutation_id: globalThis.crypto.randomUUID(),
        },
      });
    },
  };
  const uuid = () => globalThis.crypto.randomUUID();
  const categoryId = (category: string) => {
    const match = data.customCategories.find((item) => item.name === category);
    if (!match) throw new Error('Choose an account category.');
    return match.id;
  };
  const unsupported = (): never => {
    throw new Error('This action is unavailable in account mode.');
  };
  const scoped: Store = {
    ready: true,
    data,
    account,
    syncStatus,
    refreshAccount,
    createAccountExercise: async (name, category) =>
      save(createAccountExercise(workspace, name, categoryId(category), uuid(), uuid())),
    updateExercise: async (original, changes) => {
      const item = workspace.exercises.find(({ id }) => id === original.id);
      if (
        !item ||
        item.value.name !== original.name ||
        workspace.labels.categories[item.value.category_id] !== original.category
      )
        throw new Error('Exercise changed. Reopen it before editing.');
      if (
        workspace.exercises.some(
          (other) =>
            other.id !== item.id &&
            [other.value.name, ...(other.aliases ?? [])].some(
              (name) => exerciseNameKey(name) === exerciseNameKey(changes.name),
            ),
        )
      )
        throw new Error('That name is already in use or reserved.');
      await save(
        exerciseEdit(
          { ...item, value: { ...item.value, category_id: categoryId(changes.category) } },
          changes.name,
          false,
          uuid(),
        ),
      );
    },
    deleteExercise: (id) => {
      const item = workspace.exercises.find((entry) => entry.id === id);
      if (item)
        void save(exerciseEdit(item, item.value.name, true, uuid())).catch((error) =>
          window.alert(String(error)),
        );
    },
    saveWorkout: unsupported,
    deleteWorkout: unsupported,
    addExercise: unsupported,
    addCategory: unsupported,
    updateSettings: unsupported,
    setRoutines: unsupported,
    importCsv: unsupported,
    replaceData: unsupported,
  };
  return <ScopedStore value={scoped}>{children}</ScopedStore>;
}
