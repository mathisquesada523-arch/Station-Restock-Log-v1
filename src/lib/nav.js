// Screens each permission unlocks. Showing a link is convenience only: the database
// refuses anything the signed-in role may not do.
// group 'crew' = what everyone uses (left of the bar, same button style); 'fto' = FTO station
// screens (set apart after the crew buttons); 'staff' = supervisor
// screens; 'admin' = admin setup (both right of the bar, admin set apart).
export const NAV = [
  { to: '/rig', label: 'Rig check', short: 'Rig', group: 'crew', show: () => true, public: true },
  { to: '/log', label: 'Log supplies', short: 'Log', group: 'crew', show: () => true, public: true },
  { to: '/eom', label: 'EOM', group: 'crew', show: () => true, public: true },
  { to: '/stock', label: 'My station', short: 'Station', group: 'fto', show: (can) => can('stock.read_home') && !can('stock.read_all') },
  { to: '/report', label: 'Station report', short: 'Report', group: 'fto', show: (can) => can('report.submit') && !can('walkthrough.write') },
  // Supervisor daily work, in the order a shift uses it.
  { to: '/needs', label: 'Needs', group: 'staff', show: (can) => can('walkthrough.write') || can('logs.read_all') },
  { to: '/stations', label: 'Stations', group: 'staff', show: (can) => can('stock.read_all') },
  { to: '/oxygen', label: 'Oxygen', group: 'staff', show: (can) => can('stock.read_all') },
  { to: '/review', label: 'Activity', group: 'staff', show: (can) => can('logs.read_all') },
  // Admin setup, set apart at the end.
  { to: '/admin/people', label: 'People', group: 'admin', show: (can) => can('admin.manage') },
  { to: '/admin/supplies', label: 'Supplies', group: 'admin', show: (can) => can('admin.manage') },
];

// Splits NAV into the two sides of the bar for a signed-in (or signed-out) user.
export function navGroups(can, signedIn, role) {
  const allowed = NAV.filter((n) => n.public || (signedIn && n.show(can)));
  if (signedIn && ['supervisor', 'admin'].includes(role)) {
    allowed.splice(allowed.findIndex(n => n.to === '/oxygen') + 1, 0, { to: '/vpm', label: 'VPM', group: 'staff' });
  }
  return {
    crew: allowed.filter((n) => n.group === 'crew'),
    fto: allowed.filter((n) => n.group === 'fto'),
    staff: allowed.filter((n) => n.group === 'staff'),
    admin: allowed.filter((n) => n.group === 'admin'),
  };
}

export function landingRoute(can) {
  if (can('stock.read_all')) return can('walkthrough.write') || can('logs.read_all') ? '/needs' : '/stations';
  if (can('report.submit')) return '/report';
  return can('stock.read_home') ? '/stock' : '/rig'; // EMTs start every shift with the rig check
}
