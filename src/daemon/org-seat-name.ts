/**
 * What the control plane names an organization seat's organization when it
 * cannot name it (hosting apps/user-api/src/flows.ts billingCoexistence), and
 * what the brain's readers fall back to for a blank or unreadable name. Shared
 * by the daemon's parser and the billing UIs, which compare against it to say
 * "Team seat" rather than "Seat from your organization". Pure: the UI bundles it.
 */
export const UNNAMED_ORG = 'your organization';
