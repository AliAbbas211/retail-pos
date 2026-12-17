import { useCallback, useEffect, useState } from 'react';
import { formatRs, toCsv, type ActivityEntry } from '@retail-pos/core';
import { useApp } from '../lib/app';
import { downloadCsv } from '../lib/download';
import { errorText } from '../lib/errors';
import { useLang } from '../lib/i18n';
import { daysAgo, monthStart, todayShopDate } from './Reports';

type Preset = 'last7' | 'thisMonth' | 'custom';
type TypeFilter = 'ALL' | 'SALE' | 'RETURN';

export default function ActivityLog() {
  const { core } = useApp();
  const { lang, t } = useLang();
  const canView = core.session.can('reports.view');

  const [preset, setPreset] = useState<Preset>('last7');
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(todayShopDate());
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL');
  const [items, setItems] = useState<ActivityEntry[]>();
  const [error, setError] = useState('');

  const load = useCallback(
    async (range: { from: string; to: string }) => {
      if (!canView) return;
      setError('');
      if (range.from > range.to) {
        setError(t('reports.invalidRange'));
        setItems(undefined);
        return;
      }
      try {
        setItems((await core.activityLog.list(range)).items);
      } catch (e) {
        setItems(undefined);
        setError(errorText(e, lang));
      }
    },
    [core, canView, lang, t],
  );

  useEffect(() => void load({ from, to }), [from, to, load]);

  function applyPreset(p: Preset) {
    setPreset(p);
    if (p === 'last7') { setFrom(daysAgo(6)); setTo(todayShopDate()); }
    else if (p === 'thisMonth') { setFrom(monthStart()); setTo(todayShopDate()); }
  }

  const shown = (items ?? []).filter((i) => typeFilter === 'ALL' || i.type === typeFilter);

  function exportCsv() {
    downloadCsv(
      `activity-${from}-to-${to}.csv`,
      toCsv([
        [t('activity.time'), t('activity.staff'), 'Type', t('activity.refNo'), t('activity.amount'), t('activity.discount')],
        ...shown.map((i) => [new Date(i.at).toLocaleString(), i.staffName, i.type, i.refNo, (i.amount / 100).toFixed(2), i.discount !== undefined ? (i.discount / 100).toFixed(2) : '']),
      ]),
    );
  }

  if (!canView) {
    return <div className="msg msg-danger">{t('activity.permission')}</div>;
  }

  return (
    <div>
      <h1 className="page-title">{t('nav.activityLog')}</h1>

      <div style={{ marginBottom: 16, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span className={`chip ${preset === 'last7' ? 'active' : ''}`} onClick={() => applyPreset('last7')}>{t('reports.rangeLast7')}</span>
          <span className={`chip ${preset === 'thisMonth' ? 'active' : ''}`} onClick={() => applyPreset('thisMonth')}>{t('reports.rangeThisMonth')}</span>
          <span className={`chip ${preset === 'custom' ? 'active' : ''}`} onClick={() => setPreset('custom')}>{t('reports.rangeCustom')}</span>
          {preset === 'custom' ? (
            <>
              <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
              <span>{t('reports.to')}</span>
              <input type="date" value={to} min={from} max={todayShopDate()} onChange={(e) => setTo(e.target.value)} />
            </>
          ) : null}
          <span className={`chip ${typeFilter === 'ALL' ? 'active' : ''}`} onClick={() => setTypeFilter('ALL')}>{t('activity.filterAll')}</span>
          <span className={`chip ${typeFilter === 'SALE' ? 'active' : ''}`} onClick={() => setTypeFilter('SALE')}>{t('activity.filterSale')}</span>
          <span className={`chip ${typeFilter === 'RETURN' ? 'active' : ''}`} onClick={() => setTypeFilter('RETURN')}>{t('activity.filterReturn')}</span>
        </div>
        {items ? <button className="btn btn-secondary" onClick={exportCsv}>{t('activity.exportButton')}</button> : null}
      </div>

      {error ? <div className="msg msg-danger">{error}</div> : null}
      {!error && !items ? <div className="empty">{t('activity.loading')}</div> : null}

      {items ? (
        <div className="card" style={{ padding: 0 }}>
          <table>
            <thead>
              <tr>
                <th>{t('activity.time')}</th>
                <th>{t('activity.staff')}</th>
                <th>{t('activity.refNo')}</th>
                <th style={{ textAlign: 'right' }}>{t('activity.amount')}</th>
                <th style={{ textAlign: 'right' }}>{t('activity.discount')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr key={`${i.type}-${i.refNo}`}>
                  <td>{new Date(i.at).toLocaleString()}</td>
                  <td>
                    {i.staffName}
                    <span className={`pill ${i.type === 'RETURN' ? 'pill-danger' : 'pill-ok'}`} style={{ marginLeft: 8 }}>
                      {i.type === 'RETURN' ? t('activity.filterReturn') : t('activity.filterSale')}
                    </span>
                  </td>
                  <td>{i.refNo}</td>
                  <td style={{ textAlign: 'right' }}>{formatRs(i.amount)}</td>
                  <td style={{ textAlign: 'right' }}>{i.discount !== undefined ? formatRs(i.discount) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 ? <div className="empty">{t('activity.noneInRange')}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
