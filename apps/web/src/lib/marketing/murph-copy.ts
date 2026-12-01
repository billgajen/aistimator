/**
 * T-219: the website's words about the assistant: the home page's section, tag, tile, questions and
 * mission line, and her own page (/murph). Shown only once she is open to every business
 * (lib/marketing/launch.ts `launched('assistant')`); until then none of this is on any page.
 *
 * THE OWNER'S RULES (29 Nov 2026), each held by a unit test (murph-t219.test.ts):
 *   - she is the always-on assistant (T-220, the owner's wording), and is called nothing else: the words the owner
 *     ruled out, the wording she had before among them, are in the test;
 *   - she is never said to answer a phone line: customers talk to her on the web;
 *   - "job updates" is only ever something coming, and only on her own page;
 *   - no film references;
 *   - every price she gives comes from the business's own price list.
 * A sentence about what the product itself does is written through `says` (lib/marketing/ai-claims.ts).
 */
import { ASSISTANT, ASSISTANT_NAME, ASSISTANT_ROLE, DEMO_BUSINESS_NAME, PRODUCT_NAME, type PlanDefinition } from '@qolumns/shared'
import { says } from './ai-claims'

/** T-220 (the owner's wording): the line under her heading, on Home and on her own page */
export const MURPH_LINE = 'She looks after your customers, from the first question to the booked job.'
/** T-220 (the owner's wording): who she is, in one sentence: the question "Who is …?" and her page's description start with it */
export const MURPH_WHO = says(['assistant-call'], `${ASSISTANT_NAME} is your ${ASSISTANT_ROLE}: an AI assistant your customers talk to on your quote link, website form and estimate pages.`)

export const MURPH_PATH = '/murph'
export const MURPH_SECTION_ID = 'murph'

/** The four things she does, as outcomes: the home page's cards, and (with `more`) her own page's */
export const MURPH_JOBS: ReadonlyArray<{ id: 'prices' | 'answers' | 'books' | 'passes'; title: string; text: string; more: string }> = [
  {
    id: 'prices',
    title: 'Prices the job',
    text: 'In your prices, on the call.',
    more: says(['assistant-call', 'pricing-engine'], 'She asks what your service needs to know, then gives the price from your own price list, there on the call. If the customer wants it in writing, the estimate goes out the way your estimates always do: sent at once, or held for you to check.'),
  },
  {
    id: 'answers',
    title: 'Answers questions',
    text: 'From your website, documents and notes.',
    more: says(['assistant-call'], 'She answers from what you have given her and nothing else. What she cannot find she does not make up: she says the team will confirm it, and the question comes to you to answer once, so she has it next time.'),
  },
  {
    id: 'books',
    // T-221: she moves or cancels a booked visit only on a call from the customer's own estimate page, so the
    // card promises booking, and says where a change is made
    title: 'Books visits',
    text: 'Straight into your calendar.',
    more: 'She offers the times that are free in your calendar and books the one the customer picks. Two customers are never given the same time. The customer gets an invite, and can change or cancel from it up to the cut-off you choose. A customer who calls her from their own estimate page can ask her to move or cancel their visit too.',
  },
  {
    id: 'passes',
    title: 'Passes it on properly',
    text: 'You get who, what and what to do next.',
    more: 'A call back, a message, a complaint, something urgent: you are told at once, with who it was, what they want in one line, how urgent it is, what she already did and what to do next. The customer is told when to expect you, and has it in writing. If it is still waiting four working hours later, you get one reminder.',
  },
]

export const MURPH_HOME = {
  /** The menu item */
  menu: ASSISTANT_NAME,
  heading: `Meet ${ASSISTANT_NAME}, your ${ASSISTANT_ROLE}.`,
  line: MURPH_LINE,
  /** T-220: the pre-made sample call (components/marketing/murph/DemoPlayer). The owner's two lines. */
  hear: {
    heading: `Hear ${ASSISTANT_NAME} take a call`,
    line: 'A sample call with a made-up business',
    player: {
      play: 'Play',
      pause: 'Pause',
      replay: 'Replay',
      captionsOn: 'Captions on',
      captionsOff: 'Captions off',
      soundOn: 'Sound on',
      soundOff: 'Sound off',
      before: `Press Play to hear her give a price, book a visit and pass a message on, as ${DEMO_BUSINESS_NAME}. The words appear here as they are said.`,
      whole: 'The whole call, in writing',
      caller: 'Caller',
      ended: 'That was a sample call with a made-up business. Nothing was booked, sent or passed to anyone.',
    },
  },
  /** The live demo (T-219), shown only where a deployment switches DEMO_LIVE on */
  demo: {
    heading: `Talk to ${ASSISTANT_NAME}`,
    line: `Ask her for a price, a visit, or to pass on a message. She answers as ${DEMO_BUSINESS_NAME}, a made-up business.`,
    sample: 'A sample call',
    sampleLine: `How a call with ${ASSISTANT_NAME} goes, as it is written down for the business.`,
  },
  notes: {
    heading: 'What you get from a call',
    line: 'Who called, what they want, what she already did, and what to do next.',
    label: 'A sample of what a business is sent',
  },
  pickTime: {
    heading: 'Then they pick a time. No phone tag.',
    line: 'A customer who accepts chooses an arrival time from what is free in your calendar.',
    screen: 'The time picker a customer sees: the soonest free arrival times as large choices.',
  },
  /** "Add it anywhere": her tile */
  tile: {
    title: `By voice, with ${ASSISTANT_NAME}`,
    text: 'Customers talk to her from your quote link, your website form and their estimate.',
    screen: `A call with ${ASSISTANT_NAME} on a phone: her name, the business she speaks for, and the buttons to mute and to end the call.`,
  },
  more: `More about ${ASSISTANT_NAME}`,
  /** The closing band's line */
  mission: `${PRODUCT_NAME} runs the customer side of your business. ${ASSISTANT_NAME} is the one your customers talk to.`,
} as const

/** A sample call's opening line, as she says it on every call */
export const murphSampleGreeting = (businessName: string): string => says(['assistant-call'], `Hello, I'm ${ASSISTANT_NAME}, ${businessName}'s AI assistant. How can I help?`)

/** The home page's three questions about her */
export const MURPH_FAQ: ReadonlyArray<{ q: string; a: string; link?: { href: string; label: string } }> = [
  {
    q: `Who is ${ASSISTANT_NAME}?`,
    a: says(['assistant-call', 'pricing-engine'], `${MURPH_WHO} She prices the job from your price list, answers questions about your business, books visits into your calendar, and passes on properly what she cannot finish herself. She always says that she is an AI assistant.`),
    link: { href: MURPH_PATH, label: `Meet ${ASSISTANT_NAME}` },
  },
  {
    q: 'Does she answer my phone?',
    a: 'Not yet. Your customers talk to her on the web: on your quote link, your website form and their estimate pages. Your own phone number is untouched.',
  },
  {
    q: 'Can she get prices wrong?',
    a: says(['assistant-call', 'pricing-engine'], 'Prices only ever come from your price list. The rules that price a written estimate price what she says on a call, and she calls it an estimate that you will confirm. Where your list has no price for something, she gives none and passes it to you.'),
  },
]

/** "Starter includes 30 minutes a month and Pro 120.", and the free start's own */
export function murphMinutes(plans: readonly PlanDefinition[]): { plans: Array<{ name: string; minutes: number }>; free: string } {
  return {
    plans: plans.map((plan) => ({ name: plan.name, minutes: plan.assistantMinutes ?? ASSISTANT.otherPlanMinutes })),
    free: `The free start includes ${ASSISTANT.freeMinutesTotal} minutes in all, to try her with real customers.`,
  }
}

/** Her own page */
export const MURPH_PAGE = {
  meta: {
    title: `${ASSISTANT_NAME}, your ${ASSISTANT_ROLE} — ${PRODUCT_NAME}`,
    // T-223: a description is under 155 characters (lib/marketing/site-pages.ts), so it is who she is, in the owner's
    // one sentence. What she does was its second sentence; her page and Home's questions still say it.
    description: MURPH_WHO,
  },
  hero: {
    title: `Meet ${ASSISTANT_NAME}, your ${ASSISTANT_ROLE}.`,
    line: "She doesn't just take messages. She takes care of them.",
    lead: MURPH_LINE,
  },
  does: { heading: 'What she does' },
  learns: {
    heading: says(['assistant-call'], 'How she learns your business'),
    steps: [
      { title: 'You give her what you have', text: says(['assistant-call'], 'Your website address, your documents, and notes in your own words. She reads them.') },
      { title: says(['assistant-call'], 'She shows you what she learned'), text: says(['assistant-call'], 'Short facts, each with where it came from: your hours, your areas, how you work. You change or delete anything that is wrong.') },
      { title: 'You confirm it', text: says(['assistant-call'], 'Nothing is used on a call until you confirm it. Once a month she reads your website again, and asks you about anything new.') },
    ],
  },
  rules: {
    heading: 'Her rules',
    items: [
      { title: 'Prices only from your price list', text: says(['assistant-call', 'pricing-engine'], 'She never works a price out herself and never rounds one. No price in your list means no price on the call.') },
      { title: says(['assistant-call'], 'She says she is an AI assistant'), text: says(['assistant-call'], 'When she greets a caller, and whenever she is asked. She speaks as one of your team, and never as a person.') },
      { title: 'She passes on what she cannot do', text: 'She does not guess and does not promise for you. What she cannot finish comes to you with what to do next.' },
      { title: 'Calls are transcribed, not recorded', text: 'No audio is kept. The written call and her notes are yours to see, and are deleted after 90 days.' },
    ],
  },
  reach: {
    heading: 'How customers reach her',
    items: [
      { title: 'Your quote link', text: 'The link you share, and the QR code on your van. It opens on what a customer can do: get a price, talk to her, book a visit.' },
      { title: 'Your website form', text: 'The same choices, inside your own website.' },
      { title: 'Their estimate', text: 'A customer looking at an estimate can ask her about it, line by line.' },
    ],
  },
  minutes: { heading: 'Minutes on each plan', line: 'A minute is counted only while she is on a call. A call under way is never cut off when they run out: after it, customers are offered a call back from you.' },
  next: {
    heading: 'What she will do next',
    items: [
      { title: 'Job updates', text: 'Keeping your customers updated on their job, so they do not have to ask.' },
      { title: 'Phone numbers', text: 'A number your customers can ring to reach her.' },
    ],
  },
  closing: { heading: `Put ${ASSISTANT_NAME} to work for your customers.` },
} as const
