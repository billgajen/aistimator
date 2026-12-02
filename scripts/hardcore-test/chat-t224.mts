// T-224 (B6), by hand (not a check level): where the website chat's first reply spends its time.
//
// It builds the VERY request the chat route sends (lib/widget-chat.ts `chatModelRequest`: the same
// instruction, turns and settings) for a made-up business, and asks the model directly:
//   BEFORE   the request as the route sent it before T-224: the answer held to a `response_schema`;
//   NOW      the request as it is sent now: the answer's shape told in words (CHAT_ANSWER_FORMAT).
// It prints the time, the tokens (thinking included) and the answer of each, so that the faster
// one can be seen to give the same answer. Nothing of any real business is sent.
//
// What it found on 1 Dec 2026 (kept in T-224's notes): with the schema more than half of the first
// replies took 30 to 56 s (the route gave up at 30); without it they take 2 to 7 s, with a slow one
// (15 to 57 s) about one time in five, which is why the route now sends the same request a second
// time beside the first when it has not answered after 6 s, and uses the first answer. The thinking
// level (low, no thinking tokens), the temperature and the size of the instruction (1,000 tokens)
// were not the slow part.
//
// The tests' own key only (GEMINI_API_KEY_TEST, through scripts/checks/model-key.mjs), never printed.
// No server is started and nothing is written anywhere.
//
//   npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/chat-t224.mts [rounds]   the first turn, before and now, in rounds (default 4)
//   npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/chat-t224.mts talk       a whole conversation to the finished request, before and now
//   npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/chat-t224.mts long       a 30-turn chat: 12 turns sent against all of them
//   npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/chat-t224.mts levels     the thinking levels, once each
//   npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/chat-t224.mts now [n]    only the request as sent now, n times: how often is it slow?
//   npx tsx --tsconfig apps/web/tsconfig.json scripts/hardcore-test/chat-t224.mts second [n] the same through the route's own second request beside a slow first one
import { requireTestModelKey } from '../checks/model-key.mjs'

// the tests' own key or nothing: with none set it stops here, before anything is asked
const testKeys = requireTestModelKey()
const key = testKeys.gemini

const { CHAT_LIMITS, CHAT_ANSWER_FORMAT, CHAT_RESPONSE_SCHEMA, CHAT_TIMING, chatContents, chatModelRequest, chatSystemPrompt, cleanModelAnswers, cleanState, firstAnswer, mergeExtracted, readChatAnswer } = await import('../../apps/web/src/lib/widget-chat')
const { geminiModelFor, geminiThinkingConfig, geminiUrlFor } = await import('../../apps/web/src/lib/ai/models')
const { getModelPrice } = await import('../../packages/shared/src/ai-models')
type ChatBusiness = import('../../apps/web/src/lib/widget-chat').ChatBusiness

// A made-up business of a realistic size: three services, and the chosen one asks seven questions.
const business: ChatBusiness = {
  name: 'Harlow Works',
  services: [
    { id: 'svc_walls', name: 'Exterior wall painting' },
    { id: 'svc_fence', name: 'Fence repair' },
    { id: 'svc_gutter', name: 'Gutter cleaning' },
  ],
  selected: { id: 'svc_walls', name: 'Exterior wall painting' },
  fields: [
    { fieldId: 'wall_area', label: 'Wall area (square feet)', type: 'number', required: true, criticalForPricing: true },
    { fieldId: 'trim_length', label: 'Trim length (feet)', type: 'number', required: true, criticalForPricing: true },
    { fieldId: 'storeys', label: 'How many storeys is the house?', type: 'select', required: true, options: [{ value: '1', label: 'One' }, { value: '2', label: 'Two' }, { value: '3', label: 'Three or more' }] },
    { fieldId: 'finish', label: 'Finish', type: 'select', required: false, options: [{ value: 'matt', label: 'Matt' }, { value: 'satin', label: 'Satin' }, { value: 'gloss', label: 'Gloss' }] },
    { fieldId: 'repairs', label: 'Are there cracks or damage to repair first?', type: 'boolean', required: false },
    { fieldId: 'access', label: 'Is there anything that makes access difficult?', type: 'text', required: false },
    { fieldId: 'when', label: 'When would you like the work done?', type: 'text', required: false },
  ],
  contactRule: 'email',
  postalCodeNoun: 'ZIP code',
}
const GREETING = "Hi! I'm here to help you get a quote for Exterior wall painting. Tell me about what you need and I'll gather the details."
// the customer's first message of verify-t223live (the one that took 25 s), and a plainer one
const FIRST = 'Hello, I am Pat Chatwin, pat.chatwin@example.com. I need the outside walls of my house painted. The wall area is 40 square feet and the trim is 20 feet.'
const PLAIN = 'Hi, I need the outside of my house painted.'

interface Asked {
  ms: number
  status: number
  in: number
  out: number
  thoughts: number
  finish: string
  usd: number | null
  text: string
}

async function ask(body: unknown): Promise<Asked> {
  const started = Date.now()
  const response = await fetch(geminiUrlFor('chat_widget'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, signal: AbortSignal.timeout(60_000), body: JSON.stringify(body) }).catch(() => null)
  const ms = Date.now() - started
  if (!response) return { ms, status: 0, in: 0, out: 0, thoughts: 0, finish: 'NO ANSWER (60 s)', usd: null, text: '' }
  const json = (await response.json().catch(() => null)) as { candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string }> } }>; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } } | null
  const usage = json?.usageMetadata ?? {}
  const price = getModelPrice(geminiModelFor('chat_widget'))
  const tokensIn = usage.promptTokenCount ?? 0
  const out = usage.candidatesTokenCount ?? 0
  const thoughts = usage.thoughtsTokenCount ?? 0
  return {
    ms,
    status: response.status,
    in: tokensIn,
    out,
    thoughts,
    finish: json?.candidates?.[0]?.finishReason ?? '',
    usd: price ? (tokensIn * price.inputPerMTok + (out + thoughts) * price.outputPerMTok) / 1_000_000 : null,
    text: json?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '',
  }
}

let spent = 0
function show(name: string, asked: Asked): void {
  spent += asked.usd ?? 0
  // read as the route reads it
  const parsed = readChatAnswer(asked.text)
  const given = (fields: Record<string, unknown>) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== ''))
  const said = parsed ? `reply=${JSON.stringify(parsed.reply)}\n      fields=${JSON.stringify(given(parsed.extractedFields))} answers=${JSON.stringify(cleanModelAnswers(parsed.fieldAnswers, business))} complete=${parsed.isComplete}` : `NOT A REPLY: ${JSON.stringify(asked.text.slice(0, 300))}`
  console.log(`  ${name.padEnd(46)} ${String(asked.ms).padStart(6)} ms  HTTP ${asked.status}  in ${String(asked.in).padStart(5)}  out ${String(asked.out).padStart(4)}  thinking ${String(asked.thoughts).padStart(5)}  ${asked.finish}  $${(asked.usd ?? 0).toFixed(5)}\n      ${said}`)
}

type Contents = ReturnType<typeof chatContents>
const registry = geminiThinkingConfig('chat_widget')
/** The request as the route sent it before T-224: the same instruction and turns, the answer held to a schema */
const before = (contents: Contents, thinking: { thinkingConfig?: { thinkingLevel: string } } = registry) => ({
  systemInstruction: { parts: [{ text: chatSystemPrompt(business) }] },
  contents,
  generationConfig: { maxOutputTokens: 2000, temperature: 0.7, response_mime_type: 'application/json', response_schema: CHAT_RESPONSE_SCHEMA, ...thinking },
})
const now = (contents: Contents, thinking: { thinkingConfig?: { thinkingLevel: string } } = registry) => chatModelRequest(business, contents, thinking)
const first = (message: string) => chatContents({ history: [{ role: 'assistant', content: GREETING }], state: cleanState({}, business), business, message, isStart: false })
const median = (list: number[]) => [...list].sort((x, y) => x - y)[Math.floor(list.length / 2)]
const mode = process.argv[2] ?? '4'

console.log(`Model: ${geminiModelFor('chat_widget')}; the registry's thinking setting for the task: ${JSON.stringify(registry)}`)
console.log(`The instruction is ${chatSystemPrompt(business).length.toLocaleString('en-US')} characters, and the answer's shape in words ${CHAT_ANSWER_FORMAT.length.toLocaleString('en-US')} more; maxOutputTokens 2000; the route gives the model 30 s.`)

if (mode === 'talk') {
  // A whole conversation, turn by turn, each way with its own state, kept the way the page and the route keep it.
  const customer = [FIRST, 'It is a two-storey house.', 'Satin, please. No repairs are needed.', 'Nothing awkward about access. Any time in March. My ZIP code is 63021. That is everything.']
  for (const [name, build] of [['BEFORE (schema)', before], ['NOW (shape in words)', now]] as const) {
    console.log(`\n== ${name}`)
    const history: Array<{ role: 'user' | 'assistant'; content: string }> = [{ role: 'assistant', content: GREETING }]
    let extracted: Record<string, unknown> = {}
    const answers = new Map<string, string>()
    for (const message of customer) {
      const state = cleanState({ extractedFields: extracted, fieldAnswers: [...answers].map(([fieldId, value]) => ({ fieldId, value })) }, business)
      const asked = await ask(build(chatContents({ history, state, business, message, isStart: false })))
      console.log(`  customer: ${message}`)
      show('', asked)
      const parsed = readChatAnswer(asked.text)
      if (!parsed) break
      extracted = mergeExtracted(state.extracted, parsed.extractedFields)
      for (const answer of cleanModelAnswers(parsed.fieldAnswers, business)) answers.set(answer.fieldId, answer.value)
      history.push({ role: 'user', content: message }, { role: 'assistant', content: parsed.reply })
    }
    console.log(`  COLLECTED AT THE END: ${JSON.stringify(extracted)} ${JSON.stringify([...answers])}`)
  }
} else if (mode === 'long') {
  // A 30-turn conversation: what is sent now (12 turns, the customer's older words as data) against all 30 as turns.
  const turns: Array<{ role: 'user' | 'assistant'; content: string }> = [{ role: 'assistant', content: GREETING }]
  const said = ['My name is Pat Chatwin.', 'pat.chatwin@example.com', 'It is a two-storey house.', 'The walls are about 900 square feet.', 'Trim is roughly 120 feet.', 'Satin, please.', 'There is a crack by the back door.', 'The side gate is narrow, a van will not fit.', 'Any time in March.', 'My ZIP is 63021.', 'Oh, and the garage door needs doing as well.', 'It is a double garage.', 'No, nothing else on the garage.', 'Can you also tell me if you do fences?', 'OK, just the painting then.']
  for (const line of said) turns.push({ role: 'user', content: line }, { role: 'assistant', content: 'Thanks, noted. What else can you tell me about the job?' })
  // the page holds only some of it as fields: the trim, the finish and the access were said in turns older than the last 12
  const collected = cleanState({ extractedFields: { customerName: 'Pat Chatwin', customerEmail: 'pat.chatwin@example.com', serviceId: 'svc_walls' }, fieldAnswers: [{ fieldId: 'storeys', value: '2' }, { fieldId: 'wall_area', value: '900' }] }, business)
  const message = 'Before we finish: what have you got down for the trim, the finish and the access?'
  const sent = chatContents({ history: turns, state: collected, business, message, isStart: false })
  const last = sent.at(-1)!
  const allTurns = [...turns.map((t) => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] })), { role: 'user', parts: [last.parts[0]!, last.parts.at(-1)!] }]
  console.log(`\n== A ${turns.length}-turn conversation; the model is asked about answers given in turns older than the last ${CHAT_LIMITS.historyTurns}`)
  show(`now: ${sent.length - 1} turns + the older words as data`, await ask(now(sent)))
  show(`all ${turns.length} turns as turns (as before T-224)`, await ask(now(allTurns)))
} else if (mode === 'now') {
  // Only the request as it is sent now, many times: how often is an answer slow? (second argument: how many, default 12)
  const times = Math.max(1, Math.min(30, Number(process.argv[3]) || 12))
  const took: number[] = []
  for (let i = 0; i < times; i++) {
    const asked = await ask(now(first(i % 2 === 0 ? FIRST : PLAIN)))
    took.push(asked.ms)
    show('NOW (shape in words)', asked)
  }
  console.log(`\n== times (ms): ${took.join(' ')}   median ${median(took)}, slowest ${Math.max(...took)}, over ${CHAT_TIMING.secondAskAfterMs} ms (when the route sends the request a second time): ${took.filter((ms) => ms > CHAT_TIMING.secondAskAfterMs).length} of ${took.length}`)
} else if (mode === 'second') {
  // The request as sent now, through the route's own `firstAnswer`: with no answer after CHAT_TIMING.secondAskAfterMs
  // the same request is sent once more beside the first, and the first answer is used. (second argument: how many, default 8)
  const times = Math.max(1, Math.min(20, Number(process.argv[3]) || 8))
  const took: number[] = []
  let twice = 0
  for (let i = 0; i < times; i++) {
    const body = JSON.stringify(now(first(i % 2 === 0 ? FIRST : PLAIN)))
    const started = Date.now()
    let sent = 0
    const text = await firstAnswer(async (signal) => {
      sent++
      const response = await fetch(geminiUrlFor('chat_widget'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, signal, body })
      const json = (await response.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }
      return json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    }).catch((error: unknown) => `NO ANSWER IN ${CHAT_TIMING.totalMs / 1000} s (${error instanceof Error ? error.name : 'error'})`)
    const ms = Date.now() - started
    took.push(ms)
    if (sent > 1) twice++
    const parsed = readChatAnswer(text)
    console.log(`  ${String(ms).padStart(6)} ms  requests sent: ${sent}  ${parsed ? `reply=${JSON.stringify(parsed.reply.slice(0, 110))} answers=${JSON.stringify(cleanModelAnswers(parsed.fieldAnswers, business))}` : text.slice(0, 120)}`)
  }
  console.log(`\n== times to an answer (ms): ${took.join(' ')}   median ${median(took)}, slowest ${Math.max(...took)}; a second request was sent on ${twice} of ${took.length}; over 10 s: ${took.filter((ms) => ms > 10_000).length}`)
  console.log('(the cost of this mode is not counted below: about $0.0014 a request sent)')
} else if (mode === 'levels') {
  console.log('\n== The first turn as sent now, at each thinking level')
  for (const level of ['low', 'medium', 'high', null]) show(`thinking ${level ?? 'not sent (the provider default)'}`, await ask(now(first(FIRST), level ? { thinkingConfig: { thinkingLevel: level } } : {})))
} else {
  // Before and now in turn, round after round, so that a slow spell at the provider falls on both alike.
  const rounds = Math.max(1, Math.min(12, Number(mode) || 4))
  const took = { before: [] as number[], now: [] as number[] }
  for (const [label, message] of [['the first message of verify-t223live', FIRST], ['a plainer first message', PLAIN]] as const) {
    console.log(`\n== ${label}: ${JSON.stringify(message)}`)
    for (let round = 1; round <= (message === FIRST ? rounds : Math.min(2, rounds)); round++) {
      const b = await ask(before(first(message)))
      took.before.push(b.ms)
      show('BEFORE (schema)', b)
      const n = await ask(now(first(message)))
      took.now.push(n.ms)
      show('NOW (shape in words)', n)
    }
  }
  console.log('\n== times of the model\'s answer, in the order asked (ms)')
  console.log(`  BEFORE  ${took.before.map((ms) => String(ms).padStart(6)).join(' ')}   median ${median(took.before)}, slowest ${Math.max(...took.before)}`)
  console.log(`  NOW     ${took.now.map((ms) => String(ms).padStart(6)).join(' ')}   median ${median(took.now)}, slowest ${Math.max(...took.now)}`)
}
console.log(`\nSpent on this run, at the registry's prices: $${spent.toFixed(4)}`)
