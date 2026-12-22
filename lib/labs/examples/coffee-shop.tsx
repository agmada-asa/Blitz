import { useMemo, useState } from "react"
import {
  Badge, Button, Card, Chart, Columns, Feedback, Handle, Hint, Results, Row, Slider, Split, Stack, Stage, Stats, Table, Tabs, Text,
  askBlitz, clamp, colour, formatNumber, random, shuffle, useAttempts, useSaved, useTicker,
} from "blitz"
import type { Check } from "blitz"

// ------------------------------------------------------------ The made-up shop

const WEEKS = 12
const WAGE = 455 // 35 hours at £13
const CUPS_EACH = 350
const TRAINING = 150
const ROOM = 2000
const MAX_STAFF = 5
const BASE_UNIT = 80 // pence
const BASE_RENT = 900
const PIVOT = 280 // pence
const PIVOT_DEMAND = 1160
const NORMAL_SLOPE = 300 // customers lost for each extra £1
const PRICE_MIN = 200
const PRICE_MAX = 650
const PER_FIGURE = 30

type ShopEvent = {
  id: string
  title: string
  text: string
  demand: number
  slope: number
  unitForGood?: number
  unitNow?: number
  rentForGood?: number
  sick?: number
}
type Week = { n: number; event: ShopEvent; unit: number; rent: number; noise: number }
type Plan = { price: number; staff: number; order: number }
type Shop = { cash: number; stock: number; stockValue: number; mouth: number; staff: number }
type Result = {
  plan: Plan
  week: Week
  before: Shop
  after: Shop
  demand: number
  capacity: number
  served: number
  lostQueue: number
  lostStock: number
  kept: number
  wasted: number
  revenue: number
  used: number
  wasteCost: number
  wages: number
  training: number
  profit: number
}

const ORDINARY: ShopEvent = {
  id: "ordinary", title: "An ordinary week", demand: 1, slope: NORMAL_SLOPE,
  text: "Nothing unusual is expected. Every extra 10p on the price puts off about 30 customers.",
}
const EASY: ShopEvent[] = [
  { id: "cold", title: "Cold snap", demand: 1.2, slope: NORMAL_SLOPE, text: "Cold weather brings people in for hot drinks. Demand is about 20% above normal." },
  { id: "steady", title: "A steady week", demand: 1, slope: NORMAL_SLOPE, text: "No surprises are expected. It is a good week to test a price." },
  { id: "offer", title: "Supplier offer", demand: 1, slope: NORMAL_SLOPE, unitNow: -25, text: "Ingredients are 25p a cup cheaper this week only. Remember that half of any leftover stock goes off." },
  { id: "hot", title: "Hot spell", demand: 0.8, slope: NORMAL_SLOPE, text: "Fewer people want hot coffee. Demand is about 20% below normal." },
]
const HARD: ShopEvent[] = [
  { id: "milk", title: "Milk costs more", demand: 1, slope: NORMAL_SLOPE, unitForGood: 20, text: "Ingredients cost 20p more a cup from this week on. Your break-even point rises unless something else changes." },
  { id: "rival", title: "Rival cuts its price", demand: 1, slope: 450, text: "The café next door sells coffee at £2.80 this week. Demand is more price elastic: each extra 10p now puts off about 45 customers." },
  { id: "conference", title: "Conference in town", demand: 1, slope: 200, text: "Visitors are on expenses. Demand is less price elastic: each extra 10p puts off only about 20 customers." },
  { id: "sick", title: "Barista off sick", demand: 1, slope: NORMAL_SLOPE, sick: 1, text: "One of your baristas is off all week. You still pay them, but they make no coffee." },
  { id: "roadworks", title: "Roadworks outside", demand: 0.7, slope: NORMAL_SLOPE, text: "The street is hard to reach this week. Demand is about 30% below normal, but rent stays the same." },
  { id: "rent", title: "Rent goes up", demand: 1, slope: NORMAL_SLOPE, rentForGood: 80, text: "Rent and bills rise by £80 a week from now on. This is a fixed cost: you pay it however much you sell." },
  { id: "festival", title: "Street festival", demand: 1.5, slope: NORMAL_SLOPE, text: "Crowds are expected. Demand is about 50% above normal, for this week only." },
]

const START: Shop = { cash: 2000, stock: 0, stockValue: 0, mouth: 1, staff: 2 }
const FIRST_PLAN: Plan = { price: 340, staff: 2, order: 700 }

// ------------------------------------------------------------ Rules

function schedule(seed: number): Week[] {
  const events = [ORDINARY, ...shuffle(EASY, seed), ...shuffle(HARD, seed + 1)]
  const next = random(seed + 2)
  let unit = BASE_UNIT
  let rent = BASE_RENT
  return events.map((event, i) => {
    unit += event.unitForGood ?? 0
    rent += event.rentForGood ?? 0
    return { n: i + 1, event, unit: unit + (event.unitNow ?? 0), rent, noise: 0.9 + 0.2 * next() }
  })
}

/** Customers expected at a price, before the week's luck. */
function demandAt(price: number, event: ShopEvent, mouth: number): number {
  const base = PIVOT_DEMAND - (event.slope * (price - PIVOT)) / 100
  return Math.max(0, Math.round(base * event.demand * mouth))
}

function actualDemand(price: number, week: Week, mouth: number): number {
  return Math.round(demandAt(price, week.event, mouth) * week.noise)
}

function roomFor(shop: Shop): number {
  return Math.floor((ROOM - shop.stock) / 25) * 25
}

function fit(plan: Plan, shop: Shop): Plan {
  return { ...plan, order: clamp(plan.order, 0, roomFor(shop)) }
}

function fixedCosts(shop: Shop, plan: Plan, week: Week): number {
  return plan.staff * WAGE + week.rent + Math.max(0, plan.staff - shop.staff) * TRAINING
}

function breakEven(price: number, fixed: number, unit: number): number {
  return price > unit ? Math.ceil((fixed * 100) / (price - unit)) : Infinity
}

function runWeek(before: Shop, plan: Plan, week: Week, demand: number): Result {
  const capacity = Math.max(0, plan.staff - (week.event.sick ?? 0)) * CUPS_EACH
  const stock = before.stock + plan.order
  const orderCost = (plan.order * week.unit) / 100
  const each = stock > 0 ? (before.stockValue + orderCost) / stock : 0
  const reachFront = Math.min(demand, capacity)
  const served = Math.min(reachFront, stock)
  const left = stock - served
  const kept = Math.floor(left / 2)
  const wasted = left - kept
  const revenue = (served * plan.price) / 100
  const wages = plan.staff * WAGE
  const training = Math.max(0, plan.staff - before.staff) * TRAINING
  const used = served * each
  const wasteCost = wasted * each
  const profit = revenue - used - wasteCost - wages - week.rent - training
  const lostShare = demand > 0 ? (demand - served) / demand : 0
  const change = lostShare > 0.02 ? -Math.min(0.15, lostShare * 0.5) : 0.02
  return {
    plan, week, before, demand, capacity, served, kept, wasted, revenue, used, wasteCost, wages, training, profit,
    lostQueue: demand - reachFront,
    lostStock: reachFront - served,
    after: {
      cash: before.cash + revenue - orderCost - wages - week.rent - training,
      stock: kept,
      stockValue: kept * each,
      mouth: clamp(before.mouth + change, 0.7, 1.2),
      staff: plan.staff,
    },
  }
}

function play(seed: number, plans: Plan[]): Result[] {
  const weeks = schedule(seed)
  const results: Result[] = []
  let shop = START
  plans.slice(0, WEEKS).forEach((plan, i) => {
    const result = runWeek(shop, plan, weeks[i], actualDemand(plan.price, weeks[i], shop.mouth))
    results.push(result)
    shop = result.after
  })
  return results
}

const isClosed = (results: Result[]) => results.length > 0 && results[results.length - 1].after.cash < 0
const isFinished = (results: Result[]) => results.length >= WEEKS || isClosed(results)
const totalProfit = (results: Result[]) => results.reduce((sum, r) => sum + r.profit, 0)
const weeksInProfit = (results: Result[]) => results.filter((r) => r.profit > 0).length

/** Picks the most profitable plan on each week's forecast, then lives with the real week. */
function carefulManager(seed: number): Result[] {
  const plans: Plan[] = []
  let shop = START
  for (const week of schedule(seed)) {
    let best: Result | null = null
    for (let staff = 1; staff <= MAX_STAFF; staff++) {
      for (let price = PRICE_MIN; price <= PRICE_MAX; price += 10) {
        const expected = demandAt(price, week.event, shop.mouth)
        const capacity = Math.max(0, staff - (week.event.sick ?? 0)) * CUPS_EACH
        const need = Math.min(expected, capacity) * 1.05 - shop.stock
        const plan = fit({ price, staff, order: Math.ceil(Math.max(0, need) / 25) * 25 }, shop)
        const result = runWeek(shop, plan, week, expected)
        if (!best || result.profit > best.profit) best = result
      }
    }
    if (!best) break
    plans.push(best.plan)
    shop = runWeek(shop, best.plan, week, actualDemand(best.plan.price, week, shop.mouth)).after
    if (shop.cash < 0) break
  }
  return play(seed, plans)
}

type Goal = { id: string; label: string; met: (results: Result[]) => boolean }
const GOALS: Goal[] = [
  { id: "first", label: "Make £300 or more in one week", met: (rs) => rs.some((r) => r.profit >= 300) },
  {
    id: "match", label: "Serve everyone who comes and throw away 40 cups or fewer, in a week with 500 or more customers",
    met: (rs) => rs.some((r) => r.demand >= 500 && r.served === r.demand && r.wasted <= 40),
  },
  {
    id: "run", label: "Stay in profit four weeks running",
    met: (rs) => rs.some((_, i) => i >= 3 && rs.slice(i - 3, i + 1).every((r) => r.profit > 0)),
  },
  {
    id: "tough", label: "Make a profit in the week of the rival's price cut or the roadworks",
    met: (rs) => rs.some((r) => (r.week.event.id === "rival" || r.week.event.id === "roadworks") && r.profit > 0),
  },
  { id: "mouth", label: "Get word of mouth to 110%", met: (rs) => rs.some((r) => r.after.mouth >= 1.0999) },
  { id: "ten", label: "Finish week 12 with at least 10 weeks in profit", met: (rs) => rs.length >= WEEKS && !isClosed(rs) && weeksInProfit(rs) >= 10 },
  { id: "total", label: "Finish week 12 with £4,000 or more in total profit", met: (rs) => rs.length >= WEEKS && !isClosed(rs) && totalProfit(rs) >= 4000 },
]

// ------------------------------------------------------------ Words

function money(value: number): string {
  const whole = Math.round(value)
  return `${whole < 0 ? "−" : ""}£${formatNumber(Math.abs(whole), 0)}`
}
const pounds = (pence: number) => `£${(pence / 100).toFixed(2)}`
const cups = (n: number) => `${formatNumber(n, 0)} ${n === 1 ? "cup" : "cups"}`
const staffWords = (n: number) => `${n} ${n === 1 ? "barista" : "baristas"}`

function explain(r: Result): { tone: "right" | "wrong" | "partial"; title: string; text: string } {
  const contribution = (r.plan.price - r.week.unit) / 100
  const fixed = r.wages + r.week.rent + r.training
  const needed = breakEven(r.plan.price, fixed, r.week.unit)
  const costs = [
    { id: "queue", size: r.lostQueue * contribution },
    { id: "stock", size: r.lostStock * contribution },
    { id: "waste", size: r.wasteCost },
  ].sort((a, b) => b.size - a.size)
  const worst = costs[0].size >= 60 ? costs[0].id : "none"
  const title = r.profit > 0 ? `Profit of ${money(r.profit)}` : `Loss of ${money(-r.profit)}`
  const tone = r.profit <= 0 ? "wrong" : worst === "none" ? "right" : "partial"
  let text: string
  if (worst === "queue") {
    text = `${formatNumber(r.lostQueue, 0)} people gave up on the queue, because your team could make only ${cups(r.capacity)}. Each one would have added about £${contribution.toFixed(2)} towards fixed costs and profit. When demand is above capacity, you can hire or raise the price.`
  } else if (worst === "stock") {
    text = `You sold out, and ${formatNumber(r.lostStock, 0)} more people wanted a coffee. Each lost sale cost you about £${contribution.toFixed(2)} of contribution. Order a little above the forecast to allow for a busy week.`
  } else if (worst === "waste") {
    text = `${cups(r.wasted)} of ingredients went off, which cost ${money(r.wasteCost)}. You had stock for ${cups(r.before.stock + r.plan.order)} and sold ${formatNumber(r.served, 0)}.`
  } else if (r.capacity > 0 && r.served < r.capacity * 0.7) {
    text = `Your team could have made ${cups(r.capacity)} but made ${formatNumber(r.served, 0)}. Wages are the same whether the team is busy or not, so spare capacity raises the cost of each cup.`
  } else if (r.profit <= 0) {
    text = `You sold ${cups(r.served)}. At ${pounds(r.plan.price)} you needed about ${formatNumber(needed, 0)} to cover wages, rent and other fixed costs.`
  } else {
    text = `You sold ${cups(r.served)}, and about ${formatNumber(needed, 0)} was enough to break even. After that point, each cup added about £${contribution.toFixed(2)} to profit.`
  }
  return { tone, title, text }
}

function profitByPrice(r: Result): [number, number][] {
  const points: [number, number][] = []
  for (let price = PRICE_MIN; price <= PRICE_MAX; price += 10) {
    const other = runWeek(r.before, { ...r.plan, price }, r.week, actualDemand(price, r.week, r.before.mouth))
    points.push([price / 100, Math.round(other.profit)])
  }
  return points
}

// ------------------------------------------------------------ The drawing

const RAIL = { x: 46, width: 106, y: 172 }
const JAR = { x: 510, width: 92, bottom: 224, height: 150 }
const PLACE = { x: 193, width: 57 }

function Scene(props: {
  outcome: Result
  live: boolean
  progress: number
  onChange: (plan: Plan) => void
}) {
  const { outcome: r, live, progress, onChange } = props
  const { plan, before, week } = r
  const priceX = RAIL.x + ((plan.price - PRICE_MIN) / (PRICE_MAX - PRICE_MIN)) * RAIL.width
  const total = before.stock + plan.order
  const level = live ? total : total - r.served * progress
  const tall = (n: number) => (n / ROOM) * JAR.height
  const ended = !live && progress >= 1
  const servedEnd = Math.round(r.served / PER_FIGURE)
  const queueEnd = Math.round((r.served + r.lostStock) / PER_FIGURE)
  const figures = Math.min(100, Math.round(r.demand / PER_FIGURE))
  const sick = week.event.sick ?? 0
  const counterText = !live
    ? `Till: ${money(r.revenue * progress)}`
    : `Can make ${formatNumber(r.capacity, 0)} cups`

  return (
    <Stage
      width={640}
      height={424}
      label={`Coffee shop. Price ${pounds(plan.price)}, ${staffWords(plan.staff)}, stock for ${cups(total)}. ${formatNumber(r.demand, 0)} customers, ${formatNumber(r.served, 0)} served.`}
      onPoint={(point, kind) => {
        if (!live || kind !== "down" || point.y < 84 || point.y > 190) return
        const place = Math.floor((point.x - PLACE.x) / PLACE.width)
        if (place < 0 || place >= MAX_STAFF) return
        const staff = place + 1 === plan.staff ? place : place + 1
        onChange({ ...plan, staff: Math.max(1, staff) })
      }}
    >
      <rect x={8} y={8} width={624} height={262} rx={8} fill={colour("surface")} stroke={colour("border")} strokeWidth={2} />
      {Array.from({ length: 13 }, (_, i) => (
        <path
          key={i}
          d={`M${8 + i * 48} 8 h48 v24 a24 12 0 0 1 -48 0 z`}
          fill={i % 2 === 0 ? colour("brand") : colour("background")}
          stroke={colour("border")}
        />
      ))}

      <rect x={24} y={60} width={150} height={190} rx={8} fill={colour("background")} stroke={colour("border")} strokeWidth={2} />
      <text x={99} y={90} textAnchor="middle" fontSize={20} fill={colour("muted")}>Price</text>
      <text x={99} y={134} textAnchor="middle" fontSize={38} fontWeight={700} fill={colour("text")}>{pounds(plan.price)}</text>
      <line x1={RAIL.x} x2={RAIL.x + RAIL.width} y1={RAIL.y} y2={RAIL.y} stroke={colour("border")} strokeWidth={6} strokeLinecap="round" />
      <text x={34} y={228} fontSize={18} fill={colour("muted")}>£2</text>
      <text x={164} y={228} textAnchor="end" fontSize={18} fill={colour("muted")}>£6.50</text>

      {Array.from({ length: MAX_STAFF }, (_, i) => {
        const x = PLACE.x + PLACE.width * (i + 0.5)
        const here = i < plan.staff
        const off = here && i >= plan.staff - sick
        return (
          <g key={i} opacity={off ? 0.4 : 1}>
            <circle
              cx={x} cy={118} r={15}
              fill={here ? colour(2) : "none"} stroke={here ? colour(2) : colour("border")}
              strokeWidth={2} strokeDasharray={here ? undefined : "4 4"}
            />
            <path
              d={`M${x - 22} 190 v-28 a22 22 0 0 1 44 0 v28 z`}
              fill={here ? colour(2) : "none"} stroke={here ? colour(2) : colour("border")}
              strokeWidth={2} strokeDasharray={here ? undefined : "4 4"}
            />
            {!here && live && <text x={x} y={176} textAnchor="middle" fontSize={28} fill={colour("muted")}>+</text>}
            {off && <text x={x} y={92} textAnchor="middle" fontSize={20} fill={colour("text")}>Sick</text>}
          </g>
        )
      })}
      <rect x={188} y={190} width={296} height={60} rx={6} fill={colour("background")} stroke={colour("border")} strokeWidth={2} />
      <text x={336} y={228} textAnchor="middle" fontSize={22} fontWeight={600} fill={colour("text")}>{counterText}</text>

      <rect x={JAR.x} y={JAR.bottom - JAR.height} width={JAR.width} height={JAR.height} rx={6} fill={colour("background")} stroke={colour("border")} strokeWidth={2} />
      {ended ? (
        <g>
          <rect x={JAR.x + 4} y={JAR.bottom - tall(r.kept)} width={JAR.width - 8} height={tall(r.kept)} fill={colour(3)} />
          <rect x={JAR.x + 4} y={JAR.bottom - tall(r.kept + r.wasted)} width={JAR.width - 8} height={tall(r.wasted)} fill={colour("bad")} />
        </g>
      ) : (
        <g>
          <rect x={JAR.x + 4} y={JAR.bottom - tall(level)} width={JAR.width - 8} height={tall(level)} fill={colour(3)} />
          {live && before.stock > 0 && (
            <line
              x1={JAR.x + 4} x2={JAR.x + JAR.width - 4} y1={JAR.bottom - tall(before.stock)} y2={JAR.bottom - tall(before.stock)}
              stroke={colour("text")} strokeWidth={2} strokeDasharray="5 4"
            />
          )}
        </g>
      )}
      <text x={JAR.x + JAR.width / 2} y={252} textAnchor="middle" fontSize={20} fill={colour("text")}>
        {ended ? `${formatNumber(r.wasted, 0)} off` : cups(Math.round(level))}
      </text>

      {live && (
        <Handle
          x={priceX}
          y={RAIL.y}
          label="Price"
          bounds={{ minX: RAIL.x, maxX: RAIL.x + RAIL.width, minY: RAIL.y, maxY: RAIL.y }}
          onMove={(x) => {
            const raw = PRICE_MIN + ((x - RAIL.x) / RAIL.width) * (PRICE_MAX - PRICE_MIN)
            onChange({ ...plan, price: clamp(Math.round(raw / 10) * 10, PRICE_MIN, PRICE_MAX) })
          }}
        />
      )}
      {live && (
        <Handle
          x={JAR.x + JAR.width / 2}
          y={JAR.bottom - tall(total)}
          label="Stock level"
          colour={3}
          bounds={{ minX: JAR.x + JAR.width / 2, maxX: JAR.x + JAR.width / 2, minY: JAR.bottom - JAR.height, maxY: JAR.bottom - tall(before.stock) }}
          onMove={(_, y) => {
            const wanted = ((JAR.bottom - y) / JAR.height) * ROOM - before.stock
            onChange(fit({ ...plan, order: Math.round(wanted / 25) * 25 }, before))
          }}
        />
      )}

      {Array.from({ length: figures }, (_, i) => {
        const x = 20 + (i % 25) * 25
        const y = 302 + Math.floor(i / 25) * 32
        const waiting = !live && i >= progress * figures
        const kind = waiting ? "waiting" : i < servedEnd ? "served" : i < queueEnd ? "stock" : "queue"
        const ink = colour(kind === "waiting" ? "border" : kind === "served" ? "good" : kind === "stock" ? "bad" : "warn")
        const fill = kind === "served" || kind === "waiting" ? ink : "none"
        return (
          <g key={i} transform={`translate(${x} ${y})`} opacity={live ? 0.7 : 1}>
            <circle cy={-9} r={5} fill={fill} stroke={ink} strokeWidth={2} />
            <path d="M-7 10 v-4 a7 7 0 0 1 14 0 v4 z" fill={fill} stroke={ink} strokeWidth={2} />
            {kind === "stock" && <line x1={-9} y1={10} x2={9} y2={-14} stroke={ink} strokeWidth={2} />}
          </g>
        )
      })}
    </Stage>
  )
}

// ------------------------------------------------------------ Side panels

function PlanSide(props: { preview: Result }) {
  const { preview: r } = props
  const { plan, week, before } = r
  const fixed = fixedCosts(before, plan, week)
  const needed = breakEven(plan.price, fixed, week.unit)
  const maxCups = 1400
  const maxMoney = 7000
  const salesEnd = Math.min(maxCups, (maxMoney * 100) / plan.price)
  const showPoint = needed <= maxCups && (needed * plan.price) / 100 <= maxMoney
  const sales: [number, number][] = [[0, 0], [salesEnd, (salesEnd * plan.price) / 100]]
  const costs: [number, number][] = [[0, fixed], [maxCups, fixed + (maxCups * week.unit) / 100]]
  const point: [number, number][] = [[needed, (needed * plan.price) / 100]]
  return (
    <Stack>
      <Card title={`Week ${week.n} of ${WEEKS}: ${week.event.title.toLowerCase()}`}>
        <Stack gap="sm">
          <Text>{week.event.text}</Text>
          <Text muted size="sm">
            Ingredients {pounds(week.unit)} a cup. Rent and bills {money(week.rent)}. Each barista {money(WAGE)} a week, plus {money(TRAINING)} training for a new one.
          </Text>
        </Stack>
      </Card>
      <Card title="Break-even this week">
        <Stack gap="sm">
          <Text>
            At {pounds(plan.price)} you need to sell {cups(needed)} to cover your costs. On this forecast you would sell about {formatNumber(r.served, 0)}.
          </Text>
          <Chart
            height={220}
            series={[
              { label: "Sales", points: sales, colour: "brand" },
              { label: "Total costs", points: costs, colour: "bad" },
              ...(showPoint ? [{ label: "Break-even", points: point, type: "points" as const, colour: "neutral" as const }] : []),
            ]}
            x={{ label: "Cups sold", min: 0, max: maxCups }}
            y={{ label: "£", min: 0, max: maxMoney }}
            lines={r.served <= maxCups ? [{ x: r.served, label: "Likely sales", colour: "good" }] : []}
          />
          <Text muted size="sm">Costs here leave out any stock you throw away.</Text>
        </Stack>
      </Card>
    </Stack>
  )
}

function ReviewSide(props: { result: Result }) {
  const { result: r } = props
  const verdict = explain(r)
  const forecast = demandAt(r.plan.price, r.week.event, r.before.mouth)
  const curve = useMemo(() => profitByPrice(r), [r])
  const rows = [
    { item: "Sales", amount: money(r.revenue) },
    { item: "Ingredients used", amount: money(-r.used) },
    { item: "Stock thrown away", amount: money(-r.wasteCost) },
    { item: "Wages", amount: money(-r.wages) },
    { item: "Rent and bills", amount: money(-r.week.rent) },
    { item: "Training", amount: money(-r.training) },
    { item: r.profit >= 0 ? "Profit" : "Loss", amount: money(r.profit) },
  ]
  return (
    <Stack>
      <Feedback tone={verdict.tone} title={`Week ${r.week.n}: ${verdict.title}`}>{verdict.text}</Feedback>
      <Text muted size="sm">
        The forecast was {formatNumber(forecast, 0)} customers and {formatNumber(r.demand, 0)} came. Word of mouth went from {Math.round(r.before.mouth * 100)}% to {Math.round(r.after.mouth * 100)}%.
      </Text>
      <Table
        columns={[{ key: "item", label: "This week" }, { key: "amount", label: "Amount", align: "right" }]}
        rows={rows}
        highlight={(i) => (i === rows.length - 1 ? (r.profit > 0 ? "good" : "bad") : undefined)}
      />
      <Card title="The same week at other prices" note="With the same baristas and stock">
        <Chart
          height={200}
          series={[{ label: "Profit", points: curve, colour: "brand" }]}
          x={{ label: "Price (£)", min: 2, max: 6.5 }}
          y={{ label: "Profit (£)" }}
          lines={[{ x: r.plan.price / 100, label: "Your price", colour: "neutral" }, { y: 0, label: "Break-even", colour: "bad" }]}
        />
      </Card>
      <Row>
        <Button
          variant="quiet"
          size="sm"
          onClick={() =>
            askBlitz(
              `I am running a made-up coffee shop. In a week described as "${r.week.event.title}" I charged ${pounds(r.plan.price)}, had ${staffWords(r.plan.staff)} and stock for ${r.before.stock + r.plan.order} cups. ${r.demand} customers came, I served ${r.served} and my profit was ${money(r.profit)}. What does this show about price, capacity and break-even, and what should I have weighed up?`,
            )
          }
        >
          Ask about this week
        </Button>
      </Row>
    </Stack>
  )
}

// ------------------------------------------------------------ The lab

type Game = { seed: number; plans: Plan[]; draft: Plan; review: boolean }
const NEW_GAME: Game = { seed: 1, plans: [], draft: FIRST_PLAN, review: false }

export default function Lab() {
  const [game, setGame] = useSaved<Game>("coffee-game-1", NEW_GAME)
  const [tab, setTab] = useSaved<string>("coffee-tab-1", "goals")
  const [progress, setProgress] = useState(1)
  const { record } = useAttempts()
  const running = progress < 1
  useTicker((seconds) => setProgress((p) => Math.min(1, p + seconds / 2.8)), running)

  const weeks = useMemo(() => schedule(game.seed), [game.seed])
  const results = useMemo(() => play(game.seed, game.plans), [game.seed, game.plans])
  const review = game.review && results.length > 0
  const finished = isFinished(results)
  const careful = useMemo(() => (finished ? totalProfit(carefulManager(game.seed)) : 0), [finished, game.seed])

  const index = Math.min(WEEKS - 1, review ? results.length - 1 : results.length)
  const before = index === 0 ? START : results[index - 1].after
  const week = weeks[index]
  const plan = review ? results[index].plan : fit(game.draft, before)
  const preview = runWeek(before, plan, week, demandAt(plan.price, week.event, before.mouth))
  const shown = review ? results[index] : preview

  // Figures and goals wait until the week has played out.
  const settled = running ? results.slice(0, -1) : results
  const shop = settled.length > 0 ? settled[settled.length - 1].after : START
  const total = totalProfit(settled)
  const good = weeksInProfit(settled)
  const met = GOALS.filter((goal) => goal.met(settled)).length

  const change = (next: Plan) => {
    if (!review) setGame((g) => ({ ...g, draft: next }))
  }
  const openShop = () => {
    if (review || running || finished) return
    const plans = [...game.plans, plan]
    const after = play(game.seed, plans)
    setGame({ ...game, plans, draft: plan, review: true })
    setProgress(0)
    if (isFinished(after)) {
      record({ score: weeksInProfit(after), outOf: WEEKS, label: `${money(totalProfit(after))} total profit` })
    }
  }
  const restart = (seed: number) => {
    setProgress(1)
    setGame({ ...NEW_GAME, seed })
  }

  const low = Math.round(preview.demand * 0.9)
  const high = Math.round(preview.demand * 1.1)

  return (
    <Stack>
      <Stats
        items={[
          { label: "Cash", value: money(shop.cash), note: "Below £0 closes the shop", tone: shop.cash < 500 ? "bad" : "neutral" },
          { label: "Total profit", value: money(total), tone: total > 0 ? "good" : total < 0 ? "bad" : "neutral" },
          { label: "Weeks in profit", value: `${good} of ${settled.length}`, note: "Aim for 10 of 12" },
          { label: "Word of mouth", value: `${Math.round(shop.mouth * 100)}%`, note: "Raises or cuts demand" },
        ]}
      />

      <Split
        main={
          <Stack>
            {!review && <Text>Set the price, baristas and stock in the drawing or with the sliders, then open the shop.</Text>}
            <Scene outcome={shown} live={!review} progress={progress} onChange={change} />
            <Row gap="sm">
              <Badge tone="good">{review ? "Served" : "Would be served"} {formatNumber(running ? shown.served * progress : shown.served, 0)}</Badge>
              {!running && <Badge tone="warn">Queue too long {formatNumber(shown.lostQueue, 0)}</Badge>}
              {!running && <Badge tone="bad">Sold out {formatNumber(shown.lostStock, 0)}</Badge>}
            </Row>
            <Text muted size="sm">
              {review
                ? `Each figure is ${PER_FIGURE} customers.`
                : `Each figure is ${PER_FIGURE} customers. The forecast at this price is ${formatNumber(low, 0)} to ${formatNumber(high, 0)} customers.`}
            </Text>
            {!review && (
              <Columns min={200}>
                <Slider label="Price" value={plan.price} min={PRICE_MIN} max={PRICE_MAX} step={10} format={pounds} onChange={(price) => change({ ...plan, price })} />
                <Slider
                  label="Baristas" value={plan.staff} min={1} max={MAX_STAFF} step={1}
                  format={(n) => `${n} (${money(n * WAGE)})`}
                  onChange={(staff) => change({ ...plan, staff })}
                />
                <Slider
                  label="Stock to order" value={plan.order} min={0} max={roomFor(before)} step={25}
                  format={(n) => `${cups(n)} (${money((n * week.unit) / 100)})`}
                  onChange={(order) => change({ ...plan, order })}
                />
              </Columns>
            )}
            {!review && before.stock > 0 && (
              <Text muted size="sm">You already have {cups(before.stock)} of stock from last week, shown by the dashed line.</Text>
            )}
            {!review && (
              <Row>
                <Button variant="primary" onClick={openShop}>Open for week {week.n}</Button>
              </Row>
            )}
            {review && !finished && (
              <Row>
                <Button variant="primary" disabled={running} onClick={() => setGame((g) => ({ ...g, review: false }))}>
                  Plan week {Math.min(WEEKS, results.length + 1)}
                </Button>
              </Row>
            )}
            {!review && (
              <Hint label="How to choose">
                Start with the price and see how many customers it brings. Then check that your baristas can serve them, and order enough stock for a slightly busy week. Half of any leftover stock goes off.
              </Hint>
            )}
          </Stack>
        }
        side={
          !review ? (
            <PlanSide preview={preview} />
          ) : running ? (
            <Card title={`Week ${week.n} is under way`}>
              <Text>{week.event.text}</Text>
            </Card>
          ) : (
            <ReviewSide result={results[index]} />
          )
        }
      />

      {finished && !running && (
        <Results
          score={weeksInProfit(results)}
          outOf={WEEKS}
          items={GOALS.map((goal) => ({ label: goal.label, right: goal.met(results) }))}
          onRetry={() => restart(game.seed + 7)}
        >
          <Stack gap="sm">
            <Text>
              {isClosed(results)
                ? `The shop ran out of cash in week ${results.length} and had to close. Profit over time matters, but a business also needs enough cash to pay this week's bills.`
                : `You finished with ${money(results[results.length - 1].after.cash)} in cash and ${total >= 0 ? "a total profit" : "a total loss"} of ${money(Math.abs(total))}.`}
            </Text>
            <Text>A manager who chose the most profitable plan on each week's forecast would have made {money(careful)} over these weeks.</Text>
            <Text muted>Try again gives you the events in a new order. You can also replay the same 12 weeks and change your decisions.</Text>
            <Row>
              <Button onClick={() => restart(game.seed)}>Replay the same 12 weeks</Button>
            </Row>
          </Stack>
        </Results>
      )}

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          {
            id: "goals",
            label: `Goals (${met} of ${GOALS.length})`,
            content: (
              <Stack gap="sm">
                {GOALS.map((goal) => {
                  const done = goal.met(settled)
                  return (
                    <Row key={goal.id} gap="sm">
                      <Badge tone={done ? "good" : "neutral"}>{done ? "Met" : "Not yet"}</Badge>
                      <Text>{goal.label}</Text>
                    </Row>
                  )
                })}
              </Stack>
            ),
          },
          {
            id: "weeks",
            label: "Every week",
            content:
              settled.length === 0 ? (
                <Text muted>Your weekly results appear here after you open the shop.</Text>
              ) : (
                <Stack>
                  <Chart
                    height={220}
                    series={[
                      { label: "Weekly profit", type: "bars", colour: "brand", points: settled.map((r) => [r.week.n, Math.round(r.profit)] as [number, number]) },
                      { label: "Total profit", type: "line", colour: 2, points: settled.map((r, i) => [r.week.n, Math.round(totalProfit(settled.slice(0, i + 1)))] as [number, number]) },
                    ]}
                    x={{ label: "Week", min: 0, max: WEEKS + 1 }}
                    y={{ label: "£" }}
                  />
                  <Table
                    columns={[
                      { key: "week", label: "Week" },
                      { key: "price", label: "Price", align: "right" },
                      { key: "staff", label: "Baristas", align: "right" },
                      { key: "sold", label: "Sold", align: "right" },
                      { key: "lost", label: "Turned away", align: "right" },
                      { key: "waste", label: "Thrown away", align: "right" },
                      { key: "profit", label: "Profit", align: "right" },
                    ]}
                    rows={settled.map((r) => ({
                      week: `${r.week.n}. ${r.week.event.title}`,
                      price: pounds(r.plan.price),
                      staff: r.plan.staff,
                      sold: formatNumber(r.served, 0),
                      lost: formatNumber(r.lostQueue + r.lostStock, 0),
                      waste: formatNumber(r.wasted, 0),
                      profit: money(r.profit),
                    }))}
                    highlight={(i) => (settled[i] && settled[i].profit <= 0 ? "bad" : undefined)}
                  />
                  {!finished && !running && (
                    <Row>
                      <Button variant="quiet" size="sm" onClick={() => restart(game.seed)}>Start again from week 1</Button>
                    </Row>
                  )}
                </Stack>
              ),
          },
        ]}
      />
      <Text muted size="sm">The shop and its figures are made up for practice.</Text>
    </Stack>
  )
}

// ------------------------------------------------------------ Checks

const near = (a: number, b: number) => Math.abs(a - b) < 0.01
const testWeek = (event: ShopEvent): Week => ({ n: 1, event, unit: BASE_UNIT, rent: BASE_RENT, noise: 1 })
const eventById = (id: string): ShopEvent => [ORDINARY, ...EASY, ...HARD].find((e) => e.id === id) ?? ORDINARY

export const checks: Check[] = [
  {
    name: "Demand falls by 30 customers for each 10p in an ordinary week",
    run: () => {
      const a = demandAt(340, ORDINARY, 1)
      const b = demandAt(440, ORDINARY, 1)
      return (a === 980 && b === 680) || `expected 980 and 680, got ${a} and ${b}`
    },
  },
  {
    name: "The opening plan only just breaks even",
    run: () => {
      const r = runWeek(START, FIRST_PLAN, testWeek(ORDINARY), 980)
      return (r.served === 700 && r.lostQueue === 280 && r.lostStock === 0 && near(r.profit, 10) && near(r.after.cash, 2010)) ||
        `expected 700 served, 280 lost, £10 profit, £2010 cash; got ${r.served}, ${r.lostQueue}, ${r.profit}, ${r.after.cash}`
    },
  },
  {
    name: "Half of leftover stock is thrown away and charged to profit",
    run: () => {
      const r = runWeek(START, { price: 440, staff: 2, order: 800 }, testWeek(ORDINARY), 680)
      return (r.wasted === 60 && r.kept === 60 && near(r.profit, 590) && near(r.after.cash, 2542)) ||
        `expected 60 wasted, 60 kept, £590, £2542; got ${r.wasted}, ${r.kept}, ${r.profit}, ${r.after.cash}`
    },
  },
  {
    name: "Selling out is told apart from a long queue",
    run: () => {
      const r = runWeek(START, { price: 440, staff: 2, order: 500 }, testWeek(ORDINARY), 680)
      return (r.served === 500 && r.lostStock === 180 && r.lostQueue === 0) || `expected 500, 180, 0; got ${r.served}, ${r.lostStock}, ${r.lostQueue}`
    },
  },
  {
    name: "Break-even point is worked out from contribution",
    run: () => {
      const got = breakEven(340, 1810, 80)
      return got === 697 || `expected 697, got ${got}`
    },
  },
  {
    name: "Hiring costs training once and sickness cuts capacity but not wages",
    run: () => {
      const r = runWeek(START, { price: 440, staff: 3, order: 700 }, testWeek(eventById("sick")), 680)
      return (r.training === 150 && r.capacity === 700 && r.wages === 1365) || `expected 150, 700, 1365; got ${r.training}, ${r.capacity}, ${r.wages}`
    },
  },
  {
    name: "A price cut pays when the rival makes demand elastic, but not in an ordinary week",
    run: () => {
      const profit = (event: ShopEvent, price: number) =>
        runWeek(START, { price, staff: 2, order: 700 }, testWeek(event), demandAt(price, event, 1)).profit
      const rival = eventById("rival")
      if (profit(rival, 380) <= profit(rival, 440)) return `rival week: expected £3.80 to beat £4.40, got ${profit(rival, 380)} and ${profit(rival, 440)}`
      return profit(ORDINARY, 440) > profit(ORDINARY, 380) || `ordinary week: expected £4.40 to beat £3.80, got ${profit(ORDINARY, 440)} and ${profit(ORDINARY, 380)}`
    },
  },
  {
    name: "Every run has 12 different weeks and ends with the higher costs",
    run: () => {
      for (let seed = 1; seed <= 20; seed++) {
        const weeks = schedule(seed)
        const ids = weeks.map((w) => w.event.id)
        const last = weeks[weeks.length - 1]
        if (weeks.length !== WEEKS || ids.some((id, i) => ids.indexOf(id) !== i)) return `seed ${seed}: got ${ids.join(", ")}`
        if (last.unit !== 100 || last.rent !== 980) return `seed ${seed}: expected 100p and £980, got ${last.unit} and ${last.rent}`
        if (weeks.some((w) => w.noise < 0.9 || w.noise > 1.1)) return `seed ${seed}: demand varies by more than 10%`
      }
      return true
    },
  },
  {
    name: "Total profit equals the change in cash plus stock in hand",
    run: () => {
      const results = play(3, Array.from({ length: WEEKS }, () => ({ price: 440, staff: 2, order: 500 })))
      const end = results[results.length - 1].after
      const other = end.cash - START.cash + end.stockValue
      return near(totalProfit(results), other) || `expected ${totalProfit(results)}, got ${other}`
    },
  },
  {
    name: "Extreme plans give possible numbers",
    run: () => {
      for (const event of [ORDINARY, ...EASY, ...HARD]) {
        for (const price of [PRICE_MIN, PRICE_MAX]) {
          for (const staff of [1, MAX_STAFF]) {
            for (const order of [0, ROOM]) {
              const demand = demandAt(price, event, 1.2)
              const r = runWeek(START, { price, staff, order }, testWeek(event), demand)
              const all = [r.profit, r.after.cash, r.after.mouth, r.after.stockValue]
              if (all.some((n) => !Number.isFinite(n))) return `${event.id}: a figure is not a number`
              if (r.served + r.lostQueue + r.lostStock !== demand) return `${event.id}: customers do not add up to ${demand}`
              if (r.served < 0 || r.kept < 0 || r.served > r.capacity) return `${event.id}: impossible sales of ${r.served}`
            }
          }
        }
      }
      return true
    },
  },
  {
    name: "Overspending closes the shop",
    run: () => {
      const results = play(1, [{ price: 650, staff: 5, order: 2000 }])
      return (isClosed(results) && isFinished(results)) || `expected the shop to close, got cash of ${results[0].after.cash}`
    },
  },
  {
    name: "Good decisions keep the shop in profit whatever the order of events",
    run: () => {
      for (let seed = 1; seed <= 15; seed++) {
        const results = carefulManager(seed)
        if (results.length !== WEEKS || isClosed(results)) return `seed ${seed}: the shop closed in week ${results.length}`
        if (totalProfit(results) <= 0) return `seed ${seed}: expected a profit, got ${totalProfit(results)}`
      }
      return true
    },
  },
  {
    name: "Goals start unmet, and a weak week does not meet them",
    run: () => {
      const early = GOALS.filter((g) => g.met([]))
      if (early.length > 0) return `met with no weeks played: ${early.map((g) => g.id).join(", ")}`
      const weak = [runWeek(START, FIRST_PLAN, testWeek(ORDINARY), 980)]
      const wrong = GOALS.filter((g) => g.met(weak))
      if (wrong.length > 0) return `met by the opening plan: ${wrong.map((g) => g.id).join(", ")}`
      const strong = [runWeek(START, { price: 440, staff: 2, order: 700 }, testWeek(ORDINARY), 680)]
      const reached = GOALS.filter((g) => g.met(strong)).map((g) => g.id).join(", ")
      return reached === "first, match" || `expected first, match; got ${reached}`
    },
  },
]