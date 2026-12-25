import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { BUILT_IN_CATEGORIES, CATEGORY_COLORS, colorForCategory } from '../../categories';
import { today, useStore } from '../../store';
import { MonthCalendar } from '../../MonthCalendar';
import { s } from '../../styles';
import { C } from '../../theme';
import type { ExerciseDefinition } from '../../types';
import { Button, Empty } from '../../ui';
import { fs } from './styles';

export function ExercisePicker({
  visible,
  onClose,
  onPick,
  accountData,
}: {
  accountData?: ReturnType<typeof useStore>['data'];
  visible: boolean;
  onClose: () => void;
  onPick: (e: ExerciseDefinition) => void;
}) {
  const store = useStore();
  const { addExercise, addCategory } = store;
  const data = accountData ?? store.data;
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [category, setCategory] = useState('Chest');
  const [newCategory, setNewCategory] = useState('');
  const [newColor, setNewColor] = useState(CATEGORY_COLORS[0]!);
  const [customMode, setCustomMode] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('All');
  const categories = store.createAccountExercise
    ? data.customCategories
    : [...BUILT_IN_CATEGORIES, ...data.customCategories];
  const availableCategories = [...new Set(data.exercises.map((e) => e.category))].sort();
  const filtered = data.exercises.filter(
    (e) =>
      (categoryFilter === 'All' || e.category === categoryFilter) &&
      `${e.name} ${e.category}`.toLowerCase().includes(query.toLowerCase()),
  );
  const [saving, setSaving] = useState(false);
  const create = async () => {
    if (accountData || !query.trim() || saving) return;
    if (store.createAccountExercise) {
      setSaving(true);
      try {
        await store.createAccountExercise(query.trim(), category);
        setQuery('');
        setCreating(false);
        onClose();
      } catch (reason) {
        window.alert(reason instanceof Error ? reason.message : 'Could not save exercise.');
      } finally {
        setSaving(false);
      }
      return;
    }
    if (customMode) {
      if (!newCategory.trim())
        return Alert.alert('Category required', 'Give the new category a name.');
      addCategory(newCategory, newColor);
      setCategory(newCategory.trim());
    }
    const selected = customMode ? newCategory.trim() : category;
    onPick(addExercise(query.trim(), selected));
    setQuery('');
    setCreating(false);
    setCustomMode(false);
    onClose();
  };
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={s.screen}>
        <View style={s.modalHead}>
          <Pressable onPress={onClose}>
            <Text style={s.link}>Cancel</Text>
          </Pressable>
          <Text style={s.modalTitle}>Add exercise</Text>
          {accountData ? (
            <View />
          ) : (
            <Pressable onPress={() => setCreating(!creating)}>
              <Ionicons name="add-circle" size={25} color={C.blue} />
            </Pressable>
          )}
        </View>
        <View style={s.search}>
          <Ionicons name="search" size={18} color={C.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={creating ? 'New exercise name' : 'Search exercises'}
            placeholderTextColor={C.muted}
            style={s.searchInput}
          />
        </View>
        {!creating && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={fs.filterStrip}
            contentContainerStyle={s.filterRow}
          >
            <Pressable
              onPress={() => setCategoryFilter('All')}
              style={[s.filterChip, categoryFilter === 'All' && s.filterChipActive]}
            >
              <Text style={[s.filterChipText, categoryFilter === 'All' && s.filterChipTextActive]}>
                All
              </Text>
            </Pressable>
            {availableCategories.map((name) => (
              <Pressable
                key={name}
                onPress={() => setCategoryFilter(name)}
                style={[s.filterChip, categoryFilter === name && s.filterChipActive]}
              >
                <View
                  style={[
                    s.categorySwatch,
                    { backgroundColor: colorForCategory(name, data.customCategories) },
                  ]}
                />
                <Text style={[s.filterChipText, categoryFilter === name && s.filterChipTextActive]}>
                  {name}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
        {creating && (
          <ScrollView style={fs.createBox}>
            <Text style={s.label}>MUSCLE GROUP</Text>
            <View style={fs.categoryChoices}>
              {categories.map((c) => (
                <Pressable
                  key={c.name}
                  onPress={() => {
                    setCategory(c.name);
                    setCustomMode(false);
                  }}
                  style={[
                    fs.categoryChoice,
                    category === c.name && !customMode && fs.categoryChoiceActive,
                  ]}
                >
                  <View style={[s.categorySwatch, { backgroundColor: c.color }]} />
                  <Text style={fs.categoryChoiceText}>{c.name}</Text>
                </Pressable>
              ))}
              {!store.createAccountExercise && (
                <Pressable
                  onPress={() => setCustomMode(true)}
                  style={[fs.categoryChoice, customMode && fs.categoryChoiceActive]}
                >
                  <Ionicons name="add" size={16} color={C.blue} />
                  <Text style={fs.categoryChoiceText}>Add new</Text>
                </Pressable>
              )}
            </View>
            {customMode && (
              <View style={fs.customCategory}>
                <TextInput
                  value={newCategory}
                  onChangeText={setNewCategory}
                  style={s.input}
                  placeholder="New muscle group name"
                  placeholderTextColor={C.muted}
                />
                <Text style={s.label}>COLOR</Text>
                <View style={fs.colorChoices}>
                  {CATEGORY_COLORS.map((color) => (
                    <Pressable
                      key={color}
                      onPress={() => setNewColor(color)}
                      style={[
                        fs.colorChoice,
                        { backgroundColor: color },
                        newColor === color && fs.colorChoiceActive,
                      ]}
                    />
                  ))}
                </View>
              </View>
            )}
            <Button label="Create exercise" disabled={saving} onPress={create} />
          </ScrollView>
        )}
        <ScrollView
          style={s.flex}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={fs.list}
        >
          {!creating &&
            filtered.map((item) => (
              <Pressable
                key={item.id}
                style={s.row}
                onPress={() => {
                  onPick(item);
                  onClose();
                }}
              >
                <View
                  style={[
                    s.exerciseIcon,
                    { backgroundColor: colorForCategory(item.category, data.customCategories) },
                  ]}
                >
                  <Ionicons name="barbell" size={18} color={C.white} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.rowTitle}>{item.name}</Text>
                  <Text style={s.rowSub}>{item.category}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={C.muted} />
              </Pressable>
            ))}
          {!creating && !filtered.length && (
            <Empty
              icon="search"
              title="No exercises"
              copy="Tap + to create the searched exercise."
            />
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

export function ExerciseMoveButtons({
  name,
  index,
  count,
  onMove,
}: {
  name: string;
  index: number;
  count: number;
  onMove: (direction: -1 | 1) => void;
}) {
  return (
    <View style={fs.moveButtons}>
      {([-1, 1] as const).map((direction) => {
        const disabled = direction === -1 ? index === 0 : index === count - 1;
        const label = direction === -1 ? 'up' : 'down';
        return (
          <Pressable
            key={direction}
            accessibilityRole="button"
            accessibilityLabel={`Move ${name} ${label}`}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => onMove(direction)}
            style={({ pressed }) => [
              fs.moveButton,
              direction === -1 && fs.moveButtonTop,
              pressed && !disabled && fs.moveButtonPressed,
            ]}
          >
            <Ionicons
              name={direction === -1 ? 'arrow-up' : 'arrow-down'}
              size={18}
              color={disabled ? C.muted : C.blue}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

export function DatePickerModal({
  visible,
  value,
  onClose,
  onSelect,
  accountData,
}: {
  accountData?: ReturnType<typeof useStore>['data'];
  visible: boolean;
  value: string;
  onClose: () => void;
  onSelect: (date: string) => void;
}) {
  const store = useStore();
  const data = accountData ?? store.data;
  const categoriesByDate = new Map<string, string[]>();
  data.workouts.forEach((w) => {
    const categories = categoriesByDate.get(w.date) ?? [];
    w.exercises.forEach((e) => {
      if (!categories.includes(e.category)) categories.push(e.category);
    });
    categoriesByDate.set(w.date, categories);
  });
  const [month, setMonth] = useState(value.slice(0, 7));
  useEffect(() => {
    if (visible) setMonth(value.slice(0, 7));
  }, [visible, value]);
  const currentDate = today();
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={s.screen}>
        <View style={s.modalHead}>
          <Pressable onPress={onClose}>
            <Text style={s.link}>Cancel</Text>
          </Pressable>
          <Text style={s.modalTitle}>Training date</Text>
          <View style={{ width: 42 }} />
        </View>
        <ScrollView contentContainerStyle={s.content}>
          <MonthCalendar
            month={month}
            onMonthChange={setMonth}
            selectedDate={value}
            maxMonth={currentDate.slice(0, 7)}
            customCategories={data.customCategories}
            getDay={(date) => ({
              disabled: date > today(),
              categories: categoriesByDate.get(date),
            })}
            onSelectDate={(date) => {
              onSelect(date);
              onClose();
            }}
          />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
