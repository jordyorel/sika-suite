// @ts-check
// Help site of Sika Suite. Built into public/docs/, served by the app's own server at /docs/.
import { themes as prismThemes } from 'prism-react-renderer';
import externalScripts from './plugins/external-scripts.js';

// Public address of the site (canonical links). Set DOCS_URL when building for production.
const url = process.env.DOCS_URL || 'http://localhost:3000';
// Address of Sika Suite itself: empty while the help is served by the same site.
const site = (process.env.SIKA_SITE_URL || '').replace(/\/+$/, '');
// Pages of the app, outside this site: plain links, not handled by the help site's router.
const siteLink = (path, label) => ({ html: `<a class="footer__link-item" href="${site}${path}">${label}</a>` });

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'Sika Suite — Aide',
  tagline: 'Guide de démarrage et centre d’aide',
  favicon: 'img/logo.svg',
  url,
  baseUrl: '/docs/',
  trailingSlash: false,
  onBrokenLinks: 'throw',
  onBrokenAnchors: 'throw',
  i18n: { defaultLocale: 'fr', locales: ['fr'] },
  stylesheets: ['/fonts/fonts.css'],
  scripts: ['/docs/js/address.js', { src: '/docs/js/zoom.js', defer: true }],
  plugins: [externalScripts],
  presets: [
    ['classic', /** @type {import('@docusaurus/preset-classic').Options} */ ({
      docs: { routeBasePath: '/', sidebarPath: './sidebars.js' },
      blog: false,
      pages: false,
      sitemap: false,
      theme: { customCss: './src/css/custom.css' },
    })],
  ],
  themeConfig: /** @type {import('@docusaurus/preset-classic').ThemeConfig} */ ({
    colorMode: { respectPrefersColorScheme: true },
    navbar: {
      title: 'Sika Suite — Aide',
      logo: { alt: 'Sika Suite', src: 'img/logo.svg' },
      items: [
        { to: '/guide-demarrage', label: 'Guide de démarrage', position: 'left' },
        { to: '/faq', label: 'Questions fréquentes', position: 'left' },
        { type: 'html', position: 'right', value: `<a class="navbar__link" href="${site}/">Aller sur Sika Suite</a>` },
      ],
    },
    footer: {
      style: 'light',
      links: [
        { title: 'Produit', items: [
          siteLink('/#features', 'Fonctionnalités'),
          { label: 'Offres et tarifs', to: '/centre-aide/abonnement' },
          siteLink('/', 'Essayer la démo'),
        ] },
        { title: 'Aide', items: [
          { label: 'Guide de démarrage', to: '/guide-demarrage' },
          { label: 'Centre d’aide', to: '/' },
          { label: 'Questions fréquentes', to: '/faq' },
          { label: 'Nous contacter', to: '/contact' },
        ] },
        { title: 'Légal', items: [
          { label: 'Conditions d’utilisation', to: '/legal/conditions' },
          { label: 'Confidentialité', to: '/legal/confidentialite' },
          { label: 'Mentions légales', to: '/legal/mentions-legales' },
        ] },
      ],
      copyright: 'Copyright © 2026 Sika Suite',
    },
    prism: { theme: prismThemes.github, darkTheme: prismThemes.dracula },
  }),
};

export default config;
