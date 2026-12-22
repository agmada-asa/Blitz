import { useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import {
  Stack, Row, Split, Card, Heading, Text, Button, NumberInput, TextArea, Select, Switch, Segmented,
  Feedback, Hint, Stats, Table, Chart, Stage, Buckets, Disclosure,
  useSaved, useAttempts, askBlitz, colour, shuffle, random, clamp, formatNumber,
} from "blitz"
import type { Check } from "blitz"

type Cond = "con" | "neu" | "inc"
type Trial = { c: Cond; ink: number; word: string; rt: number; ok: boolean }
type Stim = { c: Cond; ink: number; word: string }

const COLOURS = ["Red", "Green", "Blue", "Yellow"]
// The ink colours are the stimulus, so they are fixed and always shown on the same dark panel.
const INK = ["#ff5252", "#3ccf6e", "#4f9bff", "#ffdd33"]
const CONDS: Cond[] = ["con", "neu", "inc"]
const NAME: Record<Cond, string> = { con: "Congruent", neu: "Neutral", inc: "Incongruent" }
const CCOL: Record<Cond, 1 | 2 | 3> = { con: 1, neu: 2, inc: 3 }
const MIN_RT = 200
const MAX_RT = 2500

function makeTrials(perCond: number, seed: number): Stim[] {
  const out: Stim[] = []
  for (let k = 0; k < perCond; k++) {
    const ink = k % 4
    const other = (ink + 1 + (Math.floor(k / 4) % 3)) % 4
    out.push({ c: "con", ink, word: COLOURS[ink].toUpperCase() })
    out.push({ c: "neu", ink, word: "XXXX" })
    out.push({ c: "inc", ink, word: COLOURS[other].toUpperCase() })
  }
  return shuffle(out, seed)
}

const sum = (x: number[]) => x.reduce((a, b) => a + b, 0)
const mean = (x: number[]) => (x.length ? sum(x) / x.length : 0)
function median(x: number[]) {
  if (!x.length) return 0
  const s = [...x].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
function sd(x: number[]) {
  if (x.length < 2) return 0
  const m = mean(x)
  return Math.sqrt(sum(x.map((v) => (v - m) ** 2)) / (x.length - 1))
}
const breaksRule = (t: Trial) => !t.ok || t.rt < MIN_RT || t.rt > MAX_RT
const times = (ts: Trial[], c: Cond) => ts.filter((t) => t.c === c).map((t) => t.rt)
const enough = (ts: Trial[]) => CONDS.every((c) => times(ts.filter((t) => !breaksRule(t)), c).length >= 6)
const gap = (ts: Trial[]) => mean(times(ts, "inc")) - mean(times(ts, "con"))
function cleanProblem(ts: Trial[], excluded: number[]) {
  const missed = ts.filter((t, i) => breaksRule(t) && !excluded.includes(i)).length
  const extra = ts.filter((t, i) => !breaksRule(t) && excluded.includes(i)).length
  return { missed, extra }
}
// How far dropping trials the rule keeps has shifted the incongruent − congruent gap.
function gapShift(ts: Trial[], excluded: number[]) {
  const now = ts.filter((_, i) => !excluded.includes(i))
  const restored = ts.filter((t, i) => !excluded.includes(i) || !breaksRule(t))
  return gap(now) - gap(restored)
}

// ---------- design
const DESIGN_Q: { key: string; label: string; right: string; why: string; options: [string, string][] }[] = [
  { key: "iv", label: "Independent variable", right: "type", why: "The independent variable is what the experimenter changes: here, whether the word matches, clashes with or says nothing about the ink.",
    options: [["time", "Time taken to respond"], ["type", "Trial type: congruent, neutral or incongruent"], ["ink", "Which of the four ink colours is shown"], ["errors", "Number of errors"]] },
  { key: "dv", label: "Main dependent variable", right: "time", why: "The dependent variable is what you measure to see the effect. Operationalise it with a unit.",
    options: [["type", "Trial type"], ["effect", "Whether the person is distracted"], ["time", "Time from word appearing to response, in ms"], ["word", "The word on screen"]] },
  { key: "design", label: "Experimental design", right: "rm", why: "You took part in every condition, so this is repeated measures. It removes differences between people from the comparison.",
    options: [["ig", "Independent groups"], ["rm", "Repeated measures"], ["mp", "Matched pairs"]] },
  { key: "neutral", label: "Why include neutral XXXX trials?", right: "base", why: "A baseline lets you tell slowing by a clashing word (interference) apart from speeding by a matching one (facilitation).",
    options: [["long", "To make the test longer"], ["base", "As a baseline with no colour word"], ["hide", "To stop you seeing the colours"]] },
  { key: "null", label: "Null hypothesis", right: "chance", why: "The null says any difference is down to chance variation. It is the thing a statistical test tries to rule out.",
    options: [["never", "Nobody is ever slowed by a clashing word"], ["prove", "The Stroop effect will not be proved"], ["chance", "Trial type makes no difference to response time; any gap is chance"]] },
]
function hypothesisProblem(a: Record<string, string>): string | null {
  const { dir, first, second } = a
  if (!dir || !first || !second) return "Complete all three parts of the hypothesis."
  if (first === second) return "A hypothesis compares two different conditions."
  if (dir === "different") return "That is non-directional. Past research since Stroop (1935) predicts which way the difference goes, so say which."
  if (first === "neu" || second === "neu") return "The strongest predicted difference is between the clashing and the matching trials. Compare those."
  const ok = (dir === "longer" && first === "inc") || (dir === "shorter" && first === "con")
  return ok ? null : "This predicts the opposite of the Stroop effect. Reading is hard to switch off, so think about what a clashing word does."
}
const designOk = (a: Record<string, string>) => DESIGN_Q.every((q) => a[q.key] === q.right) && hypothesisProblem(a) === null

// ---------- describe
type Nums = Record<string, number | null>
function describeTruth(kept: Trial[]): Record<string, number> {
  const m = (c: Cond) => mean(times(kept, c))
  return { con: m("con"), neu: m("neu"), inc: m("inc"), int: m("inc") - m("con"), fac: m("neu") - m("con"), med: median(times(kept, "inc")) }
}
function markDescribe(kept: Trial[], a: Nums) {
  const t = describeTruth(kept)
  return Object.fromEntries(Object.keys(t).map((k) => [k, a[k] != null && Math.abs((a[k] as number) - t[k]) <= 1])) as Record<string, boolean>
}

// ---------- graph
type Graph = { type: string; axis: string; bars: boolean }
function graphProblems(g: Graph): string[] {
  const out: string[] = []
  if (g.type === "pie") out.push("A pie chart shows shares of a whole. Three mean times are not parts of a total.")
  if (g.type === "line") out.push("A line suggests there are values between the categories. Trial type is categorical, so use separate bars.")
  if (g.type !== "pie" && g.axis === "cut") out.push("A cut y-axis makes bar heights exaggerate the differences. Start at zero.")
  if (g.type !== "pie" && !g.bars) out.push("Means alone hide how spread out the times were. Show the spread.")
  return out
}

// ---------- randomisation test
function permute(a: number[], b: number[], n: number, seed: number) {
  const pool = [...a, ...b]
  const total = sum(pool)
  const rand = random(seed)
  const out: number[] = []
  for (let k = 0; k < n; k++) {
    let s = 0
    for (let i = 0; i < a.length; i++) {
      const j = i + Math.floor(rand() * (pool.length - i))
      const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp
      s += pool[i]
    }
    out.push(s / a.length - (total - s) / b.length)
  }
  return out
}
const pValue = (diffs: number[], observed: number) => (diffs.filter((d) => d >= observed - 1e-9).length + 1) / (diffs.length + 1)
const fmtP = (p: number) => (p < 0.001 ? "p < 0.001" : "p = " + p.toFixed(Math.abs(p - 0.05) < 0.001 ? 4 : 3))

// ---------- made-up classes
const CLASSES = [
  [82, 45, 96, 31, 70, -12, 58, 104, 66, 40],
  [34, -28, 15, -41, 52, 8, -19, 27, -6, 18],
  [12, 55, -8, 40, 22, 61, -15, 33, 18, 2],
  [120, -60, 90, -45, 150, -30, 10, -80, 100, -15],
]
const BASE = [612, 548, 703, 590, 655, 521, 634, 577, 688, 602]
const CRIT = 1.833
function classData(round: number) {
  const diffs = CLASSES[round % CLASSES.length]
  const rows = diffs.map((d, i) => ({ con: BASE[(i + round * 3) % 10], inc: BASE[(i + round * 3) % 10] + d, d }))
  const meanD = mean(diffs)
  const s = Math.round(sd(diffs) * 10) / 10
  const t = meanD / (s / Math.sqrt(diffs.length))
  return { rows, meanD, sd: s, t, sig: t >= CRIT }
}
type ClassAns = { test: string; df: string; mean: number | null; t: number | null; decision: string }
const NO_CLASS: ClassAns = { test: "", df: "", mean: null, t: null, decision: "" }
function markClass(round: number, a: ClassAns) {
  const d = classData(round)
  return {
    test: a.test === "related",
    df: a.df === "9",
    mean: a.mean != null && Math.abs(a.mean - d.meanD) <= 0.05,
    t: a.t != null && Math.abs(a.t - d.t) <= 0.03,
    decision: a.decision === (d.sig ? "reject" : "retain"),
  }
}

// ---------- evaluate
const BUCKETS = [
  { id: "order", label: "Order effect" },
  { id: "person", label: "Participant variable" },
  { id: "place", label: "Situational variable" },
  { id: "demand", label: "Demand characteristics" },
  { id: "general", label: "Limit on generalising" },
]
const PROBLEMS = [
  { id: "block", bucket: "order", label: "All congruent trials come first and all incongruent trials last" },
  { id: "learn", bucket: "order", label: "You get faster as you learn where the buttons are" },
  { id: "cvd", bucket: "person", label: "One person has red–green colour vision deficiency" },
  { id: "sleep", bucket: "person", label: "One person has been awake all night" },
  { id: "noise", bucket: "place", label: "Some are tested in a quiet room, others in a busy café" },
  { id: "screen", bucket: "place", label: "The screen dims halfway through some sessions" },
  { id: "guess", bucket: "demand", label: "Someone guesses the aim and slows down on clashing words on purpose" },
  { id: "sample", bucket: "general", label: "Everyone tested is a psychology student at one college" },
  { id: "task", bucket: "general", label: "Tapping colour names is unlike most everyday attention tasks" },
]
const sortOk = (placed: Record<string, string>, mix: string) => PROBLEMS.every((p) => placed[p.id] === p.bucket) && mix === "order"

// ---------- report
type Facts = { con: number; inc: number; p: number }
/** The last thing a report decides about the null hypothesis. "Cannot accept" it counts as rejecting it. */
function decisionSaid(text: string) {
  let said: "reject" | "retain" | null = null
  const s = text.toLowerCase().replace(/[’‘]/g, "'").replace(/\bh\s?[0₀](?!\w)/g, "null")
  for (const sentence of s.split(/[;!?\n]|\.(?!\d)/)) {
    if (!sentence.includes("null")) continue
    // A "not" only counts in the same part of the sentence: "not significant, so we retain it".
    for (const part of sentence.split(/[,:]|\b(?:so|but|and|because|since|which|means|meaning|that)\b|\b(?:therefore|thus|hence)\b(?=\s+(?:we|i|the|reject|retain|accept))/)) {
      const verb = /\b(reject|retain|accept|keep|kept)/.exec(part)
      // "... and accept the alternative hypothesis" is about the other one.
      if (!verb || (/alternative|experimental|\bh\s?[1₁a](?!\w)/.test(part) && !part.includes("null"))) continue
      const negated = /\b(?:not|cannot|never|fail\w*|unable|insufficient|no|\w+n't)\b/.test(part.slice(0, verb.index))
      said = (verb[1] === "reject") !== negated ? "reject" : "retain"
    }
  }
  return said
}
/** Whether a report gives the right p value: "p = 0.004", "the p-value was 0.004" or a true "p < 0.05". */
function pSaid(text: string, p: number) {
  const found = [...text.toLowerCase().matchAll(
    /\bp(?:[\s-]*values?)?\s*(?:(?:was|is|of|at|to|equals|equal|came|out|about|around|approximately)\s+)*(<=|>=|[=<>≤≥:]|less than|below|under|greater than|more than|above|over)?\s*(0?\.\d+)/g
  )].map(([, sign = "=", digits]) => {
    const v = Number(digits)
    if (/^(<|≤|less|below|under)/.test(sign)) return { exact: false, ok: (p < v || (p === v && /[=≤]/.test(sign))) && v <= 0.05 }
    if (/^(>|≥|greater|more|above|over)/.test(sign)) return { exact: false, ok: (p > v || (p === v && /[=≥]/.test(sign))) && v >= 0.05 }
    return { exact: true, ok: Math.abs(v - p) <= 0.5 * 10 ** -digits.split(".")[1].length + 1e-9 }
  })
  return found.some((one) => one.ok) && found.every((one) => one.ok || !one.exact)
}
function markReport(text: string, f: Facts) {
  const s = text.toLowerCase()
  const nums = (s.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(\.\d+)?/g) || []).map(Number)
  const has = (x: number) => nums.some((n) => Math.abs(n - x) <= 1)
  return [
    { label: "Both means being compared", ok: has(f.con) && has(f.inc) },
    { label: "Units", ok: /\bms\b|\d\s*ms\b|millisecond/.test(s) },
    { label: "Names both conditions and says how they compare", ok: /incongruent/.test(s) && /\bcongruent/.test(s) && /slow|long|fast|quick|higher|lower|differen|similar/.test(s) },
    { label: "The correct p value", ok: pSaid(s, f.p) },
    { label: "The right decision about the null hypothesis", ok: decisionSaid(s) === (f.p < 0.05 ? "reject" : "retain") },
    { label: "How far the conclusion reaches", ok: /(one|single)\s+(person|participant)|only (to )?(me|my)|just (to )?(me|my)|generali[sz]|n\s*=\s*1\b|other people/.test(s) },
  ]
}

// ---------- state
type Work = {
  tab: string; design: Record<string, string>; excluded: number[]; nums: Nums; graph: Graph; shuffles: number
  chance: Record<string, string>; round: number; cls: ClassAns; solved: number[]; placed: Record<string, string>; mix: string
  report: string; done: Record<string, boolean>; shown: Record<string, boolean>; slips: Record<string, number>; recorded: boolean
}
const EMPTY: Work = {
  tab: "test", design: {}, excluded: [], nums: {}, graph: { type: "pie", axis: "cut", bars: false }, shuffles: 0,
  chance: {}, round: 0, cls: NO_CLASS, solved: [], placed: {}, mix: "", report: "", done: {}, shown: {}, slips: {}, recorded: false,
}
const STAGES = ["design", "clean", "describe", "graph", "chance", "class", "evaluate", "report"]
const TABS: [string, string, string | null][] = [
  ["test", "Test", null], ["design", "Design", null], ["clean", "Clean", "design"], ["describe", "Describe", "clean"],
  ["graph", "Graph", "describe"], ["chance", "Chance", "describe"], ["class", "Class", "chance"], ["evaluate", "Evaluate", "clean"], ["report", "Report", "chance"],
]

// ---------- the test itself
function Runner({ onDone }: { onDone: (t: Trial[]) => void }) {
  const [phase, setPhase] = useState<"idle" | "practice" | "ready" | "main">("idle")
  const [list, setList] = useState<Stim[]>([])
  const [index, setIndex] = useState(0)
  const [visible, setVisible] = useState(false)
  const [note, setNote] = useState("")
  const start = useRef(0)
  const results = useRef<Trial[]>([])
  const running = phase === "practice" || phase === "main"

  useEffect(() => {
    if (!running) return
    const id = setTimeout(() => { setVisible(true); start.current = performance.now() }, 500)
    return () => clearTimeout(id)
  }, [phase, index, running])

  const begin = (p: "practice" | "main") => {
    setList(makeTrials(p === "practice" ? 2 : 16, Math.floor(Math.random() * 1e9)))
    results.current = []
    start.current = 0
    setIndex(0); setVisible(false); setNote(""); setPhase(p)
  }
  const respond = (choice: number) => {
    if (!running || !start.current) return
    const rt = Math.round(performance.now() - start.current)
    start.current = 0
    const s = list[index]
    const ok = choice === s.ink
    results.current.push({ ...s, rt, ok })
    setNote(phase === "practice" ? (ok ? "Right" : "Wrong: answer with the ink colour") : "")
    setVisible(false)
    if (index + 1 < list.length) setIndex(index + 1)
    else if (phase === "practice") setPhase("ready")
    else onDone(results.current)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase()
      const i = ["1", "2", "3", "4"].indexOf(k) >= 0 ? Number(k) - 1 : ["r", "g", "b", "y"].indexOf(k)
      if (i >= 0 && !e.repeat) respond(i)
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  })

  const s = list[index]
  return (
    <Stack>
      <Text>Answer with the colour of the ink, not what the word says. Be as quick as you can without making mistakes. Tap a pad, or press 1–4.</Text>
      <Stage width={480} height={340} label={running && visible && s ? `The word ${s.word} in ${COLOURS[s.ink]} ink` : "Stroop test panel with four answer pads"}
        onPoint={(pt, kind) => { if (kind === "down" && pt.y >= 232) respond(clamp(Math.floor(pt.x / 120), 0, 3)) }}>
        <rect x={0} y={0} width={480} height={220} rx={16} fill="#15171c" />
        {running && visible && s ? (
          <text x={240} y={140} textAnchor="middle" fontSize={82} fontWeight={800} fill={INK[s.ink]}>{s.word}</text>
        ) : (
          <text x={240} y={125} textAnchor="middle" fontSize={running ? 44 : 22} fill="#e8e8e8">
            {running ? "+" : phase === "ready" ? "Practice over. 48 timed trials next." : "6 practice trials first"}
          </text>
        )}
        {running && <text x={240} y={204} textAnchor="middle" fontSize={20} fill="#e8e8e8">
          {note || `${phase === "practice" ? "Practice" : "Trial"} ${index + 1} of ${list.length}`}
        </text>}
        {COLOURS.map((c, i) => (
          <g key={c}>
            <rect x={6 + i * 119} y={234} width={111} height={100} rx={14} fill={colour("surface")} stroke={colour("border")} strokeWidth={3} />
            <text x={61 + i * 119} y={286} textAnchor="middle" fontSize={25} fontWeight={600} fill={colour("text")}>{c}</text>
            <text x={61 + i * 119} y={318} textAnchor="middle" fontSize={18} fill={colour("muted")}>{i + 1}</text>
          </g>
        ))}
      </Stage>
      <Row>
        {phase === "idle" && <Button variant="primary" onClick={() => begin("practice")}>Start practice</Button>}
        {phase === "ready" && <Button variant="primary" onClick={() => begin("main")}>Start the timed test</Button>}
      </Row>
    </Stack>
  )
}

// ---------- drawings
function Strip({ trials, excluded, toggle }: { trials: Trial[]; excluded: number[]; toggle: (i: number) => void }) {
  const max = clamp(Math.ceil((Math.max(...trials.map((t) => t.rt), 0) + 100) / 500) * 500, 1500, 3000)
  const X = (v: number) => 20 + (Math.min(v, max) / max) * 440
  const dots: { i: number; x: number; y: number }[] = []
  CONDS.forEach((c, row) => {
    const placed: { x: number; y: number }[] = []
    trials.map((t, i) => ({ t, i })).filter((d) => d.t.c === c).sort((a, b) => a.t.rt - b.t.rt).forEach(({ t, i }) => {
      const x = X(t.rt), mid = 68 + row * 105
      const off = [0, -16, 16, -32, 32].find((o) => placed.every((p) => Math.hypot(p.x - x, p.y - mid - o) >= 15)) ?? 0
      placed.push({ x, y: mid + off })
      dots.push({ i, x, y: mid + off })
    })
  })
  return (
    <Stage width={480} height={360} label="Your response time on every trial, by trial type"
      onPoint={(p, kind) => {
        if (kind !== "down") return
        const near = dots.map((d) => ({ i: d.i, r: Math.hypot(d.x - p.x, d.y - p.y) })).sort((a, b) => a.r - b.r)[0]
        if (near && near.r < 22) toggle(near.i)
      }}>
      {[MIN_RT, MAX_RT].filter((v) => v <= max).map((v) => <line key={v} x1={X(v)} x2={X(v)} y1={10} y2={320} stroke={colour("bad")} strokeDasharray="6 6" />)}
      {CONDS.map((c, row) => {
        const kept = times(trials.filter((_, i) => !excluded.includes(i)), c)
        return (
          <g key={c}>
            <text x={20} y={22 + row * 105} fontSize={18} fill={colour("text")}>{NAME[c]}</text>
            {kept.length > 0 && <line x1={X(mean(kept))} x2={X(mean(kept))} y1={28 + row * 105} y2={108 + row * 105} stroke={colour("text")} strokeWidth={3} />}
          </g>
        )
      })}
      {dots.map(({ i, x, y }) => {
        const t = trials[i], out = excluded.includes(i)
        return t.ok ? (
          <circle key={i} cx={x} cy={y} r={7} fill={out ? "none" : colour(CCOL[t.c])} stroke={colour(CCOL[t.c])} strokeWidth={2} opacity={out ? 0.45 : 0.9} />
        ) : (
          <path key={i} d={`M${x - 7} ${y - 7}l14 14M${x + 7} ${y - 7}l-14 14`} stroke={colour("bad")} strokeWidth={4} opacity={out ? 0.3 : 1} />
        )
      })}
      <line x1={20} x2={460} y1={325} y2={325} stroke={colour("border")} />
      {[0, 0.25, 0.5, 0.75, 1].map((f) => <text key={f} x={X(f * max)} y={345} textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"} fontSize={17} fill={colour("muted")}>{Math.round(f * max)}{f === 1 ? " ms" : ""}</text>)}
    </Stage>
  )
}

function MeansGraph({ kept, g }: { kept: Trial[]; g: Graph }) {
  const ms = CONDS.map((c) => mean(times(kept, c)))
  const sds = CONDS.map((c) => sd(times(kept, c)))
  const lo = g.axis === "zero" ? 0 : Math.max(0, Math.floor((Math.min(...ms) - 25) / 50) * 50)
  const hi = Math.max(100, Math.ceil(Math.max(...ms.map((m, i) => m + (g.bars ? sds[i] : 0))) * 1.08 / 100) * 100)
  const Y = (v: number) => 270 - ((clamp(v, lo, hi) - lo) / (hi - lo)) * 240
  const X = (i: number) => 130 + i * 130
  let angle = -Math.PI / 2
  return (
    <Stage width={480} height={320} label={`${g.type} chart of your mean response time by trial type`}>
      {g.type === "pie" ? CONDS.map((c, i) => {
        const a0 = angle, a1 = angle + (ms[i] / (sum(ms) || 1)) * Math.PI * 2
        angle = a1
        const pt = (a: number) => `${170 + 130 * Math.cos(a)} ${160 + 130 * Math.sin(a)}`
        return (
          <g key={c}>
            <path d={`M170 160L${pt(a0)}A130 130 0 0 1 ${pt(a1)}Z`} fill={colour(CCOL[c])} />
            <rect x={320} y={100 + i * 45} width={20} height={20} fill={colour(CCOL[c])} />
            <text x={348} y={117 + i * 45} fontSize={19} fill={colour("text")}>{NAME[c]}</text>
          </g>
        )
      }) : (
        <g>
          <line x1={65} x2={470} y1={270} y2={270} stroke={colour("text")} />
          <line x1={65} x2={65} y1={30} y2={270} stroke={colour("text")} />
          <text x={8} y={18} fontSize={18} fill={colour("text")}>Mean response time (ms)</text>
          {[lo, (lo + hi) / 2, hi].map((v) => <text key={v} x={58} y={Y(v) + 6} textAnchor="end" fontSize={17} fill={colour("muted")}>{Math.round(v)}</text>)}
          {g.type === "line" && <polyline points={ms.map((m, i) => `${X(i)},${Y(m)}`).join(" ")} fill="none" stroke={colour("text")} strokeWidth={3} />}
          {CONDS.map((c, i) => (
            <g key={c}>
              {g.type === "bar" ? <rect x={X(i) - 40} y={Y(ms[i])} width={80} height={270 - Y(ms[i])} fill={colour(CCOL[c])} /> : <circle cx={X(i)} cy={Y(ms[i])} r={8} fill={colour(CCOL[c])} />}
              {g.bars && <path d={`M${X(i)} ${Y(ms[i] - sds[i])}V${Y(ms[i] + sds[i])}M${X(i) - 12} ${Y(ms[i] - sds[i])}h24M${X(i) - 12} ${Y(ms[i] + sds[i])}h24`} stroke={colour("text")} strokeWidth={2} fill="none" />}
              <text x={X(i)} y={295} textAnchor="middle" fontSize={18} fill={colour("text")}>{NAME[c]}</text>
            </g>
          ))}
          {g.bars && <text x={470} y={316} textAnchor="end" fontSize={16} fill={colour("muted")}>Error bars: ±1 SD</text>}
        </g>
      )}
    </Stage>
  )
}

function Histogram({ diffs, observed }: { diffs: number[]; observed: number }) {
  const L = Math.max(Math.abs(observed), ...diffs.map(Math.abs), 10) * 1.1
  const bins = Array(41).fill(0) as number[]
  diffs.forEach((d) => bins[clamp(Math.floor(((d + L) / (2 * L)) * 41), 0, 40)]++)
  const top = Math.max(...bins, 1)
  const X = (v: number) => 20 + ((v + L) / (2 * L)) * 440
  return (
    <Stage width={480} height={260} label="Gaps between conditions when the labels are shuffled, with your real gap marked">
      {bins.map((n, i) => {
        const left = -L + (i / 41) * 2 * L
        return <rect key={i} x={X(left)} y={220 - (n / top) * 175} width={9.5} height={(n / top) * 175} fill={colour(left + L / 41 >= observed ? "bad" : "neutral")} />
      })}
      <line x1={X(observed)} x2={X(observed)} y1={35} y2={220} stroke={colour("brand")} strokeWidth={4} />
      <text x={clamp(X(observed), 90, 390)} y={24} textAnchor="middle" fontSize={19} fill={colour("text")}>Your gap: {Math.round(observed)} ms</text>
      <line x1={20} x2={460} y1={220} y2={220} stroke={colour("border")} />
      {[-L, 0, L].map((v, i) => <text key={i} x={X(v)} y={244} textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"} fontSize={17} fill={colour("muted")}>{Math.round(v)} ms</text>)}
    </Stage>
  )
}

function Pick({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return <Select label={label} value={value || ""} onChange={onChange} options={[{ value: "", label: "Choose…" }, ...options.map(([v, l]) => ({ value: v, label: l }))]} />
}

function GoalList({ items }: { items: { label: string; done: boolean; note?: string }[] }) {
  const met = items.filter((g) => g.done).length
  return (
    <Card title="Goals" note={`${met} of ${items.length} met`}>
      <Stack gap="sm">
        {items.map((g) => (
          <Text key={g.label} size="sm" muted={g.done}>{g.done ? "✓" : "○"} {g.label}{g.note ? ` (${g.note})` : ""}</Text>
        ))}
      </Stack>
    </Card>
  )
}

export default function Lab() {
  const [trials, setTrials] = useSaved<Trial[]>("stroop-trials-v1", [])
  const [work, setWork] = useSaved<Work>("stroop-work-v1", EMPTY)
  const { record } = useAttempts()
  const w = work
  const patch = (p: Partial<Work>) => setWork((old) => ({ ...old, ...p }))
  const edit = (stage: string, p: Partial<Work>) => setWork((old) => ({ ...old, ...p, shown: { ...old.shown, [stage]: false } }))
  // "partly" means the answer was right but the stage needs more, so it is not counted as a mistake.
  const submit = (stage: string, ok: boolean, extra: Partial<Work> = {}, partly = false) => {
    const done = { ...w.done, [stage]: w.done[stage] || ok }
    const slips = !ok && !partly && !w.done[stage] ? { ...w.slips, [stage]: (w.slips[stage] || 0) + 1 } : w.slips
    const finish = !w.recorded && STAGES.every((s) => done[s])
    if (finish) record({ score: STAGES.filter((s) => !slips[s]).length, outOf: STAGES.length, label: "Stroop analysis, stages right first time" })
    patch({ ...extra, done, slips, shown: { ...w.shown, [stage]: true }, recorded: w.recorded || finish })
  }

  const has = trials.length > 0
  const usable = has && enough(trials)
  const kept = trials.filter((_, i) => !w.excluded.includes(i))
  const truth = describeTruth(kept)
  const inc = times(kept, "inc"), con = times(kept, "con")
  const observed = mean(inc) - mean(con)
  const diffs = useMemo(() => permute(inc, con, w.shuffles, sum(trials.map((t) => t.rt)) + 7), [trials, w.excluded, w.shuffles])
  const p = pValue(diffs, observed)
  const sig = p < 0.05
  const open = (id: string) => id === "test" || (usable && TABS.some(([t, , need]) => t === id && (!need || w.done[need])))
  const tab = open(w.tab) ? w.tab : "test"
  const shown = w.shown[tab]

  const toggle = (i: number) => {
    if (w.done.clean) return
    edit("clean", { excluded: w.excluded.includes(i) ? w.excluded.filter((x) => x !== i) : [...w.excluded, i] })
  }

  let body: ReactNode = null
  if (tab === "test") {
    body = !has ? <Runner onDone={(t) => { setTrials(t); setWork({ ...EMPTY }) }} /> : (
      <Stack>
        <Text strong>{trials.length} trials recorded, {trials.filter((t) => t.ok).length} answered correctly.</Text>
        {usable
          ? <Text>Your times stay hidden until you have said what the study is and what you expect. Deciding afterwards lets the data steer the hypothesis.</Text>
          : <Feedback tone="wrong" title="Too few usable trials">At least one trial type has under 6 correct answers within {MIN_RT}–{MAX_RT} ms. Take the test again.</Feedback>}
        <Row>
          {usable && <Button variant="primary" onClick={() => patch({ tab: "design" })}>Plan the analysis</Button>}
          <Button variant="quiet" onClick={() => { setTrials([]); setWork({ ...EMPTY }) }}>Retake test (clears your analysis)</Button>
        </Row>
      </Stack>
    )
  } else if (tab === "design") {
    const set = (k: string, v: string) => edit("design", { design: { ...w.design, [k]: v } })
    const hp = hypothesisProblem(w.design)
    const conds: [string, string][] = CONDS.map((c): [string, string] => [c, NAME[c].toLowerCase()])
    body = (
      <Stack>
        <Text>Describe the experiment you just took part in.</Text>
        {DESIGN_Q.map((q) => (
          <Stack gap="sm" key={q.key}>
            <Pick label={q.label} value={w.design[q.key]} options={q.options} onChange={(v) => set(q.key, v)} />
            {shown && w.design[q.key] !== q.right && <Feedback tone="wrong">{q.why}</Feedback>}
          </Stack>
        ))}
        <Card title="Your experimental hypothesis">
          <Stack gap="sm">
            <Pick label="Response times will be" value={w.design.dir} options={[["longer", "longer"], ["shorter", "shorter"], ["different", "different"]]} onChange={(v) => set("dir", v)} />
            <Pick label="on these trials" value={w.design.first} options={conds} onChange={(v) => set("first", v)} />
            <Pick label="compared with (than) these trials" value={w.design.second} options={conds} onChange={(v) => set("second", v)} />
            {shown && hp && <Feedback tone="wrong">{hp}</Feedback>}
          </Stack>
        </Card>
        <Button variant="primary" onClick={() => submit("design", designOk(w.design))}>Check the plan</Button>
        {shown && designOk(w.design) && <Feedback tone="right" title="Plan fixed">A directional (one-tailed) hypothesis, with the variables operationalised. Your data are now open in Clean.</Feedback>}
      </Stack>
    )
  } else if (tab === "clean") {
    const cp = cleanProblem(trials, w.excluded)
    const moved = Math.round(gapShift(trials, w.excluded))
    const slowest = trials.map((t, i) => ({ t, i })).sort((a, b) => b.t.rt - a.t.rt)
    body = (
      <Stack>
        <Text>Exclusion rule, fixed before testing: drop wrong answers, times under {MIN_RT} ms (too fast to be a reaction to the word) and over {formatNumber(MAX_RT)} ms (attention was elsewhere). Tap a mark to drop or restore it.</Text>
        <Strip trials={trials} excluded={w.excluded} toggle={toggle} />
        <Text muted size="sm">Circle: right answer. Cross: wrong answer. Upright black line: mean of the trials still in. {w.excluded.length} dropped.</Text>
        {cp.extra > 0 && <Feedback tone="partial" title="You are dropping trials the rule keeps">
          {moved === 0 ? "So far the gap between congruent and incongruent means is unchanged." : `This has moved the incongruent − congruent gap by ${moved > 0 ? "+" : "−"}${Math.abs(moved)} ms.`} Removing data because of what it does to the result is a questionable research practice.
        </Feedback>}
        <Disclosure title="Trials as a list, slowest first">
          <Table columns={[{ key: "n", label: "Trial" }, { key: "c", label: "Type" }, { key: "rt", label: "ms", align: "right" }, { key: "a", label: "Answer" }, { key: "k", label: "Status" }]}
            rows={slowest.map(({ t, i }) => ({ n: i + 1, c: NAME[t.c], rt: t.rt, a: t.ok ? "Right" : "Wrong", k: w.excluded.includes(i) ? "Dropped" : "In" }))}
            onRowClick={(row) => toggle(slowest[row].i)} />
        </Disclosure>
        {!w.done.clean && <Button variant="primary" onClick={() => submit("clean", cp.missed === 0 && cp.extra === 0)}>Lock in this data set</Button>}
        {shown && !w.done.clean && <Feedback tone="wrong">{cp.missed > 0 ? `${cp.missed} trial(s) still in break the rule. ` : ""}{cp.extra > 0 ? `${cp.extra} dropped trial(s) do not break it. ` : ""}Apply the same rule to every condition.</Feedback>}
        {w.done.clean && <Feedback tone="right" title="Data set locked">{w.excluded.length} of {trials.length} trials excluded by a rule set in advance. Report that number with your results.</Feedback>}
      </Stack>
    )
  } else if (tab === "describe") {
    const marks = markDescribe(kept, w.nums)
    const all = Object.values(marks).every(Boolean)
    const box = (key: string, label: string) => (
      <NumberInput key={key} label={label} unit="ms" value={w.nums[key] ?? null} status={shown ? (marks[key] ? "right" : "wrong") : undefined}
        onChange={(v) => edit("describe", { nums: { ...w.nums, [key]: v } })} />
    )
    body = (
      <Stack>
        <Text>Work out these from your locked data. Round to the nearest millisecond.</Text>
        <Table columns={[{ key: "c", label: "Trial type" }, { key: "n", label: "n", align: "right" }, { key: "s", label: "Sum of times (ms)", align: "right" }]}
          rows={CONDS.map((c) => ({ c: NAME[c], n: times(kept, c).length, s: formatNumber(sum(times(kept, c))) }))} />
        {box("con", "Congruent mean")}
        {box("neu", "Neutral mean")}
        {box("inc", "Incongruent mean")}
        {box("int", "Stroop effect: incongruent mean − congruent mean")}
        {box("fac", "Neutral mean − congruent mean")}
        <Text size="sm">Incongruent times in order: {[...inc].sort((a, b) => a - b).join(", ")}</Text>
        {box("med", "Incongruent median")}
        <Hint>Mean = sum ÷ n. The median is the middle value in order; with an even count, average the middle two. A difference can be negative.</Hint>
        <Button variant="primary" onClick={() => submit("describe", all)}>Check my figures</Button>
        {shown && !all && <Feedback tone="wrong">The boxes marked wrong need another look. Check the order of subtraction and the n for each condition.</Feedback>}
        {shown && all && <Stack>
          <Stats items={CONDS.map((c) => ({ label: NAME[c] + " SD", value: Math.round(sd(times(kept, c))) + " ms", note: `median ${Math.round(median(times(kept, c)))} ms` }))} />
          <Feedback tone="right">Your incongruent mean is {Math.round(Math.abs(truth.inc - truth.med))} ms {truth.inc >= truth.med ? "above" : "below"} the median. Response times usually have a long tail of slow trials, which pulls the mean up more than the median. SD shows how far times typically sit from the mean.</Feedback>
        </Stack>}
      </Stack>
    )
  } else if (tab === "graph") {
    const g = w.graph
    const problems = graphProblems(g)
    const set = (x: Partial<Graph>) => edit("graph", { graph: { ...g, ...x } })
    const lo = Math.max(0, Math.floor((Math.min(truth.con, truth.neu, truth.inc) - 25) / 50) * 50)
    body = (
      <Stack>
        <Text>This draft graph of your means would mislead a reader. Fix it, then submit it.</Text>
        <MeansGraph kept={kept} g={g} />
        {g.axis === "cut" && g.type === "bar" && <Text>The incongruent bar is {formatNumber((truth.inc - lo) / (truth.con - lo))} times the height of the congruent one, but the mean is {formatNumber(truth.inc / truth.con)} times as long.</Text>}
        <Segmented label="Graph type" value={g.type} onChange={(v) => set({ type: v })} options={[{ value: "pie", label: "Pie" }, { value: "line", label: "Line" }, { value: "bar", label: "Bar" }]} />
        <Segmented label="Y-axis starts" value={g.axis} onChange={(v) => set({ axis: v })} options={[{ value: "cut", label: "Near the lowest mean" }, { value: "zero", label: "At zero" }]} />
        <Switch label="Show standard deviation bars" checked={g.bars} onChange={(v) => set({ bars: v })} />
        <Button variant="primary" onClick={() => submit("graph", problems.length === 0)}>Submit graph</Button>
        {shown && (problems.length ? <Feedback tone="wrong">{problems.join(" ")}</Feedback>
          : <Feedback tone="right">Separate bars for categories, a zero baseline, labelled units and a measure of spread. Where error bars overlap a lot, individual trials from the two conditions overlap a lot; that alone does not settle significance.</Feedback>)}
      </Stack>
    )
  } else if (tab === "chance") {
    const c = w.chance
    const marks = {
      decision: c.decision === (sig ? "reject" : "retain"),
      meaning: c.meaning === "shuffle",
      who: c.who === "me",
    }
    const all = marks.decision && marks.meaning && marks.who
    const set = (k: string, v: string) => edit("chance", { chance: { ...c, [k]: v } })
    const locked = !!w.done.chance
    body = (
      <Stack>
        <Text>If the null hypothesis were true, the labels "congruent" and "incongruent" could be dealt to your times at random. Do that, and see how often chance gives a gap as big as yours.</Text>
        <Histogram diffs={diffs} observed={observed} />
        <Row>
          <Button disabled={locked} onClick={() => edit("chance", { shuffles: Math.min(w.shuffles + 1, 5000) })}>Shuffle once</Button>
          <Button variant="primary" disabled={locked} onClick={() => edit("chance", { shuffles: Math.min(w.shuffles + 1000, 5000) })}>Shuffle 1,000 times</Button>
          <Button variant="quiet" disabled={locked} onClick={() => edit("chance", { shuffles: 0 })}>Clear</Button>
        </Row>
        {w.shuffles > 0 && <Text>Last shuffle: a gap of {Math.round(diffs[diffs.length - 1])} ms (incongruent label − congruent label).</Text>}
        {w.shuffles >= 1000 ? <Stack>
          <Stats items={[{ label: "Shuffles", value: formatNumber(w.shuffles) }, { label: "At least your gap", value: formatNumber(diffs.filter((d) => d >= observed - 1e-9).length) }, { label: "One-tailed", value: fmtP(p) }]} />
          <Pick label="At the 0.05 level, you should" value={c.decision} onChange={(v) => set("decision", v)} options={[["reject", "Reject the null hypothesis"], ["retain", "Retain the null hypothesis"]]} />
          <Pick label="What does this p value mean?" value={c.meaning} onChange={(v) => set("meaning", v)} options={[["true", "The chance that the null hypothesis is true"], ["shuffle", "How often a gap at least this big arises if trial type makes no difference"], ["repeat", "The chance of getting a different result next time"], ["size", "How large the Stroop effect is"]]} />
          <Pick label="Whose behaviour does this test tell you about?" value={c.who} onChange={(v) => set("who", v)} options={[["all", "People in general"], ["class", "Students on your course"], ["me", "Mine, in this session"]]} />
          <Button variant="primary" onClick={() => submit("chance", all)}>Check my conclusion</Button>
          {shown && <Feedback tone={all ? "right" : "wrong"}>
            {!marks.decision && `Compare ${fmtP(p)} with 0.05: a smaller p means chance rarely produces such a gap. `}
            {!marks.meaning && "p is worked out assuming the null is true, so it cannot be the probability that the null is true. It also says nothing directly about effect size or replication. "}
            {!marks.who && "All the data came from one person, so the result cannot be generalised to others. "}
            {all && (sig ? "Your gap is unlikely under chance alone. Report the size of the effect in ms too." : "Retaining the null does not show there is no effect. A small effect can be missed with this few trials.")}
          </Feedback>}
        </Stack> : <Text muted>Run at least 1,000 shuffles to get a stable p value.</Text>}
      </Stack>
    )
  } else if (tab === "class") {
    const d = classData(w.round)
    const a = w.cls
    const marks = markClass(w.round, a)
    const all = Object.values(marks).every(Boolean)
    const set = (x: Partial<ClassAns>) => edit("class", { cls: { ...a, ...x } })
    body = (
      <Stack>
        <Text>Made-up class {w.round % CLASSES.length + 1} of {CLASSES.length}: 10 people, each with one mean per condition. The hypothesis is directional: incongruent is slower.</Text>
        <Table columns={[{ key: "n", label: "Person" }, { key: "c", label: "Congruent", align: "right" }, { key: "i", label: "Incongruent", align: "right" }, { key: "d", label: "Difference", align: "right" }]}
          rows={d.rows.map((r, i) => ({ n: i + 1, c: r.con, i: r.inc, d: r.d }))} />
        <Text>SD of the differences: {d.sd} ms. Critical values of t, one-tailed, 0.05: df 9: 1.833; df 10: 1.812; df 18: 1.734.</Text>
        <Pick label="Which test?" value={a.test} onChange={(v) => set({ test: v })} options={[["unrelated", "Unrelated t-test"], ["chi", "Chi-squared"], ["related", "Related t-test"], ["corr", "Pearson's correlation"]]} />
        <Pick label="Degrees of freedom" value={a.df} onChange={(v) => set({ df: v })} options={[["9", "9"], ["10", "10"], ["18", "18"]]} />
        <NumberInput label="Mean difference" unit="ms" value={a.mean} onChange={(v) => set({ mean: v })} status={shown ? (marks.mean ? "right" : "wrong") : undefined} />
        <NumberInput label="t, to 2 decimal places" value={a.t} step={0.01} onChange={(v) => set({ t: v })} status={shown ? (marks.t ? "right" : "wrong") : undefined} />
        <Pick label="Decision" value={a.decision} onChange={(v) => set({ decision: v })} options={[["reject", "Reject the null"], ["retain", "Retain the null"]]} />
        <Hint>t = mean difference ÷ (SD of differences ÷ √n). The result is significant if t is at least the critical value, in the predicted direction.</Hint>
        <Button variant="primary" onClick={() => {
          const id = w.round % CLASSES.length
          const solved = all && !w.solved.includes(id) ? [...w.solved, id] : w.solved
          submit("class", all && solved.length >= 2, { solved }, all)
        }}>Check</Button>
        {shown && <Feedback tone={all ? "right" : "wrong"}>
          {!marks.test && "The same people give both scores (related design) and response time is interval/ratio data, assumed roughly normal. "}
          {!marks.df && "For a related t-test, df = number of pairs − 1. "}
          {(!marks.mean || !marks.t) && "Recheck the arithmetic; negative differences count as negative. "}
          {!marks.decision && "Compare your t with the critical value for your df. "}
          {all && `t = ${d.t.toFixed(2)} is ${d.sig ? "at least" : "below"} ${CRIT}. The mean difference was ${d.meanD} ms with SD ${d.sd}: t depends on how consistent the differences are, not only their average. If they were badly skewed or only ordinal, use Wilcoxon's signed-rank test.`}
        </Feedback>}
        <Button onClick={() => edit("class", { round: (w.round + 1) % CLASSES.length, cls: NO_CLASS })}>Next class</Button>
      </Stack>
    )
  } else if (tab === "evaluate") {
    const half = Math.floor(trials.length / 2)
    const first = mean(kept.filter((t) => trials.indexOf(t) < half).map((t) => t.rt))
    const second = mean(kept.filter((t) => trials.indexOf(t) >= half).map((t) => t.rt))
    const ok = sortOk(w.placed, w.mix)
    body = (
      <Stack>
        <Text>Your times in the order you did them:</Text>
        <Chart height={220} x={{ label: "Trial number", min: 0, max: trials.length + 1 }} y={{ label: "ms", min: 0 }}
          series={CONDS.map((c) => ({
            label: NAME[c], type: "points" as const, colour: CCOL[c],
            points: trials.flatMap((t, i): [number, number][] => (t.c === c && kept.includes(t) ? [[i + 1, t.rt]] : [])),
          }))} />
        <Text>First half mean: {Math.round(first)} ms. Second half: {Math.round(second)} ms.</Text>
        <Text strong>Now plan a class study. Sort each threat by what kind of problem it is.</Text>
        <Buckets items={PROBLEMS} buckets={BUCKETS} placed={w.placed} onChange={(placed) => edit("evaluate", { placed })}
          marks={shown ? Object.fromEntries(PROBLEMS.filter((x) => w.placed[x.id]).map((x) => [x.id, w.placed[x.id] === x.bucket ? "right" as const : "wrong" as const])) : undefined} />
        <Pick label="Your test mixed the trial types in random order. Which kind of problem does that deal with?" value={w.mix} onChange={(v) => edit("evaluate", { mix: v })} options={BUCKETS.map((b): [string, string] => [b.id, b.label])} />
        <Button variant="primary" onClick={() => submit("evaluate", ok)}>Check</Button>
        {shown && <Feedback tone={ok ? "right" : "wrong"}>{ok
          ? "Mixing trials spreads practice and fatigue evenly across conditions. Participant and situational variables need screening and standardised procedure; demand characteristics need a less obvious aim or instructions; generalising needs a wider sample and more realistic tasks."
          : "Ask where each problem comes from: the sequence of trials, the person, the surroundings, guessing the aim, or who and what the study stands for. Unplaced or red cards need moving."}</Feedback>}
      </Stack>
    )
  } else {
    const facts: Facts = { con: truth.con, inc: truth.inc, p }
    const marks = markReport(w.report, facts)
    const all = marks.every((m) => m.ok)
    body = (
      <Stack>
        <Text>Write the results and conclusion for your own test, as you would in a report. Use two to four sentences.</Text>
        <Stats items={[{ label: "Congruent mean", value: Math.round(truth.con) + " ms" }, { label: "Incongruent mean", value: Math.round(truth.inc) + " ms" }, { label: "Randomisation test", value: fmtP(p) }]} />
        <TextArea label="Results and conclusion" rows={7} count value={w.report} onChange={(v) => edit("report", { report: v })} />
        <Button variant="primary" onClick={() => submit("report", all)}>Mark my write-up</Button>
        {shown && <Feedback tone={all ? "right" : "partial"} title={all ? "Everything a reader needs is there" : "Some things are missing or wrong"}>
          <Stack gap="sm">
            {marks.map((m) => <Text key={m.label}>{m.ok ? "✓" : "✗"} {m.label}</Text>)}
            <Text muted size="sm">The marking looks for key words and figures. It cannot judge how well the sentences read.</Text>
          </Stack>
        </Feedback>}
        {shown && <Button onClick={() => askBlitz(`Give me feedback on this Stroop test results paragraph. My congruent mean was ${Math.round(truth.con)} ms, incongruent mean ${Math.round(truth.inc)} ms, one-tailed randomisation test ${fmtP(p)}, one participant. Paragraph: ${w.report}`)}>Ask for feedback on the wording</Button>}
      </Stack>
    )
  }

  const goals = [
    { label: "Take the Stroop test", done: has },
    { label: "Pin down the design and a testable prediction before seeing your data", done: !!w.done.design },
    { label: "Get a data set that fairly measures colour naming", done: !!w.done.clean },
    { label: "Summarise your own performance in numbers", done: !!w.done.describe },
    { label: "Make a graph a reader could trust", done: !!w.done.graph },
    { label: "Decide whether chance could explain your gap", done: !!w.done.chance },
    { label: "Analyse two class studies", done: !!w.done.class, note: `${Math.min(w.solved.length, 2)} of 2` },
    { label: "Sort out what could spoil a class study", done: !!w.done.evaluate },
    { label: "Write up your result", done: !!w.done.report },
  ]

  return (
    <Stack>
      <Row gap="sm">
        {TABS.map(([id, label]) => <Button key={id} size="sm" pressed={tab === id} disabled={!open(id)} onClick={() => patch({ tab: id })}>{label}</Button>)}
      </Row>
      <Split
        main={<Stack><Heading>{TABS.find((t) => t[0] === tab)![1]}</Heading>{body}</Stack>}
        side={<GoalList items={goals} />}
      />
    </Stack>
  )
}

// ---------- checks
const T = (c: Cond, rt: number, ok = true): Trial => ({ c, ink: 0, word: "", rt, ok })
export const checks: Check[] = [
  { name: "Trial list is balanced", run: () => {
    const l = makeTrials(16, 3)
    if (l.length !== 48) return `expected 48 trials, got ${l.length}`
    for (const c of CONDS) for (let k = 0; k < 4; k++) if (l.filter((s) => s.c === c && s.ink === k).length !== 4) return `expected 4 of ${c} ink ${k}`
    const bad = l.filter((s) => (s.c === "con" && s.word !== COLOURS[s.ink].toUpperCase()) || (s.c === "inc" && (s.word === COLOURS[s.ink].toUpperCase() || s.word === "XXXX")) || (s.c === "neu" && s.word !== "XXXX"))
    return bad.length === 0 || `${bad.length} stimuli do not fit their condition`
  } },
  { name: "Exclusion rule and marking", run: () => {
    const ts = [T("con", 150), T("con", 200), T("inc", 2500), T("inc", 2600), T("neu", 700, false), T("neu", 700)]
    const right = cleanProblem(ts, [0, 3, 4]), none = cleanProblem(ts, []), over = cleanProblem(ts, [0, 3, 4, 5])
    if (right.missed || right.extra) return "model exclusions should pass"
    if (none.missed !== 3) return `blank should miss 3, got ${none.missed}`
    if (over.extra !== 1) return "dropping a valid trial should be caught"
    return cleanProblem([T("con", 500)], []).missed === 0 || "clean data needs no exclusions"
  } },
  { name: "Gap shift from unfair exclusions", run: () => {
    const ts = [T("con", 500), T("con", 700), T("inc", 800), T("inc", 1000)]
    const shift = gapShift(ts, [3])
    if (shift !== -100) return `expected -100, got ${shift}`
    return gapShift(ts, []) === 0 || "no exclusions should give no shift"
  } },
  { name: "Design marking", run: () => {
    const base = Object.fromEntries(DESIGN_Q.map((q) => [q.key, q.right]))
    if (!designOk({ ...base, dir: "longer", first: "inc", second: "con" })) return "model answer should pass"
    if (!designOk({ ...base, dir: "shorter", first: "con", second: "inc" })) return "reversed wording should pass"
    if (designOk({})) return "blank should fail"
    if (designOk({ ...base, dir: "different", first: "inc", second: "con" })) return "non-directional should fail"
    return !designOk({ ...base, dir: "longer", first: "con", second: "inc" }) || "opposite prediction should fail"
  } },
  { name: "Descriptive figures", run: () => {
    const k = [T("con", 500), T("con", 700), T("neu", 650), T("neu", 650), T("inc", 700), T("inc", 800), T("inc", 1200), T("inc", 900)]
    const model = { con: 600, neu: 650, inc: 900, int: 300, fac: 50, med: 850 }
    if (!Object.values(markDescribe(k, model)).every(Boolean)) return `model should pass, truth ${JSON.stringify(describeTruth(k))}`
    if (Object.values(markDescribe(k, {})).some(Boolean)) return "blank should fail"
    if (markDescribe(k, { ...model, int: -300 }).int) return "reversed subtraction should fail"
    return Math.abs(sd([2, 4, 6]) - 2) < 1e-9 || `sd expected 2, got ${sd([2, 4, 6])}`
  } },
  { name: "Graph marking", run: () => {
    if (graphProblems({ type: "bar", axis: "zero", bars: true }).length) return "good graph should pass"
    return (graphProblems(EMPTY.graph).length > 0 && graphProblems({ type: "bar", axis: "cut", bars: true }).length === 1) || "bad graphs should fail"
  } },
  { name: "Randomisation test", run: () => {
    const hi = [900, 910, 920, 930, 940, 950, 960, 970], lo = [500, 510, 520, 530, 540, 550, 560, 570]
    const small = pValue(permute(hi, lo, 2000, 1), 400)
    const same = pValue(permute(lo, lo, 2000, 1), 0)
    if (!(small < 0.01)) return `separated groups expected p < 0.01, got ${small}`
    if (!(same > 0.3 && same <= 1)) return `equal groups expected a large p, got ${same}`
    return pValue([], 10) === 1 || "no shuffles should give p = 1"
  } },
  { name: "Class studies", run: () => {
    const sigs = [0, 1, 2, 3].map((r) => classData(r).sig).join()
    if (sigs !== "true,false,true,false") return `expected true,false,true,false, got ${sigs}`
    const model: ClassAns = { test: "related", df: "9", mean: 58, t: 5.38, decision: "reject" }
    const m = markClass(0, model)
    if (!Object.values(m).every(Boolean)) return `model should pass, t is ${classData(0).t}`
    if (Object.values(markClass(0, NO_CLASS)).some(Boolean)) return "blank should fail"
    return (!markClass(0, { ...model, test: "unrelated" }).test && !markClass(0, { ...model, df: "18" }).df) || "typical mistakes should fail"
  } },
  { name: "Threat sorting", run: () => {
    if (!PROBLEMS.every((p) => BUCKETS.some((b) => b.id === p.bucket))) return "a card points at a missing group"
    const model = Object.fromEntries(PROBLEMS.map((p) => [p.id, p.bucket]))
    return (sortOk(model, "order") && !sortOk({}, "") && !sortOk({ ...model, cvd: "place" }, "order") && !sortOk(model, "person")) || "sorting marks wrong"
  } },
  { name: "Write-up marking", run: () => {
    const f = { con: 612, inc: 745, p: 0.004 }
    const good = "Incongruent trials (M = 745 ms) were slower than congruent trials (M = 612 ms), p = 0.004. We reject the null hypothesis, but this is one participant."
    const ns = "Mean time was 620 ms for congruent and 640 ms for incongruent trials, slightly slower, p = 0.210. The null hypothesis was not rejected; with a single participant we cannot generalise."
    const fail = markReport(good, f).filter((m) => !m.ok).map((m) => m.label)
    if (fail.length) return `model should pass, failed: ${fail.join()}`
    if (!markReport(ns, { con: 620, inc: 640, p: 0.21 }).every((m) => m.ok)) return "non-significant model should pass"
    if (markReport("", f).some((m) => m.ok)) return "blank should fail"
    const decisions: [string, string | null][] = [
      ["We reject H0.", "reject"], ["The null hypothesis can therefore be rejected.", "reject"], ["I can reject my null hypothesis", "reject"],
      ["We cannot accept the null hypothesis, so we reject the null hypothesis.", "reject"],
      ["We reject the null hypothesis and accept the alternative hypothesis.", "reject"], ["The null hypothesis was rejected and the alternative hypothesis accepted.", "reject"],
      ["We reject the null hypothesis in favour of the alternative.", "reject"], ["We do not reject the null hypothesis and do not accept the alternative hypothesis.", "retain"],
      ["We reject H0 and accept H1.", "reject"], ["The difference was significant, so the null is rejected.", "reject"],
      ["We fail to reject the null hypothesis.", "retain"], ["The result was not significant so we retain the null hypothesis.", "retain"],
      ["The null hypothesis cannot be rejected.", "retain"], ["There is not enough evidence to reject the null.", "retain"], ["People were slower.", null],
    ]
    for (const [text, want] of decisions) if (decisionSaid(text) !== want) return `"${text}" read as ${decisionSaid(text)}`
    for (const text of ["the p-value was 0.004", "p-value = 0.004", "p ≤ 0.05", "p was less than 0.05", "P=.004"]) if (!pSaid(text, 0.004)) return `"${text}" should pass`
    for (const text of ["p = 0.04", "p > 0.05", "p < 0.001", "p was 0.4, below p < 0.05"]) if (pSaid(text, 0.004)) return `"${text}" should fail`
    if (markReport(good.replace("We reject", "We retain"), f).every((m) => m.ok)) return "wrong decision should fail"
    return !markReport(good.replace("p = 0.004", "p = 0.4"), f)[3].ok || "wrong p should fail"
  } },
]