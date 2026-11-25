import { useCallback, useEffect, useState } from 'react';
import { formatRs, stockStatus, toCsv, type Paisa } from '@retail-pos/core';
import type { ProductSnapshot } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { downloadCsv } from '../lib/download';
import { errorText } from '../lib/errors';
import { useLang } from '../lib/i18n';

const rupees = (paisa: number | undefined) => (paisa === undefined ? '' : (paisa / 100).toFixed(2));

export default function Items() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const [text, setText] = useState('');
  const [items, setItems] = useState<ProductSnapshot[]>();
  const [error, setError] = useState('');

  const load = useCallback(
    async (search: string) => {
      setError('');
      try {
        const path = search.trim() ? `/products?search=${encodeURIComponent(search.trim())}` : '/products';
        setItems((await core.transport.request('GET', path)) as ProductSnapshot[]);
      } catch (e) {
        setItems(undefined);
        setError(errorText(e, lang));
      }
    },
    [core, lang],
  );

  useEffect(() => {
    const t = setTimeout(() => void load(text), text ? 300 : 0);
    return () => clearTimeout(t);
  }, [text, load]);

  function exportCsv() {
    if (!items || items.length === 0) return;
    const rows = [
      [t('items.csv.name'), t('items.csv.barcode'), t('items.csv.unit'), t('items.csv.stock'), t('items.csv.costRate'), t('items.csv.saleRate')],
      ...items.map((p) => [p.name, p.barcode ?? '', p.unit, p.onHand, rupees(p.costPrice), (p.salePrice / 100).toFixed(2)]),
    ];
    downloadCsv(`items-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows));
  }

  return (
    <div>
      <h1 className="page-title">{t('nav.items')}</h1>
      <div className="search-row" style={{ justifyContent: 'space-between' }}>
        <input placeholder={t('common.itemSearchPlaceholder')} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn btn-secondary" disabled={!items || items.length === 0} onClick={exportCsv}>
          {t('items.exportButton')}
        </button>
      </div>
      {error ? <div className="msg msg-danger">{error}</div> : null}
      <div className="card" style={{ padding: 0 }}>
        <table>
          <thead>
            <tr><th>{t('common.name')}</th><th>{t('items.unit')}</th><th style={{ textAlign: 'right' }}>{t('items.stock')}</th><th style={{ textAlign: 'right' }}>{t('items.cost')}</th><th style={{ textAlign: 'right' }}>{t('items.saleRate')}</th></tr>
          </thead>
          <tbody>
            {(items ?? []).map((p) => {
              const status = stockStatus(p.onHand, p.reorderLevel);
              return (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.unit}</td>
                  <td style={{ textAlign: 'right' }}>
                    {p.onHand} {status !== 'OK' ? <span className={`pill ${status === 'OUT' ? 'pill-danger' : 'pill-danger'}`} style={{ marginLeft: 6 }}>{status === 'OUT' ? t('items.outOfStock') : t('items.lowStock')}</span> : null}
                  </td>
                  <td style={{ textAlign: 'right' }}>{p.costPrice !== undefined ? formatRs(p.costPrice as Paisa) : '—'}</td>
                  <td style={{ textAlign: 'right' }}>{formatRs(p.salePrice)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {items && items.length === 0 ? <div className="empty">{text ? t('items.noneFound') : t('items.noneYet')}</div> : null}
      </div>
    </div>
  );
}
