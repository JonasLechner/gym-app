import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { SyncCommand, WorkoutVersion } from '../../accountSync';
import { accountWorkoutSave, type Workspace } from '../../accountWorkspace';
import { today } from '../../dates';
import { s } from '../../styles';
import { Button } from '../../ui';

type Item = Workspace['workouts'][number];
const uuid = () => globalThis.crypto.randomUUID();

export function AccountWorkoutEditor({
  item,
  workspace,
  busy,
  save,
  close,
}: {
  item?: Item;
  workspace: Workspace;
  busy: boolean;
  save: (command: SyncCommand) => Promise<void>;
  close: () => void;
}) {
  const [workout, setWorkout] = useState<WorkoutVersion>(
    () =>
      item?.value ?? {
        training_date: today(),
        status: 'draft',
        note: '',
        exercises: [],
      },
  );
  const [error, setError] = useState('');
  const [choosing, setChoosing] = useState(false);
  async function submit(status: WorkoutVersion['status']) {
    try {
      await save(
        accountWorkoutSave(
          { ...workout, status },
          item?.id ?? uuid(),
          item?.revision ?? '0',
          uuid(),
          workspace,
        ),
      );
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not queue workout.');
    }
  }
  const updateEntries = (exercises: WorkoutVersion['exercises']) =>
    setWorkout({ ...workout, exercises });
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{item ? 'Edit account workout' : 'New account workout'}</Text>
      <Text style={s.rowSub}>Training date (YYYY-MM-DD)</Text>
      <TextInput
        style={s.input}
        accessibilityLabel="Training date"
        value={workout.training_date}
        editable={!busy}
        onChangeText={(training_date) => setWorkout({ ...workout, training_date })}
      />
      <TextInput
        style={s.input}
        accessibilityLabel="Workout note"
        placeholder="Workout note"
        value={workout.note ?? ''}
        editable={!busy}
        multiline
        onChangeText={(note) => setWorkout({ ...workout, note })}
      />
      {workout.exercises.map((entry, index) => {
        const updateSets = (sets: typeof entry.sets) =>
          updateEntries(workout.exercises.map((e, i) => (i === index ? { ...e, sets } : e)));
        return (
          <View key={entry.id} style={s.card}>
            <Text style={s.rowTitle}>{workspace.labels.exercises[entry.exercise_id]}</Text>
            {entry.sets.map((set, i) => {
              const patch = (change: Partial<typeof set>) =>
                updateSets(
                  entry.sets.map((prior, j) => (i === j ? { ...prior, ...change } : prior)),
                );
              return (
                <View key={set.id}>
                  <Text style={s.rowSub}>Set {i + 1} · kg / reps</Text>
                  <TextInput
                    style={s.input}
                    accessibilityLabel={`Set ${i + 1} weight in kilograms`}
                    keyboardType="decimal-pad"
                    value={set.weight_kg}
                    editable={!busy}
                    onChangeText={(weight_kg) => patch({ weight_kg })}
                  />
                  <TextInput
                    style={s.input}
                    accessibilityLabel={`Set ${i + 1} reps`}
                    keyboardType="number-pad"
                    value={set.reps}
                    editable={!busy}
                    onChangeText={(reps) => patch({ reps })}
                  />
                  <TextInput
                    style={s.input}
                    accessibilityLabel={`Set ${i + 1} comment`}
                    placeholder="Set comment"
                    value={set.comment ?? ''}
                    editable={!busy}
                    onChangeText={(comment) => patch({ comment })}
                  />
                  <Button
                    label={`Remove set ${i + 1}`}
                    kind="ghost"
                    disabled={busy}
                    onPress={() => updateSets(entry.sets.filter((_, j) => j !== i))}
                  />
                </View>
              );
            })}
            <Button
              label="Add set"
              kind="ghost"
              disabled={busy}
              onPress={() => updateSets([...entry.sets, { id: uuid(), weight_kg: '0', reps: '1' }])}
            />
            <Button
              label="Remove exercise"
              kind="ghost"
              disabled={busy}
              onPress={() => updateEntries(workout.exercises.filter((_, i) => i !== index))}
            />
          </View>
        );
      })}
      <Button
        label={choosing ? 'Close exercise list' : 'Add exercise'}
        kind="ghost"
        disabled={busy}
        onPress={() => setChoosing(!choosing)}
      />
      {choosing &&
        workspace.exercises
          .filter(({ value }) => !value.archived)
          .map(({ id, value }) => (
            <Button
              key={id}
              label={value.name}
              kind="ghost"
              disabled={busy}
              onPress={() => {
                updateEntries([
                  ...workout.exercises,
                  {
                    id: uuid(),
                    exercise_id: id,
                    sets: [{ id: uuid(), weight_kg: '0', reps: '1' }],
                  },
                ]);
                setChoosing(false);
              }}
            />
          ))}
      {error ? (
        <Text style={s.rowSub} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Button
        label="Queue finished workout"
        disabled={busy}
        onPress={() => void submit('finished')}
      />
      {item?.value.status !== 'finished' && (
        <Button
          label="Queue draft"
          kind="ghost"
          disabled={busy}
          onPress={() => void submit('draft')}
        />
      )}
      <Button label="Cancel" kind="ghost" disabled={busy} onPress={close} />
    </View>
  );
}
