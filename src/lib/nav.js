// Screens each permission unlocks. Showing a link is convenience only: the database
// refuses anything the signed-in role may not do.
export const NAV = [
  { to: '/log', label: 'Log supplies', show: () => true },
  { to: '/stock', label: 'My station', show: (can) => can('stock.read_home') && !can('stock.read_all') },
  { to: '/stations', label: 'Stations', show: (can) => can('stock.read_all') },
  { to: '/needs', label: 'Needs', show: (can) => can('walkthrough.write') || can('logs.read_all') },
  { to: '/review', label: 'Review', show: (can) => can('logs.read_all') },
  { to: '/admin/people', label: 'People', show: (can) => can('admin.manage') },
];

