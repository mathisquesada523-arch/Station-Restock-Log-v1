// Screens each permission unlocks. Showing a link is convenience only: the database
// refuses anything the signed-in role may not do.
// group 'crew' = what everyone uses (left of the bar); 'staff' = locked supervisor/admin
// screens (right of the bar, behind the lock).
export const NAV = [
  { to: '/log', label: 'Log supplies', short: 'Log', group: 'crew', show: () => true, public: true },
  { to: '/rig', label: 'Rig check', short: 'Rig', group: 'crew', show: () => true, public: true },
  { to: '/eom', label: 'EOM', group: 'crew', show: () => true, public: true },
  { to: '/stock', label: 'My station', short: 'Station', group: 'crew', show: (can) => can('stock.read_home') && !can('stock.read_all') },
  { to: '/report', label: 'Station report', short: 'Report', group: 'crew', show: (can) => can('report.submit') && !can('walkthrough.write') },
  { to: '/stations', label: 'Stations', group: 'staff', show: (can) => can('stock.read_all') },
  { to: '/needs', label: 'Needs', group: 'staff', show: (can) => can('walkthrough.write') || can('logs.read_all') },
  { to: '/oxygen', label: 'Oxygen', group: 'staff', show: (can) => can('stock.read_all') },
  { to: '/review', label: 'Activity', group: 'staff', show: (can) => can('logs.read_all') },
  { to: '/admin/people', label: 'People', group: 'staff', show: (can) => can('admin.manage') },
  { to: '/admin/supplies', label: 'Supplies', group: 'staff', show: (can) => can('admin.manage') },
];

// Splits NAV into the two sides of the bar for a signed-in (or signed-out) user.
export function navGroups(can, signedIn, role) {
  const allowed = NAV.filter((n) => n.public || (signedIn && n.show(can)));
  if (signedIn && ['supervisor', 'admin'].includes(role)) {
    allowed.splice(allowed.findIndex(n => n.to === '/oxygen') + 1, 0, { to: '/vpm', label: 'VPM', group: 'staff' });
  }
  return {
    crew: allowed.filter((n) => n.group === 'crew'),
    staff: allowed.filter((n) => n.group === 'staff'),
  };
}

export function landingRoute(can, signedIn) {
  if (!signedIn) return '/log';
  if (can('stock.read_all')) return can('walkthrough.write') || can('logs.read_all') ? '/needs' : '/stations';
  if (can('report.submit')) return '/report';
  return can('stock.read_home') ? '/stock' : '/log';
}
