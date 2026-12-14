import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/context.js';
import { Loading } from '../components/ui.jsx';
import { landingRoute } from '../lib/nav.js';

export default function Home() {
  const { status, can } = useAuth();
  if (status === 'loading') return <Loading />;
  return <Navigate replace to={landingRoute(can, status === 'signed_in')} />;
}
