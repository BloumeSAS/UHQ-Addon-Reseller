import { useEffect, useMemo, useState } from 'react';
import { useAddon } from '../context';
import { useT } from '../i18n';
import { useApi, useLoad } from '../lib/api';
import { copyText, fmtMoney, fmtNum, fmtPrice } from '../lib/format';
import { ErrorBox, Field, Loading, Notice } from './ui';

export interface Product {
  id: string;
  name: string;
  /** Prix au Go, remise revendeur déjà comprise. */
  pricePerGb: number;
  publicPricePerGb: number;
  minAmount: number;
  maxAmount: number | null;
  stepAmount: number;
  countries: string[];
}

export interface Quote {
  price: number;
  balance: number;
  enoughBalance: boolean;
  withinKeyLimits: boolean;
}

interface PurchaseResult {
  proxy: { id: string; label: string; host: string; port: number; username: string; password: string; totalGb: number };
  imported: boolean;
  importError: string | null;
  category: string | null;
  countryError: string | null;
  recovered: boolean;
}

/**
 * Formulaire d'achat d'un proxy UHQ.Monster + import dans une catégorie du panel.
 * Même composant pour la page de l'addon et pour le widget de la page « Pool » (`compact`).
 * Aucun achat sans confirmation explicite du coût.
 */
export function BuyForm({ compact = false, onDone }: { compact?: boolean; onDone?: () => void }) {
  const t = useT();
  const { lang } = useAddon();
  const api = useApi();
  const products = useLoad<Product[]>('products');
  const cats = useLoad<string[]>('categories');
  const account = useLoad<{ balance: number }>('account');

  const [productId, setProductId] = useState('');
  const [amount, setAmount] = useState('');
  const [country, setCountry] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [label, setLabel] = useState('');
  const [category, setCategory] = useState('');
  const [doImport, setDoImport] = useState(true);
  const [step, setStep] = useState<'form' | 'confirm' | 'busy' | 'done'>('form');
  const [error, setError] = useState('');
  const [result, setResult] = useState<PurchaseResult | null>(null);
  const [copied, setCopied] = useState(false);

  const product = useMemo(() => products.data?.find((p) => p.id === productId) ?? null, [products.data, productId]);

  // Premier produit sélectionné par défaut, quantité minimale pré-remplie.
  useEffect(() => {
    if (!productId && products.data?.length) {
      setProductId(products.data[0].id);
    }
  }, [products.data, productId]);
  useEffect(() => {
    if (product) setAmount(String(product.minAmount || 1));
    setCountry('');
  }, [product?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const amountNum = Number(amount);
  // Indicatif (le prix au Go comprend déjà la remise) : le prix exact est demandé à UHQ.Monster avant la confirmation.
  const estimated = product && amountNum > 0 ? Math.round(product.pricePerGb * amountNum * 100) / 100 : null;
  const outOfLimits = !!product && (amountNum < product.minAmount || (product.maxAmount !== null && amountNum > product.maxAmount));
  const tooExpensive = estimated !== null && account.data ? Number(account.data.balance) < estimated : false;
  const valid = !!product && Number.isInteger(amountNum) && amountNum > 0 && !outOfLimits;
  const unit = t('unit.gb');

  const askPrice = async () => {
    setQuoting(true);
    setError('');
    try {
      setQuote(await api.post<Quote>('quote', { productId, amountGb: amountNum }));
      setStep('confirm');
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setQuoting(false);
    }
  };

  const submit = async () => {
    setStep('busy');
    setError('');
    try {
      const r = await api.post<PurchaseResult>('proxies', {
        productId,
        amountGb: amountNum,
        ...(country ? { country } : {}),
        expectedPrice: quote?.price,
        ...(label.trim() ? { label: label.trim() } : {}),
        ...(category ? { category } : {}),
        import: doImport,
      });
      setResult(r);
      setStep('done');
      account.reload();
      onDone?.();
    } catch (e: any) {
      setError(String(e?.message ?? e));
      setStep('form');
    }
  };

  if (products.loading && !products.data) return <Loading />;
  if (products.error) return <ErrorBox message={products.error} onRetry={products.reload} />;

  if (step === 'done' && result) {
    const line = `${result.proxy.host}:${result.proxy.port}:${result.proxy.username}:${result.proxy.password}`;
    return (
      <div className="success-box space-y-3">
        <div className="text-bold">✅ {t('buy.done')} — {result.proxy.label}</div>
        {result.recovered && <Notice tone="warn">{t('buy.recovered')}</Notice>}
        <div className="codebox">
          <code>{line}</code>
          <button className="btn btn-outline btn-sm" onClick={async () => { setCopied(await copyText(line)); setTimeout(() => setCopied(false), 1500); }}>
            {copied ? t('copied') : t('copy')}
          </button>
        </div>
        {result.countryError && <Notice tone="warn">{t('buy.countryFailed')} {result.countryError}</Notice>}
        {result.imported ? (
          <div className="text-sm text-green">{t('buy.imported', { cat: result.category ?? t('buy.globalPool') })}</div>
        ) : doImport ? (
          <Notice tone="warn">{t('buy.importFailed')} {result.importError}</Notice>
        ) : null}
        <button className="btn btn-outline btn-sm" onClick={() => { setStep('form'); setResult(null); }}>{t('buy.another')}</button>
      </div>
    );
  }

  return (
    <div className={`space-y-3 ${compact ? 'widget-form' : ''}`}>
      {error && <ErrorBox message={error} />}

      <div className="form-grid">
        <Field label={t('buy.product')}>
          <select className="input" value={productId} onChange={(e) => setProductId(e.target.value)} disabled={step !== 'form'}>
            {products.data?.map((p) => (
              <option key={p.id} value={p.id}>{p.name} — {fmtPrice(p.pricePerGb, lang)}/{unit}</option>
            ))}
          </select>
        </Field>
        <Field label={`${t('buy.amount')} (${unit})`} hint={product ? t('buy.limits', { min: product.minAmount, max: product.maxAmount ?? '∞', unit }) : undefined}>
          <input className="input" type="number" min={product?.minAmount ?? 1} step={product?.stepAmount ?? 1} value={amount} onChange={(e) => setAmount(e.target.value)} disabled={step !== 'form'} />
        </Field>
        {!!product?.countries.length && (
          <Field label={t('buy.country')} hint={compact ? undefined : t('buy.countryHint')}>
            <select className="input" value={country} onChange={(e) => setCountry(e.target.value)} disabled={step !== 'form'}>
              <option value="">{t('proxies.allCountries')}</option>
              {product.countries.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
        )}
        <Field label={t('buy.category')} hint={compact ? undefined : t('buy.categoryHint')}>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)} disabled={step !== 'form' || !doImport}>
            <option value="">{t('buy.globalPool')}</option>
            {cats.data?.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
      </div>

      {!compact && (
        <details>
          <summary className="text-sm text-muted" style={{ cursor: 'pointer' }}>{t('buy.advanced')}</summary>
          <div className="form-grid mt-3">
            <Field label={t('buy.label')} hint={t('buy.labelHint')}>
              <input className="input" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} />
            </Field>
          </div>
        </details>
      )}

      <label className="check">
        <input type="checkbox" checked={doImport} onChange={(e) => setDoImport(e.target.checked)} disabled={step !== 'form'} />
        {t('buy.import')}
      </label>

      {!compact && doImport && <Notice>{t('buy.importNote')}</Notice>}
      {outOfLimits && <div className="text-sm text-red">{t('buy.outOfLimits')}</div>}
      {tooExpensive && <div className="text-sm text-red">{t('buy.lowBalance', { balance: fmtMoney(account.data?.balance, lang) })}</div>}

      {step === 'form' && (
        <div className="flex items-center gap-3 wrap">
          <button className="btn btn-primary" disabled={!valid || tooExpensive || quoting} onClick={askPrice}>{quoting ? t('buy.busy') : t('buy.submit')}</button>
          <span className="text-sm text-muted">
            {estimated !== null ? t('buy.estimated', { cost: fmtMoney(estimated, lang) }) : ''}
            {account.data ? ` · ${t('buy.balance', { balance: fmtMoney(account.data.balance, lang) })}` : ''}
          </span>
        </div>
      )}

      {(step === 'confirm' || step === 'busy') && product && quote && (
        <div className="notice notice-warn space-y-3">
          <div>
            <strong>{t('buy.confirmTitle')}</strong>
            <div className="text-sm">
              {t('buy.confirmBody', { name: product.name, amount: fmtNum(amountNum, lang), unit, cost: fmtMoney(quote.price, lang) })}
            </div>
            {!quote.enoughBalance && <div className="text-sm text-red">{t('buy.lowBalance', { balance: fmtMoney(quote.balance, lang) })}</div>}
            {!quote.withinKeyLimits && <div className="text-sm text-red">{t('buy.keyLimit')}</div>}
          </div>
          <div className="flex gap-2">
            <button className="btn btn-primary" disabled={step === 'busy' || !quote.enoughBalance || !quote.withinKeyLimits} onClick={submit}>{step === 'busy' ? t('buy.busy') : t('buy.confirm')}</button>
            <button className="btn btn-outline" disabled={step === 'busy'} onClick={() => setStep('form')}>{t('cancel')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
