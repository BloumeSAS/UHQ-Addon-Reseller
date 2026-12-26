import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Lang, MessageKey, msg } from '../common/lang';
import { StoreService } from './store.service';

/** Erreur renvoyée par l'API UHQ.Monster (statut HTTP + message traduit quand le code est connu). */
export class UhqError extends HttpException {
  /** `ambiguous` : on ne sait pas si l'opération a été appliquée (coupure, 5xx sans code clair) — ne JAMAIS la relancer avec un nouvel identifiant. */
  constructor(message: string, status: number, readonly ambiguous = false, readonly code = '') {
    super(message, status);
  }
}

/** Codes d'erreur de l'API v3 → message de l'addon. Les autres gardent le message d'UHQ.Monster. */
const CODE_MESSAGES: Record<string, MessageKey> = {
  unauthorized: 'keyRejected',
  key_expired: 'keyExpired',
  insufficient_balance: 'lowBalance',
  account_disabled: 'accountDisabled',
  contract_required: 'contractRequired',
  email_not_verified: 'emailNotVerified',
  ip_not_allowed: 'ipNotAllowed',
  scope_missing: 'scopeMissing',
  spending_limit_reached: 'spendingLimit',
  rate_limited: 'rateLimited',
  proxy_failed: 'proxyFailed',
  proxy_unavailable: 'proxyUnavailable',
  maintenance: 'maintenance',
};

/** Refus décidés AVANT de regarder l'identifiant d'idempotence : ils ne disent rien du sort d'une première demande restée sans réponse. */
export const UNINFORMATIVE_CODES = new Set([
  'unauthorized', 'key_expired', 'account_disabled', 'contract_required', 'email_not_verified', 'ip_not_allowed', 'scope_missing',
  'rate_limited', 'maintenance', 'idempotency_mismatch',
]);

const ATTEMPT_TIMEOUT_MS = 25_000;
/** Durée totale maximale d'une écriture, relances comprises : au-delà, le proxy devant le panel couperait la requête (~100 s). */
const WRITE_BUDGET_MS = 70_000;
const RETRY_DELAYS_MS = [1_000, 3_000, 6_000];

export interface CallOptions {
  body?: unknown;
  key?: string;
  lang?: Lang;
  /** Identifiant d'idempotence (achat, ajout ou retrait de Go) : la même demande renvoyée ne s'exécute qu'une fois pendant 24 h. */
  idempotencyKey?: string;
}

/**
 * Client de l'API revendeur UHQ.Monster v3 (https://uhq.monster/api/reseller/v3, spécification OpenAPI fournie par UHQ.Monster).
 * La clé vient du stockage de l'addon (réglée dans Paramètres → Extensions), jamais du navigateur.
 * `UHQ_API_BASE` ne sert qu'aux tests (serveur factice) : il n'est lu que depuis l'environnement.
 */
@Injectable()
export class UhqClient {
  private readonly logger = new Logger(UhqClient.name);
  private readonly base = (process.env.UHQ_API_BASE ?? 'https://uhq.monster/api/reseller/v3').replace(/\/+$/, '');

  constructor(private readonly store: StoreService) {}

  /**
   * `key` explicite = vérification d'une clé avant de la mémoriser.
   * Une écriture n'est relancée que si elle porte un identifiant d'idempotence, et toujours avec le même.
   */
  async call<T = any>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, opts: CallOptions = {}): Promise<T> {
    const started = Date.now();
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once<T>(method, path, opts);
      } catch (err) {
        let e = err;
        if (attempt > 0 && e instanceof UhqError && UNINFORMATIVE_CODES.has(e.code)) e = new UhqError(e.message, e.getStatus(), true, e.code);
        const retryable = !!opts.idempotencyKey && e instanceof UhqError && e.ambiguous;
        const delay = RETRY_DELAYS_MS[attempt];
        if (!retryable || delay === undefined || Date.now() - started + delay + ATTEMPT_TIMEOUT_MS > WRITE_BUDGET_MS) throw e;
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }

  private async once<T>(method: string, path: string, opts: CallOptions): Promise<T> {
    const lang = opts.lang ?? 'fr';
    const key = opts.key ?? this.store.getKey();
    if (!key) throw new UhqError(msg(lang, 'notConfigured'), 400);
    const write = method !== 'GET';

    let res: Response;
    let body: any;
    try {
      res = await fetch(`${this.base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${key}`,
          Accept: 'application/json',
          ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
        redirect: 'error',
      });
      const text = await res.text();
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    } catch (e: any) {
      this.logger.warn(`UHQ.Monster injoignable (${method} ${path}) : ${e?.name ?? e}`);
      // Écriture : le serveur a pu appliquer la demande avant la coupure → résultat incertain.
      throw new UhqError(msg(lang, 'upstreamDown'), 502, write);
    }

    if (res.ok && body && typeof body === 'object' && body.ok !== false) return body as T;
    // Réponse « réussie » mais illisible (page HTML d'un intermédiaire…) : on ne peut pas conclure.
    if (res.ok && !body) throw new UhqError(msg(lang, 'upstreamDown'), 502, write);

    const code = typeof body?.error === 'string' ? body.error : '';
    if (code) this.logger.warn(`UHQ.Monster : ${code} (${method} ${path}, HTTP ${res.status}, requête ${String(body?.requestId ?? '?').slice(0, 64)})`);
    const known = Object.prototype.hasOwnProperty.call(CODE_MESSAGES, code) ? CODE_MESSAGES[code] : undefined;
    const message = known ? msg(lang, known) : String(body?.message ?? `HTTP ${res.status}`).slice(0, 300);
    // Un code précis = refus net. Sans code, `server_error` ou `request_in_progress` : la demande a pu être (ou est encore en train d'être) appliquée.
    const ambiguous = write && (code === 'request_in_progress' || code === 'server_error' || (!code && res.status >= 500));
    // Jamais 401 vers le navigateur : le panel croirait que la session de l'administrateur a expiré.
    const status = res.status === 401 || res.status < 400 ? 400 : res.status;
    throw new UhqError(message, status, ambiguous, code);
  }
}
