// Settings sheet, matching the PWA's settings panel (stage 1: week
// start, theme, disconnect, about; language + custom themes follow).
import React, {useCallback, useEffect, useState} from 'react';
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
import {
  widgetStatus,
  type SharedConfigStatus,
  type WidgetPublishResult,
} from './native';

export type ThemeMode = 'system' | 'light' | 'dark';

interface SettingsProps {
  open: boolean;
  onClose: () => void;
  weekStart: WeekStart;
  onWeekStart: (w: WeekStart) => void;
  mode: ThemeMode;
  onMode: (m: ThemeMode) => void;
  onDisconnect: () => void;
  /** Republish app-group config + reload widget; absent pre-setup. */
  onSyncWidget?: () => Promise<WidgetPublishResult>;
}

export function Settings({
  open,
  onClose,
  weekStart,
  onWeekStart,
  mode,
  onMode,
  onDisconnect,
  onSyncWidget,
}: SettingsProps) {
  const [widget, setWidget] = useState<{
    status: SharedConfigStatus | null;
    lastPublish: WidgetPublishResult | null;
    error: string | null;
  } | null>(null);
  const [syncing, setSyncing] = useState(false);

  const refreshWidget = useCallback(() => {
    void widgetStatus().then(setWidget);
  }, []);

  useEffect(() => {
    if (open) refreshWidget();
  }, [open, refreshWidget]);

  const syncWidget = useCallback(async () => {
    if (!onSyncWidget) return;
    setSyncing(true);
    try {
      await onSyncWidget();
    } finally {
      setSyncing(false);
      refreshWidget();
    }
  }, [onSyncWidget, refreshWidget]);

  const widgetLine = ((): string => {
    if (!widget) return 'Checking…';
    if (widget.error) return `Unavailable: ${widget.error}`;
    const st = widget.status;
    if (!st) return 'Unavailable.';
    if (!st.containerAccessible) {
      return `App group ${st.appGroup} is not accessible — the entitlement did not survive signing, so the widget cannot read its config.`;
    }
    if (!st.hasConfig) {
      return 'App group reachable, but no config published yet. Sync now, then check the widget.';
    }
    return `Connected${st.configHost ? ` to ${st.configHost}` : ''}. The planet lights up once today's entry exists.`;
  })();
  const publishLine = widget?.lastPublish
    ? widget.lastPublish.ok
      ? `Last publish succeeded ${new Date(widget.lastPublish.at).toLocaleTimeString()}.`
      : `Last publish failed: ${widget.lastPublish.error ?? 'unknown error'}`
    : null;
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
        <VStack gap={2}>
          <Text type="label" color="secondary">
            WIDGET
          </Text>
          <Text type="body" color="secondary">
            {widgetLine}
          </Text>
          {publishLine ? (
            <Text type="body" color="secondary">
              {publishLine}
            </Text>
          ) : null}
          {onSyncWidget ? (
            <View style={styles.disconnectRow}>
              <Button
                label={syncing ? 'Syncing…' : 'Sync widget now'}
                variant="secondary"
                isDisabled={syncing}
                onPress={() => void syncWidget()}
              />
            </View>
          ) : null}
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
