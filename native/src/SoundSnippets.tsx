// SoundSnippets: play sound scores on a journal date, ported from the
// PWA (pwa/src/components/SoundSnippets.tsx). Scores are data — a note
// list rendered by the felt-piano synth (see feltPiano.ts, offline WAV
// render on native). Each score renders a play/pause button with its
// title and duration, plus animated EQ bars while playing.
//
// Known gap vs web: when a score links to a decoration, web drives
// that decoration's SVG SMIL animation during playback
// (setCurrentTime/unpauseAnimations). react-native-svg has no SMIL
// timeline API, so native cannot sync decoration animation to
// playback; decorations render their first frame.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, Pressable, StyleSheet, Text as RNText, View} from 'react-native';
import {useAstryx} from '@astryxdesign/react-native';
import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
} from 'expo-audio';
import {scoreDurationMs, scoreWavUri} from './feltPiano';
import type {JournalScore} from './supabase';

function formatDuration(ms: number | null | undefined): string {
  if (ms == null || ms <= 0) return '';
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

let audioModeSet = false;

function ScorePlayer({score}: {score: JournalScore}) {
  const {tokens} = useAstryx();
  const playerRef = useRef<AudioPlayer | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);

  const stop = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    try {
      playerRef.current?.pause();
      playerRef.current?.remove();
    } catch {
      /* already removed */
    }
    playerRef.current = null;
    setPlaying(false);
  };

  useEffect(() => stop, []);

  const toggle = async () => {
    if (playing) {
      stop();
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      if (!audioModeSet) {
        audioModeSet = true;
        await setAudioModeAsync({playsInSilentMode: true});
      }
      const uri = await scoreWavUri(score.score);
      if (!uri) return;
      const player = createAudioPlayer(uri);
      playerRef.current = player;
      player.play();
      setPlaying(true);
      // Web resolves done on a timer at endTime + 200ms; mirror that.
      const endMs = scoreDurationMs(score.score) + 1400;
      timerRef.current = setTimeout(stop, endMs);
    } catch {
      stop();
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.snippet}>
      <Pressable
        onPress={() => void toggle()}
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Pause sound' : 'Play sound'}
        style={[
          styles.playButton,
          {
            borderColor: tokens.color.border,
            backgroundColor: tokens.color.backgroundSurface,
          },
        ]}>
        {playing ? (
          <View style={styles.pauseGlyph}>
            <View
              style={[styles.pauseBar, {backgroundColor: tokens.color.textPrimary}]}
            />
            <View
              style={[styles.pauseBar, {backgroundColor: tokens.color.textPrimary}]}
            />
          </View>
        ) : (
          <View
            style={[
              styles.playGlyph,
              {borderLeftColor: tokens.color.textPrimary},
            ]}
          />
        )}
      </Pressable>
      <RNText style={[styles.snippetMeta, {color: tokens.color.textSecondary}]}>
        {`${score.title ?? 'sound'} · ${formatDuration(scoreDurationMs(score.score))}`}
      </RNText>
      {playing ? <EqBars color={tokens.color.accent} /> : null}
    </View>
  );
}

/** Tiny animated equalizer shown while a score plays (web: sl-eq-bounce). */
function EqBars({color}: {color: string}) {
  const bars = useRef([0, 1, 2, 3].map(() => new Animated.Value(0.35))).current;
  useEffect(() => {
    const loops = bars.map((v, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(v, {
            toValue: 1,
            duration: 450,
            delay: i * 110,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(v, {
            toValue: 0.35,
            duration: 450,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      ),
    );
    loops.forEach(l => l.start());
    return () => loops.forEach(l => l.stop());
  }, [bars]);
  return (
    <View style={styles.eq} accessibilityElementsHidden>
      {bars.map((v, i) => (
        <Animated.View
          key={i}
          style={[
            styles.eqBar,
            {backgroundColor: color, transform: [{scaleY: v}]},
          ]}
        />
      ))}
    </View>
  );
}

export function SoundSnippets({scores}: {scores: JournalScore[]}) {
  if (scores.length === 0) return null;
  return (
    <View style={styles.root}>
      {scores.map(s => (
        <ScorePlayer key={s.id} score={s} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {marginTop: 12, gap: 8},
  snippet: {flexDirection: 'row', alignItems: 'center', gap: 10},
  playButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  playGlyph: {
    width: 0,
    height: 0,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderLeftWidth: 10,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    marginLeft: 2,
  },
  pauseGlyph: {flexDirection: 'row', gap: 3},
  pauseBar: {width: 4, height: 12, borderRadius: 1},
  snippetMeta: {fontSize: 12, fontFamily: 'Menlo'},
  eq: {
    width: 14,
    height: 12,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 1,
  },
  eqBar: {width: 3, height: 12, transformOrigin: 'bottom'},
});
