import { useCallback, useEffect, useMemo, useState } from 'react';
import { categoryIconKey, formatRs, stockStatus, swatchFor, type IconKey, type Paisa } from '@retail-pos/core';
import type { ProductSnapshot } from '@retail-pos/sync-client';
import { useApp } from '../lib/app';
import { BarcodeTag, expandLabels, type LabelSpec } from '../lib/barcode-labels';
import { downloadXlsx } from '../lib/download';
import { errorText } from '../lib/errors';
import { Icon } from '../lib/icons';
import { fill, useLang } from '../lib/i18n';
import { parseImportRows } from '../lib/import-items';
import { isQuickSaleProduct } from '../lib/quick-sale';

/** Reads a selected photo as base64 (no `data:` prefix), the shape core.catalog.setImage wants. */
function fileToPicture(file: File): Promise<{ mime: string; base64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const result = String(reader.result);
      resolve({ mime: file.type || 'image/jpeg', base64: result.slice(result.indexOf(',') + 1) });
    };
    reader.readAsDataURL(file);
  });
}

const rupees = (paisa: number | undefined) => (paisa === undefined ? '' : (paisa / 100).toFixed(2));

/** Same groups as the cashier screen (Sale.tsx) and the customer app, so an item always sits under
 * the same category heading everywhere in the system. */
const CATEGORIES: ReadonlyArray<IconKey> = ['produce', 'bakery', 'dairy', 'egg', 'drink', 'snack', 'spice', 'grocery', 'household', 'personalCare', 'generic'];

type Draft = {
  name: string;
  barcode: string;
  unit: string;
  costPrice: string;
  salePrice: string;
  openingStock: string;
  /** "Max N boxes/cartons per order (or per day)" -- off by default. */
  limitOn: boolean;
  limitQty: string;
  limitPeriod: 'PER_ORDER' | 'PER_DAY';
};
const BLANK_DRAFT: Draft = { name: '', barcode: '', unit: 'pc', costPrice: '', salePrice: '', openingStock: '', limitOn: false, limitQty: '', limitPeriod: 'PER_ORDER' };

function toPaisa(rs: string): number | undefined {
  const n = Number(rs.trim());
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : undefined;
}

/** A catalog item's card photo: a real uploaded photo (Settings > Items) if the shop has one, else
 * a clean icon-on-colour-swatch card for that item's category. No third-party placeholder photo is
 * fetched here -- a free hotlink service can block or go down without warning, which isn't
 * acceptable for a screen the shop depends on all day. */
function ItemPhoto({ product, imageUrl }: { product: ProductSnapshot; imageUrl: string | undefined }) {
  const [failed, setFailed] = useState(false);
  const swatch = swatchFor(product.id);
  const src = failed ? undefined : imageUrl;
  return src ? (
    <img src={src} alt="" className="item-card-img" onError={() => setFailed(true)} loading="lazy" />
  ) : (
    <span className="item-card-img item-card-fallback" style={{ background: swatch.bg, color: swatch.fg }}>
      <Icon name={categoryIconKey(product.name)} size={28} />
    </span>
  );
}

export default function Items() {
  const { core, syncNow, version } = useApp();
  const { lang, t } = useLang();
  const canManage = core.session.can('products.manage');

  const [text, setText] = useState('');
  const [view, setView] = useState<'all' | IconKey>('all');
  const [error, setError] = useState('');

  const [editing, setEditing] = useState<ProductSnapshot | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(BLANK_DRAFT);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const [labelPicker, setLabelPicker] = useState(false);
  const [labelQty, setLabelQty] = useState<Record<string, string>>({});
  const [printSheet, setPrintSheet] = useState<LabelSpec[] | null>(null);

  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | undefined>(undefined);
  const [importBusy, setImportBusy] = useState(false);
  const [importMsg, setImportMsg] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      await syncNow();
    } catch (e) {
      setError(errorText(e, lang));
    }
  }, [syncNow, lang]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Quick Rs sales each leave behind a one-off "Quick Sale" product (see quick-sale.ts) -- it's a
  // receipt line, not real stock to manage, so it's kept out of the manage-items grid entirely.
  const allProducts = useMemo(() => core.cache.products().filter((p) => !isQuickSaleProduct(p.name)), [core, version]);
  const categoryCounts = useMemo(() => {
    const counts = new Map<IconKey, number>();
    for (const p of allProducts) {
      const key = categoryIconKey(p.name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [allProducts]);

  const items = useMemo(() => {
    const base = text.trim() ? core.cache.search(text).filter((p) => !isQuickSaleProduct(p.name)) : view === 'all' ? allProducts : allProducts.filter((p) => categoryIconKey(p.name) === view);
    return base;
  }, [core, text, view, allProducts, version]);

  async function exportExcel() {
    if (items.length === 0) return;
    const rows: (string | number)[][] = [
      [t('items.csv.name'), t('items.csv.barcode'), t('items.csv.unit'), t('items.csv.stock'), t('items.csv.costRate'), t('items.csv.saleRate')],
      ...items.map((p) => [p.name, p.barcode ?? '', p.unit, p.onHand, Number(rupees(p.costPrice)) || 0, p.salePrice / 100]),
    ];
    await downloadXlsx(`items-${new Date().toISOString().slice(0, 10)}.xlsx`, t('items.manageTitle'), rows);
  }

  /** Bulk-adds items from an uploaded Excel/CSV file (same column order the export writes). Each
   * row is created one at a time via the already-validated createProduct API, so a bad row (e.g. a
   * repeated barcode) is simply skipped rather than aborting the whole import. */
  async function importExcel(file: File) {
    setImportMsg('');
    setError('');
    setImportBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const XLSX = await import('xlsx');
      const book = XLSX.read(buf, { type: 'array' });
      const sheet = book.Sheets[book.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<(string | number)[]>(sheet, { header: 1, blankrows: false });
      const { products, skipped } = parseImportRows(rows);
      let created = 0;
      let failed = skipped;
      for (const input of products) {
        try {
          await core.catalog.createProduct(input);
          created++;
        } catch {
          failed++;
        }
      }
      await syncNow();
      setImportMsg(fill(t('items.importDone'), { created, skipped: failed }));
    } catch (e) {
      setError(errorText(e, lang));
    } finally {
      setImportBusy(false);
    }
  }

  function openLabelPicker() {
    setLabelQty({});
    setLabelPicker(true);
  }

  function printLabels() {
    const specs: LabelSpec[] = items
      .filter((p) => p.barcode)
      .map((p) => ({ id: p.id, name: p.name, barcode: p.barcode as string, price: p.salePrice, qty: Number(labelQty[p.id] ?? '0') }));
    const sheet = expandLabels(specs);
    if (sheet.length === 0) return;
    setLabelPicker(false);
    setPrintSheet(sheet);
  }

  if (printSheet) {
    return (
      <div>
        <div className="no-print" style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <button className="btn btn-primary" onClick={() => window.print()}>{t('items.labelsPrintButton')}</button>
          <button className="btn btn-secondary" onClick={() => setPrintSheet(null)}>{t('common.cancel')}</button>
        </div>
        <div className="label-sheet">
          {printSheet.map((l, i) => (
            <BarcodeTag key={`${l.id}-${i}`} name={l.name} barcode={l.barcode} price={l.price} />
          ))}
        </div>
      </div>
    );
  }

  function openNew() {
    setDraft({ ...BLANK_DRAFT, unit: 'pc' });
    setFormError('');
    setImageFile(null);
    setImagePreview(undefined);
    setEditing('new');
  }

  function openEdit(p: ProductSnapshot) {
    setDraft({
      name: p.name,
      barcode: p.barcode ?? '',
      unit: p.unit,
      costPrice: rupees(p.costPrice),
      salePrice: rupees(p.salePrice),
      openingStock: '',
      limitOn: p.purchaseLimit !== undefined,
      limitQty: p.purchaseLimit ? String(p.purchaseLimit.quantity) : '',
      limitPeriod: p.purchaseLimit?.period ?? 'PER_ORDER',
    });
    setFormError('');
    setImageFile(null);
    setImagePreview(core.catalog.imageUrl(p.id));
    setEditing(p);
  }

  function pickImage(file: File | undefined) {
    if (!file) return;
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
  }

  async function save() {
    if (!draft.name.trim()) {
      setFormError(t('items.nameRequired'));
      return;
    }
    const costPrice = draft.costPrice.trim() ? toPaisa(draft.costPrice) : 0;
    const salePrice = toPaisa(draft.salePrice);
    if (costPrice === undefined || salePrice === undefined) {
      setFormError(t('errors.VALIDATION_FAILED'));
      return;
    }
    const limitQty = draft.limitOn ? Number(draft.limitQty) : undefined;
    if (draft.limitOn && !(Number.isFinite(limitQty) && (limitQty as number) > 0)) {
      setFormError(t('errors.VALIDATION_FAILED'));
      return;
    }
    const purchaseLimit = limitQty !== undefined ? { quantity: limitQty, period: draft.limitPeriod } : undefined;
    setBusy(true);
    setFormError('');
    try {
      let productId: string;
      if (editing === 'new') {
        const openingStock = draft.openingStock.trim() ? Number(draft.openingStock) : undefined;
        const made = await core.catalog.createProduct({
          name: draft.name.trim(),
          ...(draft.barcode.trim() && { barcode: draft.barcode.trim() }),
          unit: draft.unit.trim() || 'pc',
          costPrice,
          salePrice,
          ...(openingStock !== undefined && { openingStock }),
          ...(purchaseLimit && { purchaseLimit }),
        });
        productId = made.id;
      } else if (editing) {
        await core.catalog.updateProduct(editing.id, {
          name: draft.name.trim(),
          barcode: draft.barcode.trim(),
          costPrice,
          salePrice,
        });
        const hadLimit = editing.purchaseLimit !== undefined;
        const limitChanged = purchaseLimit
          ? editing.purchaseLimit?.quantity !== purchaseLimit.quantity || editing.purchaseLimit?.period !== purchaseLimit.period
          : hadLimit;
        if (limitChanged) await core.catalog.setPurchaseLimit(editing.id, purchaseLimit ?? null);
        productId = editing.id;
      } else {
        productId = '';
      }
      if (imageFile && productId) {
        const picture = await fileToPicture(imageFile);
        await core.catalog.setImage(productId, picture);
      }
      setEditing(null);
    } catch (e) {
      setFormError(errorText(e, lang));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h1 className="page-title">{t('items.manageTitle')}</h1>

      <div className="items-layout">
        <div className="items-sidebar">
          <button type="button" className={`items-sidebar-row${view === 'all' ? ' active' : ''}`} onClick={() => setView('all')}>
            <span>{t('category.all')}</span>
            <span className="items-sidebar-count">{allProducts.length}</span>
          </button>
          {CATEGORIES.map((key) => (
            <button type="button" key={key} className={`items-sidebar-row${view === key ? ' active' : ''}`} onClick={() => setView(key)}>
              <span>{t(`category.${key}`)}</span>
              <span className="items-sidebar-count">{categoryCounts.get(key) ?? 0}</span>
            </button>
          ))}
        </div>

        <div className="items-main">
          <div className="search-row" style={{ justifyContent: 'space-between' }}>
            <input placeholder={t('common.itemSearchPlaceholder')} value={text} onChange={(e) => setText(e.target.value)} />
            {canManage ? (
              <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>
                {importBusy ? t('common.wait') : t('items.importButton')}
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  style={{ display: 'none' }}
                  disabled={importBusy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void importExcel(file);
                  }}
                />
              </label>
            ) : null}
            <button className="btn btn-secondary" disabled={items.length === 0} onClick={() => void exportExcel()}>
              {t('items.exportButton')}
            </button>
            <button className="btn btn-secondary" disabled={items.length === 0} onClick={openLabelPicker}>
              {t('items.labelsButton')}
            </button>
          </div>
          {importMsg ? <div className="msg msg-ok">{importMsg}</div> : null}
          {error ? <div className="msg msg-danger">{error}</div> : null}

          {labelPicker ? (
            <div className="card">
              <h2>{t('items.labelsPickerTitle')}</h2>
              <div style={{ maxHeight: 320, overflowY: 'auto' }}>
                {items.map((p) => (
                  <div className="row" key={p.id} style={{ opacity: p.barcode ? 1 : 0.5 }}>
                    <span>{p.name}{!p.barcode ? ` (${t('items.labelsNoBarcode')})` : ''}</span>
                    <input
                      value={labelQty[p.id] ?? ''}
                      onChange={(e) => setLabelQty((q) => ({ ...q, [p.id]: e.target.value }))}
                      disabled={!p.barcode}
                      inputMode="numeric"
                      placeholder="0"
                      style={{ width: 60 }}
                    />
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button className="btn btn-primary" onClick={printLabels}>{t('items.labelsPrintButton')}</button>
                <button className="btn btn-secondary" onClick={() => setLabelPicker(false)}>{t('common.cancel')}</button>
              </div>
            </div>
          ) : null}

          {editing ? (
            <div className="card">
              <h2>{editing === 'new' ? t('items.addModalTitle') : t('items.editModalTitle')}</h2>
              <div className="field"><label>{t('common.name')}</label><input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} style={{ width: '100%' }} autoFocus /></div>
              <div className="field">
                <label>{t('items.photoLabel')}</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {imagePreview ? <img src={imagePreview} alt="" style={{ width: 52, height: 52, borderRadius: 10, objectFit: 'cover' }} /> : null}
                  <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>
                    {t('items.photoTakeButton')}
                    <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={(e) => pickImage(e.target.files?.[0])} />
                  </label>
                </div>
              </div>
              <div className="field"><label>{t('items.barcode')}</label><input value={draft.barcode} onChange={(e) => setDraft((d) => ({ ...d, barcode: e.target.value }))} style={{ width: '100%' }} /></div>
              {editing === 'new' ? <div className="field"><label>{t('items.unit')}</label><input value={draft.unit} onChange={(e) => setDraft((d) => ({ ...d, unit: e.target.value }))} style={{ width: '100%' }} /></div> : null}
              <div className="field"><label>{t('items.costRate')}</label><input value={draft.costPrice} onChange={(e) => setDraft((d) => ({ ...d, costPrice: e.target.value }))} inputMode="decimal" style={{ width: '100%' }} /></div>
              <div className="field"><label>{t('items.saleRateRs')}</label><input value={draft.salePrice} onChange={(e) => setDraft((d) => ({ ...d, salePrice: e.target.value }))} inputMode="decimal" style={{ width: '100%' }} /></div>
              {editing === 'new' ? <div className="field"><label>{t('items.openingStock')}</label><input value={draft.openingStock} onChange={(e) => setDraft((d) => ({ ...d, openingStock: e.target.value }))} inputMode="numeric" style={{ width: '100%' }} /></div> : null}
              <div className="field">
                <label>
                  <input type="checkbox" checked={draft.limitOn} onChange={(e) => setDraft((d) => ({ ...d, limitOn: e.target.checked }))} />
                  {' '}{t('items.purchaseLimitOn')}
                </label>
                {draft.limitOn ? (
                  <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                    <input
                      value={draft.limitQty}
                      onChange={(e) => setDraft((d) => ({ ...d, limitQty: e.target.value }))}
                      inputMode="numeric"
                      placeholder={t('items.purchaseLimitQty')}
                      style={{ width: '45%' }}
                    />
                    <select value={draft.limitPeriod} onChange={(e) => setDraft((d) => ({ ...d, limitPeriod: e.target.value as 'PER_ORDER' | 'PER_DAY' }))} style={{ width: '55%' }}>
                      <option value="PER_ORDER">{t('items.purchaseLimitPerOrder')}</option>
                      <option value="PER_DAY">{t('items.purchaseLimitPerDay')}</option>
                    </select>
                  </div>
                ) : null}
              </div>
              {formError ? <div className="msg msg-danger">{formError}</div> : null}
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? t('common.wait') : t('common.save')}</button>
                <button className="btn btn-secondary" disabled={busy} onClick={() => setEditing(null)}>{t('common.cancel')}</button>
              </div>
            </div>
          ) : null}

          <div className="item-card-grid">
            {canManage ? (
              <button type="button" className="item-add-tile" onClick={openNew}>
                <span className="item-add-tile-plus">+</span>
                <span>{t('items.addNewTile')}</span>
              </button>
            ) : null}
            {items.map((p) => {
              const status = stockStatus(p.onHand, p.reorderLevel);
              return (
                <button type="button" key={p.id} className="item-card" onClick={() => canManage && openEdit(p)}>
                  <ItemPhoto product={p} imageUrl={core.catalog.imageUrl(p.id)} />
                  {status !== 'OK' ? <span className={`item-card-stock-pill ${status === 'OUT' ? 'pill-danger' : 'pill-danger'}`}>{status === 'OUT' ? t('items.outOfStock') : t('items.lowStock')}</span> : null}
                  <span className="item-card-name">{p.name}</span>
                  <span className="item-card-price">{formatRs(p.salePrice)}</span>
                </button>
              );
            })}
          </div>
          {items.length === 0 ? <div className="empty">{text ? t('items.noneFound') : view === 'all' ? t('items.noneYet') : t('items.inThisCategory')}</div> : null}
        </div>
      </div>
    </div>
  );
}
