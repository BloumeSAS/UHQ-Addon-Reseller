<div align="center">

# 🟣 UHQ UHQ.Monster Reseller Add-on

**Buy and manage UHQ.Monster proxies directly from your panel.**

Official free add-on for [UHQ Panel OS](https://github.com/BloumeSAS/UHQ-Panel-OS) — by [Bloume SAS](https://bloume.fr)

[![Release](https://img.shields.io/github/v/release/BloumeSAS/UHQ-Addon-Reseller?color=f97316)](https://github.com/BloumeSAS/UHQ-Addon-Reseller/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-online-0ea5e9)](https://uhq-panel-os-docs.bloume.fr/addons/official/reseller)
[![Video](https://img.shields.io/badge/video-YouTube-red?logo=youtube)](https://youtu.be/MPDvjlLr3l4)

🇬🇧 English · [🇫🇷 Français](README.fr.md)

</div>

---

## Features

- Reseller balance, purchases and proxy list
- Automatic import into a category of your pool
- Add GB, reset passwords, remove proxies
- Administrators only; the API key never leaves the server

▶️ **Video — install, test and tour:** https://youtu.be/MPDvjlLr3l4

## Requirements

- UHQ Panel OS (latest version recommended)
- No other add-on required
- A UHQ.Monster **v3** API key with the rights *Read*, *Purchases and removals* and *Management* (v2 keys no longer work)

## Installation

### Bundled (recommended)

The add-on is already included in the UHQ Panel OS image. In the panel, open **Extensions**, find **UHQ.Monster Reseller** and click **Enable**. Nothing else to configure: the panel starts it as an internal process and serves it under `/addon-proxy/reseller/`.

### Standalone (Docker)

```bash
docker run -d --name uhq-addon-reseller -p 3104:3104 \
  -e PANEL_URL=https://panel.example.com \
  -e PANEL_API_KEY=your-panel-api-key \
  -v uhq-addon-reseller:/app/data \
  ghcr.io/bloumesas/uhq-addon-reseller:latest
```

Then add its URL in **Extensions → Add an add-on**.

## Configuration

| Variable | Description |
|---|---|
| `PORT` | Listening port (default `3104`) |
| `PANEL_URL` | Panel URL (token verification, panel API) |
| `PANEL_API_KEY` | Panel API key (Settings → API key): backups, e-mails, add-on to add-on calls |
| `DB_PATH` | Data file (JSON) |
| `NODE_ENV` | `production` or `development` |

## Security

Every request is verified by the panel (`/api/panel/security/me`): roles are never read from the token alone. Add-on to add-on calls and backups require the panel API key (`X-Panel-Key`, constant-time comparison). Report vulnerabilities privately — see the [UHQ Panel OS security policy](https://github.com/BloumeSAS/UHQ-Panel-OS/blob/main/SECURITY.md).

## Development

```bash
npm run install:all
cd api && npm run start:dev   # API :3104
cd web && npm run dev         # Vite dev server
npm run build                 # web + api
```

When bundled in the panel image, the web app is built with `--base="/addon-proxy/reseller/"`.

## Documentation

https://uhq-panel-os-docs.bloume.fr/addons/official/reseller

## 💛 Sponsors

UHQ Panel OS, its add-ons and BloumeID are free and open source. Sponsors fund test servers, hosting and development time.

<p align="center">
<a href="https://github.com/sponsors/BloumeSAS"><img src="https://uhq-panel-os-docs.bloume.fr/sponsors.svg" alt="Sponsors" width="800" /></a>
</p>

<p align="center">

[![Sponsor](https://img.shields.io/badge/Sponsor-BloumeSAS-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/BloumeSAS)

</p>

The list updates automatically from [GitHub Sponsors](https://github.com/sponsors/BloumeSAS) — see [all sponsors and tiers](https://uhq-panel-os-docs.bloume.fr/en/sponsors). Contact: sponsor@bloume.fr

## License

[MIT](LICENSE) © [Bloume SAS](https://bloume.fr)
