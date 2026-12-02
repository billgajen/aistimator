/**
 * T-204: how a customer's answer is compared with a price line's condition,
 * and how a typed number is read. Moved here unchanged from the worker's
 * rules engine (T-126, ISSUE-1, ISSUE-2, ISSUE-4, ISSUE-7, FIX-3), which now
 * imports it, so that anything else that shows a business how a line behaves
 * (the dashboard's checks and samples) decides it with the same code.
 *
 * Pure. Nothing here knows a trade, a service or a price.
 */

/**
 * Compare a form answer against a configured condition value (T-126: shared
 * by multiplier conditions and work-step `when` conditions).
 */
export function compareAnswerValue(
  answerValue: unknown,
  operator: string,
  compareValue: string | number | boolean | undefined
): boolean {
  const answer = { value: answerValue }
  switch (operator) {
    case 'equals':
      // Type-aware comparison to handle form data types vs config value types
      // E.g., checkbox submits true (boolean) but config may have "Yes" (string)

      // ISSUE-7 FIX: Handle array fields - check if array CONTAINS the compare value
      // This allows multipliers to work with multi-select form fields
      if (Array.isArray(answer.value) && typeof compareValue === 'string') {
        const compareValueLower = compareValue.toLowerCase()
        const hasMatch = answer.value.some(v =>
          typeof v === 'string' && v.toLowerCase() === compareValueLower
        )
        return hasMatch
      }

      // Handle boolean answer value → string compareValue
      // T-224: the configured value has to SAY yes or no. Before, anything that was not a yes
      // counted as a no, so an unticked box "equalled" any other word the condition named.
      if (typeof answer.value === 'boolean') {
        const wanted = yesOrNo(compareValue)
        return wanted !== null && answer.value === wanted
      }

      // Handle string answer value that represents a boolean → boolean compareValue
      // E.g., form sends "true" string but config has boolean true
      // T-224: the answer has to SAY yes or no. Before, any text that was not a yes ("not sure",
      // "y", an empty answer) matched a condition on "no".
      if (typeof answer.value === 'string' && typeof compareValue === 'boolean') {
        const said = yesOrNo(answer.value)
        return said !== null && said === compareValue
      }

      // Handle number answer value → string compareValue (or vice versa)
      if (typeof answer.value === 'number' || typeof compareValue === 'number') {
        const answerNum = Number(answer.value)
        const compareNum = Number(compareValue)
        // Only compare as numbers if both can be parsed as numbers
        if (!isNaN(answerNum) && !isNaN(compareNum)) {
          return answerNum === compareNum
        }
      }

      // FIX-3: Handle string comparisons with format normalization
      if (typeof answer.value === 'string' && typeof compareValue === 'string') {
        // First try case-insensitive exact match
        if (answer.value.toLowerCase() === compareValue.toLowerCase()) {
          return true
        }

        // FIX-3: Normalize common format variations (underscores, parentheses, spaces)
        const normalize = (s: string): string => s
          .toLowerCase()
          .replace(/_/g, ' ')           // underscores to spaces
          .replace(/[()<>]/g, '')       // remove brackets and comparison symbols
          .replace(/\s+/g, ' ')         // multiple spaces to single
          .trim()

        const normalizedAnswer = normalize(answer.value)
        const normalizedCompare = normalize(compareValue)

        if (normalizedAnswer === normalizedCompare) {
          // T-224: "< 7 days" and "> 7 days" are two answers. The signs are still left out of the
          // text that is compared (an answer may arrive with or without them), but when both
          // sides carry signs and the signs differ, they are not the same answer.
          const answerSigns = comparisonSigns(answer.value)
          const compareSigns = comparisonSigns(compareValue)
          return !(answerSigns && compareSigns && answerSigns !== compareSigns)
        }

        return false
      }

      // Fallback to strict equality
      return answer.value === compareValue
    case 'contains':
      if (typeof answer.value === 'string' && typeof compareValue === 'string') {
        return answer.value.toLowerCase().includes(compareValue.toLowerCase())
      }
      // ISSUE-4 FIX: Array contains with case-insensitive matching
      if (Array.isArray(answer.value) && typeof compareValue === 'string') {
        const compareValueLower = compareValue.toLowerCase()
        return answer.value.some(v =>
          typeof v === 'string' && v.toLowerCase() === compareValueLower
        )
      }
      return false
    // ISSUE-1 FIX: Numeric comparison operators now handle string values
    // Form inputs often come as strings (e.g., "30" instead of 30)
    case 'gt': {
      const answerNum = coerceToNumber(answer.value)
      const compareNum = coerceToNumber(compareValue)
      if (answerNum === null || compareNum === null) return false
      return answerNum > compareNum
    }
    case 'lt': {
      const answerNum = coerceToNumber(answer.value)
      const compareNum = coerceToNumber(compareValue)
      if (answerNum === null || compareNum === null) return false
      return answerNum < compareNum
    }
    case 'gte': {
      const answerNum = coerceToNumber(answer.value)
      const compareNum = coerceToNumber(compareValue)
      if (answerNum === null || compareNum === null) return false
      return answerNum >= compareNum
    }
    case 'lte': {
      const answerNum = coerceToNumber(answer.value)
      const compareNum = coerceToNumber(compareValue)
      if (answerNum === null || compareNum === null) return false
      return answerNum <= compareNum
    }
    default:
      return false
  }
}

// The words Murph already takes as a yes and a no on a call (apps/web/src/lib/assistant/tools.ts),
// and what a form or a script sends for a tick ("1", "on").
const SAYS_YES = new Set(['true', 'yes', 'y', 'yeah', 'yep', '1', 'on'])
const SAYS_NO = new Set(['false', 'no', 'n', 'nope', '0', 'off'])

/**
 * T-224: a yes or a no, when the value plainly says one (a tick, 1 or 0, or one of the words
 * above, in any case, with or without a full stop); null when it says neither. A condition on a
 * yes/no question is met only by a value that says the same thing: text that says neither meets
 * no such condition.
 */
export function yesOrNo(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (value === 1) return true
  if (value === 0) return false
  if (typeof value !== 'string') return null
  const said = value.trim().toLowerCase().replace(/[.!]+$/, '')
  if (SAYS_YES.has(said)) return true
  if (SAYS_NO.has(said)) return false
  return null
}

/** T-224: the comparison signs of a text, in order ("< 7 days" → "<"); empty when it has none */
function comparisonSigns(text: string): string {
  return text.replace(/[^<>]/g, '')
}

/**
 * ISSUE-1 & ISSUE-2 FIX: Coerce a value to number with comma handling
 * Handles:
 * - Numbers (passthrough)
 * - String numbers ("30" → 30)
 * - Comma-formatted numbers ("2,400" → 2400)
 * - Empty/null/undefined → null
 */
export function coerceToNumber(value: unknown): number | null {
  if (typeof value === 'number' && !isNaN(value)) {
    return value
  }
  if (typeof value === 'string') {
    // ISSUE-2 FIX: Strip commas from formatted numbers (e.g., "2,400" → "2400")
    const cleaned = value.replace(/,/g, '').trim()
    if (!cleaned) return null
    const parsed = parseFloat(cleaned)
    return isNaN(parsed) ? null : parsed
  }
  return null
}
