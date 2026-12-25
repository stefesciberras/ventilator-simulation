export function connectCloudSession(options: {
  endpoint: string
  sessionId: string
  protocol: string
  expectedRole?: 'candidate' | 'instructor'
  onState: (status: 'connecting' | 'reconnecting' | 'error', message: string) => void
  onPacket: (packet: any, socket: WebSocket) => void
}): () => void
