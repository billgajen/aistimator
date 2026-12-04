import type { WebsiteLook } from '@/lib/embed-snippet'

/**
 * T-227: one short loop at the top of "Add to your website": copy, paste, and the button appears on the site.
 * Plain CSS, six seconds, still (the last frame) for anyone who asks for reduced motion.
 * T-228: its words and picture follow the look chosen below it (a button on every page, a form in
 * the page, or a link on the business's own button).
 */
const WORDS: Record<WebsiteLook, { copy: string; chip: string; text: string }> = {
  floating: { copy: 'Copy code', chip: '<script …>', text: 'Paste it once into your website. Your quote button appears on every page.' },
  inline: { copy: 'Copy code', chip: '<div …>', text: 'Paste it where the form should go. Your quote form appears right there.' },
  link: { copy: 'Copy link', chip: 'https://…', text: 'Put the link on a button of your own. It opens your quote page.' },
}
const CSS = `
.pl-copy{animation:pl-copy 6s infinite}
.pl-chip{animation:pl-chip 6s infinite}
.pl-show{animation:pl-show 6s infinite}
@keyframes pl-copy{0%,8%{transform:scale(1)}12%{transform:scale(.92)}16%,100%{transform:scale(1)}}
@keyframes pl-chip{0%,14%{opacity:0;transform:translate(-40px,0)}24%{opacity:1;transform:translate(-40px,0)}42%,58%{opacity:1;transform:translate(0,0)}66%,100%{opacity:0;transform:translate(0,0)}}
@keyframes pl-show{0%,58%{opacity:0;transform:translateY(6px)}68%,94%{opacity:1;transform:translateY(0)}100%{opacity:0}}
@media (prefers-reduced-motion:reduce){.pl-copy,.pl-chip{animation:none}.pl-chip{opacity:0}.pl-show{animation:none;opacity:1}}
`

export function PasteLoop({ look = 'floating' }: { look?: WebsiteLook }) {
  const words = WORDS[look]
  return (
    <div className="flex items-center gap-4 rounded-xl bg-mist p-4" aria-hidden="true" data-testid="paste-loop" data-look={look}>
      <style>{CSS}</style>
      <div className="flex shrink-0 flex-col items-center gap-1">
        <span className="pl-copy inline-flex items-center rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-on-primary">{words.copy}</span>
        <span className="text-[11px] text-text-muted">1. Copy</span>
      </div>
      <div className="relative h-20 min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-white">
        <div className="flex h-3.5 items-center gap-1 border-b border-border bg-background px-1.5">
          <span className="h-1 w-1 rounded-full bg-field" />
          <span className="h-1 w-1 rounded-full bg-field" />
          <span className="h-1 w-1 rounded-full bg-field" />
        </div>
        <div className="space-y-1 p-2">
          <div className="h-1.5 w-1/3 rounded-sm bg-border" />
          <div className="h-1.5 w-2/3 rounded-sm bg-border" />
          <div className="h-1.5 w-1/2 rounded-sm bg-border" />
        </div>
        <span className="pl-chip absolute left-1/2 top-7 rounded-sm bg-text-primary px-2 py-1 font-mono text-[10px] text-background">{words.chip}</span>
        {look === 'floating' && <span className="pl-show absolute bottom-2 right-2 rounded-full bg-primary px-2.5 py-1 text-[10px] font-semibold text-on-primary">Get an instant quote</span>}
        {look === 'inline' && (
          <span className="pl-show absolute inset-x-6 bottom-2 rounded-md border border-border bg-background p-1.5">
            <span className="block h-1.5 w-1/2 rounded-sm bg-border" />
            <span className="mt-1 block h-3 w-full rounded-sm bg-white ring-1 ring-border" />
            <span className="mt-1 block h-3 w-16 rounded-full bg-primary" />
          </span>
        )}
        {look === 'link' && <span className="pl-show absolute bottom-3 left-2 rounded-full bg-primary px-2.5 py-1 text-[10px] font-semibold text-on-primary">Get a quote</span>}
      </div>
      <p className="hidden max-w-[11rem] text-sm text-text-secondary sm:block" data-testid="paste-loop-text">{words.text}</p>
    </div>
  )
}
