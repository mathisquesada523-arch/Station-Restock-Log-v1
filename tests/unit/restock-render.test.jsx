/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const state = { packColumns: false };

function itemRows() {
  return state.packColumns
    ? [{ id: 'i1', unit: 'box', units_per_box: 1, pieces_per_unit: 100 }]
    : [{ id: 'i1', unit: 'box' }];
}

vi.mock('../../src/lib/supabase.js', () => ({
  configured: true,
  query: async (build) => {
    const rows = itemRows();
    const chain = {
      select: () => chain,
      neq: () => chain,
      then: (resolve, reject) => Promise.resolve(rows).then(resolve, reject),
    };
    return build({ from: () => chain });
  },
  rpc: async (name) => {
    if (name === 'location_summary') return [{ location_id: 'st', name: 'Station 32', type: 'station' }];
    if (name === 'open_needs') return [];
    if (name === 'stock_levels') return [{
      item_id: 'i1', item_name: 'Gauze', category: 'Trauma', pack_note: '',
      on_hand: state.packColumns ? 40 : 1, par: state.packColumns ? 100 : 3, par_set: true, last_count_at: '2027-01-01',
    }];
    if (name === 'public_items') return [{ id: 'i1', name: 'Gauze', category: 'Trauma', unit: 'box' }];
    return [];
  },
}));

vi.mock('../../src/lib/hooks.js', async () => {
  const actual = await vi.importActual('../../src/lib/hooks.js');
  return { ...actual, useSupply: () => ({ ready: true, byItem: {}, suppliers: new Set() }) };
});

const { default: Restock } = await import('../../src/pages/supervisor/Restock.jsx');

async function renderRestock() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(MemoryRouter, { initialEntries: ['/stations/st/restock'] },
      createElement(Routes, null, createElement(Route, { path: '/stations/:id/restock', element: createElement(Restock) }))));
  });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const text = host.textContent;
  root.unmount();
  host.remove();
  return text;
}

describe('Restock renders needs', () => {
  beforeEach(() => { state.packColumns = false; });

  test('without pack columns', async () => {
    const text = await renderRestock();
    expect(text).toContain('Gauze');
    expect(text).toContain('Counted in boxes');
  });

  test('with pack columns', async () => {
    state.packColumns = true;
    const text = await renderRestock();
    expect(text).toContain('Gauze');
    expect(text).toMatch(/box/);
  });
});
