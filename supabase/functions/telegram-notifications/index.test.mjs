import { before, test } from 'node:test'
import assert from 'node:assert/strict'

let handler
const env = {
  TELEGRAM_BOT_TOKEN: 'test-token',
  TELEGRAM_CHAT_IDS: '101,202',
  TELEGRAM_WORKER_SECRET: 'test-secret',
  SUPABASE_URL: 'https://example.invalid',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
}
const job = {
  appointment_id: 'appointment', claim_token: 'claim', delivered_to: [],
  booking_number: 42, client_name: 'Ana Test', appointment_date: '2026-12-18',
  appointment_time: '10:00:00', service_name: 'Manichiură',
}
const contact = { client_phone: '+40 712 345 678', client_instagram: 'ana.test' }

before(async () => {
  globalThis.Deno = { env: { get: key => env[key] }, serve: fn => { handler = fn } }
  await import('./index.ts')
})

const request = secret => new Request('https://worker.invalid', {
  method: 'POST', headers: { 'x-worker-secret': secret },
})

test('rejects unauthorized requests before processing', async () => {
  globalThis.fetch = () => { throw new Error('Unexpected request') }
  assert.equal((await handler(request('wrong'))).status, 401)
})

test('sends each recipient and records each delivery', async () => {
  const sent = []
  const marked = []
  let contactClaim
  let finished
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('claim_telegram_notifications')) return Response.json([job])
    if (url.endsWith('get_telegram_notification_contact')) { contactClaim = body; return Response.json([contact]) }
    if (url.endsWith('get_telegram_notification_extras')) {
      assert.deepEqual(body, { p_appointment_id: 'appointment', p_claim_token: 'claim' })
      return Response.json([{ extra_names: ['Model', 'Îndepărtare gel'] }])
    }
    if (url.includes('sendMessage')) { sent.push(body); return Response.json({ ok: true }) }
    if (url.endsWith('mark_telegram_notification_sent')) { marked.push(body.p_chat_id); return Response.json(true) }
    if (url.endsWith('finish_telegram_notification')) { finished = body; return Response.json(true) }
    throw new Error('Unexpected request')
  }
  const response = await handler(request('test-secret'))
  assert.equal(response.status, 200)
  assert.deepEqual(sent.map(item => item.chat_id), ['101', '202'])
  assert.match(sent[0].text, /^📅 Programare nouă: #42\n/)
  assert.doesNotMatch(sent[0].text, /🔖 Număr:/)
  assert.match(sent[0].text, /Ana Test/)
  assert.match(sent[0].text, /18 decembrie 2026/)
  assert.match(sent[0].text, /10:00/)
  assert.match(sent[0].text, /📞 Telefon: \+40 712 345 678/)
  assert.match(sent[0].text, /✨ Extra: Model, Îndepărtare gel/)
  assert.match(sent[0].text, /📸 Instagram: @ana\.test/)
  assert.doesNotMatch(sent[0].text, /https:\/\/www\.instagram\.com/)
  const whatsapp = sent[0].reply_markup.inline_keyboard[0][0]
  assert.equal(whatsapp.text, 'Scrie pe WhatsApp')
  const url = new URL(whatsapp.url)
  assert.equal(url.origin + url.pathname, 'https://wa.me/40712345678')
  assert.equal(url.searchParams.get('text'), 'Bună, Ana Test! \nÎți scriu în legătură cu programarea ta. \n\nTe aștept cu drag pe:\nData: vineri, 18 decembrie 2026\nOra: 10:00\n\nAdresa: Strada Mihail Sebastian 18, 550326 Sibiu\nLocația: https://maps.app.goo.gl/a65dQxGRhMYK3wGZA\n\nNe vedem curând!')
  assert.deepEqual(sent[0].reply_markup.inline_keyboard[1], [{
    text: 'Vezi pe Instagram', url: 'https://www.instagram.com/ana.test/',
  }])
  assert.deepEqual(marked, ['101', '202'])
  assert.deepEqual(contactClaim, { p_appointment_id: 'appointment', p_claim_token: 'claim' })
  assert.equal(finished.p_success, true)
})

test('retries failed recipients without resending to completed recipients', async () => {
  const sent = []
  let finished
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('claim_telegram_notifications')) return Response.json([{ ...job, delivered_to: ['101'] }])
    if (url.endsWith('get_telegram_notification_contact')) return Response.json([contact])
    if (url.endsWith('get_telegram_notification_extras')) return Response.json([{ extra_names: [] }])
    if (url.includes('sendMessage')) { sent.push(body.chat_id); return new Response('', { status: 503 }) }
    if (url.endsWith('finish_telegram_notification')) { finished = body; return Response.json(true) }
    throw new Error('Unexpected request')
  }
  const response = await handler(request('test-secret'))
  assert.equal(response.status, 500)
  assert.deepEqual(sent, ['202'])
  assert.equal(finished.p_success, false)
  assert.match(finished.p_error, /503/)
})

test('a failed recipient does not block other recipients', async () => {
  const marked = []
  let finished
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('claim_telegram_notifications')) return Response.json([job])
    if (url.endsWith('get_telegram_notification_contact')) return Response.json([contact])
    if (url.endsWith('get_telegram_notification_extras')) return Response.json([{ extra_names: [] }])
    if (url.includes('sendMessage')) {
      return body.chat_id === '101' ? new Response('', { status: 503 }) : Response.json({ ok: true })
    }
    if (url.endsWith('mark_telegram_notification_sent')) { marked.push(body.p_chat_id); return Response.json(true) }
    if (url.endsWith('finish_telegram_notification')) { finished = body; return Response.json(true) }
    throw new Error('Unexpected request')
  }
  assert.equal((await handler(request('test-secret'))).status, 500)
  assert.deepEqual(marked, ['202'])
  assert.equal(finished.p_success, false)
})

test('omits Instagram and WhatsApp button for missing or invalid contact details', async () => {
  const sent = []
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('claim_telegram_notifications')) return Response.json([job])
    if (url.endsWith('get_telegram_notification_contact')) return Response.json([{ client_phone: 'număr anonim', client_instagram: null }])
    if (url.endsWith('get_telegram_notification_extras')) return Response.json([{ extra_names: [] }])
    if (url.includes('sendMessage')) { sent.push(body); return Response.json({ ok: true }) }
    if (url.endsWith('mark_telegram_notification_sent') || url.endsWith('finish_telegram_notification')) return Response.json(true)
    throw new Error('Unexpected request')
  }
  assert.equal((await handler(request('test-secret'))).status, 200)
  assert.match(sent[0].text, /📞 Telefon: număr anonim/)
  assert.doesNotMatch(sent[0].text, /Instagram/)
  assert.doesNotMatch(sent[0].text, /✨ Extra:/)
  assert.equal(sent[0].reply_markup, undefined)
})

test('retries when the contact lookup fails', async () => {
  let finished
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('claim_telegram_notifications')) return Response.json([job])
    if (url.endsWith('get_telegram_notification_contact')) return new Response('', { status: 503 })
    if (url.endsWith('finish_telegram_notification')) { finished = body; return Response.json(true) }
    throw new Error('Unexpected request')
  }
  assert.equal((await handler(request('test-secret'))).status, 500)
  assert.equal(finished.p_success, false)
  assert.match(finished.p_error, /get_telegram_notification_contact failed \(503\)/)
})

test('opens WhatsApp without a prefilled message when appointment time is missing', async () => {
  const sent = []
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('claim_telegram_notifications')) return Response.json([{ ...job, appointment_time: null }])
    if (url.endsWith('get_telegram_notification_contact')) return Response.json([contact])
    if (url.endsWith('get_telegram_notification_extras')) return Response.json([{ extra_names: [] }])
    if (url.includes('sendMessage')) { sent.push(body); return Response.json({ ok: true }) }
    if (url.endsWith('mark_telegram_notification_sent') || url.endsWith('finish_telegram_notification')) return Response.json(true)
    throw new Error('Unexpected request')
  }
  assert.equal((await handler(request('test-secret'))).status, 200)
  assert.match(sent[0].text, /Ora: Nedisponibilă/)
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].url, 'https://wa.me/40712345678')
})

test('shows only the Instagram button when the phone is unavailable', async () => {
  const sent = []
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('claim_telegram_notifications')) return Response.json([job])
    if (url.endsWith('get_telegram_notification_contact')) return Response.json([{ client_phone: null, client_instagram: ' @ana.test ' }])
    if (url.endsWith('get_telegram_notification_extras')) return Response.json([{ extra_names: [] }])
    if (url.includes('sendMessage')) { sent.push(body); return Response.json({ ok: true }) }
    if (url.endsWith('mark_telegram_notification_sent') || url.endsWith('finish_telegram_notification')) return Response.json(true)
    throw new Error('Unexpected request')
  }
  assert.equal((await handler(request('test-secret'))).status, 200)
  assert.deepEqual(sent[0].reply_markup.inline_keyboard, [[{
    text: 'Vezi pe Instagram', url: 'https://www.instagram.com/ana.test/',
  }]])
})

test('does not make a button from an invalid Instagram value', async () => {
  const sent = []
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('claim_telegram_notifications')) return Response.json([job])
    if (url.endsWith('get_telegram_notification_contact')) return Response.json([{ ...contact, client_instagram: 'invalid/name' }])
    if (url.endsWith('get_telegram_notification_extras')) return Response.json([{ extra_names: [] }])
    if (url.includes('sendMessage')) { sent.push(body); return Response.json({ ok: true }) }
    if (url.endsWith('mark_telegram_notification_sent') || url.endsWith('finish_telegram_notification')) return Response.json(true)
    throw new Error('Unexpected request')
  }
  assert.equal((await handler(request('test-secret'))).status, 200)
  assert.equal(sent[0].reply_markup.inline_keyboard.length, 1)
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].text, 'Scrie pe WhatsApp')
})

test('keeps the WhatsApp button when Instagram is missing', async () => {
  const sent = []
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('claim_telegram_notifications')) return Response.json([job])
    if (url.endsWith('get_telegram_notification_contact')) return Response.json([{ ...contact, client_instagram: null }])
    if (url.endsWith('get_telegram_notification_extras')) return Response.json([{ extra_names: [] }])
    if (url.includes('sendMessage')) { sent.push(body); return Response.json({ ok: true }) }
    if (url.endsWith('mark_telegram_notification_sent') || url.endsWith('finish_telegram_notification')) return Response.json(true)
    throw new Error('Unexpected request')
  }
  assert.equal((await handler(request('test-secret'))).status, 200)
  assert.doesNotMatch(sent[0].text, /Instagram/)
  assert.equal(sent[0].reply_markup.inline_keyboard.length, 1)
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].text, 'Scrie pe WhatsApp')
})

test('retries rather than sending an incomplete message if extras lookup fails', async () => {
  let finished
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('claim_telegram_notifications')) return Response.json([job])
    if (url.endsWith('get_telegram_notification_contact')) return Response.json([contact])
    if (url.endsWith('get_telegram_notification_extras')) return new Response('', { status: 503 })
    if (url.endsWith('finish_telegram_notification')) { finished = body; return Response.json(true) }
    throw new Error('Unexpected request')
  }
  assert.equal((await handler(request('test-secret'))).status, 500)
  assert.equal(finished.p_success, false)
  assert.match(finished.p_error, /get_telegram_notification_extras failed \(503\)/)
})

test('retries when the extras lookup returns no active claim', async () => {
  let finished
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('claim_telegram_notifications')) return Response.json([job])
    if (url.endsWith('get_telegram_notification_contact')) return Response.json([contact])
    if (url.endsWith('get_telegram_notification_extras')) return Response.json([])
    if (url.endsWith('finish_telegram_notification')) { finished = body; return Response.json(true) }
    throw new Error('Unexpected request')
  }
  assert.equal((await handler(request('test-secret'))).status, 500)
  assert.equal(finished.p_success, false)
  assert.equal(finished.p_error, 'Notification extras unavailable')
})

