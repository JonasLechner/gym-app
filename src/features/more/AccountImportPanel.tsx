import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { planAccountImport } from '../../accountImport';
import type { SyncCommand } from '../../accountSync';
import { accountWorkoutSave, createAccountExercise, type Workspace } from '../../accountWorkspace';
import { s } from '../../styles';
import { Button } from '../../ui';

const uuid = () => globalThis.crypto.randomUUID();
export function AccountImportPanel({
  workspace,
  busy,
  enqueue,
}: {
  workspace: Workspace;
  busy: boolean;
  enqueue: (commands: SyncCommand[]) => Promise<number>;
}) {
  const [plan, setPlan] = useState<ReturnType<typeof planAccountImport> | null>(null);
  const [status, setStatus] = useState('');
  async function load(file: File) {
    setPlan(null);
    setStatus('Reading backup…');
    try {
      setPlan(planAccountImport(JSON.parse(await file.text()), workspace, uuid));
      setStatus('');
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'Could not read the backup.');
    }
  }
  async function queue(includeConflicts: boolean) {
    if (!plan) return;
    try {
      const workouts = includeConflicts
        ? plan.conflicts.map(({ incoming }) => incoming)
        : plan.additions;
      // Conflicting dates are submitted as independent creations, never as replacements.
      const validationWorkspace = includeConflicts ? { ...workspace, workouts: [] } : workspace;
      const commands = workouts.map((workout) =>
        accountWorkoutSave(workout, uuid(), '0', uuid(), validationWorkspace),
      );
      const count = await enqueue(commands);
      setPlan(null);
      setStatus(
        `${count} of ${commands.length} workouts queued. Refresh before retrying any remainder.`,
      );
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'Could not queue the import.');
    }
  }
  async function queueSuggestedExercises() {
    if (!plan) return;
    try {
      const commands = plan.suggestedExercises.map(({ name, categoryId }) =>
        createAccountExercise(workspace, name, categoryId, uuid(), uuid()),
      );
      const count = await enqueue(commands);
      setPlan(null);
      setStatus(
        `${count} of ${commands.length} exercises queued. Upload them, then choose the backup again to recheck blocked workouts.`,
      );
    } catch (reason) {
      setStatus(reason instanceof Error ? reason.message : 'Could not queue missing exercises.');
    }
  }
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>Import workout backup</Text>
      <Text style={s.rowSub}>
        Choose a LiftNotes JSON backup. This does not change the local-only app.
      </Text>
      <Button
        label="Choose JSON backup"
        kind="ghost"
        disabled={busy}
        onPress={() => {
          const picker = document.createElement('input');
          picker.type = 'file';
          picker.accept = '.json,application/json';
          picker.onchange = () => {
            const file = picker.files?.[0];
            if (file) void load(file);
          };
          picker.click();
        }}
      />
      {plan && (
        <>
          <Text style={s.rowTitle}>
            {plan.additions.length} new · {plan.duplicates} duplicates · {plan.conflicts.length}{' '}
            differing · {plan.blocked.length} blocked
          </Text>
          {plan.blocked.length > 0 && (
            <Text style={s.rowSub}>
              Missing account exercises:{' '}
              {[...new Set(plan.blocked.flatMap(({ exerciseNames }) => exerciseNames))].join(', ')}
            </Text>
          )}
          {plan.suggestedExercises.length > 0 && (
            <>
              <Text style={s.rowSub}>Suggested exercises (matched to existing categories):</Text>
              {plan.suggestedExercises.map(({ name, categoryId }) => (
                <Text key={name} style={s.rowSub}>
                  {name} · {workspace.labels.categories[categoryId]}
                </Text>
              ))}
              <Button
                label="Queue suggested exercises"
                kind="ghost"
                disabled={busy}
                onPress={() => void queueSuggestedExercises()}
              />
            </>
          )}
          {plan.additions.length > 0 && (
            <Button label="Queue new workouts" disabled={busy} onPress={() => void queue(false)} />
          )}
          {plan.conflicts.length > 0 && (
            <Button
              label="Send differing workouts for conflict review"
              kind="ghost"
              disabled={busy}
              onPress={() => void queue(true)}
            />
          )}
        </>
      )}
      {status ? (
        <Text style={s.rowSub} accessibilityRole="alert">
          {status}
        </Text>
      ) : null}
    </View>
  );
}
