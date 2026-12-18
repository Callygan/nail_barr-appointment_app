type Job = {
  appointment_id: string
  claim_token: string
  delivered_to: string[]
  booking_number: number
  client_name: string
  appointment_date: string | null
  appointment_time: string | null
  service_name: string | null
}

type Contact = {
  client_phone: string | null
  client_instagram: string | null
}

const token = Deno.env.get('TELEGRAM_BOT_TOKEN')
const chatIds = (Deno.env.get('TELEGRAM_CHAT_IDS') ?? '').split(',').map(id => id.trim()).filter(Boolean)
const workerSecret = Deno.env.get('TELEGRAM_WORKER_SECRET')
const supabaseUrl = Deno.env.get('SUPABASE_URL')
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

async function rpc(name: string, body: Record<string, unknown> = {}) {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: serviceKey!, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new Error(`Database ${name} failed (${response.status})`)
  return response.json()
}

function message(job: Job, contact: Contact, extras: string[]): string {
  const date = job.appointment_date
    ? new Date(`${job.appointment_date}T00:00:00Z`).toLocaleDateString('ro-RO', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })
    : 'Nedisponibilă'
  const instagram = contact.client_instagram?.trim().replace(/^@+/, '')
  return [
    `📅 Programare nouă: #${job.booking_number}`,
    '',
    `👤 Clientă: ${job.client_name}`,
    `📆 Data: ${date}`,
    `🕒 Ora: ${job.appointment_time?.slice(0, 5) ?? 'Nedisponibilă'}`,
    `💅 Serviciu: ${job.service_name ?? 'Nespecificat'}`,
    ...(extras.length ? [`✨ Extra: ${extras.join(', ')}`] : []),
    '',
    `📞 Telefon: ${contact.client_phone?.trim() || 'Nedisponibil'}`,
    ...(instagram ? [`📸 Instagram: @${instagram}`] : []),
  ].join('\n')
}

function whatsappUrl(job: Job, contact: Contact): string | null {
  const phone = contact.client_phone?.trim().replace(/[\s().-]/g, '') ?? ''
  if (!/^\+[1-9]\d{6,14}$/.test(phone)) return null

  const url = `https://wa.me/${phone.slice(1)}`
  const date = job.appointment_date
  const time = job.appointment_time?.slice(0, 5)
  const parsedDate = new Date(`${date}T00:00:00Z`)
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date || !time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return url

  const dateLabel = parsedDate.toLocaleDateString('ro-RO', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const text = `Bună, ${job.client_name}! \nÎți scriu în legătură cu programarea ta. \n\nTe aștept cu drag pe:\nData: ${dateLabel}\nOra: ${time}\n\nAdresa: Strada Mihail Sebastian 18, 550326 Sibiu\nLocația: https://maps.app.goo.gl/a65dQxGRhMYK3wGZA\n\nNe vedem curând!`
  return `${url}?text=${encodeURIComponent(text)}`
}

async function processJob(job: Job): Promise<void> {
  const claim = { p_appointment_id: job.appointment_id, p_claim_token: job.claim_token }
  try {
    const contacts: Contact[] = await rpc('get_telegram_notification_contact', claim)
    if (contacts.length !== 1) throw new Error('Notification contact unavailable')
    const contact = contacts[0]
    const extrasResult: { extra_names: unknown }[] = await rpc('get_telegram_notification_extras', claim)
    if (extrasResult.length !== 1 || !Array.isArray(extrasResult[0].extra_names) ||
        !extrasResult[0].extra_names.every((name: unknown) => typeof name === 'string')) {
      throw new Error('Notification extras unavailable')
    }
    const extras: string[] = extrasResult[0].extra_names
    const whatsapp = whatsappUrl(job, contact)
    const instagram = contact.client_instagram?.trim().replace(/^@+/, '') ?? ''
    const buttons = [
      ...(whatsapp ? [[{ text: 'Scrie pe WhatsApp', url: whatsapp }]] : []),
      ...(/^(?!.*\.\.)[a-zA-Z0-9_](?:[a-zA-Z0-9._]{0,28}[a-zA-Z0-9_])?$/.test(instagram)
        ? [[{ text: 'Vezi pe Instagram', url: `https://www.instagram.com/${instagram}/` }]]
        : []),
    ]
    const errors: string[] = []
    for (const chatId of chatIds) {
      if (job.delivered_to.includes(chatId)) continue
      try {
        let response: Response
        try {
          response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              text: message(job, contact, extras),
              ...(buttons.length ? { reply_markup: { inline_keyboard: buttons } } : {}),
            }),
            signal: AbortSignal.timeout(10000),
          })
        } catch {
          throw new Error('Telegram request failed')
        }
        if (!response.ok) throw new Error(`Telegram delivery failed (${response.status})`)
        const result = await response.json()
        if (!result.ok) throw new Error('Telegram rejected the message')
        if (!await rpc('mark_telegram_notification_sent', { ...claim, p_chat_id: chatId })) {
          throw new Error('Notification claim expired')
        }
      } catch (error) {
        errors.push(error instanceof Error ? error.message : 'Unexpected notification error')
      }
    }
    if (errors.length) throw new Error(errors.join('; '))
    if (!await rpc('finish_telegram_notification', { ...claim, p_success: true, p_error: null })) {
      throw new Error('Notification claim expired')
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Unexpected notification error'
    console.error('Telegram notification failed:', reason)
    if (!await rpc('finish_telegram_notification', { ...claim, p_success: false, p_error: reason })) {
      throw new Error('Could not release notification claim', { cause: error })
    }
    throw new Error(reason, { cause: error })
  }
}

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  if (!workerSecret || request.headers.get('x-worker-secret') !== workerSecret) {
    return new Response('Unauthorized', { status: 401 })
  }
  if (!token || !supabaseUrl || !serviceKey || chatIds.length === 0 ||
      chatIds.length > 5 || chatIds.some(id => !/^-?\d+$/.test(id)) ||
      new Set(chatIds).size !== chatIds.length) {
    console.error('Telegram notification configuration is invalid')
    return new Response('Invalid configuration', { status: 500 })
  }
  try {
    const jobs: Job[] = await rpc('claim_telegram_notifications')
    const results = await Promise.allSettled(jobs.map(processJob))
    const failures = results.filter(result => result.status === 'rejected').length
    return Response.json({ processed: jobs.length, failures }, { status: failures ? 500 : 200 })
  } catch (error) {
    console.error('Telegram worker failed:', error instanceof Error ? error.message : 'Unexpected error')
    return new Response('Worker failed', { status: 500 })
  }
})
