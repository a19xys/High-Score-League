// Compatibility is reviewed per released client. Keep older supported launchers usable.
const supportedAttemptClients = new Set(['0.3.2', '0.3.3', '0.4.0']);

export function supportsAttemptClient(version: unknown): boolean {
  return typeof version === 'string' && supportedAttemptClients.has(version);
}
