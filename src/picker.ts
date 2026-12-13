import type { ModelEntry } from "./store.js"

export const unavailableColor = "#ff6b6b"

export interface PickerOption {
  ref: string
  model?: ModelEntry
  issue?: string
}

export interface ModelPicker {
  query: string
  options: PickerOption[]
  index: number
}

export function modelIssue(ref: string | undefined, models: readonly ModelEntry[], catalogError?: string): string | undefined {
  if (catalogError || !models.length) return "Catalog unavailable or empty; cannot verify models. Reopen when available."
  if (!ref) return "Unassigned; choose an available model before saving."
  if (!models.some((model) => model.ref === ref)) return "Unavailable model; choose an available replacement before saving."
}

/** Opening, changing lanes and searching all anchor to the exact configured ref. */
export function openPicker(models: readonly ModelEntry[], currentRef?: string, query = "", catalogError?: string): ModelPicker {
  query = query.trim()
  const issue = modelIssue(currentRef, models, catalogError)
  const options: PickerOption[] = catalogError ? [] : models
    .filter((model) => `${model.ref} ${model.name}`.toLowerCase().includes(query.toLowerCase()))
    .map((model) => ({ ref: model.ref, model }))
  // Keep an invalid assignment visible and selected, never replace it with row zero.
  if (issue) options.unshift({ ref: currentRef ?? "unassigned", issue })
  const assigned = options.findIndex((option) => option.ref === currentRef || (!currentRef && !!option.issue))
  return { query, options, index: assigned >= 0 ? assigned : options.length ? 0 : -1 }
}

export function movePicker(picker: ModelPicker, delta: number): ModelPicker {
  return { ...picker, index: picker.options.length ? Math.max(0, Math.min(picker.options.length - 1, picker.index + delta)) : -1 }
}

export function pickerPageStart(picker: ModelPicker, pageSize: number): number {
  return Math.floor(Math.max(0, picker.index) / pageSize) * pageSize
}

export function pickerChoice(picker: ModelPicker): ModelEntry | undefined {
  const option = picker.options[picker.index]
  return option?.issue ? undefined : option?.model
}

export function pickerLabel(option: PickerOption): string {
  return `${option.issue ? "[UNAVAILABLE] " : ""}${option.ref}`
}
