// my_profile is granted only to signed-in users. Calling it with no session
// (or a stored session that has no access token) returns 401 permission denied.
export function canLoadProfile(session) {
  return Boolean(session?.access_token);
}
