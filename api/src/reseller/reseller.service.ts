import { BadRequestException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'crypto';
import { Lang, msg } from '../common/lang';
import { Admin, PanelClient } from './panel-client.service';
import { ProxyMeta, StoreService } from './store.service';
import { UhqClient, UhqError, UNINFORMATIVE_CODES } from './uhq-client.service';

const ID_RE = /^[A-Za-z0-9_-]{5,64}$/;
/** Le préfixe des clés n'est pas documenté par l'API v3 : on refuse seulement ce qui ne peut pas être une clé (espaces, caractères de contrôle…). */
const KEY_RE = /^[A-Za-z0-9_.-]{16,200}$/;
const PER_PAGE = 50;
const MAX_PAGES = 200;

export interface Product {
  id: string;
  name: string;
  /** VOTRE prix au Go, remise revendeur déjà comprise. */
  pricePerGb: number;
  publicPricePerGb: number;
  /** Toujours le Go en v3 (champ lu par la fenêtre « UHQ.Monster » de la page Pool du panel). */
  priceUnit: 'GB';
  minAmount: number;
  maxAmount: number | null;
  stepAmount: number;
  countries: string[];
  threads: number | null;
}

interface Connection {
  host: string;
  port: number;
  username: string;
  password: string;
}

export interface Quote {
  price: number;
  publicPrice: number;
  discountPercent: number;
  balance: number;
  enoughBalance: boolean;
  withinKeyLimits: boolean;
}

/** Valide un identifiant avant de l'insérer dans une URL. */
function checkId(id: unknown, lang: Lang): string {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new BadRequestException(msg(lang, 'badInput'));
  return id;
}

/** L'API v3 ne vend que des Go entiers. */
function checkGb(raw: unknown, lang: Lang): number {
  const gb = Number(raw);
  if (!Number.isSafeInteger(gb) || gb < 1) throw new BadRequestException(msg(lang, 'badInput'));
  return gb;
}

const categoryOf = (raw: unknown): string | null => (typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 64) : null);

/** Statut affiché : un proxy en pause est « actif » pour l'API, avec `paused: true`. */
const statusOf = (p: any): string => (p?.paused ? 'PAUSED' : String(p?.status ?? 'pending').toUpperCase());

@Injectable()
export class ResellerService {
  private readonly logger = new Logger(ResellerService.name);
  private productsCache: { at: number; list: Product[] } | null = null;
  /** Une seule opération qui dépense de l'argent à la fois (double clic, deux onglets, deux admins). */
  private busy = false;

  constructor(
    private readonly store: StoreService,
    private readonly uhq: UhqClient,
    private readonly panel: PanelClient,
  ) {}

  private async exclusive<T>(admin: Admin, fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new HttpException(msg(admin.lang, 'busy'), 409);
    this.busy = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
    }
  }

  // ── Paramètres / clé API ───────────────────────────────────────────────────
  status() {
    return { configured: !!this.store.getKey(), keyHint: this.store.keyHint() };
  }

  async setKey(admin: Admin, raw: unknown) {
    const key = typeof raw === 'string' ? raw.trim() : '';
    if (!KEY_RE.test(key)) throw new BadRequestException(msg(admin.lang, 'keyFormat'));
    // Vérifiée chez UHQ.Monster AVANT d'être mémorisée.
    const account = await this.account(admin, key);
    this.store.setKey(key);
    this.productsCache = null;
    this.store.log({ by: admin.email, action: 'key.set', detail: 'API key configured' });
    return { ...this.status(), account };
  }

  removeKey(admin: Admin) {
    this.store.setKey(null);
    this.productsCache = null;
    this.store.log({ by: admin.email, action: 'key.remove', detail: 'API key removed' });
    return this.status();
  }

  // ── Lecture ────────────────────────────────────────────────────────────────
  async account(admin: Admin, key?: string) {
    const a = await this.uhq.call<any>('GET', '/me', { key, lang: admin.lang });
    return {
      company: a.company ?? null,
      email: String(a.email ?? ''),
      balance: Number(a.balance ?? 0),
      currency: a.currency ?? 'EUR',
      discountPercent: Number(a.discountPercent ?? 0),
      removalRefundPercent: Number(a.removalRefundPercent ?? 0),
    };
  }

  async products(admin: Admin, fresh = false): Promise<Product[]> {
    if (!fresh && this.productsCache && Date.now() - this.productsCache.at < 5 * 60_000) return this.productsCache.list;
    const r = await this.uhq.call<any>('GET', '/products', { lang: admin.lang });
    const list: Product[] = (r.products ?? []).map((p: any) => ({
      id: String(p.id),
      name: String(p.name),
      pricePerGb: Number(p.pricePerGb),
      publicPricePerGb: Number(p.publicPricePerGb),
      priceUnit: 'GB' as const,
      minAmount: Number(p.minGb ?? 1),
      maxAmount: p.maxGb === null || p.maxGb === undefined ? null : Number(p.maxGb),
      stepAmount: Number(p.stepGb) || 1,
      countries: Array.isArray(p.countries) ? p.countries.map(String) : [],
      threads: p.threads ?? null,
    }));
    this.productsCache = { at: Date.now(), list };
    return list;
  }

  /** Toutes les pages de la liste. Un achat fait pendant la lecture décale les pages : les doublons sont écartés. */
  private async allProxies(admin: Admin): Promise<any[]> {
    const byId = new Map<string, any>();
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await this.uhq.call<any>('GET', `/proxies?page=${page}&perPage=${PER_PAGE}`, { lang: admin.lang });
      const rows: any[] = r.proxies ?? [];
      for (const p of rows) byId.set(String(p.id), p);
      if (!rows.length || page * Number(r.perPage || PER_PAGE) >= Number(r.total ?? 0)) break;
    }
    return [...byId.values()];
  }

  /** Les proxies achetés chez UHQ.Monster (SANS mot de passe), enrichis de leur catégorie dans le panel. */
  async list(admin: Admin) {
    return (await this.allProxies(admin)).map((p) => {
      const m = this.store.metaFor(String(p.id), p.connection);
      return {
        id: p.id,
        productId: p.product?.id ?? null,
        productName: p.product?.name ?? null,
        label: p.label ?? null,
        status: statusOf(p),
        host: p.connection?.host ?? '',
        port: Number(p.connection?.port ?? 0),
        username: p.connection?.username ?? '',
        totalGb: Number(p.data?.limitGb ?? 0),
        usedGb: Number(p.data?.usedGb ?? 0),
        expiresAt: p.expiresAt ?? null,
        category: m?.category ?? null,
        imported: !!m?.imported,
        importError: m?.importError ?? null,
      };
    });
  }

  private async fetchProxy(admin: Admin, id: string): Promise<any> {
    checkId(id, admin.lang);
    const r = await this.uhq.call<any>('GET', `/proxies/${id}`, { lang: admin.lang });
    if (!r.proxy?.connection) throw new HttpException(msg(admin.lang, 'upstreamDown'), 502);
    return r.proxy;
  }

  /** Détail avec usage en direct ET identifiants (administrateur uniquement). */
  async detail(admin: Admin, id: string) {
    const p = await this.fetchProxy(admin, id);
    const c: Connection = p.connection;
    const m = this.store.metaFor(id, c);
    const totalGb = Number(p.data?.limitGb ?? 0);
    const usedGb = Number(p.data?.usedGb ?? 0);
    return {
      id: p.id,
      label: p.label ?? null,
      productId: p.product?.id ?? null,
      productName: p.product?.name ?? null,
      status: statusOf(p),
      countries: Array.isArray(p.countries) ? p.countries : [],
      stickyMinutes: p.stickyMinutes ?? null,
      expiresAt: p.expiresAt ?? null,
      line: `${c.host}:${c.port}:${c.username}:${c.password}`,
      usage: { totalGb, usedGb, remainingGb: Math.max(0, totalGb - usedGb), threadsUsed: p.live?.activeThreads ?? null, threads: p.threads ?? null },
      removal: removalOf(p),
      category: m?.category ?? null,
      imported: !!m?.imported,
    };
  }

  categories(admin: Admin) {
    return this.panel.categories(admin);
  }

  history() {
    return this.store.history();
  }

  // ── Prix ───────────────────────────────────────────────────────────────────
  async quote(admin: Admin, body: any): Promise<Quote> {
    return this.quoteFor(admin, checkId(body?.productId, admin.lang), checkGb(body?.amountGb, admin.lang));
  }

  private async quoteFor(admin: Admin, productId: string, gb: number): Promise<Quote> {
    const q = await this.uhq.call<any>('POST', '/quote', { body: { productId, gb }, lang: admin.lang });
    const price = Number(q.price);
    if (q.price === null || q.price === undefined || !Number.isFinite(price)) throw new HttpException(msg(admin.lang, 'upstreamDown'), 502);
    return {
      price,
      publicPrice: Number(q.publicPrice),
      discountPercent: Number(q.discountPercent ?? 0),
      balance: Number(q.balance ?? 0),
      enoughBalance: q.enoughBalance !== false,
      withinKeyLimits: q.withinKeyLimits !== false,
    };
  }

  /** Dernière vérification avant de payer : solde, limites de la clé, et prix pas plus élevé que celui affiché (`expectedPrice`, au centime près). */
  private async checkedPrice(admin: Admin, productId: string, gb: number, expectedPrice: unknown): Promise<number> {
    const q = await this.quoteFor(admin, productId, gb);
    if (!q.enoughBalance) throw new HttpException(msg(admin.lang, 'lowBalance'), 402);
    if (!q.withinKeyLimits) throw new HttpException(msg(admin.lang, 'spendingLimit'), 403);
    if (typeof expectedPrice === 'number' && q.price > expectedPrice + 0.01) throw new HttpException(msg(admin.lang, 'priceChanged'), 409);
    return q.price;
  }

  /**
   * Envoie une opération d'argent UNE seule fois. `op` identifie l'opération (« achat de 50 Go du produit X »…) : tant que sa réponse
   * est incertaine, la relancer renvoie la même demande avec le même identifiant, et UHQ.Monster ne l'exécute pas deux fois.
   */
  private async payOnce(admin: Admin, op: string, path: string, body: Record<string, unknown>): Promise<any> {
    const resumed = this.store.pending(op);
    const pending = resumed ?? { idempotencyKey: randomUUID(), body, at: Date.now() };
    this.store.setPending(op, pending);
    try {
      const r = await this.uhq.call<any>('POST', path, { body: pending.body, idempotencyKey: pending.idempotencyKey, lang: admin.lang });
      this.store.clearPending(op);
      return r;
    } catch (e) {
      if (e instanceof UhqError && e.ambiguous) throw new UhqError(msg(admin.lang, 'ambiguous'), 502, true, e.code);
      // Une REPRISE refusée d'entrée (clé remplacée, limite de débit…) ne dit rien de la première demande : on la garde.
      if (!(resumed && e instanceof UhqError && UNINFORMATIVE_CODES.has(e.code))) this.store.clearPending(op);
      throw e;
    }
  }

  // ── Achat ──────────────────────────────────────────────────────────────────
  async purchase(admin: Admin, body: any) {
    const lang = admin.lang;
    const productId = checkId(body?.productId, lang);
    const gb = checkGb(body?.amountGb, lang);
    const country = typeof body?.country === 'string' && body.country ? body.country.toUpperCase() : null;
    const category = categoryOf(body?.category);
    const doImport = body?.import !== false;
    if (country && !/^[A-Z]{2}$/.test(country)) throw new BadRequestException(msg(lang, 'badInput'));
    // Référence UNIQUE : retrouve à coup sûr le proxy d'une demande restée sans réponse (le libellé, lui, est libre).
    const reference = `uhqos-${Date.now().toString(36)}${randomBytes(6).toString('hex')}`;
    const label = (typeof body?.label === 'string' ? body.label.trim().replace(/[^\p{L}\p{N}_ .:@-]/gu, '').slice(0, 60) : '') || `panel-${reference.slice(6)}`;

    return this.exclusive(admin, async () => {
      const op = `buy:${productId}:${gb}`;
      const resumed = this.store.pending(op);
      const product = (await this.products(admin, true)).find((p) => p.id === productId);
      let price: number | null = null;
      if (!resumed) {
        if (!product) throw new BadRequestException(msg(lang, 'unknownProduct'));
        if (gb < product.minAmount || (product.maxAmount !== null && gb > product.maxAmount)) {
          throw new BadRequestException(`${msg(lang, 'outOfLimits')} (${product.minAmount} – ${product.maxAmount ?? '∞'} GB)`);
        }
        if (country && product.countries.length && !product.countries.includes(country)) throw new BadRequestException(msg(lang, 'badInput'));
        if (category && !(await this.panel.categories(admin)).includes(category)) throw new BadRequestException(msg(lang, 'badInput'));
        price = await this.checkedPrice(admin, productId, gb, body?.expectedPrice);
      }

      let created = resumed ? await this.findByReference(admin, String(resumed.body.reference)) : null;
      let recovered = !!resumed;
      if (created) this.store.clearPending(op);
      else {
        const sent = resumed?.body ?? { productId, gb, label, reference };
        try {
          created = (await this.payOnce(admin, op, '/proxies', sent)).proxy;
        } catch (e) {
          if (!(e instanceof UhqError) || !e.ambiguous) throw e;
          created = await this.findByReference(admin, String(sent.reference));
          if (!created) throw e;
          this.store.clearPending(op);
          recovered = true;
        }
        // Payé mais réponse incomplète : relu par sa référence.
        if (!created?.connection) created = await this.findByReference(admin, String(sent.reference));
      }
      if (!created?.connection) throw new HttpException(msg(lang, 'ambiguous'), 502);

      const c: Connection = created.connection;
      const finalLabel = String(created.label ?? label);
      const productName = created.product?.name ?? product?.name ?? null;
      const meta: ProxyMeta = {
        label: finalLabel,
        productId,
        productName,
        host: String(c.host),
        port: Number(c.port),
        username: String(c.username),
        category,
        imported: false,
        createdAt: new Date().toISOString(),
      };
      // Mémorisé tout de suite : l'achat est payé, la suite (pays, import) peut échouer sans rien perdre.
      this.store.setMeta(created.id, meta);
      this.store.log({ by: admin.email, action: 'purchase', proxyId: created.id, label: finalLabel, detail: `${productName ?? productId} · ${gb} GB${country ? ` · ${country}` : ''}${price !== null ? ` · ${price} EUR` : ''}` });

      // En v3, le pays se règle sur le proxy créé (droit « Gestion » de la clé).
      let countryError: string | null = null;
      if (country) {
        try {
          await this.uhq.call('PATCH', `/proxies/${checkId(created.id, lang)}`, { body: { countries: [country] }, lang });
        } catch (e) {
          countryError = String((e as Error)?.message ?? e).slice(0, 200);
          this.logger.warn(`Pays non appliqué (proxy ${created.id}) : ${countryError}`);
        }
      }

      let importError: string | null = null;
      if (doImport) {
        try {
          await this.panel.importProxy(admin, proxyUrl(c), category);
          meta.imported = true;
        } catch (e) {
          // L'import peut être relancé depuis « Mes proxies ».
          importError = String((e as Error)?.message ?? e).slice(0, 200);
          meta.importError = importError;
          this.logger.warn(`Import dans le panel échoué (proxy ${created.id}) : ${importError}`);
        }
        this.store.setMeta(created.id, meta);
      }

      return {
        proxy: { id: created.id, label: finalLabel, host: c.host, port: c.port, username: c.username, password: c.password, totalGb: Number(created.data?.limitGb ?? gb), priceUnit: 'GB' },
        imported: meta.imported,
        importError,
        countryError,
        category,
        price,
        recovered,
      };
    });
  }

  private async findByReference(admin: Admin, reference: string): Promise<any | null> {
    try {
      const r = await this.uhq.call<any>('GET', `/proxies?reference=${encodeURIComponent(reference)}`, { lang: admin.lang });
      return (r.proxies ?? []).find((p: any) => p.reference === reference) ?? null;
    } catch {
      return null;
    }
  }

  // ── Bande passante ─────────────────────────────────────────────────────────
  async balance(admin: Admin, id: string, body: any) {
    const lang = admin.lang;
    checkId(id, lang);
    if (body?.action === 'add') return this.exclusive(admin, () => this.addData(admin, id, checkGb(body?.amountGb, lang), body?.expectedPrice));
    if (body?.action === 'remove') return this.exclusive(admin, () => this.removeData(admin, id));
    throw new BadRequestException(msg(lang, 'badInput'));
  }

  private async addData(admin: Admin, id: string, gb: number, expectedPrice: unknown) {
    const op = `extend:${id}:${gb}`;
    let price: number | null = null;
    if (!this.store.pending(op)) {
      const p = await this.fetchProxy(admin, id);
      price = await this.checkedPrice(admin, checkId(p.product?.id, admin.lang), gb, expectedPrice);
    }
    const r = await this.payOnce(admin, op, `/proxies/${id}/extend`, { gb });
    // Le solde de Go a changé : une ancienne reprise restée sans réponse ne doit plus être rejouée.
    this.store.clearPending(`remove:${id}`);
    const label = r.proxy?.label ?? this.store.meta(id)?.label ?? id;
    this.store.log({ by: admin.email, action: 'balance.add', proxyId: id, label, detail: `${gb} GB${price !== null ? ` · ${price} EUR` : ''}` });
    return { success: true, message: msg(admin.lang, 'added', { gb, label }) };
  }

  /** Reprend tous les Go non utilisés ; UHQ.Monster rembourse une part du prix payé (`refundPercent`). */
  private async removeData(admin: Admin, id: string) {
    const r = await this.payOnce(admin, `remove:${id}`, `/proxies/${id}/remove-data`, { all: true });
    const label = this.store.meta(id)?.label ?? null;
    const params = { gb: Number(r.removedGb ?? 0), refund: Number(r.refunded ?? 0), percent: Number(r.refundPercent ?? 0) };
    this.store.log({ by: admin.email, action: 'balance.remove', proxyId: id, label, detail: `${params.gb} GB · ${params.refund} EUR (${params.percent} %)` });
    return { success: true, message: msg(admin.lang, 'removedGb', params) };
  }

  // ── Depuis la page « Pool » du panel ───────────────────────────────────────
  /** Retrouve, chez UHQ.Monster, le proxy correspondant à une ligne du pool (hôte + port + identifiant). */
  async lookup(admin: Admin, host: string, port: number, username: string) {
    if (!host || !Number.isInteger(port) || !username || host.length > 255 || username.length > 128) throw new BadRequestException(msg(admin.lang, 'badInput'));
    const found = (await this.allProxies(admin)).find((p) => p.connection?.host === host && Number(p.connection?.port) === port && p.connection?.username === username);
    if (!found) throw new NotFoundException('Proxy not found');
    // Relu seul : la liste ne donne pas les Go récupérables.
    const row = await this.fetchProxy(admin, found.id);
    const product = (await this.products(admin, true).catch(() => [] as Product[])).find((p) => p.id === row.product?.id);
    return {
      id: row.id,
      label: row.label ?? null,
      productId: row.product?.id ?? null,
      productName: row.product?.name ?? product?.name ?? null,
      status: statusOf(row),
      totalGb: Number(row.data?.limitGb ?? 0),
      usedGb: Number(row.data?.usedGb ?? 0),
      priceUnit: 'GB',
      pricePerGb: product?.pricePerGb ?? null,
      minAmount: product?.minAmount ?? null,
      maxAmount: product?.maxAmount ?? null,
      removal: removalOf(row),
      capabilities: { resetPassword: true, removeBandwidth: true, refundPolicy: 'percent' },
    };
  }

  /**
   * Réinitialise le mot de passe chez UHQ.Monster (le nouveau est choisi par UHQ.Monster) puis met à jour le panel :
   * l'ancienne ligne du pool est retirée et la nouvelle (nouveaux identifiants) importée dans la même catégorie.
   */
  async resetPassword(admin: Admin, id: string, body: any) {
    const lang = admin.lang;
    checkId(id, lang);
    const panelId = typeof body?.panelProxyId === 'string' && ID_RE.test(body.panelProxyId) ? body.panelProxyId : null;

    return this.exclusive(admin, async () => {
      const before = await this.fetchProxy(admin, id);
      const old: Connection = before.connection;
      let c: Connection | undefined;
      try {
        c = (await this.uhq.call<any>('POST', `/proxies/${id}/rotate-password`, { lang })).proxy?.connection;
      } catch (e) {
        if (!(e instanceof UhqError) || !e.ambiguous) throw e;
        // Réponse perdue : le mot de passe a-t-il changé ?
        c = (await this.fetchProxy(admin, id)).connection;
        if (c.password === old.password) throw e;
      }
      if (!c?.password) c = (await this.fetchProxy(admin, id)).connection as Connection;

      const meta = this.store.metaFor(id, old);
      const category = categoryOf(body?.category) ?? meta?.category ?? null;
      let imported = false;
      let syncError: string | null = null;
      try {
        if (panelId) await this.panel.deleteById(admin, panelId);
        else await this.panel.removeProxy(admin, category, String(old.host), Number(old.port), String(old.username));
        await this.panel.importProxy(admin, proxyUrl(c), category);
        imported = true;
      } catch (e) {
        // Le mot de passe a DÉJÀ changé chez UHQ.Monster : on l'indique, l'import peut être relancé depuis « Mes proxies ».
        syncError = String((e as Error)?.message ?? e).slice(0, 200);
        this.logger.warn(`Mise à jour du panel après réinitialisation échouée (proxy ${id}) : ${syncError}`);
      }
      this.store.setMeta(id, metaOf(before, c, meta, category, imported, syncError));
      this.store.log({ by: admin.email, action: 'password.reset', proxyId: id, label: before.label ?? null, detail: imported ? 'panel updated' : 'panel NOT updated' });
      return { success: true, password: c.password, imported, syncError };
    });
  }

  // ── Panel ──────────────────────────────────────────────────────────────────
  /** Importe (ou ré-importe, ou change de catégorie) un proxy déjà acheté chez UHQ.Monster. */
  async importExisting(admin: Admin, id: string, body: any) {
    const lang = admin.lang;
    checkId(id, lang);
    const category = categoryOf(body?.category);
    if (category && !(await this.panel.categories(admin)).includes(category)) throw new BadRequestException(msg(lang, 'badInput'));

    const p = await this.fetchProxy(admin, id);
    await this.panel.importProxy(admin, proxyUrl(p.connection), category);
    this.store.setMeta(id, metaOf(p, p.connection, this.store.metaFor(id, p.connection), category, true, null));
    this.store.log({ by: admin.email, action: 'import', proxyId: id, label: p.label ?? null, detail: category ? `category ${category}` : 'global pool' });
    return { imported: true, category };
  }

  /** Supprime le proxy chez UHQ.Monster (SANS remboursement — reprendre les Go avant) et du panel. */
  async remove(admin: Admin, id: string) {
    const lang = admin.lang;
    checkId(id, lang);
    return this.exclusive(admin, async () => {
      const p = await this.fetchProxy(admin, id);
      const c: Connection = p.connection;
      await this.uhq.call('DELETE', `/proxies/${id}`, { lang });
      const m = this.store.metaFor(id, c);
      let panelRemoved = false;
      try {
        panelRemoved = await this.panel.removeProxy(admin, m?.category ?? null, String(c.host), Number(c.port), String(c.username));
      } catch (e) {
        this.logger.warn(`Retrait du panel échoué (proxy ${id}) : ${(e as Error)?.message ?? e}`);
      }
      this.store.deleteMeta(id, c);
      this.store.log({ by: admin.email, action: 'delete', proxyId: id, label: p.label ?? m?.label ?? null, detail: panelRemoved ? 'removed from panel' : 'panel entry not removed' });
      return { success: true, panelRemoved };
    });
  }
}

function removalOf(p: any): { removableGb: number; refund: number; refundPercent: number } | null {
  const r = p?.removal;
  return r ? { removableGb: Number(r.removableGb ?? 0), refund: Number(r.refundIfAll ?? 0), refundPercent: Number(r.refundPercent ?? 0) } : null;
}

function metaOf(p: any, c: Connection, prev: ProxyMeta | undefined, category: string | null, imported: boolean, importError: string | null): ProxyMeta {
  return {
    label: p.label ?? prev?.label ?? null,
    productId: p.product?.id ?? prev?.productId ?? null,
    productName: p.product?.name ?? prev?.productName ?? null,
    host: String(c.host),
    port: Number(c.port),
    username: String(c.username),
    category,
    imported,
    ...(importError ? { importError } : {}),
    createdAt: prev?.createdAt ?? new Date().toISOString(),
  };
}

/** `http://user:pass@host:port` — identifiants encodés (un mot de passe peut contenir `@`, `:` ou `/`). */
function proxyUrl(c: Connection): string {
  return `http://${encodeURIComponent(c.username)}:${encodeURIComponent(c.password ?? '')}@${c.host}:${c.port}`;
}
