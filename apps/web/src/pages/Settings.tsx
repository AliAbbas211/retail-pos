import { useEffect, useState } from 'react';
import type { PaperWidth } from '@retail-pos/pos-kit';
import { useApp } from '../lib/app';
import { useLang } from '../lib/i18n';
import { hasPairedUsbPrinter, requestUsbPrinter, usbPrintingSupported } from '../lib/webusb-print';

export default function Settings() {
  const { core, user, saveProfile } = useApp();
  const { t } = useLang();
  const allowed = core.session.can('settings.manage') || user?.role !== 'CASHIER';

  const [shopName, setShopName] = useState(core.profile.shopName);
  const [address, setAddress] = useState(core.profile.address);
  const [phone, setPhone] = useState(core.profile.phone);
  const [footer, setFooter] = useState(core.profile.footer);
  const [paperWidth, setPaperWidth] = useState<PaperWidth>(core.profile.paperWidth);
  const [saved, setSaved] = useState(false);

  const [printerPaired, setPrinterPaired] = useState(false);
  const [printerBusy, setPrinterBusy] = useState(false);
  useEffect(() => {
    void hasPairedUsbPrinter().then(setPrinterPaired);
  }, []);

  async function connectPrinter() {
    setPrinterBusy(true);
    try {
      const ok = await requestUsbPrinter();
      if (ok) setPrinterPaired(await hasPairedUsbPrinter());
    } finally {
      setPrinterBusy(false);
    }
  }

  if (!allowed) {
    return (
      <div>
        <h1 className="page-title">{t('nav.settings')}</h1>
        <div className="msg msg-danger">{t('settings.permission')}</div>
      </div>
    );
  }

  async function save() {
    await saveProfile({ shopName, address, phone, footer, paperWidth });
    setSaved(true);
  }

  return (
    <div>
      <h1 className="page-title">{t('nav.settings')}</h1>

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>{t('settings.shopDetailsTitle')}</h2>
        <div className="field">
          <label>{t('settings.shopNameLabel')}</label>
          <input value={shopName} onChange={(e) => { setShopName(e.target.value); setSaved(false); }} style={{ width: '100%' }} />
        </div>
        <div className="field">
          <label>{t('common.address')}</label>
          <input value={address} onChange={(e) => { setAddress(e.target.value); setSaved(false); }} style={{ width: '100%' }} />
        </div>
        <div className="field">
          <label>{t('common.phone')}</label>
          <input value={phone} onChange={(e) => { setPhone(e.target.value); setSaved(false); }} style={{ width: '100%' }} />
        </div>
        <div className="field">
          <label>{t('settings.receiptFooterLabel')}</label>
          <input value={footer} onChange={(e) => { setFooter(e.target.value); setSaved(false); }} style={{ width: '100%' }} />
        </div>
        <div className="field">
          <label>{t('settings.paperWidthLabel')}</label>
          <div>
            <span className={`chip ${paperWidth === 32 ? 'active' : ''}`} onClick={() => { setPaperWidth(32); setSaved(false); }}>{t('settings.paperWidth58')}</span>
            <span className={`chip ${paperWidth === 42 || paperWidth === 48 ? 'active' : ''}`} onClick={() => { setPaperWidth(48); setSaved(false); }}>{t('settings.paperWidth80')}</span>
          </div>
        </div>
        {saved ? <div className="msg msg-ok">{t('common.savedDone')}</div> : null}
        <button className="btn btn-primary" onClick={() => void save()}>{t('common.save')}</button>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>{t('settings.printerTitle')}</h2>
        <p style={{ color: 'var(--muted)', fontSize: 14, marginTop: 0 }}>{t('settings.printerFooter')}</p>
        {!usbPrintingSupported() ? (
          <div className="msg msg-danger">{t('settings.printerBrowserUnsupported')}</div>
        ) : printerPaired ? (
          <div className="msg msg-ok">{t('settings.printerPaired')}</div>
        ) : null}
        {usbPrintingSupported() ? (
          <button className="btn btn-secondary" disabled={printerBusy} onClick={() => void connectPrinter()}>
            {printerPaired ? t('settings.printerReconnect') : t('settings.printerConnect')}
          </button>
        ) : null}
      </div>

      <div className="card">
        <h2>{t('settings.serverLabel')}</h2>
        <p style={{ fontSize: 13, color: 'var(--muted)', margin: 0 }}>{core.apiUrl}</p>
      </div>
    </div>
  );
}
