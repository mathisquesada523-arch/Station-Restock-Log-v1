// DEV ONLY: a fake Supabase client with a busy sample agency, so every screen can be
// previewed and restyled without signing in to the live database. Turn on with
// ?mock=1 on the dev server (?mock=0 turns it off). Never part of a production build.

function makeWorld() {
  const REGIONS = ['West', 'South', 'Central', 'Bayshore'];
  const now = Date.now();
  const ago = (h) => new Date(now - h * 3_600_000).toISOString();

  const LOCATIONS = [
    { id: 'hub', name: 'Freehold', type: 'hub', station_number: 11, region: null, ambulance_count: 0 },
    { id: 's12', name: 'Station 12', type: 'main', station_number: 12, region: 'West', ambulance_count: 3 },
    { id: 's13', name: 'Station 13', type: 'sub', station_number: 13, region: 'West', ambulance_count: 1, parent: 's12' },
    { id: 's21', name: 'Station 21', type: 'main', station_number: 21, region: 'South', ambulance_count: 3 },
    { id: 's22', name: 'Station 22', type: 'sub', station_number: 22, region: 'South', ambulance_count: 2, parent: 's21' },
    { id: 's23', name: 'Station 23', type: 'sub', station_number: 23, region: 'South', ambulance_count: 1, parent: 's21' },
    { id: 's31', name: 'Station 31', type: 'main', station_number: 31, region: 'Central', ambulance_count: 4 },
    { id: 's32', name: 'Station 32', type: 'sub', station_number: 32, region: 'Central', ambulance_count: 2, parent: 's31' },
    { id: 's34', name: 'Station 34', type: 'sub', station_number: 34, region: 'Central', ambulance_count: 1, parent: 's31' },
    { id: 's41', name: 'Station 41', type: 'main', station_number: 41, region: 'Bayshore', ambulance_count: 2 },
    { id: 's42', name: 'Station 42', type: 'sub', station_number: 42, region: 'Bayshore', ambulance_count: 1, parent: 's41' },
  ];

  const CATALOG = {
    Airway: ['Adult nasal cannula', 'Non-rebreather mask, adult', 'BVM, adult', 'BVM, pediatric', 'OPA kit', 'NPA kit', 'i-gel size 4', 'Suction catheter 14 Fr'],
    'Bleeding control': ['Tourniquet (CAT)', 'Trauma dressing 6"', 'Hemostatic gauze', '4 × 4 gauze', 'Kerlix roll', 'Occlusive chest seal'],
    IV: ['IV start kit', '18 g catheter', '20 g catheter', '1000 mL normal saline', 'Macro-drip set', 'Saline lock'],
    Monitoring: ['ECG electrodes (pack)', 'SpO2 probe, adult', 'Glucometer strips', 'Lancets', 'BP cuff, adult'],
    PPE: ['Nitrile gloves, M', 'Nitrile gloves, L', 'N95 respirator', 'Surgical mask', 'Isolation gown', 'Face shield'],
    Oxygen: ['O2 cylinder D', 'O2 cylinder M', 'Regulator washer'],
    Splinting: ['SAM splint', 'Cervical collar, adjustable', 'Triangle bandage', 'Cold pack'],
    Linen: ['Stretcher sheet', 'Blanket', 'Pillow case'],
    Cleaning: ['Sani-cloth wipes (canister)', 'Biohazard bag, red', 'Emesis bag'],
  };
  const PACK = { 'Nitrile gloves, M': 'Box of 100', 'Nitrile gloves, L': 'Box of 100', '4 × 4 gauze': 'Sleeve of 10', 'ECG electrodes (pack)': '5 per pack', Lancets: 'Box of 100', 'Surgical mask': 'Box of 50', 'Glucometer strips': 'Vial of 50' };
  const ITEMS = Object.entries(CATALOG).flatMap(([category, names], ci) => names.map((name, i) => ({
    id: `i${ci}-${i}`, name, category, pack_note: PACK[name] ?? null, unit: 'each', tracks_expiry: category === 'IV' || category === 'Airway',
    active: true, sort_order: i, par_per_ambulance: 2 + (i % 4), main_station_buffer: 2,
  })));
  const CATEGORIES = Object.keys(CATALOG).map((name, i) => ({ id: `c${i}`, name, sort_order: i }));
  const PEOPLE = [
    ['70019', 'Owner (you)', 'admin'], ['70104', 'J. Alvarez', 'supervisor'], ['70122', 'K. Brooks', 'supervisor'],
    ['70233', 'M. Chen', 'fto'], ['70241', 'D. Okafor', 'fto'], ['70310', 'R. Patel', 'director'], ['70388', 'S. Nguyen', 'fto'],
  ];
  const NAMES = PEOPLE.map((p) => p[1]).slice(1);

  // Deterministic pseudo-random so the preview looks the same on every reload.
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  const stock = new Map(); // `${loc}|${item}` -> row
  for (const loc of LOCATIONS) {
    for (const item of ITEMS) {
      const par = loc.type === 'hub' ? 60 + Math.round(rand() * 140) : Math.max(0, item.par_per_ambulance * loc.ambulance_count + (loc.type === 'main' ? item.main_station_buffer : 0));
      const r = rand();
      const onHand = r < 0.04 ? -Math.ceil(rand() * 3) : Math.round(par * (r < 0.35 ? rand() * 0.7 : 0.8 + rand() * 0.4));
      const parSet = loc.type === 'hub' ? true : rand() > 0.08;
      stock.set(`${loc.id}|${item.id}`, {
        location_id: loc.id, location_name: loc.name, location_type: loc.type,
        item_id: item.id, item_name: item.name, category: item.category, pack_note: item.pack_note, tracks_expiry: item.tracks_expiry,
        on_hand: onHand, par: parSet ? par : 0, par_set: parSet,
        shortfall: parSet ? Math.max(par - onHand, 0) : 0, check_flag: onHand < 0,
        last_count_at: rand() > 0.15 ? ago(6 + rand() * 120) : null, last_count_by_name: NAMES[Math.floor(rand() * NAMES.length)],
        last_restock_at: rand() > 0.3 ? ago(2 + rand() * 90) : null, last_restock_qty: 1 + Math.floor(rand() * 12),
        last_restock_by_name: NAMES[Math.floor(rand() * NAMES.length)],
      });
    }
  }

  const EVENTS = Array.from({ length: 140 }, (_, n) => {
    const type = n % 9 === 0 ? 'delivery_received' : n % 3 === 0 ? 'transfer' : 'usage';
    const loc = type === 'delivery_received' ? LOCATIONS[0] : LOCATIONS[1 + Math.floor(rand() * (LOCATIONS.length - 1))];
    const item = ITEMS[Math.floor(rand() * ITEMS.length)];
    const qty = type === 'delivery_received' ? 50 + Math.floor(rand() * 400) : 1 + Math.floor(rand() * (rand() > 0.9 ? 40 : 6));
    const who = PEOPLE[1 + Math.floor(rand() * (PEOPLE.length - 1))];
    return {
      id: 9000 - n, event_type: type, quantity: qty, occurred_at: ago(n * 2.1 + rand()), recorded_at: ago(n * 2.1),
      flagged: type === 'usage' && qty > 20, flag_reason: qty > 20 ? 'Higher than usual' : null,
      device_label: 'Station tablet', note: type === 'delivery_received' ? `${Math.ceil(qty / 50)} cases × 50` : null,
      item: { name: item.name }, location: { name: loc.name },
      from_location: type === 'transfer' ? { name: loc.type === 'sub' ? LOCATIONS.find((l) => l.id === loc.parent).name : 'Freehold' } : null,
      actor: { display_name: type === 'usage' ? `Badge ${who[0]}` : who[1], badge: who[0] },
      is_void: false, corrects_event_id: null,
    };
  });

  const regionOf = (loc) => (loc.region ? loc.region : null);
  const summary = () => LOCATIONS.map((loc) => {
    const rows = ITEMS.map((i) => stock.get(`${loc.id}|${i.id}`));
    const counted = rows.filter((r) => r.last_count_at).sort((a, b) => b.last_count_at.localeCompare(a.last_count_at))[0];
    const restocked = rows.filter((r) => r.last_restock_at).sort((a, b) => b.last_restock_at.localeCompare(a.last_restock_at))[0];
    return {
      location_id: loc.id, name: loc.name, type: loc.type, region_name: regionOf(loc), station_number: loc.station_number,
      ambulance_count: loc.ambulance_count, parent_location_id: loc.parent ?? null, unconfirmed: loc.id === 's42',
      open_needs: rows.filter((r) => r.shortfall > 0).length % 7,
      last_count_at: counted?.last_count_at ?? null, last_count_by_name: counted?.last_count_by_name ?? null,
      last_restock_at: restocked?.last_restock_at ?? null, last_restock_by_name: restocked?.last_restock_by_name ?? null,
      last_delivery_at: loc.type === 'hub' ? ago(20) : null,
    };
  });

  const RPC = {
    my_profile: () => ({
      id: 'u1', badge: '70019', display_name: 'Owner (you)', role: 'admin', must_change_password: false,
      home_location_id: 's12', home_location_name: 'Station 12',
      permissions: ['stock.read_all', 'stock.read_home', 'walkthrough.write', 'logs.read_all', 'admin.manage', 'logs.void'],
    }),
    public_locations: () => LOCATIONS.filter((l) => l.type !== 'hub').map((l) => ({ id: l.id, name: l.name, station_number: l.station_number, type: l.type, region_name: l.region })),
    public_items: () => ITEMS.map(({ id, name, category, pack_note }) => ({ id, name, category, pack_note })),
    location_summary: () => summary(),
    stock_levels: ({ p_location }) => ITEMS.map((i) => stock.get(`${p_location ?? 's12'}|${i.id}`)),
    open_needs: ({ p_location }) => ITEMS.slice(0, 3).map((i, n) => ({
      need_id: `n-${p_location}-${n}`, item_id: i.id, item_name: i.name, quantity_needed: 4 + n, filled: n === 1 ? 2 : 0,
      remaining: 4 + n - (n === 1 ? 2 : 0), created_at: ago(5 + n * 9),
    })),
    station_needs: () => LOCATIONS.filter((l) => l.type !== 'hub').flatMap((loc) => ITEMS.map((i) => {
      const r = stock.get(`${loc.id}|${i.id}`);
      return {
        region_name: loc.region, location_id: loc.id, location_name: loc.name, item_id: i.id, item_name: i.name, category: i.category,
        pack_note: i.pack_note, on_hand: r.on_hand, par: r.par, par_set: r.par_set, requested: 0, check_flag: r.check_flag,
        needed: r.par_set ? Math.max(r.par - r.on_hand, 0) : 0,
      };
    })),
    submit_usage: ({ p_lines }) => ({ recorded_at: new Date().toISOString(), flagged: p_lines.filter((l) => l.qty > 20).length, duplicate: false, name: null }),
    record_walkthrough: ({ p_lines }) => ({ status: 'ok', counts: p_lines.filter((l) => 'count' in l).length, needs: p_lines.filter((l) => 'need' in l).length, replaced: 0 }),
    record_transfer: ({ p_lines }) => ({ lines: p_lines.length, source_negative: [] }),
    receive_delivery: ({ p_lines }) => ({ lines: p_lines.length }),
    submit_feedback: () => ({ ok: true }),
  };

  const TABLES = {
    locations: () => LOCATIONS.map((l, i) => ({ ...l, active: true, sort_order: i, region: l.region ? { name: l.region, sort_order: REGIONS.indexOf(l.region) } : null })),
    categories: () => CATEGORIES,
    items: () => ITEMS,
    par_templates: () => [
      { id: 't1', name: 'Main station, 3 trucks', lines: ITEMS.slice(0, 12).map((i) => ({ item_id: i.id, par: 9 })) },
      { id: 't2', name: 'Sub station, 1 truck', lines: ITEMS.slice(0, 12).map((i) => ({ item_id: i.id, par: 3 })) },
    ],
    par_overrides: () => [...stock.values()].filter((r) => r.par_set && r.location_type !== 'hub').map((r) => ({ location_id: r.location_id, item_id: r.item_id, par: r.par })),
    app_users: () => PEOPLE.map(([badge, display_name, role], i) => ({
      id: `u${i}`, badge, display_name, role, email: null, active: i !== 6, auth_user_id: i < 3 ? `a${i}` : null,
      must_change_password: false, home: { name: LOCATIONS[1 + (i % 9)].name }, position: role === 'fto' ? 'FTO' : role[0].toUpperCase() + role.slice(1),
    })),
    stock_events: () => EVENTS,
  };
  return { RPC, TABLES };
}

function builder(TABLES, table) {
  let rows = (TABLES[table] ?? (() => []))();
  let isVoidFilter = null;
  const api = {
    select: () => api, order: () => api, limit: (n) => { rows = rows.slice(0, n); return api; },
    range: (a, b) => { rows = rows.slice(a, b + 1); return api; },
    gte: () => api, lte: () => api, ilike: () => api, is: () => api, not: () => api,
    eq: (field, value) => {
      if (field === 'is_void') isVoidFilter = value;
      else rows = rows.filter((r) => !(field in r) || r[field] === value);
      return api;
    },
    in: (field, values) => { rows = rows.filter((r) => !(field in r) || values.includes(r[field])); return api; },
    then: (ok, fail) => Promise.resolve({ data: isVoidFilter === true ? [] : rows, error: null }).then(ok, fail),
  };
  return api;
}

const delay = (v) => new Promise((r) => setTimeout(() => r(v), 120));

export function createMockClient(mode = 'admin') {
  const { RPC, TABLES } = makeWorld();
  const fake = { user: { id: 'mock-user' }, access_token: 'mock', refresh_token: 'mock' };
  let session = mode === 'crew' ? null : fake;
  const listeners = new Set();
  const emit = (event) => listeners.forEach((fn) => fn(event, session));
  // Preview sign-in: any badge + PIN signs in as the fake admin (no real check).
  const signInAsAdmin = () => {
    session = fake;
    window.sessionStorage.setItem('restock.mock', 'admin');
    setTimeout(() => emit('SIGNED_IN'), 0);
    return Promise.resolve({ error: null });
  };
  return {
    rpc: (fn, args = {}) => delay(RPC[fn] ? { data: RPC[fn](args), error: null } : { data: [], error: null }),
    from: (table) => builder(TABLES, table),
    functions: {
      invoke: (name) => delay({ data: name === 'pin-login' ? { access_token: 'mock', refresh_token: 'mock' } : { ok: true }, error: null }),
    },
    auth: {
      getSession: () => Promise.resolve({ data: { session } }),
      onAuthStateChange: (fn) => {
        listeners.add(fn);
        return { data: { subscription: { unsubscribe() { listeners.delete(fn); } } } };
      },
      signOut: () => {
        session = null;
        window.sessionStorage.setItem('restock.mock', 'crew');
        setTimeout(() => emit('SIGNED_OUT'), 0);
        return Promise.resolve({ error: null });
      },
      signInWithPassword: signInAsAdmin,
      setSession: signInAsAdmin,
    },
  };
}
