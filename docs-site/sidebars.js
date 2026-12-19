// @ts-check
/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
export default {
  aide: [
    'intro',
    'guide-demarrage',
    {
      type: 'category',
      label: 'Centre d’aide',
      collapsed: false,
      items: [
        'centre-aide/compte',
        'centre-aide/equipe-et-roles',
        'centre-aide/carte',
        'centre-aide/tables-et-qr-codes',
        'centre-aide/service-en-salle',
        'centre-aide/cuisine-et-bar',
        'centre-aide/caisse',
        'centre-aide/mobile-money',
        'centre-aide/client-a-table',
        'centre-aide/commande-en-ligne-et-livraison',
        'centre-aide/avis-clients',
        'centre-aide/reglages',
        'centre-aide/stock-et-rapports',
        'centre-aide/notifications-et-hors-ligne',
        'centre-aide/abonnement',
        'centre-aide/securite-et-donnees',
      ],
    },
    'faq',
    'contact',
    {
      type: 'category',
      label: 'Légal',
      items: ['legal/conditions', 'legal/confidentialite', 'legal/mentions-legales'],
    },
  ],
};
