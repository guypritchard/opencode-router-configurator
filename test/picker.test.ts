import { describe, expect, it } from "vitest"
import { modelIssue, movePicker, openPicker, pickerChoice, pickerLabel, pickerPageStart, unavailableColor } from "../src/picker.js"
import { normalizeModels, tiers } from "../src/store.js"

const models = normalizeModels(Array.from({ length: 30 }, (_, index) => ({
  providerID: index < 15 ? "alpha" : "zeta", id: `model-${String(index).padStart(2, "0")}`, name: `Model ${index}`,
})))
const assignments = { fast: models[12]!.ref, medium: models[22]!.ref, heavy: models[29]!.ref }

describe("configured model picker", () => {
  it("highlights the exact assigned provider/model on open and keyboard lane changes, on its visible page", () => {
    for (const tier of [...tiers, ...[...tiers].reverse()]) {
      const picker = openPicker(models, assignments[tier])
      expect(pickerChoice(picker)?.ref).toBe(assignments[tier])
      for (const size of [2, 5, 9]) {
        const start = pickerPageStart(picker, size)
        expect(picker.options.slice(start, start + size).map((row) => row.ref)).toContain(assignments[tier])
      }
    }
  })
  it("navigates from the actual current selection and clamps at both ends", () => {
    const picker = openPicker(models, assignments.medium)
    expect(pickerChoice(movePicker(picker, 1))?.ref).toBe(models[23]!.ref)
    expect(pickerChoice(movePicker(picker, -1))?.ref).toBe(models[21]!.ref)
    expect(movePicker(picker, 100).index).toBe(29)
    expect(movePicker(picker, -100).index).toBe(0)
  })
  it("anchors search results and clearing/reopening to the assignment, not a stale index", () => {
    expect(pickerChoice(openPicker(models, assignments.medium, " ZETA "))?.ref).toBe(assignments.medium)
    expect(pickerChoice(openPicker(models, assignments.medium, "Model 22"))?.ref).toBe(assignments.medium)
    const searched = openPicker(models, assignments.medium, "alpha")
    expect(pickerChoice(searched)?.ref).toBe(models[0]!.ref)
    expect(pickerChoice(openPicker(models, assignments.medium))?.ref).toBe(assignments.medium)
    expect(pickerChoice(openPicker(models, models[23]!.ref))?.ref).toBe(models[23]!.ref)
    const empty = movePicker(openPicker(models, assignments.medium, "no match"), 1)
    expect(empty.index).toBe(-1)
    expect(pickerChoice(empty)).toBeUndefined()
    expect(pickerPageStart(empty, 5)).toBe(0)
  })
  it("matches exact refs rather than confusing identical model IDs across providers", () => {
    const aliases = normalizeModels([{ providerID: "alpha", id: "same" }, { providerID: "zeta", id: "same" }])
    expect(openPicker(aliases, "zeta/same").index).toBe(1)
  })
  it("keeps a missing assignment explicitly flagged in red and requires intentional replacement", () => {
    for (const query of ["", "alpha", "no match"]) {
      const picker = openPicker(models, "removed/current", query)
      expect(picker.options[picker.index]).toMatchObject({ ref: "removed/current", issue: expect.stringContaining("replacement before saving") })
      expect(pickerLabel(picker.options[picker.index]!)).toBe("[UNAVAILABLE] removed/current")
      expect(pickerChoice(picker)).toBeUndefined()
      expect(unavailableColor).toBe("#ff6b6b")
    }
    const picker = openPicker(models, "removed/current")
    expect(pickerChoice(movePicker(picker, 1))?.ref).toBe(models[0]!.ref)
    expect(pickerChoice(openPicker(models, "removed/current"))).toBeUndefined()
  })
  it("never substitutes a model when the catalog is empty, failed, or the lane is unassigned", () => {
    for (const picker of [openPicker([], assignments.fast), openPicker(models, assignments.fast, "", "offline")]) {
      expect(picker.options).toHaveLength(1)
      expect(picker.options[0]?.ref).toBe(assignments.fast)
      expect(pickerChoice(movePicker(picker, 1))).toBeUndefined()
      expect(picker.options[0]?.issue).toContain("Catalog unavailable")
    }
    expect(pickerChoice(openPicker(models))).toBeUndefined()
    expect(modelIssue(assignments.fast, models)).toBeUndefined()
  })
})
