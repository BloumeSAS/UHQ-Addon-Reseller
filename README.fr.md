[🇬🇧 English](README.md) · 🇫🇷 Français

# 🛒 UHQ.Monster Reseller Addon

> **Free Addon by [Bloume SAS](https://bloume.fr)**
> Achetez et gérez vos proxies [UHQ.Monster](https://uhq.monster) **directement depuis [UHQ Panel OS](https://github.com/BloumeSAS/UHQ-Panel-OS)** : solde, création, ajout/retrait de Go, et import automatique dans vos catégories — sans copier-coller d'identifiants.

---

## Fonctionnalités

| Section | Ce que vous y trouvez |
|---|---|
| **Aperçu** | Solde du portefeuille, remise revendeur, nombre de proxies, bande passante achetée / utilisée, alertes (solde faible, proxies non importés) |
| **Acheter un proxy** | Produit, quantité (limites du produit vérifiées), pays, **catégorie du panel** où l'importer. Prix exact demandé à UHQ.Monster, **confirmation obligatoire** avant tout débit |
| **Mes proxies** | Liste avec usage, détail en direct (identifiants, threads, restant), **+ Go**, **− Go (remboursement partiel)**, import / changement de catégorie, suppression |
| **Historique** | Journal des opérations faites depuis le panel (achat, Go, import, suppression) — jamais de secret |
| **Paramètres** | Saisie de la **clé API revendeur** (vérifiée avant enregistrement, jamais ré-affichée) |
| **Widget « Pool »** | Achat rapide sur la page **Pool de proxies** du panel, importé dans la catégorie choisie |

### Comment ça marche
1. Dans **Paramètres**, collez votre clé **API v3** UHQ.Monster, avec les droits **Lecture**, **Achats et retraits** et **Gestion**. Les clés de l'ancienne API v2 ne fonctionnent plus.
2. **Acheter un proxy** : l'addon appelle l'API UHQ.Monster, puis **importe le proxy** (`http://user:pass@hôte:port`) dans la catégorie du panel choisie (fournisseur « Manual »).
3. Pour une passerelle résidentielle, choisissez une catégorie **« Toujours en ligne »** afin que le checker ne la marque pas morte.

---

## Prérequis

| Outil | Version minimale |
|---|---|
| Node.js | 20+ |
| UHQ Panel OS | **2.4.91+** |
| Compte revendeur | contrat en vigueur sur uhq.monster, avec une clé API v3 |

---

## Installation

Embarqué dans l'image du panel : **Extensions → UHQ.Monster Reseller → Activer**.

En déploiement séparé :

```bash
git clone https://github.com/BloumeSAS/UHQ-Addon-Reseller
cd UHQ-Addon-Reseller
npm run install:all
cp .env.example .env     # ajuster PANEL_URL et PANEL_API_KEY
npm run build && npm start
```

Connecter dans le panel : `http://localhost:3001`

---

## Variables d'environnement

| Variable | Défaut | Description |
|---|---|---|
| `PORT` | `3001` | Port d'écoute |
| `PANEL_URL` | `http://localhost:8000` | URL du panel |
| `PANEL_API_KEY` | — | Clé API du panel (protège l'export/import de sauvegarde) |
| `DB_PATH` | `./data/reseller-data.json` | Fichier de données (clé API revendeur, correspondances, historique) |

---

## Sécurité

Cet addon **dépense de l'argent** (votre solde UHQ.Monster) : il est durci en conséquence.

- **Administrateurs uniquement.** Chaque appel est vérifié **par le panel** (signature et expiration du JWT contrôlées via `/api/panel/security/me`) et le rôle doit être `ADMIN` ; un jeton falsifié, un compte SUPPORT ou USER est refusé.
- **La clé API UHQ.Monster reste côté serveur** : enregistrée dans le fichier de données (mode `0600`, écriture atomique), **jamais renvoyée au navigateur** (seuls 4 caractères de début et de fin le sont), **jamais incluse dans la sauvegarde du panel**, jamais journalisée.
- **Aucun achat sans confirmation** du coût côté interface ; côté serveur : quantités contrôlées avec les limites du produit, solde vérifié avant achat, **une seule opération d'argent à la fois** (double clic, deux onglets).
- **Jamais de double débit** : chaque achat, ajout ou retrait de Go porte un **identifiant d'idempotence** (API v3), écrit sur disque avant l'envoi. Si la réponse se perd (coupure, 5xx, redémarrage), la même demande repart avec le même identifiant : UHQ.Monster ne l'exécute qu'une fois.
- **Prix vérifié** : si le prix a augmenté depuis l'affichage, l'opération est refusée et rien n'est débité.
- La suppression d'un proxy est définitive et **sans remboursement** : elle demande de retaper son libellé. Reprenez d'abord la bande passante pour récupérer votre crédit.
- Les mots de passe des proxies ne sont **pas stockés** par l'addon (ils sont relus chez UHQ.Monster) ; l'historique ne contient aucun secret.
- Aucun CORS, jeton lu uniquement dans l'en-tête `Authorization`, conteneur non-root.

---

## Limites

- Les IP autorisées, les sites bloqués, la pause et l'ajout d'autres pays se règlent chez UHQ.Monster (l'API v3 les permet, l'addon ne les propose pas).
- Le retrait du panel à la suppression nécessite que le proxy ait été importé dans une **catégorie** (sans catégorie, retirez-le manuellement dans « Pool »).
- « Mes proxies » montre les proxies que l'API v3 renvoie, c'est-à-dire ceux créés par l'API ; ils peuvent être importés.

---

Licence MIT — © Bloume SAS

## 💛 Sponsors

UHQ Panel OS, ses extensions et BloumeID sont gratuits et open source. Les sponsors financent les serveurs de test, l'hébergement et le temps de développement.

<p align="center">
<a href="https://github.com/sponsors/BloumeSAS"><img src="https://uhq-panel-os-docs.bloume.fr/sponsors.svg" alt="Sponsors" width="800" /></a>
</p>

<p align="center">

[![Sponsor](https://img.shields.io/badge/Sponsor-BloumeSAS-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/BloumeSAS)

</p>

La liste se met à jour automatiquement depuis [GitHub Sponsors](https://github.com/sponsors/BloumeSAS) — voir [tous les sponsors et paliers](https://uhq-panel-os-docs.bloume.fr/sponsors). Contact : sponsor@bloume.fr

