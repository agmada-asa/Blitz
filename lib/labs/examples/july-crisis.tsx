import { useState } from "react"
import type { ReactNode } from "react"
import {
  Badge, BarChart, Button, Card, Columns, Disclosure, Feedback, Hint, Row, Split, Stack, Stage,
  StepControls, Text, askBlitz, clamp, colour, useSaved,
} from "blitz"
import type { Check, Colour } from "blitz"

type Power = "BRI" | "FRA" | "BEL" | "GER" | "AUS" | "RUS" | "SER"
type Kind = "support" | "threat" | "war"
type Move = { from: Power; to: Power; kind: Kind }
type StepId = "promise" | "note" | "backing" | "reply" | "answer" | "warn" | "mobilise" | "attack" | "france" | "belgium" | "join"
type EndingId = "settled" | "pledge" | "local" | "eastern" | "continental" | "general"
type World = {
  /** 0 at peace, 1 preparing, 2 mobilised, 3 at war */
  level: Record<Power, number>
  standing: Record<Power, number>
  moves: Move[]
  picks: Partial<Record<StepId, string>>
  ending: EndingId | null
}
type Option = { id: string; label: string; detail: string; moves: Move[]; does: (w: World) => string }
type Step = {
  power: Power
  date: string
  who: string
  ask: string
  when: (w: World) => boolean
  brief: (w: World) => string
  options: Option[]
  real: string
  what: string
  why: string
}

const POWERS: Record<Power, { name: string; x: number; y: number; w: number; side?: Colour; aims: string }> = {
  BRI: { name: "Britain", x: 85, y: 50, w: 144, side: 2, aims: "Wants no single power to dominate Europe or the Channel coast. It has understandings with France and Russia, but no treaty that forces it to fight." },
  FRA: { name: "France", x: 120, y: 320, w: 144, side: 2, aims: "Lost Alsace-Lorraine to Germany in 1871. Its alliance with Russia is its main protection against a stronger Germany." },
  BEL: { name: "Belgium", x: 190, y: 160, w: 116, aims: "Neutral, under a treaty of 1839 that the great powers signed. It lies on the easiest route from Germany into France." },
  GER: { name: "Germany", x: 370, y: 150, w: 150, side: 1, aims: "Fears being encircled by France and Russia, and expects Russia's army to be much stronger by 1917. Austria-Hungary is its one dependable great-power ally." },
  AUS: { name: "Austria-Hungary", x: 420, y: 275, w: 184, side: 1, aims: "An empire of many peoples. It sees Serbia, and Serbia's appeal to the South Slavs inside the empire, as a threat to its survival." },
  RUS: { name: "Russia", x: 560, y: 90, w: 140, side: 2, aims: "Sees itself as protector of the Balkan Slavs and wants influence there. It gave way over Bosnia in 1909 and does not want to do so again." },
  SER: { name: "Serbia", x: 530, y: 390, w: 140, aims: "Doubled in size in the Balkan Wars of 1912 and 1913, but is tired and short of supplies. It cannot beat Austria-Hungary without help." },
}
const IDS = Object.keys(POWERS) as Power[]
const LEVELS = ["At peace", "Preparing", "Mobilised", "At war"]
const HALF = 32
const START = 5

function add(w: World, changes: Partial<Record<Power, number>>) {
  for (const p of Object.keys(changes) as Power[]) w.standing[p] = clamp(w.standing[p] + (changes[p] ?? 0), 0, 10)
}
function set(w: World, levels: Partial<Record<Power, number>>) {
  for (const p of Object.keys(levels) as Power[]) w.level[p] = levels[p] ?? 0
}
const halted = (w: World) => w.picks.answer === "halt"
/** Whether Vienna stops when Berlin asks it to, late in July. */
const viennaStops = (w: World) => halted(w) || w.picks.promise !== "blank" || w.picks.warn === "clear"
/** Whether Britain can point to an attack on a neutral that is defending itself. */
const clearCase = (w: World) => w.picks.belgium === "refuse" && w.picks.france !== "first"

const STEPS: Record<StepId, Step> = {
  promise: {
    power: "GER", date: "5 July", who: "Kaiser Wilhelm II and Chancellor Bethmann Hollweg",
    ask: "What do you promise Austria-Hungary?",
    when: () => true,
    brief: () => "On 28 June Gavrilo Princip, a Bosnian Serb, shot Archduke Franz Ferdinand in Sarajevo. Austria-Hungary blames Serbia. Its envoy is in Berlin, asking what you will do if it acts and Russia objects.",
    options: [
      { id: "blank", label: "Promise full support", detail: "Back Vienna whatever it decides, and urge it to act quickly.", moves: [{ from: "GER", to: "AUS", kind: "support" }],
        does: (w) => { add(w, { AUS: 1 }); return "Vienna now knows Germany will stand behind it even if Russia steps in. The ministers who want war with Serbia gain ground." } },
      { id: "limited", label: "Support it, with conditions", detail: "Back a limited action, but ask to approve the terms first.", moves: [{ from: "GER", to: "AUS", kind: "support" }],
        does: () => "Vienna has an ally, but one that wants a say. If things go wrong, Berlin still has a way to pull it back." },
      { id: "refuse", label: "Refuse to back a war", detail: "Tell Vienna to settle this through the great powers.", moves: [],
        does: (w) => { add(w, { AUS: -2, GER: -1 }); return "Vienna is alone against Serbia, and perhaps Russia. Berlin has avoided a risk, but it has shaken its closest ally." } },
    ],
    real: "blank",
    what: "On 5 July Wilhelm told the Austrian ambassador that Germany would give full support, even if Russia intervened. Bethmann Hollweg confirmed it the next day. This became known as the blank cheque.",
    why: "Germany feared losing its main ally. Its leaders hoped for a quick, local war while Europe was still shocked by the murders. Many also believed that if war with Russia had to come, 1914 was better than 1917, when Russia's army reforms were due to finish.",
  },
  note: {
    power: "AUS", date: "19 July", who: "Foreign Minister Berchtold and Emperor Franz Joseph",
    ask: "How do you confront Serbia?",
    when: () => true,
    brief: (w) => (w.picks.promise === "blank" ? "Germany has promised full support and wants you to move fast."
      : w.picks.promise === "limited" ? "Germany will support you, but it wants to see your terms."
      : "Germany has refused to back a war, so you would face Russia alone.")
      + " You suspect Serbian officers helped the killers, but you have no proof that the government ordered it. Your chief of staff, Conrad, wants war.",
    options: [
      { id: "harsh", label: "Send demands it must refuse", detail: "Ten demands, 48 hours, and a claim to act inside Serbia.", moves: [{ from: "AUS", to: "SER", kind: "threat" }],
        does: (w) => { set(w, { AUS: 1 }); add(w, { AUS: 1 }); return "The note reaches Belgrade at 6 pm on 23 July. It is timed so that the news breaks only once the French president has left Russia, making it harder for the two allies to plan together." } },
      { id: "firm", label: "Send demands it can meet", detail: "Arrests, a ban on hostile groups, and a week to answer.", moves: [{ from: "AUS", to: "SER", kind: "threat" }],
        does: (w) => { set(w, { AUS: 1 }); add(w, { AUS: -1 }); return "Serbia has terms it could accept and time to think. In Vienna the generals complain that the chance to deal with Serbia is slipping away." } },
      { id: "strike", label: "Attack without a note", detail: "Surprise Serbia before the other powers can react.", moves: [{ from: "AUS", to: "SER", kind: "war" }],
        does: (w) => { set(w, { AUS: 3, SER: 3 }); add(w, { AUS: -1, SER: -3, RUS: -1 }); return "Many soldiers are away on harvest leave, so the attack starts slowly. Sympathy over the murders fades, because Austria-Hungary now looks like the attacker." } },
    ],
    real: "harsh",
    what: "Ministers approved the final note on 19 July and it was delivered on 23 July. It made ten demands and allowed 48 hours. Most of the ministers expected, and wanted, a refusal.",
    why: "They wanted a war that would end the Serbian threat, and a refused note would give them a reason for it. An immediate attack was ruled out partly because the Hungarian prime minister, Tisza, opposed it until mid-July, and partly because the army was not ready.",
  },
  backing: {
    power: "RUS", date: "24 July", who: "Foreign Minister Sazonov and Tsar Nicholas II",
    ask: "What do you do about Serbia?",
    when: (w) => w.picks.note !== "strike",
    brief: (w) => (w.picks.note === "harsh" ? "You have just read the Austrian note. It looks as if it was written to be refused, and the deadline is tomorrow."
      : "You have read the Austrian note. It is stern, but Serbia could accept it.")
      + " Serbia is asking for your help. In 1909 you gave way when Austria-Hungary took over Bosnia, and the memory still hurts.",
    options: [
      { id: "back", label: "Back Serbia and prepare", detail: "Show support and begin secret steps towards mobilising.", moves: [{ from: "RUS", to: "SER", kind: "support" }],
        does: (w) => { set(w, { RUS: 1 }); add(w, { RUS: 1, SER: 1 }); return "Serbia learns that Russia will not look away. From 26 July Russia secretly begins its \"period preparatory to war\", and German observers soon notice the activity." } },
      { id: "time", label: "Only ask for more time", detail: "Ask Vienna to extend the deadline, and promise nothing.", moves: [],
        does: () => "Vienna refuses to extend the deadline. Serbia must answer without knowing what Russia will do." },
      { id: "yield", label: "Tell Serbia to give in", detail: "Advise it to accept every demand, for the sake of peace.", moves: [],
        does: (w) => { add(w, { RUS: -2, SER: -1 }); return "Belgrade is told not to count on Russia. In St Petersburg critics say that this is 1909 all over again." } },
    ],
    real: "back",
    what: "Ministers met on 24 July. They asked for a longer deadline, which was refused, and agreed in principle to a partial mobilisation. The Tsar approved, and secret preparations began on 26 July.",
    why: "They believed that giving way in earlier crises had only encouraged Germany and Austria-Hungary. Abandoning Serbia would cost Russia its influence in the Balkans. They hoped firmness would make Vienna back down.",
  },
  reply: {
    power: "SER", date: "25 July", who: "Prime Minister Pašić",
    ask: "How do you answer the note?",
    when: (w) => w.picks.note !== "strike",
    brief: (w) => (w.picks.note === "harsh" ? "The answer is due by 6 pm. Point six is the hardest: it wants Austrian officials to take part in the inquiry on Serbian soil."
      : "Vienna wants arrests, a ban on hostile groups and a public apology.")
      + (w.picks.backing === "back" ? " Russia has signalled support." : w.picks.backing === "yield" ? " Russia advises you to accept everything." : " Russia has promised nothing."),
    options: [
      { id: "all", label: "Accept every demand", detail: "Give Vienna no reason at all to attack.", moves: [],
        does: (w) => { add(w, { SER: -3, AUS: 2 }); return w.picks.note === "harsh"
          ? "Vienna has everything it asked for, even its own officials inside Serbia's inquiry. It has won without a shot, if it is willing to stop there."
          : "Vienna has everything it asked for. It has won without a shot, if it is willing to stop there." } },
      { id: "most", label: "Accept nearly all of it", detail: "Agree politely, but refuse what breaks your own laws.", moves: [],
        does: (w) => { set(w, { SER: 2 }); add(w, { SER: -1 }); return w.picks.note === "harsh"
          ? "The reply sounds so willing that many in Europe expect the crisis to end. But Austria's envoy finds it short of full acceptance and leaves Belgrade within the hour. Serbia has already called up its army."
          : "The reply gives way on almost everything. Serbia calls up its army in case that is not enough." } },
      { id: "reject", label: "Reject the note", detail: "Defend your independence and call up the army.", moves: [{ from: "SER", to: "AUS", kind: "threat" }],
        does: (w) => { set(w, { SER: 2 }); add(w, { AUS: -1 }); return "Serbs cheer the refusal, but it gives Vienna's war party exactly the answer it hoped for. Serbia loses sympathy abroad." } },
    ],
    real: "most",
    what: "Serbia accepted most of the demands, some of them with reservations. It refused point six, saying that Austrian officials in a Serbian criminal inquiry would break its constitution. It ordered mobilisation the same afternoon.",
    why: "Accepting point six would have meant giving up part of its independence. A mild reply would win sympathy and put the blame on Vienna if war came. Signs of Russian support made it easier to refuse something.",
  },
  answer: {
    power: "AUS", date: "28 July", who: "Foreign Minister Berchtold and Emperor Franz Joseph",
    ask: "What do you do with Serbia's reply?",
    when: (w) => w.picks.note !== "strike",
    brief: (w) => (w.picks.reply === "all" ? "Serbia has accepted everything."
      : w.picks.reply === "most" ? "Serbia has accepted nearly everything. Even the Kaiser, reading the reply today, thinks it removes the reason for war."
      : "Serbia has rejected your note.")
      + " Britain has proposed a conference of powers. Conrad says the army cannot invade in strength until about 12 August.",
    options: [
      { id: "war", label: "Declare war on Serbia", detail: "Act before anyone can force you to negotiate.", moves: [{ from: "AUS", to: "SER", kind: "war" }],
        does: (w) => { set(w, { AUS: 3, SER: 3 }); add(w, { AUS: 1, SER: -3, RUS: -1 }); return "Austria-Hungary declares war by telegram and is shelling Belgrade within hours. Its main attack is still two weeks away, but there is now far less room for talks." } },
      { id: "halt", label: "Take Belgrade, then stop", detail: "Hold the capital until Serbia carries out its promises.", moves: [{ from: "AUS", to: "SER", kind: "threat" }],
        does: (w) => { set(w, { AUS: 2, SER: 2 }); add(w, { AUS: 1, SER: -3, RUS: -1 }); return "Austrian troops enter Belgrade, which lies right on the border, and halt. Vienna has a prize to show at home, and the other powers have something to bargain over." } },
      { id: "talk", label: "Take the reply and talk", detail: "Treat it as a basis for a settlement, with no invasion.", moves: [],
        does: (w) => {
          set(w, { AUS: 0, SER: 0, RUS: 0 }); w.ending = "settled"
          if (w.picks.reply === "all") return "Vienna presents Serbia's surrender as a victory and the armies stand down."
          if (w.picks.reply === "reject") { add(w, { AUS: -4 }); return "Vienna goes to talks after being openly refused. The armies stand down, but the empire looks weak in front of its own peoples." }
          add(w, { AUS: w.picks.note === "firm" ? -1 : -2 })
          return "Vienna takes the reply to the conference table. The war party is furious, but the promises Serbia has made can still be called a success."
        } },
    ],
    real: "war",
    what: "Austria-Hungary declared war on 28 July and its guns opened fire on Belgrade within hours. The Kaiser's idea of halting in Belgrade reached Vienna late and was not pressed at first.",
    why: "Berchtold wanted to act before mediation could rob Vienna of its war. Berlin had been urging speed for weeks. The ministers no longer wanted promises from Serbia: they wanted its power broken.",
  },
  warn: {
    power: "BRI", date: "29 July", who: "Foreign Secretary Grey",
    ask: "What do you tell Germany?",
    when: () => true,
    brief: (w) => (halted(w) ? "Austrian troops are in Belgrade." : "Austria-Hungary is at war with Serbia.")
      + " If Russia joins in, Germany and France may follow. You have no alliance with France, only an understanding, and most of the Cabinet does not want to fight.",
    options: [
      { id: "private", label: "Give a private warning", detail: "Hint that you might fight, but commit to nothing.", moves: [{ from: "BRI", to: "GER", kind: "threat" }],
        does: () => "Berlin is alarmed, because it had hoped Britain would stay out. But Grey also tells France not to count on Britain, so no one can be sure what London will do." },
      { id: "clear", label: "Promise to defend France", detail: "Say openly that an attack on France means war with you.", moves: [{ from: "BRI", to: "GER", kind: "threat" }],
        does: (w) => { add(w, { BRI: -1, FRA: 1, GER: -1 }); return "Berlin can no longer hope that Britain will stay out, so it has a strong reason to hold Vienna back. The cost is at home, where ministers threaten to resign over a promise they never agreed to." } },
      { id: "out", label: "Say you will stay out", detail: "Make it plain that this is not Britain's quarrel.", moves: [],
        does: (w) => { add(w, { BRI: -1, FRA: -2 }); return "Paris is dismayed and Berlin is relieved. One of the risks that might have held Germany back has gone." } },
    ],
    real: "private",
    what: "Grey's plan for a four-power conference had already failed. On 29 July Grey warned the German ambassador privately that Britain might not be able to stand aside if France were drawn in, and told the French not to assume that Britain would help.",
    why: "The Cabinet was divided and had authorised no promise. Grey feared that open support would encourage France and Russia, and that open neutrality would encourage Germany. Critics have argued since that a clearer warning, sent earlier, might have changed Berlin's mind.",
  },
  mobilise: {
    power: "RUS", date: "30 July", who: "Foreign Minister Sazonov and Tsar Nicholas II",
    ask: "Do you call up the army?",
    when: () => true,
    brief: (w) => (halted(w) ? "Austria has stopped in Belgrade and says it will bargain." : "Austria-Hungary is attacking Serbia.")
      + " Your army takes weeks longer than Germany's to assemble. The generals say you must call up everyone or fall behind. The Kaiser has telegraphed, asking you to hold back.",
    options: [
      { id: "general", label: "Mobilise the whole army", detail: "Call up everyone, against Germany as well as Austria.", moves: [{ from: "RUS", to: "AUS", kind: "threat" }, { from: "RUS", to: "GER", kind: "threat" }],
        does: (w) => { set(w, { RUS: 2 }); add(w, { RUS: 2, AUS: -1, GER: -1 }); return "Red notices go up across Russia on 31 July. For Russia, mobilising does not yet mean fighting. For Germany, whose plan depends on moving first, every day now counts." } },
      { id: "partial", label: "Mobilise against Austria", detail: "Call up only the districts that face Austria-Hungary.", moves: [{ from: "RUS", to: "AUS", kind: "threat" }],
        does: (w) => { set(w, { RUS: 2 }); add(w, { RUS: 1, AUS: -1 }); return "The generals protest that a partial call-up will tangle the railways if the whole army is needed later. Berlin warns that even this may force it to mobilise." } },
      { id: "none", label: "Do not mobilise", detail: "Keep talking and leave the army where it is.", moves: [],
        does: (w) => {
          set(w, { RUS: 0 })
          if (halted(w)) { add(w, { RUS: -1 }); w.ending = "pledge"; return "With no Russian army gathering, Germany has no reason to move. The powers begin to bargain over what Serbia must do before the Austrians leave." }
          add(w, { RUS: -2 }); w.ending = "local"; return "Russia protests but does not act. Austria-Hungary is free to fight Serbia alone, which is the war Berlin and Vienna had hoped for."
        } },
    ],
    real: "general",
    what: "The Tsar approved general mobilisation on 29 July, changed the order to a partial one that evening, then agreed to general mobilisation again on 30 July. It was announced the next day.",
    why: "There was no proper plan for a partial call-up, and trying one could have wrecked a full one. Russia mobilised slowly, so its leaders feared being caught unready. Sazonov argued that war was now unavoidable.",
  },
  attack: {
    power: "GER", date: "31 July", who: "Kaiser Wilhelm II, Bethmann Hollweg and General Moltke",
    ask: "How do you respond to Russia?",
    when: () => true,
    brief: (w) => (w.picks.mobilise === "general" ? "Russia is calling up its whole army." : "Russia is calling up the armies that face Austria-Hungary.")
      + " Your war plan assumes a war on two fronts: beat France in about six weeks, passing through Belgium, then turn on Russia. "
      + (w.picks.warn === "clear" ? "Britain has said that it will fight for France." : w.picks.warn === "out" ? "Britain has said that it will stay out." : "You are not sure what Britain will do."),
    options: [
      { id: "west", label: "Follow the war plan", detail: "Declare war on Russia and strike France first, through Belgium.", moves: [{ from: "GER", to: "RUS", kind: "war" }, { from: "GER", to: "FRA", kind: "threat" }, { from: "GER", to: "BEL", kind: "threat" }],
        does: (w) => { set(w, { GER: 3, RUS: 3, AUS: 3, SER: 3 }); return "Russia does not stop within the twelve hours allowed, and Germany declares war on 1 August. Because the plan strikes west first, a crisis over Serbia now reaches France and Belgium." } },
      { id: "east", label: "Fight Russia only", detail: "Send the army east and only defend the French border.", moves: [{ from: "GER", to: "RUS", kind: "war" }],
        does: (w) => { set(w, { GER: 3, RUS: 3, AUS: 3, SER: 3 }); return "Moltke protests that the railway plans all point west. The army turns east in some confusion, and Belgium is left alone. Now everything depends on France." } },
      { id: "hold", label: "Press Vienna to stop", detail: "Send no ultimatum, and tell Austria to halt in Belgrade.", moves: [{ from: "GER", to: "AUS", kind: "threat" }],
        does: (w) => {
          add(w, { GER: halted(w) ? -1 : -2 })
          if (viennaStops(w)) {
            set(w, { AUS: 2, SER: 2 }); add(w, { AUS: -1 }); w.ending = "pledge"
            return halted(w) ? "Austria has already stopped in Belgrade, so both sides have something to offer. The armies glare at each other while the diplomats talk."
              : w.picks.promise !== "blank" ? "Vienna never had an open promise from Berlin, so it cannot risk fighting Russia. It agrees to halt."
              : "Berlin tells Vienna that Britain will certainly fight, and that Germany will not risk that. Without Germany, Vienna has to halt."
          }
          w.moves.push({ from: "AUS", to: "RUS", kind: "war" }); set(w, { AUS: 3, RUS: 3, SER: 3 }); w.ending = "eastern"
          return "It is too late. Vienna has had a promise of full support since 5 July and is already at war. It will not stop, and it drifts into war with Russia while Berlin stands aside."
        } },
    ],
    real: "west",
    what: "Germany sent Russia a twelve-hour ultimatum on 31 July and declared war on 1 August. That day the Kaiser asked whether the army could fight Russia alone. Moltke said that the plan could not be changed.",
    why: "Germany had one main war plan, shaped by Schlieffen and altered by Moltke. It relied on beating France before Russia was ready, so Russian mobilisation started a clock. Bethmann Hollweg also wanted Russia to look like the aggressor, so that Germans, including the socialists, would support the war.",
  },
  france: {
    power: "FRA", date: "1 August", who: "President Poincaré and Prime Minister Viviani",
    ask: "Do you stand by Russia?",
    when: () => true,
    brief: (w) => (w.picks.attack === "west" ? "Germany has asked whether you will stay neutral in a war with Russia, and wants a quick answer."
      : "Germany has sent its main army east against Russia and is only guarding your border.")
      + " Your alliance with Russia dates from the 1890s. "
      + (w.picks.warn === "clear" ? "Britain has promised to defend you." : w.picks.warn === "out" ? "Britain has said that it will stay out." : "Britain has not said whether it would help you."),
    options: [
      { id: "mobilise", label: "Mobilise and back Russia", detail: "Call up the army, but let Germany make the first move.", moves: [{ from: "FRA", to: "GER", kind: "threat" }],
        does: (w) => {
          set(w, { FRA: 3 }); add(w, { FRA: 1 })
          if (w.picks.attack === "west") { w.moves.push({ from: "GER", to: "FRA", kind: "war" }); return "Germany declares war on France on 3 August. French troops had been held about ten kilometres back from the border, so that Germany would be seen to attack first." }
          w.moves.push({ from: "FRA", to: "GER", kind: "war" }); return "France keeps its promise to Russia and goes to war. Germany now has the war on two fronts that it always feared."
        } },
      { id: "neutral", label: "Declare neutrality", detail: "Leave Russia to face Germany and Austria-Hungary.", moves: [],
        does: (w) => {
          add(w, { FRA: -3 })
          if (w.picks.attack === "east") { set(w, { FRA: 0 }); w.ending = "eastern"; return "France stays at peace, but its alliance is finished. If Germany wins in the east, France will face it alone." }
          set(w, { FRA: 3 }); w.moves.push({ from: "GER", to: "FRA", kind: "war" })
          return "The German ambassador has orders to demand the fortresses of Toul and Verdun as a guarantee. No French government could agree to that. The attack comes anyway, and France is less ready."
        } },
      { id: "first", label: "Attack Germany first", detail: "Strike into Alsace-Lorraine before Germany is ready.", moves: [{ from: "FRA", to: "GER", kind: "war" }],
        does: (w) => { set(w, { FRA: 3 }); add(w, { FRA: -1 }); return "French troops cross into the land lost in 1871. It is popular at home, but in London France now looks like an attacker." } },
    ],
    real: "mobilise",
    what: "France replied that it would act in its own interests, and ordered general mobilisation on 1 August. Its troops had been kept about ten kilometres behind the border since 30 July. Germany declared war on 3 August.",
    why: "If Russia were beaten, France would face Germany alone, so keeping the alliance seemed vital. Holding the troops back was meant to show Britain, and the French public, that Germany was the attacker.",
  },
  belgium: {
    power: "BEL", date: "3 August", who: "King Albert I and the ministers",
    ask: "Do you let the German army through?",
    when: (w) => w.picks.attack === "west",
    brief: () => "Last night Germany demanded passage through your country and gave you twelve hours. It promises to pay for damage and leave after the war. If you resist, you will be treated as an enemy. Your army is small and unready.",
    options: [
      { id: "refuse", label: "Refuse and resist", detail: "Defend your neutrality and appeal to those who guaranteed it.", moves: [{ from: "BEL", to: "GER", kind: "threat" }],
        does: (w) => { set(w, { BEL: 3 }); add(w, { BEL: 1 }); w.moves.push({ from: "GER", to: "BEL", kind: "war" }); return "German troops cross the border on 4 August and soon attack the forts at Liège. A small neutral country is under attack, and it is asking Britain for help." } },
      { id: "protest", label: "Protest but do not fight", detail: "Object in writing and keep the army out of the way.", moves: [],
        does: (w) => { add(w, { BEL: -2 }); w.moves.push({ from: "GER", to: "BEL", kind: "threat" }); return "The German army marches through almost on time. Luxembourg did much the same in 1914. In London some ministers ask why Britain should fight for a country that will not." } },
      { id: "allow", label: "Let the army through", detail: "Accept the terms and save the country from battle.", moves: [],
        does: (w) => { add(w, { BEL: -4 }); w.moves.push({ from: "GER", to: "BEL", kind: "threat" }); return "The trains and roads are open to Germany, and Belgium is no longer truly neutral. Those in London who want to fight have lost their strongest argument." } },
    ],
    real: "refuse",
    what: "The German note arrived on the evening of 2 August. The government refused it the next morning, and Germany invaded on 4 August.",
    why: "Belgium's independence rested on its neutrality. Letting one side through would have broken its duty to the other and left it at Germany's mercy. Resisting also gave the powers that had guaranteed it a reason to act.",
  },
  join: {
    power: "BRI", date: "4 August", who: "Prime Minister Asquith and Foreign Secretary Grey",
    ask: "Does Britain go to war?",
    when: () => true,
    brief: (w) => "France and Germany are at war. "
      + (w.picks.attack !== "west" ? "Belgium has not been touched."
        : w.picks.belgium === "refuse" ? "German troops are entering Belgium, which is fighting back. You signed the 1839 treaty that guarantees it."
        : "German troops are crossing Belgium, which is not resisting.")
      + (w.picks.france === "first" ? " France attacked first." : "")
      + (w.picks.warn === "clear" ? " You have promised in public to defend France." : w.picks.warn === "out" ? " You have said in public that you would stay out." : ""),
    options: [
      { id: "fight", label: "Go to war with Germany", detail: "Join France and Russia, with the army as well as the navy.", moves: [{ from: "BRI", to: "GER", kind: "war" }],
        does: (w) => {
          set(w, { BRI: 3 }); w.ending = "general"
          if (clearCase(w)) { add(w, { BRI: 1 }); return "Germany ignores the demand to leave Belgium, and at 11 pm on 4 August Britain is at war. Only two ministers resign from the Cabinet." }
          add(w, { BRI: -1 }); return "Britain goes to war, but without a clear attack on a neutral that is defending itself. The Cabinet splits, and many people ask what the war is for."
        } },
      { id: "navy", label: "Guard the Channel only", detail: "Protect the French coast, but send no army.", moves: [{ from: "BRI", to: "GER", kind: "threat" }],
        does: (w) => { set(w, { BRI: 2 }); add(w, { BRI: -1 }); w.ending = "continental"; return "The fleet keeps German ships out of the Channel. On land, France has to meet the German army without British help." } },
      { id: "neutral", label: "Stay neutral", detail: "Keep out, and offer to mediate later.", moves: [],
        does: (w) => { set(w, { BRI: 0 }); add(w, { BRI: -2, FRA: -1 }); w.ending = "continental"; return "Britain stays at peace. If Germany wins, it may control the coast opposite England, and neither France nor Russia is likely to trust London again." } },
    ],
    real: "fight",
    what: "Britain demanded that Germany respect Belgian neutrality. When the deadline passed at 11 pm on 4 August, it was at war. Two Cabinet ministers, Morley and Burns, resigned.",
    why: "The invasion of Belgium united most of the Cabinet and the public. Behind it lay an older fear: that Germany would defeat France, control the Channel coast and dominate Europe. The Cabinet had already agreed on 2 August to protect the French coast from the German fleet.",
  },
}
const ORDER: StepId[] = ["promise", "note", "backing", "reply", "answer", "warn", "mobilise", "attack", "france", "belgium", "join"]
const REAL = ORDER.map((id) => STEPS[id].real)

const ENDINGS: Record<EndingId, { title: string; text: string; greatWar: boolean }> = {
  settled: { title: "The crisis ends in talks", text: "No army fights. Vienna gave up its war with Serbia, and that was the price of peace. The rivalries behind the crisis are all still there.", greatWar: false },
  pledge: { title: "Austria halts and the powers bargain", text: "Serbia is partly occupied, but the great powers do not fight each other. Someone had to accept less than they had demanded.", greatWar: false },
  local: { title: "A war between Austria-Hungary and Serbia", text: "The fighting stays in the Balkans because Russia stood aside. Serbia pays for it, and so does Russia's name as a protector.", greatWar: false },
  eastern: { title: "A war in eastern Europe", text: "Great powers are fighting over Serbia, but France, Belgium and Britain are still at peace.", greatWar: true },
  continental: { title: "A continental war without a British army", text: "The alliances have pulled in Russia, Germany, Austria-Hungary and France. Britain has not joined the war on land.", greatWar: true },
  general: { title: "A general European war", text: "Five great powers are at war within weeks of a murder in Sarajevo. This is how the real crisis ended. About nine to ten million soldiers died before the fighting stopped in 1918.", greatWar: true },
}

function newWorld(): World {
  const fill = (n: number) => ({ BRI: n, FRA: n, BEL: n, GER: n, AUS: n, RUS: n, SER: n })
  return { level: fill(0), standing: fill(START), moves: [], picks: {}, ending: null }
}
function nextStep(w: World): StepId | null {
  if (w.ending) return null
  return ORDER.find((id) => !w.picks[id] && STEPS[id].when(w)) ?? null
}
/** Plays one choice. Gives null when the choice does not belong to the next decision. */
function take(w: World, pick: string): { world: World; step: StepId; option: Option; text: string } | null {
  const step = nextStep(w)
  const option = step ? STEPS[step].options.find((o) => o.id === pick) : undefined
  if (!step || !option) return null
  const world: World = { level: { ...w.level }, standing: { ...w.standing }, moves: [...w.moves, ...option.moves], picks: { ...w.picks, [step]: pick }, ending: null }
  const text = option.does(world)
  return { world, step, option, text }
}
function play(path: string[]) {
  let world = newWorld()
  const trail: { step: StepId; option: Option; text: string }[] = []
  for (const pick of path) {
    const turn = take(world, pick)
    if (!turn) break
    world = turn.world
    trail.push({ step: turn.step, option: turn.option, text: turn.text })
  }
  return { world, trail }
}
const matches = (w: World) => ORDER.filter((id) => w.picks[id] === STEPS[id].real).length
const greatWar = (w: World) => w.ending !== null && ENDINGS[w.ending].greatWar

const GOALS: { id: string; label: string; hint: string; met: (w: World) => boolean }[] = [
  { id: "peace", label: "End the crisis with no fighting at all", hint: "Only one government can call off the attack on Serbia before it starts.", met: (w) => w.ending === "settled" },
  { id: "cheque", label: "Let Germany promise full support, and still keep the great powers from fighting", hint: "The promise makes war easier, not certain. Look at who still has a choice at the end of July.", met: (w) => w.picks.promise === "blank" && w.ending !== null && !greatWar(w) },
  { id: "mobilised", label: "Let Russia mobilise, and still keep the great powers from fighting", hint: "Germany has to hold back, and Vienna has to listen when it does. Think about what would make Vienna listen.", met: (w) => (w.picks.mobilise === "general" || w.picks.mobilise === "partial") && w.ending !== null && !greatWar(w) },
  { id: "britain", label: "Have France and Germany at war while Britain does not join on land", hint: "Think about what London would lose by staying out, and what it would lose by going in.", met: (w) => w.ending === "continental" },
  { id: "standing", label: "Avoid a great-power war with every country's standing at 4 or more", hint: "The Kaiser thought that Serbia's real reply gave Vienna enough to claim success. Vienna can only climb down safely if it looked strong beforehand.", met: (w) => w.ending !== null && !greatWar(w) && IDS.every((p) => w.standing[p] >= 4) },
  { id: "match", label: "Make at least 8 of the 11 real decisions in one run", hint: "After a run, open what they really did and read the reasons. Then play again from the start.", met: (w) => w.ending !== null && matches(w) >= 8 },
]

const VIEWS: { who: string; text: string; step: StepId }[] = [
  { who: "Fritz Fischer, 1961", text: "Germany's leaders were ready to risk a major war to win more power, so Berlin carries most of the blame.", step: "promise" },
  { who: "Sean McMeekin, 2011", text: "Russia had aims of its own, including control of the Straits at Constantinople, and its early preparations widened the crisis.", step: "backing" },
  { who: "Christopher Clark, 2012", text: "There was no single guilty power. Leaders in several capitals took risks without seeing where they led.", step: "mobilise" },
  { who: "A. J. P. Taylor, 1969", text: "Mobilisation plans and railway timetables left leaders little room once they had begun.", step: "attack" },
]

/** An arrow from the edge of one box to the edge of the other. */
function arrow(from: Power, to: Power) {
  const a = POWERS[from], b = POWERS[to]
  const dx = b.x - a.x, dy = b.y - a.y
  const reach = (w: number) => Math.min((w / 2 + 5) / Math.max(Math.abs(dx), 0.001), (HALF + 5) / Math.max(Math.abs(dy), 0.001))
  const length = Math.hypot(dx, dy)
  const s = reach(a.w), e = reach(b.w)
  return { x1: a.x + dx * s, y1: a.y + dy * s, x2: b.x - dx * e, y2: b.y - dy * e, ux: dx / length, uy: dy / length }
}
/** Only the latest move between two countries is drawn. */
function latest(moves: Move[]): Move[] {
  const kept: Record<string, Move> = {}
  for (const m of moves) kept[[m.from, m.to].sort().join("-")] = m
  return Object.values(kept)
}
function changes(before: World, after: World) {
  return IDS.map((p) => ({ p, by: after.standing[p] - before.standing[p] })).filter((c) => c.by !== 0)
}
const KIND: Record<Kind, Colour> = { support: "good", threat: "warn", war: "bad" }

function EuropeMap(props: { world: World; preview: Move[]; focus: Power[]; onPick: (p: Power) => void }) {
  const { world, preview, focus, onPick } = props
  const covered = preview.map((m) => [m.from, m.to].sort().join("-"))
  const solid = latest(world.moves).filter((m) => !covered.includes([m.from, m.to].sort().join("-")))
  const draw = (m: Move, planned: boolean) => {
    const a = arrow(m.from, m.to), c = colour(KIND[m.kind])
    const bx = a.x2 - a.ux * 14, by = a.y2 - a.uy * 14
    return (
      <g key={`${m.from}${m.to}${planned}`} opacity={planned ? 0.6 : 1}>
        <line x1={a.x1} y1={a.y1} x2={bx} y2={by} stroke={c} strokeWidth={m.kind === "war" ? 8 : 5} strokeDasharray={planned ? "7 6" : undefined} />
        <polygon points={`${a.x2},${a.y2} ${bx - a.uy * 10},${by + a.ux * 10} ${bx + a.uy * 10},${by - a.ux * 10}`} fill={c} />
      </g>
    )
  }
  return (
    <Stage width={640} height={440}
      label={"Map of the powers. " + IDS.map((p) => `${POWERS[p].name}: ${LEVELS[world.level[p]]}, standing ${world.standing[p]}`).join(". ")}
      onPoint={(pt, kind) => {
        if (kind !== "down") return
        const hit = IDS.find((p) => Math.abs(pt.x - POWERS[p].x) <= POWERS[p].w / 2 && Math.abs(pt.y - POWERS[p].y) <= HALF)
        if (hit) onPick(hit)
      }}>
      {solid.map((m) => draw(m, false))}
      {preview.map((m) => draw(m, true))}
      {IDS.map((p) => {
        const c = POWERS[p], level = world.level[p]
        const tone: Colour = level === 3 ? "bad" : level > 0 ? "warn" : "neutral"
        const left = c.x - c.w / 2, top = c.y - HALF, room = c.w - 28
        return (
          <g key={p}>
            <rect x={left} y={top} width={c.w} height={HALF * 2} rx={8} fill={colour("surface")} />
            <rect x={left} y={top} width={c.w} height={HALF * 2} rx={8} fill={colour(tone)} fillOpacity={level > 0 ? 0.18 : 0.04}
              stroke={focus.includes(p) ? colour("brand") : level > 0 ? colour(tone) : colour("border")} strokeWidth={focus.includes(p) ? 5 : 2} />
            {c.side ? <rect x={left + 4} y={top + 8} width={6} height={HALF * 2 - 16} rx={3} fill={colour(c.side)} /> : null}
            <text x={c.x + 3} y={c.y - 9} textAnchor="middle" fontSize={20} fontWeight={600} fill={colour("text")}>{c.name}</text>
            <text x={c.x + 3} y={c.y + 13} textAnchor="middle" fontSize={20} fill={colour("text")}>{LEVELS[level]}</text>
            <rect x={left + 16} y={c.y + 20} width={room} height={6} rx={3} fill={colour("border")} />
            <rect x={left + 16} y={c.y + 20} width={(room * world.standing[p]) / 10} height={6} rx={3} fill={colour(world.standing[p] < 4 ? "bad" : "brand")} />
          </g>
        )
      })}
      <rect x={16} y={380} width={8} height={20} rx={3} fill={colour(1)} />
      <text x={34} y={397} fontSize={20} fill={colour("muted")}>Triple Alliance (with Italy)</text>
      <rect x={16} y={408} width={8} height={20} rx={3} fill={colour(2)} />
      <text x={34} y={425} fontSize={20} fill={colour("muted")}>Triple Entente</text>
    </Stage>
  )
}

function GoalList(props: { met: string[] }) {
  const count = GOALS.filter((g) => props.met.includes(g.id)).length
  return (
    <Stack gap="sm">
      <Text strong>{`Goals: ${count} of ${GOALS.length} met`}</Text>
      <Text muted size="sm">Take as many runs as you like.</Text>
      {GOALS.map((g) => {
        const done = props.met.includes(g.id)
        return (
          <div key={g.id} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
            <Badge tone={done ? "good" : "neutral"}>{done ? "Met" : "Open"}</Badge>
            <div style={{ flex: 1, minWidth: 0 }}><Text size="sm">{g.label}</Text></div>
          </div>
        )
      })}
    </Stack>
  )
}

export default function JulyCrisis() {
  const [path, setPath] = useSaved<string[]>("path-1", [])
  const [met, setMet] = useSaved<string[]>("goals-1", [])
  const [reviewing, setReviewing] = useSaved<boolean>("reviewing-1", false)
  const [at, setAt] = useSaved<number>("review-step-1", 0)
  const [pick, setPick] = useState<string | null>(null)
  const [look, setLook] = useState<Power | null>(null)
  const [showing, setShowing] = useState(false)

  const run = play(path)
  const reviewAt = clamp(at, 0, ORDER.length - 1)
  const shown = reviewing ? play(REAL.slice(0, reviewAt + 1)) : run
  const before = reviewing ? play(REAL.slice(0, reviewAt)).world : play(path.slice(0, -1)).world
  const stepId = nextStep(run.world)
  const last = shown.trail[shown.trail.length - 1]
  const paused = !reviewing && last !== undefined && (showing || run.world.ending !== null)
  const deciding = !reviewing && !paused && stepId ? STEPS[stepId] : null
  const chosen = deciding?.options.find((o) => o.id === pick)
  const moved = changes(before, shown.world)
  const actor: Power = deciding ? deciding.power : last ? STEPS[last.step].power : "GER"
  const focus: Power[] = deciding ? [actor] : [actor, ...moved.map((c) => c.p)]
  const lookAt = look ?? actor

  const goTo = (next: string[]) => { setPath(next); setPick(null); setLook(null); setShowing(false); setReviewing(false) }
  const commit = () => {
    if (!chosen) return
    const next = [...path, chosen.id]
    const world = play(next).world
    setPath(next); setPick(null); setLook(null); setShowing(true)
    const won = GOALS.filter((g) => g.met(world)).map((g) => g.id)
    if (won.length) setMet((old) => [...old, ...won.filter((id) => !old.includes(id))])
  }

  const outcome = last ? (
    <Stack gap="sm">
      <Text>{last.text}</Text>
      {moved.length > 0 ? (
        <Row gap="sm">
          {moved.map((c) => <Badge key={c.p} tone={c.by > 0 ? "good" : "bad"}>{`${POWERS[c.p].name} ${c.by > 0 ? "+" : "−"}${Math.abs(c.by)}`}</Badge>)}
        </Row>
      ) : <Text muted size="sm">No country's standing changed.</Text>}
    </Stack>
  ) : null

  let side: ReactNode = null
  if (reviewing) {
    const id = ORDER[reviewAt], step = STEPS[id]
    const real = step.options.find((o) => o.id === step.real)
    const mine = step.options.find((o) => o.id === run.world.picks[id])
    const same = mine !== undefined && mine.id === step.real
    side = (
      <Card title={`${POWERS[step.power].name}, ${step.date}`} note={step.who}>
        <Stack>
          <StepControls step={reviewAt} count={ORDER.length} speed={12000} onStep={(n) => { setAt(n); setLook(null) }} />
          <Feedback tone={same ? "right" : "info"} title={same ? "You made the same choice" : mine ? "You chose differently" : "Your run never reached this decision"}>
            {mine && !same ? `You: ${mine.label.replace(/^./, (first) => first.toLowerCase())}. They: ${real?.label.replace(/^./, (first) => first.toLowerCase())}.` : `They chose: ${real?.label.replace(/^./, (first) => first.toLowerCase())}.`}
          </Feedback>
          <Text strong>What they did</Text>
          <Text>{step.what}</Text>
          <Text strong>Why</Text>
          <Text>{step.why}</Text>
          <Row gap="sm">
            <Button onClick={() => goTo(REAL.slice(0, reviewAt))}>Change this decision</Button>
            <Button variant="quiet" onClick={() => askBlitz(`In the July Crisis of 1914, on ${step.date}, why did ${POWERS[step.power].name} make this decision: "${real?.label}"? What evidence is there, and do historians disagree?`)}>Ask about this</Button>
          </Row>
          <Text muted size="sm">Changing a decision keeps everything before it as it was in 1914.</Text>
          <Button variant="quiet" onClick={() => setReviewing(false)}>Back to your run</Button>
        </Stack>
      </Card>
    )
  } else if (paused && last) {
    const end = run.world.ending ? ENDINGS[run.world.ending] : null
    side = (
      <Stack>
        <Card title={`${POWERS[STEPS[last.step].power].name}: ${last.option.label.replace(/^./, (first) => first.toLowerCase())}`} note="What followed">
          <Stack>
            {outcome}
            {!end ? <Button variant="primary" onClick={() => setShowing(false)}>Next decision</Button> : null}
          </Stack>
        </Card>
        {end ? (
          <Card title={end.title}>
            <Stack>
              <Text>{end.text}</Text>
              <Text>{`You made ${run.trail.length} decisions, and ${matches(run.world)} of them matched what was really done.`}</Text>
              <Row gap="sm">
                <Button variant="primary" onClick={() => { setAt(0); setLook(null); setReviewing(true) }}>See what they really did</Button>
                <Button onClick={() => goTo([])}>Start again</Button>
              </Row>
              <Disclosure title="Go back and change one decision">
                <Stack gap="sm">
                  {run.trail.map((t, i) => (
                    <Row key={t.step} justify="between" gap="sm">
                      <Text size="sm">{`${STEPS[t.step].date}, ${POWERS[STEPS[t.step].power].name}: ${t.option.label.replace(/^./, (first) => first.toLowerCase())}`}</Text>
                      <Button size="sm" label={`Change ${POWERS[STEPS[t.step].power].name}'s decision of ${STEPS[t.step].date}`} onClick={() => goTo(path.slice(0, i))}>Change</Button>
                    </Row>
                  ))}
                </Stack>
              </Disclosure>
            </Stack>
          </Card>
        ) : null}
      </Stack>
    )
  } else if (deciding) {
    side = (
      <Card title={`${POWERS[deciding.power].name}, ${deciding.date}`} note={`You speak for ${deciding.who}.`}>
        <Stack>
          <Text>{deciding.brief(run.world)}</Text>
          <Text strong>{deciding.ask}</Text>
          {deciding.options.map((o) => (
            <Stack key={o.id} gap="sm">
              <Button pressed={pick === o.id} onClick={() => setPick(o.id)}>{o.label}</Button>
              <Text muted size="sm">{o.detail}</Text>
            </Stack>
          ))}
          <Button variant="primary" disabled={!chosen} onClick={commit}>Give the order</Button>
        </Stack>
      </Card>
    )
  }

  const open = GOALS.find((g) => !met.includes(g.id))
  return (
    <Stack gap="lg">
      <Text>{reviewing ? "Step through the real crisis and compare it with your run." : "You speak for each government in turn. Choose what it does, then give the order."}</Text>
      <Split
        main={
          <Stack>
            <EuropeMap world={shown.world} preview={chosen ? chosen.moves : []} focus={focus} onPick={setLook} />
            <Text size="sm"><strong>{POWERS[lookAt].name}.</strong> {POWERS[lookAt].aims}</Text>
            <Text muted size="sm">Tap a country to see what it wanted. Green arrows are support, amber are threats and red are war. The bar in each box is standing: how strong the government looks at home and abroad.</Text>
          </Stack>
        }
        side={side}
      />
      <Columns min={300}>
        <Card>
          <Stack>
            <GoalList met={met} />
            {open ? <Hint key={open.id} label="Hint for the next goal">{open.hint}</Hint> : null}
          </Stack>
        </Card>
        <Card title="Standing, out of 10" note="An invented score. Away from the real path, results are informed guesses.">
          <BarChart max={10} items={IDS.map((p) => ({ label: POWERS[p].name, value: shown.world.standing[p], colour: shown.world.standing[p] < 4 ? "bad" : "brand" }))} />
        </Card>
      </Columns>
      {reviewing ? (
        <Card title="Who was to blame?" note="In 1919 the Treaty of Versailles blamed Germany and its allies. Historians still disagree. Test a view by changing the decision it depends on.">
          <Columns min={240}>
            {VIEWS.map((v) => (
              <Stack key={v.who} gap="sm">
                <Text strong>{v.who}</Text>
                <Text size="sm">{v.text}</Text>
                <Button size="sm" onClick={() => goTo(REAL.slice(0, ORDER.indexOf(v.step)))}>{`Replay from ${POWERS[STEPS[v.step].power].name}, ${STEPS[v.step].date}`}</Button>
              </Stack>
            ))}
          </Columns>
        </Card>
      ) : null}
    </Stack>
  )
}

/** Every finished run there can be. */
function everyEnd(visit: (w: World) => void, w: World = newWorld()) {
  const id = nextStep(w)
  if (!id) { visit(w); return }
  for (const o of STEPS[id].options) {
    const turn = take(w, o.id)
    if (turn) everyEnd(visit, turn.world)
  }
}
const expectEnding = (path: string[], ending: EndingId): true | string => {
  const got = play(path).world.ending
  return got === ending || `expected ${ending} after ${path.join(", ")}, got ${got}`
}

export const checks: Check[] = [
  { name: "The real decisions lead to a general war", run: () => {
    const { world, trail } = play(REAL)
    if (trail.length !== 11) return `expected 11 decisions, got ${trail.length}`
    if (world.ending !== "general") return `expected general, got ${world.ending}`
    if (matches(world) !== 11) return `expected 11 matches, got ${matches(world)}`
    const out = IDS.filter((p) => world.level[p] !== 3)
    return out.length === 0 || `expected every country at war, but not ${out.join(", ")}`
  } },
  { name: "Each decision has three different options and a real one", run: () => {
    for (const id of ORDER) {
      const ids = STEPS[id].options.map((o) => o.id)
      if (new Set(ids).size !== 3) return `${id}: expected 3 different options, got ${ids.join(", ")}`
      if (!ids.includes(STEPS[id].real)) return `${id}: real option ${STEPS[id].real} does not exist`
    }
    return true
  } },
  { name: "Every run ends, stays in range, and every ending can happen", run: () => {
    const seen = new Set<string>()
    let bad = ""
    everyEnd((w) => {
      if (!w.ending) bad = `no ending after ${Object.values(w.picks).join(", ")}`
      else seen.add(w.ending)
      for (const p of IDS) if (!(w.standing[p] >= 0 && w.standing[p] <= 10)) bad = `${p} standing is ${w.standing[p]}`
    })
    if (bad) return bad
    const missing = Object.keys(ENDINGS).filter((e) => !seen.has(e))
    return missing.length === 0 || `endings never reached: ${missing.join(", ")}`
  } },
  { name: "Every goal can be met, and none is met before a run ends", run: () => {
    const won = new Set<string>()
    everyEnd((w) => { for (const g of GOALS) if (g.met(w)) won.add(g.id) })
    const missing = GOALS.filter((g) => !won.has(g.id)).map((g) => g.id)
    if (missing.length) return `goals that cannot be met: ${missing.join(", ")}`
    const early = GOALS.filter((g) => g.met(newWorld())).map((g) => g.id)
    return early.length === 0 || `met at the start: ${early.join(", ")}`
  } },
  { name: "The real run meets only the matching goal", run: () => {
    const got = GOALS.filter((g) => g.met(play(REAL).world)).map((g) => g.id).join(", ")
    return got === "match" || `expected match, got ${got}`
  } },
  { name: "Accepting Serbia's real reply keeps the peace and Vienna's standing", run: () => {
    const { world } = play(["blank", "harsh", "time", "most", "talk"])
    if (world.ending !== "settled") return `expected settled, got ${world.ending}`
    return (world.standing.AUS === 5 && world.standing.SER === 4) || `expected 5 and 4, got ${world.standing.AUS} and ${world.standing.SER}`
  } },
  { name: "Berlin can stop Vienna late only if something gives it a hold", run: () => {
    const vague = expectEnding(["blank", "harsh", "back", "most", "war", "private", "general", "hold"], "eastern")
    if (vague !== true) return vague
    const warned = expectEnding(["blank", "harsh", "back", "most", "war", "clear", "general", "hold"], "pledge")
    if (warned !== true) return warned
    return expectEnding(["limited", "harsh", "back", "most", "war", "private", "general", "hold"], "pledge")
  } },
  { name: "Other known paths end as they should", run: () => {
    const cases: [string[], EndingId][] = [
      [["blank", "strike", "private", "none"], "local"],
      [["blank", "harsh", "back", "most", "halt", "private", "none"], "pledge"],
      [["blank", "harsh", "back", "most", "war", "private", "general", "east", "neutral"], "eastern"],
      [["blank", "harsh", "back", "most", "war", "private", "general", "east", "mobilise", "neutral"], "continental"],
    ]
    for (const [path, ending] of cases) { const r = expectEnding(path, ending); if (r !== true) return r }
    return true
  } },
  { name: "An empty or unknown choice changes nothing", run: () => {
    const empty = nextStep(play([]).world), wrong = play(["", "nonsense"])
    if (empty !== "promise") return `expected promise first, got ${empty}`
    return wrong.trail.length === 0 || `expected no decisions, got ${wrong.trail.length}`
  } },
  { name: "Arrows and boxes stay inside the map", run: () => {
    for (const p of IDS) {
      const c = POWERS[p]
      if (c.x - c.w / 2 < 0 || c.x + c.w / 2 > 640 || c.y - HALF < 0 || c.y + HALF > 440) return `${c.name} is outside the map`
    }
    for (const id of ORDER) for (const o of STEPS[id].options) for (const m of o.moves) {
      const a = arrow(m.from, m.to)
      if (![a.x1, a.y1, a.x2, a.y2].every((n) => Number.isFinite(n) && n >= 0 && n <= 640)) return `bad arrow ${m.from} to ${m.to}`
    }
    return true
  } },
]