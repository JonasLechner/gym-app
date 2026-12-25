import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import React, { useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { exportBackup } from '../../backup';
import { validateBackup } from '../../backupValidation';
import { calculatePlateLoads, formatPlateWeight, type PlateLoad } from '../../plates';
import { newId, useStore } from '../../store';
import { s } from '../../styles';
import { fs } from './styles';
import { C } from '../../theme';
import type { AppData, Routine } from '../../types';
import { confirmAction, Header, showAlert, WeightInput } from '../../ui';
import { RestoreBackupModal } from './RestoreBackupModal';
import { AccountSyncScreen } from './AccountSyncScreen';
import { PersonalRecordsScreen } from '../records/PersonalRecordsScreen';

function PlateLoadCard({ title, load }: { title: string; load: PlateLoad }) {
  return (
    <View style={fs.plateResult}>
      <View style={fs.plateResultHead}>
        <View>
          <Text style={s.overline}>{title}</Text>
          <Text style={fs.plateTotal}>{formatPlateWeight(load.total)} kg</Text>
        </View>
        <Text style={fs.platePerSide}>{formatPlateWeight(load.perSide)} kg / side</Text>
      </View>
      {load.plates.length ? (
        <>
          <View style={fs.plateStack}>
            {load.plates.flatMap(({ weight, count }) =>
              Array.from({ length: count }, (_, index) => (
                <View
                  key={`${weight}-${index}`}
                  style={[fs.plateVisual, { height: 28 + Math.min(weight, 25) }]}
                >
                  <Text style={fs.plateVisualText}>{formatPlateWeight(weight)}</Text>
                </View>
              )),
            )}
          </View>
          {load.plates.map(({ weight, count }) => (
            <View key={weight} style={fs.plateLine}>
              <Text style={s.rowTitle}>{formatPlateWeight(weight)} kg plate</Text>
              <Text style={fs.plateCount}>× {count} each side</Text>
            </View>
          ))}
        </>
      ) : (
        <Text style={s.helper}>Empty bar — no plates required.</Text>
      )}
    </View>
  );
}
function PlateCalculatorModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [target, setTarget] = useState(100);
  const [barChoice, setBarChoice] = useState<'20' | '10' | '0' | 'custom'>('20');
  const [customBar, setCustomBar] = useState(15);
  const [maxPlate, setMaxPlate] = useState<20 | 25>(20);
  const barWeight = barChoice === 'custom' ? customBar : Number(barChoice);
  const result = calculatePlateLoads(target, barWeight, maxPlate);
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={s.screen}>
        <View style={s.modalHead}>
          <View style={{ width: 42 }} />
          <Text style={s.modalTitle}>Plate calculator</Text>
          <Pressable onPress={onClose}>
            <Text style={s.link}>Done</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          <Text style={s.label}>TARGET TOTAL WEIGHT</Text>
          <View style={fs.plateTarget}>
            <WeightInput
              value={target}
              onChange={setTarget}
              style={fs.plateTargetInput}
              formatValue={formatPlateWeight}
            />
            <Text style={fs.plateTargetUnit}>KG</Text>
          </View>
          <Text style={s.helper}>Total weight includes the bar. Collars are ignored.</Text>
          <Text style={s.label}>BAR WEIGHT</Text>
          <View style={s.segmented}>
            {(['20', '10', '0', 'custom'] as const).map((choice) => (
              <Pressable
                key={choice}
                onPress={() => setBarChoice(choice)}
                style={[s.segment, barChoice === choice && s.segmentActive]}
              >
                <Text style={[s.segmentText, barChoice === choice && s.segmentTextActive]}>
                  {choice === 'custom' ? 'Custom' : `${choice} kg`}
                </Text>
              </Pressable>
            ))}
          </View>
          {barChoice === 'custom' && (
            <View style={fs.customBarRow}>
              <Text style={s.rowTitle}>Custom bar</Text>
              <View style={fs.customBarInput}>
                <WeightInput
                  value={customBar}
                  onChange={setCustomBar}
                  style={fs.plateSmallInput}
                  formatValue={formatPlateWeight}
                />
                <Text style={s.unitLabel}>KG</Text>
              </View>
            </View>
          )}
          <Text style={s.label}>LARGEST AVAILABLE PLATE</Text>
          <View style={s.segmented}>
            {([25, 20] as const).map((weight) => (
              <Pressable
                key={weight}
                onPress={() => setMaxPlate(weight)}
                style={[s.segment, maxPlate === weight && s.segmentActive]}
              >
                <Text style={[s.segmentText, maxPlate === weight && s.segmentTextActive]}>
                  {weight} kg
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={fs.sectionLabel}>PLATES ON EACH SIDE</Text>
          {result.exact ? (
            <PlateLoadCard title="EXACT LOAD" load={result.exact} />
          ) : (
            <>
              {result.below && <PlateLoadCard title="NEAREST BELOW" load={result.below} />}
              {result.above && <PlateLoadCard title="NEAREST ABOVE" load={result.above} />}
            </>
          )}
          <Text style={fs.plateFoot}>
            Available plates: {maxPlate === 25 ? '25 · ' : ''}20 · 15 · 10 · 5 · 2.5 · 1.25 kg
          </Text>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
export function MoreScreen() {
  const { data, importCsv, updateSettings, setRoutines } = useStore();
  const [routineName, setRoutineName] = useState('');
  const [plateCalculator, setPlateCalculator] = useState(false);
  const [showRecords, setShowRecords] = useState(false);
  const [showSync, setShowSync] = useState(false);
  const syncPreview = Platform.OS === 'web' && process.env.EXPO_PUBLIC_ACCOUNT_SYNC_PREVIEW === '1';
  const [restoreCandidate, setRestoreCandidate] = useState<AppData | null>(null);
  const importFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['text/csv', 'text/comma-separated-values'],
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const text = await (await fetch(result.assets[0]!.uri)).text();
      const summary = importCsv(text);
      setTimeout(
        () =>
          Alert.alert(
            'Import complete',
            `${summary.workouts} workouts and ${summary.sets} sets added.\n` +
              `${summary.duplicates} duplicate sets skipped.`,
          ),
        100,
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Could not read file.';
      if (Platform.OS === 'web') window.alert(`Import failed\n\n${message}`);
      else Alert.alert('Import failed', message);
    }
  };
  const backup = async () => {
    try {
      await exportBackup(data);
    } catch (e) {
      showAlert('Export failed', String(e));
    }
  };
  const restore = async () => {
    try {
      const r = await DocumentPicker.getDocumentAsync({
        type: 'application/json',
        copyToCacheDirectory: true,
      });
      if (r.canceled) return;
      const response = await fetch(r.assets[0]!.uri);
      if (!response.ok) throw new Error('Could not read the selected backup file.');
      const next: unknown = JSON.parse(await response.text());
      setRestoreCandidate(validateBackup(next));
    } catch (error) {
      showAlert(
        'Invalid backup',
        error instanceof Error ? error.message : 'The selected file could not be restored.',
      );
    }
  };
  const addRoutine = () => {
    if (!routineName.trim()) return;
    const r: Routine = { id: newId(), name: routineName.trim(), exerciseIds: [] };
    setRoutines([...data.routines, r]);
    setRoutineName('');
  };
  if (showRecords) {
    const records = <PersonalRecordsScreen onBack={() => setShowRecords(false)} />;
    return records;
  }
  if (syncPreview && showSync) return <AccountSyncScreen onBack={() => setShowSync(false)} />;
  return (
    <>
      <ScrollView contentContainerStyle={s.content}>
        <Header title="More" />
        {!syncPreview && (
          <>
            <Text style={fs.sectionLabel}>TIMER</Text>
            <View style={s.card}>
              <View style={fs.setting}>
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={s.rowTitle}>Count-up rest timer</Text>
                  <Text style={s.rowSub}>
                    Starts at 0:00 with each Add Set. Reset starts it over.
                  </Text>
                </View>
                <Switch
                  accessibilityLabel="Enable count-up rest timer"
                  value={data.settings.timerEnabled}
                  onValueChange={(v) => updateSettings({ timerEnabled: v })}
                  trackColor={{ true: C.blue }}
                />
              </View>
            </View>
            <Text style={fs.sectionLabel}>ROUTINES</Text>
            <View style={s.card}>
              {data.routines.map((r) => (
                <View style={fs.setting} key={r.id}>
                  <Text style={s.rowTitle}>{r.name}</Text>
                  <Pressable
                    onPress={() =>
                      confirmAction(
                        'Delete routine?',
                        `${r.name} will be permanently deleted.`,
                        () => setRoutines(data.routines.filter((x) => x.id !== r.id)),
                      )
                    }
                  >
                    <Ionicons name="trash-outline" size={19} color={C.red} />
                  </Pressable>
                </View>
              ))}
              <View style={fs.inline}>
                <TextInput
                  value={routineName}
                  onChangeText={setRoutineName}
                  placeholder="Routine name"
                  placeholderTextColor={C.muted}
                  style={[s.input, { flex: 1, marginBottom: 0 }]}
                />
                <Pressable onPress={addRoutine} style={fs.squareButton}>
                  <Ionicons name="add" size={22} color={C.white} />
                </Pressable>
              </View>
              <Text style={s.helper}>
                Routine exercise selection will be expanded after the core workout flow.
              </Text>
            </View>
            <Text style={fs.sectionLabel}>BACKUP</Text>
            <View style={s.card}>
              <View style={fs.setting}>
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={s.rowTitle}>Backup after each workout</Text>
                  <Text style={s.rowSub}>
                    Exports LiftNotes-backup.json. Replace it in Files when asked.
                  </Text>
                </View>
                <Switch
                  value={data.settings.backupAfterWorkout}
                  onValueChange={(v) => updateSettings({ backupAfterWorkout: v })}
                  trackColor={{ true: C.blue }}
                />
              </View>
              {data.settings.lastBackupAt && (
                <Text style={[s.helper, { marginTop: 10 }]}>
                  Last backup started: {new Date(data.settings.lastBackupAt).toLocaleString()}
                </Text>
              )}
            </View>
            <Text style={fs.sectionLabel}>DATA</Text>
            <View style={s.card}>
              <Menu
                icon="document-text-outline"
                title="Import FitNotes CSV"
                sub="Duplicates are skipped"
                onPress={importFile}
              />
              <Menu
                icon="share-outline"
                title="Export backup"
                sub="Save all local data as JSON"
                onPress={backup}
              />
              <Menu
                icon="download-outline"
                title="Restore backup"
                sub="Replace data from JSON"
                onPress={restore}
              />
            </View>
          </>
        )}
        {syncPreview && (
          <View style={s.card}>
            <Menu
              icon="cloud-outline"
              title="Account & sync"
              sub="Inspect queued changes and conflicts"
              onPress={() => setShowSync(true)}
            />
          </View>
        )}
        <Text style={fs.sectionLabel}>TOOLS</Text>
        <View style={s.card}>
          <Menu
            icon="calculator-outline"
            title="Plate calculator"
            sub="Build an evenly loaded bar"
            onPress={() => setPlateCalculator(true)}
          />
          <Menu
            icon="trophy-outline"
            title="Personal records"
            sub="Squat · Bench · Deadlift"
            onPress={() => setShowRecords(true)}
          />
        </View>
        <Text style={fs.foot}>
          {syncPreview ? 'PRIVATE · ACCOUNT SYNC' : 'PRIVATE · OFFLINE · NO ACCOUNT'}
        </Text>
      </ScrollView>
      <PlateCalculatorModal visible={plateCalculator} onClose={() => setPlateCalculator(false)} />
      {restoreCandidate && (
        <RestoreBackupModal backup={restoreCandidate} onClose={() => setRestoreCandidate(null)} />
      )}
    </>
  );
}
function Menu({
  icon,
  title,
  sub,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  sub: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={fs.menu}>
      <View style={s.exerciseIcon}>
        <Ionicons name={icon} size={19} color={C.blue} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.rowTitle}>{title}</Text>
        <Text style={s.rowSub}>{sub}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={C.muted} />
    </Pressable>
  );
}
