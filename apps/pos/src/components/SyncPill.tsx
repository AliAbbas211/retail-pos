import { router } from 'expo-router';
import { Pressable } from 'react-native';
import { useApp } from '../lib/app-state';
import { Pill } from './ui';

/** Small status in the header: is the phone in step with the server, or how much is waiting. */
export function SyncPill() {
  const { core, tick, syncing, lastReport } = useApp();
  void tick;
  const review = core.outbox.review().length;
  const waiting = core.outbox.pending().length;
  let pill;
  if (review > 0) pill = <Pill tone="danger" icon="alert-circle" text={`${review} dekhein`} />;
  else if (syncing) pill = <Pill tone="onGreen" icon="sync" text="Sync..." />;
  else if (waiting > 0) pill = <Pill tone="warn" icon="time" text={`${waiting} baqi`} />;
  else if (lastReport && lastReport.status !== 'OK') pill = <Pill tone="warn" icon="cloud-offline" text="Offline" />;
  else pill = <Pill tone="onGreen" icon="checkmark-circle" text="Sync" />;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Sync ki halat" onPress={() => router.navigate('/sync')} style={{ marginRight: 14 }}>
      {pill}
    </Pressable>
  );
}
