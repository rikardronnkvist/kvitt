import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('asks users without passkeys to confirm their saved details', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true } });
  try {
    const { RecoveryDetails } = await server.ssrLoadModule('/src/pages/Recover.jsx');
    let confirmed = false;
    const details = { confirmation_required: true, full_name: 'Testperson', phone_enabled: true, phone: null };
    const props = { details, confirmed, onConfirm: (value) => { confirmed = value; } };
    const render = (overrides) => renderToStaticMarkup(React.createElement(RecoveryDetails, { ...props, ...overrides }));
    assert.match(render({}), /Testperson/u);
    assert.match(render({}), /Telefonnummer.*Ej angivet/u);
    assert.match(render({}), /type="checkbox"/u);
    assert.doesNotMatch(render({ details: { ...details, phone_enabled: false } }), /Telefonnummer/u);
    assert.equal(render({ details: { confirmation_required: false } }), '');
    RecoveryDetails(props).props.children[2].props.children[0].props.onChange({ target: { checked: true } });
    assert.equal(confirmed, true);
  } finally {
    await server.close();
  }
});
