import React, { useState, useSyncExternalStore } from 'react';
import { Button, FlatList, Modal, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useWatchState } from '@theia/ui';
import { HouseholdProfiles } from '../src/HouseholdProfiles';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {
  connectTrakt, describeWatchBackup, disconnectTrakt, exportWatchBackup, importWatchBackup,
  linkAnimeToTrakt, readWatchBackup, reportTraktError, syncTrakt, traktAnimeLinkOptions, traktStatus, WATCH_BACKUP_FILENAME, theiaStore,
} from '@theia/core';

export default function SettingsScreen() {
  const { activeProfileId } = useWatchState();
  return <ViewerSettings key={activeProfileId} profileId={activeProfileId} />;
}

function ViewerSettings({ profileId }: { profileId: string }) {
  const router = useRouter();
  const { settings, history } = useWatchState();
  const status = useSyncExternalStore(traktStatus.subscribe, traktStatus.getState);
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState<ReturnType<typeof readWatchBackup>>();
  const [message, setMessage] = useState('');

  const run = async (action: () => Promise<void>, report: (error: unknown) => void) => {
    setBusy(true);
    try { await action(); }
    catch (error) { report(error); }
    finally { setBusy(false); }
  };

  const reportTrakt = (error: unknown) => reportTraktError(error, profileId);

  const exportBackup = async () => {
    const data = exportWatchBackup();
    if (!FileSystem.cacheDirectory || !(await Sharing.isAvailableAsync())) throw new Error('Sharing is unavailable.');
    const uri = FileSystem.cacheDirectory + WATCH_BACKUP_FILENAME;
    await FileSystem.writeAsStringAsync(uri, data);
    await Sharing.shareAsync(uri, { mimeType: 'application/json' });
  };

  const selectBackup = async () => {
    setMessage('');
    setBackup(undefined);
    const result = await DocumentPicker.getDocumentAsync({ type: 'application/json', copyToCacheDirectory: true });
    if (result.canceled) return;
    const { uri } = result.assets[0];
    setBackup(readWatchBackup(await FileSystem.readAsStringAsync(uri)));
  };

  return <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
    <HouseholdProfiles onSwitch={() => { if (router.canDismiss()) router.dismissAll(); else router.replace('/'); }} />
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text style={{ color: '#fff' }}>Hide results without posters</Text>
      <Switch accessibilityLabel="Hide results without posters" value={settings.hideResultsWithoutPosters}
        onValueChange={hideResultsWithoutPosters => theiaStore.getState().updateSettings({ hideResultsWithoutPosters })} />
    </View>
    <Text style={{ color: '#fff', fontSize: 20, fontWeight: 'bold' }}>Intro and recap skipping</Text>
    <Text style={{ color: '#a1a1aa' }}>Skipping requires reliable timestamps for the current stream.</Text>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ color: '#fff', flex: 1 }}>Show intro and recap skip buttons</Text>
      <Switch accessibilityLabel="Show intro and recap skip buttons" value={settings.showSkipButtons}
        onValueChange={showSkipButtons => theiaStore.getState().updateSettings({ showSkipButtons })} />
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ color: '#fff', flex: 1 }}>Automatically skip intros and recaps</Text>
      <Switch accessibilityLabel="Automatically skip intros and recaps" value={settings.autoSkipIntroRecap}
        onValueChange={autoSkipIntroRecap => theiaStore.getState().updateSettings({ autoSkipIntroRecap })} />
    </View>
    <Text style={{ color: '#fff', fontSize: 20, fontWeight: 'bold' }}>Watch backup</Text>
    <Button title="Export JSON" disabled={busy} onPress={() => void run(exportBackup, () => setMessage('Could not export the watch backup.'))} />
    <Button title="Import JSON" disabled={busy} onPress={() => void run(selectBackup, () => setMessage('Choose a valid Theia watch backup.'))} />
    {backup && <>
      <Text style={{ color: '#fff' }}>{describeWatchBackup(backup)}</Text>
      <Button title="Merge backup" onPress={() => {
        importWatchBackup(backup);
        setBackup(undefined);
        setMessage('Watch backup imported.');
      }} />
      <Button title="Cancel" onPress={() => setBackup(undefined)} />
    </>}
    {message ? <Text accessibilityLiveRegion="polite" style={{ color: '#fff' }}>{message}</Text> : null}
    {status.available && <>
      <Text style={{ color: '#fff', fontSize: 20, fontWeight: 'bold' }}>Trakt watch sync</Text>
      {status.connected ? <>
        <Text style={{ color: '#fff' }}>{status.syncing ? 'Syncing…' : status.lastSync
          ? `Last synced ${new Date(status.lastSync).toLocaleString()}` : 'Connected to Trakt'}</Text>
        <Button title="Sync now" disabled={busy || status.syncing} onPress={() => void run(syncTrakt, reportTrakt)} />
        <Button title="Disconnect" disabled={busy} onPress={() => void run(disconnectTrakt, reportTrakt)} />
        <AnimeTraktLinks options={traktAnimeLinkOptions(history)} profileId={profileId} />
      </> : <Button title="Connect Trakt" disabled={busy} onPress={() => void run(connectTrakt, reportTrakt)} />}
      {!!status.error && <Text accessibilityLiveRegion="polite" style={{ color: '#fff' }}>{status.error}</Text>}
    </>}
  </ScrollView>;
}


function AnimeTraktLinks({ options, profileId }: {
  options: ReturnType<typeof traktAnimeLinkOptions>;
  profileId: string;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<(typeof options)[number]>();
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  if (!options.length) return null;

  const close = () => { setOpen(false); setChoice(undefined); setUrl(''); setMessage(''); };
  const save = async () => {
    if (!choice) return;
    setSaving(true);
    setMessage('');
    try {
      await linkAnimeToTrakt(choice.key, url, profileId);
      setMessage('Trakt link saved.');
      setUrl('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the Trakt link.');
    } finally { setSaving(false); }
  };

  return <>
    <Button title="Link an anime entry manually" onPress={() => setOpen(true)} />
    <Modal visible={open} animationType="slide" onRequestClose={close}>
      <View style={{ flex: 1, padding: 24, gap: 12, backgroundColor: '#121215' }}>
        <Text style={{ color: '#fff', fontSize: 20, fontWeight: 'bold' }}>Link an anime entry</Text>
        {choice ? <>
          <Text style={{ color: '#fff' }}>{choice.label}</Text>
          <TextInput accessibilityLabel="Trakt movie or episode URL" placeholder="Trakt movie or episode URL"
            placeholderTextColor="#a1a1aa" autoCapitalize="none" autoCorrect={false} keyboardType="url"
            value={url} onChangeText={setUrl}
            style={{ color: '#fff', backgroundColor: '#26262a', minHeight: 44, padding: 10 }} />
          <Button title="Save link" disabled={saving || !url.trim()} onPress={() => void save()} />
          <Button title="Choose another entry" disabled={saving} onPress={() => {
            setChoice(undefined); setUrl(''); setMessage('');
          }} />
        </> : <FlatList data={options} keyExtractor={option => option.key} renderItem={({ item }) =>
          <Pressable accessibilityRole="button" onPress={() => setChoice(item)} style={{ minHeight: 44, padding: 10 }}>
            <Text style={{ color: '#fff' }}>{item.label}</Text>
          </Pressable>} />}
        {!!message && <Text accessibilityLiveRegion="polite" style={{ color: '#fff' }}>{message}</Text>}
        <Button title="Close" disabled={saving} onPress={close} />
      </View>
    </Modal>
  </>;
}
