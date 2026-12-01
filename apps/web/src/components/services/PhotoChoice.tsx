'use client'

/**
 * T-223 (B2): the service editor's photo settings ("Scope & Photos").
 *
 * One plain choice, "Photos: Optional / Required", and for Required how many. Photos are optional
 * unless the business says otherwise. Where a price can come from nowhere but a measurement of
 * the photos, Optional cannot be saved as things are: the card says which price, and offers the
 * two ways out (add a question for that quantity, or make photos required). The rule is the
 * shared one the save routes apply (packages/shared/src/photo-need.ts).
 */
import { MAX_PHOTOS_REQUIRED, PHOTOS_OPTIONAL_LABEL, PHOTOS_REQUIRED_LABEL, photosRequired } from '@qolumns/shared'

export interface PhotoSettings {
  minPhotos: number
  maxPhotos: number
}

const CHOICES = [
  { required: false, label: PHOTOS_OPTIONAL_LABEL, help: 'A customer can send a request without any photos. The price comes from their answers.' },
  { required: true, label: PHOTOS_REQUIRED_LABEL, help: 'A customer must add photos before they can send a request.' },
] as const

export function PhotoChoice<M extends PhotoSettings>({
  media,
  onChange,
  problem,
  onAddQuestion,
}: {
  media: M
  onChange: (next: M) => void
  /** Why Optional cannot be saved as things are (one sentence), or null */
  problem: string | null
  /** Adds the question that lets a customer give the measured quantity themselves */
  onAddQuestion: () => void
}) {
  const required = media.minPhotos > 0
  const setRequired = (next: boolean) => {
    const minPhotos = next ? Math.max(1, media.minPhotos) : 0
    onChange({ ...media, minPhotos, maxPhotos: Math.max(media.maxPhotos, minPhotos, 1) })
  }
  return (
    <div className="space-y-4" data-testid="photo-choice">
      <fieldset>
        <legend className="mb-1.5 block text-sm font-medium text-text-primary">Photos</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {CHOICES.map((choice) => (
            <label
              key={choice.label}
              className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition ${
                required === choice.required ? 'border-primary bg-mint/40' : 'border-border bg-background hover:border-border-strong'
              }`}
            >
              <input
                type="radio"
                name="photosChoice"
                data-testid={choice.required ? 'photos-required-choice' : 'photos-optional-choice'}
                checked={required === choice.required}
                onChange={() => setRequired(choice.required)}
                className="mt-0.5 h-4 w-4 border-border text-primary"
              />
              <span>
                <span className="block text-sm font-medium text-text-primary">{choice.label}</span>
                <span className="mt-0.5 block text-xs text-text-muted">{choice.help}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {problem && (
        <div className="rounded-lg border border-tertiary-line bg-background p-4" role="group" aria-label="Photos are needed for a price" data-testid="photo-needed">
          <p className="text-sm text-text-primary">{problem}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={onAddQuestion} data-testid="photo-add-question" className="inline-flex min-h-11 items-center rounded-lg border border-field bg-white px-4 text-sm font-medium text-text-primary hover:bg-surface focus:outline-none focus:ring-2">
              Add a question for it
            </button>
            <button type="button" onClick={() => setRequired(true)} data-testid="photo-make-required" className="inline-flex min-h-11 items-center rounded-lg border border-field bg-white px-4 text-sm font-medium text-text-primary hover:bg-surface focus:outline-none focus:ring-2">
              Make photos required
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4">
        {required && (
          <div>
            <label htmlFor="photos-required" className="mb-1 block text-sm font-medium text-text-secondary">
              How many, at least
            </label>
            <input
              id="photos-required"
              data-testid="photos-required"
              type="number"
              min={1}
              max={MAX_PHOTOS_REQUIRED}
              value={media.minPhotos}
              onChange={(e) => {
                // 1 to 8 while photos are required, and never more than the most a customer may add
                const count = Math.max(1, photosRequired(e.target.value, 1))
                onChange({ ...media, minPhotos: count, maxPhotos: Math.max(media.maxPhotos, count, 1) })
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
              aria-describedby="photos-required-hint"
              className="w-full rounded-lg border border-field bg-background px-3.5 py-2.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
            />
          </div>
        )}
        <div>
          <label htmlFor="photos-most" className="mb-1 block text-sm font-medium text-text-secondary">
            Most photos a customer may add
          </label>
          <input
            id="photos-most"
            type="number"
            min={1}
            max={20}
            value={media.maxPhotos}
            onChange={(e) => onChange({ ...media, maxPhotos: Math.max(parseInt(e.target.value) || 8, media.minPhotos, 1) })}
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
            className="w-full rounded-lg border border-field bg-background px-3.5 py-2.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
          />
        </div>
      </div>
      <p id="photos-required-hint" className="text-xs text-text-muted" data-testid="photos-hint">
        {required
          ? `A customer must add at least ${media.minPhotos} photo${media.minPhotos > 1 ? 's' : ''} before they can send a request.`
          : 'Photos are optional: a customer can send a request without any, and the price comes from their answers.'}
      </p>
    </div>
  )
}
