'use client'

import { useState, useEffect, useMemo } from 'react'
import { AmountSymbol, amountBoxPadding } from '@/components/services/AmountSymbol'
import { linesNeverCharged } from '@/lib/service-questions'
import { isMeasuredLine, linkWordsOf, optionalNumberQuestions, withChargedOn } from '@qolumns/shared'
import { ChargedOnChoice } from '@/components/services/ChargedOnChoice'
import { SCAN_FILL_CHOICES, stepScanMeasure, stepTakesScan, withStepScanMeasure, type WorkStepConfig, type ExpectedSignalConfig, type SuggestedField, type ScanMeasure, type UnitSystem } from '@qolumns/shared'

/**
 * Work Step Editor Component
 *
 * Allows editing of work steps configuration for a service.
 * Each work step represents a distinct billable operation.
 *
 * Features:
 * - Auto-linking: Suggests matching questions based on step name keywords
 * - Smart defaults: Auto-selects if only one number question exists
 * - Simple UI: "Multiply by" dropdown instead of technical "quantity source"
 * - Advanced mode: Hidden by default, shows AI signal option for edge cases
 */

interface WorkStepEditorProps {
  workSteps: WorkStepConfig[]
  onChange: (steps: WorkStepConfig[]) => void
  /** Available signals that can be used as triggers */
  expectedSignals?: ExpectedSignalConfig[]
  /** Customer questions (form fields) for displaying labels in trigger dropdown */
  suggestedFields?: SuggestedField[]
  /** T-194: the line's "When you scan on site, fill this from:" setting is stored on these signals */
  onExpectedSignalsChange?: (signals: ExpectedSignalConfig[]) => void
  /** T-194: the business's units, for a scanned area or length the signal has no unit for */
  unitSystem?: UnitSystem
  /** T-201: the business's own currency symbol, for the amount box and the line's summary */
  currencySymbol?: string
}

const COST_TYPES: { value: WorkStepConfig['costType']; label: string; description: string }[] = [
  { value: 'fixed', label: 'Fixed Amount', description: 'Same price every time' },
  { value: 'per_unit', label: 'Per Unit', description: 'Price × quantity' },
  { value: 'per_hour', label: 'Per Hour', description: 'Hourly rate × hours' },
]

const OPERATORS: { value: string; label: string }[] = [
  { value: 'exists', label: 'Has any value' },
  { value: 'equals', label: 'Equals' },
  { value: 'gt', label: 'Greater than' },
  { value: 'gte', label: 'At least' },
  { value: 'lt', label: 'Less than' },
  { value: 'lte', label: 'At most' },
]

// Common keywords to match step names with questions
const KEYWORD_MAPPINGS: Record<string, string[]> = {
  bedroom: ['bedroom', 'bedrooms', 'bed', 'beds', 'room'],
  bathroom: ['bathroom', 'bathrooms', 'bath', 'baths', 'restroom'],
  kitchen: ['kitchen', 'kitchens'],
  floor: ['floor', 'floors', 'sqft', 'square', 'footage', 'area', 'sq ft'],
  window: ['window', 'windows'],
  room: ['room', 'rooms'],
  hour: ['hour', 'hours', 'time'],
  employee: ['employee', 'employees', 'staff', 'people', 'person', 'workers'],
  server: ['server', 'servers', 'computer', 'computers', 'device', 'devices'],
  car: ['car', 'cars', 'vehicle', 'vehicles'],
  item: ['item', 'items', 'unit', 'units', 'piece', 'pieces'],
}

function generateId(): string {
  return `step_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
}

/**
 * Find a matching question for a step name using keyword matching
 */
function findMatchingQuestion(stepName: string, questions: SuggestedField[]): SuggestedField | null {
  if (!stepName || questions.length === 0) return null

  const nameLower = stepName.toLowerCase()

  // Check each question for keyword matches
  for (const question of questions) {
    if (question.type !== 'number') continue

    const labelLower = question.label.toLowerCase()

    // Direct substring match
    if (nameLower.includes(labelLower) || labelLower.includes(nameLower)) {
      return question
    }

    // Check keyword mappings
    for (const [, keywords] of Object.entries(KEYWORD_MAPPINGS)) {
      const nameHasKeyword = keywords.some(kw => nameLower.includes(kw))
      const labelHasKeyword = keywords.some(kw => labelLower.includes(kw))

      if (nameHasKeyword && labelHasKeyword) {
        return question
      }
    }
  }

  return null
}

/**
 * Get the display value for the "multiply by" dropdown
 */
function getMultiplyByValue(step: WorkStepConfig): string {
  if (!step.quantitySource) return ''

  switch (step.quantitySource.type) {
    case 'form_field':
      return step.quantitySource.fieldId ? `field:${step.quantitySource.fieldId}` : ''
    case 'constant':
      return `fixed:${step.quantitySource.value || 1}`
    case 'ai_signal':
      return `ai:${step.quantitySource.signalKey || ''}`
    case 'derived': {
      // T-204: "each additional …" is the answer minus 1; any other formula is shown as it is
      const extra = eachAdditionalField(step)
      return extra ? `extra:${extra}` : step.quantitySource.formula ? 'formula' : ''
    }
    default:
      return ''
  }
}

/** T-204: the question a line counts "minus one" of (formula `max(0, question - 1)`), or null */
function eachAdditionalField(step: WorkStepConfig): string | null {
  if (step.quantitySource?.type !== 'derived' || !step.quantitySource.formula) return null
  return /^\s*max\(\s*0\s*,\s*([A-Za-z_][A-Za-z0-9_]*)\s*-\s*1\s*\)\s*$/.exec(step.quantitySource.formula)?.[1] ?? null
}

export function WorkStepEditor({
  workSteps,
  onChange,
  expectedSignals = [],
  suggestedFields = [],
  onExpectedSignalsChange,
  unitSystem = 'metric',
  currencySymbol = '$',
}: WorkStepEditorProps) {
  // Build a map from signal key to question label for display
  const signalToLabel = new Map<string, string>()
  suggestedFields.forEach((field) => {
    if (field.mapsToSignal && field.label) {
      signalToLabel.set(field.mapsToSignal, field.label)
    }
    if (field.fieldId && field.label) {
      signalToLabel.set(field.fieldId, field.label)
    }
  })

  const [expandedStep, setExpandedStep] = useState<string | null>(null)
  const [showAdvanced, setShowAdvanced] = useState<Record<string, boolean>>({})
  const [autoLinkSuggestions, setAutoLinkSuggestions] = useState<Record<string, SuggestedField | null>>({})

  // Number questions available for linking. Memoized — a fresh filter array every
  // render made the effect below re-fire endlessly ("Maximum update depth exceeded",
  // found during live verification)
  const numberQuestions = useMemo(
    () => suggestedFields.filter(f => f.type === 'number'),
    [suggestedFields]
  )

  // T-204: the optional number questions; one left empty counts as 0, never 1
  const optionalNumbers = useMemo(() => optionalNumberQuestions(suggestedFields, workSteps), [suggestedFields, workSteps])

  // Update auto-link suggestions when step names change
  useEffect(() => {
    const suggestions: Record<string, SuggestedField | null> = {}
    workSteps.forEach(step => {
      if ((step.costType === 'per_unit' || step.costType === 'per_hour') && !step.quantitySource) {
        suggestions[step.id] = findMatchingQuestion(step.name, numberQuestions)
      }
    })
    setAutoLinkSuggestions(suggestions)
  }, [workSteps, numberQuestions])

  const addStep = () => {
    const newStep: WorkStepConfig = {
      id: generateId(),
      name: '',
      description: '',
      costType: 'fixed',
      defaultCost: 25,
      optional: false,
    }
    onChange([...workSteps, newStep])
    setExpandedStep(newStep.id)
  }

  const removeStep = (id: string) => {
    onChange(workSteps.filter((s) => s.id !== id))
    if (expandedStep === id) setExpandedStep(null)
  }

  const updateStep = (id: string, updates: Partial<WorkStepConfig>) => {
    onChange(
      workSteps.map((s) =>
        s.id === id ? { ...s, ...updates } : s
      )
    )
  }

  const moveStep = (index: number, direction: 'up' | 'down') => {
    const newIndex = direction === 'up' ? index - 1 : index + 1
    if (newIndex < 0 || newIndex >= workSteps.length) return
    const newSteps = [...workSteps]
    const removed = newSteps.splice(index, 1)[0]
    if (!removed) return
    newSteps.splice(newIndex, 0, removed)
    onChange(newSteps)
  }

  /**
   * Handle "multiply by" dropdown change
   */
  const handleMultiplyByChange = (stepId: string, value: string) => {
    if (!value) {
      updateStep(stepId, { quantitySource: undefined })
      return
    }

    const parts = value.split(':')
    const type = parts[0]
    const rest = parts[1] || ''

    switch (type) {
      case 'formula':
        // the line's own formula stays as it is
        break
      case 'extra':
        // T-204: "each additional": the answer minus 1, never below 0
        updateStep(stepId, {
          quantitySource: { type: 'derived', formula: `max(0, ${rest} - 1)` },
        })
        break
      case 'field':
        updateStep(stepId, {
          // T-204: an optional number left empty counts as 0, never 1
          quantitySource: { type: 'form_field', fieldId: rest, ...(optionalNumbers.has(rest) && { missingMeansZero: true }) },
        })
        break
      case 'fixed':
        updateStep(stepId, {
          quantitySource: { type: 'constant', value: parseInt(rest) || 1 },
        })
        break
      case 'ai':
        updateStep(stepId, {
          quantitySource: { type: 'ai_signal', signalKey: rest },
        })
        break
    }
  }

  /**
   * Accept auto-link suggestion
   */
  const acceptAutoLink = (stepId: string, question: SuggestedField) => {
    updateStep(stepId, {
      quantitySource: { type: 'form_field', fieldId: question.fieldId, ...(optionalNumbers.has(question.fieldId) && { missingMeansZero: true }) },
    })
    setAutoLinkSuggestions(prev => ({ ...prev, [stepId]: null }))
  }

  return (
    <div className="space-y-3">
      {workSteps.length === 0 ? (
        <div className="rounded-xl border-2 border-dashed border-border p-4 text-center">
          <p className="text-sm text-text-muted">No pricing items defined yet</p>
          <p className="mb-2 text-xs text-text-muted">
            Add items that will appear as lines on your quote
          </p>
          <button
            type="button"
            onClick={addStep}
            className="mt-2 text-sm font-medium text-primary hover:text-primary"
          >
            Add your first line item
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {workSteps.map((step, index) => {
            const suggestion = autoLinkSuggestions[step.id]
            const hasQuantityIssue = (step.costType === 'per_unit' || step.costType === 'per_hour') && !step.quantitySource
            // T-201: ticked "Only include when…" with no question and no quantity: the engine never charges it
            const neverCharged = linesNeverCharged([step]).length > 0

            return (
              <div
                key={step.id}
                className={`rounded-xl border bg-surface ${hasQuantityIssue ? 'border-tertiary-line' : 'border-border'}`}
              >
                {/* Step Header */}
                <div
                  className="flex cursor-pointer items-center justify-between px-4 py-3"
                  data-testid="step-header"
                  onClick={() =>
                    setExpandedStep(expandedStep === step.id ? null : step.id)
                  }
                >
                  <div className="flex items-center gap-3">
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          moveStep(index, 'up')
                        }}
                        disabled={index === 0}
                        className="text-text-muted hover:text-text-secondary disabled:opacity-30"
                      >
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          moveStep(index, 'down')
                        }}
                        disabled={index === workSteps.length - 1}
                        className="text-text-muted hover:text-text-secondary disabled:opacity-30"
                      >
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                      </button>
                    </div>
                    <div>
                      <p className="font-medium text-text-primary">
                        {step.name || <span className="italic text-text-muted">Unnamed Item</span>}
                      </p>
                      <p className="text-sm text-text-muted">
                        {step.costType === 'fixed' && `${currencySymbol}${step.defaultCost.toFixed(2)}`}
                        {step.costType === 'per_unit' && (
                          <>
                            {currencySymbol}{step.defaultCost.toFixed(2)} × {' '}
                            {step.quantitySource?.type === 'form_field' && step.quantitySource.fieldId ? (
                              <span className="text-primary">
                                {suggestedFields.find(f => f.fieldId === step.quantitySource?.fieldId)?.label || 'question'}
                              </span>
                            ) : step.quantitySource?.type === 'constant' ? (
                              <span className="text-secondary">{step.quantitySource.value}</span>
                            ) : step.quantitySource?.type === 'ai_signal' ? (
                              <span className="text-tertiary">AI (legacy)</span>
                            ) : step.quantitySource?.type === 'derived' && step.quantitySource.formula ? (
                              // T-204: a formula is a link too ("each additional …" is the answer minus 1)
                              <span className="text-primary">{(linkWordsOf(step, suggestedFields).quantity ?? '').replace(/^Quantity:? ?/, '')}</span>
                            ) : (
                              <span className="text-danger">needs link</span>
                            )}
                          </>
                        )}
                        {step.costType === 'per_hour' && (
                          <>
                            {currencySymbol}{step.defaultCost.toFixed(2)}/hr × {' '}
                            {step.quantitySource?.type === 'form_field' && step.quantitySource.fieldId ? (
                              <span className="text-primary">
                                {suggestedFields.find(f => f.fieldId === step.quantitySource?.fieldId)?.label || 'hours'}
                              </span>
                            ) : step.quantitySource?.type === 'constant' ? (
                              <span className="text-secondary">{step.quantitySource.value}h</span>
                            ) : (
                              <span className="text-text-muted">1h default</span>
                            )}
                          </>
                        )}
                        {step.when?.fieldId ? (
                          // T-204: the answer that decides this line, in words
                          <span className="text-primary" data-testid="step-when-summary"> · {linkWordsOf(step, suggestedFields).condition}</span>
                        ) : (
                          step.optional && <span className="text-text-muted"> (optional)</span>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {hasQuantityIssue && (
                      <span className="rounded-full bg-tertiary-light px-2 py-0.5 text-xs text-tertiary">
                        Needs link
                      </span>
                    )}
                    {neverCharged && (
                      <span className="rounded-full bg-danger-light px-2 py-0.5 text-xs text-danger">
                        Needs a question
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        removeStep(step.id)
                      }}
                      className="rounded-sm p-1 text-text-muted hover:bg-danger-light hover:text-danger"
                    >
                      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                        />
                      </svg>
                    </button>
                    <svg
                      className={`h-5 w-5 text-text-muted transition-transform ${
                        expandedStep === step.id ? 'rotate-180' : ''
                      }`}
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </div>
                </div>

                {/* Auto-link Suggestion Banner */}
                {suggestion && expandedStep !== step.id && (
                  <div className="border-t border-primary/20 bg-primary-light px-4 py-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <svg className="h-4 w-4 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                        </svg>
                        <span className="text-sm text-primary">
                          Link to &quot;{suggestion.label}&quot;?
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            acceptAutoLink(step.id, suggestion)
                          }}
                          className="rounded-sm bg-primary px-2 py-1 text-xs font-medium text-white hover:bg-primary-hover"
                        >
                          Yes, link it
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setAutoLinkSuggestions(prev => ({ ...prev, [step.id]: null }))
                          }}
                          className="rounded-sm px-2 py-1 text-xs text-primary hover:bg-primary-light"
                        >
                          No
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Step Details (Expanded) */}
                {expandedStep === step.id && (
                  <div className="space-y-4 border-t border-border px-4 py-4">
                    {/* Auto-link Suggestion (when expanded) */}
                    {suggestion && (
                      <div className="rounded-xl bg-primary-light p-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <svg className="h-5 w-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                            </svg>
                            <div>
                              <p className="text-sm font-medium text-primary">We found a matching question!</p>
                              <p className="text-sm text-primary">
                                Link &quot;{step.name}&quot; to &quot;{suggestion.label}&quot;?
                              </p>
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => acceptAutoLink(step.id, suggestion)}
                              className="rounded-xl bg-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-hover"
                            >
                              Yes, link it
                            </button>
                            <button
                              type="button"
                              onClick={() => setAutoLinkSuggestions(prev => ({ ...prev, [step.id]: null }))}
                              className="rounded-xl px-3 py-1.5 text-sm text-primary hover:bg-primary-light"
                            >
                              No thanks
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="mb-1 block text-sm font-medium text-text-secondary">
                          Item Name *
                        </label>
                        <input
                          type="text"
                          value={step.name}
                          onChange={(e) => updateStep(step.id, { name: e.target.value })}
                          placeholder="e.g., Bedroom Cleaning"
                          className="w-full rounded-xl border border-border px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-sm font-medium text-text-secondary">
                          Pricing Type
                        </label>
                        <select
                          value={step.costType}
                          onChange={(e) => {
                            const newType = e.target.value as WorkStepConfig['costType']
                            const updates: Partial<WorkStepConfig> = { costType: newType }

                            // Smart defaults when switching to per_unit
                            if (newType === 'per_unit' && !step.quantitySource) {
                              const firstQuestion = numberQuestions[0]
                              if (numberQuestions.length === 1 && firstQuestion?.fieldId) {
                                // Auto-select if only one number question
                                updates.quantitySource = { type: 'form_field', fieldId: firstQuestion.fieldId }
                              } else if (numberQuestions.length === 0) {
                                // Default to constant 1 if no questions
                                updates.quantitySource = { type: 'constant', value: 1 }
                              }
                            }

                            updateStep(step.id, updates)
                          }}
                          className="w-full rounded-xl border border-border px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2"
                        >
                          {COST_TYPES.map((type) => (
                            <option key={type.value} value={type.value}>
                              {type.label}
                            </option>
                          ))}
                        </select>
                        <p className="mt-1 text-xs text-text-muted">
                          {COST_TYPES.find(t => t.value === step.costType)?.description}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="mb-1 block text-sm font-medium text-text-secondary">
                          {step.costType === 'fixed' ? 'Amount' : step.costType === 'per_hour' ? 'Hourly Rate' : 'Price Per Unit'}
                        </label>
                        <div className="relative">
                          <AmountSymbol symbol={currencySymbol} />
                          <input
                            type="number"
                            min={0}
                            step={0.01}
                            value={step.defaultCost}
                            onChange={(e) =>
                              updateStep(step.id, {
                                defaultCost: parseFloat(e.target.value) || 0,
                              })
                            }
                            className={`w-full rounded-xl border border-border py-2 ${amountBoxPadding(currencySymbol)} pr-3 text-sm focus:border-primary focus:outline-none focus:ring-2`}
                          />
                        </div>
                      </div>

                      {/* Multiply By - Only for per_unit and per_hour */}
                      {(step.costType === 'per_unit' || step.costType === 'per_hour') && (
                        <div>
                          <label className="mb-1 block text-sm font-medium text-text-secondary">
                            Multiply by
                          </label>
                          <select
                            value={getMultiplyByValue(step)}
                            onChange={(e) => handleMultiplyByChange(step.id, e.target.value)}
                            className={`w-full rounded-xl border px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 ${
                              !step.quantitySource ? 'border-tertiary-line bg-tertiary-light' : 'border-border'
                            }`}
                          >
                            <option value="">Select what to multiply by...</option>

                            {/* Customer Questions */}
                            {numberQuestions.length > 0 && (
                              <optgroup label="Customer Questions">
                                {numberQuestions.map((field) => (
                                  <option key={field.fieldId} value={`field:${field.fieldId}`}>
                                    {field.label}
                                  </option>
                                ))}
                              </optgroup>
                            )}

                            {/* T-204: "each additional …": the answer minus 1, never below 0 */}
                            {numberQuestions.length > 0 && (
                              <optgroup label="Each additional (the answer minus 1)">
                                {numberQuestions.map((field) => (
                                  <option key={field.fieldId} value={`extra:${field.fieldId}`}>
                                    {field.label}, minus 1
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            {step.quantitySource?.type === 'derived' && !eachAdditionalField(step) && (
                              <optgroup label="Worked out from the answers">
                                <option value="formula">{step.quantitySource.formula}</option>
                              </optgroup>
                            )}

                            {/* Fixed Quantities */}
                            <optgroup label="Fixed Quantity">
                              <option value="fixed:1">Always 1</option>
                              <option value="fixed:2">Always 2</option>
                              <option value="fixed:3">Always 3</option>
                              <option value="fixed:4">Always 4</option>
                              <option value="fixed:5">Always 5</option>
                            </optgroup>

                            {/* Advanced/Legacy - only show if already using or advanced mode */}
                            {(showAdvanced[step.id] || step.quantitySource?.type === 'ai_signal') && expectedSignals.filter(s => s.type === 'number').length > 0 && (
                              <optgroup label="Advanced (AI Signals)">
                                {expectedSignals.filter(s => s.type === 'number').map((sig) => (
                                  <option key={sig.signalKey} value={`ai:${sig.signalKey}`}>
                                    {signalToLabel.get(sig.signalKey) || sig.description || sig.signalKey} (AI)
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </select>

                          {!step.quantitySource && (
                            <p className="mt-1 text-xs text-tertiary">
                              Required: Select what determines the quantity
                            </p>
                          )}
                          {step.quantitySource?.type === 'form_field' && step.quantitySource.fieldId && (step.quantitySource.missingMeansZero || optionalNumbers.has(step.quantitySource.fieldId)) && (
                            <p className="mt-1 text-xs text-text-muted" data-testid="step-empty-zero">
                              This question is optional: left empty, it counts as 0 and the line is not charged.
                            </p>
                          )}

                          {numberQuestions.length === 0 && !step.quantitySource && (
                            <p className="mt-1 text-xs text-text-muted">
                              Tip: Add a number question in Customer Questions to link here
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* T-194: the room scan as one more source of this quantity (never a new requirement) */}
                    {onExpectedSignalsChange && stepTakesScan(step) && (
                      <div className="max-w-md">
                        <label htmlFor={`scan-${step.id}`} className="mb-1 block text-sm font-medium text-text-secondary">
                          When you scan on site, fill this from:
                        </label>
                        <select
                          id={`scan-${step.id}`}
                          value={stepScanMeasure(step, expectedSignals, suggestedFields) ?? ''}
                          onChange={(e) =>
                            onExpectedSignalsChange(withStepScanMeasure(step, (e.target.value || null) as ScanMeasure | null, expectedSignals, suggestedFields, unitSystem))
                          }
                          className="w-full rounded-xl border border-border px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2"
                          data-testid="step-scan-measure"
                        >
                          {SCAN_FILL_CHOICES.map((c) => (
                            <option key={c.value || 'none'} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        <p className="mt-1 text-xs text-text-muted">
                          Only for quotes you make in the app with a room scan. Your customers&apos; website form is unchanged, and a number you type on site is used instead.
                        </p>
                      </div>
                    )}

                    {/* T-225 (B1): what a line measured from the customer's photos is charged on. Untouched, it changes nothing. */}
                    {isMeasuredLine(step) && (
                      <ChargedOnChoice
                        step={step}
                        lineName={step.name || undefined}
                        onChange={(chargedOn) => onChange(workSteps.map((s) => (s.id === step.id ? withChargedOn(s, chargedOn) : s)))}
                      />
                    )}

                    {/* Unit Label - Only for per_unit */}
                    {step.costType === 'per_unit' && step.quantitySource && (
                      <div className="max-w-xs">
                        <label className="mb-1 block text-sm font-medium text-text-secondary">
                          Unit Label (optional)
                        </label>
                        <input
                          type="text"
                          value={step.unitLabel || ''}
                          onChange={(e) => updateStep(step.id, { unitLabel: e.target.value || undefined })}
                          placeholder="e.g., bedrooms, sq ft, items"
                          className="w-full rounded-xl border border-border px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2"
                        />
                        <p className="mt-1 text-xs text-text-muted">
                          Shown on the quote (e.g., &quot;3 bedrooms × {currencySymbol}25&quot;)
                        </p>
                      </div>
                    )}

                    {/* Optional toggle */}
                    <div className="flex items-center gap-4">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={step.optional || Boolean(step.when?.fieldId)}
                          onChange={(e) =>
                            // T-204: unticking also drops a condition on a customer's answer
                            updateStep(step.id, e.target.checked ? { optional: true } : { optional: false, when: undefined })
                          }
                          className="h-4 w-4 rounded-sm border-border text-primary"
                        />
                        <span className="text-sm text-text-secondary">Only include when condition is met</span>
                      </label>
                    </div>

                    {/* T-204: a condition on a customer's answer (what "Describe your pricing" writes for
                        "add … if …"). It was not shown here, so such a line looked as if nothing decided it. */}
                    {step.when?.fieldId && (
                      <div className="rounded-xl bg-background p-3" data-testid="step-when">
                        <p className="mb-2 text-sm font-medium text-text-secondary">Only include when</p>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="mb-1 block text-xs text-text-secondary">Question</label>
                            <select
                              value={step.when.fieldId}
                              onChange={(e) => {
                                const field = suggestedFields.find((f) => f.fieldId === e.target.value)
                                if (!field) return
                                updateStep(step.id, { when: { fieldId: field.fieldId, operator: 'equals', equals: field.type === 'boolean' ? true : field.options?.[0] ?? '' } })
                              }}
                              className="w-full rounded-xl border border-border px-2 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
                              data-testid="step-when-question"
                            >
                              {!suggestedFields.some((f) => f.fieldId === step.when!.fieldId) && <option value={step.when.fieldId}>(a question this service no longer has)</option>}
                              {suggestedFields
                                .filter((f) => f.type !== 'text' && f.type !== 'textarea')
                                .map((field) => (
                                  <option key={field.fieldId} value={field.fieldId}>
                                    {field.label}
                                  </option>
                                ))}
                            </select>
                          </div>
                          <div>
                            <label className="mb-1 block text-xs text-text-secondary">Answer</label>
                            {(() => {
                              const field = suggestedFields.find((f) => f.fieldId === step.when!.fieldId)
                              const wanted = step.when!.equals ?? step.when!.value
                              const box = 'w-full rounded-xl border border-border px-2 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-2'
                              if (field?.type === 'boolean') {
                                return (
                                  <select value={wanted === false || wanted === 'false' ? 'no' : 'yes'} onChange={(e) => updateStep(step.id, { when: { ...step.when!, operator: 'equals', equals: e.target.value === 'yes', value: undefined } })} className={box} data-testid="step-when-answer">
                                    <option value="yes">Yes</option>
                                    <option value="no">No</option>
                                  </select>
                                )
                              }
                              if (field?.options?.length) {
                                const known = field.options.some((o) => o.toLowerCase() === String(wanted ?? '').toLowerCase())
                                return (
                                  <select value={known ? field.options.find((o) => o.toLowerCase() === String(wanted ?? '').toLowerCase()) : String(wanted ?? '')} onChange={(e) => updateStep(step.id, { when: { ...step.when!, equals: e.target.value, value: undefined } })} className={box} data-testid="step-when-answer">
                                    {!known && <option value={String(wanted ?? '')}>{String(wanted ?? '')} (not one of the answers)</option>}
                                    {field.options.map((option) => (
                                      <option key={option} value={option}>
                                        {option}
                                      </option>
                                    ))}
                                  </select>
                                )
                              }
                              return (
                                <div className="flex gap-2">
                                  <select
                                    value={step.when!.operator || 'equals'}
                                    onChange={(e) => updateStep(step.id, { when: { ...step.when!, operator: e.target.value as 'equals' | 'contains' | 'gt' | 'lt' | 'gte' | 'lte' } })}
                                    className="rounded-xl border border-border px-2 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
                                    aria-label="How the answer is compared"
                                  >
                                    <option value="equals">is</option>
                                    <option value="gt">is more than</option>
                                    <option value="gte">is at least</option>
                                    <option value="lt">is less than</option>
                                    <option value="lte">is at most</option>
                                  </select>
                                  <input type="text" value={String(wanted ?? '')} onChange={(e) => updateStep(step.id, { when: { ...step.when!, equals: e.target.value, value: undefined } })} className={box} data-testid="step-when-answer" />
                                </div>
                              )
                            })()}
                          </div>
                        </div>
                        <p className="mt-2 text-xs text-text-muted">This line is charged only when the customer gives that answer.</p>
                      </div>
                    )}

                    {/* Optional Step Trigger */}
                    {step.optional && !step.when?.fieldId && (
                      <div className="rounded-xl bg-background p-3">
                        <p className="mb-2 text-sm font-medium text-text-secondary">
                          When to include this item
                        </p>
                        <div className="grid grid-cols-3 gap-3">
                          <div>
                            <label className="mb-1 block text-xs text-text-secondary">
                              Question
                            </label>
                            <select
                              value={step.triggerSignal || ''}
                              onChange={(e) =>
                                updateStep(step.id, {
                                  triggerSignal: e.target.value || undefined,
                                })
                              }
                              className={`w-full rounded-xl border px-2 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-2 ${
                                neverCharged ? 'border-danger bg-danger-light' : 'border-border'
                              }`}
                              aria-invalid={neverCharged || undefined}
                              data-testid="step-condition-question"
                            >
                              <option value="">Select question...</option>
                              {expectedSignals.map((sig) => (
                                <option key={sig.signalKey} value={sig.signalKey}>
                                  {signalToLabel.get(sig.signalKey) || sig.description || sig.signalKey}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="mb-1 block text-xs text-text-secondary">
                              Condition
                            </label>
                            <select
                              value={step.triggerCondition?.operator || 'exists'}
                              onChange={(e) =>
                                updateStep(step.id, {
                                  triggerCondition: {
                                    ...step.triggerCondition,
                                    operator: e.target.value as 'equals' | 'gt' | 'gte' | 'lt' | 'lte' | 'exists' | 'not_exists',
                                  },
                                })
                              }
                              className="w-full rounded-xl border border-border px-2 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
                            >
                              {OPERATORS.map((op) => (
                                <option key={op.value} value={op.value}>
                                  {op.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          {step.triggerCondition?.operator &&
                            !['exists', 'not_exists'].includes(step.triggerCondition.operator) && (
                            <div>
                              <label className="mb-1 block text-xs text-text-secondary">
                                Value
                              </label>
                              <input
                                type="text"
                                value={String(step.triggerCondition?.value ?? '')}
                                onChange={(e) =>
                                  updateStep(step.id, {
                                    triggerCondition: {
                                      ...step.triggerCondition!,
                                      value: e.target.value,
                                    },
                                  })
                                }
                                placeholder="Value"
                                className="w-full rounded-xl border border-border px-2 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-2"
                              />
                            </div>
                          )}
                        </div>
                        {/* T-201: with no question this line could never be charged, so it cannot be saved like this */}
                        {neverCharged && (
                          <p className="mt-2 text-sm text-danger" role="alert" data-testid="step-needs-question">
                            Choose a question. Without one this line is never charged, and the service cannot be saved.
                          </p>
                        )}
                      </div>
                    )}

                    {/* Description */}
                    <div>
                      <label className="mb-1 block text-sm font-medium text-text-secondary">
                        Description (optional)
                      </label>
                      <input
                        type="text"
                        value={step.description}
                        onChange={(e) => updateStep(step.id, { description: e.target.value })}
                        placeholder="Brief note about this item"
                        className="w-full rounded-xl border border-border px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2"
                      />
                    </div>

                    {/* Advanced Options Toggle */}
                    {(step.costType === 'per_unit' || step.costType === 'per_hour') && expectedSignals.filter(s => s.type === 'number').length > 0 && (
                      <div className="border-t border-border pt-3">
                        <button
                          type="button"
                          onClick={() => setShowAdvanced(prev => ({ ...prev, [step.id]: !prev[step.id] }))}
                          className="text-xs text-text-muted hover:text-text-primary"
                        >
                          {showAdvanced[step.id] ? 'Hide' : 'Show'} advanced options
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Add Step Button */}
      {workSteps.length > 0 && (
        <button
          type="button"
          onClick={addStep}
          className="inline-flex w-full items-center justify-center gap-1 rounded-xl border border-dashed border-border px-3 py-2 text-sm text-text-secondary hover:border-border-strong hover:text-text-primary"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Add Line Item
        </button>
      )}
    </div>
  )
}
