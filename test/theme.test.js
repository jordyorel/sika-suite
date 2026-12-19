// Guest page colours: whatever the venue chooses, prices and coloured texts stay readable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, themeVars, contrast } from '../public/js/theme.js';

const CUSTOM = [
  { primary: '#000000', secondary: '#facc15', background: '#121212' }, // black on black (a real venue's choice)
  { primary: '#ffffff', secondary: '#ffffff', background: '#ffffff' },
  { primary: '#facc15', secondary: '#fde68a', background: '#fffbeb' },
  { primary: '#1e1b4b', secondary: '#111111', background: '#0b0718' },
  { primary: '#808080', secondary: '#808080', background: '#777777' },
];

test('prices and coloured texts are readable with every theme, even odd custom ones', () => {
  for (const th of [...PRESETS, ...CUSTOM]) {
    const { vars } = themeVars(th);
    const name = th.id || JSON.stringify(th);
    assert.ok(contrast(vars['--ink'], vars['--qr-surface']) >= 4.5, `prices, ${name}`);
    assert.ok(contrast(vars['--accent-text'], vars['--qr-surface']) >= 4.5, `coloured texts, ${name}`);
    assert.ok(contrast(vars['--on-accent'], vars['--accent']) >= 4.5, `buttons, ${name}`);
    assert.ok(contrast(vars['--tint-ink'], vars['--tint']) >= 4.5, `tinted boxes, ${name}`);
  }
});

test('a colour that already reads well is left as chosen', () => {
  const { vars } = themeVars(PRESETS.find((p) => p.id === 'sombre'));
  assert.equal(vars['--accent-text'], '#d4a64a');
  assert.equal(vars['--accent-edge'], '#d4a64a');
});

test('a main colour that melts into the page gives way to the second one, so the buttons are seen', () => {
  const lounge = themeVars(CUSTOM[0]).vars;
  assert.equal(lounge['--accent'], '#facc15');
  for (const th of [...PRESETS, CUSTOM[2]]) assert.equal(themeVars(th).vars['--accent'], th.primary, 'visible colours are kept');
  for (const th of CUSTOM.filter((c) => c.primary !== '#808080')) {
    const { vars } = themeVars(th);
    assert.ok(contrast(vars['--accent'], vars['--qr-surface']) >= 1.5, JSON.stringify(th));
  }
});
