/** Shared shape for transcript rows used by prompt builders. */
export interface MessageRowLike {
  role: 'user' | 'assistant'
  content: string
  sequence_number?: number
  created_at?: string
}
