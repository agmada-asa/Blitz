import { useMemo } from "react"
import {
  Badge, Button, Card, Columns, Disclosure, Feedback, Hint, ProgressBar, Results, Row, Select, Split, Stack, Stage, Stats,
  Table, Tabs, Text, askBlitz, clamp, colour, random, shuffle, useAttempts, useSaved,
} from "blitz"
import type { Check, Colour } from "blitz"

// ------------------------------------------------------------ The gene

/** Coding sequence of human beta-globin (HBB), coding strand, start codon to stop codon. */
const CDS = [
  "ATGGTGCATCTGACTCCTGAGGAGAAGTCT",
  "GCCGTTACTGCCCTGTGGGGCAAGGTGAAC",
  "GTGGATGAAGTTGGTGGTGAGGCCCTGGGC",
  "AGGCTGCTGGTGGTCTACCCTTGGACCCAG",
  "AGGTTCTTTGAGTCCTTTGGGGATCTGTCC",
  "ACTCCTGATGCTGTTATGGGCAACCCTAAG",
  "GTGAAGGCTCATGGCAAGAAAGTGCTCGGT",
  "GCCTTTAGTGATGGCCTGGCTCACCTGGAC",
  "AACCTCAAGGGCACCTTTGCCACACTGAGT",
  "GAGCTGCACTGTGACAAGCTGCACGTGGAT",
  "CCTGAGAACTTCAGGCTCCTGGGCAACGTG",
  "CTGGTCTGTGTGCTGGCCCATCACTTTGGC",
  "AAAGAATTCACCCCACCAGTGCAGGCTGCC",
  "TATCAGAAAGTGGTGGCTGGTGTGGCTAAT",
  "GCCCTGGCCCACAAGTATCACTAA",
].join("")
/** The start of the untranslated region that follows the stop codon. */
const UTR = "GCTCGCTTTCTTGCTGTCCAATTTCTATTAAAGGTTCCTTTGTTCCCTAAGTCCAACTACTAA"
const FULL = CDS + UTR
/** The normal protein, counting the first methionine as 1. */
const PROTEIN =
  "MVHLTPEEKSAVTALWGKVNVDEVGGEALGRLLVVYPWTQRFFESFGDLSTPDAVMGNPKVKAHGKKVLGAFSDGLAHLDNLKGTFATLSELHCDKLHVDPENFRLLGNVLVCVLAHHFGKEFTPPVQAAYQKVVAGVANALAHKYH"

const BASES = ["A", "C", "G", "T"]
const ORDER = "TCAG"
const CODE_LINE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG"
const CODE: Record<string, string> = {}
for (let i = 0; i < 64; i++) {
  const codon = ORDER.charAt(Math.floor(i / 16)) + ORDER.charAt(Math.floor(i / 4) % 4) + ORDER.charAt(i % 4)
  CODE[codon] = CODE_LINE.charAt(i)
}

type Amino = { three: string; name: string; group: string }
const AMINO: Record<string, Amino> = {
  G: { three: "Gly", name: "glycine", group: "nonpolar" },
  A: { three: "Ala", name: "alanine", group: "nonpolar" },
  V: { three: "Val", name: "valine", group: "nonpolar" },
  L: { three: "Leu", name: "leucine", group: "nonpolar" },
  I: { three: "Ile", name: "isoleucine", group: "nonpolar" },
  M: { three: "Met", name: "methionine", group: "nonpolar" },
  F: { three: "Phe", name: "phenylalanine", group: "nonpolar" },
  W: { three: "Trp", name: "tryptophan", group: "nonpolar" },
  P: { three: "Pro", name: "proline", group: "nonpolar" },
  S: { three: "Ser", name: "serine", group: "polar" },
  T: { three: "Thr", name: "threonine", group: "polar" },
  C: { three: "Cys", name: "cysteine", group: "polar" },
  Y: { three: "Tyr", name: "tyrosine", group: "polar" },
  N: { three: "Asn", name: "asparagine", group: "polar" },
  Q: { three: "Gln", name: "glutamine", group: "polar" },
  K: { three: "Lys", name: "lysine", group: "positive" },
  R: { three: "Arg", name: "arginine", group: "positive" },
  H: { three: "His", name: "histidine", group: "positive" },
  D: { three: "Asp", name: "aspartic acid", group: "negative" },
  E: { three: "Glu", name: "glutamic acid", group: "negative" },
  "*": { three: "Stop", name: "stop", group: "end of the protein" },
}
const NO_AMINO: Amino = { three: "?", name: "unknown", group: "unknown" }
const amino = (letter: string): Amino => AMINO[letter] ?? NO_AMINO
const rna = (dna: string) => dna.replace(/T/g, "U")

// ------------------------------------------------------------ Rules

type Edit = { kind: "swap" | "insert" | "delete"; at: number; base: string }
/** A base and where it sat in the normal gene (-1 when it was inserted). */
type Cell = { b: string; o: number }
type Net = { kind: "swap" | "insert" | "delete"; o: number; from: string; to: string; at: number }
type GroupState = "same" | "changed" | "extra" | "stop" | "unread"
type Group = { at: number; size: number; n: number; codon: string; aa: string; ref: number; state: GroupState }
type Kind = "normal" | "silent" | "missense" | "nonsense" | "frameshift" | "stoploss" | "nostart" | "inframe"
type Result = {
  cells: Cell[]
  groups: Group[]
  protein: string
  wrong: number
  stopCodon: number
  net: Net[]
  kind: Kind
}

function applyEdits(edits: Edit[]): Cell[] {
  const cells: Cell[] = FULL.split("").map((b, o) => ({ b, o }))
  for (const e of edits) {
    const old = cells[e.at]
    if (!old) continue
    if (e.kind === "swap") cells[e.at] = { b: e.base, o: old.o }
    else if (e.kind === "insert") cells.splice(e.at + 1, 0, { b: e.base, o: -1 })
    else cells.splice(e.at, 1)
  }
  return cells
}

/** What differs from the normal gene, however many steps it took to get there. */
function netChanges(cells: Cell[]): Net[] {
  const net: Net[] = []
  let last = -1
  cells.forEach((c, at) => {
    if (c.o < 0) {
      net.push({ kind: "insert", o: last, from: "", to: c.b, at })
      return
    }
    for (let o = last + 1; o < c.o; o++) net.push({ kind: "delete", o, from: FULL.charAt(o), to: "", at })
    if (c.b !== FULL.charAt(c.o)) net.push({ kind: "swap", o: c.o, from: FULL.charAt(c.o), to: c.b, at })
    last = c.o
  })
  return net
}

/** Whether the ribosome stops before it gets to a change. */
function isUnread(c: Net, groups: Group[]): boolean {
  const stop = groups.find((g) => g.state === "stop")
  return stop !== undefined && c.at >= stop.at + stop.size
}

function analyse(edits: Edit[]): Result {
  const cells = applyEdits(edits)
  const dna = cells.map((c) => c.b).join("")
  const found = dna.slice(0, 6).indexOf("ATG")
  const lead = Math.max(0, found)
  const groups: Group[] = []
  if (lead > 0) groups.push({ at: 0, size: lead, n: 0, codon: dna.slice(0, lead), aa: "", ref: -1, state: "unread" })
  let reading = found >= 0
  let protein = ""
  let wrong = 0
  let stopCodon = 0
  for (let at = lead, n = 1; at < cells.length; at += 3, n++) {
    const codon = dna.slice(at, at + 3)
    const aa = CODE[codon] ?? ""
    const mid = cells[at + 1]?.o ?? -1
    const ref = mid >= 0 && mid % 3 === 1 ? (mid - 1) / 3 : n - 1
    let state: GroupState = "unread"
    if (reading && aa === "*") {
      state = "stop"
      reading = false
      stopCodon = n
    } else if (reading && aa) {
      protein += aa
      state = ref >= PROTEIN.length ? "extra" : aa === PROTEIN.charAt(ref) ? "same" : "changed"
      if (state === "changed") wrong++
    }
    groups.push({ at, size: codon.length, n, codon, aa, ref, state })
  }
  const net = netChanges(cells)
  // Only the changes the ribosome reaches move its reading frame: a stop may come before the rest.
  const read = net.filter((c) => !isUnread(c, groups))
  const inserted = read.filter((c) => c.kind === "insert").length
  const deleted = read.filter((c) => c.kind === "delete").length
  const swapped = net.filter((c) => c.kind === "swap").length
  let kind: Kind = "missense"
  if (net.length === 0) kind = "normal"
  else if (found < 0) kind = "nostart"
  else if (protein === PROTEIN) kind = "silent"
  else if (protein.startsWith(PROTEIN)) kind = "stoploss"
  else if (swapped > 0 && PROTEIN.startsWith(protein)) kind = "nonsense"
  else if ((inserted - deleted) % 3 !== 0) kind = "frameshift"
  else if (inserted + deleted > 0) kind = "inframe"
  else if (protein.length < PROTEIN.length) kind = "nonsense"
  return { cells, groups, protein, wrong, stopCodon, net, kind }
}

const KINDS: Record<Kind, { label: string; meaning: string }> = {
  normal: { label: "Normal gene", meaning: "nothing has changed" },
  silent: { label: "Silent", meaning: "the codon changes but the amino acid does not" },
  missense: { label: "Missense", meaning: "one amino acid is replaced by another" },
  nonsense: { label: "Nonsense", meaning: "a codon for an amino acid becomes a stop codon" },
  frameshift: { label: "Frameshift", meaning: "a base is added or lost, so later codons are read in the wrong threes" },
  stoploss: { label: "Stop codon lost", meaning: "the ribosome reads past the normal end" },
  nostart: { label: "Start codon lost", meaning: "the ribosome has no start signal" },
  inframe: { label: "Reading frame kept", meaning: "bases are added and lost, but later codons are read normally" },
}

function describe(c: Net): string {
  if (c.kind === "swap") return `Base ${c.o + 1}: ${c.from} → ${c.to}`
  if (c.kind === "delete") return `Base ${c.o + 1} (${c.from}) deleted`
  return `${c.to} inserted after base ${c.o + 1}`
}

const groupIndex = (r: Result, at: number) =>
  Math.max(0, r.groups.findIndex((g) => at >= g.at && at < g.at + g.size))

function explain(r: Result): string {
  const missing = PROTEIN.length - r.protein.length
  const first = r.groups.find((g) => g.state === "changed")
  if (r.kind === "normal") return "The ribosome reads 147 amino acids, then meets the stop codon UAA."
  if (r.kind === "nostart")
    return "The start codon AUG is gone, so this model makes no protein. In a cell the ribosome may start at a later AUG, which usually gives a faulty protein."
  if (r.kind === "silent") {
    const c = r.net[0]
    if (r.net.length === 1 && c && c.kind === "swap") {
      const n = Math.floor(c.o / 3)
      const before = CDS.slice(n * 3, n * 3 + 3)
      const after = r.groups[groupIndex(r, c.at)]?.codon ?? ""
      return `Codon ${n + 1} went from ${rna(before)} to ${rna(after)}, and both mean ${amino(CODE[before] ?? "").name}. Most amino acids have more than one codon, so the protein is the same.`
    }
    return "The DNA is different, but the ribosome still reads the same amino acids in the same order."
  }
  if (r.kind === "stoploss")
    return `The normal stop codon no longer reads as stop. The ribosome carries on into the untranslated region and adds ${-missing} extra amino acids before it meets another stop.`
  if (r.kind === "nonsense") {
    const stop = r.groups.find((g) => g.state === "stop")
    return `Codon ${r.stopCodon} now reads ${rna(stop?.codon ?? "")}, a stop codon. The ribosome lets go after ${r.protein.length} amino acids, so the last ${missing} are never added.`
  }
  if (r.kind === "frameshift") {
    const rest = r.net.some((c) => c.kind !== "swap" && isUnread(c, r.groups)) ? " That stop comes before your later change, so the ribosome never reaches it." : ""
    if (r.wrong === 0) return `The shifted reading frame puts a stop codon at codon ${r.stopCodon} straight away, so the protein ends after ${r.protein.length} amino acids.${rest}`
    return `The ribosome still reads in threes, so every codon after the change is made of different bases. From codon ${first?.n ?? 1} on, ${r.wrong} amino acids are wrong, and the new frame meets a stop at codon ${r.stopCodon}.${rest}`
  }
  if (r.kind === "inframe") {
    const count = Math.abs(missing)
    const parts = [
      ...(count ? [`${count} amino acid${count === 1 ? " is" : "s are"} ${missing > 0 ? "missing" : "extra"}`] : []),
      ...(r.wrong || !count ? [`${r.wrong} ${r.wrong === 1 ? "is" : "are"} wrong`] : []),
    ]
    return `The bases added and lost balance to a multiple of three, so the normal reading frame returns. ${parts.join(" and ")}, and the protein is ${r.protein.length} long.`
  }
  if (r.wrong === 1 && first) {
    const was = amino(PROTEIN.charAt(first.ref))
    const now = amino(first.aa)
    const chemistry = was.group === now.group
      ? `Both are ${was.group}, so the effect may be mild.`
      : `The chemistry changes from ${was.group} to ${now.group}, so folding or binding may change.`
    return `Codon ${first.n} now means ${now.name} instead of ${was.name}. ${chemistry} The rest is unchanged because the reading frame has not moved.`
  }
  return `${r.wrong} amino acids are replaced. The reading frame has not moved, so all the others are normal.`
}

/** Changes seen in people. Keys come from netKey. */
const VARIANTS: Record<string, { name: string; text: string; protein: string; length: number }> = {
  "swap 19 T": { name: "Sickle cell variant (HbS)", text: "Valine makes haemoglobin molecules stick together in long fibres when they have released their oxygen. Older books call this Glu6Val because they leave out the first methionine.", protein: "V7", length: 147 },
  "swap 18 A": { name: "Haemoglobin C", text: "Same codon as sickle cell, different base. Lysine does not form sickle fibres; two copies cause a mild anaemia.", protein: "K7", length: 147 },
  "swap 78 A": { name: "Haemoglobin E", text: "Common in Southeast Asia. It also disturbs splicing, which this model leaves out.", protein: "K27", length: 147 },
  "swap 363 C": { name: "Haemoglobin D-Punjab", text: "Mild alone, but it causes sickle cell disease when inherited with HbS.", protein: "Q122", length: 147 },
  "swap 51 T": { name: "A beta-thalassaemia mutation", text: "Found in East and Southeast Asia. This copy of the gene gives no working beta-globin.", protein: "", length: 17 },
  "swap 117 T": { name: "A beta-thalassaemia mutation", text: "A common cause of beta-thalassaemia around the Mediterranean. This copy gives no working beta-globin.", protein: "", length: 39 },
  "delete 19 ": { name: "A beta-thalassaemia mutation", text: "This one-base deletion is a known cause of beta-thalassaemia. It sits at the same base as the sickle cell change.", protein: "", length: 18 },
  "swap 437 A": { name: "Haemoglobin McKees Rocks", text: "Only two amino acids are lost, but the protein holds on to oxygen too tightly.", protein: "", length: 145 },
  "swap 437 G": { name: "Haemoglobin McKees Rocks", text: "Only two amino acids are lost, but the protein holds on to oxygen too tightly.", protein: "", length: 145 },
}
const netKey = (c: Net) => `${c.kind} ${c.o} ${c.to}`
function variantOf(r: Result) {
  const c = r.net[0]
  return r.net.length === 1 && c ? VARIANTS[netKey(c)] : undefined
}

// ------------------------------------------------------------ Goals

type Goal = {
  id: string; name: string; text: string; limit: number; hint: string; why: string
  test: (r: Result) => boolean
  solution: Edit[]
}
const swap = (at: number, base: string): Edit => ({ kind: "swap", at, base })
const oneSwap = (r: Result) => r.net.length === 1 && r.net[0]?.kind === "swap"

const GOALS: Goal[] = [
  {
    id: "silent", name: "Hidden change", limit: 1,
    text: "Swap one base so that the protein stays exactly the same.",
    hint: "Look in the codon table for codons that share an amino acid. Which of their three bases usually differs?",
    why: "This is a silent mutation. The third base of a codon can often change without changing the amino acid.",
    test: (r) => oneSwap(r) && r.kind === "silent", solution: [swap(8, "C")],
  },
  {
    id: "sickle", name: "Sickle cell", limit: 1,
    text: "Make the sickle cell protein: change amino acid 7 from Glu to Val with one swap.",
    hint: "Codon 7 is GAG. Valine codons all start with GU in mRNA, which is GT in the DNA shown here.",
    why: "One base, A to T, replaces a negative amino acid with a nonpolar one on the surface of the protein. That is enough to cause sickle cell disease when both copies carry it.",
    test: (r) => oneSwap(r) && r.wrong === 1 && r.protein.charAt(6) === "V", solution: [swap(19, "T")],
  },
  {
    id: "same", name: "Similar replacement", limit: 1,
    text: "Swap one base to replace an amino acid with a different one from the same chemical group.",
    hint: "Aspartic acid and glutamic acid are both negative. Compare their codons.",
    why: "This is a conservative missense mutation. Similar chemistry often keeps the protein working, though not always.",
    test: (r) => {
      const g = r.groups.find((x) => x.state === "changed")
      return oneSwap(r) && r.kind === "missense" && !!g && amino(g.aa).group === amino(PROTEIN.charAt(g.ref)).group
    },
    solution: [swap(20, "T")],
  },
  {
    id: "early", name: "Early stop", limit: 1,
    text: "Swap one base so that the protein stops before it has 20 amino acids.",
    hint: "The stop codons are UAA, UAG and UGA. Find a codon near the start that is one base away from one of them.",
    why: "This is a nonsense mutation. Almost all of the protein is missing, so it cannot carry oxygen.",
    test: (r) => oneSwap(r) && r.kind === "nonsense" && r.protein.length < 20, solution: [swap(51, "T")],
  },
  {
    id: "late", name: "Late stop", limit: 1,
    text: "Make another nonsense mutation, but keep at least 140 amino acids.",
    hint: "Go to the last page of the gene. UAU and AAG are each one base from a stop codon.",
    why: "Where a stop falls matters. A late stop can leave a protein that is made but works differently.",
    test: (r) => oneSwap(r) && r.kind === "nonsense" && r.protein.length >= 140, solution: [swap(437, "A")],
  },
  {
    id: "frame", name: "Shift the frame", limit: 1,
    text: "Insert or delete one base so that at least 10 amino acids come out wrong.",
    hint: "If a stop codon turns up too soon, move your change a few codons along and try again.",
    why: "This is a frameshift. mRNA is read in threes with no gaps, so one base more or fewer regroups everything after it.",
    test: (r) => r.net.length === 1 && r.kind === "frameshift" && r.wrong >= 10, solution: [{ kind: "delete", at: 19, base: "" }],
  },
  {
    id: "first", name: "Silent first base", limit: 1,
    text: "Make a silent mutation by swapping the first base of a codon.",
    hint: "Only leucine and arginine allow this. Each has six codons, in two families with different first bases.",
    why: "Leucine has UUA and UUG as well as CUN, and arginine has AGA and AGG as well as CGN. For other amino acids a first-base swap always changes the meaning.",
    test: (r) => oneSwap(r) && r.kind === "silent" && (r.net[0]?.o ?? 1) % 3 === 0 && (r.net[0]?.o ?? 999) < 441, solution: [swap(9, "T")],
  },
  {
    id: "longer", name: "Too long", limit: 1,
    text: "With one change, make a protein longer than 147 amino acids.",
    hint: "What tells the ribosome where to stop? Codon 148.",
    why: "With its stop codon lost, the ribosome translates bases that are normally left alone until it meets another stop in the same frame.",
    test: (r) => r.net.length === 1 && r.protein.length > PROTEIN.length, solution: [swap(441, "C")],
  },
  {
    id: "none", name: "No protein", limit: 1,
    text: "With one swap, stop the protein from being made at all.",
    hint: "Translation needs a start signal. There is only one codon for it here.",
    why: "AUG is both the start signal and the codon for methionine. No other codon normally does that job, so any swap in it breaks the start.",
    test: (r) => oneSwap(r) && r.kind === "nostart", solution: [swap(0, "G")],
  },
  {
    id: "rescue", name: "Rescue the frame", limit: 2,
    text: "Delete one base, then insert one elsewhere, so that the protein is 147 long again with 1 to 8 wrong amino acids.",
    hint: "The insertion undoes the shift from that point on. Put it a few codons after the deletion.",
    why: "Only the codons between the two changes are misread. In 1961 Crick, Brenner and colleagues combined insertions and deletions like this to show that the code is read in threes.",
    test: (r) => r.net.length === 2 && r.net.some((c) => c.kind === "insert") && r.net.some((c) => c.kind === "delete")
      && r.protein.length === PROTEIN.length && r.wrong >= 1 && r.wrong <= 8,
    solution: [{ kind: "delete", at: 24, base: "" }, { kind: "insert", at: 30, base: "A" }],
  },
]

// ------------------------------------------------------------ Prediction cases

const CHOICES: Kind[] = ["silent", "missense", "nonsense", "frameshift"]
type Case = { edit: Edit; kind: Kind }

function makeCases(seed: number): Case[] {
  const next = random(seed)
  const extra = CHOICES[Math.floor(next() * 4)] ?? "silent"
  const kinds = shuffle<Kind>(["silent", "silent", "missense", "missense", "nonsense", "nonsense", "frameshift", extra], seed)
  const used: number[] = []
  const cases: Case[] = []
  for (const kind of kinds) {
    for (let tries = 0; tries < 3000; tries++) {
      const at = 3 + Math.floor(next() * 435)
      const base = BASES[Math.floor(next() * 4)] ?? "A"
      const codon = Math.floor(at / 3)
      if (used.includes(codon)) continue
      const edit: Edit = kind !== "frameshift" ? swap(at, base) : next() < 0.5 ? { kind: "delete", at, base: "" } : { kind: "insert", at, base }
      const r = analyse([edit])
      if (r.kind !== kind || (kind === "frameshift" && r.wrong < 3)) continue
      used.push(codon)
      cases.push({ edit, kind })
      break
    }
  }
  return cases
}

// ------------------------------------------------------------ Drawings

const W = 480
const PITCH = 122
const PAGE = 12
const STATE_COLOUR: Record<GroupState, Colour | "muted"> = {
  same: "muted", changed: "warn", extra: "brand", stop: "bad", unread: "muted",
}

function lostBefore(cells: Cell[], i: number): boolean {
  const c = cells[i]
  if (!c || c.o < 0) return false
  let p = i - 1
  while (p >= 0 && (cells[p]?.o ?? 0) < 0) p--
  const before = p >= 0 ? cells[p]?.o ?? -1 : -1
  return c.o - before > 1
}

function chipText(g: Group): string {
  if (g.state === "unread") return g.n === 0 ? "before start" : "not read"
  if (g.state === "changed") return `${amino(PROTEIN.charAt(g.ref)).three} → ${amino(g.aa).three}`
  if (g.state === "extra") return `+ ${amino(g.aa).three}`
  return amino(g.aa).three
}

/** One codon: its bases, the mRNA under them, and what the ribosome makes of it. */
function CodonView(props: { g: Group; cells: Cell[]; x: number; y: number; sel?: number; onPick?: (i: number) => void; hide?: boolean }) {
  const { g, cells, x, y, sel, onPick, hide } = props
  const tone = colour(hide ? "muted" : STATE_COLOUR[g.state])
  const plain = hide || g.state === "same" || g.state === "unread"
  const faded = !hide && g.state === "unread"
  return (
    <g>
      <text x={x + 52} y={y + 13} textAnchor="middle" fontSize={14} fill={colour("muted")}>{g.n || ""}</text>
      {cells.slice(g.at, g.at + g.size).map((c, j) => {
        const i = g.at + j
        const bx = x + j * 36
        const swapped = c.o >= 0 && c.b !== FULL.charAt(c.o)
        const mark = c.o < 0 ? colour("brand") : swapped ? colour("warn") : colour("surface")
        const chosen = sel === i
        const pick = onPick
          ? {
              role: "button", tabIndex: 0, "aria-label": `Base ${i + 1}, ${c.b}`, style: { cursor: "pointer" },
              onClick: () => onPick(i),
              onKeyDown: (e: { key: string; preventDefault: () => void }) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  onPick(i)
                }
              },
            }
          : {}
        return (
          <g key={i} {...pick}>
            <rect x={bx} y={y + 18} width={33} height={38} rx={6} fill={colour("surface")} />
            <rect
              x={bx} y={y + 18} width={33} height={38} rx={6} fill={mark} fillOpacity={c.o < 0 || swapped ? 0.3 : 1}
              stroke={colour(chosen ? "brand" : "border")} strokeWidth={chosen ? 3.5 : 1.5}
            />
            <text x={bx + 16.5} y={y + 44} textAnchor="middle" fontSize={21} fontWeight={600} fill={colour("text")} opacity={c.o >= CDS.length ? 0.55 : 1}>{c.b}</text>
            <text x={bx + 16.5} y={y + 73} textAnchor="middle" fontSize={15} fill={colour("muted")}>{rna(c.b)}</text>
            {lostBefore(cells, i) && <line x1={bx - 2} x2={bx - 2} y1={y + 15} y2={y + 59} stroke={colour("bad")} strokeWidth={4} />}
          </g>
        )
      })}
      <rect
        x={x} y={y + 80} width={105} height={28} rx={8} fill={plain ? colour("surface") : tone} fillOpacity={plain ? 1 : 0.22}
        stroke={plain ? colour("border") : tone} strokeWidth={1.5} strokeDasharray={faded ? "4 4" : undefined}
      />
      <text x={x + 52} y={y + 99} textAnchor="middle" fontSize={faded ? 14 : 16} fontWeight={plain ? 400 : 600} fill={colour(faded ? "muted" : "text")}>
        {hide ? "?" : chipText(g)}
      </text>
    </g>
  )
}

const SCALE = 468 / 174

/** The whole chain, normal above and changed below. */
function Overview(props: { r: Result; page?: number; onJump?: (codon: number) => void }) {
  const { r, page, onJump } = props
  const shown = page === undefined ? [] : r.groups.slice(page * PAGE, page * PAGE + PAGE).filter((g) => g.n > 0)
  const from = shown[0]?.n ?? 0
  const missing = PROTEIN.length - r.protein.length
  return (
    <Stage
      width={W} height={98}
      label={`Whole protein. Normal: 147 amino acids. Now: ${r.protein.length} amino acids, ${r.wrong} changed.`}
      onPoint={onJump ? (p, kind) => { if (kind === "down") onJump(Math.floor((p.x - 6) / SCALE)) } : undefined}
    >
      <text x={6} y={14} fontSize={14} fill={colour("muted")}>Normal protein</text>
      <rect x={6} y={20} width={PROTEIN.length * SCALE} height={16} fill={colour("muted")} fillOpacity={0.45} />
      <text x={6} y={58} fontSize={14} fill={colour("muted")}>{`Protein now: ${r.protein.length} amino acids`}</text>
      {missing > 0 && (
        <rect x={6 + r.protein.length * SCALE} y={66} width={missing * SCALE} height={16} fill="none" stroke={colour("border")} strokeDasharray="4 3" />
      )}
      {r.groups.filter((g) => g.state !== "unread").map((g) => (
        <rect
          key={g.n} x={6 + (g.n - 1) * SCALE} y={g.state === "stop" ? 61 : 66} width={g.state === "stop" ? 4 : SCALE + 0.2} height={g.state === "stop" ? 26 : 16}
          fill={colour(STATE_COLOUR[g.state])} fillOpacity={g.state === "same" ? 0.45 : 1}
        />
      ))}
      {from > 0 && (
        <rect x={5 + (from - 1) * SCALE} y={62} width={shown.length * SCALE + 2} height={30} rx={4} fill="none" stroke={colour("text")} strokeWidth={2} />
      )}
    </Stage>
  )
}

function CodonTable() {
  const rows = Object.keys(AMINO).map((letter) => ({
    name: `${amino(letter).three}${letter === "*" ? "" : `, ${amino(letter).name}`}`,
    group: letter === "*" ? "" : amino(letter).group,
    codons: Object.keys(CODE).filter((c) => CODE[c] === letter).map(rna).join(" "),
  }))
  return (
    <Disclosure title="Codon table (mRNA)">
      <Table
        columns={[{ key: "name", label: "Amino acid" }, { key: "group", label: "Group" }, { key: "codons", label: "Codons" }]}
        rows={rows} maxHeight={300}
      />
    </Disclosure>
  )
}

// ------------------------------------------------------------ Mutate

const MAX_CHANGES = 8

function Mutate() {
  const [gene, setGene] = useSaved<{ edits: Edit[]; sel: number }>("hbb-gene", { edits: [], sel: 18 })
  const [goalId, setGoalId] = useSaved<string>("hbb-goal", "silent")
  const [done, setDone] = useSaved<string[]>("hbb-done", [])

  const r = useMemo(() => analyse(gene.edits), [gene.edits])
  const sel = clamp(gene.sel, 0, r.cells.length - 1)
  const cell = r.cells[sel] ?? { b: "A", o: 0 }
  const gi = groupIndex(r, sel)
  const page = Math.floor(gi / PAGE)
  const pages = Math.ceil(r.groups.length / PAGE)
  const visible = r.groups.slice(page * PAGE, page * PAGE + PAGE)
  const group = r.groups[gi]
  const goalAt = Math.max(0, GOALS.findIndex((g) => g.id === goalId))
  const goal = GOALS[goalAt] as Goal
  const met = goal.test(r)
  const inUtr = cell.o >= CDS.length
  const full = r.net.length >= MAX_CHANGES
  const locked = inUtr || full
  const variant = variantOf(r)

  const commit = (edits: Edit[], nextSel: number) => {
    const result = analyse(edits)
    setGene({ edits: result.net.length === 0 ? [] : edits, sel: nextSel })
    if (goal.test(result) && !done.includes(goal.id)) setDone([...done, goal.id])
  }
  const act = (e: Edit) => {
    const last = gene.edits[gene.edits.length - 1]
    const repeat = e.kind === "swap" && last?.kind === "swap" && last.at === e.at
    commit([...(repeat ? gene.edits.slice(0, -1) : gene.edits), e], e.kind === "insert" ? sel + 1 : sel)
  }
  const pick = (i: number) => setGene({ edits: gene.edits, sel: clamp(i, 0, r.cells.length - 1) })
  const goToGroup = (index: number) => pick(r.groups[clamp(index, 0, r.groups.length - 1)]?.at ?? 0)
  const chooseGoal = (id: string) => {
    setGoalId(id)
    setGene({ edits: [], sel: 18 })
  }
  const nextGoal = GOALS.find((g, i) => i > goalAt && !done.includes(g.id)) ?? GOALS.find((g) => g.id !== goal.id && !done.includes(g.id))
  const stopGroup = r.groups.findIndex((g) => g.state === "stop")
  const changeAt = r.net[0] ? groupIndex(r, Math.min(r.net[0].at, r.cells.length - 1)) : -1
  const numbers = visible.filter((g) => g.n > 0).map((g) => g.n)

  const main = (
    <Stack>
      <Text>Tap a base in the human beta-globin gene, then swap it, delete it or insert one after it.</Text>
      <Overview r={r} page={page} onJump={(codon) => goToGroup(codon + (r.groups[0]?.n === 0 ? 1 : 0))} />
      <Stage width={W} height={PITCH * 3 - 8} label={`Codons ${numbers[0] ?? 1} to ${numbers[numbers.length - 1] ?? 1}, with DNA, mRNA and amino acids`}>
        {visible.map((g, k) => (
          <CodonView key={g.at} g={g} cells={r.cells} x={6 + (k % 4) * 120} y={Math.floor(k / 4) * PITCH} sel={sel} onPick={pick} />
        ))}
      </Stage>
      <Row gap="sm" justify="between">
        <Button size="sm" disabled={page === 0} onClick={() => goToGroup((page - 1) * PAGE)}>Earlier codons</Button>
        <Text size="sm" muted>{`Codons ${numbers[0] ?? 1} to ${numbers[numbers.length - 1] ?? 1}`}</Text>
        <Button size="sm" disabled={page >= pages - 1} onClick={() => goToGroup((page + 1) * PAGE)}>Later codons</Button>
      </Row>
      <Card title={`Base ${sel + 1}: ${cell.b}`} note={inUtr ? "After the stop codon. Bases here cannot be changed." : group && group.n > 0 ? `Codon ${group.n}: ${rna(group.codon)} in mRNA, ${amino(group.aa).name}` : "Before the start codon"}>
        <Stack gap="sm">
          <Row gap="sm">
            <Text size="sm">Swap for</Text>
            {BASES.map((b) => (
              <Button key={b} label={`Swap for ${b}`} disabled={locked || b === cell.b} onClick={() => act(swap(sel, b))}>{b}</Button>
            ))}
          </Row>
          <Row gap="sm">
            <Text size="sm">Insert after</Text>
            {BASES.map((b) => (
              <Button key={b} label={`Insert ${b} after this base`} disabled={locked} onClick={() => act({ kind: "insert", at: sel, base: b })}>{b}</Button>
            ))}
          </Row>
          <Row gap="sm">
            <Button disabled={locked} onClick={() => act({ kind: "delete", at: sel, base: "" })}>Delete base</Button>
            <Button variant="quiet" disabled={gene.edits.length === 0} onClick={() => commit(gene.edits.slice(0, -1), sel)}>Undo</Button>
            <Button variant="quiet" disabled={gene.edits.length === 0} onClick={() => setGene({ edits: [], sel })}>Normal gene</Button>
          </Row>
          {full && <Text size="sm" muted>That is the most changes at once. Undo one to go on.</Text>}
        </Stack>
      </Card>
      <Row gap="sm">
        <Badge>Same</Badge>
        <Badge tone="warn">Changed</Badge>
        <Badge tone="brand">Added</Badge>
        <Badge tone="bad">Stop, or base lost</Badge>
      </Row>
      <Text size="sm" muted>Large letters are the DNA coding strand, with the mRNA below. Codons are counted from the first methionine. The introns are left out.</Text>
    </Stack>
  )

  const side = (
    <Stack>
      <Card title={`Goal ${goalAt + 1} of ${GOALS.length}`} action={done.includes(goal.id) ? <Badge tone="good">Met</Badge> : undefined}>
        <Stack gap="sm">
          <Text strong>{goal.text}</Text>
          {met ? (
            <Feedback tone="right" title="Goal met">{goal.why}</Feedback>
          ) : r.net.length > goal.limit ? (
            <Feedback tone="partial">{`You have made ${r.net.length} changes. This goal allows ${goal.limit}.`}</Feedback>
          ) : null}
          {met && nextGoal && <Button variant="primary" onClick={() => chooseGoal(nextGoal.id)}>Next goal</Button>}
          {met && !nextGoal && <Text>Every goal is met. The Predict tab has new cases each time.</Text>}
          {!met && <Hint key={goal.id}>{goal.hint}</Hint>}
          <ProgressBar value={done.length} max={GOALS.length} label="Goals met" />
          <Select
            label="Choose a goal (starts from the normal gene)" value={goal.id} onChange={chooseGoal}
            options={GOALS.map((g, i) => ({ value: g.id, label: `${i + 1}. ${g.name}${done.includes(g.id) ? " (met)" : ""}` }))}
          />
        </Stack>
      </Card>
      <Card title={KINDS[r.kind].label} note={r.net.length ? r.net.map(describe).join("; ") : "No changes yet"}>
        <Stack gap="sm">
          <Stats
            items={[
              { label: "Protein length", value: r.protein.length, note: "normal 147", tone: r.protein.length === PROTEIN.length ? "neutral" : "bad" },
              { label: "Amino acids changed", value: r.wrong, tone: r.wrong ? "warn" : "neutral" },
            ]}
          />
          <Text>{explain(r)}</Text>
          {variant && <Feedback tone="info" title={variant.name}>{variant.text}</Feedback>}
          <Row gap="sm">
            {changeAt >= 0 && Math.floor(changeAt / PAGE) !== page && <Button size="sm" onClick={() => goToGroup(changeAt)}>Go to the change</Button>}
            {stopGroup >= 0 && Math.floor(stopGroup / PAGE) !== page && <Button size="sm" onClick={() => goToGroup(stopGroup)}>Go to the stop codon</Button>}
            {r.net.length > 0 && (
              <Button
                size="sm" variant="quiet"
                onClick={() => askBlitz(`In the human beta-globin gene I made this change: ${r.net.map(describe).join("; ")}. ${explain(r)} What would this do to haemoglobin in red blood cells, and why?`)}
              >
                Ask about this change
              </Button>
            )}
          </Row>
        </Stack>
      </Card>
      <CodonTable />
    </Stack>
  )
  return <Split main={main} side={side} />
}

// ------------------------------------------------------------ Predict

const NORMAL = analyse([])

function Predict() {
  const [state, setState] = useSaved<{ seed: number; at: number; answers: string[] }>("hbb-predict", { seed: 1, at: 0, answers: [] })
  const { record } = useAttempts()
  const cases = useMemo(() => makeCases(state.seed), [state.seed])
  const score = cases.filter((c, i) => state.answers[i] === c.kind).length
  const current = cases[state.at]

  if (!current) {
    return (
      <Results
        score={score} outOf={cases.length}
        items={cases.map((c, i) => {
          const net = analyse([c.edit]).net[0]
          return { label: net ? describe(net) : "", right: state.answers[i] === c.kind, detail: `${KINDS[c.kind].label}: ${KINDS[c.kind].meaning}` }
        })}
        onRetry={() => setState({ seed: state.seed + 1, at: 0, answers: [] })}
      />
    )
  }

  const r = analyse([current.edit])
  const net = r.net[0]
  const answer = state.answers[state.at]
  const answered = answer !== undefined
  const right = answer === current.kind
  const from = clamp(Math.floor(current.edit.at / 3) - 1, 0, 144)
  const last = state.at === cases.length - 1
  const advance = () => {
    if (last) record({ score, outOf: cases.length, label: "Predict the effect" })
    setState({ ...state, at: state.at + 1 })
  }

  return (
    <Split
      main={
        <Stack>
          <Text>{`Case ${state.at + 1} of ${cases.length}. ${net ? describe(net) : ""}. What does it do to the protein?`}</Text>
          <Stage width={W} height={286} label="Four codons before and after the mutation">
            <text x={6} y={14} fontSize={15} fontWeight={600} fill={colour("text")}>Before</text>
            {NORMAL.groups.slice(from, from + 4).map((g, k) => (
              <CodonView key={g.at} g={g} cells={NORMAL.cells} x={6 + k * 120} y={18} />
            ))}
            <text x={6} y={156} fontSize={15} fontWeight={600} fill={colour("text")}>After</text>
            {r.groups.slice(from, from + 4).map((g, k) => (
              <CodonView key={g.at} g={g} cells={r.cells} x={6 + k * 120} y={162} hide={!answered} />
            ))}
          </Stage>
          <Columns min={130} gap="sm">
            {CHOICES.map((k) => (
              <Button key={k} pressed={answer === k} disabled={answered} onClick={() => setState({ ...state, answers: [...state.answers.slice(0, state.at), k] })}>
                {KINDS[k].label}
              </Button>
            ))}
          </Columns>
          {answered && <Overview r={r} />}
        </Stack>
      }
      side={
        <Stack>
          <ProgressBar value={state.answers.length} max={cases.length} label="Cases answered" />
          {answered ? (
            <Feedback tone={right ? "right" : "wrong"} title={right ? KINDS[current.kind].label : `This one is ${KINDS[current.kind].label.toLowerCase()}`}>
              {`${right ? "" : `${KINDS[answer as Kind]?.label ?? "Your answer"} would mean that ${KINDS[answer as Kind]?.meaning ?? "something else happens"}. `}${explain(r)}`}
            </Feedback>
          ) : (
            <Text muted>Read the changed codon in the codon table before you choose.</Text>
          )}
          {answered && <Button variant="primary" onClick={advance}>{last ? "See result" : "Next case"}</Button>}
          <CodonTable />
        </Stack>
      }
    />
  )
}

export default function Lab() {
  return (
    <Stack>
      <Tabs
        tabs={[
          { id: "mutate", label: "Mutate", content: <Mutate /> },
          { id: "predict", label: "Predict", content: <Predict /> },
        ]}
      />
    </Stack>
  )
}

// ------------------------------------------------------------ Checks

const same = (what: string, got: unknown, want: unknown): true | string =>
  got === want ? true : `${what}: expected ${String(want)}, got ${String(got)}`
const firstFault = (results: (true | string)[]): true | string => results.find((x) => x !== true) ?? true
const goalPasses = (id: string, edits: Edit[]) => GOALS.find((g) => g.id === id)?.test(analyse(edits)) ?? "no such goal"

export const checks: Check[] = [
  {
    name: "Normal gene gives the known protein",
    run: () => firstFault([
      same("gene length", CDS.length, 444),
      same("codons in the table", Object.keys(CODE).length, 64),
      same("stop codons", Object.values(CODE).filter((a) => a === "*").length, 3),
      same("protein", analyse([]).protein, PROTEIN),
      same("length", analyse([]).protein.length, 147),
      same("stop codon", analyse([]).stopCodon, 148),
      same("kind", analyse([]).kind, "normal"),
    ]),
  },
  {
    name: "Known variants give their known proteins",
    run: () => firstFault(Object.entries(VARIANTS).flatMap(([key, v]) => {
      const [kind, at, base] = key.split(" ")
      const r = analyse([{ kind: kind as Edit["kind"], at: Number(at), base: base ?? "" }])
      const place = Number(v.protein.slice(1))
      return [
        same(`${key} length`, r.protein.length, v.length),
        same(`${key} is recognised`, variantOf(r)?.name, v.name),
        v.protein ? same(`${key} amino acid`, r.protein.charAt(place - 1), v.protein.charAt(0)) : true,
      ]
    })),
  },
  {
    name: "Every goal can be met and is not met at the start",
    run: () => firstFault(GOALS.flatMap((g) => [
      same(`${g.id} solved`, g.test(analyse(g.solution)), true),
      same(`${g.id} untouched`, g.test(analyse([])), false),
    ])),
  },
  {
    name: "Other right answers pass and near misses fail",
    run: () => firstFault([
      same("Trp 16 to stop", goalPasses("early", [swap(46, "A")]), true),
      same("Arg AGG to CGG", goalPasses("first", [swap(90, "C")]), true),
      same("HbC is not sickle cell", goalPasses("sickle", [swap(18, "A")]), false),
      same("late stop is not early", goalPasses("early", [swap(437, "A")]), false),
      same("third base is not first", goalPasses("first", [swap(8, "C")]), false),
      same("Glu to Val is not similar", goalPasses("same", [swap(19, "T")]), false),
      same("a swap is not a frameshift", goalPasses("frame", [swap(19, "T")]), false),
      same("a deletion alone is not a rescue", goalPasses("rescue", [{ kind: "delete", at: 24, base: "" }]), false),
    ]),
  },
  {
    name: "Frameshift from deleting base 20",
    run: () => {
      const r = analyse([{ kind: "delete", at: 19, base: "" }])
      return firstFault([
        same("kind", r.kind, "frameshift"),
        same("protein", r.protein, "MVHLTPGRSLPLLPCGAR"),
        same("wrong", r.wrong, 12),
        same("stop codon", r.stopCodon, 19),
      ])
    },
  },
  {
    name: "An insertion after the new stop does not bring the frame back",
    run: () => {
      const late = analyse([{ kind: "delete", at: 19, base: "" }, { kind: "insert", at: 60, base: "A" }])
      const early = analyse([{ kind: "delete", at: 24, base: "" }, { kind: "insert", at: 30, base: "A" }])
      return firstFault([
        same("late insertion", late.kind, "frameshift"), same("says it is not reached", explain(late).includes("never reaches it"), true),
        same("early insertion", early.kind, "inframe"), same("early length", early.protein.length, 147),
      ])
    },
  },
  {
    name: "Losing the stop codon adds 21 amino acids",
    run: () => {
      const r = analyse([swap(441, "C")])
      return firstFault([same("kind", r.kind, "stoploss"), same("length", r.protein.length, 168), same("stop to stop", analyse([swap(443, "G")]).kind, "silent")])
    },
  },
  {
    name: "Start codon rules",
    run: () => firstFault([
      same("swap in ATG", analyse([swap(2, "A")]).kind, "nostart"),
      same("no protein", analyse([swap(2, "A")]).protein, ""),
      same("AATG still has a start", analyse([{ kind: "insert", at: 0, base: "A" }]).kind, "silent"),
    ]),
  },
  {
    name: "Swapping back restores the normal gene",
    run: () => firstFault([
      same("swap back", analyse([swap(19, "T"), swap(19, "A")]).net.length, 0),
      same("remove an inserted base", analyse([{ kind: "insert", at: 30, base: "G" }, { kind: "delete", at: 31, base: "" }]).net.length, 0),
    ]),
  },
  {
    name: "Prediction sets are complete and correctly marked",
    run: () => {
      for (let seed = 1; seed <= 12; seed++) {
        const cases = makeCases(seed)
        if (cases.length !== 8) return `seed ${seed}: expected 8 cases, got ${cases.length}`
        const bad = cases.find((c) => analyse([c.edit]).kind !== c.kind)
        if (bad) return `seed ${seed}: expected ${bad.kind}, got ${analyse([bad.edit]).kind}`
      }
      return true
    },
  },
  {
    name: "Many changes stay within possible limits",
    run: () => {
      for (const at of [0, 3, 200, 436]) {
        for (const kind of ["insert", "delete"] as const) {
          for (let n = 1; n <= MAX_CHANGES; n++) {
            const r = analyse(Array.from({ length: n }, (): Edit => ({ kind, at, base: "C" })))
            if (r.protein.length > 174) return `${n} ${kind} at ${at}: expected at most 174 amino acids, got ${r.protein.length}`
            if (r.net.length !== n) return `${n} ${kind} at ${at}: expected ${n} changes, got ${r.net.length}`
            if (/undefined|NaN/.test(explain(r))) return `${n} ${kind} at ${at}: expected a clean explanation, got ${explain(r)}`
          }
        }
      }
      return true
    },
  },
]