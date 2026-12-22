import { useEffect, useState } from "react"
import {
  Stack, Row, Split, Columns, Card, Heading, Text, Button, Select, Segmented, CodeEditor, Code,
  Table, Timer, Feedback, Results, Stats, Disclosure, Badge, askBlitz, openDatabase,
  useSaved, useAttempts, type QueryResult, type Check,
} from "blitz"

const DURATION = 30 * 60
const TABLES = ["wards", "doctors", "patients", "admissions", "prescriptions"]

const SETUP = `
CREATE TABLE wards (ward_id INTEGER PRIMARY KEY, name TEXT, floor INTEGER, beds INTEGER);
CREATE TABLE doctors (doctor_id INTEGER PRIMARY KEY, name TEXT, specialty TEXT, supervisor_id INTEGER);
CREATE TABLE patients (patient_id INTEGER PRIMARY KEY, name TEXT, born TEXT, city TEXT);
CREATE TABLE admissions (admission_id INTEGER PRIMARY KEY, patient_id INTEGER, ward_id INTEGER, doctor_id INTEGER, admitted TEXT, discharged TEXT, reason TEXT);
CREATE TABLE prescriptions (prescription_id INTEGER PRIMARY KEY, admission_id INTEGER, drug TEXT, doses INTEGER, cost_per_dose REAL);
INSERT INTO wards VALUES (1,'Ash',1,12),(2,'Birch',1,8),(3,'Cedar',2,10),(4,'Dogwood',2,6),(5,'Elm',3,4);
INSERT INTO doctors VALUES (1,'Amara Okafor','Cardiology',NULL),(2,'Ben Hughes','Cardiology',1),(3,'Chen Wei','Respiratory',NULL),
(4,'Dana Levy','Respiratory',3),(5,'Elif Demir','Orthopaedics',NULL),(6,'Farid Rahimi','Orthopaedics',5),
(7,'Grace Mensah','Geriatrics',NULL),(8,'Hugo Silva','Cardiology',1);
INSERT INTO patients VALUES (1,'Nora Quinn','1948-03-12','Larkfield'),(2,'Omar Haddad','1985-11-02','Millbrook'),
(3,'Priya Nair','1992-07-21','Larkfield'),(4,'Rosa Marin','1939-01-30','Eastwick'),(5,'Sam Carter','2001-05-17','Millbrook'),
(6,'Tomas Novak','1956-09-08','Larkfield'),(7,'Uma Patel','1970-12-25','Eastwick'),(8,'Victor Adeyemi','1944-06-03','Millbrook'),
(9,'Wendy Zhou','1998-02-14','Larkfield'),(10,'Xavier Dubois','1963-04-09','Northby'),(11,'Yusuf Kaya','1951-10-19','Larkfield'),
(12,'Zoe Brennan','1979-08-27','Northby'),(13,'Ivy Walsh','2004-03-03','Eastwick');
INSERT INTO admissions VALUES
(1,1,1,1,'2026-01-05','2026-01-12','Heart failure'),(2,2,2,3,'2026-01-18','2026-01-21','Asthma'),
(3,3,3,5,'2026-02-02','2026-02-04','Fractured wrist'),(4,4,1,2,'2026-02-10','2026-02-24','Arrhythmia'),
(5,5,3,6,'2026-03-01','2026-03-03','Fractured ankle'),(6,6,2,4,'2026-03-15','2026-03-22','Pneumonia'),
(7,1,1,1,'2026-04-02','2026-04-09','Heart failure'),(8,7,4,3,'2026-04-20','2026-04-23','Asthma'),
(9,8,2,3,'2026-05-06','2026-05-16','Pneumonia'),(10,9,5,5,'2026-05-28','2026-05-29','Knee injury'),
(11,10,1,8,'2026-06-11','2026-06-15','Chest pain'),(12,11,4,2,'2026-07-03','2026-07-08','Chest pain'),
(13,4,2,4,'2026-08-14','2026-08-23','Pneumonia'),(14,1,1,2,'2026-09-09',NULL,'Heart failure'),
(15,6,2,3,'2026-09-20',NULL,'Pneumonia'),(16,8,4,1,'2026-10-01',NULL,'Arrhythmia'),
(17,2,3,6,'2026-10-04',NULL,'Fractured hip'),(18,11,1,8,'2026-10-08',NULL,'Arrhythmia');
INSERT INTO prescriptions VALUES (1,1,'Furosemide',14,0.2),(2,1,'Bisoprolol',7,0.15),(3,2,'Salbutamol',6,1.5),
(4,3,'Paracetamol',8,0.1),(5,4,'Bisoprolol',14,0.15),(6,4,'Apixaban',28,0.95),(7,6,'Amoxicillin',21,0.3),
(8,6,'Paracetamol',20,0.1),(9,7,'Furosemide',14,0.2),(10,8,'Salbutamol',8,1.5),(11,9,'Amoxicillin',30,0.3),
(12,10,'Ibuprofen',3,0.12),(13,11,'Aspirin',4,0.05),(14,12,'Aspirin',5,0.05),(15,13,'Doxycycline',10,0.4),
(16,14,'Furosemide',20,0.2),(17,15,'Amoxicillin',15,0.3),(18,16,'Apixaban',12,0.95),(19,17,'Paracetamol',16,0.1);
`
// A second data set used only for marking, so typed-in values do not score.
const HIDDEN = SETUP + `
INSERT INTO wards VALUES (6,'Hazel',3,14);
INSERT INTO doctors VALUES (9,'Iris Bello','Cardiology',1),(10,'Jon Park','Geriatrics',7);
INSERT INTO patients VALUES (14,'Aaron Blake','1935-02-02','Larkfield'),(15,'Bea Stone','1947-08-08','Millbrook');
INSERT INTO admissions VALUES (19,14,1,2,'2026-10-09',NULL,'Heart failure'),
(20,14,2,3,'2026-04-30','2026-05-04','Pneumonia'),(21,14,1,9,'2026-02-15','2026-02-18','Chest pain'),
(22,14,3,5,'2026-04-01','2026-04-03','Knee injury'),(23,14,5,6,'2026-06-30','2026-07-02','Fractured wrist');
INSERT INTO prescriptions VALUES (20,19,'Apixaban',40,0.95),(21,20,'Amoxicillin',9,0.3);
`

const SCHEMA = `wards(ward_id, name, floor, beds)
doctors(doctor_id, name, specialty,
        supervisor_id -> doctors)
patients(patient_id, name, born, city)
admissions(admission_id, patient_id,
        ward_id, doctor_id, admitted,
        discharged, reason)
prescriptions(prescription_id,
        admission_id, drug, doses,
        cost_per_dose)`

type Method = [string, RegExp]
type Q = {
  title: string; marks: number; task: string; model: string; why: string
  ordered?: boolean; write?: "UPDATE" | "INSERT"; method: Method[]
}
const WHERE: Method = ["filters with WHERE", /\bWHERE\b/]
const ORDER: Method = ["sorts with ORDER BY", /\bORDER\s+BY\b/]
const JOIN: Method = ["joins tables", /\bJOIN\b|\bFROM\s+\w+(\s+(AS\s+)?\w+)?\s*,/]
const GROUP: Method = ["groups with GROUP BY", /\bGROUP\s+BY\b/]
const HAVING: Method = ["filters groups with HAVING", /\bHAVING\b/]
const LEFT: Method = ["keeps unmatched rows with an outer join", /\b(LEFT|RIGHT|FULL)\s+(OUTER\s+)?JOIN\b/]
const NULLTEST: Method = ["tests for NULL with IS NULL", /\bIS\s+NULL\b/]
const SUB: Method = ["uses a subquery", /\(\s*SELECT\b/]

const PAPERS: Record<"A" | "B", Q[]> = {
  A: [
    { title: "Local patients", marks: 2, ordered: true, method: [WHERE, ORDER],
      task: "Show the name and born date of every patient who lives in Larkfield, oldest first.",
      model: "SELECT name, born\nFROM patients\nWHERE city = 'Larkfield'\nORDER BY born;",
      why: "The oldest person has the earliest date of birth, so ascending order is right. Dates written YYYY-MM-DD sort correctly as text." },
    { title: "Still in hospital", marks: 2, method: [WHERE, NULLTEST],
      task: "Show patient_id, ward_id and admitted for every admission that has not ended yet.",
      model: "SELECT patient_id, ward_id, admitted\nFROM admissions\nWHERE discharged IS NULL;",
      why: "NULL means unknown, so discharged = NULL is never true. Only IS NULL finds missing values." },
    { title: "Respiratory patients", marks: 3, method: [JOIN, ["removes repeats", /\bDISTINCT\b|\bGROUP\s+BY\b|\bEXISTS\b|\bIN\s*\(/]],
      task: "Show the name of each patient who has had an admission under a Respiratory doctor. List each patient once.",
      model: "SELECT DISTINCT p.name\nFROM patients p\nJOIN admissions a ON a.patient_id = p.patient_id\nJOIN doctors d ON d.doctor_id = a.doctor_id\nWHERE d.specialty = 'Respiratory';",
      why: "A join gives one row per matching admission, so a patient seen twice appears twice unless you remove repeats." },
    { title: "Common reasons", marks: 4, ordered: true, method: [GROUP, HAVING, ORDER],
      task: "For each reason with at least 2 admissions, show the reason and the number of admissions. Most frequent first, then reason A to Z.",
      model: "SELECT reason, COUNT(*) AS total\nFROM admissions\nGROUP BY reason\nHAVING COUNT(*) >= 2\nORDER BY total DESC, reason;",
      why: "WHERE filters rows before grouping. A condition on a count has to go in HAVING, which filters the groups." },
    { title: "Ward occupancy", marks: 4, method: [LEFT, GROUP, NULLTEST],
      task: "Show every ward's name and how many patients are in it now. Wards with nobody in them must show 0.",
      model: "SELECT w.name, COUNT(a.admission_id)\nFROM wards w\nLEFT JOIN admissions a\n  ON a.ward_id = w.ward_id AND a.discharged IS NULL\nGROUP BY w.ward_id, w.name;",
      why: "The NULL test belongs in ON. In WHERE it drops a ward whose stays have all ended. COUNT(a.admission_id) ignores the empty row that COUNT(*) would count as 1." },
    { title: "Supervisors", marks: 3, method: [JOIN],
      task: "For each doctor who has a supervisor, show the doctor's name, then the supervisor's name.",
      model: "SELECT d.name, s.name\nFROM doctors d\nJOIN doctors s ON s.doctor_id = d.supervisor_id;",
      why: "A self join uses one table twice under two aliases. An inner join leaves out doctors with no supervisor." },
    { title: "Never admitted", marks: 3, method: [["looks for a missing match", /\bNOT\s+(IN|EXISTS)\b|\bLEFT\s+(OUTER\s+)?JOIN\b|\bEXCEPT\b/]],
      task: "Show the name of every patient who has never been admitted.",
      model: "SELECT p.name\nFROM patients p\nLEFT JOIN admissions a ON a.patient_id = p.patient_id\nWHERE a.admission_id IS NULL;",
      why: "This is an anti-join: keep every patient, then keep only those with no matching admission. NOT EXISTS also works." },
    { title: "Costliest drugs", marks: 4, ordered: true, method: [["adds with SUM", /\bSUM\s*\(/], GROUP, ["keeps the top rows with LIMIT", /\bLIMIT\b/]],
      task: "Show the three drugs with the highest total cost (doses × cost_per_dose over all prescriptions). Show drug and total to 2 decimal places, highest first.",
      model: "SELECT drug, ROUND(SUM(doses * cost_per_dose), 2) AS total\nFROM prescriptions\nGROUP BY drug\nORDER BY total DESC\nLIMIT 3;",
      why: "Multiply in each row, add within each drug, then sort the totals and keep three." },
    { title: "Change of doctor", marks: 3, write: "UPDATE", method: [WHERE, NULLTEST],
      task: "Dr Hugo Silva (doctor_id 8) is taking over from Dr Ben Hughes (doctor_id 2). Move Ben's unfinished admissions to Hugo. Finished admissions must not change.",
      model: "UPDATE admissions\nSET doctor_id = 8\nWHERE doctor_id = 2 AND discharged IS NULL;",
      why: "Without both conditions the UPDATE rewrites history, or every row in the table." },
  ],
  B: [
    { title: "Larger wards", marks: 2, ordered: true, method: [WHERE, ORDER],
      task: "Show name and beds for wards with at least 8 beds, most beds first.",
      model: "SELECT name, beds\nFROM wards\nWHERE beds >= 8\nORDER BY beds DESC;",
      why: "At least 8 includes 8, so use >=. DESC puts the largest first." },
    { title: "Spring admissions", marks: 2, method: [WHERE, ["tests a date range", /\bBETWEEN\b|>=|<|\bLIKE\b|\bSTRFTIME\b/]],
      task: "Show admission_id and reason for admissions that began from 1 April to 30 June 2026, both days included.",
      model: "SELECT admission_id, reason\nFROM admissions\nWHERE admitted BETWEEN '2026-04-01' AND '2026-06-30';",
      why: "BETWEEN includes both ends. Dates must be quoted and written YYYY-MM-DD." },
    { title: "Current patient list", marks: 3, ordered: true, method: [JOIN, NULLTEST],
      task: "For everyone in hospital now, show the patient's name and the ward's name, sorted by patient name.",
      model: "SELECT p.name, w.name\nFROM admissions a\nJOIN patients p ON p.patient_id = a.patient_id\nJOIN wards w ON w.ward_id = a.ward_id\nWHERE a.discharged IS NULL\nORDER BY p.name;",
      why: "admissions links patients to wards, so start there and join each side on its key." },
    { title: "Workload by specialty", marks: 4, method: [LEFT, GROUP, ["counts rows", /\bCOUNT\s*\(/]],
      task: "For every specialty, show the specialty and the number of admissions its doctors have handled. A specialty with none must show 0.",
      model: "SELECT d.specialty, COUNT(a.admission_id)\nFROM doctors d\nLEFT JOIN admissions a ON a.doctor_id = d.doctor_id\nGROUP BY d.specialty;",
      why: "Start from doctors and use a left join so a specialty with no admissions survives. Count a column from admissions so that it counts 0." },
    { title: "Length of stay", marks: 4, method: [JOIN, ["averages with AVG", /\bAVG\s*\(/], GROUP],
      task: "Using finished admissions only, show each ward's name and its average length of stay in days, to 1 decimal place.",
      model: "SELECT w.name,\n  ROUND(AVG(julianday(a.discharged) - julianday(a.admitted)), 1)\nFROM wards w\nJOIN admissions a ON a.ward_id = w.ward_id\nWHERE a.discharged IS NOT NULL\nGROUP BY w.ward_id, w.name;",
      why: "Subtracting julianday values gives days. Average the differences first, then round once." },
    { title: "Repeat patients", marks: 4, ordered: true, method: [JOIN, GROUP, HAVING],
      task: "For patients admitted more than once, show name and number of admissions. Most admissions first, then name A to Z.",
      model: "SELECT p.name, COUNT(*) AS stays\nFROM patients p\nJOIN admissions a ON a.patient_id = p.patient_id\nGROUP BY p.patient_id, p.name\nHAVING COUNT(*) > 1\nORDER BY stays DESC, p.name;",
      why: "Group by the key, not only the name, because two people can share a name. The second sort column settles ties." },
    { title: "Above-average courses", marks: 3, method: [SUB, ["averages with AVG", /\bAVG\s*\(/]],
      task: "Show prescription_id, drug and doses for prescriptions with more doses than the average prescription.",
      model: "SELECT prescription_id, drug, doses\nFROM prescriptions\nWHERE doses > (SELECT AVG(doses) FROM prescriptions);",
      why: "An aggregate cannot sit directly in WHERE. A subquery works out the average first." },
    { title: "Latest admission", marks: 4, method: [JOIN, ["finds the latest date", /\bMAX\s*\(|\bORDER\s+BY\b|\bNOT\s+EXISTS\b/], SUB],
      task: "For each patient who has been admitted, show name, admitted and reason of their most recent admission only.",
      model: "SELECT p.name, a.admitted, a.reason\nFROM patients p\nJOIN admissions a ON a.patient_id = p.patient_id\nWHERE a.admitted = (SELECT MAX(x.admitted)\n  FROM admissions x\n  WHERE x.patient_id = p.patient_id);",
      why: "A correlated subquery finds the latest date for the patient in the current row. The outer query then picks up the reason from that same row." },
    { title: "New admission", marks: 2, write: "INSERT", method: [],
      task: "Record admission_id 30: Zoe Brennan (patient 12), Elm ward (ward 5), Dr Grace Mensah (doctor 7), admitted 12 October 2026, reason 'Fall', not yet discharged.",
      model: "INSERT INTO admissions\n  (admission_id, patient_id, ward_id, doctor_id, admitted, discharged, reason)\nVALUES (30, 12, 5, 7, '2026-10-12', NULL, 'Fall');",
      why: "A missing discharge date is NULL, written without quotes. 'NULL' or '' would store text." },
  ],
}

type Run = (sql: string) => QueryResult
type Mark = { score: number; notes: string[] }

function bare(sql: string) {
  return sql
    .replace(/'(?:[^']|'')*'|"[^"]*"|--[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === "'" ? "''" : m[0] === '"' ? "x" : " "))
    .replace(/[;\s]+$/, "")
    .trim()
    .toUpperCase()
}

// Runs one statement and then undoes it, so the data never changes.
function attempt(run: Run, q: Q, sql: string): QueryResult {
  const code = bare(sql)
  const fail = (error: string): QueryResult => ({ columns: [], rows: [], changed: 0, error })
  if (!code) return fail("There is no statement to run.")
  if (code.includes(";")) return fail("Write one statement only.")
  const first = code.replace(/^[(\s]+/, "").split(/[\s(]/)[0]
  if (q.write ? first !== q.write : first !== "SELECT" && first !== "WITH")
    return fail(`This question needs ${q.write ? "an " + q.write : "a SELECT"} statement.`)
  run("BEGIN")
  const result = run(sql)
  const out = result.error || !q.write ? result : { ...run("SELECT * FROM admissions ORDER BY admission_id"), changed: result.changed }
  run("ROLLBACK")
  return out
}

type Rows = QueryResult["rows"]
const rowKey = (row: Rows[number]) => JSON.stringify(row.map((v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v)))
const looseKey = (row: Rows[number]) => row.map((v) => rowKey([v])).sort().join()

// Which columns of the answer, in which order, give the expected rows.
function findColumns(want: Rows, got: Rows): number[] | null {
  if (!want.length || want.length !== got.length) return null
  const n = want[0].length
  const col = (rows: Rows, i: number) => rows.map((r) => rowKey([r[i]])).sort().join()
  const target = want.map(rowKey).sort().join()
  const search = (picked: number[]): number[] | null => {
    if (picked.length === n)
      return got.map((r) => rowKey(picked.map((i) => r[i]))).sort().join() === target ? picked : null
    for (let i = 0; i < got[0].length; i++) {
      if (picked.includes(i) || col(got, i) !== col(want, picked.length)) continue
      const found = search([...picked, i])
      if (found) return found
    }
    return null
  }
  return search([])
}

function compare(want: Rows, got: Rows, ordered: boolean) {
  const picks = findColumns(want, got)
  if (!picks) return null
  return {
    columns: got[0].length === want[0].length && picks.every((p, i) => p === i),
    order: !ordered || got.map((r) => rowKey(picks.map((i) => r[i]))).join() === want.map(rowKey).join(),
  }
}

function markAnswer(q: Q, sql: string, shown: Run, hidden: Run): Mark {
  if (!bare(sql)) return { score: 0, notes: ["Left blank."] }
  const a = attempt(shown, q, sql)
  if (a.error) return { score: 0, notes: [`Did not run: ${a.error}`] }
  const x = compare(attempt(shown, q, q.model).rows, a.rows, !!q.ordered)
  const y = compare(attempt(hidden, q, q.model).rows, attempt(hidden, q, sql).rows, !!q.ordered)
  const met = q.method.filter(([, re]) => re.test(bare(sql)))
  const method = Math.min(met.length, Math.floor(q.marks / 2))
  const methodNote = method ? `Method marks (${method}): ${met.map((m) => m[0]).join(", ")}.` : "No method marks."
  if (!x || !y || (q.write && !(x.columns && y.columns))) {
    const what = x ? "Right on the data you can see, but wrong on other data. Don't rely on values read from the tables."
      : q.write ? "The table does not end up as it should." : "Wrong rows or values."
    return { score: method, notes: [what, methodNote] }
  }
  const columns = x.columns && y.columns
  const order = x.order && y.order && (!q.ordered || /\bORDER\s+BY\b/.test(bare(sql)))
  const notes: string[] = []
  if (!columns) notes.push("−1: extra columns, or columns in the wrong order.")
  if (!order) notes.push("−1: rows are not sorted as asked.")
  if (!notes.length) notes.push("Correct.")
  return { score: Math.max(q.marks - (columns ? 0 : 1) - (order ? 0 : 1), method), notes }
}

const total = (qs: Q[]) => qs.reduce((s, q) => s + q.marks, 0)
const grade = (percent: number) => (percent >= 70 ? "Distinction" : percent >= 60 ? "Merit" : percent >= 40 ? "Pass" : "Fail")

type Exam = {
  paper: "A" | "B"; sitting: number; started: boolean; timeUp: boolean; at: number
  answers: string[]; flags: boolean[]; fixes: string[]; results: Mark[] | null
}
const fresh = (paper: "A" | "B", sitting: number): Exam => ({
  paper, sitting, started: false, timeUp: false, at: 0,
  answers: PAPERS[paper].map(() => ""), flags: PAPERS[paper].map(() => false), fixes: [], results: null,
})

type Data = { shown: Run; hidden: Run; tables: Record<string, QueryResult> }

// Opens both databases after the screen has drawn. They are only queried from effects and button presses.
function useExamData() {
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let gone = false
    const open: { close: () => void }[] = []
    const closeAll = () => open.splice(0).forEach((d) => d.close())
    const start = async () => {
      const a = await openDatabase(SETUP)
      open.push(a)
      const b = await openDatabase(HIDDEN)
      open.push(b)
      if (gone) return closeAll()
      const tables = Object.fromEntries(TABLES.map((t) => [t, a.run(`SELECT * FROM ${t}`)]))
      setData({ shown: (s) => a.run(s), hidden: (s) => b.run(s), tables })
    }
    start().catch((e) => {
      if (!gone) setFailed(String(e))
    })
    return () => {
      gone = true
      closeAll()
    }
  }, [])
  return { data, failed }
}

function Output({ out, other, tone }: { out: QueryResult; other?: Rows; tone?: "bad" | "warn" | "brand" }) {
  if (out.error) return <Feedback tone="wrong" title="Did not run">{out.error}</Feedback>
  if (!out.rows.length) return <Text muted>No rows.</Text>
  const seen = other ? new Set(other.map(looseKey)) : null
  return (
    <Table
      columns={out.columns.map((c, i) => ({ key: `c${i}`, label: c }))}
      rows={out.rows.map((r) => Object.fromEntries(r.map((v, i) => [`c${i}`, v === null ? "NULL" : String(v)])))}
      highlight={(i) => (seen && !seen.has(looseKey(out.rows[i])) ? tone : undefined)}
      maxHeight={300}
    />
  )
}

export default function Lab() {
  const [exam, setExam] = useSaved<Exam>("sql-exam-v1", fresh("A", 1))
  const { attempts, record } = useAttempts()
  const { data, failed } = useExamData()
  const [output, setOutput] = useState<{ at: number; out: QueryResult } | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [table, setTable] = useState("admissions")
  const [checked, setChecked] = useState<{ at: number; sql: string; mark: Mark } | null>(null)
  const [compared, setCompared] = useState<{ key: string; mine: QueryResult; want: QueryResult } | null>(null)

  const qs = PAPERS[exam.paper]
  const at = exam.at
  const q = qs[at]
  const put = <T,>(list: T[], i: number, value: T, empty: T) =>
    qs.map((_, k) => (k === i ? value : list[k] ?? empty))

  const again = checked && checked.at === at ? checked : null
  const reviewing = !!exam.results
  const reviewSql = again ? again.sql : exam.answers[at]
  const reviewKey = `${exam.sitting}:${exam.paper}:${at}:${reviewSql}`

  useEffect(() => {
    if (data && reviewing)
      setCompared({ key: reviewKey, mine: attempt(data.shown, q, reviewSql), want: attempt(data.shown, q, q.model) })
  }, [data, reviewing, reviewKey])

  const submit = () => {
    if (!data || exam.results) return
    const results = qs.map((item, i) => markAnswer(item, exam.answers[i], data.shown, data.hidden))
    setExam((e) => ({ ...e, results, at: 0 }))
    setConfirm(false)
    record({ score: results.reduce((s, m) => s + m.score, 0), outOf: total(qs), label: `Paper ${exam.paper}` })
  }
  useEffect(() => {
    if (exam.timeUp && !exam.results && data) submit()
  }, [exam.timeUp, exam.results, data])

  const go = (i: number) => {
    setExam((e) => ({ ...e, at: i }))
    setChecked(null)
  }

  if (failed) return <Feedback tone="wrong" title="The database did not open">Close the lab and open it again. {failed}</Feedback>
  if (!data) return <Text muted>Loading the database.</Text>

  const reference = (
    <Card title="Database" note="The hospital and everyone in it are made up.">
      <Stack gap="sm">
        <Code code={SCHEMA} language="sql" />
        <Text size="sm" muted>
          Dates are text, 'YYYY-MM-DD'. discharged is NULL while the patient is still in. julianday(d) turns a date into a day number. ROUND(x, n) rounds to n places. Costs are in pounds.
        </Text>
        <Select label="Look at a table" value={table} onChange={setTable}
          options={TABLES.map((t) => ({ value: t, label: t }))} />
        <Output out={data.tables[table]} />
      </Stack>
    </Card>
  )

  if (exam.results) {
    const results = exam.results
    const score = results.reduce((s, m) => s + m.score, 0)
    const percent = Math.round((score / total(qs)) * 100)
    const next = exam.paper === "A" ? "B" : "A"
    const fix = exam.fixes[at] ?? exam.answers[at]
    const view = compared && compared.key === reviewKey ? compared : null
    const latest = again ? again.mark : results[at]
    const full = latest.score === q.marks
    const check = () => setChecked({ at, sql: fix, mark: markAnswer(q, fix, data.shown, data.hidden) })
    return (
      <Stack>
        <Results score={score} outOf={total(qs)}
          items={qs.map((item, i) => ({
            label: `${i + 1}. ${item.title} (${results[i].score}/${item.marks})`,
            right: results[i].score === item.marks,
            detail: results[i].notes.join(" "),
          }))}
          onRetry={() => { setExam(fresh(next, exam.sitting + 1)); setOutput(null); setChecked(null) }}>
          <Stats items={[
            { label: "Percentage", value: `${percent}%` },
            { label: "Grade", value: grade(percent), note: "Pass 40, merit 60, distinction 70", tone: percent >= 40 ? "good" : "bad" },
          ]} />
          {exam.timeUp && <Text>Time ran out, so the paper was submitted as it stood.</Text>}
          {attempts.length > 1 && (
            <Text size="sm" muted>Recent sittings: {attempts.slice(-5).map((a) => `${a.label} ${a.score}/${a.outOf}`).join(", ")}</Text>
          )}
          <Text size="sm" muted>Trying again starts Paper {next}.</Text>
        </Results>
        <Heading>Go through your script</Heading>
        <Row gap="sm">
          {qs.map((item, i) => (
            <Button key={i} size="sm" pressed={i === at} onClick={() => go(i)} label={`Review question ${i + 1}`}>
              {i + 1}{results[i].score === item.marks ? " ✓" : " ✗"}
            </Button>
          ))}
        </Row>
        <Split
          main={
            <Stack>
              <Text strong>{at + 1}. {q.task}</Text>
              <CodeEditor label="Your answer (edit it to correct it)" language="sql" rows={7} value={fix}
                onChange={(v) => setExam((e) => ({ ...e, fixes: qs.map((_, k) => (k === at ? v : e.fixes[k] ?? e.answers[k])) }))}
                onRun={check} />
              <Row gap="sm">
                <Button variant="primary" onClick={check}>Check correction</Button>
                <Button variant="quiet" onClick={() => askBlitz(
                  `SQL exam task: ${q.task}\nMy query:\n${fix || "(blank)"}\nModel answer:\n${q.model}\nExplain what is different about my query and why it matters.`)}>
                  Ask about this
                </Button>
              </Row>
              <Feedback tone={full ? "right" : latest.score ? "partial" : "wrong"}
                title={again ? `Correction would score ${again.mark.score}/${q.marks}. Your exam mark is unchanged.` : `${results[at].score}/${q.marks} in the exam`}>
                {latest.notes.join(" ")}
              </Feedback>
              <Disclosure title="Model answer">
                <Stack gap="sm">
                  <Code code={q.model} language="sql" />
                  <Text>{q.why}</Text>
                </Stack>
              </Disclosure>
            </Stack>
          }
          side={reference}
        />
        {view && (
          <Columns min={280}>
            <Stack gap="sm">
              <Text strong>{again ? "Your correction gives" : "Your answer gave"}</Text>
              <Output out={view.mine} other={full ? undefined : view.want.rows} tone="bad" />
            </Stack>
            <Stack gap="sm">
              <Text strong>{q.write ? "The table should be" : "Expected result"}</Text>
              <Output out={view.want} other={full || view.mine.error ? undefined : view.mine.rows} tone="warn" />
            </Stack>
          </Columns>
        )}
      </Stack>
    )
  }

  const blank = qs.filter((_, i) => !exam.answers[i]?.trim()).length
  const run = () => {
    setExam((e) => ({ ...e, started: true }))
    setOutput({ at, out: attempt(data.shown, q, exam.answers[at]) })
  }
  const out = output && output.at === at ? output.out : null

  return (
    <Stack>
      <Row justify="between" align="center">
        <Timer key={exam.sitting} seconds={DURATION} running={exam.started} saveAs={`sql-timer-${exam.sitting}`}
          onEnd={() => setExam((e) => ({ ...e, timeUp: true }))} />
        {!exam.started && (
          <Segmented label="Paper" value={exam.paper} onChange={(p) => { setExam(fresh(p as "A" | "B", exam.sitting)); setOutput(null) }}
            options={[{ value: "A", label: "Paper A" }, { value: "B", label: "Paper B" }]} />
        )}
        <Badge tone="brand">Paper {exam.paper}: {total(qs)} marks, 30 minutes</Badge>
      </Row>
      <Text muted>Answer every question in SQL. The clock starts when you type, and marks are shown after you submit.</Text>
      <Row gap="sm">
        {qs.map((_, i) => (
          <Button key={i} size="sm" pressed={i === at} onClick={() => go(i)}
            label={`Question ${i + 1}${exam.flags[i] ? ", flagged" : exam.answers[i]?.trim() ? ", answered" : ""}`}>
            {i + 1}{exam.flags[i] ? " ?" : exam.answers[i]?.trim() ? " •" : ""}
          </Button>
        ))}
      </Row>
      <Split
        main={
          <Stack>
            <Row justify="between">
              <Text strong>Question {at + 1} of {qs.length}</Text>
              <Badge>{q.marks} marks</Badge>
            </Row>
            <Text size="lg">{q.task}</Text>
            <CodeEditor label="Your SQL" language="sql" rows={8} value={exam.answers[at]} onRun={run}
              onChange={(v) => setExam((e) => ({ ...e, started: true, answers: put(e.answers, at, v, "") }))} />
            <Row gap="sm">
              <Button variant="primary" onClick={run}>Run</Button>
              <Button pressed={exam.flags[at]} onClick={() => setExam((e) => ({ ...e, flags: put(e.flags, at, !e.flags[at], false) }))}>Flag to revisit</Button>
              <Button disabled={at === 0} onClick={() => go(at - 1)}>Previous</Button>
              <Button disabled={at === qs.length - 1} onClick={() => go(at + 1)}>Next</Button>
            </Row>
            {out && q.write && !out.error && (
              <Text size="sm">Rows changed: {out.changed}. This is admissions after your statement, with new or changed rows coloured. The data is then put back.</Text>
            )}
            {out && <Output out={out} other={q.write ? data.tables.admissions.rows : undefined} tone="brand" />}
            {confirm ? (
              <Feedback tone="info" title="Submit the paper?">
                <Stack gap="sm">
                  <Text>Blank answers: {blank}. Flagged: {exam.flags.filter(Boolean).length}. You cannot change your mark after submitting.</Text>
                  <Row gap="sm">
                    <Button variant="primary" onClick={submit}>Submit now</Button>
                    <Button onClick={() => setConfirm(false)}>Keep working</Button>
                  </Row>
                </Stack>
              </Feedback>
            ) : (
              <Row justify="end"><Button onClick={() => setConfirm(true)}>Submit paper</Button></Row>
            )}
            <Disclosure title="Marking rules">
              <Text size="sm">
                Full marks need the right result, with the columns and order asked for. Extra or misordered columns lose 1 mark, and wrong sorting loses 1. A wrong result can earn method marks, up to half. A statement that does not run scores 0. Answers are also run on a second set of data.
              </Text>
            </Disclosure>
          </Stack>
        }
        side={reference}
      />
    </Stack>
  )
}

async function marked(q: Q, sql: string): Promise<Mark> {
  const a = await openDatabase(SETUP)
  const b = await openDatabase(HIDDEN)
  const result = markAnswer(q, sql, a.run, b.run)
  a.close()
  b.close()
  return result
}

async function expectScores(cases: [Q, string, number][]): Promise<true | string> {
  for (const [q, sql, want] of cases) {
    const got = await marked(q, sql)
    if (got.score !== want) return `${q.title}: expected ${want}, got ${got.score} (${got.notes.join(" ")}) for ${sql}`
  }
  return true
}

const [A1, A2, A3, , A5, , A7, , A9] = PAPERS.A

export const checks: Check[] = [
  {
    name: "Every model answer earns full marks",
    run: () => expectScores([...PAPERS.A, ...PAPERS.B].map((q): [Q, string, number] => [q, q.model, q.marks])),
  },
  {
    name: "Second data set changes every query answer",
    run: async () => {
      const a = await openDatabase(SETUP)
      const b = await openDatabase(HIDDEN)
      const same = [...PAPERS.A, ...PAPERS.B].filter((q) => !q.write && JSON.stringify(a.run(q.model).rows) === JSON.stringify(b.run(q.model).rows))
      a.close()
      b.close()
      return same.length ? `unchanged: ${same.map((q) => q.title).join(", ")}` : true
    },
  },
  {
    name: "Blank, broken and typed-in answers score nothing",
    run: () => expectScores([
      [A1, "", 0],
      [A1, "SELEC name FROM patients", 0],
      [A1, "DELETE FROM patients", 0],
      [A7, "SELECT 'Zoe Brennan' UNION SELECT 'Ivy Walsh'", 0],
    ]),
  },
  {
    name: "Typical mistakes lose marks",
    run: () => expectScores([
      [A1, "SELECT name, born FROM patients WHERE city = 'Larkfield'", 1],
      [A1, "SELECT born, name FROM patients WHERE city = 'Larkfield' ORDER BY born", 1],
      [A2, "SELECT patient_id, ward_id, admitted FROM admissions WHERE discharged = NULL", 1],
      [A3, "SELECT p.name FROM patients p JOIN admissions a ON a.patient_id=p.patient_id JOIN doctors d ON d.doctor_id=a.doctor_id WHERE d.specialty='Respiratory'", 1],
      [A5, "SELECT w.name, COUNT(a.admission_id) FROM wards w LEFT JOIN admissions a ON a.ward_id=w.ward_id WHERE a.discharged IS NULL GROUP BY w.ward_id", 2],
      [A5, "SELECT w.name, COUNT(*) FROM wards w LEFT JOIN admissions a ON a.ward_id=w.ward_id AND a.discharged IS NULL GROUP BY w.ward_id", 2],
      [A9, "UPDATE admissions SET doctor_id = 8 WHERE doctor_id = 2", 1],
    ]),
  },
  {
    name: "Other correct answers earn full marks",
    run: () => expectScores([
      [A5, "SELECT w.name, (SELECT COUNT(*) FROM admissions a WHERE a.ward_id = w.ward_id AND a.discharged IS NULL) FROM wards w", A5.marks],
      [A7, "SELECT name FROM patients p WHERE NOT EXISTS (SELECT 1 FROM admissions a WHERE a.patient_id = p.patient_id);", A7.marks],
    ]),
  },
  {
    name: "Running a change leaves the data as it was",
    run: async () => {
      const a = await openDatabase(SETUP)
      attempt(a.run, A9, A9.model)
      const n = a.run("SELECT COUNT(*) FROM admissions WHERE doctor_id = 8").rows[0][0]
      a.close()
      return n === 2 ? true : `expected 2 admissions for doctor 8, got ${n}`
    },
  },
  {
    name: "Both papers mark correctly in turn on the same databases",
    run: async () => {
      const a = await openDatabase(SETUP)
      const b = await openDatabase(HIDDEN)
      const all = [...PAPERS.A, ...PAPERS.B]
      const got = all.reduce((s, q) => s + markAnswer(q, q.model, a.run, b.run).score, 0)
      a.close()
      b.close()
      return got === total(all) ? true : `expected ${total(all)}, got ${got}`
    },
  },
]