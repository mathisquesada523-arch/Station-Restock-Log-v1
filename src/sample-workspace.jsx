import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { AuthContext } from './auth/context.js';
import Needs from './pages/supervisor/Needs.jsx';
import Review from './pages/supervisor/Review.jsx';
import './index.css';

const stock = [
  ['Central', 'Station 31', 'gauze', '4 × 4 gauze', 4, 12, 3],
  ['Central', 'Station 32', 'gauze', '4 × 4 gauze', 2, 8, 0],
  ['Central', 'Station 31', 'cannula', 'Adult nasal cannula', 3, 8, 2],
  ['Central', 'Station 34', 'tape', '1-inch tape', -3, 0, 0],
  ['South', 'Station 21', 'gloves', 'Nitrile gloves, medium', 14, 50, 10],
  ['South', 'Station 22', 'masks', 'Surgical masks', 8, 20, 0],
];
const sampleRows = stock.map(([region, station, id, name, onHand, par, requested]) => ({
  region_name: region, location_id: station, location_name: station, item_id: id, item_name: name, category: 'Supplies',
  on_hand: onHand, par, requested, par_set: par > 0, check_flag: onHand < 0,
  needed: Math.max(par > 0 ? par - onHand : 0, requested),
}));
const sampleEvents = [
  ['usage', '4 × 4 gauze', 4, 'Station 31'],
  ['transfer', 'Adult nasal cannula', 6, 'Station 32', 'Freehold'],
  ['usage', 'Nitrile gloves, medium', 24, 'Station 21'],
  ['delivery_received', 'Surgical masks', 240, 'Freehold'],
].map(([type, item, quantity, station, from], index) => ({
  id: index, event_type: type, item: { name: item }, quantity,
  location: { name: station }, from_location: { name: from },
  occurred_at: new Date(Date.now() - (index + 1) * 2400000).toISOString(),
  flagged: type === 'usage' && quantity > 20,
  actor: { display_name: 'Sample staff', badge: 'Sample badge' },
}));

export default function SampleWorkspace() {
  const [page, setPage] = useState('needs');
  return (
    <MemoryRouter>
      <AuthContext.Provider value={{ can: () => false }}>
        <main className="stack-lg" style={{ maxWidth: 960, margin: 'auto', padding: 20 }}>
          <header className="card stack-sm">
            <strong>Sample workspace</strong>
            <p className="muted small">Example supply data. Changes and actions are disabled.</p>
            <div className="row-wrap">
              <button className={page === 'needs' ? 'btn btn-primary' : 'btn'} onClick={() => setPage('needs')}>Restock needs</button>
              <button className={page === 'activity' ? 'btn btn-primary' : 'btn'} onClick={() => setPage('activity')}>Supply activity</button>
            </div>
          </header>
          {page === 'needs' ? <Needs sampleRows={sampleRows} /> : <Review sampleEvents={sampleEvents} />}
        </main>
      </AuthContext.Provider>
    </MemoryRouter>
  );
}

if (import.meta.env.DEV) createRoot(document.getElementById('root')).render(<SampleWorkspace />);
