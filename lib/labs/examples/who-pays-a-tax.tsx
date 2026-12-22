import { useEffect, useState } from "react"
import {
  Stack, Row, Split, Columns, Text, Tabs, Button, Slider, Segmented, Feedback, Hint, Stats, Table,
  Results, Stage, Handle, ProgressBar, useSaved, useAttempts, colour, clamp, formatNumber, shuffle,
  type Check,
} from "blitz"

// The market is stored as its no-tax crossing point (q, p) and the two slopes.
type Market = { q: number; p: number; b: number; d: number }
type Side = "demand" | "supply"
type Payer = "sellers" | "buyers"

const START: Market = { q: 50, p: 50, b: 0.8, d: 0.8 }
const MIN_SLOPE = 0.2
const MAX_SLOPE = 6

// Pounds to the nearest 10p, such as £1,800, £3.20 or −£48.
function money(v: number) {
  const n = Math.round(v * 10) / 10
  const size = Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })
  return `${n < 0 ? "−" : ""}£${size}`
}
const pct = (v: number) => `${Math.round(v * 100)}%`

function solve(m: Market, tax: number) {
  const k = m.b + m.d
  const traded = tax < m.q * k
  const wedge = Math.min(tax, m.q * k)
  const qt = Math.max(0, m.q - wedge / k)
  return {
    traded,
    qt,
    pb: m.p + (m.b * wedge) / k,
    ps: m.p - (m.d * wedge) / k,
    share: m.b / k,
    revenue: traded ? tax * qt : 0,
    dwl: 0.5 * wedge * (m.q - qt),
    ed: m.p / (m.q * m.b),
    es: m.p / (m.q * m.d),
  }
}

// Tilting turns a curve about the crossing point, so only responsiveness changes.
function tilt(m: Market, side: Side, x: number, y: number): Market {
  const dq = side === "demand" ? m.q - x : x - m.q
  const dp = y - m.p
  const slope = dp <= 0 ? MIN_SLOPE : dq <= 0.5 ? MAX_SLOPE : clamp(dp / dq, MIN_SLOPE, MAX_SLOPE)
  return side === "demand" ? { ...m, b: slope } : { ...m, d: slope }
}

// Shifting moves one curve through (x, y); the new crossing lies on the other curve.
function shift(m: Market, side: Side, x: number, y: number): Market {
  const k = m.b + m.d
  if (side === "demand") {
    const lo = Math.max(25, m.q + (30 - m.p) / m.d)
    const hi = Math.min(75, m.q + (70 - m.p) / m.d)
    const q = clamp((y - m.p + m.d * m.q + m.b * x) / k, lo, hi)
    return { ...m, q, p: m.p + m.d * (q - m.q) }
  }
  const lo = Math.max(25, m.q - (70 - m.p) / m.b)
  const hi = Math.min(75, m.q + (m.p - 30) / m.b)
  const q = clamp((m.p + m.b * m.q + m.d * x - y) / k, lo, hi)
  return { ...m, q, p: m.p - m.b * (q - m.q) }
}

const GOALS: { id: string; label: string; test: (m: Market, tax: number) => boolean }[] = [
  { id: "buyers", label: "With a tax of £10 or more, make buyers bear at least 80% of it", test: (m, t) => t >= 10 && solve(m, t).traded && solve(m, t).share >= 0.8 },
  { id: "sellers", label: "With a tax of £10 or more, make sellers bear at least 80% of it", test: (m, t) => t >= 10 && solve(m, t).traded && solve(m, t).share <= 0.2 },
  { id: "half", label: "Make demand inelastic (elasticity under 0.5), yet have each side bear between 48% and 52% of a tax of £5 or more", test: (m, t) => { const r = solve(m, t); return t >= 5 && r.traded && r.ed < 0.5 && Math.abs(r.share - 0.5) <= 0.02 } },
  { id: "cheap", label: "Raise at least £1,000 while losing no more than £50 of gains from trade", test: (m, t) => { const r = solve(m, t); return r.revenue >= 1000 && r.dwl <= 50 } },
  { id: "waste", label: "Make a tax that destroys more value than the money it raises, with some trade left", test: (m, t) => { const r = solve(m, t); return t > 0 && r.traded && r.dwl > r.revenue } },
]

function GoalList({ title, items }: { title: string; items: { label: string; done: boolean; note?: string }[] }) {
  return (
    <Stack gap="sm">
      <Text strong>{title}: {items.filter((g) => g.done).length} of {items.length}</Text>
      {items.map((g) => (
        <Text key={g.label} size="sm">
          <span role="img" aria-label={g.done ? "Met:" : "Not met:"} style={{ color: colour(g.done ? "good" : "muted"), fontWeight: 700 }}>
            {g.done ? "✓" : "○"}
          </span>{" "}
          {g.label}
          {g.note !== undefined && <span style={{ color: colour("muted") }}> (now {g.note})</span>}
        </Text>
      ))}
    </Stack>
  )
}

// ---------------------------------------------------------------- Drawing

const W = 480
const H = 400
const PAD = { l: 46, r: 14, t: 14, b: 42 }
const X = (q: number) => PAD.l + (q / 100) * (W - PAD.l - PAD.r)
const Y = (p: number) => PAD.t + (1 - p / 100) * (H - PAD.t - PAD.b)
const toQ = (x: number) => ((x - PAD.l) / (W - PAD.l - PAD.r)) * 100
const toP = (y: number) => (1 - (y - PAD.t) / (H - PAD.t - PAD.b)) * 100

// The part of the line P = p + s(Q - q) that lies on the chart.
function segment(q: number, p: number, s: number) {
  const a = q + (0 - p) / s
  const c = q + (100 - p) / s
  const lo = Math.max(0, Math.min(a, c))
  const hi = Math.min(100, Math.max(a, c))
  return { x1: lo, y1: p + s * (lo - q), x2: hi, y2: p + s * (hi - q) }
}

function Line({ q, p, s, tone, name, dashed }: { q: number; p: number; s: number; tone: 1 | 2; name: string; dashed?: boolean }) {
  const g = segment(q, p, s)
  return (
    <g>
      <line x1={X(g.x1)} y1={Y(g.y1)} x2={X(g.x2)} y2={Y(g.y2)} stroke={colour(tone)} strokeWidth={dashed ? 2 : 4} strokeDasharray={dashed ? "7 6" : undefined} />
      <text x={X(g.x2) - 6} y={Math.max(30, Y(g.y2) - 9)} textAnchor="end" fontSize={18} fontWeight={700} fill={colour(tone)}>{name}</text>
    </g>
  )
}

function Picture({ m, tax, payer, words }: { m: Market; tax: number; payer?: Payer; words?: boolean }) {
  const r = solve(m, tax)
  const wide = X(r.qt) - X(0)
  return (
    <g>
      <line x1={X(0)} y1={Y(0)} x2={X(100)} y2={Y(0)} stroke={colour("border")} strokeWidth={2} />
      <line x1={X(0)} y1={Y(0)} x2={X(0)} y2={Y(100)} stroke={colour("border")} strokeWidth={2} />
      {words && [0, 25, 50, 75, 100].map((v) => (
        <g key={v} fontSize={14} fill={colour("muted")}>
          <text x={X(v)} y={Y(0) + 17} textAnchor={v === 100 ? "end" : "middle"}>{v}</text>
          {v > 0 && <text x={X(0) - 6} y={Y(v) + 5} textAnchor="end">£{v}</text>}
        </g>
      ))}
      {words && <text x={X(50)} y={H - 5} textAnchor="middle" fontSize={15} fill={colour("muted")}>Quantity traded per day</text>}
      {tax > 0 && r.traded && (
        <g>
          <rect x={X(0)} y={Y(r.pb)} width={wide} height={Y(m.p) - Y(r.pb)} fill={colour(1)} opacity={0.28} />
          <rect x={X(0)} y={Y(m.p)} width={wide} height={Y(r.ps) - Y(m.p)} fill={colour(2)} opacity={0.28} />
        </g>
      )}
      {tax > 0 && <polygon points={`${X(r.qt)},${Y(r.pb)} ${X(m.q)},${Y(m.p)} ${X(r.qt)},${Y(r.ps)}`} fill={colour("bad")} opacity={0.45} />}
      <line x1={X(0)} y1={Y(m.p)} x2={X(m.q)} y2={Y(m.p)} stroke={colour("muted")} strokeDasharray="3 4" />
      <line x1={X(m.q)} y1={Y(m.p)} x2={X(m.q)} y2={Y(0)} stroke={colour("muted")} strokeDasharray="3 4" />
      <Line q={m.q} p={m.p} s={-m.b} tone={1} name="D" />
      <Line q={m.q} p={m.p} s={m.d} tone={2} name="S" />
      {payer === "sellers" && tax > 0 && <Line q={m.q} p={m.p + tax} s={m.d} tone={2} name="S + tax" dashed />}
      {payer === "buyers" && tax > 0 && <Line q={m.q} p={m.p - tax} s={-m.b} tone={1} name="D − tax" dashed />}
      <circle cx={X(m.q)} cy={Y(m.p)} r={5} fill={colour("muted")} />
      {tax > 0 && r.traded && (
        <g>
          <line x1={X(r.qt)} y1={Y(r.pb)} x2={X(r.qt)} y2={Y(r.ps)} stroke={colour("text")} strokeWidth={4} />
          <line x1={X(0)} y1={Y(r.pb)} x2={X(r.qt)} y2={Y(r.pb)} stroke={colour("text")} />
          <line x1={X(0)} y1={Y(r.ps)} x2={X(r.qt)} y2={Y(r.ps)} stroke={colour("text")} />
          {words && (
            <g fontSize={16} fontWeight={600} fill={colour("text")}>
              <text x={X(0) + 6} y={Y(r.pb) - 6}>Buyers pay {money(r.pb)}</text>
              <text x={X(0) + 6} y={Y(r.ps) + 18}>Sellers keep {money(r.ps)}</text>
            </g>
          )}
        </g>
      )}
    </g>
  )
}

// ---------------------------------------------------------------- Explore

function Explore() {
  const [m, setM] = useSaved<Market>("market", START)
  const [tax, setTax] = useSaved("tax", 12)
  const [payer, setPayer] = useSaved<Payer>("payer", "sellers")
  const [done, setDone] = useSaved<string[]>("goals", [])
  const [last, setLast] = useState("start")
  const r = solve(m, tax)

  useEffect(() => {
    const met = GOALS.filter((g) => !done.includes(g.id) && g.test(m, tax)).map((g) => g.id)
    if (met.length) setDone([...done, ...met])
  }, [m, tax, done])

  const tiltAt = (s: number) => Math.min(30, 28 / s)
  const shiftAt = (s: number) => Math.min(18, 17 / s)
  const bounds = { minX: X(1), maxX: X(99), minY: Y(99), maxY: Y(1) }
  const handle = (side: Side, kind: "tilt" | "shift") => {
    const slope = side === "demand" ? m.b : m.d
    const dir = (side === "demand") === (kind === "tilt") ? -1 : 1
    const dq = dir * (kind === "tilt" ? tiltAt(slope) : shiftAt(slope))
    const tone = side === "demand" ? 1 : 2
    return (
      <Handle
        x={X(m.q + dq)}
        y={Y(m.p + (side === "demand" ? -slope : slope) * dq)}
        label={`${kind === "tilt" ? "Tilt" : "Shift"} ${side}`}
        colour={tone}
        bounds={bounds}
        onMove={(x, y) => {
          setM((old) => (kind === "tilt" ? tilt : shift)(old, side, toQ(x), toP(y)))
          setLast(kind)
        }}
      >
        {kind === "shift" ? <rect x={-10} y={-10} width={20} height={20} rx={3} fill={colour(tone)} stroke={colour("background")} strokeWidth={3} /> : undefined}
      </Handle>
    )
  }

  const split = Math.abs(r.share - 0.5) < 0.02
    ? "Both sides respond to price about equally, so they split the tax evenly."
    : r.share > 0.5
      ? "Demand is the less elastic side: buyers find it harder to walk away, so they bear more."
      : "Supply is the less elastic side: sellers find it harder to cut back, so they bear more."
  const lead: Record<string, string> = {
    start: "",
    tax: "Changing the size of the tax keeps the same split, but lost trade gains grow with the square of the tax. ",
    tilt: "You changed how strongly one side responds to price. ",
    shift: "Shifting a curve moves price and quantity, but with straight lines the split depends only on the two slopes. ",
    payer: payer === "buyers"
      ? `Now buyers hand over the tax: the shelf price is ${money(r.ps)} and they add ${money(tax)}, so ${money(r.pb)} in all. `
      : `Now sellers hand over the tax: they charge ${money(r.pb)}, send ${money(tax)} to the government and keep ${money(r.ps)}. `,
  }
  const items = [
    ...GOALS.map((g) => ({ label: g.label, done: done.includes(g.id) })),
    { label: "With a tax of £10 or more, find out what changes when the law charges the other side", done: done.includes("swap") },
  ]

  return (
    <Split
      main={
        <Stack gap="sm">
          <Text muted>Drag a round handle to tilt a curve, a square one to shift it. Then see who bears the tax.</Text>
          <Stage width={W} height={H} label={`Supply and demand with a tax of ${money(tax)}. Buyers bear ${pct(r.share)}.`}>
            <Picture m={m} tax={tax} payer={payer} words />
            {handle("demand", "tilt")}
            {handle("demand", "shift")}
            {handle("supply", "tilt")}
            {handle("supply", "shift")}
          </Stage>
          <Slider label="Tax on each unit" value={tax} min={0} max={30} format={money} onChange={(v) => { setTax(v); setLast("tax") }} />
          <Segmented
            label="The law says the tax is paid by"
            value={payer}
            options={[{ value: "sellers", label: "Sellers" }, { value: "buyers", label: "Buyers" }]}
            onChange={(v) => {
              setPayer(v as Payer)
              setLast("payer")
              if (tax >= 10 && !done.includes("swap")) setDone([...done, "swap"])
            }}
          />
        </Stack>
      }
      side={
        <Stack>
          <Stats items={[
            { label: "Buyers bear", value: r.traded ? money(r.pb - m.p) : "—", note: r.traded ? `${pct(r.share)} of the tax` : "no trade" },
            { label: "Sellers bear", value: r.traded ? money(m.p - r.ps) : "—", note: r.traded ? `${pct(1 - r.share)} of the tax` : "no trade" },
          ]} />
          <Stats items={[
            { label: "Tax raised", value: money(r.revenue), note: `${formatNumber(r.qt, 1)} units traded` },
            { label: "Deadweight loss", value: money(r.dwl), note: "gains from lost trades", tone: r.dwl > 0 ? "bad" : "neutral" },
          ]} />
          <Text size="sm" muted>Elasticity where the curves cross: demand {formatNumber(r.ed)} (size, ignoring the minus sign), supply {formatNumber(r.es)}.</Text>
          <Feedback tone="info">
            {!r.traded ? "The tax is bigger than any gap between what a buyer would pay and what a seller would accept, so nothing is traded."
              : tax === 0 ? `With no tax the price is ${money(m.p)}. Add a tax to open a gap between what buyers pay and sellers keep.`
                : lead[last] + split}
          </Feedback>
          <GoalList title="Goals" items={items} />
          {done.includes("swap") && <Text size="sm">The legal payer changes the shelf price, not what buyers pay in total or what sellers keep. Who bears a tax (its economic incidence) is set by elasticities.</Text>}
          <Hint>Elasticity is how strongly quantity responds to price. Near the crossing point, a flat curve is elastic and a steep one inelastic. The side with fewer ways out bears more. A tax loses little when quantity hardly moves.</Hint>
          <Row>
            <Button variant="quiet" onClick={() => { setM(START); setTax(12); setLast("start") }}>Reset the market</Button>
          </Row>
        </Stack>
      }
    />
  )
}

// ---------------------------------------------------------------- Predict

const CASE_TAX = 20
const CASES: { name: string; story: string; ed: number; es: number; buyers: string; why: string }[] = [
  { name: "Cigarettes", story: "An excise duty collected from manufacturers. Many smokers find it hard to cut back, while firms can readily change how much they make. The figures are illustrative.", ed: 0.4, es: 3.6, buyers: "Smokers", why: "Supply is nine times as elastic as demand, so smokers bear about 90%, although the manufacturers send in the money." },
  { name: "Seafront land", story: "A yearly charge on seafront plots, billed to the people who rent them. No more seafront can be made. The figures are made up.", ed: 1, es: 0.05, buyers: "Renters", why: "Supply is almost perfectly inelastic. Owners cannot withdraw land, so rents before tax must fall and owners bear nearly all of it." },
  { name: "Luxury boats", story: "In 1990 the United States put a 10% luxury tax on the part of a new boat's price above $100,000. It was repealed for boats in 1993. Here it is simplified to a tax per boat, with made-up elasticities: rich buyers can easily spend elsewhere, boatyards cannot quickly switch.", ed: 2, es: 0.5, buyers: "Boat buyers", why: "Demand is four times as elastic as supply. Buyers walk away, so boatyards and their workers bear about 80%, even for a tax aimed at the rich." },
  { name: "Payroll tax", story: "In a labour market the employer buys work and the worker sells it. The law splits a payroll tax half and half between them, as US Social Security and Medicare taxes are split for employees. The elasticities are illustrative.", ed: 0.8, es: 0.2, buyers: "Employers", why: "The legal half-and-half split is irrelevant. Workers' supply is the less elastic side, so wages adjust until workers bear about 80% and employers 20%." },
  { name: "Paper cups, long run", story: "Any number of firms can set up or close, all with much the same costs. Supply is very elastic. The figures are made up.", ed: 1, es: 20, buyers: "Cup buyers", why: "Sellers will leave the market rather than accept a much lower price, so almost the whole tax (about 95%) is passed on to buyers." },
  { name: "Fuel, first month", story: "Drivers cannot change their cars or commutes yet, and refineries cannot quickly change output. The figures are made up.", ed: 0.2, es: 0.2, buyers: "Drivers", why: "Demand is very inelastic, but supply is just as inelastic. Only the relative size matters, so each side bears half." },
]
const caseMarket = (i: number): Market => ({ q: 50, p: 50, b: 1 / CASES[i].ed, d: 1 / CASES[i].es })
const trueShare = (i: number) => solve(caseMarket(i), CASE_TAX).share * 100
const markGuess = (i: number, guess: number | null) => guess !== null && Math.abs(guess - trueShare(i)) <= 8

type Calls = { run: number; pos: number; guess: (number | null)[]; locked: boolean[] }
const freshCalls = (run: number): Calls => ({ run, pos: 0, guess: CASES.map(() => null), locked: CASES.map(() => false) })

function Predict() {
  const [s, setS] = useSaved<Calls>("calls", freshCalls(0))
  const { record } = useAttempts()
  const ids = CASES.map((_, i) => i)
  const order = s.run === 0 ? ids : shuffle(ids, s.run)
  const i = order[s.pos]
  const c = CASES[i]
  const g = s.guess[i]
  const locked = s.locked[i]
  const count = s.locked.filter(Boolean).length
  const score = ids.filter((k) => s.locked[k] && markGuess(k, s.guess[k])).length
  const share = trueShare(i)

  const lock = () => {
    const next = s.locked.map((v, k) => v || k === i)
    setS({ ...s, locked: next })
    if (next.every(Boolean)) record({ score: ids.filter((k) => markGuess(k, s.guess[k])).length, outOf: CASES.length, label: "Call the split" })
  }

  return (
    <Stack>
      <ProgressBar value={count} max={CASES.length} label="cases called" />
      {count === CASES.length && (
        <Results
          score={score}
          outOf={CASES.length}
          items={order.map((k) => ({ label: CASES[k].name, right: markGuess(k, s.guess[k]), detail: `Buyers bear ${Math.round(trueShare(k))}%; you said ${s.guess[k]}%.` }))}
          onRetry={() => setS(freshCalls(s.run + 1))}
        />
      )}
      <Split
        main={
          <Stage width={W} height={H} label={`${c.name}: supply and demand${locked ? " with the tax" : " before the tax"}`}>
            <Picture m={caseMarket(i)} tax={locked ? CASE_TAX : 0} words />
          </Stage>
        }
        side={
          <Stack>
            <Text strong>{s.pos + 1}. {c.name}</Text>
            <Text>{c.story}</Text>
            <Text>Price elasticity of demand (size): {c.ed}. Price elasticity of supply: {c.es}.</Text>
            <Slider
              label={`${c.buyers}' share of a £${CASE_TAX} tax`}
              value={g ?? 50}
              min={0}
              max={100}
              step={5}
              disabled={locked}
              format={(v) => (g === null ? "not chosen" : `${v}%, or ${money((v / 100) * CASE_TAX)}`)}
              onChange={(v) => setS({ ...s, guess: s.guess.map((old, k) => (k === i ? v : old)) })}
            />
            {!locked && (
              <Row>
                <Button variant="primary" disabled={g === null} onClick={lock}>Lock in and apply the tax</Button>
                {g === null && <Button onClick={() => setS({ ...s, guess: s.guess.map((old, k) => (k === i ? 50 : old)) })}>Say 50%</Button>}
              </Row>
            )}
            {locked && (
              <Feedback tone={markGuess(i, g) ? "right" : "wrong"} title={`${c.buyers} bear ${Math.round(share)}% (${money((share / 100) * CASE_TAX)})`}>
                {c.why} The share on buyers is supply elasticity ÷ (supply + demand elasticity) = {c.es} ÷ {formatNumber(c.es + c.ed)}.
              </Feedback>
            )}
            <Row>
              <Button disabled={s.pos === 0} onClick={() => setS({ ...s, pos: s.pos - 1 })}>Back</Button>
              <Button disabled={s.pos === CASES.length - 1} onClick={() => setS({ ...s, pos: s.pos + 1 })}>Next case</Button>
            </Row>
          </Stack>
        }
      />
    </Stack>
  )
}

// ---------------------------------------------------------------- Budget

const GOODS: { name: string; m: Market; note: string }[] = [
  { name: "Bread", m: { q: 50, p: 50, b: 4, d: 1 }, note: "demand 0.25, supply 1" },
  { name: "Cinema", m: { q: 50, p: 50, b: 0.5, d: 0.5 }, note: "demand 2, supply 2" },
  { name: "Offices", m: { q: 50, p: 50, b: 1, d: 5 }, note: "demand 1, supply 0.2" },
]
const BRIEFS: { title: string; story: string; need: number; loss: number; bread?: number; owners?: number; lesson: string }[] = [
  { title: "A school roof", story: "Raise the money without throwing away much trade.", need: 1800, loss: 70, lesson: "The least wasteful plan taxes inelastic markets heavily and elastic ones lightly. This is the idea behind the Ramsey rule." },
  { title: "A bad winter", story: "You need far more money. Waste grows faster than the tax does.", need: 2500, loss: 150, lesson: "Waste rises with the square of each tax, so spreading the burden according to how little quantities respond beats leaning on one market." },
  { title: "Bread prices", story: "Poorer households spend a lot on bread. Their price may rise only a little.", need: 1800, loss: 90, bread: 5, lesson: "Protecting bread buyers means using more wasteful taxes elsewhere. Efficiency and fairness pull apart, because necessities tend to have inelastic demand." },
  { title: "Election year", story: "The government has made promises to both bread buyers and office owners.", need: 1500, loss: 100, bread: 8, owners: 10, lesson: "Each protected group pushes the tax towards an elastic market, where more trade disappears for each pound raised." },
]

function budget(taxes: number[]) {
  const rs = GOODS.map((g, i) => solve(g.m, taxes[i]))
  return {
    rs,
    revenue: rs.reduce((a, r) => a + r.revenue, 0),
    dwl: rs.reduce((a, r) => a + r.dwl, 0),
    bread: rs[0].pb - GOODS[0].m.p,
    owners: GOODS[2].m.p - rs[2].ps,
  }
}
function conditions(k: number, taxes: number[]) {
  const brief = BRIEFS[k]
  const t = budget(taxes)
  const list = [
    { label: `Raise at least ${money(brief.need)}`, done: t.revenue >= brief.need, note: money(t.revenue) },
    { label: `Raise it losing no more than ${money(brief.loss)} of trade gains`, done: t.revenue >= brief.need && t.dwl <= brief.loss + 1e-9, note: money(t.dwl) },
  ]
  if (brief.bread !== undefined) list.push({ label: `Bread buyers pay at most ${money(brief.bread)} more a unit`, done: t.bread <= brief.bread + 1e-9, note: money(t.bread) })
  if (brief.owners !== undefined) list.push({ label: `Office owners keep at most ${money(brief.owners)} less a unit`, done: t.owners <= brief.owners + 1e-9, note: money(t.owners) })
  return list
}
const passes = (k: number, taxes: number[]) => conditions(k, taxes).every((c) => c.done)

function Budget() {
  const [k, setK] = useSaved("brief", 0)
  const [plans, setPlans] = useSaved<number[][]>("plans", BRIEFS.map(() => [0, 0, 0]))
  const [solved, setSolved] = useSaved<boolean[]>("solved", BRIEFS.map(() => false))
  const taxes = plans[k]
  const t = budget(taxes)
  const ok = passes(k, taxes)

  useEffect(() => {
    if (ok && !solved[k]) setSolved(solved.map((v, i) => v || i === k))
  }, [ok, k, solved])

  return (
    <Stack>
      <Text muted>You set taxes for a made-up town. Meet each brief with a tax on three markets.</Text>
      <Row>
        {BRIEFS.map((b, i) => (
          <Button key={b.title} pressed={i === k} onClick={() => setK(i)}>{b.title}{solved[i] ? " ✓" : ""}</Button>
        ))}
      </Row>
      <Text>{BRIEFS[k].story}</Text>
      <Columns min={220}>
        {GOODS.map((g, i) => (
          <Stack key={g.name} gap="sm">
            <Text strong>{g.name}</Text>
            <Text size="sm" muted>Elasticity: {g.note}</Text>
            <Stage width={W} height={H} label={`${g.name} market with a tax of ${money(taxes[i])}`}>
              <Picture m={g.m} tax={taxes[i]} />
            </Stage>
            <Slider label={`Tax on ${g.name.toLowerCase()}`} value={taxes[i]} min={0} max={35} format={money}
              onChange={(v) => setPlans(plans.map((p, j) => (j === k ? p.map((old, n) => (n === i ? v : old)) : p)))} />
          </Stack>
        ))}
      </Columns>
      <Split
        main={
          <Table
            columns={[
              { key: "name", label: "Market" },
              { key: "b", label: "Buyers pay more", align: "right" },
              { key: "s", label: "Sellers keep less", align: "right" },
              { key: "r", label: "Raised", align: "right" },
              { key: "l", label: "Lost", align: "right" },
            ]}
            rows={GOODS.map((g, i) => ({
              name: g.name,
              b: money(t.rs[i].pb - g.m.p),
              s: money(g.m.p - t.rs[i].ps),
              r: money(t.rs[i].revenue),
              l: money(t.rs[i].dwl),
            }))}
          />
        }
        side={<GoalList title={BRIEFS[k].title} items={conditions(k, taxes)} />}
      />
      {ok && <Feedback tone="right" title="Brief met">{BRIEFS[k].lesson}</Feedback>}
      {!ok && t.revenue >= BRIEFS[k].need && t.dwl > BRIEFS[k].loss && (
        <Feedback tone="partial">You have the money, but too many trades have gone. Compare the Raised and Lost columns market by market.</Feedback>
      )}
      <Hint>A tax wastes little where quantity hardly falls. Doubling a tax roughly quadruples its waste, so the last few pounds on a heavy tax are the costliest.</Hint>
    </Stack>
  )
}

export default function Lab() {
  const [tab, setTab] = useSaved("tab", "explore")
  return (
    <Tabs
      value={tab}
      onChange={setTab}
      tabs={[
        { id: "explore", label: "Move the market", content: <Explore /> },
        { id: "predict", label: "Call the split", content: <Predict /> },
        { id: "budget", label: "Raise the money", content: <Budget /> },
      ]}
    />
  )
}

// ---------------------------------------------------------------- Checks

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6

export const checks: Check[] = [
  {
    name: "Money is written correctly",
    run: () => {
      const got = [money(1800), money(3.2), money(-48), money(0)].join(" ")
      return got === "£1,800 £3.20 −£48 £0" || `expected £1,800 £3.20 −£48 £0, got ${got}`
    },
  },
  {
    name: "Known tax result",
    run: () => {
      const r = solve(START, 20)
      return (near(r.qt, 37.5) && near(r.pb, 60) && near(r.ps, 40) && near(r.revenue, 750) && near(r.dwl, 125) && near(r.share, 0.5)) || `expected 37.5, 60, 40, 750, 125, got ${r.qt}, ${r.pb}, ${r.ps}, ${r.revenue}, ${r.dwl}`
    },
  },
  {
    name: "Extremes stay possible",
    run: () => {
      for (const b of [MIN_SLOPE, MAX_SLOPE]) for (const d of [MIN_SLOPE, MAX_SLOPE]) for (const q of [25, 75]) for (const p of [30, 70]) for (const t of [0, 30]) {
        const r = solve({ q, p, b, d }, t)
        if (![r.qt, r.pb, r.ps, r.revenue, r.dwl].every((v) => Number.isFinite(v) && v >= -1e-9)) return `bad value at b=${b} d=${d} q=${q} p=${p} t=${t}`
      }
      return true
    },
  },
  {
    name: "Dragging keeps the other curve",
    run: () => {
      const a = shift(START, "demand", 60, 50)
      const c = shift(START, "supply", 60, 50)
      const t = tilt(START, "demand", 40, 70)
      if (!near(a.p, 50 + 0.8 * (a.q - 50)) || !near(a.p - a.b * (60 - a.q), 50)) return `demand shift wrong: ${a.q}, ${a.p}`
      if (!near(c.p, 50 - 0.8 * (c.q - 50)) || !near(c.p + c.d * (60 - c.q), 50)) return `supply shift wrong: ${c.q}, ${c.p}`
      return (near(t.b, 2) && t.q === 50 && t.p === 50) || `expected slope 2 about the same point, got ${t.b}`
    },
  },
  {
    name: "Goals need work and can be met",
    run: () => {
      const early = GOALS.filter((g) => g.test(START, 12)).map((g) => g.id)
      if (early.length) return `met at the start: ${early.join()}`
      const tries: Record<string, [Market, number]> = {
        buyers: [{ ...START, b: 4, d: 0.5 }, 12],
        sellers: [{ ...START, b: 0.5, d: 4 }, 12],
        half: [{ ...START, b: 3, d: 3 }, 12],
        cheap: [{ ...START, b: 4, d: 4 }, 25],
        waste: [{ ...START, b: 0.2, d: 0.2 }, 15],
      }
      const failed = GOALS.filter((g) => !g.test(...tries[g.id])).map((g) => g.id)
      return failed.length === 0 || `not met: ${failed.join()}`
    },
  },
  {
    name: "Predictions are marked",
    run: () => {
      for (let i = 0; i < CASES.length; i++) {
        const want = (CASES[i].es / (CASES[i].es + CASES[i].ed)) * 100
        if (!near(trueShare(i), want)) return `case ${i}: expected ${want}, got ${trueShare(i)}`
        if (!markGuess(i, Math.round(want / 5) * 5)) return `case ${i}: right answer failed`
        if (markGuess(i, null)) return `case ${i}: blank passed`
      }
      return (!markGuess(3, 50) && !markGuess(0, 50) && !markGuess(5, 100)) || "a typical mistake passed"
    },
  },
  {
    name: "Budget briefs",
    run: () => {
      const models = [[16, 3, 20], [23, 5, 28], [6, 5, 29], [10, 12, 12]]
      for (let k = 0; k < BRIEFS.length; k++) {
        if (!passes(k, models[k])) return `brief ${k}: model plan failed`
        if (passes(k, [0, 0, 0])) return `brief ${k}: empty plan passed`
      }
      return (!passes(0, [14, 14, 14]) && !passes(1, [21, 21, 21]) && !passes(2, [16, 3, 20])) || "a poor plan passed"
    },
  },
]