/**
 * T-218: her new name, the "Assistant" menu item, and the start screen's new rule and look.
 *   name     the earlier name is nowhere in the repo but the history (the CHANGELOG, old tickets)
 *   label    the menu label is built from her name
 *   menu     the item is always on the danger-light ground, until it is the selected item
 *            (T-229: replaced by the owner: no ground; the icon sits in a small filled accent circle)
 *   rule     two of estimate, talk and visit make a start screen; "Ask about my quote" never does
 *   layout   large cards: 96 px and more, a 40 px mark, a bold 20 px title, a column of 560 px
 */
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, resolve } from 'path'
import { describe, expect, it } from 'vitest'
import { ASSISTANT_MENU_LABEL, ASSISTANT_NAME, QUOTE_TURN_COPY, assistantNotice, assistantPlanLine } from '@qolumns/shared'
import { NAV_ICON_HIGHLIGHTED, NAV_ICON_MARK, NAV_ICON_MARK_TOKENS, NAV_ICON_REST, NAV_ICON_SELECTED, NAV_ITEM_REST, NAV_ITEM_SELECTED, NAV_ITEM_TOKENS, navIconClass, navItemClass } from '@/components/dashboard/nav-style'
import { START_LAYOUT, START_PRESENCE, startLayout } from '@/components/embed/start-layout'
import { contrastRatio } from '@/lib/color'
import { ASK_WORDS, START_CHOICES, START_LINE, START_WORDS, hasStartScreen, isStartChoice, isStartPick, offersAsk, opensOnStart, startAnswer, startChoices } from '@/lib/start-screen'

const ROOT = resolve(__dirname, '../../../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

describe('T-218 her name is Murph, everywhere', () => {
  it('the constant, and what is built from it', () => {
    expect(ASSISTANT_NAME).toBe('Murph')
    expect(START_WORDS.talk.title(ASSISTANT_NAME)).toBe('Talk to Murph')
    expect(assistantNotice('Harlow Works')).toBe("Murph is Harlow Works's AI assistant. Calls are transcribed so Harlow Works can follow up.")
    expect(assistantPlanLine(30)).toBe("30 minutes a month of Murph, who answers your customers' calls on the web")
  })

  it('the earlier name is nowhere but the history: the CHANGELOG and the old ticket notes', () => {
    // written in two halves, so that this file is not itself a place the earlier name is typed
    const earlier = new RegExp(['ou', 'mn'].join(''), 'i')
    const allowed = (file: string) => file === 'Docs/CHANGELOG.md' || file.startsWith('tickets/')
    const skipDir = new Set(['node_modules', '.git', '.next', '.checks', '.vercel', '.wrangler', '.expo', '.turbo', 'dist', 'build', 'results', 'coverage', 'ios', 'android', 'Pods'])
    const text = /\.(ts|tsx|mts|mjs|cjs|js|jsx|json|md|mdx|sql|toml|html|css|txt|sh|yml|yaml|example)$/
    const found: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(join(ROOT, dir))) {
        const file = dir ? `${dir}/${name}` : name
        const stat = statSync(join(ROOT, file))
        if (stat.isDirectory()) {
          if (!skipDir.has(name)) walk(file)
        } else if (text.test(name) && name !== 'pnpm-lock.yaml' && stat.size < 4_000_000 && !allowed(file) && (earlier.test(name) || earlier.test(read(file)))) found.push(file)
      }
    }
    walk('')
    expect(found).toEqual([])
    // and the history does keep it (so this test is looking for the right word)
    expect(earlier.test(read('Docs/CHANGELOG.md'))).toBe(true)
  })

  it('she is told her name as it is written: no other spelling of it is anywhere in her instructions', () => {
    // heard on a real local call (real-call-t218.mts): one syllable, rhyming with "surf", with the name as written
    const dir = 'apps/web/src/lib/assistant'
    for (const name of readdirSync(join(ROOT, dir))) {
      if (!/\.ts$/.test(name)) continue
      expect(read(`${dir}/${name}`), name).not.toMatch(/\b(Murf|Murphy|Morph)\b/)
    }
  })
})

describe('T-218 the menu item is "Assistant Murph"', () => {
  it('the label is built from her name, in one place', () => {
    expect(ASSISTANT_MENU_LABEL).toBe('Assistant Murph')
    expect(ASSISTANT_MENU_LABEL).toBe(`Assistant ${ASSISTANT_NAME}`)
    expect(read('packages/shared/src/assistant.ts')).toContain('export const ASSISTANT_MENU_LABEL = `Assistant ${ASSISTANT_NAME}`')
    expect(QUOTE_TURN_COPY.menu.assistant).toBe(ASSISTANT_MENU_LABEL)
    // the menu draws the shared label and marks this one item out
    const layout = read('apps/web/src/app/(dashboard)/layout.tsx')
    expect(layout).toContain("{ key: 'assistant', href: '/app/assistant', label: M.assistant, icon: AssistantIcon, optional: 'assistant', highlighted: true },")
    expect(layout.match(/highlighted: true/g)).toHaveLength(1)
    expect(layout).not.toContain('Assistant Murph')
  })

  // T-229 (the owner's decision, 4 Dec 2026): no pink ground any more; only the mic icon sits in a small filled accent circle
  it('drawn like every other item; only its icon is marked, in a small accent circle, selected or not', () => {
    expect(navItemClass({ active: false, highlighted: true })).toBe(navItemClass({ active: false }))
    expect(navItemClass({ active: false, highlighted: true })).not.toContain('danger')
    expect(navIconClass({ active: false, highlighted: true })).toContain(NAV_ICON_HIGHLIGHTED)
    expect(navIconClass({ active: true, highlighted: true })).toContain(NAV_ICON_HIGHLIGHTED)
    expect(NAV_ICON_MARK).toContain('rounded-full')
    expect(NAV_ICON_MARK).toContain('bg-accent')
    // selected: exactly what every other selected item has
    const selected = navItemClass({ active: true, highlighted: true })
    expect(selected).toBe(navItemClass({ active: true }))
    expect(selected).toContain(NAV_ITEM_SELECTED)
    expect(navIconClass({ active: true })).toContain(NAV_ICON_SELECTED)
    // every other item is as it was
    expect(navItemClass({ active: false })).toContain(NAV_ITEM_REST)
    expect(navIconClass({ active: false })).toContain(NAV_ICON_REST)
    // one component draws the item on the desktop panel and in the phone menu, and the circle only round the highlighted icon
    const layout = read('apps/web/src/app/(dashboard)/layout.tsx')
    expect(layout).toContain('className={navItemClass({ active, highlighted: item.highlighted })}')
    expect(layout.match(/navItemClass\(/g)).toHaveLength(1)
    expect(layout).toContain('<span className={NAV_ICON_MARK} data-testid="nav-mark">')
    expect(layout).not.toContain('danger-light')
  })

  it('text and icon are readable on it (4.5:1), from the tokens themselves; no new colour', () => {
    const css = read('apps/web/src/app/globals.css')
    const token = (name: string) => new RegExp(`--color-${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(css)![1]!
    for (const [state, [text, icon, ground]] of Object.entries(NAV_ITEM_TOKENS)) {
      expect(contrastRatio(token(text), token(ground)), `${state} text`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(token(icon), token(ground)), `${state} icon`).toBeGreaterThanOrEqual(4.5)
    }
    // T-229: the icon on its circle
    expect(contrastRatio(token(NAV_ICON_MARK_TOKENS[0]), token(NAV_ICON_MARK_TOKENS[1])), 'icon on its circle').toBeGreaterThanOrEqual(4.5)
    // the classes are the tokens the test measured
    expect(NAV_ICON_HIGHLIGHTED).toBe('text-on-accent')
    expect(read('apps/web/src/components/dashboard/nav-style.ts')).not.toMatch(/#[0-9A-Fa-f]{3,6}\b/)
    // the count has its own ground, so it reads the same on both
    expect(read('apps/web/src/app/(dashboard)/layout.tsx')).toContain('className={`figure rounded-full px-2 py-0.5 text-xs font-semibold ${NEEDS_YOU_MARK}`}')
  })
})

describe('T-218 the start screen rule: two of estimate, talk and visit', () => {
  it('"Ask about my quote" is not a choice, and a sent quote alone never makes a screen', () => {
    expect([...START_CHOICES]).toEqual(['estimate', 'talk', 'visit'])
    expect(isStartChoice('ask')).toBe(false)
    // only the form, and quotes sent: no screen; the page is told only that the link is offered
    const alone = startAnswer({ assistant: false, visit: false, sentQuotes: true })
    expect(alone).toEqual({ choices: ['estimate'], ask: true })
    expect(hasStartScreen(alone!.choices)).toBe(false)
    expect(opensOnStart(alone, {})).toBe(false)
    expect(offersAsk(alone, {})).toBe(true)
    // only the form, and no quote sent yet: nothing is told at all (the page and its answer are what they always were)
    expect(startAnswer({ assistant: false, visit: false, sentQuotes: false })).toBeNull()
  })

  it('two of the three make a screen, with or without a quote sent', () => {
    for (const sentQuotes of [false, true]) {
      const talk = startAnswer({ assistant: true, visit: false, sentQuotes }, { assistant: { engine: 'gemini' } })!
      expect(talk.choices).toEqual(['estimate', 'talk'])
      expect(opensOnStart(talk, {})).toBe(true)
      const visit = startAnswer({ assistant: false, visit: true, sentQuotes }, { visit: { minutes: 45 } })!
      expect(visit.choices).toEqual(['estimate', 'visit'])
      expect(visit.visit).toEqual({ minutes: 45 })
      expect(opensOnStart(visit, {})).toBe(true)
      const all = startAnswer({ assistant: true, visit: true, sentQuotes }, { assistant: { engine: 'gemini' }, visit: { minutes: 60 } })!
      expect(all.choices).toEqual(['estimate', 'talk', 'visit'])
      // the link is offered exactly when a quote has been sent
      expect('ask' in all).toBe(sentQuotes)
      expect(offersAsk(all, {})).toBe(sentQuotes)
    }
    expect(startChoices({ assistant: true, visit: true })[0]).toBe('estimate')
  })

  it('the link is a real visitor\'s: never on the demo, a business trying its own form, or the conversation', () => {
    const start = startAnswer({ assistant: false, visit: false, sentQuotes: true })
    expect(offersAsk(start, { demo: true })).toBe(false)
    expect(offersAsk(start, { ownTest: true })).toBe(false)
    expect(offersAsk(start, { mode: 'conversational' })).toBe(false)
    // a link to one service is still the form: the link is under it
    expect(offersAsk(start, { serviceId: 'svc_a' })).toBe(true)
    expect(offersAsk(null, {})).toBe(false)
    expect(offersAsk({ choices: ['estimate', 'visit'] }, {})).toBe(false)
  })

  it('the link is small text under the cards and under the form; the same email flow, and still counted', () => {
    expect(ASK_WORDS).toEqual({ link: 'Already have a quote?', title: 'Ask about my quote' })
    expect(START_LINE).toBe('How can we help today?')
    const screen = read('apps/web/src/components/embed/StartScreen.tsx')
    expect(screen).toContain("{start.ask && <AskLink onAsk={() => onChoose('ask')} className=\"mt-4\" />}")
    expect(screen).toContain('data-testid="ask-link"')
    expect(screen).toContain("fetch('/api/public/ask-quote'")
    const widget = read('apps/web/src/components/embed/EstimateWidget.tsx')
    expect(widget).toContain("const askOffered = offersAsk(widgetData?.start, { serviceId, mode: displayMode, demo: isDemo, ownTest })")
    expect(widget).toContain("{askOffered && view === 'form' && step !== 'loading' && step !== 'error' && step !== 'success' && step !== 'submitting' && (")
    // Back from it leads to the form when there is no screen
    expect(widget).toContain("const home: StartView = start ? 'start' : 'form'")
    expect(isStartPick('ask')).toBe(true)
    expect(isStartPick('estimate')).toBe(true)
    expect(isStartPick('pay')).toBe(false)
  })
})

describe('T-218 the start screen is large, bold choices', () => {
  it('each card: 96 px and more, a 40 px mark, a bold 20 px title, one line', () => {
    expect(START_LAYOUT.cardOther).toContain('min-h-[96px]')
    // the estimate is the taller one, filled in the business's colour; the others are outlined
    expect(START_LAYOUT.cardFirst).toContain('min-h-[112px]')
    expect(START_LAYOUT.cardFirst).toContain('bg-primary text-on-primary')
    expect(START_LAYOUT.cardOther).toContain('border-field bg-white')
    expect(START_LAYOUT.card).toContain('border-2')
    // one least height on each element (two would fight)
    expect(START_LAYOUT.card).not.toContain('min-h-')
    expect(START_LAYOUT.mark).toContain('h-10 w-10')
    expect(START_LAYOUT.title).toContain('text-xl')
    expect(START_LAYOUT.title).toContain('font-bold')
    // a keyboard's focus is shown
    expect(START_LAYOUT.card).toContain('focus-visible:ring-2')
  })

  it('a centred column no wider than 560 px; four choices would sit two by two', () => {
    for (const count of [2, 3]) {
      expect(startLayout(count).width).toBe('mx-auto w-full max-w-[560px]')
      expect(startLayout(count).list).toBe('grid grid-cols-1 gap-3 sm:gap-4')
    }
    expect(startLayout(4).list).toContain('sm:grid-cols-2')
    expect(startLayout(4).list).toContain('grid-cols-1')
  })

  it('the classes live where Tailwind looks for them', () => {
    // a class written only under src/lib is never made: the layout and the menu styles are under src/components
    const config = read('apps/web/tailwind.config.ts')
    expect(config).toContain("'./src/components/**/*.{js,ts,jsx,tsx,mdx}'")
    expect(config).not.toContain('./src/lib/')
    expect(read('apps/web/src/lib/start-screen.ts')).not.toMatch(/min-h-\[|max-w-\[|rounded-|bg-primary/)
  })

  it('the screen: logo and name at the top, one line, the cards, and it sits in the upper middle of the quote link page', () => {
    const screen = read('apps/web/src/components/embed/StartScreen.tsx')
    expect(screen).toContain('data-testid="start-logo"')
    expect(screen).toContain('data-testid="start-heading"')
    expect(screen).toContain('<p id="start-line"')
    expect(screen).toContain('aria-labelledby="start-line"')
    expect(screen).toContain("<button type=\"button\" onClick={() => onChoose(choice)} className={`h-full ${START_LAYOUT.card} ${first ? START_LAYOUT.cardFirst : START_LAYOUT.cardOther}`}")
    const widget = read('apps/web/src/components/embed/EstimateWidget.tsx')
    // two parts of the free height above, three below; only on the quote link page (a frame is as tall as its content)
    // T-219: upper-middle on a phone still; from 640 px the block is in the middle of the screen (START_PRESENCE)
    expect(widget).toContain('{showChoices && hosted && <div className={START_PRESENCE.above} aria-hidden="true" />}')
    expect(widget).toContain('{showChoices && hosted && <div className={START_PRESENCE.below} aria-hidden="true" />}')
    expect([START_PRESENCE.above, START_PRESENCE.below]).toEqual(['flex-[2] sm:flex-1', 'flex-[3] sm:flex-1'])
    // the choices stand on the page itself, not in the form's small card
    expect(widget).toContain("className={showChoices ? `w-full pb-2 ${START_PRESENCE.over}` : 'bg-white pb-2 sm:mx-auto sm:max-w-xl sm:overflow-hidden sm:rounded-3xl sm:border sm:border-border sm:shadow-warm-lg'}")
  })
})
