export type CandidateInvitation = { sessionId: string; token: string }
export function candidateInvitationUrl(origin: string, sessionId: string, token: string): string
export function consumeCandidateInvitation(browser: Window): CandidateInvitation | null
