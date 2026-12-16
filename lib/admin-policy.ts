// Krafty staff accounts carry `role: "admin"` in their Clerk public metadata,
// set by hand in the Clerk Dashboard on each instance (development and
// production have separate users). Public metadata is readable by the user but
// only writable from the Dashboard or the Backend API, so a person can't make
// themselves an admin. Admin pages and actions check it on every request.
export function isAdminUser(
  user: { publicMetadata?: Record<string, unknown> | null } | null | undefined
) {
  return user?.publicMetadata?.role === "admin"
}
