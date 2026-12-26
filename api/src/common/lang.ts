import { Request } from 'express';

export type Lang = 'fr' | 'en';

/** Langue de l'appelant : en-tête `x-lang` (envoyé par l'interface), sinon `?lang=`, sinon Accept-Language, sinon français. */
export function langOf(req: Pick<Request, 'headers' | 'query'>): Lang {
  const raw = String(req.headers['x-lang'] ?? req.query?.['lang'] ?? req.headers['accept-language'] ?? 'fr').toLowerCase();
  return raw.startsWith('en') ? 'en' : 'fr';
}

const MESSAGES = {
  tokenMissing: { fr: 'Token manquant', en: 'Missing token' },
  tokenInvalid: { fr: 'Token invalide ou expiré', en: 'Invalid or expired token' },
  adminOnly: { fr: 'Réservé aux administrateurs', en: 'Administrators only' },
  panelDown: { fr: 'Panel injoignable', en: 'Panel unreachable' },
  notConfigured: { fr: "Clé API revendeur non configurée (onglet « Paramètres »).", en: 'Reseller API key not configured (“Settings” tab).' },
  keyFormat: { fr: 'Format de clé invalide : collez la clé complète, sans espace.', en: 'Invalid key format: paste the whole key, without spaces.' },
  keyRejected: {
    fr: "Clé refusée par UHQ.Monster (inconnue ou révoquée). L'ancienne API v2 est fermée : créez une clé API v3 dans votre espace revendeur, puis enregistrez-la dans Paramètres → Extensions.",
    en: 'Key rejected by UHQ.Monster (unknown or revoked). The old v2 API is closed: create a v3 API key in your reseller area, then save it in Settings → Extensions.',
  },
  keyExpired: { fr: 'Votre clé API UHQ.Monster a expiré : créez-en une nouvelle.', en: 'Your UHQ.Monster API key has expired: create a new one.' },
  accountDisabled: { fr: 'Votre compte UHQ.Monster est désactivé.', en: 'Your UHQ.Monster account is disabled.' },
  contractRequired: { fr: 'Un contrat revendeur en vigueur est nécessaire chez UHQ.Monster.', en: 'UHQ.Monster requires a reseller contract in force.' },
  emailNotVerified: { fr: "L'adresse e-mail de votre compte UHQ.Monster n'est pas vérifiée.", en: 'The e-mail address of your UHQ.Monster account is not verified.' },
  ipNotAllowed: { fr: "L'adresse IP de ce serveur n'est pas autorisée pour cette clé API (réglage de la clé chez UHQ.Monster).", en: "This server's IP address is not allowed for this API key (key settings at UHQ.Monster)." },
  scopeMissing: {
    fr: "Votre clé API n'a pas le droit nécessaire. Droits à cocher chez UHQ.Monster : Lecture, Achats et retraits, Gestion.",
    en: 'Your API key lacks the required right. Rights to enable at UHQ.Monster: Read, Purchases and removals, Management.',
  },
  spendingLimit: { fr: 'La limite de dépense de votre clé API est atteinte.', en: 'The spending limit of your API key is reached.' },
  rateLimited: { fr: 'Trop de demandes envoyées à UHQ.Monster. Réessayez dans un instant.', en: 'Too many requests sent to UHQ.Monster. Retry in a moment.' },
  proxyFailed: { fr: "UHQ.Monster n'a pas pu appliquer l'opération sur le proxy.", en: 'UHQ.Monster could not apply the operation to the proxy.' },
  proxyUnavailable: { fr: 'Proxy momentanément indisponible chez UHQ.Monster.', en: 'Proxy temporarily unavailable at UHQ.Monster.' },
  maintenance: { fr: 'UHQ.Monster est en maintenance. Réessayez plus tard.', en: 'UHQ.Monster is under maintenance. Retry later.' },
  priceChanged: { fr: 'Le prix a changé : rien n’a été débité. Vérifiez le nouveau prix puis confirmez.', en: 'The price has changed: nothing was charged. Check the new price, then confirm.' },
  added: { fr: '{gb} Go ajoutés à « {label} ».', en: '{gb} GB added to “{label}”.' },
  removedGb: { fr: '{gb} Go repris, {refund} € remboursés ({percent} %).', en: '{gb} GB taken back, €{refund} refunded ({percent}%).' },
  upstreamDown: { fr: 'UHQ.Monster est injoignable ou a répondu trop lentement.', en: 'UHQ.Monster is unreachable or answered too slowly.' },
  busy: { fr: "Une opération d'achat est déjà en cours. Réessayez dans un instant.", en: 'A purchase operation is already running. Retry in a moment.' },
  badInput: { fr: 'Paramètres invalides', en: 'Invalid parameters' },
  unknownProduct: { fr: "Produit inconnu (rechargez la liste).", en: 'Unknown product (reload the list).' },
  outOfLimits: { fr: 'Quantité hors des limites du produit', en: 'Amount outside the product limits' },
  lowBalance: { fr: 'Solde insuffisant pour cet achat', en: 'Insufficient balance for this purchase' },
  ambiguous: {
    fr: "Résultat incertain : UHQ.Monster n'a pas répondu clairement. Relancez exactement la même opération : elle reprendra la première demande, sans payer deux fois.",
    en: 'Uncertain result: UHQ.Monster did not answer clearly. Run exactly the same operation again: it resumes the first request, without paying twice.',
  },
  forbiddenKey: { fr: 'Clé de sauvegarde invalide', en: 'Invalid backup key' },
} as const;

export type MessageKey = keyof typeof MESSAGES;

export function msg(lang: Lang, key: MessageKey, params: Record<string, string | number> = {}): string {
  return MESSAGES[key][lang].replace(/\{(\w+)\}/g, (all, name: string) => (name in params ? String(params[name]) : all));
}
