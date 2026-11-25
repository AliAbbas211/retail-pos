import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatRs } from '@retail-pos/core';
import type { SupplierView } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { errorText } from '../lib/errors';
import { useLang } from '../lib/i18n';

export default function Suppliers() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const [text, setText] = useState('');
  const [suppliers, setSuppliers] = useState<SupplierView[]>();
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [addError, setAddError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (search: string) => {
      if (!core.session.can('purchases.manage')) return;
      setError('');
      try {
        setSuppliers(await core.purchasing.listSuppliers(search));
      } catch (e) {
        setSuppliers(undefined);
        setError(errorText(e, lang));
      }
    },
    [core, lang],
  );

  useEffect(() => {
    const t = setTimeout(() => void load(text), text ? 300 : 0);
    return () => clearTimeout(t);
  }, [text, load]);

  async function save() {
    if (!name.trim()) return;
    setBusy(true);
    setAddError('');
    try {
      await core.purchasing.createSupplier({ name, ...(phone.trim() && { phone }), ...(address.trim() && { address }) });
      setName('');
      setPhone('');
      setAddress('');
      setAdding(false);
      void load(text);
    } catch (e) {
      setAddError(errorText(e, lang));
    } finally {
      setBusy(false);
    }
  }

  if (!core.session.can('purchases.manage')) {
    return <div className="msg msg-danger">{t('suppliers.permission')}</div>;
  }

  return (
    <div>
      <h1 className="page-title">{t('nav.suppliers')}</h1>

      <div className="search-row">
        <input placeholder={t('suppliers.searchPlaceholder')} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn btn-secondary" onClick={() => setAdding((a) => !a)}>
          {adding ? t('common.close') : t('suppliers.newSupplier')}
        </button>
      </div>

      {adding ? (
        <div className="card">
          <h2>{t('suppliers.newSupplierTitle')}</h2>
          <div className="field"><label>{t('common.name')}</label><input value={name} onChange={(e) => setName(e.target.value)} style={{ width: '100%' }} autoFocus /></div>
          <div className="field"><label>{t('suppliers.phoneOptional')}</label><input value={phone} onChange={(e) => setPhone(e.target.value)} style={{ width: '100%' }} /></div>
          <div className="field"><label>{t('suppliers.addressOptional')}</label><input value={address} onChange={(e) => setAddress(e.target.value)} style={{ width: '100%' }} /></div>
          {addError ? <div className="msg msg-danger">{addError}</div> : null}
          <button className="btn btn-primary" disabled={!name.trim() || busy} onClick={save}>{busy ? t('common.wait') : t('common.save')}</button>
        </div>
      ) : null}

      {error ? <div className="msg msg-danger">{error}</div> : null}

      <div className="card" style={{ padding: 0 }}>
        <table>
          <thead>
            <tr><th>{t('common.name')}</th><th>{t('common.phone')}</th><th style={{ textAlign: 'right' }}>{t('suppliers.payable')}</th></tr>
          </thead>
          <tbody>
            {(suppliers ?? []).map((s) => (
              <tr key={s.id}>
                <td><Link to={`/suppliers/${s.id}`}>{s.name}</Link></td>
                <td>{s.phone ?? ''}</td>
                <td style={{ textAlign: 'right', fontWeight: 700, color: s.payable > 0 ? 'var(--danger)' : 'var(--ok)' }}>{formatRs(s.payable)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {suppliers && suppliers.length === 0 ? <div className="empty">{text ? t('suppliers.noneFound') : t('suppliers.noneYet')}</div> : null}
      </div>
    </div>
  );
}
