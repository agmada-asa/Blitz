import { useRef, useState } from "react"
import {
  Badge, Button, Card, Chart, Checkbox, Feedback, Handle, Hint, ProgressBar, Results, Row, Segmented, Select,
  Split, Stack, Stage, Stats, Table, Tabs, Text, TextInput, askBlitz, clamp, colour, random, useAttempts, useSaved, useTicker,
} from "blitz"
import type { Check, Colour } from "blitz"

// ------------------------------------------------------------ Constants

const PIPETTE = 25 // cm³ of sample in the flask
const TITRANT = 0.1 // mol/dm³, both titrants
const DROP = 0.05 // cm³
const PER_CM3 = 20 // drops in 1 cm³
const FULL = 50 * PER_CM3 // the 50.00 mark, in drops
const KW = 1e-14
const M_CARB = 106.0
const M_WATER = 18.0

// ------------------------------------------------------------ Samples

type Sample = { conc: number; mass: number }
type Slip = { value: (prev: number, mean: number) => number; say: string }
type Step = {
  id: string
  label: string
  /** Absolute tolerance; otherwise 1% either way. */
  abs?: number
  from: (prev: number) => number
  work: (prev: number) => string
  how: string
  slips: Slip[]
}
type Case = {
  id: string
  no: number
  name: string
  flask: string
  titrant: string
  side: "acid" | "alkali"
  /** Titrant moles that react with one mole of sample. */
  ratio: number
  equation: string
  /** Weak acid groups, the charge of the most protonated form, and other fixed charge per mole. */
  pKas: number[]
  z0: number
  fixed: number
  make: (u: number, v: number) => Sample
  brief: (s: Sample) => string
  given: (s: Sample) => string[]
  steps: (s: Sample) => Step[]
}

function fmt(v: number): string {
  return String(Number(v.toPrecision(4)))
}

const meanStep: Step = {
  id: "mean",
  label: "Mean titre (cm³)",
  abs: 0.011,
  from: (v) => v,
  work: () => "Mean of the titres you ticked",
  how: "Add the titres you ticked and divide by how many there are. Give two decimal places.",
  slips: [],
}
function molesTitrant(name: string): Step {
  return {
    id: "nT",
    label: `Moles of ${name} added (mol)`,
    from: (v) => (v / 1000) * TITRANT,
    work: (v) => `${v.toFixed(2)} ÷ 1000 × 0.100`,
    how: "Moles = concentration × volume, with the volume in dm³.",
    slips: [
      { value: (v) => v * TITRANT, say: "The volume is still in cm³. Divide it by 1000 to get dm³ before multiplying." },
      { value: (v) => v / 1000 / TITRANT, say: "You divided by the concentration. Moles = concentration × volume." },
      { value: () => (PIPETTE / 1000) * TITRANT, say: "You used the 25.00 cm³ in the flask. The 0.100 mol/dm³ solution came from the burette, so use the titre." },
    ],
  }
}
function molesSample(name: string, titrant: string, ratio: number): Step {
  return {
    id: "nA",
    label: `Moles of ${name} in 25.00 cm³ (mol)`,
    from: (n) => n / ratio,
    work: (n) => (ratio === 1 ? `1 : 1 ratio, so the same as ${fmt(n)}` : `${fmt(n)} ÷ ${ratio}`),
    how: `Use the balanced equation: ${ratio} mol of ${titrant} reacts with 1 mol of ${name}.`,
    slips: ratio === 1 ? [] : [
      { value: (n) => n, say: `This treats the ratio as 1 : 1. The equation has ${ratio}${titrant} for each ${name}.` },
      { value: (n) => n * ratio, say: `The ratio is the wrong way round. There are fewer moles of ${name} than of ${titrant}.` },
    ],
  }
}
function concStep(label: string): Step {
  return {
    id: "c",
    label,
    from: (n) => n / (PIPETTE / 1000),
    work: (n) => `${fmt(n)} ÷ 0.02500`,
    how: "Concentration = moles ÷ volume in dm³. The sample's volume is the 25.00 cm³ from the pipette.",
    slips: [
      { value: (n) => n / PIPETTE, say: "You divided by 25.00 cm³. Change it to 0.02500 dm³ first." },
      { value: (n, mean) => n / (mean / 1000), say: "You divided by the titre. These moles were in the 25.00 cm³ from the pipette." },
      { value: (n) => (n * PIPETTE) / 1000, say: "You multiplied by the volume. Concentration = moles ÷ volume." },
    ],
  }
}
function dilutionStep(label: string, times: number): Step {
  return {
    id: "orig",
    label,
    from: (c) => c * times,
    work: (c) => `${fmt(c)} × ${times}`,
    how: `The original was diluted ${times} times, so it was ${times} times as concentrated.`,
    slips: [
      { value: (c) => c, say: "This is still the diluted solution. Undo the dilution." },
      { value: (c) => c / times, say: "Diluting lowers the concentration, so the original must be larger, not smaller." },
    ],
  }
}
function massConcStep(name: string, mr: number): Step {
  return {
    id: "gdm",
    label: `Concentration of ${name} (g/dm³)`,
    from: (c) => c * mr,
    work: (c) => `${fmt(c)} × ${mr.toFixed(1)}`,
    how: "Mass = moles × molar mass, so g/dm³ = mol/dm³ × molar mass.",
    slips: [{ value: (c) => c / mr, say: "You divided by the molar mass. To go from moles to grams, multiply." }],
  }
}
const flaskStep: Step = {
  id: "n250",
  label: "Moles of Na₂CO₃ in the 250.0 cm³ flask (mol)",
  from: (n) => n * 10,
  work: (n) => `${fmt(n)} × 250.0 ÷ 25.00`,
  how: "You titrated 25.00 cm³ out of 250.0 cm³. Scale up to the whole volume.",
  slips: [
    { value: (n) => n, say: "This is only the 25.00 cm³ portion. The solid was dissolved in 250.0 cm³." },
    { value: (n) => n / 10, say: "The whole flask holds more than the portion, so this should get larger." },
  ],
}

const CASES: Case[] = [
  {
    id: "hcl", no: 1, name: "Hydrochloric acid", flask: "hydrochloric acid", titrant: "NaOH", side: "acid", ratio: 1,
    equation: "HCl + NaOH → NaCl + H₂O",
    pKas: [], z0: 0, fixed: -1,
    make: (u) => ({ conc: 0.08 + 0.03 * u, mass: 0 }),
    brief: () => "Find the concentration of a bottle of dilute hydrochloric acid.",
    given: () => [],
    steps: () => [meanStep, molesTitrant("NaOH"), molesSample("HCl", "NaOH", 1), concStep("Concentration of HCl (mol/dm³)")],
  },
  {
    id: "h2so4", no: 2, name: "Sulfuric acid", flask: "sulfuric acid", titrant: "NaOH", side: "acid", ratio: 2,
    equation: "H₂SO₄ + 2NaOH → Na₂SO₄ + 2H₂O",
    pKas: [1.99], z0: -1, fixed: 0,
    make: (u) => ({ conc: 0.04 + 0.015 * u, mass: 0 }),
    brief: () => "Find the concentration of dilute sulfuric acid, in mol/dm³ and in g/dm³.",
    given: () => ["Molar mass of H₂SO₄: 98.1 g/mol"],
    steps: () => [
      meanStep, molesTitrant("NaOH"), molesSample("H₂SO₄", "NaOH", 2),
      concStep("Concentration of H₂SO₄ (mol/dm³)"), massConcStep("H₂SO₄", 98.1),
    ],
  },
  {
    id: "vinegar", no: 3, name: "Vinegar", flask: "diluted vinegar", titrant: "NaOH", side: "acid", ratio: 1,
    equation: "CH₃COOH + NaOH → CH₃COONa + H₂O",
    pKas: [4.76], z0: 0, fixed: 0,
    make: (u) => ({ conc: 0.08 + 0.025 * u, mass: 0 }),
    brief: () => "Find the ethanoic acid in a vinegar. 25.0 cm³ of vinegar was made up to 250.0 cm³ with water, and you titrate the diluted solution.",
    given: () => ["Vinegar diluted 10 times", "Molar mass of CH₃COOH: 60.1 g/mol"],
    steps: () => [
      meanStep, molesTitrant("NaOH"), molesSample("CH₃COOH", "NaOH", 1),
      concStep("Concentration in the diluted vinegar (mol/dm³)"),
      dilutionStep("Concentration in the original vinegar (mol/dm³)", 10),
      massConcStep("ethanoic acid in the original vinegar", 60.1),
    ],
  },
  {
    id: "ammonia", no: 4, name: "Ammonia cleaner", flask: "diluted ammonia cleaner", titrant: "HCl", side: "alkali", ratio: 1,
    equation: "NH₃ + HCl → NH₄Cl",
    pKas: [9.25], z0: 1, fixed: 0,
    make: (u) => ({ conc: 0.08 + 0.03 * u, mass: 0 }),
    brief: () => "Find the ammonia in a window cleaner. 12.5 cm³ of cleaner was made up to 250.0 cm³ with water. Acid is now in the burette.",
    given: () => ["Cleaner diluted 20 times"],
    steps: () => [
      meanStep, molesTitrant("HCl"), molesSample("NH₃", "HCl", 1),
      concStep("Concentration in the diluted cleaner (mol/dm³)"),
      dilutionStep("Concentration in the original cleaner (mol/dm³)", 20),
    ],
  },
  {
    id: "sodaash", no: 5, name: "Impure soda ash", flask: "soda ash solution", titrant: "HCl", side: "alkali", ratio: 2,
    equation: "Na₂CO₃ + 2HCl → 2NaCl + H₂O + CO₂",
    pKas: [6.35, 10.33], z0: 0, fixed: 2,
    make: (u) => {
      const purity = Math.round((80 + 16 * u) * 10) / 10
      return { conc: (1.5 * purity) / 100 / M_CARB / 0.25, mass: 1.5 }
    },
    brief: (s) => `Find the percentage of sodium carbonate in impure soda ash. ${s.mass.toFixed(3)} g was dissolved and made up to 250.0 cm³. The impurity does not react with acid.`,
    given: (s) => [`Mass of soda ash: ${s.mass.toFixed(3)} g in 250.0 cm³`, "Molar mass of Na₂CO₃: 106.0 g/mol"],
    steps: (s) => [
      meanStep, molesTitrant("HCl"), molesSample("Na₂CO₃", "HCl", 2), flaskStep,
      {
        id: "mass", label: "Mass of Na₂CO₃ in the flask (g)",
        from: (n) => n * M_CARB, work: (n) => `${fmt(n)} × 106.0`,
        how: "Mass = moles × molar mass.",
        slips: [{ value: (n) => n / M_CARB, say: "You divided by the molar mass. Mass = moles × molar mass." }],
      },
      {
        id: "purity", label: "Purity (% by mass)",
        from: (m) => (m / s.mass) * 100, work: (m) => `${fmt(m)} ÷ ${s.mass.toFixed(3)} × 100`,
        how: "Purity = mass of pure substance ÷ mass of the impure solid × 100.",
        slips: [
          { value: (m) => m / s.mass, say: "This is the fraction. Multiply by 100 for a percentage." },
          { value: (m) => (s.mass / m) * 100, say: "The division is upside down. A purity can't be above 100%." },
        ],
      },
    ],
  },
  {
    id: "washing", no: 6, name: "Washing soda crystals", flask: "washing soda solution", titrant: "HCl", side: "alkali", ratio: 2,
    equation: "Na₂CO₃ + 2HCl → 2NaCl + H₂O + CO₂",
    pKas: [6.35, 10.33], z0: 0, fixed: 2,
    make: (u, v) => {
      const molar = M_CARB + M_WATER * (5 + Math.min(5, Math.floor(v * 6)))
      const mass = Math.round(0.25 * (0.045 + 0.01 * u) * molar * 1000) / 1000
      return { conc: mass / molar / 0.25, mass }
    },
    brief: (s) => `The crystals are Na₂CO₃·xH₂O and have lost some of their water in storage. ${s.mass.toFixed(3)} g was dissolved and made up to 250.0 cm³. Find x.`,
    given: (s) => [`Mass of crystals: ${s.mass.toFixed(3)} g in 250.0 cm³`, "Molar masses: Na₂CO₃ 106.0 g/mol, H₂O 18.0 g/mol"],
    steps: (s) => [
      meanStep, molesTitrant("HCl"), molesSample("Na₂CO₃", "HCl", 2), flaskStep,
      {
        id: "molar", label: "Molar mass of the crystals (g/mol)",
        from: (n) => s.mass / n, work: (n) => `${s.mass.toFixed(3)} ÷ ${fmt(n)}`,
        how: "One mole of crystals holds one mole of Na₂CO₃, so molar mass = mass of crystals ÷ moles in the whole flask.",
        slips: [
          { value: (n) => n / s.mass, say: "The division is upside down. Molar mass = mass ÷ moles." },
          { value: (n) => (s.mass / n) * 10, say: "You used the moles in 25.00 cm³. The mass weighed went into the whole 250.0 cm³." },
          { value: (n) => n * s.mass, say: "You multiplied. Molar mass = mass ÷ moles." },
        ],
      },
      {
        id: "x", label: "Value of x", abs: 0.2,
        from: (m) => (m - M_CARB) / M_WATER, work: (m) => `(${fmt(m)} − 106.0) ÷ 18.0`,
        how: "Take the mass of Na₂CO₃ from the molar mass. What is left is water, at 18.0 g for each mole.",
        slips: [
          { value: (m) => m / M_WATER, say: "Take away the 106.0 for Na₂CO₃ first. Only the rest is water." },
          { value: (m) => m - M_CARB, say: "This is the mass of water in one mole. Divide by 18.0 to get moles of water." },
        ],
      },
    ],
  },
]

function findCase(id: string): Case {
  return CASES.find((c) => c.id === id) ?? (CASES[0] as Case)
}
function makeSample(c: Case, seed: number): Sample {
  const r = random(seed * 97 + c.no * 13)
  r()
  return c.make(r(), r())
}
/** Each run starts at its own burette reading, with a small pipetting error. */
function runSetup(c: Case, seed: number, no: number): { start: number; pipette: number } {
  const r = random(seed * 977 + c.no * 131 + no * 17)
  r()
  return { start: Math.floor(r() * 50), pipette: PIPETTE + (r() - 0.5) * 0.08 }
}

// ------------------------------------------------------------ Chemistry

/** pH of the flask, found by balancing the charges in solution. */
function flaskPH(c: Case, conc: number, added: number, pipette = PIPETTE): number {
  const total = pipette + added
  const ca = (conc * pipette) / total
  const ct = ((TITRANT * added) / total) * (c.side === "acid" ? 1 : -1)
  const charge = (pH: number) => {
    const h = Math.pow(10, -pH)
    let term = 1
    let sum = 1
    let weighted = c.z0
    c.pKas.forEach((pKa, i) => {
      term *= Math.pow(10, pH - pKa)
      sum += term
      weighted += term * (c.z0 - i - 1)
    })
    const weak = c.pKas.length ? weighted / sum : 0
    return h - KW / h + ct + ca * (c.fixed + weak)
  }
  let lo = -1
  let hi = 15
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (charge(mid) > 0) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}
function equivalence(c: Case, conc: number, pipette = PIPETTE): number {
  return (pipette * conc * c.ratio) / TITRANT
}
/** Volume of titrant at which the flask reaches a pH. */
function volumeAt(c: Case, conc: number, pH: number, pipette = PIPETTE): number {
  let lo = 0
  let hi = 60
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2
    const now = flaskPH(c, conc, mid, pipette)
    const before = c.side === "acid" ? now < pH : now > pH
    if (before) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

type Layer = { colour: Colour; opacity: number }
type Indicator = {
  id: string
  name: string
  lo: number
  hi: number
  acid: Layer
  base: Layer
  words: [string, string, string]
  /** pH of the end point as pH rises and as it falls, and what to look for. */
  up: number
  down: number
  aimUp: string
  aimDown: string
}
const INDICATORS: Indicator[] = [
  {
    id: "mo", name: "Methyl orange", lo: 3.1, hi: 4.4,
    acid: { colour: "bad", opacity: 0.75 }, base: { colour: "warn", opacity: 0.6 },
    words: ["red", "orange", "yellow"], up: 4.1, down: 3.8,
    aimUp: "has just turned yellow", aimDown: "has just turned orange",
  },
  {
    id: "pr", name: "Phenol red", lo: 6.8, hi: 8.4,
    acid: { colour: "warn", opacity: 0.6 }, base: { colour: "bad", opacity: 0.75 },
    words: ["yellow", "orange", "red"], up: 8.0, down: 6.9,
    aimUp: "has just turned red", aimDown: "has just turned yellow",
  },
  {
    id: "pp", name: "Phenolphthalein", lo: 8.3, hi: 10.0,
    acid: { colour: "neutral", opacity: 0 }, base: { colour: "bad", opacity: 0.45 },
    words: ["colourless", "pale pink", "pink"], up: 8.6, down: 8.3,
    aimUp: "stays pale pink", aimDown: "has just lost its pink",
  },
]
function findIndicator(id: string): Indicator {
  return INDICATORS.find((i) => i.id === id) ?? (INDICATORS[0] as Indicator)
}
function basicPart(ind: Indicator, pH: number): number {
  return clamp((pH - ind.lo) / (ind.hi - ind.lo), 0, 1)
}
function wordIndex(ind: Indicator, pH: number): number {
  const f = basicPart(ind, pH)
  return f < 0.1 ? 0 : f < 0.75 ? 1 : 2
}
function endVolume(c: Case, conc: number, ind: Indicator, pipette = PIPETTE): number {
  return volumeAt(c, conc, c.side === "acid" ? ind.up : ind.down, pipette)
}
/** An indicator suits a titration when its end point falls at the equivalence point. */
function suits(c: Case, conc: number, ind: Indicator): boolean {
  return Math.abs(endVolume(c, conc, ind) - equivalence(c, conc)) <= 0.15
}
function runComment(c: Case, conc: number, ind: Indicator, pipette: number, titre: number): string {
  const slow = Math.abs(volumeAt(c, conc, ind.lo, pipette) - volumeAt(c, conc, ind.hi, pipette)) > 2
  const off = titre - endVolume(c, conc, ind, pipette)
  const tail = slow ? " The colour changed slowly over several cm³, which makes this end point hard to judge." : ""
  if (off < -0.1) return `You stopped before the flask reached its end point, so this titre is too small.${tail}`
  if (off > 0.15) return `You went past the end point, so this titre is too large. Use it as a rough guide and slow down sooner next time.${tail}`
  return `You stopped at the end point for ${ind.name.toLowerCase()}.${tail}`
}

// ------------------------------------------------------------ Marking

/** Reads 0.00244, 2.44e-3, 2.44 x 10^-3 and 2.44 × 10⁻³. */
function parseNumber(text: string): number | null {
  const plain = text
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (d) => String("⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(d)))
    .replace(/[−–⁻]/g, "-")
    .replace(/,/g, ".")
    .replace(/%/g, "")
    .replace(/\s+/g, "")
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(?:(?:[x×*]10\^?|e)([+-]?\d+))?$/i.exec(plain)
  if (!m) return null
  const value = Number(m[1]) * Math.pow(10, m[2] ? Number(m[2]) : 0)
  return Number.isFinite(value) ? value : null
}
function near(a: number, b: number, tol = 0.01): boolean {
  return Math.abs(a - b) <= Math.abs(b) * tol
}
function matches(step: Step, value: number, expected: number): boolean {
  return step.abs !== undefined ? Math.abs(value - expected) <= step.abs + 1e-9 : near(value, expected)
}
type Mark = { mark: "right" | "carried" | "wrong"; say: string }

function markSteps(steps: Step[], mean: number, texts: string[]): Mark[] {
  let truePrev = mean
  let ownPrev: number | null = null
  return steps.map((step, i) => {
    const expected = step.from(truePrev)
    const value = parseNumber(texts[i] ?? "")
    const bases = ownPrev === null ? [truePrev] : [ownPrev, truePrev]
    let result: Mark
    if (value === null) {
      result = { mark: "wrong", say: "Type a number, such as 0.00244 or 2.44 x 10^-3." }
    } else if (matches(step, value, expected)) {
      result = { mark: "right", say: "" }
    } else if (ownPrev !== null && matches(step, value, step.from(ownPrev))) {
      result = { mark: "carried", say: "The method is right. It uses your earlier wrong value, so it still gets the mark. Fix the earlier step and redo this one." }
    } else {
      const slip = step.slips.find((s) => bases.some((b) => near(value, s.value(b, mean))))
      const rounded = bases.some((b) => near(value, step.from(b), 0.05))
      result = {
        mark: "wrong",
        say: slip ? slip.say : rounded ? `Close, but not accurate enough. Keep at least four figures until the last step. ${step.how}` : step.how,
      }
    }
    truePrev = expected
    ownPrev = value
    return result
  })
}
function solve(steps: Step[], mean: number): number[] {
  let prev = mean
  return steps.map((s) => (prev = s.from(prev)))
}
function average(values: number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0
}
function spread(values: number[]): number {
  return values.length ? Math.round((Math.max(...values) - Math.min(...values)) * 100) / 100 : 0
}
function concordant(values: number[]): boolean {
  return values.length >= 2 && spread(values) <= 0.1
}
function accurate(c: Case, conc: number, mean: number): boolean {
  return Math.abs(mean - equivalence(c, conc)) <= 0.2
}

// ------------------------------------------------------------ Saved work

type Titre = { no: number; start: number; end: number; titre: number; indicator: string }
type Work = {
  seed: number
  no: number
  indicator: string
  start: number | null
  drops: number
  titres: Titre[]
  used: number[]
  answers: Record<string, string>
  checked: Record<string, string> | null
  first: boolean[] | null
  revealed: boolean
}
function newWork(seed: number): Work {
  return {
    seed, no: 1, indicator: "pp", start: null, drops: 0, titres: [], used: [],
    answers: {}, checked: null, first: null, revealed: false,
  }
}

// ------------------------------------------------------------ Drawing

function Bench(props: {
  c: Case
  ind: Indicator
  reading: number
  added: number
  pH: number
  tap: number
  splash: boolean
  progress: number
  onTap: (tap: number) => void
}) {
  const { c, ind, reading, added, pH, tap, splash, progress } = props
  const text = colour("text")
  const muted = colour("muted")
  const f = basicPart(ind, pH)
  const now = wordIndex(ind, pH)
  const small = 20 + reading * 4
  const surface = 385 - (added + PIPETTE) * 0.7
  const half = (y: number) => 18 + ((y - 315) * 47) / 90
  const liquid = `M${100 - half(surface)},${surface} L${100 + half(surface)},${surface} L165,405 L35,405 Z`
  const ticks: number[] = []
  for (let t = Math.ceil((reading - 1.04) * 10); t <= Math.floor((reading + 1.04) * 10); t++) {
    if (t >= 0 && t <= 500) ticks.push(t)
  }
  const titrantPart = c.side === "acid" ? 1 : 0
  const angle = (tap * Math.PI) / 2
  return (
    <Stage width={400} height={420} label={`Burette above a conical flask. The flask is ${ind.words[now]}. The tap is ${tap > 0 ? "open" : "closed"}.`}>
      {/* Burette */}
      <rect x={90} y={small} width={20} height={232 - small} fill={muted} opacity={0.3} />
      <path d="M90,8 L90,232 L97,242 L97,262 L99,272 M110,8 L110,232 L103,242 L103,262 L101,272" fill="none" stroke={text} strokeWidth={1.5} />
      {[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50].map((n) => (
        <g key={n}>
          <line x1={90} x2={n % 10 === 0 ? 101 : 97} y1={20 + n * 4} y2={20 + n * 4} stroke={text} strokeWidth={1} />
          {n % 10 === 0 && <text x={83} y={25 + n * 4} fontSize={14} textAnchor="end" fill={text}>{n}</text>}
        </g>
      ))}
      {/* Tap */}
      <circle cx={100} cy={252} r={8} fill={colour("surface")} stroke={text} strokeWidth={1.5} />
      <line
        x1={100 - 12 * Math.cos(angle)} y1={252 - 12 * Math.sin(angle)}
        x2={100 + 12 * Math.cos(angle)} y2={252 + 12 * Math.sin(angle)}
        stroke={colour("brand")} strokeWidth={4} strokeLinecap="round"
      />
      <line x1={135} x2={215} y1={252} y2={252} stroke={colour("border")} strokeWidth={6} strokeLinecap="round" />
      <text x={122} y={284} fontSize={14} fill={muted}>{tap > 0 ? "Drag back to close" : "Drag to open the tap"}</text>
      {/* Close-up */}
      <line x1={112} y1={small} x2={230} y2={115} stroke={muted} strokeDasharray="3 4" />
      <rect x={230} y={15} width={160} height={200} rx={8} fill={colour("surface")} stroke={colour("border")} strokeWidth={1.5} />
      <path d="M245,106 Q285,124 325,106 L325,214 L245,214 Z" fill={muted} opacity={0.3} />
      <path d="M245,106 Q285,124 325,106" fill="none" stroke={text} strokeWidth={2} />
      <path d="M245,16 L245,214 M325,16 L325,214" stroke={text} strokeWidth={1.5} />
      {ticks.map((t) => {
        const y = 115 + (t / 10 - reading) * 95
        const length = t % 10 === 0 ? 46 : t % 5 === 0 ? 30 : 18
        return (
          <g key={t}>
            <line x1={325 - length} x2={325} y1={y} y2={y} stroke={text} strokeWidth={t % 10 === 0 ? 2 : 1} />
            {t % 10 === 0 && y > 24 && y < 208 && <text x={334} y={y + 6} fontSize={18} fill={text}>{t / 10}</text>}
          </g>
        )
      })}
      <text x={310} y={233} fontSize={14} textAnchor="middle" fill={muted}>Close-up, in cm³</text>
      {/* Flask */}
      <path d={liquid} fill={muted} opacity={0.14} />
      <path d={liquid} fill={colour(ind.acid.colour)} opacity={ind.acid.opacity * (1 - f)} />
      <path d={liquid} fill={colour(ind.base.colour)} opacity={ind.base.opacity * f} />
      {splash && (
        <ellipse
          cx={100} cy={surface + 7} rx={8 + 22 * progress} ry={6}
          fill={colour(titrantPart ? ind.base.colour : ind.acid.colour)}
          opacity={titrantPart ? ind.base.opacity : ind.acid.opacity}
        />
      )}
      {tap > 0 && <line x1={100} x2={100} y1={272} y2={surface} stroke={muted} strokeWidth={1 + 2 * tap} />}
      {tap === 0 && splash && <circle cx={100} cy={300} r={4} fill={muted} />}
      <path d="M80,287 L82,291 L82,315 L35,405 L165,405 L118,315 L118,291 L120,287" fill="none" stroke={text} strokeWidth={2} strokeLinejoin="round" />
      <rect x={25} y={408} width={150} height={6} rx={2} fill={colour("border")} />
      {/* Colour key */}
      <text x={285} y={318} fontSize={14} textAnchor="middle" fill={text}>{`Flask now: ${ind.words[now]}`}</text>
      {ind.words.map((w, i) => {
        const part = i === 0 ? 0 : i === 1 ? 0.4 : 1
        const x = 215 + i * 70
        return (
          <g key={w}>
            <circle cx={x} cy={350} r={15} fill={colour(ind.acid.colour)} opacity={ind.acid.opacity * (1 - part)} />
            <circle cx={x} cy={350} r={15} fill={colour(ind.base.colour)} opacity={ind.base.opacity * part} />
            <circle cx={x} cy={350} r={15} fill="none" stroke={i === now ? text : colour("border")} strokeWidth={i === now ? 3 : 1.5} />
            <text x={x} y={386} fontSize={13} textAnchor="middle" fill={i === now ? text : muted}>{w}</text>
          </g>
        )
      })}
      <text x={285} y={408} fontSize={13} textAnchor="middle" fill={muted}>low pH to high pH</text>
      <Handle
        x={135 + tap * 80} y={252} label="Burette tap, right to open" colour="brand"
        bounds={{ minX: 135, maxX: 215, minY: 252, maxY: 252 }}
        onMove={(x) => props.onTap(clamp((x - 135) / 80, 0, 1))}
      />
    </Stage>
  )
}

// ------------------------------------------------------------ Targets

function Targets(props: { title: string; items: { label: string; done: boolean; note?: string }[] }) {
  const met = props.items.filter((g) => g.done).length
  return (
    <Card title={props.title} note={`${met} of ${props.items.length} met`}>
      <Stack gap="sm">
        {props.items.map((g) => (
          <Row key={g.label} gap="sm" align="start">
            <Badge tone={g.done ? "good" : "neutral"}>{g.done ? "Done" : "To do"}</Badge>
            <Text size="sm">{g.note ? `${g.label}. ${g.note}.` : g.label}</Text>
          </Row>
        ))}
      </Stack>
    </Card>
  )
}

// ------------------------------------------------------------ Lab

type Note = { tone: "right" | "wrong" | "partial" | "info"; title: string; text: string }

export default function Lab() {
  const [caseId, setCaseId] = useSaved<string>("case-v1", "hcl")
  const [all, setAll] = useSaved<Record<string, Work>>("work-v1", {})
  const [done, setDone] = useSaved<Record<string, string>>("done-v1", {})
  const [tab, setTab] = useSaved<string>("tab-v1", "titrate")
  const { record } = useAttempts()
  const [tap, setTap] = useState(0)
  const [pouring, setPouring] = useState(0)
  const [splash, setSplash] = useState(0)
  const [entry, setEntry] = useState("")
  const [note, setNote] = useState<Note | null>(null)
  const carry = useRef(0)

  const c = findCase(caseId)
  const work = all[c.id] ?? newWork(1)
  const sample = makeSample(c, work.seed)
  const setup = runSetup(c, work.seed, work.no)
  const ind = findIndicator(work.indicator)
  const room = FULL - setup.start - work.drops
  const drops = work.drops + Math.min(pouring, room)
  const added = drops * DROP
  const reading = (setup.start + drops) / PER_CM3
  const pH = flaskPH(c, sample.conc, added, setup.pipette)
  const locked = work.first !== null
  const canPour = work.start !== null && !locked
  const empty = setup.start + drops >= FULL

  const update = (change: (w: Work) => Work) =>
    setAll((p) => ({ ...p, [c.id]: change(p[c.id] ?? newWork(1)) }))

  useTicker((dt) => {
    const seconds = Math.min(dt, 0.1)
    if (tap > 0) {
      carry.current += seconds * 80 * tap * tap
      const whole = Math.floor(carry.current)
      if (whole > 0) {
        carry.current -= whole
        setPouring((p) => Math.min(p + whole, room))
      }
    }
    if (splash > 0) setSplash((s) => Math.max(0, s - seconds))
  }, tap > 0 || splash > 0)

  function closeTap() {
    if (pouring > 0) update((w) => ({ ...w, drops }))
    setPouring(0)
    setTap(0)
  }
  function moveTap(next: number) {
    if (locked) return
    if (!canPour) {
      setNote({ tone: "info", title: "Read the burette first", text: "Record the starting reading before you open the tap. You can't go back to it afterwards." })
      return
    }
    if (next < 0.06) closeTap()
    else {
      setTap(next)
      setSplash(0.6)
    }
  }
  function oneDrop() {
    if (!canPour || empty) return
    update((w) => ({ ...w, drops: Math.min(drops + 1, FULL - setup.start) }))
    setPouring(0)
    setTap(0)
    setSplash(0.6)
  }
  function changeCase(id: string) {
    closeTap()
    setNote(null)
    setEntry("")
    setCaseId(id)
  }
  function recordReading() {
    if (locked) return
    closeTap()
    const value = parseNumber(entry)
    if (value === null) {
      setNote({ tone: "info", title: "Type the reading", text: "Read the bottom of the curved surface in the close-up, to the nearest 0.05 cm³." })
      return
    }
    if (Math.abs(value - reading) > 0.051) {
      setNote({
        tone: "wrong", title: "Check that reading",
        text: "The numbers increase down the burette. Find the whole number above the bottom of the curve, then count down 0.10 for each small mark. Between two marks is 0.05.",
      })
      return
    }
    if (work.start === null) {
      update((w) => ({ ...w, start: value }))
      setEntry("")
      setNote({ tone: "info", title: `Start: ${value.toFixed(2)} cm³`, text: `Now open the tap. Stop when the flask ${c.side === "acid" ? ind.aimUp : ind.aimDown}.` })
      return
    }
    if (drops === 0) {
      setNote({ tone: "info", title: "Nothing added yet", text: "Run some solution from the burette before you take the final reading." })
      return
    }
    const titre = Math.round((value - work.start) * 100) / 100
    const row: Titre = { no: work.no, start: work.start, end: value, titre, indicator: ind.id }
    const comment = runComment(c, sample.conc, ind, setup.pipette, added)
    update((w) => ({ ...w, titres: [...w.titres, row], no: w.no + 1, start: null, drops: 0 }))
    setEntry("")
    setNote({ tone: comment.startsWith("You stopped at") ? "right" : "partial", title: `Run ${work.no}: ${titre.toFixed(2)} cm³`, text: `${comment} The burette and flask are ready for run ${work.no + 1}.` })
  }
  function restartRun() {
    setTap(0)
    setPouring(0)
    setEntry("")
    setNote(null)
    update((w) => ({ ...w, no: w.no + 1, start: null, drops: 0 }))
  }
  function newSample() {
    setTap(0)
    setPouring(0)
    setEntry("")
    setNote(null)
    update((w) => newWork(w.seed + 1))
    setTab("titrate")
  }

  // Calculation
  const chosen = work.titres.filter((t) => work.used.includes(t.no))
  const values = chosen.map((t) => t.titre)
  const agree = concordant(values)
  const mean = average(values)
  const steps = c.steps(sample)
  const texts = steps.map((s) => work.answers[s.id] ?? "")
  const filled = texts.every((t) => t.trim() !== "")
  const checked = work.checked
  const marks = checked ? markSteps(steps, mean, steps.map((s) => checked[s.id] ?? "")) : null
  const allRight = marks !== null && marks.every((m) => m.mark === "right")
  const finished = work.first !== null && (work.revealed || allRight)
  const veq = equivalence(c, sample.conc)
  const good = accurate(c, sample.conc, mean)

  function markWork() {
    if (!agree || !filled) return
    const result = markSteps(steps, mean, texts)
    const first = [...result.map((m) => m.mark !== "wrong"), good]
    if (work.first === null) {
      const score = first.filter(Boolean).length
      record({ score, outOf: first.length, label: c.name })
      setDone((p) => ({ ...p, [c.id]: `${score} of ${first.length}` }))
    }
    update((w) => ({ ...w, checked: { ...w.answers }, first: w.first ?? first }))
  }

  const titresCard = (
    <Card title="Your titres" note="Tick the ones to use in your mean.">
      <Stack gap="sm">
        {work.titres.length === 0 ? (
          <Text muted>Each run you record appears here. Treat the first as a rough run.</Text>
        ) : (
          <Table
            columns={[
              { key: "use", label: "Run" },
              { key: "start", label: "Start", align: "right" },
              { key: "end", label: "Final", align: "right" },
              { key: "titre", label: "Titre", align: "right" },
            ]}
            rows={work.titres.map((t) => ({
              use: (
                <Checkbox
                  label={String(t.no)} checked={work.used.includes(t.no)} disabled={locked}
                  onChange={(on) => update((w) => ({ ...w, used: on ? [...w.used, t.no] : w.used.filter((n) => n !== t.no) }))}
                />
              ),
              start: t.start.toFixed(2), end: t.end.toFixed(2), titre: t.titre.toFixed(2),
            }))}
            highlight={(i) => {
              const t = work.titres[i]
              return t && work.used.includes(t.no) ? (agree ? "good" : "warn") : undefined
            }}
          />
        )}
        {values.length >= 2 && !agree && (
          <Feedback tone="partial" title="Not concordant">
            {`These differ by ${spread(values).toFixed(2)} cm³. Use titres within 0.10 cm³ of each other, and do another run if you need one.`}
          </Feedback>
        )}
        {agree && tab === "titrate" && (
          <Button variant="primary" onClick={() => { closeTap(); setTab("calculate") }}>Go to the calculation</Button>
        )}
      </Stack>
    </Card>
  )

  const titrate = (
    <Split
      main={
        <Stack>
          <Text strong>
            {locked
              ? "This sample has been marked. Start a new sample to titrate again."
              : work.start === null
                ? `Run ${work.no}: read the burette and record where it starts.`
                : `Run ${work.no}: add ${c.titrant} until the flask ${c.side === "acid" ? ind.aimUp : ind.aimDown}.`}
          </Text>
          <Bench
            c={c} ind={ind} reading={reading} added={added} pH={pH} tap={tap} splash={splash > 0 || tap > 0}
            progress={clamp(added / veq, 0, 1)} onTap={moveTap}
          />
          <Row>
            <Button variant={work.start === null ? "outline" : "primary"} onClick={oneDrop} disabled={!canPour || empty}>Add one drop</Button>
            <Button onClick={closeTap} disabled={tap === 0}>Close tap</Button>
            <Button variant="quiet" onClick={restartRun} disabled={locked || (work.start === null && drops === 0)}>Discard this run</Button>
          </Row>
          {empty && <Feedback tone="wrong" title="The burette has reached 50.00 cm³">You are far past the end point. Discard this run and stop sooner.</Feedback>}
          <Row align="end">
            <TextInput
              label={work.start === null ? "Starting reading (cm³)" : "Final reading (cm³)"}
              value={entry} onChange={setEntry} onEnter={recordReading} placeholder="0.00" disabled={locked}
            />
            <Button variant={work.start === null ? "primary" : "outline"} onClick={recordReading} disabled={locked}>Record reading</Button>
          </Row>
          {note && <Feedback tone={note.tone} title={note.title}>{note.text}</Feedback>}
        </Stack>
      }
      side={
        <Stack>
          <Card title="Indicator" note={`${ind.name} changes from pH ${ind.lo.toFixed(1)} to ${ind.hi.toFixed(1)}.`}>
            <Stack gap="sm">
              <Segmented
                label="Indicator in the flask" value={ind.id} disabled={locked || drops > 0}
                options={INDICATORS.map((i) => ({ value: i.id, label: i.name }))}
                onChange={(id) => { setNote(null); update((w) => ({ ...w, indicator: id })) }}
              />
              {drops > 0 && !locked && <Text muted size="sm">You can change it at the start of the next run.</Text>}
              <Hint label="Help choosing">
                The colour should change where the pH jumps. With a strong acid and a strong alkali the jump runs from about pH 4 to 10. A weak acid keeps only the top part of that jump, and a weak alkali keeps only the bottom part.
              </Hint>
            </Stack>
          </Card>
          {titresCard}
          <Targets
            title="For this sample"
            items={[
              { label: "Pick two or more titres within 0.10 cm³", done: agree },
              { label: "Get every step of the calculation right", done: allRight },
              { label: "Mean titre within 0.20 cm³ of the true value", done: locked && good, note: locked ? undefined : "Shown after marking" },
            ]}
          />
        </Stack>
      }
    />
  )

  const solved = solve(steps, mean)
  const trueFinal = solve(steps, veq)[steps.length - 1] ?? 0
  const ownFinal = solved[steps.length - 1] ?? 0
  const badTitre = chosen.find((t) => !suits(c, sample.conc, findIndicator(t.indicator)))
  const shown = findIndicator((badTitre ?? chosen[0])?.indicator ?? "pp")
  const lastLabel = steps[steps.length - 1]?.label ?? ""

  const calculate = !agree ? (
    <Stack>
      <Feedback tone="info" title="Titres needed">Tick two or more titres that agree within 0.10 cm³. Your calculation uses your own results.</Feedback>
      {titresCard}
      <Row><Button variant="primary" onClick={() => setTab("titrate")}>Back to the bench</Button></Row>
    </Stack>
  ) : (
    <Stack>
      <Split
        main={
          <Stack>
            <Text strong>Work through each step from your ticked titres. Keep four figures as you go.</Text>
            {steps.map((s, i) => {
              const m = marks?.[i]
              const current = checked !== null && checked[s.id] === work.answers[s.id]
              return (
                <Stack key={s.id} gap="sm">
                  <TextInput
                    label={`${i + 1}. ${s.label}`} value={work.answers[s.id] ?? ""} disabled={finished}
                    status={m && current ? (m.mark === "wrong" ? "wrong" : "right") : undefined}
                    onChange={(t) => update((w) => ({ ...w, answers: { ...w.answers, [s.id]: t } }))}
                  />
                  {m && current && !finished && m.mark !== "right" && (
                    <Feedback tone={m.mark === "carried" ? "partial" : "wrong"} title={m.mark === "carried" ? "Right method, earlier error" : "Not right yet"}>{m.say}</Feedback>
                  )}
                </Stack>
              )
            })}
            {!finished && (
              <Row>
                <Button variant="primary" onClick={markWork} disabled={!filled}>{work.first === null ? "Mark my calculation" : "Mark again"}</Button>
                {work.first !== null && <Button variant="quiet" onClick={() => update((w) => ({ ...w, revealed: true }))}>Show the worked answer</Button>}
              </Row>
            )}
            {!finished && !filled && <Text muted size="sm">Fill in every step to have it marked. The first marking sets your score.</Text>}
          </Stack>
        }
        side={
          <Stack>
            <Card title="Data">
              <Stack gap="sm">
                <Text strong>{c.equation}</Text>
                <Text>{`${c.titrant} in the burette: 0.100 mol/dm³`}</Text>
                <Text>{`Volume of ${c.flask} in the flask: 25.00 cm³`}</Text>
                {c.given(sample).map((g) => <Text key={g}>{g}</Text>)}
              </Stack>
            </Card>
            {titresCard}
          </Stack>
        }
      />
      {finished && work.first && (
        <Stack>
          <Results
            score={work.first.filter(Boolean).length} outOf={work.first.length} onRetry={newSample}
            items={[
              ...steps.map((s, i) => ({
                label: s.label, right: work.first?.[i] ?? false,
                detail: `${s.work(i === 0 ? mean : solved[i - 1] ?? mean)} = ${i === 0 ? mean.toFixed(2) : fmt(solved[i] ?? 0)}`,
              })),
              { label: "Mean titre within 0.20 cm³ of the true value", right: good, detail: `Yours ${mean.toFixed(2)} cm³, true ${veq.toFixed(2)} cm³` },
            ]}
          >
            <Text muted size="sm">The score is from your first marking. Try again gives you a new sample with a different result.</Text>
          </Results>
          <Stats
            items={[
              { label: `From your titres: ${lastLabel}`, value: fmt(ownFinal) },
              { label: "True value", value: fmt(trueFinal), tone: "good" },
              { label: "Error", value: `${(((ownFinal - trueFinal) / trueFinal) * 100).toFixed(1)}%`, tone: good ? "good" : "warn" },
            ]}
          />
          {badTitre ? (
            <Feedback tone="wrong" title={`${shown.name} was the wrong indicator here`}>
              {`Its end point comes at about ${endVolume(c, sample.conc, shown).toFixed(1)} cm³, but the reaction is complete at ${veq.toFixed(2)} cm³. Close agreement between runs did not show this, because every run had the same error.`}
            </Feedback>
          ) : good ? (
            <Feedback tone="right" title="An accurate titration">{`${shown.name} changes colour on the steep part of the curve, so the end point and the equivalence point nearly coincide.`}</Feedback>
          ) : (
            <Feedback tone="partial" title="The indicator was suitable, but the titres were off">
              {mean > veq ? "Your runs went past the end point. Add single drops for the last 1 cm³." : "Your runs stopped before the end point. Wait until the colour change stays."}
            </Feedback>
          )}
          <Chart
            series={[{ label: "pH in the flask", points: curve(c, sample.conc), colour: "brand" }]}
            x={{ label: `${c.titrant} added (cm³)`, min: 0, max: 40 }}
            y={{ label: "pH", min: 0, max: 14 }}
            lines={[
              { y: shown.lo, label: `${shown.name} ${shown.lo.toFixed(1)}`, colour: "warn" },
              { y: shown.hi, label: shown.hi.toFixed(1), colour: "warn" },
              { x: mean, label: "Your titre", colour: "bad" },
              ...(Math.abs(mean - veq) > 0.5 ? [{ x: veq, label: "Equivalence", colour: "good" as const }] : []),
            ]}
          />
          <Row>
            <Button
              variant="quiet"
              onClick={() => askBlitz(`I titrated ${c.flask} with 0.100 mol/dm³ ${c.titrant} using ${shown.name.toLowerCase()}. How does the shape of the pH curve decide which indicators are suitable for this titration?`)}
            >
              Ask about this curve
            </Button>
          </Row>
        </Stack>
      )}
    </Stack>
  )

  return (
    <Stack>
      <Row justify="between" align="end">
        <Select
          label="Sample" value={c.id} onChange={changeCase}
          options={CASES.map((k) => ({ value: k.id, label: `${k.no}. ${k.name}${done[k.id] ? ` (${done[k.id]})` : ""}` }))}
        />
        {locked ? <Badge tone="good">Marked</Badge> : <Badge>{`${c.titrant} in the burette`}</Badge>}
      </Row>
      <Text>{c.brief(sample)}</Text>
      <Tabs
        value={tab} onChange={(id) => { closeTap(); setTab(id) }}
        tabs={[
          { id: "titrate", label: "Titrate", content: titrate },
          { id: "calculate", label: "Calculate", content: calculate },
        ]}
      />
      <ProgressBar label="Samples marked" value={Object.keys(done).length} max={CASES.length} />
      <Text muted size="sm">The samples and their results are made up for this exercise.</Text>
    </Stack>
  )
}

function curve(c: Case, conc: number): [number, number][] {
  const veq = equivalence(c, conc)
  const volumes: number[] = []
  for (let v = 0; v <= 40; v += 0.5) volumes.push(v)
  for (let d = -10; d <= 10; d++) volumes.push(veq + d * 0.04)
  return volumes.sort((a, b) => a - b).map((v): [number, number] => [v, flaskPH(c, conc, v)])
}

// ------------------------------------------------------------ Checks

function modelTexts(steps: Step[], mean: number, figures: number): string[] {
  return solve(steps, mean).map((v, i) => (i === 0 ? v.toFixed(2) : v.toPrecision(figures)))
}
function expectPH(id: string, conc: number, added: number, want: number, tol: number): true | string {
  const got = flaskPH(findCase(id), conc, added)
  return Math.abs(got - want) <= tol || `${id} at ${added} cm³: expected pH ${want}, got ${got.toFixed(3)}`
}

export const checks: Check[] = [
  { name: "0.1 M HCl starts at pH 1", run: () => expectPH("hcl", 0.1, 0, 1, 0.01) },
  { name: "Strong acid and alkali meet at pH 7", run: () => expectPH("hcl", 0.1, 25, 7, 0.02) },
  { name: "Half-neutralised ethanoic acid has pH = pKa", run: () => expectPH("vinegar", 0.1, 12.5, 4.76, 0.02) },
  { name: "0.1 M ammonia is pH 11.12", run: () => expectPH("ammonia", 0.1, 0, 11.12, 0.02) },
  { name: "0.05 M sodium carbonate is pH 11.50", run: () => expectPH("sodaash", 0.05, 0, 11.5, 0.03) },
  {
    name: "pH stays possible and moves one way in every titration",
    run: () => {
      for (const c of CASES) {
        const s = makeSample(c, 3)
        let last = flaskPH(c, s.conc, 0)
        for (let v = 0.5; v <= 50; v += 0.5) {
          const now = flaskPH(c, s.conc, v)
          if (!Number.isFinite(now) || now < 0 || now > 14) return `${c.id} at ${v} cm³ gave pH ${now}`
          if (c.side === "acid" ? now < last - 1e-6 : now > last + 1e-6) return `${c.id} pH turned back at ${v} cm³`
          last = now
        }
      }
      return true
    },
  },
  {
    name: "The right indicators suit each titration",
    run: () => {
      const want: Record<string, string> = {
        hcl: "mo,pr,pp", h2so4: "mo,pr,pp", vinegar: "pr,pp", ammonia: "mo,pr", sodaash: "mo", washing: "mo",
      }
      for (const c of CASES) {
        for (let seed = 1; seed <= 6; seed++) {
          const s = makeSample(c, seed)
          const got = INDICATORS.filter((i) => suits(c, s.conc, i)).map((i) => i.id).join(",")
          if (got !== want[c.id]) return `${c.id} sample ${seed}: expected ${want[c.id]}, got ${got}`
        }
      }
      return true
    },
  },
  {
    name: "Phenolphthalein stops carbonate about halfway",
    run: () => {
      const c = findCase("sodaash")
      const part = endVolume(c, 0.05, findIndicator("pp")) / equivalence(c, 0.05)
      return Math.abs(part - 0.5) < 0.03 || `expected about 0.5, got ${part.toFixed(3)}`
    },
  },
  {
    name: "Careful dropwise work gives an accurate titre within the burette",
    run: () => {
      for (const c of CASES) {
        const ind = findIndicator(c.side === "acid" ? "pp" : "mo")
        for (let seed = 1; seed <= 5; seed++) {
          const s = makeSample(c, seed)
          const setup = runSetup(c, seed, 2)
          const titre = Math.ceil(endVolume(c, s.conc, ind, setup.pipette) * PER_CM3) / PER_CM3
          if (!accurate(c, s.conc, titre)) return `${c.id} sample ${seed}: titre ${titre}, true ${equivalence(c, s.conc).toFixed(2)}`
          if (setup.start + titre * PER_CM3 > FULL - 100) return `${c.id} sample ${seed} nearly empties the burette`
        }
      }
      return true
    },
  },
  {
    name: "Model answers pass for every sample, to 3 or 5 figures",
    run: () => {
      for (const c of CASES) {
        for (let seed = 1; seed <= 6; seed++) {
          const s = makeSample(c, seed)
          const steps = c.steps(s)
          const mean = equivalence(c, s.conc)
          for (const figures of [3, 5]) {
            const marks = markSteps(steps, mean, modelTexts(steps, mean, figures))
            const bad = marks.findIndex((m) => m.mark !== "right")
            if (bad >= 0) return `${c.id} sample ${seed}, step ${bad + 1} to ${figures} figures was marked ${marks[bad]?.mark}`
          }
        }
      }
      return true
    },
  },
  {
    name: "A worked HCl example comes out right",
    run: () => {
      const c = findCase("hcl")
      const got = solve(c.steps(makeSample(c, 1)), 24.4)[3] ?? 0
      return Math.abs(got - 0.0976) < 1e-9 || `expected 0.0976, got ${got}`
    },
  },
  {
    name: "Washing soda gives a whole number for x",
    run: () => {
      const c = findCase("washing")
      const s = makeSample(c, 2)
      const x = solve(c.steps(s), equivalence(c, s.conc))[5] ?? NaN
      return (Math.abs(x - Math.round(x)) < 1e-6 && x > 4.9 && x < 10.1) || `got x = ${x}`
    },
  },
  {
    name: "Blank answers fail",
    run: () => {
      const c = findCase("vinegar")
      const marks = markSteps(c.steps(makeSample(c, 1)), 22, [])
      return marks.every((m) => m.mark === "wrong") || "a blank answer was accepted"
    },
  },
  {
    name: "Leaving the volume in cm³ fails and is explained",
    run: () => {
      const c = findCase("hcl")
      const m = markSteps(c.steps(makeSample(c, 1)), 24.4, ["24.40", "2.44", "", ""])[1]
      return (m?.mark === "wrong" && m.say.includes("cm³")) || `got ${m?.mark}: ${m?.say}`
    },
  },
  {
    name: "Missing the 2 : 1 ratio loses one mark, then carries forward",
    run: () => {
      const c = findCase("h2so4")
      const marks = markSteps(c.steps(makeSample(c, 1)), 24, ["24.00", "0.0024", "0.0024", "0.096", "9.418"])
      const got = marks.map((m) => m.mark).join(",")
      return got === "right,right,wrong,carried,carried" || `got ${got}`
    },
  },
  {
    name: "Numbers can be typed in standard form",
    run: () => {
      for (const t of ["0.00244", "2.44e-3", "2.44 x 10^-3", "2.44 × 10⁻³"]) {
        const got = parseNumber(t)
        if (got === null || Math.abs(got - 0.00244) > 1e-9) return `${t} was read as ${got}`
      }
      return (parseNumber("") === null && parseNumber("abc") === null) || "text was read as a number"
    },
  },
  {
    name: "Concordance needs two titres within 0.10 cm³",
    run: () => {
      if (!concordant([24.4, 24.5])) return "24.40 and 24.50 should agree"
      if (concordant([24.4, 24.55])) return "24.40 and 24.55 should not agree"
      return !concordant([24.4]) || "one titre is not enough"
    },
  },
]