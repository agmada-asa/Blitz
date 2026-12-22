import { useState } from "react"
import type { ReactElement } from "react"
import {
  Stack, Row, Split, Card, Text, Disclosure, Button, Segmented, TextArea, Checkbox, Badge, Feedback, Hint, Stats,
  Stage, Passage, passageWords, useSaved, useAttempts, askBlitz, colour,
} from "blitz"
import type { Check, Colour, PassageMark } from "blitz"

// ---------------------------------------------------------------- Types

type Label = { id: string; label: string; colour: Colour; means: string }
type Item = {
  id: string
  line: number
  phrase: string
  label: string
  /** Other labels that can be defended for this phrase. */
  also?: string[]
  /** A small word the reading turns on, so marking it alone counts. */
  key?: string
  note: string
  clue: string
}
type Pass = { labels: Label[]; items: Item[]; overview: string }
type PassId = "imagery" | "argument"
type Sonnet = {
  id: string
  name: string
  text: string
  imagery: Pass
  argument: Pass
  prompt: string
  model: string
  points: string[]
}
type Range = { from: number; to: number }
type Result = Range & { item: Item; state: "found" | "different" | "missed"; as?: string }
type Extra = PassageMark & { tooLong: boolean }
type Aim = { label: string; done: boolean; note?: string }

// ---------------------------------------------------------------- The sonnets and the readings

const ARGUMENT_LABELS: Label[] = [
  { id: "claim", label: "Claim", colour: 1, means: "a point the speaker makes or repeats" },
  { id: "turn", label: "Turn", colour: 2, means: "words where the argument changes direction" },
  { id: "conclusion", label: "Conclusion", colour: 3, means: "what the speaker says follows from it all" },
  { id: "tension", label: "Tension", colour: 4, means: "words that complicate the argument or pull against it" },
]

const SONNET_73: Sonnet = {
  id: "73",
  name: "Sonnet 73",
  text: `That time of year thou mayst in me behold
When yellow leaves, or none, or few, do hang
Upon those boughs which shake against the cold,
Bare ruin'd choirs, where late the sweet birds sang.
In me thou see'st the twilight of such day
As after sunset fadeth in the west,
Which by and by black night doth take away,
Death's second self, that seals up all in rest.
In me thou see'st the glowing of such fire
That on the ashes of his youth doth lie,
As the death-bed whereon it must expire,
Consumed with that which it was nourish'd by.
This thou perceivest, which makes thy love more strong,
To love that well which thou must leave ere long.`,
  imagery: {
    labels: [
      { id: "season", label: "Season and tree", colour: 1, means: "autumn, winter, branches, birds" },
      { id: "light", label: "Day and fire", colour: 2, means: "light, darkness and burning" },
      { id: "death", label: "Death", colour: 3, means: "dying, or anything that stands in for it" },
      { id: "people", label: "Human life and work", colour: 4, means: "bodies, buildings, and things people do" },
    ],
    items: [
      { id: "leaves", line: 2, phrase: "yellow leaves, or none, or few", label: "season",
        note: "The order is strange. A tree goes from yellow leaves to few to none, but here “none” comes before “few”. The speaker seems to look, overstate the loss, then correct it, so the line hesitates over how much is left.",
        clue: "check the order in which something is counted." },
      { id: "boughs", line: 3, phrase: "boughs which shake against the cold", label: "season", also: ["people"],
        note: "Branches shake in wind; bodies shake with cold. “Against the cold” gives the tree a shiver, so the old body appears inside the tree before the poem says so.",
        clue: "one part of the tree behaves like a body." },
      { id: "choirs", line: 4, phrase: "Bare ruin'd choirs", label: "people", also: ["season"],
        note: "A choir is the part of a church where services are sung. Bare branches become the arches of a roofless church. Many readers think of the monasteries closed under Henry VIII, whose ruins still stood in Shakespeare's lifetime. Loss here is historical as well as natural.",
        clue: "an image sits inside the tree image, and it was built by people." },
      { id: "birds", line: 4, phrase: "sweet birds sang", label: "season", also: ["people"],
        note: "This is the only sound in the quatrain, and it is in the past tense. The birds stand where the singers in the church once stood, so one silence covers both.",
        clue: "listen for a sound that has stopped." },
      { id: "twilight", line: 5, phrase: "twilight of such day", label: "light",
        note: "The span of time shrinks from a year to a day. Twilight is also neither day nor night, so the speaker is placed at an edge, not yet at the end.",
        clue: "a new stretch of time replaces the year." },
      { id: "night", line: 7, phrase: "black night doth take away", label: "light", also: ["death"],
        note: "Night is given an action: it takes the light, as a thief would. In the line before, the light was fading by itself; now something removes it.",
        clue: "something that is not a person does something to the light." },
      { id: "second", line: 8, phrase: "Death's second self", label: "death",
        note: "Death is named for the first time, and only as a likeness: night is death's double. Sleep was the usual “second self” of death, so “rest” at the end of the line is already being prepared.",
        clue: "find the first time the real subject is named." },
      { id: "seals", line: 8, phrase: "seals up all in rest", label: "people", also: ["death"],
        note: "“Seals up” is what people do to a letter, a room or a coffin. “Rest” sounds gentle, but the verb is about closing something for good. The comfort and the threat share one line.",
        clue: "one verb closes something. What do people normally close that way?" },
      { id: "ashes", line: 10, phrase: "ashes of his youth", label: "light", also: ["death"],
        note: "“His” means “its” here. The fire lies on what its own earlier burning left behind, so youth is not just past: it is the bed the speaker now lies on.",
        clue: "the past is still present as a substance." },
      { id: "bed", line: 11, phrase: "death-bed", label: "death", also: ["light", "people"],
        note: "The likeness of line 8 has become a plain fact. The fire has a death-bed, and the word brings the human being back into the picture.",
        clue: "compare how death is named here with how it was named before." },
      { id: "consumed", line: 12, phrase: "Consumed with that which it was nourish'd by", label: "light", also: ["people", "death"],
        note: "A paradox: a fire is ended by the same burning that keeps it going. Applied to a person, living is what uses life up. This is the hardest thought in the poem, and it is told entirely through eating and feeding.",
        clue: "the same thing keeps the fire alive and ends it." },
    ],
    overview: "Three images, each with a shorter span: a season, a day, a fire. Spring and morning return, but a burnt-out fire does not. The couplet drops the pictures altogether.",
  },
  argument: {
    labels: ARGUMENT_LABELS,
    items: [
      { id: "behold", line: 1, phrase: "thou mayst in me behold", label: "claim",
        note: "The claim is about looking. The speaker does not say “I am old” but “you may see it in me”. The beloved is made a witness, which matters when the couplet says what the witness feels.",
        clue: "who is being asked to do something, and what?" },
      { id: "see1", line: 5, phrase: "In me thou see'st", label: "claim",
        note: "The same claim comes back with new evidence, but it has hardened: “thou mayst”, you may, is now “thou see'st”, you do.",
        clue: "compare the opening words with the opening of the poem." },
      { id: "see2", line: 9, phrase: "In me thou see'st", label: "claim",
        note: "The third statement repeats the second word for word. The argument moves by restating, not by adding reasons, so all the change is carried by the images.",
        clue: "words you have already heard come back." },
      { id: "perceive", line: 13, phrase: "This thou perceivest", label: "turn", also: ["claim"], key: "this",
        note: "Many sonnets turn at line 9. This one waits until line 13. “This” gathers up all twelve lines, and the subject moves from what is seen to what seeing does to the beloved.",
        clue: "one small word gathers up everything so far." },
      { id: "strong", line: 13, phrase: "makes thy love more strong", label: "conclusion", also: ["claim"],
        note: "The conclusion runs against what we might expect. Decay could put a lover off; the speaker says that seeing it makes love stronger. It is stated as a fact, though it may also be a hope.",
        clue: "what is said to follow from seeing all this?" },
      { id: "that", line: 14, phrase: "love that well", label: "tension", also: ["conclusion"], key: "that",
        note: "What is “that”? It may be the speaker, or the beloved's own youth, or life itself. If it is youth, the poem is also a warning that the beloved will age.",
        clue: "one pronoun does not say what it points to." },
      { id: "leave", line: 14, phrase: "thou must leave ere long", label: "tension", also: ["conclusion"],
        note: "We expect “lose”, since the speaker is the one dying. “Leave” makes the beloved the one who goes. The couplet that praises strong love also lets in the fear of being left.",
        clue: "one verb is not the one you would expect." },
    ],
    overview: "One claim made three times, then a late turn. The couplet sounds like a settled conclusion, but its smallest words, “that” and “leave”, keep it open.",
  },
  prompt: "How do the three images change as the poem goes on, and what does the couplet do with them?",
  model: "Each quatrain makes the same claim, “In me thou see'st”, over a shorter span: a season, a day, a dying fire. Spring and morning come back, but the fire is ended by what “it was nourish'd by”, so the images move from loss that repeats to loss that is final. The couplet turns from the speaker to the beloved and argues that seeing the end makes love stronger, though “leave ere long” makes the beloved the one who goes.",
  points: [
    "I said how the images differ, not only what they are",
    "I said what changes at the couplet",
    "I explained what a quoted word does, not only what it means",
  ],
}

const SONNET_18: Sonnet = {
  id: "18",
  name: "Sonnet 18",
  text: `Shall I compare thee to a summer's day?
Thou art more lovely and more temperate:
Rough winds do shake the darling buds of May,
And summer's lease hath all too short a date:
Sometime too hot the eye of heaven shines,
And often is his gold complexion dimm'd;
And every fair from fair sometime declines,
By chance or nature's changing course untrimm'd;
But thy eternal summer shall not fade
Nor lose possession of that fair thou owest;
Nor shall Death brag thou wander'st in his shade,
When in eternal lines to time thou growest:
So long as men can breathe or eyes can see,
So long lives this and this gives life to thee.`,
  imagery: {
    labels: [
      { id: "weather", label: "Summer and nature", colour: 1, means: "weather, seasons and growing things" },
      { id: "body", label: "Face and body", colour: 2, means: "features or behaviour that belong to a person" },
      { id: "law", label: "Law and property", colour: 3, means: "owning, renting and contracts" },
      { id: "time", label: "Death and time", colour: 4, means: "ending, lasting, and what comes after" },
    ],
    items: [
      { id: "day", line: 1, phrase: "summer's day", label: "weather",
        note: "The image is offered so that it can fail. The next seven lines list what is wrong with summer, so the praise comes from the comparison not being good enough.",
        clue: "find the image that the rest of the poem will test." },
      { id: "buds", line: 3, phrase: "shake the darling buds of May", label: "weather", also: ["body"],
        note: "“Darling” turns the buds into something loved and small, and “shake” is rough handling. Summer harms its own young growth.",
        clue: "something tender is being treated badly." },
      { id: "lease", line: 4, phrase: "summer's lease", label: "law", also: ["weather", "time"],
        note: "A lease is a right to hold something for a fixed term. Summer is only a tenant, and “date” in the same line is the day the term runs out. Keep this word in mind for line 10.",
        clue: "one word belongs in a contract, not in a garden." },
      { id: "eye", line: 5, phrase: "the eye of heaven", label: "body", also: ["weather"],
        note: "The sun becomes an eye. The beloved was to be compared to nature, but nature is now being described as a person, so the comparison has started to run backwards.",
        clue: "the sun is never named. What is it called?" },
      { id: "gold", line: 6, phrase: "gold complexion dimm'd", label: "body", also: ["weather"],
        note: "“Complexion” meant skin colour and also temperament. That links back to “temperate” in line 2: the sun has moods, and the beloved does not.",
        clue: "a word for skin is used of something without any." },
      { id: "course", line: 8, phrase: "nature's changing course untrimm'd", label: "weather", also: ["time", "body"],
        note: "“Untrimm'd” means stripped of ornament. Beside “course”, some readers also hear a ship whose sails are out of trim. Either way beauty is something put on, which can come off.",
        clue: "a verb about decoration ends the line." },
      { id: "eternal", line: 9, phrase: "eternal summer", label: "weather", also: ["time"],
        note: "A contradiction, since a summer is a season and seasons end. The poem takes back the image it has just rejected, but with its main fault removed.",
        clue: "two words that should not go together." },
      { id: "possession", line: 10, phrase: "possession of that fair thou owest", label: "law",
        note: "“Owest” here means “ownest”. This answers the lease in line 4: summer rents its beauty, and you own yours. The legal image joins the two halves of the poem.",
        clue: "an earlier image is answered here in the same vocabulary." },
      { id: "brag", line: 11, phrase: "Death brag", label: "time", also: ["body"],
        note: "Death is made into a boaster, and then denied the boast. A braggart is less frightening than a force of nature, so the image makes death easier to beat.",
        clue: "something abstract is given a personality." },
      { id: "shade", line: 11, phrase: "wander'st in his shade", label: "time", also: ["weather"],
        note: "Shade would be a relief on a day that is “too hot”. Here it is the land of the dead, and it recalls the “shadow of death” in Psalm 23. A summer word has turned cold.",
        clue: "a pleasant word from hot weather changes its meaning." },
      { id: "lines", line: 12, phrase: "eternal lines to time", label: "time", also: ["weather", "body", "law"],
        note: "“Lines” are lines of verse, and also lines of descent in a family. With “growest”, some readers see a shoot grafted on to a tree: the beloved is joined to time and grows with it.",
        clue: "one word means both a family and something on the page." },
    ],
    overview: "Summer is not just weather here. It is a tenant with a lease, and its sun is a face. The images of renting and owning link lines 4 and 10, which are easy to read as separate remarks.",
  },
  argument: {
    labels: ARGUMENT_LABELS,
    items: [
      { id: "shall", line: 1, phrase: "Shall I compare thee", label: "claim", also: ["tension"],
        note: "The poem opens with a proposal put as a question. It sounds modest, but it lets the speaker try out the usual compliment and then reject it.",
        clue: "what kind of sentence opens the poem?" },
      { id: "more", line: 2, phrase: "more lovely and more temperate", label: "claim",
        note: "The answer comes at once: the beloved is better than the comparison. “Temperate” is the word that gets argued, since every fault found in summer is a kind of excess or change.",
        clue: "the opening question gets an answer." },
      { id: "short", line: 4, phrase: "all too short a date", label: "claim",
        note: "Wind is a small complaint. This one is serious: summer ends. The case shifts from how summer feels to how long it lasts, which is what the rest of the poem is about.",
        clue: "one complaint about summer matters more than the rest." },
      { id: "every", line: 7, phrase: "every fair from fair sometime declines", label: "claim", also: ["tension"],
        note: "The argument widens from summer to everything beautiful. “Every” must include the beloved, so the speaker has created a problem that the next lines have to solve.",
        clue: "the case grows to cover more than summer." },
      { id: "but", line: 9, phrase: "But", label: "turn",
        note: "The turn is one word, at the start of line 9, where many sonnets place it. Before it, everything fades. After it, one thing does not.",
        clue: "look at how the quatrain starts." },
      { id: "fade", line: 9, phrase: "thy eternal summer shall not fade", label: "claim", also: ["turn"],
        note: "This is an assertion with no reason given yet. It flatly contradicts “every fair” two lines earlier, and we have to wait to learn how it could be true.",
        clue: "a bold statement arrives without a reason." },
      { id: "when", line: 12, phrase: "When in eternal lines", label: "claim", also: ["tension", "conclusion"], key: "when",
        note: "Here is the reason, and it slips in behind “When”. The beloved lasts on one condition: being in the poem. Beauty does not save anyone; being written about does.",
        clue: "a condition is slipped in at the end." },
      { id: "long", line: 13, phrase: "So long as men can breathe", label: "tension", also: ["conclusion"],
        note: "“So long as” sets a limit. The eternal summer lasts only while there are people to read. The claim is huge, but it is not quite eternity.",
        clue: "“eternal” quietly gains an end date." },
      { id: "life", line: 14, phrase: "this gives life to thee", label: "conclusion", also: ["claim", "tension"],
        note: "“This” is the poem. The conclusion is about the power of the verse, and the poem has still not told us one physical detail of the person it says it preserves.",
        clue: "what does “this” refer to?" },
    ],
    overview: "It starts as praise of a person and ends as a claim for a poem. The move happens in line 12, behind the word “When”.",
  },
  prompt: "The poem begins with a comparison and ends with a claim about poetry. How do the images carry it from one to the other?",
  model: "The first eight lines test summer as a compliment and find it wanting: it is windy, often too hot, and only on a lease with “all too short a date”. After “But”, the beloved gets an owner's rights, “possession of that fair”, and a summer that does not end. What secures this is not beauty but the poem's “eternal lines”, and the couplet admits the limit: it holds only “So long as men can breathe”.",
  points: [
    "I linked an image in the first half to one in the second",
    "I said where the poem starts to be about poetry",
    "I noticed a limit or condition on the claim",
  ],
}

const SONNET_130: Sonnet = {
  id: "130",
  name: "Sonnet 130",
  text: `My mistress' eyes are nothing like the sun;
Coral is far more red than her lips' red;
If snow be white, why then her breasts are dun;
If hairs be wires, black wires grow on her head.
I have seen roses damask'd, red and white,
But no such roses see I in her cheeks;
And in some perfumes is there more delight
Than in the breath that from my mistress reeks.
I love to hear her speak, yet well I know
That music hath a far more pleasing sound;
I grant I never saw a goddess go;
My mistress, when she walks, treads on the ground:
And yet, by heaven, I think my love as rare
As any she belied with false compare.`,
  imagery: {
    labels: [
      { id: "stock", label: "Stock praise", colour: 1, means: "a comparison that love poets often used" },
      { id: "plain", label: "Her as she is", colour: 2, means: "what the speaker reports instead" },
    ],
    items: [
      { id: "sun", line: 1, phrase: "the sun", label: "stock",
        note: "Eyes like suns were a standard compliment. The poem begins at the top of the list and refuses it in the first line. “Nothing like” is stronger than it needs to be, which is part of the joke.",
        clue: "start with the grandest comparison." },
      { id: "coral", line: 2, phrase: "Coral", label: "stock",
        note: "Coral lips were another regular compliment. The speaker does not say her lips are pale, only that coral is redder, which is true of anyone's.",
        clue: "something from the sea is used as a colour chart." },
      { id: "snow", line: 3, phrase: "snow be white", label: "stock",
        note: "White skin was the fashion in love poetry. By setting out “snow be white” as if it needed stating, the speaker treats a compliment as a measurement.",
        clue: "a standard for whiteness." },
      { id: "dun", line: 3, phrase: "her breasts are dun", label: "plain",
        note: "“Dun” is a dull greyish brown, a word often used of horses and cattle. A farmyard word lands where a jewel was expected. If you marked the whole line with one label, notice that it holds both kinds of image.",
        clue: "a colour word that belongs to animals." },
      { id: "wires", line: 4, phrase: "hairs be wires", label: "stock",
        note: "This was praise. Poets compared golden hair to gold wire, the fine thread used in jewellery and embroidery. Modern readers often take it as an insult and miss that a compliment is being mocked.",
        clue: "this sounds rude now, but it was once a compliment." },
      { id: "black", line: 4, phrase: "black wires grow on her head", label: "plain", also: ["stock"],
        note: "The speaker takes the comparison literally. If hair is wire, then wires “grow”, and the picture becomes absurd. The comparison looks foolish, not the woman.",
        clue: "what happens if a comparison is taken literally?" },
      { id: "roses", line: 5, phrase: "roses damask'd, red and white", label: "stock",
        note: "“Damask'd” means mingled red and white, like patterned cloth. The speaker has seen such roses, and gives the usual image its full beauty before saying that it does not apply.",
        clue: "a flower is described with a word from cloth." },
      { id: "perfume", line: 7, phrase: "some perfumes", label: "stock",
        note: "The images now move from sight to smell. “Some” is careful: some perfumes are sweeter than her breath, so others are not.",
        clue: "the poem changes from one sense to another." },
      { id: "reeks", line: 8, phrase: "from my mistress reeks", label: "plain",
        note: "In Shakespeare's time “reek” mostly meant to give off vapour, as smoke does. The meaning “stink” became the usual one later. It is still a blunt word to put beside perfume, but less cruel than it sounds now.",
        clue: "one verb has changed its meaning since 1609." },
      { id: "music", line: 10, phrase: "music hath a far more pleasing sound", label: "stock",
        note: "A third sense, hearing. Again the claim is modest and obviously true: music sounds better than talk. The exaggeration belongs to other poets.",
        clue: "listen for the next sense." },
      { id: "goddess", line: 11, phrase: "a goddess go", label: "stock",
        note: "“Go” means walk. Calling a woman a goddess was the largest compliment of all. The speaker answers that nobody can check it.",
        clue: "the biggest compliment of all comes late." },
      { id: "ground", line: 12, phrase: "treads on the ground", label: "plain",
        note: "The plainest image in the poem, and the turning point of its feeling. She is heavy, real and present. Goddesses only exist in verse.",
        clue: "find the most ordinary action in the poem." },
    ],
    overview: "Every stock image is set against something real. They run through sight, smell, hearing and movement, so by line 12 the poem has built a whole person out of comparisons it refused.",
  },
  argument: {
    labels: ARGUMENT_LABELS,
    items: [
      { id: "nothing", line: 1, phrase: "nothing like the sun", label: "claim",
        note: "The case opens with a denial. We expect praise from a love sonnet, so the first claim seems to be against her. It is really against the comparison.",
        clue: "what does the first line deny?" },
      { id: "if", line: 3, phrase: "If snow be white", label: "claim", also: ["tension"], key: "if",
        note: "“If … why then” is the shape of a proof. The speaker answers poetry with logic, and the stiffness of the logic is comic.",
        clue: "one sentence is built like a proof." },
      { id: "no", line: 6, phrase: "no such roses see I in her cheeks", label: "claim",
        note: "The speaker gives evidence as an eyewitness: “I have seen” roses, and “no such roses see I” here. The case rests on looking, where other poets rest on habit.",
        clue: "what is this claim based on?" },
      { id: "hear", line: 9, phrase: "I love to hear her speak", label: "tension", also: ["claim", "turn"],
        note: "The first plain statement of affection, four lines before the couplet. It is easy to miss because “yet” takes it back at once. It shows that the list of faults is not hostile.",
        clue: "something warm is said, then quickly covered." },
      { id: "grant", line: 11, phrase: "I grant I never saw a goddess go", label: "tension", also: ["claim"],
        note: "“I grant” is a debater's phrase, giving up a point in order to win a larger one. The point given up costs nothing, since no other poet has seen a goddess walk either.",
        clue: "a point is given away. Does it cost anything?" },
      { id: "yet", line: 13, phrase: "And yet", label: "turn",
        note: "Two words turn the whole poem. After twelve lines of what she is not, the speaker says what follows. The turn is late, so the joke runs as long as it can.",
        clue: "find where the direction changes." },
      { id: "rare", line: 13, phrase: "I think my love as rare", label: "conclusion", also: ["claim", "turn"],
        note: "“My love” may be the woman or the feeling. “I think” keeps to the speaker's honest manner: this is a judgement, not a boast.",
        clue: "what is claimed for her at last?" },
      { id: "belied", line: 14, phrase: "belied with false compare", label: "conclusion", also: ["claim", "tension"],
        note: "“Belied” means lied about. The target is now clear: “any she”, any woman, is misrepresented by false comparisons. Honest description turns out to be the higher praise.",
        clue: "who or what is found guilty at the end?" },
    ],
    overview: "It looks like an attack on a woman and turns out to be an attack on a way of writing. The twelve plain lines are what make the couplet believable.",
  },
  prompt: "What is the poem mocking, and how does the couplet change what the earlier lines meant?",
  model: "Line by line the speaker takes worn-out praise, such as coral, snow and roses, and tests it against a real woman, who is “nothing like the sun” and “treads on the ground”. The joke seems to be at her expense until “And yet”, when the target moves: other women are “belied with false compare”. Because the speaker has refused to flatter for twelve lines, the claim that she is “rare” can be believed.",
  points: [
    "I said what is being mocked, and it is not only the woman",
    "I explained why the plain lines make the praise stronger",
    "I explained what a quoted word does, not only what it means",
  ],
}

const SONNETS: Sonnet[] = [SONNET_73, SONNET_18, SONNET_130]
const PASSES: PassId[] = ["imagery", "argument"]
const PARTS = ["First quatrain", "Second quatrain", "Third quatrain", "Couplet"]
const STOP = new Set(
  "a an and are as at be but by do doth for from hath her his i if in is it my no nor of on or so some that the thee this thou thy to was when where which with".split(" "),
)
/** How many words longer than the phrase a mark may be and still count as pointing at it. */
const SPARE = 8
const MIN_WORDS = 40

// ---------------------------------------------------------------- Rules

function norm(word: string): string {
  return word.toLowerCase().replace(/[^a-z]/g, "")
}

/** Each line with its pieces of text and the word numbers they hold. */
function linesOf(text: string): (Range & { chunks: (Range & { text: string })[] })[] {
  let n = 0
  return text.split("\n").map((line) => {
    const from = n
    const chunks = line.split(" ").map((piece) => {
      const start = n
      n += passageWords(piece).length
      return { text: piece, from: start, to: n - 1 }
    })
    return { from, to: n - 1, chunks }
  })
}

function partOfLine(line: number): number {
  return Math.min(3, Math.floor((line - 1) / 4))
}

function locate(text: string, line: number, phrase: string): Range | null {
  const words = passageWords(text).map(norm)
  const target = passageWords(phrase).map(norm)
  const row = linesOf(text)[line - 1]
  if (!row || target.length === 0) return null
  for (let i = row.from; i + target.length - 1 <= row.to; i++) {
    if (target.every((word, j) => words[i + j] === word)) return { from: i, to: i + target.length - 1 }
  }
  return null
}

/** Joins words tapped one at a time into a phrase; longer marks stay as they were made. */
function joinTaps(marks: PassageMark[]): PassageMark[] {
  const out: PassageMark[] = []
  for (const mark of [...marks].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1]
    const single = mark.from === mark.to || (last !== undefined && last.from === last.to)
    if (last && single && last.label === mark.label && mark.from <= last.to + 1) last.to = Math.max(last.to, mark.to)
    else out.push({ ...mark })
  }
  return out
}

function overlaps(a: Range, b: Range): boolean {
  return a.from <= b.to && b.from <= a.to
}

function pointsAt(words: string[], target: Range, mark: Range, key?: string): boolean {
  if (!overlaps(target, mark)) return false
  if (mark.to - mark.from + 1 > target.to - target.from + 1 + SPARE) return false
  const isContent = (i: number) => !STOP.has(norm(words[i] ?? "")) || norm(words[i] ?? "") === key
  let hasContent = false
  for (let i = target.from; i <= target.to; i++) {
    if (!isContent(i)) continue
    hasContent = true
    if (i >= mark.from && i <= mark.to) return true
  }
  return !hasContent
}

function compare(text: string, items: Item[], marks: PassageMark[]): { results: Result[]; extras: Extra[] } {
  const words = passageWords(text)
  const joined = joinTaps(marks)
  const results = items.map((item): Result => {
    const range = locate(text, item.line, item.phrase) ?? { from: 0, to: 0 }
    const hits = joined.filter((mark) => pointsAt(words, range, mark, item.key))
    const good =
      hits.find((mark) => mark.label === item.label) ?? hits.find((mark) => (item.also ?? []).includes(mark.label))
    if (good) return { ...range, item, state: "found", as: good.label }
    const other = hits[0]
    if (other) return { ...range, item, state: "different", as: other.label }
    return { ...range, item, state: "missed" }
  })
  const extras = joined
    .filter((mark) => !results.some((result) => pointsAt(words, result, mark, result.item.key)))
    .map((mark) => ({ ...mark, tooLong: mark.to - mark.from + 1 > 16 }))
  return { results, extras }
}

function textOf(text: string, range: Range): string {
  return linesOf(text)
    .flatMap((line) => line.chunks)
    .filter((chunk) => overlaps(chunk, range))
    .map((chunk) => chunk.text)
    .join(" ")
}

/** Which parts of the sonnet have at least one mark. */
function partsMarked(text: string, marks: PassageMark[]): number[] {
  const found = new Set<number>()
  linesOf(text).forEach((line, i) => {
    if (marks.some((mark) => overlaps(line, mark))) found.add(partOfLine(i + 1))
  })
  return [...found].sort()
}

/** Parts of the sonnet that a piece of writing quotes, counting three or more words in a row. */
function partsQuoted(text: string, writing: string): number[] {
  const words = writing.split(/\s+/).map(norm).filter(Boolean)
  const lines = text.split("\n").map((line) => line.split(" ").map(norm))
  const found = new Set<number>()
  for (let i = 0; i + 2 < words.length; i++) {
    const three = words.slice(i, i + 3)
    if (three.every((word) => STOP.has(word))) continue
    const line = lines.findIndex((row) => row.some((_, j) => three.every((word, k) => row[j + k] === word)))
    if (line >= 0) found.add(partOfLine(line + 1))
  }
  return [...found].sort()
}

function countWords(writing: string): number {
  return writing.split(/\s+/).filter((word) => norm(word) !== "").length
}

function labelName(pass: Pass, id: string | undefined): string {
  return pass.labels.find((label) => label.id === id)?.label ?? ""
}

function labelColour(pass: Pass, id: string): string {
  return colour(pass.labels.find((label) => label.id === id)?.colour ?? "neutral")
}

// ---------------------------------------------------------------- Pieces of the page

/** What to aim for, each marked once it is met, with a count. */
function AimList(props: { title: string; items: Aim[] }): ReactElement {
  const met = props.items.filter((item) => item.done).length
  return (
    <Card title={props.title} note={`${met} of ${props.items.length} done`}>
      <Stack gap="sm">
        {props.items.map((item) => (
          <div key={item.label} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
            <Badge tone={item.done ? "good" : "neutral"}>{item.done ? "Done" : "To do"}</Badge>
            <div style={{ minWidth: 0, flex: 1 }}>
              <Text size="sm">{item.label}</Text>
              {item.note ? <Text muted size="sm">{item.note}</Text> : null}
            </div>
          </div>
        ))}
      </Stack>
    </Card>
  )
}

/** The sonnet with the reading on it: solid under what was marked, dashed under what was missed. */
function ReadPoem(props: { text: string; pass: Pass; results: Result[]; picked: string; onPick: (id: string) => void }): ReactElement {
  const { text, pass, results, picked, onPick } = props
  return (
    <div style={{ lineHeight: 2.1 }}>
      {linesOf(text).map((line, i) => {
        const pieces: { text: string; result?: Result }[] = []
        for (const chunk of line.chunks) {
          const result = results.find((r) => overlaps(r, chunk))
          const last = pieces[pieces.length - 1]
          if (last && last.result === result) last.text += " " + chunk.text
          else pieces.push({ text: chunk.text, result })
        }
        return (
          <div key={i} style={{ paddingLeft: "1.2em", textIndent: "-1.2em", marginTop: i > 0 && i % 4 === 0 ? 10 : 0 }}>
            {pieces.map((piece, j) => {
              const result = piece.result
              if (!result) return <span key={j}>{piece.text + " "}</span>
              const tint = labelColour(pass, result.item.label)
              const on = result.item.id === picked
              return (
                <span key={j}>
                  <span
                    role="button"
                    tabIndex={0}
                    aria-pressed={on}
                    onClick={() => onPick(result.item.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault()
                        onPick(result.item.id)
                      }
                    }}
                    style={{
                      cursor: "pointer",
                      paddingBottom: 2,
                      borderBottom: `3px ${result.state === "missed" ? "dashed" : "solid"} ${tint}`,
                      outline: on ? `2px solid ${tint}` : "none",
                      outlineOffset: 3,
                    }}
                  >
                    {piece.text}
                  </span>{" "}
                </span>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

/** Line by line: where the learner's marks fall beside where the reading's fall. */
function PoemMap(props: { text: string; pass: Pass; marks: PassageMark[]; results: Result[]; picked: string }): ReactElement {
  const { text, pass, marks, results, picked } = props
  const lines = linesOf(text)
  const unit = 145 / Math.max(...lines.map((line) => line.to - line.from + 1))
  const yOf = (i: number) => 30 + i * 16 + partOfLine(i + 1) * 8
  const block = (x: number, line: Range, range: Range) => {
    const from = Math.max(line.from, range.from)
    const to = Math.min(line.to, range.to)
    return { x: x + (from - line.from) * unit, width: (to - from + 1) * unit - 1 }
  }
  return (
    <Stage width={360} height={286} label="The 14 lines of the sonnet, with your marks on the left and the reading's on the right">
      <text x={40} y={18} fontSize={14} fill={colour("text")}>You</text>
      <text x={205} y={18} fontSize={14} fill={colour("text")}>This reading</text>
      {lines.map((line, i) => {
        const y = yOf(i)
        const width = (line.to - line.from + 1) * unit - 1
        return (
          <g key={i}>
            {i % 4 === 0 && <text x={28} y={y + 10} fontSize={12} textAnchor="end" fill={colour("muted")}>{i + 1}</text>}
            <rect x={40} y={y} width={width} height={10} rx={2} fill={colour("border")} />
            <rect x={205} y={y} width={width} height={10} rx={2} fill={colour("border")} />
            {marks.filter((mark) => overlaps(mark, line)).map((mark, j) => (
              <rect key={j} {...block(40, line, mark)} y={y} height={10} rx={2} fill={labelColour(pass, mark.label)} />
            ))}
            {results.filter((r) => overlaps(r, line)).map((r) => (
              <rect
                key={r.item.id}
                {...block(205, line, r)}
                y={y}
                height={10}
                rx={2}
                fill={labelColour(pass, r.item.label)}
                opacity={r.state === "missed" ? 1 : 0.35}
                stroke={r.item.id === picked ? colour("text") : "none"}
                strokeWidth={2}
              />
            ))}
          </g>
        )
      })}
    </Stage>
  )
}

function resultLine(pass: Pass, result: Result): string {
  const reads = labelName(pass, result.item.label)
  const yours = labelName(pass, result.as)
  if (result.state === "missed") return `You did not mark this. Label here: ${reads}.`
  if (result.state === "different") return `You marked this as ${yours}. This reading labels it ${reads}.`
  if (result.as !== result.item.label) return `You marked this as ${yours}, which can be defended. This reading labels it ${reads}.`
  return `You marked this as ${yours}, and so does this reading.`
}

// ---------------------------------------------------------------- The lab

export default function SonnetLab(): ReactElement {
  const [sonnetId, setSonnetId] = useSaved<string>("sonnet", "73")
  const [step, setStep] = useSaved<string>("step", "imagery")
  const sonnet = SONNETS.find((s) => s.id === sonnetId) ?? SONNET_73

  return (
    <Stack gap="lg">
      <Row justify="between" align="end">
        <Segmented
          label="Poem"
          value={sonnet.id}
          onChange={setSonnetId}
          options={SONNETS.map((s) => ({ value: s.id, label: s.name }))}
        />
        <Segmented
          label="Step"
          value={step}
          onChange={setStep}
          options={[
            { value: "imagery", label: "Imagery" },
            { value: "argument", label: "Argument" },
            { value: "write", label: "Your reading" },
          ]}
        />
      </Row>
      {step === "write" ? (
        <WriteStep key={sonnet.id} sonnet={sonnet} />
      ) : (
        <MarkStep
          key={`${sonnet.id}-${step}`}
          sonnet={sonnet}
          passId={step === "argument" ? "argument" : "imagery"}
          onNext={() => setStep(step === "argument" ? "write" : "argument")}
        />
      )}
      <Text muted size="sm">Shakespeare's Sonnets were first printed in 1609. Spelling is modernised here.</Text>
    </Stack>
  )
}

function MarkStep(props: { sonnet: Sonnet; passId: PassId; onNext: () => void }): ReactElement {
  const { sonnet, passId, onNext } = props
  const pass = sonnet[passId]
  const key = `${sonnet.id}-${passId}`
  const [allMarks, setAllMarks] = useSaved<Record<string, PassageMark[]>>("marks", {})
  const [compared, setCompared] = useSaved<Record<string, boolean>>("compared", {})
  const [chosen, setChosen] = useState<string>("")
  const { record } = useAttempts()

  const marks = allMarks[key] ?? []
  const done = compared[key] ?? false
  const { results, extras } = compare(sonnet.text, pass.items, marks)
  const missed = results.filter((r) => r.state === "missed")
  const found = results.filter((r) => r.state === "found")
  const different = results.filter((r) => r.state === "different")

  if (!done) {
    const phrases = joinTaps(marks).length
    const target = Math.ceil(pass.items.length * 0.7)
    const wanted = [...new Set(pass.items.map((item) => partOfLine(item.line)))]
    const parts = partsMarked(sonnet.text, marks).filter((part) => wanted.includes(part))
    const used = pass.labels.filter((label) => marks.some((mark) => mark.label === label.id))
    const next = missed[0]
    return (
      <Stack>
        <Text>
          {passId === "imagery"
            ? "Pick a label, then tap or drag across the words that make a picture or a comparison."
            : "Pick a label, then tap or drag across the words that make a point, change direction or cause trouble for the argument."}
        </Text>
        <Split
          main={
            <Card title={sonnet.name}>
              <Passage
                text={sonnet.text}
                labels={pass.labels.map(({ id, label, colour: tint }) => ({ id, label, colour: tint }))}
                marks={marks}
                onChange={(nextMarks) => setAllMarks((previous) => ({ ...previous, [key]: nextMarks }))}
              />
            </Card>
          }
          side={
            <Stack>
              <AimList
                title="Before you compare"
                items={[
                  {
                    label: wanted.length === 4 ? "Mark something in every quatrain and the couplet" : "Mark something in every quatrain",
                    done: parts.length === wanted.length,
                    note: `${parts.length} of ${wanted.length} parts`,
                  },
                  { label: "Find a use for every label", done: used.length === pass.labels.length, note: `${used.length} of ${pass.labels.length} used` },
                  { label: `Mark at least ${target} phrases`, done: phrases >= target, note: `${phrases} so far` },
                ]}
              />
              <Disclosure title="What the labels mean">
                <Stack gap="sm">
                  {pass.labels.map((label) => (
                    <Text key={label.id} size="sm">{`${label.label}: ${label.means}.`}</Text>
                  ))}
                </Stack>
              </Disclosure>
              <Hint label="Where to look next">
                {next
                  ? `${PARTS[partOfLine(next.item.line)] ?? ""}: ${next.item.clue}`
                  : "You have marked every phrase this reading picks out."}
              </Hint>
              <Button
                variant="primary"
                disabled={phrases < 3}
                onClick={() => {
                  setCompared((previous) => ({ ...previous, [key]: true }))
                  record({ score: found.length, outOf: results.length, label: `${sonnet.name}, ${passId}` })
                }}
              >
                Compare with a close reading
              </Button>
              {phrases < 3 && <Text muted size="sm">Mark at least 3 phrases to compare.</Text>}
            </Stack>
          }
        />
      </Stack>
    )
  }

  const queue = missed.length > 0 ? missed : results
  const current = results.find((r) => r.item.id === chosen) ?? queue[0]
  const place = queue.findIndex((r) => r.item.id === current?.item.id)
  const following = queue[(place + 1) % queue.length]

  return (
    <Stack>
      <Text>Solid lines are under phrases you marked, dashed lines under ones you missed. Tap a phrase to see what it does.</Text>
      <Split
        main={
          <Stack>
            <Card title={sonnet.name}>
              <Stack>
                <ReadPoem text={sonnet.text} pass={pass} results={results} picked={current?.item.id ?? ""} onPick={setChosen} />
                <Row gap="md">
                  {pass.labels.map((label) => (
                    <span key={label.id} style={{ borderBottom: `3px solid ${colour(label.colour)}` }}>{label.label}</span>
                  ))}
                </Row>
              </Stack>
            </Card>
            <Feedback tone="info" title="Taken together">{pass.overview}</Feedback>
            {extras.length > 0 && (
              <Card title="Marks only you made">
                <Stack gap="sm">
                  <Text size="sm">This is one reading, so these are not wrong. Keep a mark if you can say what the words do for the poem.</Text>
                  {extras.map((extra) => (
                    <Text key={`${extra.from}-${extra.label}`} size="sm">
                      {extra.tooLong
                        ? `Words from “${textOf(sonnet.text, { from: extra.from, to: extra.from + 3 })}” on, as ${labelName(pass, extra.label)}: this mark covers several ideas at once. Try picking out the exact words that do the work.`
                        : `“${textOf(sonnet.text, extra)}” as ${labelName(pass, extra.label)}`}
                    </Text>
                  ))}
                  <Row>
                    <Button
                      size="sm"
                      onClick={() =>
                        askBlitz(
                          `In Shakespeare's ${sonnet.name} I marked these phrases for ${passId}: ${extras
                            .slice(0, 5)
                            .map((extra) => `“${textOf(sonnet.text, { from: extra.from, to: Math.min(extra.to, extra.from + 15) })}” as ${labelName(pass, extra.label)}`)
                            .join("; ")}. Which of them can be defended in a close reading, and how?`,
                        )
                      }
                    >
                      Ask about these marks
                    </Button>
                  </Row>
                </Stack>
              </Card>
            )}
          </Stack>
        }
        side={
          <Stack>
            <Stats
              items={[
                { label: "Found", value: found.length, tone: "good" },
                { label: "Other label", value: different.length, tone: "warn" },
                { label: "Missed", value: missed.length },
              ]}
            />
            {current && (
              <Feedback
                tone={current.state === "found" ? "right" : current.state === "different" ? "partial" : "info"}
                title={`Line ${current.item.line}: “${current.item.phrase}”`}
              >
                <Stack gap="sm">
                  <Text size="sm" strong>{resultLine(pass, current)}</Text>
                  <Text size="sm">{current.item.note}</Text>
                </Stack>
              </Feedback>
            )}
            {following && queue.length > 1 && (
              <Button variant="primary" onClick={() => setChosen(following.item.id)}>
                {missed.length > 0 ? "Next one I missed" : "Next phrase"}
              </Button>
            )}
            <PoemMap text={sonnet.text} pass={pass} marks={marks} results={results} picked={current?.item.id ?? ""} />
            <Text muted size="sm">Bright blocks on the right are what you missed. Faint ones are phrases you marked.</Text>
            <Row>
              <Button onClick={onNext}>{passId === "imagery" ? "Go on to argument" : "Go on to your reading"}</Button>
              <Button
                variant="quiet"
                onClick={() => {
                  setAllMarks((previous) => ({ ...previous, [key]: [] }))
                  setCompared((previous) => ({ ...previous, [key]: false }))
                  setChosen("")
                }}
              >
                Clear and mark again
              </Button>
            </Row>
          </Stack>
        }
      />
    </Stack>
  )
}

function WriteStep(props: { sonnet: Sonnet }): ReactElement {
  const { sonnet } = props
  const [allMarks] = useSaved<Record<string, PassageMark[]>>("marks", {})
  const [writings, setWritings] = useSaved<Record<string, string>>("writing", {})
  const [shown, setShown] = useSaved<Record<string, boolean>>("model-shown", {})
  const [ticks, setTicks] = useSaved<Record<string, boolean>>("points", {})
  const [view, setView] = useState<string>("imagery")

  const passId: PassId = view === "argument" ? "argument" : "imagery"
  const writing = writings[sonnet.id] ?? ""
  const words = countWords(writing)
  const quoted = partsQuoted(sonnet.text, writing)
  const open = shown[sonnet.id] ?? false

  return (
    <Stack>
      <Text strong>{sonnet.prompt}</Text>
      <Split
        main={
          <Card title={sonnet.name}>
            <Stack>
              <Segmented
                label="Show my marks for"
                value={view}
                onChange={setView}
                options={[{ value: "imagery", label: "Imagery" }, { value: "argument", label: "Argument" }]}
              />
              <Passage
                key={passId}
                text={sonnet.text}
                labels={sonnet[passId].labels.map(({ id, label, colour: tint }) => ({ id, label, colour: tint }))}
                marks={allMarks[`${sonnet.id}-${passId}`] ?? []}
                onChange={() => undefined}
                locked
              />
            </Stack>
          </Card>
        }
        side={
          <Stack>
            <TextArea
              label="Your reading, in two to four sentences"
              value={writing}
              onChange={(value) => setWritings((previous) => ({ ...previous, [sonnet.id]: value }))}
              rows={8}
              count
            />
            <AimList
              title="A reading with evidence"
              items={[
                { label: `Write at least ${MIN_WORDS} words`, done: words >= MIN_WORDS, note: `${words} so far` },
                { label: "Quote three or more words in a row", done: quoted.length >= 1 },
                { label: "Quote from two different parts of the sonnet", done: quoted.length >= 2, note: quoted.map((part) => PARTS[part] ?? "").join(", ") },
              ]}
            />
            <Button
              variant="primary"
              disabled={open || words < MIN_WORDS || quoted.length < 1}
              onClick={() => setShown((previous) => ({ ...previous, [sonnet.id]: true }))}
            >
              Show a model reading
            </Button>
            {!open && (words < MIN_WORDS || quoted.length < 1) && (
              <Text muted size="sm">{`The model opens once you have ${MIN_WORDS} words and a quotation.`}</Text>
            )}
            {open && (
              <Stack>
                <Feedback tone="info" title="A model reading">{sonnet.model}</Feedback>
                <Text strong size="sm">Check your own against it</Text>
                {sonnet.points.map((point, i) => {
                  const id = `${sonnet.id}-${i}`
                  return (
                    <Checkbox
                      key={id}
                      label={point}
                      checked={ticks[id] ?? false}
                      onChange={(checked) => setTicks((previous) => ({ ...previous, [id]: checked }))}
                    />
                  )
                })}
                <Button
                  onClick={() =>
                    askBlitz(
                      `I am close reading Shakespeare's ${sonnet.name}. The question is: ${sonnet.prompt} My answer: ${writing} Which of my points needs better evidence from the text, and why?`,
                    )
                  }
                >
                  Ask for comments on mine
                </Button>
              </Stack>
            )}
          </Stack>
        }
      />
    </Stack>
  )
}

// ---------------------------------------------------------------- Checks

function eachPass(test: (sonnet: Sonnet, pass: Pass, name: string) => string | null): true | string {
  for (const sonnet of SONNETS) {
    for (const id of PASSES) {
      const problem = test(sonnet, sonnet[id], `${sonnet.name} ${id}`)
      if (problem) return problem
    }
  }
  return true
}

function modelMarks(sonnet: Sonnet, pass: Pass): PassageMark[] {
  return pass.items.map((item) => ({
    ...(locate(sonnet.text, item.line, item.phrase) ?? { from: -1, to: -1 }),
    label: item.label,
  }))
}

/** Marks one phrase in Sonnet 73's imagery and gives the state of one item. */
function stateAfter(line: number, phrase: string, label: string, id: string): string {
  const range = locate(SONNET_73.text, line, phrase)
  if (!range) return `phrase not found: ${phrase}`
  const { results } = compare(SONNET_73.text, SONNET_73.imagery.items, [{ ...range, label }])
  return results.find((r) => r.item.id === id)?.state ?? "no such item"
}

function expectState(got: string, wanted: string): true | string {
  return got === wanted || `expected ${wanted}, got ${got}`
}

export const checks: Check[] = [
  {
    name: "Each sonnet has 14 lines and its words are numbered as Passage numbers them",
    run: () => {
      for (const sonnet of SONNETS) {
        const lines = linesOf(sonnet.text)
        if (lines.length !== 14) return `${sonnet.name}: expected 14 lines, got ${lines.length}`
        const total = passageWords(sonnet.text).length
        const last = lines[13]?.to ?? -1
        if (last + 1 !== total) return `${sonnet.name}: expected ${total} words, got ${last + 1}`
      }
      return true
    },
  },
  {
    name: "Every phrase in the readings is in its line, with labels that exist",
    run: () =>
      eachPass((sonnet, pass, name) => {
        const ids = pass.labels.map((label) => label.id)
        for (const item of pass.items) {
          if (!locate(sonnet.text, item.line, item.phrase)) return `${name}: “${item.phrase}” is not in line ${item.line}`
          for (const id of [item.label, ...(item.also ?? [])]) if (!ids.includes(id)) return `${name}: no label ${id}`
        }
        const unused = ids.find((id) => !pass.items.some((item) => item.label === id))
        return unused ? `${name}: label ${unused} is never used` : null
      }),
  },
  {
    name: "Phrases in one reading do not overlap and have different ids",
    run: () =>
      eachPass((sonnet, pass, name) => {
        const marks = modelMarks(sonnet, pass)
        for (let i = 0; i < marks.length; i++) {
          for (let j = i + 1; j < marks.length; j++) {
            const a = marks[i]
            const b = marks[j]
            if (a && b && overlaps(a, b)) return `${name}: items ${i} and ${j} overlap`
          }
        }
        const ids = new Set(pass.items.map((item) => item.id))
        return ids.size === pass.items.length ? null : `${name}: expected ${pass.items.length} ids, got ${ids.size}`
      }),
  },
  {
    name: "The reading's own marks find everything, with nothing left over",
    run: () =>
      eachPass((sonnet, pass, name) => {
        const { results, extras } = compare(sonnet.text, pass.items, modelMarks(sonnet, pass))
        const found = results.filter((r) => r.state === "found").length
        if (found !== pass.items.length) return `${name}: expected ${pass.items.length} found, got ${found}`
        return extras.length === 0 ? null : `${name}: expected no extras, got ${extras.length}`
      }),
  },
  {
    name: "No marks, or one mark over the whole poem, finds nothing",
    run: () =>
      eachPass((sonnet, pass, name) => {
        const label = pass.items[0]?.label ?? ""
        const all = [{ from: 0, to: passageWords(sonnet.text).length - 1, label }]
        for (const marks of [[], all]) {
          const { results } = compare(sonnet.text, pass.items, marks)
          const hit = results.filter((r) => r.state !== "missed").length
          if (hit !== 0) return `${name}: expected 0 found with ${marks.length} marks, got ${hit}`
        }
        return null
      }),
  },
  { name: "One key word is enough to find a phrase", run: () => expectState(stateAfter(2, "leaves", "season", "leaves"), "found") },
  { name: "A label that can be defended counts", run: () => expectState(stateAfter(4, "choirs", "season", "choirs"), "found") },
  { name: "The wrong label is reported as different", run: () => expectState(stateAfter(5, "twilight", "season", "twilight"), "different") },
  { name: "Marking only a small linking word does not count", run: () => expectState(stateAfter(2, "or", "season", "leaves"), "missed") },
  {
    name: "A small word that a reading turns on counts when it is marked alone",
    run: () => {
      for (const sonnet of SONNETS) {
        for (const item of sonnet.argument.items) {
          if (!item.key) continue
          const range = locate(sonnet.text, item.line, item.key)
          if (!range) return `“${item.key}” is not in line ${item.line} of ${sonnet.name}`
          const { results, extras } = compare(sonnet.text, sonnet.argument.items, [{ ...range, label: item.label }])
          if (results.find((r) => r.item === item)?.state !== "found" || extras.length) return `“${item.key}” in ${sonnet.name} was not found`
        }
      }
      return true
    },
  },
  {
    name: "Words tapped one at a time join, and unmatched marks are kept as extras",
    run: () => {
      const range = locate(SONNET_73.text, 6, "after sunset fadeth")
      if (!range) return "expected to find the phrase in line 6"
      const taps = [0, 1, 2].map((i) => ({ from: range.from + i, to: range.from + i, label: "light" }))
      const { extras } = compare(SONNET_73.text, SONNET_73.imagery.items, taps)
      const first = extras[0]
      if (extras.length !== 1 || !first) return `expected 1 extra, got ${extras.length}`
      const text = textOf(SONNET_73.text, first)
      return text === "after sunset fadeth" || `expected “after sunset fadeth”, got “${text}”`
    },
  },
  {
    name: "A whole line marked as the turn in Sonnet 18 finds the turn",
    run: () => {
      const range = locate(SONNET_18.text, 9, "But thy eternal summer shall not fade")
      if (!range) return "expected to find line 9"
      const { results } = compare(SONNET_18.text, SONNET_18.argument.items, [{ ...range, label: "turn" }])
      return expectState(results.find((r) => r.item.id === "but")?.state ?? "no such item", "found")
    },
  },
  {
    name: "Marks are counted in the right parts of the sonnet",
    run: () => {
      const last = passageWords(SONNET_73.text).length - 1
      const got = partsMarked(SONNET_73.text, [{ from: 0, to: 0, label: "claim" }, { from: last, to: last, label: "claim" }]).join(",")
      return got === "0,3" || `expected 0,3, got ${got}`
    },
  },
  {
    name: "Model readings meet the writing goals; blank and unquoted writing do not",
    run: () => {
      for (const sonnet of SONNETS) {
        const parts = partsQuoted(sonnet.text, sonnet.model).length
        if (parts < 2) return `${sonnet.name}: expected 2 or more parts quoted, got ${parts}`
        if (countWords(sonnet.model) < MIN_WORDS) return `${sonnet.name}: model has only ${countWords(sonnet.model)} words`
        const none = partsQuoted(sonnet.text, "").length + partsQuoted(sonnet.text, "The poet uses many images to show feelings about getting older.").length
        if (none !== 0) return `${sonnet.name}: expected 0 parts quoted, got ${none}`
      }
      return true
    },
  },
]