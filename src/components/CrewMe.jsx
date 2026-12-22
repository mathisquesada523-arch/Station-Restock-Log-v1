import { useAuth } from '../auth/context.js';

// Who this entry is saved under: always the signed-in person (the database checks it too).
// On a shared device the next person signs in as themself.
export default function CrewMe() {
  const { profile, signOut } = useAuth();
  return (
    <span className="who-me">
      <span>{profile.display_name} <strong className="who-badge">{profile.badge}</strong></span>
      <button type="button" className="link-btn" onClick={signOut}>Not you? Sign out</button>
    </span>
  );
}
