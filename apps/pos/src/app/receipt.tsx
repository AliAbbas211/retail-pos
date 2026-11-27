import { useState } from 'react';
import { Linking, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { formatRs } from '@retail-pos/core';
import { whatsappNumber } from '@retail-pos/sync-client';
import { renderReceipt, toAscii, toBase64, toEscPos } from '@retail-pos/pos-kit';
import { Button, Message, Ionicons, s } from '../components/ui';
import { useApp } from '../lib/app-state';
import { fill, useLang } from '../lib/i18n';
import { colors, fonts, radius, space, type } from '../theme';

export default function Receipt() {
  const { core, receipt, setReceipt } = useApp();
  const { t } = useLang();
  const [note, setNote] = useState('');
  const [noteTone, setNoteTone] = useState<'warn' | 'danger'>('danger');
  const width = core.profile.paperWidth;
  const lines = receipt ? renderReceipt(receipt, { width }) : [];
  const net = receipt ? receipt.netTotal : 0;

  const html = `<html><body style="margin:0"><pre style="font-family:monospace;font-size:13px;line-height:1.25">${toAscii(lines.join('\n')).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre></body></html>`;

  /**
   * A thermal printer paired over Bluetooth (e.g. a Xprinter) usually has a "print service" app on the phone
   * (RawBT is the common free one) that takes raw ESC/POS bytes over a `rawbt:` link and prints them directly —
   * crisper and faster than rasterizing a page. When no such app is installed, `canOpenURL` says so and this
   * falls back to Android's ordinary print dialog (works with any printer the phone already knows, Bluetooth or not).
   */
  async function print() {
    let rawbtAvailable = false;
    try {
      const rawbtUrl = 'rawbt:base64,' + toBase64(toEscPos(lines, { cut: true }));
      rawbtAvailable = await Linking.canOpenURL(rawbtUrl);
      if (rawbtAvailable) {
        await Linking.openURL(rawbtUrl);
        return;
      }
    } catch {
      // Fall through to the system print dialog below.
    }
    if (!rawbtAvailable) {
      setNoteTone('warn');
      setNote(t('receipt.rawbtMissing'));
    }
    try {
      await Print.printAsync({ html, width: 226 });
    } catch (e) {
      setNoteTone('danger');
      setNote(fill(t('receipt.printFailed'), { msg: e instanceof Error ? e.message : String(e) }));
    }
  }

  async function share() {
    setNoteTone('danger');
    try {
      const file = await Print.printToFileAsync({ html, width: 226 });
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf' });
      else setNote(t('receipt.noShareSupport'));
    } catch (e) {
      setNote(fill(t('receipt.shareFailed'), { msg: e instanceof Error ? e.message : String(e) }));
    }
  }

  async function shareWhatsApp() {
    setNoteTone('danger');
    try {
      const text = encodeURIComponent('```\n' + lines.join('\n') + '\n```');
      const phone = receipt?.customerPhone ? whatsappNumber(receipt.customerPhone) : undefined;
      const url = phone ? `https://wa.me/${phone}?text=${text}` : `https://api.whatsapp.com/send?text=${text}`;
      await Linking.openURL(url);
    } catch (e) {
      setNote(fill(t('receipt.whatsappFailed'), { msg: e instanceof Error ? e.message : String(e) }));
    }
  }

  function done() {
    setReceipt(undefined);
    router.dismissTo('/');
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ paddingBottom: space.xl }}>
        <View style={{ backgroundColor: colors.green, alignItems: 'center', paddingTop: space.md, paddingBottom: 56 }}>
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm }}>
            <Ionicons name="checkmark" size={34} color={colors.primaryText} />
          </View>
          <Text style={{ color: colors.onGreen, fontSize: 18, fontWeight: '700', fontFamily: fonts.bold }}>{t('receipt.title')}</Text>
          <Text style={[type.money, { color: colors.onGreen, fontSize: 30 }]}>{formatRs(net)}</Text>
        </View>

        <View style={{ marginTop: -36, marginHorizontal: space.lg, alignItems: 'center' }}>
          <View style={{ backgroundColor: '#fff', paddingHorizontal: space.lg, paddingVertical: space.lg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line }}>
            <Text selectable style={{ fontFamily: 'monospace', fontSize: 13, lineHeight: 18, color: '#222' }}>{lines.join('\n')}</Text>
          </View>
        </View>
        {note ? <View style={{ padding: space.lg }}><Message tone={noteTone} text={note} /></View> : null}
      </ScrollView>

      <View style={{ padding: space.md, gap: space.sm, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title={t('receipt.print')} kind="secondary" icon="print-outline" onPress={print} style={{ flex: 1 }} />
          <Button title={t('receipt.pdfShare')} kind="secondary" icon="share-outline" onPress={share} style={{ flex: 1 }} />
        </View>
        <Button title={t('receipt.whatsappShare')} kind="secondary" icon="logo-whatsapp" onPress={shareWhatsApp} />
        <Button title={t('receipt.newBill')} icon="add-circle" onPress={done} />
      </View>
    </View>
  );
}
