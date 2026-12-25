import { consumeCandidateInvitation } from './cloudInvitation.mjs'

// Imported before the router installs its history guard.
export const cloudEntry = consumeCandidateInvitation(window)
