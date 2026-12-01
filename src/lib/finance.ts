/** Everyday finance maths. Pure functions: they return null for inputs that have no meaningful answer. */

/** Monthly instalment (EMI) for a fixed-rate loan. `annualRatePct` is the yearly interest rate in percent. */
export function loanEmi(principal: number, annualRatePct: number, months: number): { emi: number; total: number; interest: number } | null {
  if (!(principal > 0) || annualRatePct < 0 || !Number.isInteger(months) || months < 1) return null
  const r = annualRatePct / 1200
  const emi = r === 0 ? principal / months : (principal * r * Math.pow(1 + r, months)) / (Math.pow(1 + r, months) - 1)
  if (!Number.isFinite(emi)) return null
  const total = emi * months
  return { emi, total, interest: total - principal }
}

/** Simple interest: interest = P × rate × years. */
export function simpleInterest(principal: number, annualRatePct: number, years: number): { interest: number; final: number } | null {
  if (!(principal >= 0) || annualRatePct < 0 || !(years >= 0)) return null
  const interest = (principal * annualRatePct * years) / 100
  return { interest, final: principal + interest }
}

/** Compound interest with `perYear` compounding periods (12 = monthly, 4 = quarterly, 1 = yearly). */
export function compoundInterest(principal: number, annualRatePct: number, years: number, perYear: number): { interest: number; final: number } | null {
  if (!(principal >= 0) || annualRatePct < 0 || !(years >= 0) || !Number.isInteger(perYear) || perYear < 1) return null
  const final = principal * Math.pow(1 + annualRatePct / 100 / perYear, perYear * years)
  return Number.isFinite(final) ? { interest: final - principal, final } : null
}

/** Units that must be sold to cover fixed costs (price must be above the variable cost per unit). */
export function breakEven(fixedCosts: number, pricePerUnit: number, variableCostPerUnit: number): { units: number; revenue: number; marginPerUnit: number } | null {
  if (!(fixedCosts >= 0) || !(pricePerUnit > 0) || !(variableCostPerUnit >= 0)) return null
  const marginPerUnit = pricePerUnit - variableCostPerUnit
  if (marginPerUnit <= 0) return null
  const units = Math.ceil(fixedCosts / marginPerUnit)
  return { units, revenue: units * pricePerUnit, marginPerUnit }
}

/** Return on investment: (gain − cost) ÷ cost, in percent. `gain` is what you got back in total. */
export function roi(cost: number, gain: number): { profit: number; roiPct: number } | null {
  if (!(cost > 0) || !(gain >= 0)) return null
  return { profit: gain - cost, roiPct: ((gain - cost) / cost) * 100 }
}

/** Split a bill (plus optional tip) between people. */
export function splitBill(total: number, people: number, tipPct: number): { tip: number; grand: number; perPerson: number } | null {
  if (!(total >= 0) || !Number.isInteger(people) || people < 1 || tipPct < 0) return null
  const tip = (total * tipPct) / 100
  const grand = total + tip
  return { tip, grand, perPerson: grand / people }
}
