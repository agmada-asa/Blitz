import { useState } from "react"
import {
  Stack, Row, Split, Card, Text, Badge, Button, Slider, Select, Segmented, Tabs, Stage, Feedback, Hint,
  ProgressBar, Stats, BarChart, Goals, useSaved, useAttempts, playNote, askBlitz, colour, random,
  type Check, type Tone,
} from "blitz"

type Style = "up" | "down" | "together" | "broken"
type Item = { id: string; name: string; notes: number[]; feel: string; up?: string; down?: string }

const INTERVALS: Item[] = [
  { id: "m2", name: "Minor 2nd", notes: [0, 1], feel: "a harsh clash, as close as two keys get", up: "the Jaws theme", down: "the first two notes of Für Elise" },
  { id: "M2", name: "Major 2nd", notes: [0, 2], feel: "a milder clash, one whole step", up: "the start of Frère Jacques", down: "the start of Mary Had a Little Lamb" },
  { id: "m3", name: "Minor 3rd", notes: [0, 3], feel: "soft and leaning sad", up: "the start of Greensleeves", down: "“Hey Jude”, the first two words" },
  { id: "M3", name: "Major 3rd", notes: [0, 4], feel: "warm and bright", up: "the start of When the Saints Go Marching In", down: "the start of Swing Low, Sweet Chariot" },
  { id: "P4", name: "Perfect 4th", notes: [0, 5], feel: "open but slightly unsettled", up: "the start of the Bridal Chorus (Here Comes the Bride)", down: "the first two notes of Eine kleine Nachtmusik" },
  { id: "TT", name: "Tritone", notes: [0, 6], feel: "restless and uneasy, exactly half an octave", up: "“Maria” from West Side Story" },
  { id: "P5", name: "Perfect 5th", notes: [0, 7], feel: "hollow, open and stable", up: "the first leap in Twinkle, Twinkle, Little Star", down: "the Flintstones theme" },
  { id: "m6", name: "Minor 6th", notes: [0, 8], feel: "wide and wistful", down: "the theme from Love Story" },
  { id: "M6", name: "Major 6th", notes: [0, 9], feel: "wide, sweet and warm", up: "the start of My Bonnie" },
  { id: "m7", name: "Minor 7th", notes: [0, 10], feel: "tense but mellow, a whole step short of an octave", up: "“Somewhere” from West Side Story" },
  { id: "M7", name: "Major 7th", notes: [0, 11], feel: "biting, a semitone short of an octave" },
  { id: "P8", name: "Octave", notes: [0, 12], feel: "the two notes blend as if they were one", up: "the first leap in Over the Rainbow" },
]
const TRIADS: Item[] = [
  { id: "maj", name: "Major chord", notes: [0, 4, 7], feel: "bright and settled" },
  { id: "min", name: "Minor chord", notes: [0, 3, 7], feel: "darker but still settled" },
  { id: "dim", name: "Diminished chord", notes: [0, 3, 6], feel: "tense and squeezed: two minor 3rds" },
  { id: "aug", name: "Augmented chord", notes: [0, 4, 8], feel: "stretched and floating: two major 3rds" },
]
const SEVENTHS: Item[] = [
  { id: "maj7", name: "Major 7th chord", notes: [0, 4, 7, 11], feel: "lush and dreamy: major chord plus a major 7th" },
  { id: "dom7", name: "Dominant 7th chord", notes: [0, 4, 7, 10], feel: "bluesy, pulls onwards: major chord plus a minor 7th" },
  { id: "min7", name: "Minor 7th chord", notes: [0, 3, 7, 10], feel: "mellow: minor chord plus a minor 7th" },
  { id: "hdim", name: "Half-diminished chord", notes: [0, 3, 6, 10], feel: "shadowy: diminished chord plus a minor 7th" },
  { id: "dim7", name: "Diminished 7th chord", notes: [0, 3, 6, 9], feel: "very tense: minor 3rds stacked evenly" },
]
const INVERSIONS: Item[] = [
  { id: "maj1", name: "Major, 1st inversion", notes: [0, 3, 8], feel: "bright, with the chord's 3rd in the bass; the wider gap is on top" },
  { id: "maj2", name: "Major, 2nd inversion", notes: [0, 5, 9], feel: "bright, with the 5th in the bass; a 4th at the bottom" },
  { id: "min1", name: "Minor, 1st inversion", notes: [0, 4, 9], feel: "darker chord, 3rd in the bass; a major 3rd at the bottom" },
  { id: "min2", name: "Minor, 2nd inversion", notes: [0, 5, 8], feel: "darker chord, 5th in the bass; a 4th at the bottom" },
]
const ITEMS = [...INTERVALS, ...TRIADS, ...SEVENTHS, ...INVERSIONS]
const item = (id: string) => ITEMS.find((i) => i.id === id) as Item
const isInterval = (i: Item) => i.notes.length === 2

type Level = { name: string; ids: string[]; styles: Style[]; chordStyle: Style; roots: number[] }
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
const ALL_INT = INTERVALS.map((i) => i.id)
const LEVELS: Level[] = [
  { name: "3rd, 5th and octave", ids: ["M3", "P5", "P8"], styles: ["up"], chordStyle: "broken", roots: [60] },
  { name: "Add steps and 4ths", ids: ["M2", "M3", "P4", "P5", "P8"], styles: ["up"], chordStyle: "broken", roots: [60, 62, 65] },
  { name: "Major or minor", ids: ["maj", "min"], styles: ["up"], chordStyle: "broken", roots: [60, 62, 64, 65, 67] },
  { name: "All rising intervals", ids: ALL_INT, styles: ["up"], chordStyle: "broken", roots: range(60, 69) },
  { name: "Falling intervals", ids: ALL_INT, styles: ["down"], chordStyle: "broken", roots: range(60, 71) },
  { name: "Four triads at once", ids: ["maj", "min", "dim", "aug"], styles: ["together"], chordStyle: "together", roots: range(60, 69) },
  { name: "Two notes at once", ids: ALL_INT, styles: ["together"], chordStyle: "together", roots: range(60, 71) },
  { name: "Seventh chords", ids: SEVENTHS.map((i) => i.id), styles: ["up"], chordStyle: "broken", roots: range(60, 71) },
  { name: "Inversions", ids: ["maj", "maj1", "maj2", "min", "min1", "min2"], styles: ["together"], chordStyle: "together", roots: range(60, 71) },
  { name: "Everything", ids: [...ALL_INT, ...TRIADS.map((i) => i.id), ...SEVENTHS.map((i) => i.id)], styles: ["up", "down", "together"], chordStyle: "together", roots: range(60, 71) },
]
const NEED = 8
const WINDOW = 10

type Q = { id: string; style: Style; root: number }
type State = {
  level: number; unlocked: number; passed: number[]; recent: Record<string, boolean[]>
  q: Q; picked: number[]; checked: boolean; helped: boolean; justPassed: boolean
  streak: number; best: number
  stats: Record<string, { n: number; ok: number }>
  mixups: Record<string, number>
}
const START: State = {
  level: 0, unlocked: 0, passed: [], recent: {}, q: { id: "P5", style: "up", root: 60 },
  picked: [], checked: false, helped: false, justPassed: false, streak: 0, best: 0, stats: {}, mixups: {},
}

// Offsets are semitones from the first note; negative for a falling interval.
function targetOffsets(i: Item, style: Style): number[] {
  return style === "down" ? [-i.notes[1]] : i.notes.slice(1)
}
function sameSet(a: number[], b: number[]) {
  return a.length === b.length && a.every((x) => b.includes(x))
}
function identify(offsets: number[], style: Style, pool: Item[] = ITEMS): Item | undefined {
  return pool.find((i) => (style !== "down" || isInterval(i)) && sameSet(targetOffsets(i, style), offsets))
}
function makeQuestion(level: number, stats: State["stats"], prev: Q | null, rnd: () => number): Q {
  const L = LEVELS[level]
  const style0 = L.styles[Math.floor(rnd() * L.styles.length) % L.styles.length]
  const pool = L.ids.map(item).filter((i) => style0 === "together" || isInterval(i) || L.styles.length === 1)
  // Sounds you miss come up more often.
  const weights = pool.map((i) => {
    const s = stats[`${i.id}:${isInterval(i) ? style0 : L.chordStyle}`]
    return s ? 1 + 4 * (1 - s.ok / s.n) : 2.5
  })
  let r = rnd() * weights.reduce((a, b) => a + b, 0)
  let k = 0
  while (k < pool.length - 1 && r >= weights[k]) r -= weights[k++]
  const chosen = pool[k]
  let at = Math.floor(rnd() * L.roots.length) % L.roots.length
  if (prev && prev.id === chosen.id && prev.root === L.roots[at]) at = (at + 1) % L.roots.length
  return { id: chosen.id, style: isInterval(chosen) ? style0 : L.chordStyle, root: L.roots[at] }
}
const isRight = (q: Q, picked: number[]) => sameSet(targetOffsets(item(q.id), q.style), picked)
const rightCount = (list: boolean[] | undefined) => (list ?? []).filter(Boolean).length

function checkAnswer(s: State): State {
  if (s.checked || s.picked.length === 0) return s
  const right = isRight(s.q, s.picked)
  const clean = right && !s.helped
  const recent = [...(s.recent[s.level] ?? []), clean].slice(-WINDOW)
  const justPassed = !s.passed.includes(s.level) && rightCount(recent) >= NEED
  const key = `${s.q.id}:${s.q.style}`
  const old = s.stats[key] ?? { n: 0, ok: 0 }
  const answer = identify(s.picked, s.q.style)
  const mix = `${s.q.id}>${answer?.id}:${s.q.style}`
  return {
    ...s,
    checked: true,
    justPassed,
    passed: justPassed ? [...s.passed, s.level] : s.passed,
    unlocked: justPassed ? Math.max(s.unlocked, Math.min(s.level + 1, LEVELS.length - 1)) : s.unlocked,
    recent: { ...s.recent, [s.level]: recent },
    streak: clean ? s.streak + 1 : 0,
    best: Math.max(s.best, clean ? s.streak + 1 : 0),
    stats: { ...s.stats, [key]: { n: old.n + 1, ok: old.ok + (right ? 1 : 0) } },
    mixups: !right && answer ? { ...s.mixups, [mix]: (s.mixups[mix] ?? 0) + 1 } : s.mixups,
  }
}
function goLevel(s: State, level: number, rnd: () => number): State {
  return { ...s, level, q: makeQuestion(level, s.stats, s.q, rnd), picked: [], checked: false, helped: false, justPassed: false }
}
const nextSound = (s: State, rnd: () => number) =>
  goLevel(s, s.justPassed ? Math.min(s.level + 1, LEVELS.length - 1) : s.level, rnd)

function togglePick(picked: number[], offset: number, multi: boolean): number[] {
  if (offset === 0) return picked
  if (picked.includes(offset)) return picked.filter((x) => x !== offset)
  return multi ? [...picked, offset].slice(-3) : [offset]
}

// ---- sound
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12)
function soundEvents(midis: number[], style: Style | "apart") {
  if (style === "together") return midis.map((m) => ({ midi: m, after: 0, seconds: 1.8 }))
  const sorted = [...midis].sort((a, b) => (style === "down" ? b - a : a - b))
  const gap = style === "broken" ? 0.45 : 0.75
  const single = sorted.map((m, i) => ({ midi: m, after: i * gap, seconds: gap }))
  if (style !== "broken") return single
  return [...single, ...sorted.map((m) => ({ midi: m, after: sorted.length * gap + 0.25, seconds: 1.5 }))]
}
function play(midis: number[], style: Style | "apart", delay = 0) {
  soundEvents(midis, style).forEach((e) =>
    playNote(hz(e.midi), { seconds: e.seconds, after: delay + e.after, wave: "triangle", volume: midis.length > 2 ? 0.2 : 0.3 }))
}
const midisFor = (root: number, offsets: number[]) => [root, ...offsets.map((o) => root + o)]

// ---- keyboard
const NAMES = ["C", "C♯/D♭", "D", "D♯/E♭", "E", "F", "F♯/G♭", "G", "G♯/A♭", "A", "A♯/B♭", "B"]
const noteName = (m: number) => `${NAMES[m % 12]} (octave ${Math.floor(m / 12) - 1})`
type Key = { midi: number; black: boolean; x: number; w: number; h: number }
function keysFrom(low: number): Key[] {
  let whites = 0
  return range(low, low + 24).map((midi) => {
    if ([1, 3, 6, 8, 10].includes(midi % 12)) return { midi, black: true, x: whites * 24 - 8, w: 16, h: 94 }
    return { midi, black: false, x: 24 * whites++, w: 24, h: 150 }
  })
}
function keyAt(keys: Key[], x: number, y: number): number | null {
  const hit = (k: Key) => x >= k.x && x < k.x + k.w && y >= 0 && y <= k.h
  const k = keys.find((k) => k.black && hit(k)) ?? keys.find((k) => !k.black && hit(k))
  return k ? k.midi : null
}
type Mark = { tone: Tone; sign: string }
function Keyboard({ low, marks, onKey }: { low: number; marks: Record<number, Mark>; onKey: (m: number) => void }) {
  const keys = keysFrom(low)
  const ordered = [...keys.filter((k) => !k.black), ...keys.filter((k) => k.black)]
  return (
    <Stage width={360} height={152} label="Piano keyboard, two octaves" onPoint={(p, kind) => {
      if (kind !== "down") return
      const m = keyAt(keys, p.x, p.y)
      if (m !== null) onKey(m)
    }}>
      {ordered.map((k) => {
        const mark = marks[k.midi]
        const cy = k.black ? 74 : 118
        return (
          <g key={k.midi}>
            <rect x={k.x} y={0} width={k.w} height={k.h} rx={2} stroke="#55555f" strokeWidth={1}
              fill={mark ? colour(mark.tone) : k.black ? "#23232a" : "#f7f7f2"} />
            {mark && <circle cx={k.x + k.w / 2} cy={cy} r={8} fill={colour("surface")} stroke="#23232a" />}
            {mark && <text x={k.x + k.w / 2} y={cy + 4} textAnchor="middle" fontSize={12} fontWeight={700} fill={colour("text")}>{mark.sign}</text>}
            {!k.black && k.midi % 12 === 0 && <text x={k.x + 12} y={143} textAnchor="middle" fontSize={12} fill="#44444c">{`C${k.midi / 12 - 1}`}</text>}
          </g>
        )
      })}
    </Stage>
  )
}

// ---- words
const gaps = (i: Item) => i.notes.slice(1).map((n, k) => n - i.notes[k]).join(" then ")
const describe = (i: Item) =>
  isInterval(i) ? `${i.name}: ${i.notes[1]} semitone${i.notes[1] > 1 ? "s" : ""}` : `${i.name}: ${gaps(i)} semitones, bottom note up`
function explain(q: Q, picked: number[]): string {
  const want = item(q.id)
  const got = identify(picked, q.style)
  if (isRight(q, picked)) return `${describe(want)}. It sounds ${isInterval(want) && q.style !== "together" ? `${want.notes[1]} keys away (black and white both count)` : want.feel}.`
  if (q.style === "down" && picked.some((p) => p > 0)) return `${describe(want)}. The sound fell, so the second note is below the first.`
  if (!got) return `${describe(want)}. The notes you chose (ticks are right) do not make one of the named sounds.`
  if (isInterval(want) && isInterval(got)) {
    const d = got.notes[1] - want.notes[1]
    return `It was a ${describe(want)}. You chose a ${got.name.toLowerCase()}, ${Math.abs(d)} semitone${Math.abs(d) > 1 ? "s" : ""} too ${d > 0 ? "wide" : "narrow"}.`
  }
  return `${describe(want)} (${want.feel}). You chose ${describe(got)} (${got.feel}).`
}
function hintFor(i: Item, style: Style) {
  const tune = style === "up" && isInterval(i) ? i.up : style === "down" ? i.down : undefined
  return tune ? `${i.name}: ${tune}` : `${i.name}: ${i.feel}`
}

function Trainer() {
  const [s, setS] = useSaved<State>("ear-v1", START)
  const { record } = useAttempts()
  const level = LEVELS[s.level]
  const q = s.q
  const want = item(q.id)
  const target = targetOffsets(want, q.style)
  const pool = level.ids.map(item).filter((i) => q.style === "together" || q.style === "broken" || isInterval(i))
  const multi = level.ids.some((id) => !isInterval(item(id))) && (q.style === "together" || q.style === "broken")
  const right = s.checked && isRight(q, s.picked)
  const got = identify(s.picked, q.style)
  const recent = s.recent[s.level] ?? []
  const struggling = s.level > 0 && !s.passed.includes(s.level) && recent.length >= 6 && rightCount(recent.slice(-6)) <= 2

  const marks: Record<number, Mark> = {}
  s.picked.forEach((o) => {
    marks[q.root + o] = !s.checked ? { tone: "warn", sign: "•" } : target.includes(o) ? { tone: "good", sign: "✓" } : { tone: "bad", sign: "✗" }
  })
  if (s.checked) target.filter((o) => !s.picked.includes(o)).forEach((o) => (marks[q.root + o] = { tone: "good", sign: "+" }))
  marks[q.root] = { tone: "brand", sign: "1" }

  const check = () => {
    const next = checkAnswer(s)
    setS(next)
    if (next.justPassed) record({ score: rightCount(next.recent[next.level]), outOf: next.recent[next.level].length, label: LEVELS[next.level].name })
  }
  const next = () => {
    const n = nextSound(s, Math.random)
    setS(n)
    play(midisFor(n.q.root, targetOffsets(item(n.q.id), n.q.style)), n.q.style)
  }
  const how = q.style === "up" && isInterval(want) ? "Rising." : q.style === "down" ? "Falling." : q.style === "together" ? "Sounded together." : "One note at a time, then together."
  const mixups = Object.entries(s.mixups).sort((a, b) => b[1] - a[1]).slice(0, 3)
  const bars = level.ids.map(item).map((i) => {
    const all = (isInterval(i) ? level.styles : [level.chordStyle]).map((st) => s.stats[`${i.id}:${st}`]).filter(Boolean)
    const n = all.reduce((a, b) => a + b.n, 0)
    return { label: i.name, n, value: n ? Math.round((100 * all.reduce((a, b) => a + b.ok, 0)) / n) : 0 }
  }).filter((b) => b.n > 0)

  return (
    <Split
      main={
        <Stack>
          <Row align="center">
            <Badge tone="brand">{`Level ${s.level + 1} of ${LEVELS.length}`}</Badge>
            <Text strong>{level.name}</Text>
          </Row>
          <Text>{`Play the sound, then mark the other ${multi ? "notes" : "note"} on the keys or pick a name. Key 1 is ${noteName(q.root)}. ${how}`}</Text>
          <Row>
            <Button variant={s.picked.length ? "outline" : "primary"} onClick={() => play(midisFor(q.root, target), q.style)}>Play sound</Button>
            {q.style === "together" && !s.checked && (
              <Button variant="quiet" onClick={() => { setS({ ...s, helped: true }); play(midisFor(q.root, target), "apart") }}>
                Split the notes (won't count)
              </Button>
            )}
          </Row>
          <Keyboard low={q.style === "down" ? 48 : 60} marks={marks} onKey={(m) => {
            if (!s.checked) setS({ ...s, picked: togglePick(s.picked, m - q.root, multi) })
            else play([m], "together")
          }} />
          <Row gap="sm">
            {pool.map((i) => (
              <Button key={i.id} size="sm" disabled={s.checked} pressed={got?.id === i.id}
                onClick={() => setS({ ...s, picked: targetOffsets(i, q.style) })}>{i.name}</Button>
            ))}
          </Row>
          {!s.checked ? (
            <Row align="center">
              <Button variant="primary" disabled={s.picked.length === 0} onClick={check}>Check</Button>
              <Text muted>{s.picked.length === 0 ? "Keys stay silent until you check." : got ? `Your answer: ${got.name}` : "Your notes have no name in this lab yet."}</Text>
            </Row>
          ) : (
            <Stack gap="sm">
              <Feedback tone={right ? (s.helped ? "partial" : "right") : "wrong"} title={right ? `${want.name}${s.helped ? ", with help" : ""}` : `Not this time: it was ${want.name.toLowerCase()}`}>
                {explain(q, s.picked)}
              </Feedback>
              {s.justPassed && (
                <Feedback tone="info" title="Level passed">
                  {s.level < LEVELS.length - 1 ? `Next up: ${LEVELS[s.level + 1].name}.` : "That was the last level. Keep going to sharpen the sounds you miss."}
                </Feedback>
              )}
              <Row>
                <Button variant="primary" onClick={next}>Next sound</Button>
                <Button onClick={() => play(midisFor(q.root, target), q.style)}>Hear the answer</Button>
                {!right && <Button onClick={() => play(midisFor(q.root, s.picked), q.style)}>Hear yours</Button>}
                {!right && (
                  <Button variant="quiet" onClick={() => askBlitz(`How can I tell a ${want.name.toLowerCase()} from ${got ? `a ${got.name.toLowerCase()}` : "other sounds"} by ear?`)}>
                    Ask how to tell
                  </Button>
                )}
              </Row>
            </Stack>
          )}
          <Hint label="Ways to recognise these">
            <Stack gap="sm">{pool.map((i) => <Text key={i.id}>{hintFor(i, q.style)}</Text>)}</Stack>
          </Hint>
        </Stack>
      }
      side={
        <Stack>
          <ProgressBar label={s.passed.includes(s.level) ? "Level passed" : `Right in your last ${WINDOW}`}
            value={s.passed.includes(s.level) ? NEED : rightCount(recent)} max={NEED} tone="brand" />
          {struggling && (
            <Feedback tone="info" title="This one is a stretch">
              <Button size="sm" onClick={() => setS(goLevel(s, s.level - 1, Math.random))}>Practise the level below</Button>
            </Feedback>
          )}
          <Stats items={[{ label: "In a row", value: s.streak }, { label: "Best run", value: s.best }]} />
          <Select label="Level" value={String(s.level)} onChange={(v) => setS(goLevel(s, Number(v), Math.random))}
            options={LEVELS.slice(0, s.unlocked + 1).map((l, i) => ({ value: String(i), label: `${i + 1}. ${l.name}` }))} />
          <Goals items={[
            { label: "Get five right in a row without splitting notes", done: s.best >= 5 },
            { label: "Tell major from minor", done: s.passed.includes(2) },
            { label: "Name any rising interval", done: s.passed.includes(3) },
            { label: "Name any falling interval", done: s.passed.includes(4) },
            { label: "Name intervals when both notes sound at once", done: s.passed.includes(6) },
            { label: "Tell chord inversions apart", done: s.passed.includes(8) },
            { label: "Name anything from any starting note", done: s.passed.includes(9) },
          ]} />
          {bars.length > 0 && (
            <Card title="Right so far on these">
              <BarChart items={bars} max={100} format={(v) => `${v}%`} />
            </Card>
          )}
          {mixups.length > 0 && (
            <Card title="Your mix-ups" note="Hear the right one, then what you chose">
              <Stack gap="sm">
                {mixups.map(([key, count]) => {
                  const [a, rest] = key.split(">")
                  const [b, st] = rest.split(":")
                  const style = st as Style
                  const base = style === "down" ? 72 : 60
                  return (
                    <Row key={key} align="center" justify="between">
                      <Text>{`${item(a).name} heard as ${item(b).name.toLowerCase()}${style === "down" ? " (falling)" : style === "together" ? " (together)" : ""}, ×${count}`}</Text>
                      <Button size="sm" onClick={() => {
                        const first = midisFor(base, targetOffsets(item(a), style))
                        const length = Math.max(...soundEvents(first, style).map((e) => e.after + e.seconds))
                        play(first, style)
                        play(midisFor(base, targetOffsets(item(b), style)), style, length + 0.6)
                      }}>Compare</Button>
                    </Row>
                  )
                })}
              </Stack>
            </Card>
          )}
        </Stack>
      }
    />
  )
}

function nameNotes(notes: number[]): string {
  if (notes.length < 2) return "Choose at least two notes"
  const sorted = [...notes].sort((a, b) => a - b)
  const found = identify(sorted.slice(1).map((n) => n - sorted[0]), "together")
  if (found) return describe(found)
  if (notes.length === 2 && sorted[1] - sorted[0] > 12) return "Wider than an octave"
  return "Not one of the sounds in this lab"
}

function Explore() {
  const [notes, setNotes] = useState<number[]>([60, 64, 67])
  const [root, setRoot] = useState(60)
  const [style, setStyle] = useState("broken")
  const marks: Record<number, Mark> = {}
  notes.forEach((n) => (marks[n] = { tone: "brand", sign: "•" }))
  const choose = (i: Item, from = root) => {
    const m = i.notes.map((o) => from + o)
    setNotes(m)
    play(m, style as Style)
  }
  return (
    <Split
      main={
        <Stack>
          <Text>Tap up to four keys, or pick a sound, and listen to what changes.</Text>
          <Keyboard low={60} marks={marks} onKey={(m) => {
            setNotes(notes.includes(m) ? notes.filter((n) => n !== m) : [...notes, m].slice(-4))
            play([m], "together")
          }} />
          <Text strong>{nameNotes(notes)}</Text>
          <Row align="end">
            <Segmented label="Play as" value={style} onChange={setStyle}
              options={[{ value: "up", label: "Rising" }, { value: "down", label: "Falling" }, { value: "together", label: "Together" }, { value: "broken", label: "Both" }]} />
            <Button variant="primary" disabled={notes.length === 0} onClick={() => play(notes, style as Style)}>Play</Button>
          </Row>
        </Stack>
      }
      side={
        <Stack>
          <Slider label="Starting note" min={60} max={71} value={root} format={(v) => NAMES[v % 12]} onChange={(v) => {
            setNotes(notes.map((n) => n - Math.min(...notes) + v))
            setRoot(v)
          }} />
          {[["Intervals", INTERVALS], ["Chords", [...TRIADS, ...SEVENTHS]], ["Inversions (starting note in the bass)", INVERSIONS]].map(([title, list]) => (
            <Stack key={title as string} gap="sm">
              <Text strong>{title as string}</Text>
              <Row gap="sm">
                {(list as Item[]).map((i) => <Button key={i.id} size="sm" onClick={() => choose(i)}>{i.name}</Button>)}
              </Row>
            </Stack>
          ))}
        </Stack>
      }
    />
  )
}

export default function Lab() {
  return <Tabs tabs={[{ id: "train", label: "Train", content: <Trainer /> }, { id: "explore", label: "Explore", content: <Explore /> }]} />
}

// ---- checks
function answered(s: State, right: boolean, helped = false): State {
  const target = targetOffsets(item(s.q.id), s.q.style)
  return checkAnswer({ ...s, picked: right ? target : [target[0] + (s.q.style === "down" ? -13 : 13)], checked: false, helped })
}

export const checks: Check[] = [
  {
    name: "Every level's sounds can be answered and stay on the keyboard",
    run: () => {
      for (const L of LEVELS) for (const id of L.ids) {
        const i = item(id)
        if (!i) return `missing sound ${id}`
        for (const style of isInterval(i) ? L.styles : [L.chordStyle]) for (const root of L.roots) {
          const t = targetOffsets(i, style)
          const q = { id, style, root }
          if (!isRight(q, [...t].reverse())) return `model answer failed for ${id} ${style}`
          if (isRight(q, [])) return `blank passed for ${id}`
          const low = style === "down" ? 48 : 60
          if (midisFor(root, t).some((m) => m < low || m > low + 24)) return `${id} from ${root} leaves the keyboard`
        }
      }
      return true
    },
  },
  {
    name: "Typical mistakes are marked wrong",
    run: () => {
      if (isRight({ id: "M3", style: "up", root: 60 }, [3])) return "minor 3rd passed for major 3rd"
      if (isRight({ id: "P5", style: "down", root: 60 }, [7])) return "rising 5th passed for falling"
      if (isRight({ id: "maj", style: "together", root: 60 }, [3, 7])) return "minor passed for major"
      if (isRight({ id: "maj", style: "together", root: 60 }, [4])) return "incomplete chord passed"
      return isRight({ id: "maj", style: "together", root: 60 }, [7, 4]) || "correct chord in another order failed"
    },
  },
  {
    name: "No two sounds have the same notes",
    run: () => new Set(ITEMS.map((i) => i.notes.join())).size === ITEMS.length || "duplicate shapes",
  },
  {
    name: "Eight right passes a level, seven or helped answers do not",
    run: () => {
      let s = START
      for (let k = 0; k < 7; k++) s = answered({ ...s, q: START.q }, true)
      if (s.passed.length) return "passed after 7"
      if (answered(s, true, true).passed.length) return "helped answer counted"
      if (answered(s, false).passed.length) return "wrong answer counted"
      s = answered(s, true)
      if (!s.justPassed || s.unlocked !== 1) return "did not unlock level 2 after 8"
      const n = nextSound(s, random(3))
      return n.level === 1 || `expected level index 1, got ${n.level}`
    },
  },
  {
    name: "Generated sounds belong to their level",
    run: () => {
      const rnd = random(5)
      for (let l = 0; l < LEVELS.length; l++) {
        let prev: Q | null = null
        for (let k = 0; k < 80; k++) {
          const q: Q = makeQuestion(l, {}, prev, rnd)
          const L = LEVELS[l]
          if (!L.ids.includes(q.id) || !L.roots.includes(q.root)) return `bad question at level ${l + 1}`
          if (isInterval(item(q.id)) ? !L.styles.includes(q.style) : q.style !== L.chordStyle) return `bad style ${q.style} at level ${l + 1}`
          prev = q
        }
      }
      return true
    },
  },
  {
    name: "Pitches and keys are correct",
    run: () => {
      if (hz(69) !== 440 || Math.abs(hz(81) - 880) > 0.001) return "wrong pitch"
      for (const low of [48, 60]) {
        const keys = keysFrom(low)
        for (const k of keys) if (keyAt(keys, k.x + k.w / 2, k.black ? 40 : 130) !== k.midi) return `tap misses key ${k.midi}`
        if (keys.some((k) => k.x < 0 || k.x + k.w > 360)) return "key outside drawing"
      }
      return nameNotes([64, 67, 72]).startsWith("Major, 1st") || `got ${nameNotes([64, 67, 72])}`
    },
  },
]