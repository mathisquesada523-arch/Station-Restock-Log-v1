import { Link } from 'react-router-dom';
import { EmptyState } from '../components/ui.jsx';

export default function NotFound() {
  return (
    <EmptyState title="That page doesn't exist">
      <Link to="/">Go to the start screen</Link>
    </EmptyState>
  );
}
