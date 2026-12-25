import React, { useState } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import type { QueuedCommand, SyncCommand } from '../../accountSync';
import {
  createAccountExercise,
  exerciseEdit,
  workoutNoteEdit,
  type Workspace,
} from '../../accountWorkspace';
import { s } from '../../styles';
import { Button } from '../../ui';
import { AccountWorkoutScreen } from './AccountWorkoutScreen';
import { AccountWorkoutEditor } from './AccountWorkoutEditor';

type Edit =
  | { kind: 'workout'; item: Workspace['workouts'][number] }
  | { kind: 'exercise'; item: Workspace['exercises'][number] };

export function WorkspaceEditor({
  workspace,
  queued,
  busy,
  save,
}: {
  workspace: Workspace;
  queued: QueuedCommand[];
  busy: boolean;
  save: (command: SyncCommand) => Promise<void>;
}) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const [workoutEditor, setWorkoutEditor] = useState<Workspace['workouts'][number] | 'new' | null>(
    null,
  );
  const [logWorkout, setLogWorkout] = useState(false);
  const [creatingExercise, setCreatingExercise] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [text, setText] = useState('');
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState('');
  function pending(kind: Edit['kind'], id: string) {
    return queued.find(({ command }) =>
      command.kind === 'workout'
        ? kind === 'workout' && command.payload.workout_id === id
        : kind === 'exercise' && command.payload.exercise_id === id,
    )?.command;
  }
  function open(next: Edit) {
    setText(next.kind === 'workout' ? (next.item.value.note ?? '') : next.item.value.name);
    setArchived(next.kind === 'exercise' && next.item.value.archived);
    setError('');
    setEdit(next);
  }
  async function submit() {
    if (!edit || busy || pending(edit.kind, edit.item.id)) return;
    try {
      const id = globalThis.crypto.randomUUID();
      await save(
        edit.kind === 'workout'
          ? workoutNoteEdit(edit.item, text, id)
          : exerciseEdit(edit.item, text, archived, id),
      );
      setEdit(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not queue the edit.');
    }
  }
  if (workoutEditor)
    return (
      <AccountWorkoutEditor
        item={workoutEditor === 'new' ? undefined : workoutEditor}
        workspace={workspace}
        busy={busy}
        save={async (command) => {
          if (command.kind === 'workout' && command.payload.operation === 'upsert') {
            const payload = command.payload;
            if (
              queued.some(
                ({ command: prior }) =>
                  prior.kind === 'workout' &&
                  prior.payload.operation === 'upsert' &&
                  prior.payload.workout.training_date === payload.workout.training_date,
              )
            )
              throw new Error('An edit for that workout date is already queued.');
          }
          await save(command);
        }}
        close={() => setWorkoutEditor(null)}
      />
    );
  if (edit)
    return (
      <View style={s.card}>
        <Text style={s.cardTitle}>
          {edit.kind === 'workout' ? 'Edit workout note' : 'Edit exercise'}
        </Text>
        <TextInput
          style={s.input}
          accessibilityLabel={edit.kind === 'workout' ? 'Workout note' : 'Exercise name'}
          value={text}
          onChangeText={setText}
          editable={!busy}
          multiline={edit.kind === 'workout'}
        />
        {edit.kind === 'exercise' && (
          <View>
            <Text style={s.rowTitle}>Archived</Text>
            <Switch
              accessibilityLabel="Archived"
              value={archived}
              onValueChange={setArchived}
              disabled={busy}
            />
          </View>
        )}
        {error ? (
          <Text style={s.rowSub} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        <Button
          label="Save to offline queue"
          disabled={busy || !!pending(edit.kind, edit.item.id)}
          onPress={() => void submit()}
        />
        <Button label="Cancel" kind="ghost" disabled={busy} onPress={() => setEdit(null)} />
      </View>
    );
  return (
    <>
      <Text style={s.overline}>ACCOUNT WORKOUTS</Text>
      <Button label="Open Workout screen" disabled={busy} onPress={() => setLogWorkout(true)} />
      {logWorkout && (
        <AccountWorkoutScreen
          workspace={workspace}
          save={save}
          close={() => setLogWorkout(false)}
        />
      )}
      <Button label="New account workout" disabled={busy} onPress={() => setWorkoutEditor('new')} />
      {queued.map(({ command }) =>
        command.kind === 'workout' &&
        command.payload.operation === 'upsert' &&
        command.payload.base_revision === '0' &&
        !workspace.workouts.some(({ id }) => id === command.payload.workout_id) ? (
          <Text key={command.payload.mutation_id} style={s.rowSub}>
            {command.payload.workout.training_date.split('-').reverse().join('.')} · New workout
            queued
          </Text>
        ) : null,
      )}
      {workspace.workouts.map((item) => {
        const command = pending('workout', item.id);
        const note =
          command?.kind === 'workout' && command.payload.operation === 'upsert'
            ? command.payload.workout.note
            : item.value.note;
        return (
          <View key={item.id} style={s.card}>
            <Text style={s.rowTitle}>
              {item.value.training_date.split('-').reverse().join('.')} · {item.value.status}
            </Text>
            {note ? <Text style={s.rowSub}>{note}</Text> : null}
            <Button
              label={command ? 'Edit queued' : 'Edit workout'}
              kind="ghost"
              disabled={busy || !!command}
              onPress={() => setWorkoutEditor(item)}
            />
          </View>
        );
      })}
      <Text style={s.overline}>ACCOUNT EXERCISES</Text>
      {creatingExercise ? (
        <View style={s.card}>
          <Text style={s.cardTitle}>New account exercise</Text>
          <TextInput
            style={s.input}
            accessibilityLabel="Exercise name"
            value={text}
            onChangeText={setText}
            editable={!busy}
          />
          <Text style={s.rowSub}>Choose a category</Text>
          {Object.entries(workspace.labels.categories).map(([id, name]) => (
            <Button
              key={id}
              label={categoryId === id ? `${name} (selected)` : name}
              kind="ghost"
              disabled={busy}
              onPress={() => setCategoryId(id)}
            />
          ))}
          {error ? (
            <Text style={s.rowSub} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <Button
            label="Queue exercise"
            disabled={busy || !categoryId || !text.trim()}
            onPress={async () => {
              try {
                await save(
                  createAccountExercise(
                    workspace,
                    text,
                    categoryId,
                    globalThis.crypto.randomUUID(),
                    globalThis.crypto.randomUUID(),
                  ),
                );
                setCreatingExercise(false);
              } catch (reason) {
                setError(reason instanceof Error ? reason.message : 'Could not queue exercise.');
              }
            }}
          />
          <Button
            label="Cancel"
            kind="ghost"
            disabled={busy}
            onPress={() => setCreatingExercise(false)}
          />
        </View>
      ) : (
        <Button
          label="New account exercise"
          disabled={busy}
          onPress={() => {
            setText('');
            setError('');
            setCategoryId('');
            setCreatingExercise(true);
          }}
        />
      )}
      {queued.map(({ command }) =>
        command.kind === 'exercise' &&
        command.payload.base_revision === '0' &&
        !workspace.exercises.some(({ id }) => id === command.payload.exercise_id) ? (
          <Text key={command.payload.mutation_id} style={s.rowSub}>
            {command.payload.exercise.name} · New exercise queued
          </Text>
        ) : null,
      )}
      {workspace.exercises.map((item) => {
        const command = pending('exercise', item.id);
        const value = command?.kind === 'exercise' ? command.payload.exercise : item.value;
        return (
          <View key={item.id} style={s.card}>
            <Text style={s.rowTitle}>
              {value.name}
              {value.archived ? ' · Archived' : ''}
            </Text>
            <Button
              label={command ? 'Edit queued' : 'Edit exercise'}
              kind="ghost"
              disabled={busy || !!command}
              onPress={() => open({ kind: 'exercise', item })}
            />
          </View>
        );
      })}
    </>
  );
}
