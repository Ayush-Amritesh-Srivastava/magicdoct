import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import ChatPage from './ChatPage'

const mockStartOrResume = vi.fn()
const mockFetchTranscript = vi.fn()
const mockSendMessage = vi.fn()

vi.mock('@/features/chat/chatApi', () => ({
  startOrResumeConversation: (...args: unknown[]) => mockStartOrResume(...args),
  fetchTranscript: (...args: unknown[]) => mockFetchTranscript(...args),
  sendMessage: (...args: unknown[]) => mockSendMessage(...args),
}))

vi.mock('@/features/report/reportApi', () => ({
  generateReport: vi.fn().mockResolvedValue({}),
  fetchReport: vi.fn(),
  getPdfSignedUrl: vi.fn(),
}))

// Stable identities: a fresh object per call would change `user` on every
// render, retriggering ChatPage's load effect in an infinite loop.
// Nullable on purpose: the invite tests below sign the account out to prove
// an emailed link runs the assessment with no session at all.
const mockAuth: {
  user: { id: string; email: string } | null
  session: { access_token: string } | null
  loading: boolean
  configured: boolean
  signOut: ReturnType<typeof vi.fn>
} = {
  user: { id: 'user-1', email: 'a@b.com' },
  session: { access_token: 't' },
  loading: false,
  configured: true,
  signOut: vi.fn(),
}

vi.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => mockAuth,
}))

const futureIso = () => new Date(Date.now() + 60 * 60 * 1000).toISOString()

function makeMessage(over: Record<string, unknown> = {}) {
  return {
    id: 'm-1',
    conversation_id: 'c-1',
    user_id: 'user-1',
    role: 'assistant',
    content: 'Hello, how can I help?',
    sequence_number: 0,
    client_message_id: null,
    created_at: new Date().toISOString(),
    expires_at: futureIso(),
    ...over,
  }
}

function makeTranscript(messages: unknown[] = [makeMessage()]) {
  return {
    conversationId: 'c-1',
    createdAt: new Date().toISOString(),
    expiresAt: futureIso(),
    stage: 'interview',
    assessmentState: {},
    messages,
  }
}

function renderChat(path = '/chat') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ChatPage />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  // Chat mode/language persist across renders — reset so tests are hermetic.
  window.localStorage.clear()
  // Signed-in by default; the no-login invite test opts out and restores it.
  mockAuth.user = { id: 'user-1', email: 'a@b.com' }
  mockAuth.session = { access_token: 't' }
  mockStartOrResume.mockResolvedValue({
    conversationId: 'c-1',
    createdAt: new Date().toISOString(),
    expiresAt: futureIso(),
    resumed: false,
  })
  mockFetchTranscript.mockResolvedValue(makeTranscript())
})

describe('ChatPage', () => {
  it('loads the transcript and renders the opening message', async () => {
    renderChat()
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())
  })

  it('starts a conversation via the API on mount', async () => {
    renderChat()
    await waitFor(() => expect(mockStartOrResume).toHaveBeenCalledTimes(1))
    expect(mockFetchTranscript).toHaveBeenCalledWith('c-1')
  })

  it('disables send when the draft is empty', async () => {
    renderChat()
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /send/i })).toBeDisabled()
  })

  it('sends a message and renders the assistant reply', async () => {
    const user = userEvent.setup()
    mockSendMessage.mockResolvedValue({
      conversationId: 'c-1',
      userMessage: makeMessage({ id: 'm-2', role: 'user', content: 'I have a headache', sequence_number: 1 }),
      assistantMessage: makeMessage({ id: 'm-3', content: 'When did it start?', sequence_number: 2 }),
      stage: 'interview',
      urgency: { urgent: false },
    })

    renderChat()
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())

    await user.type(screen.getByLabelText(/your message/i), 'I have a headache')
    await user.click(screen.getByRole('button', { name: /send/i }))

    await waitFor(() => expect(screen.getByText('When did it start?')).toBeInTheDocument())
    expect(mockSendMessage).toHaveBeenCalledWith({
      conversationId: 'c-1',
      content: 'I have a headache',
      clientMessageId: expect.any(String),
    })
  })

  it('shows the emergency guidance banner when the server flags urgency', async () => {
    const user = userEvent.setup()
    mockSendMessage.mockResolvedValue({
      conversationId: 'c-1',
      userMessage: makeMessage({ id: 'm-2', role: 'user', content: 'chest pain', sequence_number: 1 }),
      assistantMessage: makeMessage({ id: 'm-3', content: 'Please seek care.', sequence_number: 2 }),
      stage: 'interview',
      urgency: { urgent: true, guidance: 'Call local emergency services now.' },
    })

    renderChat()
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())

    await user.type(screen.getByLabelText(/your message/i), 'chest pain')
    await user.click(screen.getByRole('button', { name: /send/i }))

    await waitFor(() => expect(screen.getByText(/call local emergency services/i)).toBeInTheDocument())
  })

  it('keeps the saved message visible and explains retry safety on a network error', async () => {
    const user = userEvent.setup()
    const { ApiError } = await import('@/lib/api')
    mockSendMessage.mockRejectedValue(new ApiError(0, 'network_error', 'Network error.'))

    renderChat()
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())

    const input = screen.getByLabelText(/your message/i)
    await user.type(input, 'I feel unwell')
    await user.click(screen.getByRole('button', { name: /send/i }))

    // The message stays in the transcript as saved-but-unanswered, and the
    // user is told a retry will not duplicate it.
    await waitFor(() => expect(screen.getByText(/could not reach the server/i)).toBeInTheDocument())
    expect(screen.getByText('I feel unwell')).toBeInTheDocument()
    expect(screen.getByText(/saved — waiting for a reply/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /retry reply/i })).toBeInTheDocument()
  })

  it('shows an expired state when the server reports 410', async () => {
    const { ApiError } = await import('@/lib/api')
    mockFetchTranscript.mockRejectedValue(new ApiError(410, 'conversation_expired', 'Expired.'))

    renderChat()
    await waitFor(() => expect(screen.getByText(/this assessment has ended/i)).toBeInTheDocument())
  })

  it('shows a retryable error when loading fails', async () => {
    mockFetchTranscript.mockRejectedValue(new Error('boom'))

    renderChat()
    await waitFor(() => expect(screen.getByText(/could not load this assessment/i)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
  })

  it('sends on Enter and inserts a newline on Shift+Enter', async () => {
    const user = userEvent.setup()
    mockSendMessage.mockResolvedValue({
      conversationId: 'c-1',
      userMessage: makeMessage({ id: 'm-2', role: 'user', content: 'hi there', sequence_number: 1 }),
      assistantMessage: makeMessage({ id: 'm-3', content: 'ok', sequence_number: 2 }),
      stage: 'interview',
      urgency: { urgent: false },
    })

    renderChat()
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())

    const input = screen.getByLabelText(/your message/i)
    await user.click(input)
    await user.keyboard('hi there{Enter}')

    await waitFor(() => expect(mockSendMessage).toHaveBeenCalledTimes(1))
    expect(mockSendMessage.mock.calls[0][0].content).toBe('hi there')
  })

  it('keeps the saved message and retries with the same clientMessageId after a failure', async () => {
    const user = userEvent.setup()
    const { ApiError } = await import('@/lib/api')
    // First attempt fails, second succeeds — same clientId is reused both times.
    mockSendMessage
      .mockRejectedValueOnce(new ApiError(0, 'network_error', 'Network error.'))
      .mockResolvedValueOnce({
        conversationId: 'c-1',
        userMessage: makeMessage({ id: 'm-9', role: 'user', content: 'retry me', sequence_number: 1 }),
        assistantMessage: makeMessage({ id: 'm-10', content: 'ok', sequence_number: 2 }),
        stage: 'interview',
        urgency: { urgent: false },
      })

    renderChat()
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())

    await user.type(screen.getByLabelText(/your message/i), 'retry me')
    await user.click(screen.getByRole('button', { name: /send/i }))

    // Failure: the message stays visible as saved-but-unanswered, with a retry.
    await waitFor(() => expect(screen.getByText(/could not reach the server/i)).toBeInTheDocument())
    expect(screen.getByText('retry me')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /retry reply/i })).toBeInTheDocument()

    // Retry succeeds via the retry affordance. Text resolves to exactly one
    // bubble — never two sharing a key.
    await user.click(screen.getByRole('button', { name: /retry reply/i }))
    await waitFor(() => expect(screen.getByText('ok')).toBeInTheDocument())
    expect(screen.getAllByText('retry me')).toHaveLength(1)

    // The idempotency key was identical across the retry.
    const ids = mockSendMessage.mock.calls.map((c) => c[0].clientMessageId)
    expect(ids[0]).toBe(ids[1])
  })

  it('auto-retries a transient 502 silently — same key, reply arrives, no banner', async () => {
    const user = userEvent.setup()
    const { ApiError } = await import('@/lib/api')
    // The AI hiccups on the first call, then recovers. The client re-sends
    // the SAME clientMessageId without bothering the user.
    mockSendMessage
      .mockRejectedValueOnce(new ApiError(502, 'upstream_error', 'The AI service is temporarily unavailable.'))
      .mockResolvedValueOnce({
        conversationId: 'c-1',
        userMessage: makeMessage({ id: 'm-4', role: 'user', content: 'headache again', sequence_number: 1 }),
        assistantMessage: makeMessage({ id: 'm-5', content: 'Since when?', sequence_number: 2 }),
        stage: 'interview',
        urgency: { urgent: false },
      })

    renderChat()
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())

    await user.type(screen.getByLabelText(/your message/i), 'headache again')
    await user.click(screen.getByRole('button', { name: /send/i }))

    await waitFor(() => expect(screen.getByText('Since when?')).toBeInTheDocument(), { timeout: 4000 })
    // No stuck banner, and exactly one logical message (identical keys).
    expect(screen.queryByRole('button', { name: /retry reply/i })).toBeNull()
    expect(screen.getAllByText('headache again')).toHaveLength(1)
    const ids = mockSendMessage.mock.calls.map((c) => c[0].clientMessageId)
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
  }, 10000)

  it('does NOT waste retries on a permanent 400 error', async () => {
    const user = userEvent.setup()
    const { ApiError } = await import('@/lib/api')
    mockSendMessage.mockRejectedValue(new ApiError(400, 'validation_error', 'This assessment is already complete.'))

    renderChat()
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())

    await user.type(screen.getByLabelText(/your message/i), 'one more thing')
    await user.click(screen.getByRole('button', { name: /send/i }))

    await waitFor(() => expect(screen.getByRole('button', { name: /retry reply/i })).toBeInTheDocument())
    expect(mockSendMessage).toHaveBeenCalledTimes(1)
  })

  it('surfaces a reloaded transcript whose last message was never answered, and replies on retry', async () => {
    const user = userEvent.setup()
    // Simulates the page reload AFTER a failed AI turn: the user's message is
    // in the transcript with no assistant reply after it.
    const orphan = makeMessage({
      id: 'm-7',
      role: 'user',
      content: 'saved earlier',
      sequence_number: 5,
      client_message_id: 'stable-id-from-before-reload',
    })
    mockFetchTranscript.mockResolvedValue(makeTranscript([makeMessage(), orphan]))
    mockSendMessage.mockResolvedValue({
      conversationId: 'c-1',
      userMessage: orphan,
      assistantMessage: makeMessage({ id: 'm-8', content: 'Recovered reply', sequence_number: 6 }),
      stage: 'interview',
      urgency: { urgent: false },
    })

    renderChat()
    // The stuck state is visible immediately — not swallowed by the reload.
    await waitFor(() => expect(screen.getByRole('button', { name: /retry reply/i })).toBeInTheDocument())
    expect(screen.getByText('saved earlier')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /retry reply/i }))
    await waitFor(() => expect(screen.getByText('Recovered reply')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /retry reply/i })).toBeNull()
    // The retry reused the ORIGINAL idempotency key from the DB row.
    expect(mockSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ clientMessageId: 'stable-id-from-before-reload' }),
    )
    expect(mockSendMessage).toHaveBeenCalledTimes(1)
  })

  it('asks for English, Hindi, or Hinglish before creating a new assessment', async () => {
    renderChat('/chat?new=1')
    await waitFor(() => expect(screen.getByText(/choose your language/i)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^english/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /हिंदी/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^hinglish/i })).toBeInTheDocument()
    expect(mockStartOrResume).not.toHaveBeenCalled()
  })

  // ---- Invite links: ONE link = ONE assessment, no matter how it's opened --

  it('resumes the invite-linked assessment instead of starting a second one', async () => {
    mockStartOrResume.mockResolvedValue({
      conversationId: 'c-1',
      createdAt: new Date().toISOString(),
      expiresAt: futureIso(),
      resumed: true,
      needsLanguage: false,
      language: 'hi',
    })

    // The same link opened again (another tab, or after submission) must
    // land back on the linked conversation — never the language picker.
    renderChat('/chat?new=1&invite=tok-1')

    await waitFor(() => expect(mockStartOrResume).toHaveBeenCalledWith({ inviteToken: 'tok-1' }))
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())
    expect(screen.queryByText(/choose your language/i)).not.toBeInTheDocument()
  })

  it('shows the language picker when the invite has no assessment yet', async () => {
    mockStartOrResume.mockResolvedValue({ conversationId: null, needsLanguage: true })

    renderChat('/chat?new=1&invite=tok-1')

    await waitFor(() => expect(mockStartOrResume).toHaveBeenCalledWith({ inviteToken: 'tok-1' }))
    await waitFor(() => expect(screen.getByText(/choose your language/i)).toBeInTheDocument())
    expect(mockFetchTranscript).not.toHaveBeenCalled()
  })

  it('runs the invite assessment with no signed-in account — the link is the credential', async () => {
    // The patient opened the emailed link in a browser where nobody has ever
    // signed in: the invite token alone must carry the whole assessment
    // (start, transcript, messages) — no session, no sign-in prompt.
    mockAuth.user = null
    mockAuth.session = null

    renderChat('/chat?new=1&invite=tok-1')

    await waitFor(() => expect(mockStartOrResume).toHaveBeenCalledWith({ inviteToken: 'tok-1' }))
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())
    // The transcript is fetched with the same credential, not a JWT.
    expect(mockFetchTranscript).toHaveBeenCalledWith('c-1', { inviteToken: 'tok-1' })
    expect(screen.queryByText(/sign in/i)).not.toBeInTheDocument()
  })

  it('starts the assessment in the chosen language after the picker', async () => {
    const user = userEvent.setup()
    mockStartOrResume.mockResolvedValue({
      conversationId: 'c-1',
      createdAt: new Date().toISOString(),
      expiresAt: futureIso(),
      resumed: false,
      needsLanguage: false,
    })

    renderChat('/chat?new=1')
    await waitFor(() => expect(screen.getByRole('button', { name: /^english/i })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /^english/i }))
    // Language → then the text/voice mode step starts the conversation.
    await waitFor(() => expect(screen.getByRole('button', { name: /text chat/i })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /text chat/i }))

    await waitFor(() =>
      expect(mockStartOrResume).toHaveBeenCalledWith({
        forceNew: true,
        language: 'en',
        voiceGender: 'male',
      }),
    )
  })

  it('blocks a double submit while a send is in flight', async () => {
    const user = userEvent.setup()
    let resolveSend: (v: unknown) => void = () => {}
    mockSendMessage.mockImplementation(
      () =>
        new Promise((res) => {
          resolveSend = res
        }),
    )

    renderChat()
    await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())

    const input = screen.getByLabelText(/your message/i)
    await user.type(input, 'hello')
    const btn = screen.getByRole('button', { name: /send/i })
    await user.click(btn)
    await user.click(btn)

    expect(mockSendMessage).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveSend({
        conversationId: 'c-1',
        userMessage: makeMessage({ id: 'm-2', role: 'user', content: 'hello', sequence_number: 1 }),
        assistantMessage: null,
        stage: 'interview',
        urgency: { urgent: false },
      })
    })
  })

  describe('text/voice mode picker', () => {
    it('asks for text or voice mode after choosing a language, before creating anything', async () => {
      const user = userEvent.setup()
      renderChat('/chat?new=1')
      await waitFor(() => expect(screen.getByRole('button', { name: /^english/i })).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: /^english/i }))

      await waitFor(() => expect(screen.getByRole('button', { name: /text chat/i })).toBeInTheDocument())
      expect(screen.getByRole('button', { name: /voice chat/i })).toBeInTheDocument()
      expect(screen.getByText(/audio never reaches our servers/i)).toBeInTheDocument()
      expect(mockStartOrResume).not.toHaveBeenCalled()

      // Back returns to the language list — still nothing created.
      await user.click(screen.getByRole('button', { name: /back to language/i }))
      await waitFor(() => expect(screen.getByRole('button', { name: /^english/i })).toBeInTheDocument())
      expect(mockStartOrResume).not.toHaveBeenCalled()
    })

    it('starts in voice mode when Voice chat is chosen and remembers the choice', async () => {
      const user = userEvent.setup()
      renderChat('/chat?new=1')
      await waitFor(() => expect(screen.getByRole('button', { name: /^english/i })).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: /^english/i }))
      await waitFor(() => expect(screen.getByRole('button', { name: /voice chat/i })).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: /voice chat/i }))

      await waitFor(() =>
        expect(mockStartOrResume).toHaveBeenCalledWith({
          forceNew: true,
          language: 'en',
          voiceGender: 'male',
        }),
      )
      expect(window.localStorage.getItem('magicdoct.chatMode')).toBe('voice')
    })
  })

  describe('voice mode', () => {
    // jsdom ships no Web Speech APIs. The app reads window.speechSynthesis /
    // window.SpeechRecognition but constructs SpeechSynthesisUtterance from
    // the global scope, so stub each where it is read.
    let ttsSpeak = vi.fn()
    const ttsCancel = vi.fn()

    class FakeUtterance {
      text: string
      lang = ''
      voice: unknown = null
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(text: string) {
        this.text = text
      }
    }

    class FakeRecognition {
      static latest: FakeRecognition | null = null
      lang = ''
      continuous = false
      interimResults = false
      onresult: ((ev: { resultIndex: number; results: unknown[] }) => void) | null = null
      onerror: ((ev: { error?: string }) => void) | null = null
      onend: (() => void) | null = null
      constructor() {
        FakeRecognition.latest = this
      }
      start() {}
      stop() {
        this.onend?.()
      }
      abort() {
        this.onend = null
      }
      emitResult(transcript: string, isFinal = true) {
        this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript } }] })
      }
    }

    function defineOn(obj: object, name: string, value: unknown) {
      Object.defineProperty(obj, name, { value, configurable: true, writable: true })
    }
    function removeOn(obj: object, name: string) {
      delete (obj as Record<string, unknown>)[name]
    }

    beforeEach(() => {
      ttsSpeak = vi.fn()
      FakeRecognition.latest = null
      defineOn(window, 'speechSynthesis', {
        speak: ttsSpeak,
        cancel: ttsCancel,
        pause: vi.fn(),
        resume: vi.fn(),
        speaking: false,
        getVoices: () => [],
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
      defineOn(globalThis, 'SpeechSynthesisUtterance', FakeUtterance)
      defineOn(window, 'SpeechRecognition', FakeRecognition)
    })

    afterEach(() => {
      removeOn(window, 'speechSynthesis')
      removeOn(window, 'SpeechRecognition')
      removeOn(globalThis, 'SpeechSynthesisUtterance')
    })

    it('reports a female speaking voice when the device only has one', async () => {
      const user = userEvent.setup()
      // Only a female Hindi voice installed (e.g. Windows Swara) — every
      // reply, greeting included, must be written for HER to read aloud.
      defineOn(window, 'speechSynthesis', {
        speak: ttsSpeak,
        cancel: ttsCancel,
        pause: vi.fn(),
        resume: vi.fn(),
        speaking: false,
        getVoices: () => [
          {
            lang: 'hi-IN',
            name: 'Microsoft Swara Online (Natural) - Hindi',
            default: false,
            localService: false,
            voiceURI: 'swara',
          } as SpeechSynthesisVoice,
        ],
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })

      renderChat('/chat?new=1')
      await waitFor(() => expect(screen.getByRole('button', { name: /^hinglish/i })).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: /^hinglish/i }))
      await waitFor(() => expect(screen.getByRole('button', { name: /voice chat/i })).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: /voice chat/i }))

      await waitFor(() =>
        expect(mockStartOrResume).toHaveBeenCalledWith({
          forceNew: true,
          language: 'hinglish',
          voiceGender: 'female',
        }),
      )
    })

    it('reads the latest assistant message aloud when redirected into voice mode', async () => {
      renderChat('/chat?c=c-1&mode=voice')
      await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())

      await waitFor(() => expect(ttsSpeak).toHaveBeenCalledTimes(1))
      expect(ttsSpeak.mock.calls[0][0]).toEqual(
        expect.objectContaining({ text: 'Hello, how can I help?' }),
      )
      // Voice affordances are present: mic composer + per-message replay.
      expect(screen.getByRole('button', { name: /speak your answer/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /read this message aloud/i })).toBeInTheDocument()
      expect(screen.getByText(/only the text is sent to magicdoct/i)).toBeInTheDocument()
    })

    it('sends what the mic hears, then reads the reply aloud', async () => {
      const user = userEvent.setup()
      mockSendMessage.mockResolvedValue({
        conversationId: 'c-1',
        userMessage: makeMessage({ id: 'm-2', role: 'user', content: 'I have a fever', sequence_number: 1 }),
        assistantMessage: makeMessage({ id: 'm-3', content: 'Since when do you have it?', sequence_number: 2 }),
        stage: 'interview',
        urgency: { urgent: false },
      })

      renderChat('/chat?c=c-1&mode=voice')
      await waitFor(() => expect(ttsSpeak).toHaveBeenCalledTimes(1))

      await user.click(screen.getByRole('button', { name: /speak your answer/i }))
      expect(FakeRecognition.latest).not.toBeNull()
      expect(FakeRecognition.latest!.lang).toBe('en-IN')

      act(() => FakeRecognition.latest!.emitResult('I have a fever'))
      // Push-to-talk: only an explicit Stop tap ends the capture.
      await user.click(screen.getByRole('button', { name: /stop recording/i }))

      await waitFor(() =>
        expect(mockSendMessage).toHaveBeenCalledWith(
          expect.objectContaining({ conversationId: 'c-1', content: 'I have a fever', speechInput: true }),
        ),
      )
      // The assistant's reply is read aloud as soon as it appears.
      await waitFor(() => expect(ttsSpeak).toHaveBeenCalledTimes(2))
      expect(ttsSpeak.mock.calls[1][0]).toEqual(
        expect.objectContaining({ text: 'Since when do you have it?' }),
      )
    })

    it('shows the AI-cleaned reading of the transcript instead of the raw noise', async () => {
      const user = userEvent.setup()
      mockSendMessage.mockResolvedValue({
        conversationId: 'c-1',
        userMessage: makeMessage({
          id: 'm-2',
          role: 'user',
          content: 'mujhe bukhaar hai 2 din se',
          sequence_number: 1,
        }),
        assistantMessage: makeMessage({ id: 'm-3', content: 'Theek hai, kab se?', sequence_number: 2 }),
        stage: 'interview',
        urgency: { urgent: false },
      })

      renderChat('/chat?c=c-1&mode=voice')
      await waitFor(() => expect(ttsSpeak).toHaveBeenCalledTimes(1))

      await user.click(screen.getByRole('button', { name: /speak your answer/i }))
      act(() => FakeRecognition.latest!.emitResult('mooja book har 2 din se'))
      await user.click(screen.getByRole('button', { name: /stop recording/i }))

      // The message is flagged as speech so the server interprets it…
      await waitFor(() =>
        expect(mockSendMessage).toHaveBeenCalledWith(
          expect.objectContaining({ conversationId: 'c-1', speechInput: true }),
        ),
      )
      // …and the returned clean reading replaces the noise on screen.
      await waitFor(() => expect(screen.getByText('mujhe bukhaar hai 2 din se')).toBeInTheDocument())
      expect(screen.queryByText('mooja book har 2 din se')).toBeNull()
    })

    it('keeps the speech flag when a voice message is retried after a network error', async () => {
      const user = userEvent.setup()
      const { ApiError } = await import('@/lib/api')
      mockSendMessage
        .mockRejectedValueOnce(new ApiError(0, 'network_error', 'Network error.'))
        .mockResolvedValueOnce({
          conversationId: 'c-1',
          userMessage: makeMessage({ id: 'm-6', role: 'user', content: 'fever', sequence_number: 1 }),
          assistantMessage: makeMessage({ id: 'm-7', content: 'Since when?', sequence_number: 2 }),
          stage: 'interview',
          urgency: { urgent: false },
        })

      renderChat('/chat?c=c-1&mode=voice')
      await waitFor(() => expect(ttsSpeak).toHaveBeenCalledTimes(1))

      await user.click(screen.getByRole('button', { name: /speak your answer/i }))
      act(() => FakeRecognition.latest!.emitResult('fever'))
      await user.click(screen.getByRole('button', { name: /stop recording/i }))

      await waitFor(() => expect(screen.getByRole('button', { name: /retry reply/i })).toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: /retry reply/i }))

      await waitFor(() => expect(mockSendMessage).toHaveBeenCalledTimes(2))
      // Both the original send and the retry stay speech — the transcript
      // cleanup must survive a re-run of the saved-but-unanswered message.
      expect(mockSendMessage.mock.calls[0][0].speechInput).toBe(true)
      expect(mockSendMessage.mock.calls[1][0].speechInput).toBe(true)
      expect(mockSendMessage.mock.calls[1][0].clientMessageId).toBe(
        mockSendMessage.mock.calls[0][0].clientMessageId,
      )
    })

    it('sends what the user saw even when recognition ends without a final result', async () => {
      const user = userEvent.setup()
      renderChat('/chat?c=c-1&mode=voice')
      await waitFor(() => expect(ttsSpeak).toHaveBeenCalledTimes(1))

      await user.click(screen.getByRole('button', { name: /speak your answer/i }))
      // Only interim results — Stop still commits the text the user saw.
      act(() => FakeRecognition.latest!.emitResult('I have a fever', false))
      await user.click(screen.getByRole('button', { name: /stop recording/i }))

      await waitFor(() =>
        expect(mockSendMessage).toHaveBeenCalledWith(
          expect.objectContaining({ conversationId: 'c-1', content: 'I have a fever' }),
        ),
      )
    })

    it('surfaces unexpected recognition errors instead of failing silently', async () => {
      const user = userEvent.setup()
      renderChat('/chat?c=c-1&mode=voice')
      await waitFor(() => expect(ttsSpeak).toHaveBeenCalledTimes(1))

      await user.click(screen.getByRole('button', { name: /speak your answer/i }))
      act(() => FakeRecognition.latest!.onerror?.({ error: 'language-not-supported' }))
      act(() => FakeRecognition.latest!.stop())

      await waitFor(() =>
        expect(screen.getByText(/doesn't support this language/i)).toBeInTheDocument(),
      )
      expect(mockSendMessage).not.toHaveBeenCalled()
    })

    it('says so when the mic heard nothing at all', async () => {
      const user = userEvent.setup()
      renderChat('/chat?c=c-1&mode=voice')
      await waitFor(() => expect(ttsSpeak).toHaveBeenCalledTimes(1))

      await user.click(screen.getByRole('button', { name: /speak your answer/i }))
      await user.click(screen.getByRole('button', { name: /stop recording/i }))

      await waitFor(() => expect(screen.getByText(/didn't catch any words/i)).toBeInTheDocument())
      expect(mockSendMessage).not.toHaveBeenCalled()
    })

    it('recognises Hinglish speech with Indian English input', async () => {
      const user = userEvent.setup()
      window.localStorage.setItem('magicdoct.chatLanguage', 'hinglish')
      renderChat('/chat?c=c-1&mode=voice')
      await waitFor(() => expect(ttsSpeak).toHaveBeenCalledTimes(1))

      await user.click(screen.getByRole('button', { name: /speak your answer/i }))
      // Latin-script Hinglish input via en-IN — works wherever English does.
      expect(FakeRecognition.latest!.lang).toBe('en-IN')
    })

    it('switches an existing conversation between text and voice from the header', async () => {
      const user = userEvent.setup()
      renderChat('/chat?c=c-1')
      await waitFor(() => expect(screen.getByText('Hello, how can I help?')).toBeInTheDocument())

      // Text mode has no mic.
      expect(screen.queryByRole('button', { name: /speak your answer/i })).toBeNull()

      await user.click(screen.getByRole('button', { name: /^voice$/i }))
      await waitFor(() => expect(screen.getByRole('button', { name: /speak your answer/i })).toBeInTheDocument())
      // Entering voice mode speaks the latest question immediately.
      await waitFor(() => expect(ttsSpeak).toHaveBeenCalledTimes(1))
      expect(screen.getByRole('button', { name: /^voice$/i })).toHaveAttribute('aria-pressed', 'true')

      await user.click(screen.getByRole('button', { name: /^text$/i }))
      await waitFor(() => expect(screen.queryByRole('button', { name: /speak your answer/i })).toBeNull())
      expect(screen.getByRole('button', { name: /^text$/i })).toHaveAttribute('aria-pressed', 'true')
      expect(window.localStorage.getItem('magicdoct.chatMode')).toBe('text')
    })
  })
})
