import { createHmac, timingSafeEqual } from 'node:crypto'

const MAX_MEDIA_BYTES = 14 * 1024 * 1024
const WELCOME = 'LifeLine AI demo. Send a text or voice note with the resource and city, for example “ICU in Bengaluru” or “O+ blood in Pune, 2 units”. I will confirm the details before creating a demo request. No real hospital is contacted.'

function settings(env) {
  const version = String(env.WHATSAPP_GRAPH_API_VERSION || 'v27.0').trim()
  let publicUrl = ''
  try {
    const parsedUrl = new URL(String(env.PUBLIC_APP_URL || '').trim())
    if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') publicUrl = parsedUrl.origin
  } catch { /* Keep the public callback unset until it is a valid URL. */ }
  return {
    accessToken: String(env.WHATSAPP_ACCESS_TOKEN || '').trim(),
    phoneNumberId: String(env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
    verifyToken: String(env.WHATSAPP_VERIFY_TOKEN || '').trim(),
    appSecret: String(env.WHATSAPP_APP_SECRET || '').trim(),
    apiVersion: /^v\d+\.\d+$/.test(version) ? version : 'v27.0',
    geminiKey: String(env.GEMINI_API_KEY || '').trim(),
    geminiModel: String(env.GEMINI_MODEL || 'gemini-3.8-flash').trim(),
    publicUrl,
  }
}

export function whatsappStatus(env = process.env) {
  const config = settings(env)
  const credentialsPresent = Boolean(config.accessToken && config.phoneNumberId && config.verifyToken && config.appSecret)
  const publicHttpsReady = /^https:\/\//i.test(config.publicUrl)
  const configured = credentialsPresent && publicHttpsReady
  return {
    configured,
    credentialsPresent,
    textReady: configured,
    voiceReady: Boolean(configured && config.geminiKey),
    webhookPath: '/api/whatsapp/webhook',
    webhookUrl: config.publicUrl ? config.publicUrl + '/api/whatsapp/webhook' : '',
    missing: [
      !config.accessToken && 'WHATSAPP_ACCESS_TOKEN',
      !config.phoneNumberId && 'WHATSAPP_PHONE_NUMBER_ID',
      !config.verifyToken && 'WHATSAPP_VERIFY_TOKEN',
      !config.appSecret && 'WHATSAPP_APP_SECRET',
      !publicHttpsReady && 'PUBLIC_APP_URL (public HTTPS URL)',
    ].filter(Boolean),
  }
}

export function verifyWhatsAppSignature(rawBody, signature, appSecret) {
  if (!appSecret || typeof signature !== 'string' || !signature.startsWith('sha256=')) return false
  const suppliedHex = signature.slice(7)
  if (!/^[a-f0-9]{64}$/i.test(suppliedHex)) return false
  const expected = createHmac('sha256', appSecret).update(rawBody).digest()
  const supplied = Buffer.from(suppliedHex, 'hex')
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

function extractText(response) {
  const output = response?.output_text
  if (typeof output === 'string' && output.trim()) return output.trim()
  for (const step of response?.steps || []) {
    if (step.type !== 'model_output') continue
    for (const item of step.content || []) {
      if (item.type === 'text' && typeof item.text === 'string' && item.text.trim()) return item.text.trim()
    }
  }
  return ''
}

function findCity(text) {
  const match = text.match(/\b(?:in|near|at)\s+([\p{L}][\p{L}\s.'-]{1,54}?)(?=\s+(?:right now|asap|urgent(?:ly)?|critical|emergency|planning ahead|\d+\s*(?:units?|bags?|cylinders?))\b|[,;.!?]|$)/iu)
  return match?.[1]?.trim().replace(/\s+/g, ' ').slice(0, 80) || ''
}

function parseRequestText(text) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim()
  const bloodGroupMatch = normalized.match(/\b(AB|A|B|O)\s*([+-])(?![A-Za-z0-9])/i)
  const bloodGroup = bloodGroupMatch ? bloodGroupMatch[1].toUpperCase() + bloodGroupMatch[2] : ''
  const resource = /\b(?:blood|donor|transfusion)\b/i.test(normalized) || bloodGroup
    ? 'blood'
    : /\b(?:icu|intensive care|critical care|bed)\b/i.test(normalized)
      ? 'icu'
      : /\b(?:oxygen|o2|cylinder)\b/i.test(normalized)
        ? 'oxygen'
        : ''
  const quantityMatch = normalized.match(/\b(\d{1,2})\s*(?:units?|bags?|cylinders?)\b/i)
  const quantity = quantityMatch ? Math.max(1, Math.min(6, Number(quantityMatch[1]))) : undefined
  const urgency = /\b(?:right now|immediately|emergency|critical|urgent(?:ly)?)\b/i.test(normalized)
    ? 'critical'
    : /\b(?:planning ahead|later|next week)\b/i.test(normalized) ? 'soon' : undefined
  return {
    resource: resource || undefined,
    city: findCity(normalized) || undefined,
    bloodGroup: bloodGroup || undefined,
    units: quantity,
    urgency,
  }
}

function cleanCity(text) {
  return String(text || '').trim().replace(/[<>\r\n]/g, '').replace(/\s+/g, ' ').slice(0, 80)
}

export function createWhatsAppService({ createRequest, env = process.env, onRequest = () => {} }) {
  const config = settings(env)
  const conversations = new Map()
  const processed = new Map()

  async function sendText(to, body) {
    if (!config.accessToken || !config.phoneNumberId || !/^\d{5,20}$/.test(String(to))) return false
    const response = await fetch(`https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: String(to), type: 'text', text: { preview_url: false, body: String(body).slice(0, 4000) } }),
    })
    if (!response.ok) throw new Error('WhatsApp send failed with status ' + response.status)
    return true
  }

  async function transcribeAudio(mediaId, suppliedMime) {
    if (!config.geminiKey) return ''
    if (!config.accessToken) throw new Error('WhatsApp media access is not configured.')
    const metadataResponse = await fetch(`https://graph.facebook.com/${config.apiVersion}/${encodeURIComponent(mediaId)}`, {
      headers: { Authorization: `Bearer ${config.accessToken}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!metadataResponse.ok) throw new Error('WhatsApp audio metadata could not be loaded.')
    const metadata = await metadataResponse.json()
    const mediaUrl = new URL(String(metadata.url || ''))
    if (mediaUrl.protocol !== 'https:' || !/(^|\.)(facebook\.com|fbcdn\.net|fbsbx\.com)$/i.test(mediaUrl.hostname)) {
      throw new Error('WhatsApp returned an unexpected media host.')
    }
    const mediaResponse = await fetch(mediaUrl, {
      headers: { Authorization: `Bearer ${config.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    })
    if (!mediaResponse.ok) throw new Error('WhatsApp audio could not be downloaded.')
    const declaredLength = Number(mediaResponse.headers.get('content-length') || 0)
    if (declaredLength > MAX_MEDIA_BYTES) throw new Error('Voice note is too large to process.')
    const audio = Buffer.from(await mediaResponse.arrayBuffer())
    if (!audio.length || audio.length > MAX_MEDIA_BYTES) throw new Error('Voice note is empty or too large to process.')
    const mimeType = String(metadata.mime_type || suppliedMime || 'audio/ogg').split(';')[0].trim().toLowerCase()
    if (!mimeType.startsWith('audio/')) throw new Error('The received file is not an audio recording.')

    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.geminiKey, 'Api-Revision': '2026-05-20' },
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        model: config.geminiModel,
        input: [
          { type: 'text', text: 'Generate a transcript of the spoken words in this voice note. Return only the transcription. Do not infer medical facts or add advice.' },
          { type: 'audio', data: audio.toString('base64'), mime_type: mimeType },
        ],
        store: false,
      }),
    })
    if (!response.ok) throw new Error('Gemini transcription failed with status ' + response.status)
    const data = await response.json()
    return extractText(data).slice(0, 1000)
  }

  function sessionFor(sender) {
    let session = conversations.get(sender)
    if (!session || Date.now() - session.lastActivityAt > 30 * 60 * 1000) {
      session = { awaiting: 'details', lastActivityAt: Date.now(), draft: { resource: '', city: '', bloodGroup: '', urgency: 'urgent', units: 1 } }
      conversations.set(sender, session)
    }
    session.lastActivityAt = Date.now()
    return session
  }

  function summarizeDraft(input) {
    const item = input.resource === 'icu' ? 'an ICU bed' : input.resource === 'blood'
      ? `${input.units} unit${input.units === 1 ? '' : 's'} of ${input.bloodGroup} blood`
      : 'oxygen'
    return `I understood: ${item} near ${input.city}, ${input.urgency === 'critical' ? 'needed right now' : input.urgency === 'soon' ? 'planning ahead' : 'as soon as possible'}. Reply YES to submit this demo request, or send a correction.`
  }

  async function applyText(sender, text) {
    const clean = String(text || '').trim().slice(0, 1000)
    const session = sessionFor(sender)
    if (/^(?:hi|hello|hey|start|menu|help)$/i.test(clean)) return WELCOME
    if (session.awaiting === 'confirm') {
      if (/^(?:yes|y|confirm|submit|okay|ok)$/i.test(clean)) {
        const result = await createRequest(session.draft, { channel: 'whatsapp' })
        conversations.delete(sender)
        onRequest(result)
        const count = result.facilities.filter((facility) => facility.status === 'confirmed').length
        return `Demo request ${result.id.slice(0, 8)} entered the LifeLine AI workflow (${count} simulated matches). The WhatsApp bot page now includes it in the received-request count. No facility was contacted; availability and distance are simulated.`
      }
      if (/^(?:no|n|cancel|reset)$/i.test(clean)) {
        conversations.delete(sender)
        return 'Cancelled. Send a new text or voice note with the resource and city when you are ready.'
      }
      session.awaiting = 'details'
    }

    const parsed = parseRequestText(clean)
    const draft = session.draft
    if (parsed.resource) draft.resource = parsed.resource
    if (parsed.city) draft.city = parsed.city
    if (parsed.bloodGroup) draft.bloodGroup = parsed.bloodGroup
    if (parsed.urgency) draft.urgency = parsed.urgency
    if (parsed.units) draft.units = parsed.units

    if (!draft.resource) return 'What resource do you need and in which city? Send ICU, blood with group (for example O+), or oxygen, plus the city.'
    if (!draft.city) {
      if (session.awaiting === 'city' && !parsed.resource) draft.city = cleanCity(clean)
      else { session.awaiting = 'city'; return 'Which city or town should I use? For example, Bengaluru.' }
    }
    if (draft.resource === 'blood' && !draft.bloodGroup) {
      if (session.awaiting === 'bloodGroup' && /^(?:AB|A|B|O)\s*[+-]$/i.test(clean)) draft.bloodGroup = clean.replace(/\s/g, '').toUpperCase()
      else { session.awaiting = 'bloodGroup'; return 'What blood group is needed? Reply with A+, A−, B+, B−, AB+, AB−, O+, or O−.' }
    }

    draft.city = cleanCity(draft.city)
    draft.units = Math.max(1, Math.min(6, Number(draft.units) || 1))
    draft.note = ''
    session.awaiting = 'confirm'
    return summarizeDraft(draft)
  }

  async function handleIncomingMessage(message, { reply = false } = {}) {
    const sender = String(message?.from || '')
    const messageId = String(message?.id || '')
    if (!/^\d{5,20}$/.test(sender)) return { handled: false, replyText: '' }
    if (messageId && processed.has(messageId)) return { handled: false, duplicate: true, replyText: '' }
    if (messageId) {
      processed.set(messageId, Date.now())
      if (processed.size > 5000) processed.delete(processed.keys().next().value)
    }
    let replyText
    try {
      if (message.type === 'text') replyText = await applyText(sender, message.text?.body || '')
      else if (message.type === 'audio' || message.type === 'voice') {
        const audio = message.audio || message.voice || {}
        if (!config.geminiKey) replyText = 'I received your voice note, but speech-to-text is not enabled yet. Add GEMINI_API_KEY to the server .env, or send the same request as text. No audio is stored by this bot.'
        else if (!audio.id) replyText = 'I could not read that voice note. Please try again or send the request as text.'
        else {
          const transcript = await transcribeAudio(audio.id, audio.mime_type)
          replyText = transcript ? `I heard: “${transcript}”\n\n${await applyText(sender, transcript)}` : 'I could not understand that voice note. Please try again or send the request as text.'
        }
      } else if (message.type === 'button') replyText = await applyText(sender, message.button?.text || '')
      else if (message.type === 'interactive') replyText = await applyText(sender, message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || '')
      else replyText = 'I can process a text message or voice note. Send HELP for examples.'
    } catch (error) {
      console.error('WhatsApp message processing failed:', error instanceof Error ? error.message : 'unknown error')
      replyText = 'I could not process that message right now. Please try again or use the LifeLine AI dashboard.'
    }
    let sent = false
    if (reply) {
      try { sent = await sendText(sender, replyText) }
      catch (error) { console.error('WhatsApp reply failed:', error instanceof Error ? error.message : 'unknown error') }
    }
    return { handled: true, replyText, sent }
  }

  async function processWebhook(payload) {
    if (payload?.object !== 'whatsapp_business_account') return
    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        for (const message of change.value?.messages || []) await handleIncomingMessage(message, { reply: true })
      }
    }
  }

  return { handleIncomingMessage, processWebhook, sendText }
}

