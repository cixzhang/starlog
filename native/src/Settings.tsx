// Settings sheet, matching the PWA's settings panel (stage 1: week
// start, theme, disconnect, about; language + custom themes follow).
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {
  BottomSheet,
  Button,
  Divider,
  Heading,
  SegmentedControl,
  SegmentedControlItem,
  Text,
  VStack,
} from '@astryxdesign/react-native';
import type {WeekStart} from './Calendar';

export type ThemeMode = 'system' | 'light' | 'dark';

interface SettingsProps {
  open: boolean;
  onClose: () => void;
  weekStart: WeekStart;
  onWeekStart: (w: WeekStart) => void;
  mode: ThemeMode;
  onMode: (m: ThemeMode) => void;
  onDisconnect: () => void;
}

export function Settings({
  open,
  onClose,
  weekStart,
  onWeekStart,
  mode,
  onMode,
  onDisconnect,
}: SettingsProps) {
  return (
    <BottomSheet
      isOpen={open}
      onOpenChange={isOpen => {
        if (!isOpen) onClose();
      }}
      label="Settings"
      height="hug">
      <VStack gap={4}>
        <Heading level={2}>Settings</Heading>
        <VStack gap={2}>
          <Text type="label" color="secondary">
            WEEK STARTS ON
          </Text>
          <SegmentedControl
            label="Week starts on"
            layout="fill"
            value={weekStart}
            onChange={v => onWeekStart(v as WeekStart)}>
            <SegmentedControlItem value="mon" label="Monday" />
            <SegmentedControlItem value="sun" label="Sunday" />
          </SegmentedControl>
        </VStack>
        <VStack gap={2}>
          <Text type="label" color="secondary">
            THEME
          </Text>
          <SegmentedControl
            label="Theme"
            layout="fill"
            value={mode}
            onChange={v => onMode(v as ThemeMode)}>
            <SegmentedControlItem value="system" label="Auto" />
            <SegmentedControlItem value="light" label="Light" />
            <SegmentedControlItem value="dark" label="Dark" />
          </SegmentedControl>
        </VStack>
        <Divider />
        <VStack gap={2}>
          <Text type="label" color="secondary">
            CONNECTION
          </Text>
          <Text type="body" color="secondary">
            Your Supabase URL and anon key are stored only on this device.
          </Text>
          <View style={styles.disconnectRow}>
            <Button
              label="Disconnect"
              variant="destructive"
              onPress={onDisconnect}
            />
          </View>
        </VStack>
        <Divider />
        <VStack gap={1}>
          <Text type="label" color="secondary">
            ABOUT
          </Text>
          <Text type="body" color="secondary">
            Starlog 0.1.0 — a journal for focus and reflection.
          </Text>
        </VStack>
      </VStack>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  disconnectRow: {alignItems: 'flex-start'},
});
