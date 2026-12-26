// Starlog native shell, matching the PWA: setup gate, header with
// mark + calendar/journal toggle + settings, themed page background.
import React, {useCallback, useEffect, useState} from 'react';
import {AppState, Image, Linking, ScrollView, StyleSheet, View} from 'react-native';
import {SecureStore, publishSharedConfig} from './native';
import {
  AstryxAppRoot,
  Banner,
  HStack,
  IconButton,
  Text,
  Token,
  useAstryx,
  useInsets,
} from '@astryxdesign/react-native';
import {isoWeekday, toISODate} from './dates';

const isoToday = () => toISODate(new Date());
import {Calendar, type WeekStart} from './Calendar';
import {Journal, type JumpTarget, type WeekdayControls} from './Journal';
import {Settings, type ThemeMode} from './Settings';
import {SetupScreen} from './Setup';
import {
  clearConfig,
  getTenantId,
  loadConfig,
  type StoredConfig,
} from './supabase';
import {starlogTheme} from './theme';

const WEEKDAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

const WEEK_START_KEY = 'starlog.prefs.weekStart';
const MODE_KEY = 'starlog.prefs.mode';

type Tab = 'journal' | 'calendar';

function Shell({
  mode,
  onMode,
}: {
  mode: ThemeMode;
  onMode: (m: ThemeMode) => void;
}) {
  const {tokens} = useAstryx();
  const insets = useInsets();
  const [config, setConfig] = useState<StoredConfig | null | undefined>(
    undefined,
  );
  const [tenantId, setTenantId] = useState<string | null>(null);
  const [tenantError, setTenantError] = useState('');
  const [tab, setTab] = useState<Tab>('journal');
  const [jump, setJump] = useState<JumpTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [weekStart, setWeekStart] = useState<WeekStart>('mon');
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [weekday, setWeekday] = useState(() => isoWeekday(new Date()));
  const [weekdayCtl, setWeekdayCtl] = useState<WeekdayControls | null>(null);

  useEffect(() => {
    loadConfig()
      .then(setConfig)
      .catch(() => setConfig(null));
    SecureStore.getItemAsync(WEEK_START_KEY).then(v => {
      if (v === 'sun' || v === 'mon') setWeekStart(v);
    });
  }, []);

  useEffect(() => {
    if (!config) {
      setTenantId(null);
      return;
    }
    getTenantId(config)
      .then(id => {
        setTenantId(id);
        setTenantError('');
      })
      .catch(e =>
        setTenantError(
          e instanceof Error ? e.message : 'Could not reach Starlog.',
        ),
      );
  }, [config]);

  // Refetch on every foreground, like the PWA. Also republish the
  // widget's app-group config (write awaited before the timeline
  // reload inside publishSharedConfig): if the first publish was
  // lost — widget added later, entitlement fixed by an update —
  // foregrounding the app heals it instead of leaving a dead end.
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setRefreshNonce(n => n + 1);
        if (config) {
          void publishSharedConfig(config.url, config.anonKey);
        }
      }
    });
    return () => sub.remove();
  }, [config]);

  // Widget deep link: starlog://today opens the journal on today.
  useEffect(() => {
    const open = (url: string | null | undefined) => {
      if (url && url.startsWith('starlog://today')) {
        setTab('journal');
        setWeekday(isoWeekday(new Date()));
        setJump({iso: isoToday(), nonce: Date.now()});
      }
    };
    Linking.getInitialURL().then(open).catch(() => {});
    const sub = Linking.addEventListener('url', e => open(e.url));
    return () => sub.remove();
  }, []);

  const setMode = useCallback(
    (m: ThemeMode) => {
      onMode(m);
      void SecureStore.setItemAsync(MODE_KEY, m);
    },
    [onMode],
  );

  const changeWeekStart = useCallback((w: WeekStart) => {
    setWeekStart(w);
    void SecureStore.setItemAsync(WEEK_START_KEY, w);
  }, []);

  const disconnect = useCallback(async () => {
    await clearConfig();
    setSettingsOpen(false);
    setConfig(null);
    setTab('journal');
  }, []);

  const pickDay = useCallback((iso: string) => {
    setTab('journal');
    setJump({iso, nonce: Date.now()});
  }, []);

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: tokens.color.backgroundBody,
          // Duo status chrome is a right-edge strip; insets keep the
          // header icons and content clear of it (and of the home
          // indicator at the bottom). Astryx surfaces (Settings
          // sheet) consume the same insets themselves — no double pad.
          paddingLeft: insets.left,
          paddingRight: insets.right,
          paddingBottom: insets.bottom,
        },
      ]}>
      {config ? (
        <View
          style={[
            styles.header,
            {
              borderBottomColor: tokens.color.border,
              paddingTop: Math.max(insets.top, 12),
            },
          ]}>
          <HStack gap={2} vAlign="center">
            <Image
              source={require('../assets/logo.png')}
              style={styles.logoSmall}
              resizeMode="contain"
              accessibilityLabel="Starlog logo"
            />
          </HStack>
          {tab === 'journal' ? (
            <View style={styles.switcher} pointerEvents="box-none">
            <HStack gap={1} vAlign="center">
              <IconButton
                icon="chevronLeft"
                label="Previous weekday"
                variant="ghost"
                size="sm"
                onClick={() => weekdayCtl?.move(-1)}
              />
              <Token
                label={WEEKDAY_NAMES[weekday - 1].toUpperCase()}
                size="sm"
                color={
                  weekday === isoWeekday(new Date()) ? 'orange' : 'gray'
                }
                description={`Back to ${WEEKDAY_NAMES[weekday - 1]}`}
                onClick={() => weekdayCtl?.goToday()}
              />
              <IconButton
                icon="chevronRight"
                label="Next weekday"
                variant="ghost"
                size="sm"
                onClick={() => weekdayCtl?.move(1)}
              />
            </HStack>
            </View>
          ) : (
            <View />
          )}
          <HStack gap={1} vAlign="center">
            <IconButton
              icon={tab === 'journal' ? 'calendar' : 'notebookText'}
              label={tab === 'journal' ? 'Open calendar' : 'Back to journal'}
              variant="ghost"
              size="sm"
              onClick={() =>
                setTab(t => (t === 'journal' ? 'calendar' : 'journal'))
              }
            />
            <IconButton
              icon="moreHorizontal"
              label="Settings"
              variant="ghost"
              size="sm"
              onClick={() => setSettingsOpen(true)}
            />
          </HStack>
        </View>
      ) : null}
      {config === undefined ? (
        <View style={styles.center}>
          <Text type="body" color="secondary">
            Loading…
          </Text>
        </View>
      ) : config === null ? (
        <ScrollView
          contentContainerStyle={styles.setupPage}
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="on-drag">
          <SetupScreen onDone={setConfig} />
        </ScrollView>
      ) : tenantError ? (
        <View style={styles.bannerWrap}>
          <Banner
            status="error"
            title="Couldn't reach your Starlog."
            description={tenantError}
          />
        </View>
      ) : tenantId == null ? (
        <View style={styles.center}>
          <Text type="body" color="secondary">
            Loading…
          </Text>
        </View>
      ) : tab === 'journal' ? (
        <Journal
          cfg={config}
          tenantId={tenantId}
          jump={jump}
          refreshNonce={refreshNonce}
          weekday={weekday}
          onWeekdayChange={setWeekday}
          weekStart={weekStart === 'sun' ? 7 : 1}
          onControls={setWeekdayCtl}
        />
      ) : (
        <Calendar
          cfg={config}
          tenantId={tenantId}
          weekStart={weekStart}
          onPickDay={pickDay}
        />
      )}
      <Settings
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        weekStart={weekStart}
        onWeekStart={changeWeekStart}
        mode={mode}
        onMode={setMode}
        onDisconnect={() => void disconnect()}
        onSyncWidget={
          config
            ? () => publishSharedConfig(config.url, config.anonKey)
            : undefined
        }
      />
    </View>
  );
}

export function App() {
  const [mode, setMode] = useState<ThemeMode>('system');
  useEffect(() => {
    SecureStore.getItemAsync(MODE_KEY).then(v => {
      if (v === 'light' || v === 'dark' || v === 'system') setMode(v);
    });
  }, []);
  return (
    <AstryxAppRoot theme={starlogTheme} mode={mode}>
      <Shell mode={mode} onMode={setMode} />
    </AstryxAppRoot>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  header: {
    position: 'relative',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  // Exactly centered regardless of logo/icon widths.
  switcher: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoSmall: {width: 36, height: 36},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  setupPage: {padding: 20, paddingBottom: 40, flexGrow: 1},
  bannerWrap: {padding: 20},
});
