import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/context.js';
import { Loading } from '../components/ui.jsx';
import { landingRoute } from '../lib/nav.js';
import SignIn from './SignIn.jsx';

export default function Home() {
  const { status, can } = useAuth();
  if (status === 'loading') return <Loading />;
  if (status !== 'signed_in') return <SignIn />;
  return <Navigate replace to={landingRoute(can)} />;
}
