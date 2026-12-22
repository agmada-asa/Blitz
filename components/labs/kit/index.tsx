/**
 * The lab kit's entry: everything a lab imports, bundled into one script by
 * `scripts/build-lab-kit.mjs` and put in each lab's sandboxed document.
 *
 * The components are Blitz's own (`components/ui`) with a small, fixed set of
 * props, so a lab looks and behaves like the rest of the app without being
 * able to restyle it. `lib/labs/api.d.ts` is the contract: `kit` is typed as
 * that whole module, so a missing or different component fails the typecheck.
 */
import * as React from "react"
import * as jsxRuntime from "react/jsx-runtime"

import * as controls from "./controls"
import * as data from "./data"
import * as database from "./database"
import * as interactive from "./interactive"
import * as layout from "./layout"
import * as runtime from "./runtime"
import * as study from "./study"
import { sameText } from "./text"
import * as tools from "./tools"

/** The module labs import as "blitz". */
const kit: typeof import("@/lib/labs/api") = {
  colour: layout.colour,
  Stack: layout.Stack,
  Row: layout.Row,
  Columns: layout.Columns,
  Split: layout.Split,
  Card: layout.Card,
  Heading: layout.Heading,
  Text: layout.Text,
  Maths: layout.Maths,
  Badge: layout.Badge,
  Divider: layout.Divider,
  Tabs: layout.Tabs,
  Disclosure: layout.Disclosure,
  Button: controls.Button,
  Slider: controls.Slider,
  NumberInput: controls.NumberInput,
  TextInput: controls.TextInput,
  TextArea: controls.TextArea,
  Select: controls.Select,
  Switch: controls.Switch,
  Checkbox: controls.Checkbox,
  Segmented: controls.Segmented,
  Question: study.Question,
  Feedback: study.Feedback,
  Hint: study.Hint,
  StepControls: study.StepControls,
  Timer: study.Timer,
  ProgressBar: study.ProgressBar,
  Goals: study.Goals,
  Stats: study.Stats,
  Results: study.Results,
  Table: data.Table,
  Chart: data.Chart,
  BarChart: data.BarChart,
  Code: data.Code,
  CodeEditor: data.CodeEditor,
  Stage: interactive.Stage,
  Handle: interactive.Handle,
  SortList: interactive.SortList,
  Buckets: interactive.Buckets,
  Passage: interactive.Passage,
  passageWords: interactive.passageWords,
  Timeline: interactive.Timeline,
  Diagram: interactive.Diagram,
  useSaved: runtime.useSaved,
  useAttempts: runtime.useAttempts,
  useTicker: runtime.useTicker,
  askBlitz: runtime.askBlitz,
  useDatabase: database.useDatabase,
  openDatabase: database.openDatabase,
  playNote: tools.playNote,
  shuffle: tools.shuffle,
  random: tools.random,
  clamp: tools.clamp,
  formatNumber: tools.formatNumber,
  formatMoney: tools.formatMoney,
  sameText,
}

/** The only modules a lab can import. */
const modules: Record<string, unknown> = { blitz: kit, react: React, "react/jsx-runtime": jsxRuntime }

/** A lab compiled to a CommonJS function body. */
type LabCode = (
  require: (name: string) => unknown,
  exports: runtime.LabModule,
  module: { exports: runtime.LabModule }
) => void

/** Starts the lab the document's next script passes in. */
;(window as unknown as { startBlitzLab: (code: LabCode) => void }).startBlitzLab = (code) =>
  runtime.startLab(() => {
    const labModule: { exports: runtime.LabModule } = { exports: {} }
    code(
      (name) => {
        if (!Object.hasOwn(modules, name)) throw new Error(`Labs can't import "${name}"`)
        return modules[name]
      },
      labModule.exports,
      labModule
    )
    return labModule.exports
  })
