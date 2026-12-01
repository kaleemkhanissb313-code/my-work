import { describe, expect, it } from 'vitest'
import { breakEven, compoundInterest, loanEmi, roi, simpleInterest, splitBill } from './finance'

describe('finance', () => {
  it('computes a loan EMI (known value) and handles 0% interest', () => {
    const r = loanEmi(100000, 12, 12)!
    expect(r.emi).toBeCloseTo(8884.88, 2)
    expect(r.total).toBeCloseTo(106618.55, 1)
    expect(r.interest).toBeCloseTo(6618.55, 1)
    expect(loanEmi(1200, 0, 12)!.emi).toBe(100)
  })
  it('rejects impossible loans', () => {
    expect(loanEmi(0, 10, 12)).toBeNull()
    expect(loanEmi(1000, -1, 12)).toBeNull()
    expect(loanEmi(1000, 10, 0)).toBeNull()
    expect(loanEmi(1000, 10, 1.5)).toBeNull()
  })
  it('simple and compound interest', () => {
    expect(simpleInterest(1000, 10, 2)).toEqual({ interest: 200, final: 1200 })
    expect(compoundInterest(1000, 10, 2, 1)!.final).toBeCloseTo(1210, 6)
    expect(compoundInterest(1000, 12, 1, 12)!.final).toBeCloseTo(1126.83, 2)
    expect(compoundInterest(1000, 10, 2, 0)).toBeNull()
    expect(simpleInterest(-5, 10, 1)).toBeNull()
  })
  it('break-even rounds units up and needs a positive margin', () => {
    expect(breakEven(10000, 150, 50)).toEqual({ units: 100, revenue: 15000, marginPerUnit: 100 })
    expect(breakEven(10001, 150, 50)!.units).toBe(101)
    expect(breakEven(1000, 50, 50)).toBeNull()
    expect(breakEven(1000, 40, 50)).toBeNull()
  })
  it('ROI', () => {
    expect(roi(1000, 1250)).toEqual({ profit: 250, roiPct: 25 })
    expect(roi(1000, 500)!.roiPct).toBe(-50)
    expect(roi(0, 10)).toBeNull()
  })
  it('splits a bill with tip', () => {
    expect(splitBill(1000, 4, 10)).toEqual({ tip: 100, grand: 1100, perPerson: 275 })
    expect(splitBill(1000, 0, 10)).toBeNull()
  })
})
