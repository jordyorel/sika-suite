# Sika Suite — Aide

Les pages d'aide de Sika Suite (Docusaurus, gratuit et open source). Les textes sont dans `docs/`.

Depuis la racine du projet :

- `npm --prefix docs-site install` : une seule fois, installe Docusaurus.
- `npm run docs:dev` : aperçu pendant l'écriture.
- `npm run docs:build` : construit le site dans `public/docs/`, servi à l'adresse `/docs/`. À relancer après chaque modification, puis commiter `public/docs/`.

Variables facultatives au moment de construire : `DOCS_URL` (adresse publique du site, pour les moteurs de recherche) et `SIKA_SITE_URL` (adresse de Sika Suite, si l'aide est hébergée ailleurs).
