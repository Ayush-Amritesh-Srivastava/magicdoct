import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Bot, FileText, ImagePlus, MessageSquare, Mic, RefreshCw, SendHorizonal, ShieldAlert, Square, TimerReset, TriangleAlert, User, Volume2, X } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import {
  fetchTranscript,
  sendMessage,
  startOrResumeConversation,
  uploadAttachment,
  signAttachment,
  type Attachment,
  type InterviewLanguage,
  type MessageSent,
  type Stage,
  type Urgency,
} from '@/features/chat/chatApi'
import { isTransientApiError } from '@/lib/api'
import { prepareAttachmentFile } from '@/features/chat/attachments'
import { generateReport } from '@/features/report/reportApi'
import { useSpeechRecognition, useSpeechSynthesis } from '@/features/voice/useSpeech'
import {
  deviceVoiceGender,
  isSttSupported,
  isTtsSupported,
  loadStoredLanguage,
  loadStoredMode,
  pickVoice,
  sttLangFor,
  storeLanguage,
  storeMode,
  ttsLangsFor,
  type ChatMode,
} from '@/features/voice/speech'
import type { Message } from '@/lib/database.types'
import { formatRemaining, isExpired } from '@/lib/expiry'
import { getErrorMessage, isNetworkError } from '@/lib/errors'
import { routes } from '@/lib/routes'
import { isPatientAssessment } from '@/lib/patientAssessment'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

/** Matches the backend's MAX_CONTENT_LEN / validateBody limit. */
const MAX_CHARS = 4000

/**
 * Silent client-side retries for transient server failures (5xx/429). The
 * message carries a stable idempotency key, so these can never duplicate it.
 */
const TRANSIENT_RETRY_DELAYS_MS = [900, 2500]

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const LANGUAGE_OPTIONS: {
  id: InterviewLanguage
  title: string
  subtitle: string
  scriptBadge?: string
  mixed?: boolean
}[] = [
  {
    id: 'en',
    title: 'English',
    subtitle: 'The interview continues in English only',
    scriptBadge: 'English',
  },
  {
    id: 'hi',
    title: 'हिंदी',
    subtitle: 'पूरी बातचीत केवल हिंदी हस्त / लिपि में रहेगी',
    scriptBadge: 'हिंदी फ़ॉन्ट / हस्त',
  },
  {
    id: 'hinglish',
    title: 'Hinglish',
    subtitle: 'Hindi + English मिक्स फ़ॉन्ट में बातचीत',
    scriptBadge: 'Mix Font',
    mixed: true,
  },
]

/** Stable per-message idempotency key (8-64 chars, per sendMessageSchema). */
function newClientMessageId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `m-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'pick_language' }
  | { kind: 'error'; message: string }
  | { kind: 'expired' }

export default function ChatPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedId = searchParams.get('c')
  const wantsNew = searchParams.get('new') === '1'
  // Invite token from the emailed link (present only when the patient came
  // from /invite/:token). Sent once at creation so the server can link the
  // conversation to its appointment (retention: visit + 6h).
  const inviteToken = searchParams.get('invite') ?? undefined
  // A patient (invite-started) assessment never offers a route into the
  // organisation's dashboard — the patient has no business there.
  const isPatient = isPatientAssessment(searchParams)

  const [loadState, setLoadState] = useState<LoadState>({ kind: 'loading' })
  const [messages, setMessages] = useState<Message[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [expiresAt, setExpiresAt] = useState<string | null>(null)
  const [stage, setStage] = useState<Stage>('interview')
  const [urgency, setUrgency] = useState<Urgency | null>(null)

  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  // Language picker flow: language first, then text/voice mode, then the API.
  const [pendingLanguage, setPendingLanguage] = useState<InterviewLanguage | null>(null)
  const [startingMode, setStartingMode] = useState<ChatMode | null>(null)
  // Chat mode: URL (?mode=voice) wins, then the last stored choice, then text.
  const [mode, setMode] = useState<ChatMode>(() => {
    const urlMode = searchParams.get('mode')
    if (urlMode === 'voice' || urlMode === 'text') return urlMode
    return loadStoredMode() ?? 'text'
  })
  const [language, setLanguage] = useState<InterviewLanguage>(() => loadStoredLanguage() ?? 'en')
  const [preparingReport, setPreparingReport] = useState(false)
  // Id of a user message that WAS saved server-side but has no AI reply yet
  // (the AI call failed after persistence). Surfaced honestly so the user
  // doesn't retype the same text and create a duplicate row.
  const [awaitingReplyId, setAwaitingReplyId] = useState<string | null>(null)

  // ---- Attachments (photos + test reports) --------------------------------
  const [attachments, setAttachments] = useState<Attachment[]>([])
  // Files picked but not yet sent: uploaded on selection, linked on send.
  interface PendingAttachment {
    key: string
    name: string
    kind: 'photo' | 'report'
    /** Local object URL for image preview. */
    previewUrl: string | null
    /** Set once the server accepted the upload. */
    attachmentId: string | null
    error: string | null
  }
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)

  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  // Guards against double-submit; also the idempotency key for a retry.
  const inFlightIdRef = useRef<string | null>(null)
  // Client ids sent from the microphone — retried sends must keep the
  // speechInput flag so a re-run still cleans up the transcript.
  const speechIdsRef = useRef<Set<string>>(new Set())

  const applyTranscript = useCallback(
    (transcript: Awaited<ReturnType<typeof fetchTranscript>>) => {
      setMessages(transcript.messages)
      setConversationId(transcript.conversationId)
      setExpiresAt(transcript.expiresAt)
      setStage(transcript.stage)
      const atts = (transcript.assessmentState as { attachments?: Attachment[] } | null)?.attachments
      setAttachments(Array.isArray(atts) ? atts : [])
      // A transcript whose LAST message is the user's means a previous AI
      // turn failed after saving it (page reload lost the in-memory state).
      // Surface the retry affordance instead of silently swallowing it.
      const last = transcript.messages[transcript.messages.length - 1]
      setAwaitingReplyId(last && last.role === 'user' ? last.id : null)
      setLoadState({ kind: 'ready' })
    },
    [],
  )

  const load = useCallback(async () => {
    // Invite links run without an account (the token is the credential);
    // anything else needs the signed-in user.
    if (!user && !inviteToken) return
    setLoadState({ kind: 'loading' })
    setSendError(null)
    try {
      // Explicit "new assessment" never reuses a completed one — EXCEPT
      // through an invite link, where the server decides: one link is one
      // assessment, so a link with an already-linked conversation resumes
      // it (even after submission) instead of starting a second one.
      if (wantsNew && !requestedId) {
        if (!inviteToken) {
          setLoadState({ kind: 'pick_language' })
          setPendingLanguage(null)
          return
        }
        const meta = await startOrResumeConversation({ inviteToken })
        if (meta.conversationId) {
          if (meta.language) setLanguage(meta.language)
          const transcript = await fetchTranscript(meta.conversationId, { inviteToken })
          applyTranscript(transcript)
          return
        }
        setLoadState({ kind: 'pick_language' })
        setPendingLanguage(null)
        return
      }

      if (requestedId) {
        // Invite mode carries the token; a session call stays a plain fetch.
        const transcript = inviteToken
          ? await fetchTranscript(requestedId, { inviteToken })
          : await fetchTranscript(requestedId)
        applyTranscript(transcript)
        return
      }

      const meta = inviteToken
        ? await startOrResumeConversation({ inviteToken })
        : await startOrResumeConversation()
      if (meta.needsLanguage || !meta.conversationId) {
        setLoadState({ kind: 'pick_language' })
        setPendingLanguage(null)
        return
      }
      if (meta.language) setLanguage(meta.language)
      const transcript = inviteToken
        ? await fetchTranscript(meta.conversationId, { inviteToken })
        : await fetchTranscript(meta.conversationId)
      applyTranscript(transcript)
    } catch (e) {
      const status = (e as { status?: number })?.status
      if (status === 410 || status === 404) {
        setLoadState({ kind: 'expired' })
        return
      }
      setLoadState({ kind: 'error', message: getErrorMessage(e) })
    }
  }, [user, requestedId, wantsNew, inviteToken, applyTranscript])

  useEffect(() => {
    void load()
  }, [load])

  // Keep the newest message in view.
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, sending, preparingReport])

  // ---- Voice mode ----------------------------------------------------------
  const { speak, cancel: cancelSpeech } = useSpeechSynthesis()
  const lastSpokenIdRef = useRef<string | null>(null)

  // Installed TTS voices (populated asynchronously by the browser) — used to
  // tell when the device simply has no voice for the interview language.
  const [installedVoices, setInstalledVoices] = useState<SpeechSynthesisVoice[]>(() =>
    isTtsSupported() ? window.speechSynthesis.getVoices() : [],
  )
  useEffect(() => {
    if (!isTtsSupported()) return
    const synth = window.speechSynthesis
    const onVoices = () => setInstalledVoices(synth.getVoices())
    synth.addEventListener('voiceschanged', onVoices)
    return () => synth.removeEventListener('voiceschanged', onVoices)
  }, [])
  // Derived during render so a language change reflects immediately.
  const ttsVoiceReady = pickVoice(installedVoices, ttsLangsFor(language)) !== null

  // Recognition finished an utterance: show it, then send it like typed text.
  function onFinalTranscript(text: string) {
    const merged = [draft.trim(), text.trim()].filter(Boolean).join(' ')
    setDraft(merged)
    if (!merged) return
    void onSend(merged, { speech: true })
  }

  const stt = useSpeechRecognition({ lang: sttLangFor(language), onFinal: onFinalTranscript })
  // Stable-named pieces for the speak effect's dependency list.
  const { listening: sttListening, cancel: cancelListening } = stt
  // Seconds shown on the listening indicator while a capture is open.
  const [listenSeconds, setListenSeconds] = useState(0)
  useEffect(() => {
    if (!sttListening) return
    const startedAt = Date.now()
    const id = window.setInterval(() => setListenSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000)
    return () => {
      window.clearInterval(id)
      setListenSeconds(0)
    }
  }, [sttListening])

  // Read each new assistant reply aloud — and the latest one when entering
  // voice mode — so a redirected/resumed voice session starts by speaking.
  // User messages are never spoken.
  useEffect(() => {
    if (mode !== 'voice') {
      lastSpokenIdRef.current = null
      return
    }
    const last = [...messages].reverse().find((m) => m.role === 'assistant')
    if (!last || last.id === lastSpokenIdRef.current) return
    lastSpokenIdRef.current = last.id
    // Never read aloud into an open mic. Push-to-talk means the mic only
    // opens on an explicit Speak tap (which cancels speech first), so this
    // only covers a reply landing mid-capture — discarding it beats
    // recording the assistant's own voice as an "answer".
    if (sttListening) cancelListening()
    speak(last.content, ttsLangsFor(language))
  }, [mode, messages, language, speak, sttListening, cancelListening])

  function switchMode(next: ChatMode) {
    if (next === mode) return
    setMode(next)
    storeMode(next)
    if (next === 'text') {
      stt.cancel() // end any open capture (and never commit it mid-switch)
      cancelSpeech()
    }
    const params = new URLSearchParams(searchParams)
    params.set('mode', next)
    if (conversationId) params.set('c', conversationId)
    setSearchParams(params, { replace: true })
  }

  function onMicToggle() {
    if (!stt.listening) cancelSpeech() // never read aloud into an open mic
    stt.toggle()
  }

  async function startWithMode(chatMode: ChatMode) {
    const chosenLanguage = pendingLanguage
    if (!chosenLanguage || startingMode) return
    setStartingMode(chatMode)
    setSendError(null)
    try {
      const meta = await startOrResumeConversation({
        forceNew: true,
        language: chosenLanguage,
        // The greeting and every reply must match the voice that reads them.
        voiceGender: deviceVoiceGender(chosenLanguage),
        ...(inviteToken ? { inviteToken } : {}),
      })
      if (!meta.conversationId) throw new Error('Could not start the assessment.')
      setLanguage(chosenLanguage)
      storeLanguage(chosenLanguage)
      setMode(chatMode)
      storeMode(chatMode)
      // Keep the invite token in the URL: it is the credential for every
      // later call in this assessment (messages, attachments, report), and
      // it doubles as the chrome-free patient marker. `as=patient` stays too
      // so the marker survives even if the token query were rewritten.
      setSearchParams(
        {
          c: meta.conversationId,
          mode: chatMode,
          ...(inviteToken ? { invite: inviteToken, as: 'patient' } : {}),
        },
        { replace: true },
      )
    } catch (e) {
      setLoadState({ kind: 'error', message: getErrorMessage(e) })
    } finally {
      setStartingMode(null)
    }
  }

  /** Navigate to the report, carrying the patient/invite markers along. */
  function reportTarget(id: string): string {
    const params = new URLSearchParams()
    if (searchParams.get('as') === 'patient' || inviteToken) params.set('as', 'patient')
    // The invite token is the report page's credential when nobody signed in.
    if (inviteToken) params.set('invite', inviteToken)
    const query = params.toString()
    return query ? `${routes.report(id)}?${query}` : routes.report(id)
  }

  async function finalizeReport(id: string) {
    setPreparingReport(true)
    try {
      if (inviteToken) await generateReport(id, { inviteToken })
      else await generateReport(id)
      navigate(reportTarget(id))
    } catch {
      setPreparingReport(false)
    }
  }

  // ---- Attachment upload --------------------------------------------------
  /**
   * Shared entry point for files from EITHER source: the paperclip picker
   * and a direct clipboard paste (Ctrl/Cmd+V of a screenshot or copied
   * image). Both upload eagerly so the chip can show Ready before send.
   */
  async function addFiles(files: File[]) {
    if (!files.length || !conversationId) return

    for (const file of files) {
      const key = `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
      const entry: PendingAttachment = {
        key,
        name: file.name,
        kind: isPdf ? 'report' : 'photo',
        previewUrl: !isPdf && file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
        attachmentId: null,
        error: null,
      }
      setPendingFiles((prev) => [...prev, entry])

      try {
        const prepared = await prepareAttachmentFile(file)
        const result = await uploadAttachment({
          conversationId,
          kind: prepared.kind,
          name: prepared.name,
          data: prepared.data,
          ...(inviteToken ? { inviteToken } : {}),
        })
        setAttachments((prev) => [...prev, result.attachment])
        setPendingFiles((prev) =>
          prev.map((p) => (p.key === key ? { ...p, attachmentId: result.attachment.id } : p)),
        )
      } catch (err) {
        const tooLarge = err instanceof Error && err.message === 'PDF_TOO_LARGE'
        setPendingFiles((prev) =>
          prev.map((p) =>
            p.key === key
              ? {
                  ...p,
                  error: tooLarge
                    ? 'PDF is too large (max 3 MB).'
                    : getErrorMessage(err),
                }
              : p,
          ),
        )
      }
    }
  }

  function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = '' // allow re-picking the same file
    void addFiles(files)
  }

  /**
   * Paste an image straight from the clipboard (screenshots, copied files):
   * every image/* item on the clipboard becomes a pending attachment, so the
   * composer works with no file dialog at all. Non-image pastes (normal
   * text) are left to the browser's default text handling.
   */
  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items ?? [])
    const images = items
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null)
    if (!images.length) return
    e.preventDefault()
    void addFiles(images)
  }

  function removePending(key: string) {
    setPendingFiles((prev) => {
      const gone = prev.find((p) => p.key === key)
      if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl)
      return prev.filter((p) => p.key !== key)
    })
  }

  async function onSend(overrideText?: string, opts?: { speech?: boolean }) {
    // If the last user message is awaiting a reply, retry THAT message with the
    // same clientMessageId (the server dedupes the row and re-runs the AI).
    const pending = awaitingReplyId ? messages.find((m) => m.id === awaitingReplyId) : undefined
    // Attachments that finished uploading are linked to this message.
    const attachedIds = pendingFiles
      .filter((p) => p.attachmentId && !p.error)
      .map((p) => p.attachmentId as string)
    let text = pending ? pending.content : (overrideText ?? draft).trim()
    // Attachment-only send: fill a minimal note in the interview language.
    if (!text && !pending && attachedIds.length) {
      text =
        language === 'hi'
          ? 'मैंने एक फ़ोटो या रिपोर्ट संलग्न की है।'
          : language === 'hinglish'
            ? 'Maine ek photo ya report attach ki hai.'
            : 'I have attached a photo or report.'
    }
    if (!text || sending || !conversationId) return
    if (isExpired(expiresAt ?? '')) {
      setSendError('This assessment has expired. Please start a new one.')
      return
    }

    // Reuse the in-flight id, or the pending message's id, so the server
    // dedupes instead of creating a duplicate row.
    const clientId = inFlightIdRef.current ?? pending?.client_message_id ?? newClientMessageId()
    // Voice sends stay voice across retries (the id is remembered), so a
    // re-run of a saved-but-unanswered message still cleans up its transcript.
    const speechInput = opts?.speech ?? speechIdsRef.current.has(clientId)
    inFlightIdRef.current = clientId
    if (speechInput) speechIdsRef.current.add(clientId)
    else speechIdsRef.current.delete(clientId)

    setSending(true)
    setSendError(null)

    // Optimistic append; reconciled against the server's ids on success.
    const optimistic: Message = {
      id: pending ? pending.id : `pending-${clientId}`,
      conversation_id: conversationId,
      user_id: user?.id ?? '',
      role: 'user',
      content: text,
      sequence_number: pending ? pending.sequence_number : messages.length,
      client_message_id: clientId,
      created_at: new Date().toISOString(),
      expires_at: expiresAt ?? new Date().toISOString(),
    }
    setMessages((prev) => {
      const withoutPending = pending ? prev.filter((m) => m.id !== pending.id) : prev
      return [...withoutPending, optimistic]
    })
    setDraft('')

    try {
      // Transient server failures (AI upstream hiccups, 429s) are retried
      // silently with the SAME clientMessageId — the server dedupes the saved
      // row and re-runs only the AI turn, so nothing can duplicate.
      let result: MessageSent | undefined
      let lastTransient: unknown
      for (let attempt = 0; attempt <= TRANSIENT_RETRY_DELAYS_MS.length; attempt++) {
        if (attempt > 0) await sleep(TRANSIENT_RETRY_DELAYS_MS[attempt - 1])
        try {
          result = await sendMessage({
            conversationId,
            content: text,
            clientMessageId: clientId,
            ...(speechInput ? { speechInput: true } : {}),
            ...(attachedIds.length ? { attachmentIds: attachedIds } : {}),
            ...(inviteToken ? { inviteToken } : {}),
          })
          break
        } catch (e) {
          if (!isTransientApiError(e)) throw e // validation/daily-limit/network → straight to the banner
          lastTransient = e
        }
      }
      if (!result) throw lastTransient // retries exhausted — explain honestly
      inFlightIdRef.current = null
      speechIdsRef.current.delete(clientId)
      // The server linked these attachments to THIS message — stamp the id
      // locally so its thumbnail appears right away (the join below only
      // matches attachments whose clientMessageId is set and equal).
      setAttachments((prev) =>
        prev.map((a) =>
          a.clientMessageId === null && attachedIds.includes(a.id) ? { ...a, clientMessageId: clientId } : a,
        ),
      )
      // These files are now sent — drop them from the pending tray.
      setPendingFiles((prev) => {
        prev
          .filter((p): p is PendingAttachment & { previewUrl: string } => p.previewUrl !== null)
          .forEach((p) => URL.revokeObjectURL(p.previewUrl))
        return prev.filter((p) => !p.attachmentId || p.error)
      })
      setMessages((prev) => {
        const withoutOptimistic = prev.filter((m) => m.id !== optimistic.id)
        const next = [...withoutOptimistic, result.userMessage]
        if (result.assistantMessage) next.push(result.assistantMessage)
        return next
      })
      if (result.stage) setStage(result.stage)
      setUrgency(result.urgency ?? null)
      // assistantMessage === null means the message was saved but the AI has
      // not replied yet (e.g. a deduplicated retry). Keep it visible as pending.
      setAwaitingReplyId(result.assistantMessage ? null : result.userMessage.id)

      if (result.stage === 'report_ready') {
        const target = reportTarget(conversationId)
        if (result.reportReady) {
          navigate(target)
        } else {
          await finalizeReport(conversationId)
        }
      }
    } catch (e) {
      // The server saves the user message BEFORE calling the AI, so on an AI
      // failure the text is usually already persisted. Discarding it here would
      // make the user retype it and create a duplicate row (observed in live
      // testing). Keep the message visible and reuse the SAME clientMessageId
      // on retry, so the server dedupes — nothing is lost or duplicated.
      setMessages((prev) => {
        const withoutOptimistic = prev.filter((m) => m.id !== optimistic.id)
        return [...withoutOptimistic, optimistic]
      })
      setAwaitingReplyId(optimistic.id)
      setDraft('')
      setSendError(
        isNetworkError(e)
          ? 'Could not reach the server. Your message is kept below — retry to get a reply (it will not be sent twice).'
          : `Your message is kept below, but the assistant could not reply yet. ${getErrorMessage(e)}`,
      )
    } finally {
      setSending(false)
      textareaRef.current?.focus()
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void onSend()
    }
  }

  // ---- Loading ----
  if (loadState.kind === 'loading') {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-8 sm:px-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-96 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }

  // ---- Language + mode picker (before any conversation is created) ----
  if (loadState.kind === 'pick_language') {
    const chosenTitle = pendingLanguage
      ? LANGUAGE_OPTIONS.find((o) => o.id === pendingLanguage)?.title ?? ''
      : ''
    return (
      <div className="mx-auto max-w-xl px-4 py-10 sm:px-6">
        {!isPatient && (
          <Link to={routes.dashboard} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            <ArrowLeft className="size-4" aria-hidden="true" /> Dashboard
          </Link>
        )}
        {!pendingLanguage ? (
          <Card className="mt-4 shadow-sm border-border">
            <CardHeader>
              <CardTitle>Choose your language for assessment</CardTitle>
              <CardDescription>
                अपनी भाषा चुनें · English, हिंदी (हिंदी हस्त), or Hinglish (Mix font) — the entire assessment and report will follow your choice
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {LANGUAGE_OPTIONS.map((opt) => (
                <Button
                  key={opt.id}
                  variant="outline"
                  className="h-auto justify-start p-4 text-left whitespace-normal hover:border-primary/50 transition-all cursor-pointer"
                  onClick={() => setPendingLanguage(opt.id)}
                >
                  <div className="flex w-full items-center justify-between gap-3">
                    <span className="flex flex-col items-start gap-1">
                      <span className="text-base font-semibold">
                        {opt.mixed ? (
                          <span className="flex items-center gap-1.5 font-sans">
                            <span className="font-bold tracking-tight">Hinglish</span>
                            <span className="font-normal text-muted-foreground">/</span>
                            <span className="font-serif italic text-primary">हिंग्लिश</span>
                          </span>
                        ) : (
                          opt.title
                        )}
                      </span>
                      <span className="text-xs font-normal text-muted-foreground">{opt.subtitle}</span>
                    </span>
                    {opt.scriptBadge && (
                      <span className="hidden sm:inline-flex rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground border border-border/50">
                        {opt.scriptBadge}
                      </span>
                    )}
                  </div>
                </Button>
              ))}
            </CardContent>
          </Card>
        ) : (
          <Card className="mt-4 shadow-sm border-border">
            <CardHeader>
              <CardTitle>How would you like to chat?</CardTitle>
              <CardDescription>
                {chosenTitle} assessment — pick text or voice. You can switch between them any time from the chat
                header. Voice uses your browser's own speech engine: audio never reaches our servers, only the text
                you speak is sent.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Button
                variant="outline"
                className="h-auto justify-start p-4 text-left whitespace-normal hover:border-primary/50 transition-all cursor-pointer"
                disabled={startingMode !== null}
                loading={startingMode === 'text'}
                onClick={() => void startWithMode('text')}
              >
                <div className="flex w-full items-center gap-3">
                  <MessageSquare className="size-5 text-primary" aria-hidden="true" />
                  <span className="flex flex-col items-start gap-1">
                    <span className="text-base font-semibold">Text chat</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      Type your answers — replies stay on screen to read at your pace.
                    </span>
                  </span>
                </div>
              </Button>
              <Button
                variant="outline"
                className="h-auto justify-start p-4 text-left whitespace-normal hover:border-primary/50 transition-all cursor-pointer"
                disabled={startingMode !== null}
                loading={startingMode === 'voice'}
                onClick={() => void startWithMode('voice')}
              >
                <div className="flex w-full items-center gap-3">
                  <Mic className="size-5 text-primary" aria-hidden="true" />
                  <span className="flex flex-col items-start gap-1">
                    <span className="text-base font-semibold">Voice chat</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      The assistant reads every question aloud — tap the mic and speak to answer; it
                      reopens on its own after each reply, so you can keep talking.
                      {!isSttSupported() && ' (Mic input needs Chrome or Edge; replies are still read aloud.)'}
                    </span>
                  </span>
                </div>
              </Button>
              <Button
                variant="ghost"
                className="justify-start text-muted-foreground"
                disabled={startingMode !== null}
                onClick={() => setPendingLanguage(null)}
              >
                <ArrowLeft className="size-4" aria-hidden="true" /> Back to language choice
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    )
  }

  // ---- Expired / not accessible ----
  if (loadState.kind === 'expired') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TimerReset className="size-5 text-warning" aria-hidden="true" /> This assessment has ended
            </CardTitle>
            <CardDescription>
              For an assessment tied to a booked visit, the conversation, its messages, and any report are
              permanently deleted 6 hours after the visit. For an unbooked assessment, the window is 24 hours
              from creation. You can start a fresh assessment. If a link you were sent does not work, ask your
              clinic to send a new one.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isPatient ? (
              <Link to={routes.home} className={buttonVariants()}>
                <ArrowLeft className="size-4" aria-hidden="true" /> Back to home
              </Link>
            ) : (
              <Link to={routes.dashboard} className={buttonVariants()}>
                <ArrowLeft className="size-4" aria-hidden="true" /> Back to dashboard
              </Link>
            )}
          </CardContent>
        </Card>
      </div>
    )
  }

  // ---- Load error ----
  if (loadState.kind === 'error') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <Alert variant="destructive" live>
          <AlertTitle>Could not load this assessment</AlertTitle>
          <AlertDescription className="flex items-center gap-3">
            <span>{loadState.message}</span>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RefreshCw className="size-4" aria-hidden="true" /> Retry
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    )
  }

  // ---- Ready ----
  const expired = expiresAt ? isExpired(expiresAt) : false
  // While listening, the live transcript streams into the composer on top of
  // anything already typed (both are sent together).
  const composerValue =
    mode === 'voice' && stt.listening && stt.interim
      ? draft
        ? `${draft} ${stt.interim}`
        : stt.interim
      : draft

  return (
    <div className="mx-auto flex h-[calc(100vh-4rem)] max-w-3xl flex-col px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="flex flex-col gap-2 border-b border-border pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!isPatient && (
            <Link to={routes.dashboard} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              <ArrowLeft className="size-4" aria-hidden="true" /> Dashboard
            </Link>
          )}
          <div className="flex items-center gap-2">
            {/* Text ↔ voice switch — works on an existing conversation too. */}
            <div
              className="flex items-center rounded-lg border border-border bg-card p-1"
              role="group"
              aria-label="Chat mode"
            >
              <Button
                size="sm"
                variant={mode === 'text' ? 'default' : 'ghost'}
                aria-pressed={mode === 'text'}
                onClick={() => switchMode('text')}
              >
                <MessageSquare aria-hidden="true" /> Text
              </Button>
              <Button
                size="sm"
                variant={mode === 'voice' ? 'default' : 'ghost'}
                aria-pressed={mode === 'voice'}
                onClick={() => switchMode('voice')}
              >
                <Mic aria-hidden="true" /> Voice
              </Button>
            </div>
            {expiresAt && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <TimerReset className="size-3.5 text-primary" aria-hidden="true" />
                {expired ? 'Expired' : `Expires in ${formatRemaining(expiresAt)}`}
              </span>
            )}
          </div>
        </div>
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">
          {stage === 'report_ready' ? 'Assessment complete' : 'Health assessment'}
        </h1>
        <p className="text-sm text-muted-foreground">
          Informational guidance only — not a diagnosis. Please avoid sharing unnecessary personally identifying
          information. Assessment data is removed 6 hours after the visit for booked assessments, or 24 hours after
          creation for unbooked ones.
        </p>
      </div>

      {/* Urgency banner (deterministic safety screen, from the server) */}
      {urgency?.urgent && (
        <Alert variant="destructive" className="mt-4" live>
          <ShieldAlert className="size-5" aria-hidden="true" />
          <div className="flex-1">
            <AlertTitle>Seek urgent care</AlertTitle>
            <AlertDescription>{urgency.guidance}</AlertDescription>
          </div>
        </Alert>
      )}

      {/* Messages */}
      <div ref={scrollRef} className="mt-4 flex-1 space-y-4 overflow-y-auto pr-1" aria-live="polite">
        {messages.length === 0 && (
          <p className="py-8 text-center text-sm text-muted-foreground">Starting the conversation…</p>
        )}
        {messages.map((m) => (
          <MessageBubble
            key={m.id}
            message={m}
            pending={m.id === awaitingReplyId}
            inviteToken={inviteToken}
            attachments={attachments.filter(
              // Only attachments bound to THIS message: both ids must exist
              // and match, so an unlinked attachment (null) can never light
              // up every bubble (null === null matched assistant replies).
              (a) => a.clientMessageId !== null && m.client_message_id !== null && a.clientMessageId === m.client_message_id,
            )}
            onReplay={
              mode === 'voice' && m.role === 'assistant' && isTtsSupported()
                ? () => speak(m.content, ttsLangsFor(language))
                : undefined
            }
          />
        ))}
        {sending && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Bot className="size-4 animate-pulse" aria-hidden="true" />
            <span>Thinking…</span>
          </div>
        )}
        {preparingReport && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Bot className="size-4 animate-pulse" aria-hidden="true" />
            <span>Preparing your detailed report…</span>
          </div>
        )}
      </div>

      {/* Send error */}
      {sendError && (
        <Alert variant="destructive" className="mt-3" live>
          <TriangleAlert className="size-5" aria-hidden="true" />
          <div className="flex-1">
            <AlertDescription>{sendError}</AlertDescription>
          </div>
        </Alert>
      )}

      {/* Composer */}
      <div className="mt-4 border-t border-border pt-4">
        {stage === 'report_ready' ? (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-border bg-card p-4 text-center">
            <p className="text-sm text-muted-foreground">
              {preparingReport
                ? 'The assessment is complete. Preparing your detailed report…'
                : 'The assessment is complete. Your report is ready to view.'}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {/* One assessment per link — there is deliberately no "New
                  assessment" here: a fresh one starts from a new invite. */}
              <Link to={reportTarget(conversationId ?? '')} className={buttonVariants()}>
                View report
              </Link>
            </div>
          </div>
        ) : awaitingReplyId ? (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-warning/40 bg-warning-light p-4 text-center">
            <p className="text-sm text-warning-foreground">
              Your last message was saved, but the assistant has not replied yet. Retry to get a reply — it will not
              be sent twice.
            </p>
            <Button onClick={() => void onSend()} loading={sending} disabled={sending || expired} variant="outline">
              <RefreshCw className="size-4" aria-hidden="true" />
              Retry reply
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {/* Pending attachments tray (uploaded, waiting to be sent) */}
            {pendingFiles.length > 0 && (
              <div className="flex flex-wrap gap-2" data-testid="attachment-tray">
                {pendingFiles.map((p) => (
                  <div
                    key={p.key}
                    className={`relative flex items-center gap-2 rounded-lg border border-border bg-card py-1 pl-2 pr-8 text-xs ${
                      p.error ? 'border-destructive/50' : ''
                    }`}
                  >
                    {p.previewUrl ? (
                      <img src={p.previewUrl} alt="" className="size-8 rounded object-cover" />
                    ) : (
                      <span className="flex size-8 items-center justify-center rounded bg-muted text-[10px] font-medium">
                        PDF
                      </span>
                    )}
                    <span className="flex flex-col">
                      <span className="max-w-[140px] truncate font-medium">{p.name}</span>
                      <span className={p.error ? 'text-destructive' : 'text-muted-foreground'}>
                        {p.error ? p.error : p.attachmentId ? 'Ready — will send with your message' : 'Uploading…'}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => removePending(p.key)}
                      className="absolute right-1 top-1 rounded p-0.5 text-muted-foreground hover:text-foreground"
                      aria-label={`Remove ${p.name}`}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex items-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                multiple
                className="hidden"
                aria-hidden="true"
                tabIndex={-1}
                onChange={(e) => void onPickFiles(e)}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => fileInputRef.current?.click()}
                disabled={sending || expired || !conversationId}
                aria-label="Attach a photo or test report"
                title="Attach a photo or test report (JPEG, PNG, WebP, or PDF)"
              >
                <ImagePlus className="size-4" aria-hidden="true" />
              </Button>
              <Textarea
                ref={textareaRef}
                value={composerValue}
                onChange={(e) => setDraft(e.target.value.slice(0, MAX_CHARS))}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                placeholder={
                  expired
                    ? 'This assessment has expired.'
                    : mode === 'voice'
                      ? 'Tap Speak, say your answer, then tap Stop — or type here…'
                      : 'Describe how you feel… (you can paste a photo or report)'
                }
                disabled={sending || expired}
                rows={2}
                aria-label="Your message"
                className="min-h-[56px] min-w-0 resize-none"
              />
              {mode === 'voice' && (
                <Button
                  type="button"
                  variant={stt.listening ? 'destructive' : 'outline'}
                  size="icon"
                  onClick={onMicToggle}
                  disabled={sending || expired || !stt.supported}
                  aria-label={stt.listening ? 'Stop recording' : 'Speak your answer'}
                  title={
                    !stt.supported
                      ? 'Voice input needs Chrome or Edge'
                      : stt.listening
                        ? 'Tap to stop and send'
                        : 'Speak your answer'
                  }
                  className={stt.listening ? 'animate-pulse' : ''}
                >
                  {stt.listening ? (
                    <Square className="size-4 fill-current" aria-hidden="true" />
                  ) : (
                    <Mic aria-hidden="true" />
                  )}
                </Button>
              )}
              <Button
                onClick={() => void onSend()}
                disabled={
                  sending ||
                  expired ||
                  (draft.trim().length === 0 && pendingFiles.every((p) => !p.attachmentId || p.error))
                }
                loading={sending}
              >
                <SendHorizonal className="size-4" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Send</span>
              </Button>
            </div>
            {stt.listening && (
              <p className="flex items-center gap-2 text-xs text-primary" role="status">
                <span
                  className="inline-block size-2 shrink-0 animate-pulse rounded-full bg-destructive"
                  aria-hidden="true"
                />
                Listening ({listenSeconds}s) — speak freely, then tap Stop to send. Auto-stops after
                15 seconds of silence.
              </p>
            )}
            {mode === 'voice' && stt.error && (
              <Alert variant="destructive" live>
                <TriangleAlert className="size-5" aria-hidden="true" />
                <div className="flex-1">
                  <AlertDescription>{stt.error}</AlertDescription>
                </div>
              </Alert>
            )}
            {mode === 'voice' && language === 'hi' && !ttsVoiceReady && (
              <p className="text-xs text-muted-foreground">
                No Hindi voice is installed on this device — replies read with an English voice
                speaking Hindi phonetically. For full natural pronunciation, add Hindi speech in
                Windows Settings → Time &amp; language → Language &amp; region.
              </p>
            )}
            {mode === 'voice' && !stt.supported && (
              <p className="text-xs text-muted-foreground">
                Mic input needs Chrome or Edge — type your answer instead. Replies can still be read aloud.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {mode === 'voice' &&
                'Your speech is transcribed by your browser’s speech service; only the text is sent to MagicDoct. '}
              Press Enter to send, Shift+Enter for a new line.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

function MessageBubble({
  message,
  pending,
  attachments,
  inviteToken,
  onReplay,
}: {
  message: Message
  pending?: boolean
  attachments?: Attachment[]
  /** Invite credential so a no-login assessment can sign its thumbnails. */
  inviteToken?: string
  onReplay?: () => void
}) {
  const isUser = message.role === 'user'
  return (
    <div className={`flex gap-3 ${isUser ? 'flex-row-reverse' : ''}`}>
      <span
        className={`mt-1 flex size-8 shrink-0 items-center justify-center rounded-full ${
          isUser ? 'bg-primary-light text-primary' : 'bg-muted text-muted-foreground'
        }`}
        aria-hidden="true"
      >
        {isUser ? <User className="size-4" /> : <Bot className="size-4" />}
      </span>
      <div className="flex max-w-[80%] flex-col gap-1">
        <div
          className={`whitespace-pre-wrap rounded-xl px-4 py-2 text-sm shadow-sm ${
            isUser ? 'bg-primary text-primary-foreground' : 'border border-border bg-card text-foreground'
          }`}
        >
          {message.content}
        </div>
        {attachments && attachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {attachments.map((a) => (
              <AttachmentThumb key={a.id} attachment={a} inviteToken={inviteToken} />
            ))}
          </div>
        )}
        {pending && (
          <span className="text-xs text-warning-foreground" role="status">
            Saved — waiting for a reply. Retry below.
          </span>
        )}
        {onReplay && (
          <button
            type="button"
            onClick={onReplay}
            className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            aria-label="Read this message aloud"
          >
            <Volume2 className="size-3.5" aria-hidden="true" /> Read aloud
          </button>
        )}
      </div>
    </div>
  )
}

/** One attachment thumbnail (photo) or file chip (test report), lazily signed. */
function AttachmentThumb({ attachment, inviteToken }: { attachment: Attachment; inviteToken?: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    // Invite mode signs with the link's credential; a session signs with JWT.
    const signed = inviteToken
      ? signAttachment(attachment.storagePath, { inviteToken })
      : signAttachment(attachment.storagePath)
    signed
      .then((r) => {
        if (!cancelled) setUrl(r.url)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [attachment.storagePath, inviteToken])

  const label = attachment.kind === 'report' ? 'Test report' : 'Photo'

  if (attachment.kind === 'report') {
    return (
      <a
        href={url ?? undefined}
        target="_blank"
        rel="noreferrer"
        className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs hover:border-primary/50 transition-colors"
        aria-label={`${label}: ${attachment.name}`}
      >
        <FileText className="size-4 text-primary" aria-hidden="true" />
        <span className="flex flex-col">
          <span className="font-medium">{attachment.name}</span>
          <span className="text-muted-foreground">{label}</span>
        </span>
      </a>
    )
  }

  if (failed || !url) {
    return (
      <span className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
        <ImagePlus className="size-4" aria-hidden="true" /> {label}
      </span>
    )
  }

  return (
    <a href={url} target="_blank" rel="noreferrer" aria-label={`${label}: ${attachment.name}`}>
      <img
        src={url}
        alt={attachment.name}
        className="size-20 rounded-lg border border-border object-cover"
        loading="lazy"
      />
    </a>
  )
}
