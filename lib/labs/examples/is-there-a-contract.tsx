import { useState } from "react"
import type { KeyboardEvent } from "react"
import {
  Stack, Row, Split, Card, Text, Badge, Divider, Disclosure, Button, Select, Feedback, Hint, ProgressBar,
  Results, Segmented, Stage, Passage, passageWords, colour, useSaved, useAttempts, askBlitz,
} from "blitz"
import type { Check, PassageMark } from "blitz"

// ------------------------------------------------------------ The law, as rules

type LinkId = "agreement" | "consideration" | "intention" | "certainty"
type LinkState = "holds" | "breaks"
type Links = Partial<Record<LinkId, LinkState>>
type LabelId = "offer" | "acceptance" | "obstacle"

type Facts = {
  known: boolean
  offer: "open" | "killed" | "invitation"
  reply: "yes" | "conduct" | "silence" | "vague" | "counter"
  byPost: boolean
  /** Hours on one clock, so events can be put in order. */
  sentAt: number
  arrivesAt: number | null
  withdrawnAt: number | null
  consideration: "exchange" | "requested" | "past"
  setting: "business" | "separated" | "family"
  terms: "fixed" | "formula" | "toAgree"
}

const PLAIN: Facts = {
  known: true, offer: "open", reply: "yes", byPost: false, sentAt: 0, arrivesAt: 0, withdrawnAt: null,
  consideration: "exchange", setting: "business", terms: "fixed",
}

const LINKS: { id: LinkId; name: string; question: string }[] = [
  { id: "agreement", name: "Agreement", question: "Was there an offer still open, met by a matching acceptance that took effect in time?" },
  { id: "consideration", name: "Consideration", question: "Did each side give or promise something in exchange for the other's promise, and not before it?" },
  { id: "intention", name: "Intention", question: "Would a reasonable person think these two meant to be legally bound? Business deals start with yes, family ones with no." },
  { id: "certainty", name: "Certainty", question: "Could a court say what was promised without writing part of the deal itself?" },
]

type Finding = { holds: boolean; why: string }

function agreementOf(f: Facts): Finding {
  if (!f.known) return { holds: false, why: "Nobody can accept an offer they do not know about." }
  if (f.offer === "killed") return { holds: false, why: "The counter-offer ended the first offer, so there was nothing left to accept." }
  if (f.offer === "invitation") return { holds: false, why: "The words were too general to be an offer, so there was nothing to accept." }
  if (f.reply === "silence") return { holds: false, why: "Silence is not acceptance." }
  if (f.reply === "vague") return { holds: false, why: "The offer was never accepted. A reply that commits to nothing is not a yes." }
  if (f.reply === "counter") return { holds: false, why: "The reply changed the terms, so it was a new offer and not an acceptance." }
  const effective = f.byPost ? f.sentAt : f.arrivesAt
  if (effective === null) return { holds: false, why: "The acceptance never reached the other side." }
  if (f.withdrawnAt !== null && f.withdrawnAt <= effective) {
    return { holds: false, why: "The withdrawal arrived before the acceptance took effect." }
  }
  if (f.reply === "conduct") return { holds: true, why: "The offer was accepted by conduct." }
  return { holds: true, why: "An open offer was met by a matching acceptance." }
}

function assess(f: Facts): Record<LinkId, Finding> {
  return {
    agreement: agreementOf(f),
    consideration:
      f.consideration === "past"
        ? { holds: false, why: "The work was finished before the promise was made, so it is past consideration." }
        : f.consideration === "requested"
          ? { holds: true, why: "The work was asked for and both sides expected it to be paid for." }
          : { holds: true, why: "Each side gave something in exchange." },
    intention:
      f.setting === "family"
        ? { holds: false, why: "Promises within a household are presumed not to be legally binding." }
        : f.setting === "separated"
          ? { holds: true, why: "A couple who have separated bargain at arm's length." }
          : { holds: true, why: "Business dealings are presumed to be legally binding." },
    certainty:
      f.terms === "toAgree"
        ? { holds: false, why: "The price was left for the parties to agree, and they never did." }
        : f.terms === "formula"
          ? { holds: true, why: "The price can be fixed without a new agreement." }
          : { holds: true, why: "The main terms are clear." },
  }
}

function isContract(f: Facts): boolean {
  const a = assess(f)
  return LINKS.every((l) => a[l.id].holds)
}

function linksOf(f: Facts): Links {
  const a = assess(f)
  const out: Links = {}
  for (const l of LINKS) out[l.id] = a[l.id].holds ? "holds" : "breaks"
  return out
}

function verdictOf(links: Links): "contract" | "none" | "undecided" {
  if (LINKS.some((l) => !links[l.id])) return "undecided"
  return LINKS.every((l) => links[l.id] === "holds") ? "contract" : "none"
}

// ------------------------------------------------------------ Authorities

const AUTHORITIES: { id: string; name: string; rule: string }[] = [
  { id: "adams", name: "Adams v Lindsell (1818)", rule: "Where post is the expected way to reply, acceptance takes effect when the letter is posted." },
  { id: "balfour", name: "Balfour v Balfour [1919]", rule: "Arrangements between spouses living together are presumed not to be legally binding." },
  { id: "brogden", name: "Brogden v Metropolitan Railway (1877)", rule: "An offer can be accepted by conduct, such as acting on the deal." },
  { id: "butler", name: "Butler Machine Tool v Ex-Cell-O [1979]", rule: "When standard forms clash, each new form is a counter-offer. The last one accepted sets the terms." },
  { id: "byrne", name: "Byrne v Van Tienhoven (1880)", rule: "Withdrawing an offer only works once it reaches the other side." },
  { id: "carlill", name: "Carlill v Carbolic Smoke Ball [1893]", rule: "An advert can be an offer to anyone if it shows a clear promise. Doing what it asks is acceptance." },
  { id: "felthouse", name: "Felthouse v Bindley (1862)", rule: "The person making an offer cannot treat silence as acceptance." },
  { id: "foley", name: "Foley v Classique Coaches [1934]", rule: "An open price need not be fatal if the deal has been acted on and there is a way to settle disputes." },
  { id: "hyde", name: "Hyde v Wrench (1840)", rule: "A counter-offer ends the original offer." },
  { id: "may", name: "May & Butcher v The King [1934]", rule: "An agreement to agree the price later is not a complete contract." },
  { id: "merritt", name: "Merritt v Merritt [1970]", rule: "Spouses who have separated are taken to intend their agreements to be binding." },
  { id: "pao", name: "Pao On v Lau Yiu Long [1980]", rule: "An earlier act can count if it was requested, payment was expected, and the promise would have been enforceable if made in advance." },
  { id: "partridge", name: "Partridge v Crittenden [1968]", rule: "An ordinary advert of goods for sale is an invitation to treat, not an offer." },
  { id: "roscorla", name: "Roscorla v Thomas (1842)", rule: "A promise made after the event is not supported by what was already done." },
  { id: "stevenson", name: "Stevenson, Jacques v McLean (1880)", rule: "Asking about the terms is not a counter-offer, so the offer stays open." },
]

function authorityName(id: string): string {
  return AUTHORITIES.find((a) => a.id === id)?.name ?? ""
}

// ------------------------------------------------------------ The client files

type Key = { accept: string[]; allow?: string[]; tip: string }
type Change = { text: string; patch: Partial<Facts>; note: string }
type ClientCase = {
  id: string
  title: string
  client: string
  story: string
  keys: Record<LabelId, Key>
  facts: Facts
  authorities: string[]
  hint: string
  advice: string
  changes: Change[]
}

const CASES: ClientCase[] = [
  {
    id: "van",
    title: "The Transit",
    client: "Dele, dog groomer",
    story: `I groom dogs from a van, and mine died in March. Last Tuesday I saw an advert online: "2019 Transit, 61,000 miles, £8,400. Good runner." That is cheap. I emailed the garage straight away: "I will buy the Transit for £8,400 and can collect on Friday." They wrote back within the hour: "Thanks for getting in touch, we will come back to you." I took that as settled. I told two customers I was back on the road and paid £90 for a roof box. On Thursday I rang to arrange collection and they had sold it to someone else for £8,900. They advertised it at a price and I agreed to that price. Surely that is a deal?`,
    keys: {
      offer: { accept: ["I will buy the Transit for £8,400 and can collect on Friday"], tip: "If the advert were an offer, the garage would be bound to everyone who replied. Who first made a promise they were ready to be held to?" },
      acceptance: { accept: [], tip: "Look for a clear yes to the offer. Being polite is not the same as agreeing." },
      obstacle: { accept: ["Thanks for getting in touch, we will come back to you", "I saw an advert online", "2019 Transit, 61,000 miles, £8,400. Good runner"], tip: "Which words show that the garage had not committed itself?" },
    },
    facts: { ...PLAIN, reply: "vague" },
    authorities: ["partridge"],
    hint: "Decide what the advert was in law first. That tells you which message was the offer.",
    advice: "No contract. The advert was an invitation to treat, so Dele's email was the offer. The garage's reply promised nothing, so that offer was never accepted and the garage was free to sell to someone else. The roof box and the lost time do not change this.",
    changes: [
      { text: "The advert said \"genuine bargain, priced to sell\".", patch: {}, note: "Sales talk does not turn an ordinary advert into an offer. Dele's email is still an offer without an acceptance." },
      { text: "The garage replied: \"Done. It is yours, see you on Friday.\"", patch: { reply: "yes" }, note: "That is a clear acceptance of Dele's offer. Selling the van to someone else would then be a breach." },
      { text: "Dele emailed within one minute of the advert going up.", patch: {}, note: "Being first does not matter if there is no offer to accept. An invitation to treat can be answered quickly and still bind nobody." },
    ],
  },
  {
    id: "horsebox",
    title: "The horsebox",
    client: "Morag, riding instructor",
    story: `My old horsebox failed its MOT, so a friend put me in touch with Ellis, who had one to sell. On 2 May Ellis emailed: "You can have the horsebox for £9,000. Let me know by the 10th." It is a nice box, but my sister says nobody pays the asking price. So on 4 May I wrote: "I will give you £8,200 for it, cash." Nothing came back. I assumed Ellis was away at a show. On 7 May, well before the deadline, I wrote again: "Fine, £9,000 it is. I accept." Ellis rang that evening and said it had gone to a cousin. But I had until the 10th, and I said yes on the 7th!`,
    keys: {
      offer: { accept: ["You can have the horsebox for £9,000", "Fine, £9,000 it is. I accept"], allow: ["I will give you £8,200 for it, cash", "Let me know by the 10th"], tip: "Find the message that first promised to sell at a fixed price." },
      acceptance: { accept: [], tip: "Writing \"I accept\" only works if the offer is still open. What had happened to it by 7 May?" },
      obstacle: { accept: ["I will give you £8,200 for it, cash"], tip: "One of Morag's own messages did the damage." },
    },
    facts: { ...PLAIN, offer: "killed" },
    authorities: ["hyde"],
    hint: "Follow the £9,000 offer through each date. Is it still alive on 7 May?",
    advice: "No contract. Ellis offered to sell at £9,000. Morag's £8,200 message was a counter-offer, which rejected and ended that offer. The deadline did not bring it back. The 7 May message was a new offer by Morag at £9,000, and Ellis did not accept it.",
    changes: [
      { text: "Morag sent the second message on 5 May, not 7 May.", patch: {}, note: "The offer ended when the counter-offer was made. Coming back sooner does not revive it." },
      { text: "Ellis's email said: \"I promise to hold it for you until the 10th.\"", patch: {}, note: "The counter-offer still ended the offer. A promise to keep an offer open also does not bind unless something is given for it." },
      { text: "On 4 May Morag wrote: \"Would you consider payment in two halves?\"", patch: { offer: "open" }, note: "That only asks about terms, so the £9,000 offer survives, as in Stevenson, Jacques v McLean. Morag's 7 May message accepts it before Ellis says the box has gone." },
    ],
  },
  {
    id: "oak",
    title: "The oak boards",
    client: "Tomasz, kitchen fitter",
    story: `I fit kitchens, and I had a big job starting in June. A timber yard rang on the Friday and then confirmed by email: "200 oak boards at £31 each, yours if you say so by 5pm Monday." On Monday at 10am I emailed: "Could you do delivery in two loads, or does it have to be one?" They never answered, which is typical. My partner told me to stop messing about. So at 2pm I emailed: "We accept. All 200 boards at £31 each, please." I know they read it, because I got a read receipt at 2.05pm. At 4pm the yard rang to say they had sold the lot that morning to a builder at £36, and that my question had killed the deal anyway. I now have to find £6,200 worth of oak somewhere else.`,
    keys: {
      offer: { accept: ["200 oak boards at £31 each, yours if you say so by 5pm Monday"], tip: "Look for a promise with a quantity, a price and a time limit." },
      acceptance: { accept: ["We accept. All 200 boards at £31 each, please"], tip: "Which message says yes to exactly what was offered?" },
      obstacle: { accept: [], tip: "The yard points to the 10am question and the morning sale. Does the question propose a new term? When did Tomasz hear about the sale?" },
    },
    facts: { ...PLAIN, sentAt: 14, arrivesAt: 14, withdrawnAt: 16 },
    authorities: ["stevenson", "byrne"],
    hint: "Compare the 10am message with Morag's £8,200 message. Then put the 2pm email and the 4pm call in order.",
    advice: "There is a contract. The yard's email was a firm offer. The 10am message only asked about delivery, so it was not a counter-offer. Tomasz accepted at 2pm, inside the deadline. The offer could have been withdrawn before then, but the yard told Tomasz nothing until 4pm. Selling the boards twice puts the yard in breach.",
    changes: [
      { text: "The yard sent a withdrawal at 1pm, but to the wrong email address.", patch: {}, note: "A withdrawal must reach the other side. One that never arrives leaves the offer open, following Byrne v Van Tienhoven." },
      { text: "The yard's call about the sale came at 1pm.", patch: { withdrawnAt: 13 }, note: "Now the news reaches Tomasz before the 2pm acceptance. The offer had gone. The promise to wait until 5pm was not binding, because nothing was given for it." },
      { text: "Tomasz also asked who the driver was and whether they needed parking.", patch: {}, note: "More questions are still only questions. None of them proposes different terms." },
    ],
  },
  {
    id: "chairs",
    title: "The café chairs",
    client: "Ines, café owner",
    story: `I run a café with twenty seats. In April a furniture dealer came in for a flat white, looked round and said my chairs were a disgrace, which was rude but fair. Next day I got an email: "I can let you have twelve beech chairs at £50 each, £600 the lot." It went on: "If I hear nothing by Friday I will take it that we have a deal." I did think about it. I even measured the space by the window and told my staff we might get new chairs. But it was the week the freezer broke, and I never replied. On Monday an invoice arrived for £600. The dealer says I had every chance to say no, and that another buyer was turned away because of me. Do I have to pay?`,
    keys: {
      offer: { accept: ["I can let you have twelve beech chairs at £50 each, £600 the lot"], allow: ["If I hear nothing by Friday I will take it that we have a deal"], tip: "Look for the goods and the price." },
      acceptance: { accept: [], tip: "Did Ines ever tell the dealer yes, in words or by what was done?" },
      obstacle: { accept: ["If I hear nothing by Friday I will take it that we have a deal", "I never replied"], tip: "The dealer is relying on something that did not happen. Mark it, or the words that tried to make it count." },
    },
    facts: { ...PLAIN, reply: "silence" },
    authorities: ["felthouse"],
    hint: "Can the person making an offer decide that doing nothing means yes?",
    advice: "No contract, so the invoice need not be paid. The dealer made a clear offer, but Ines did not accept it. The dealer could not make silence count as a yes. Thinking about the chairs, or mentioning them to staff, was not communicated to the dealer.",
    changes: [
      { text: "Ines told a waiter: \"I have decided to take those chairs.\"", patch: {}, note: "A decision has to be communicated to the person who made the offer. In Felthouse v Bindley the nephew had made up his mind to sell, but had not told his uncle." },
      { text: "The dealer gave Ines a whole month to object.", patch: {}, note: "More time to object is still a rule that silence means yes. Ines had no duty to answer." },
      { text: "The chairs were delivered on Monday and Ines put them out for customers.", patch: { reply: "conduct" }, note: "Using the chairs as the owner would is acceptance by conduct, the idea in Brogden v Metropolitan Railway. Ines would owe £600." },
    ],
  },
  {
    id: "classes",
    title: "Thirty classes",
    client: "Yusuf, office worker",
    story: `There is a gym by my office with a huge poster in the window: "Finish 30 classes in June and we will pay you £250." Underneath it said: "We have put £10,000 aside for this." I joined in May, before the poster went up, because my doctor told me to move more. I read the poster on 1 June and went for it. I did spin, which I hated, and yoga, which I hated more. By 29 June I had finished all 30 classes, and they stamped my card each time. I did not tell anybody I was trying for the money. When I asked for the £250 the manager laughed. Apparently it was only an advert, nobody expects to be paid for exercising, and I should have told the desk I was taking part.`,
    keys: {
      offer: { accept: ["Finish 30 classes in June and we will pay you £250"], allow: ["We have put £10,000 aside for this"], tip: "Most adverts are not offers, but this one says exactly what to do and what will be paid." },
      acceptance: { accept: ["I had finished all 30 classes"], allow: ["they stamped my card each time"], tip: "The poster asks for an act and not a reply. When was that act complete?" },
      obstacle: { accept: [], tip: "The manager gives three excuses. Test each one: does the poster ask anyone to give notice?" },
    },
    facts: { ...PLAIN, reply: "conduct" },
    authorities: ["carlill"],
    hint: "This poster asks for an act in return for money. Think about how that kind of offer is accepted.",
    advice: "There is a contract, and Yusuf is owed £250. The poster was a unilateral offer to anyone who did the classes, and the £10,000 set aside shows it was meant seriously. Finishing the 30 classes was both the acceptance and the consideration. An offer like this does not require notice that someone is taking part.",
    changes: [
      { text: "Yusuf mainly wanted to get fit and hardly cared about the money.", patch: {}, note: "Motive does not matter as long as Yusuf knew of the offer and did what it asked. Williams v Carwardine (1833) says the same about a reward." },
      { text: "Yusuf first noticed the poster on 30 June, after the last class.", patch: { known: false }, note: "An act done without knowing of the offer does not accept it. The Australian case R v Clarke (1927) is the usual authority." },
      { text: "The poster only said: \"Big rewards for June regulars!\"", patch: { offer: "invitation" }, note: "There is no definite act and no definite sum. A reasonable reader would see sales talk and not a promise." },
    ],
  },
  {
    id: "linen",
    title: "The hotel linen",
    client: "Grace, laundry owner",
    story: `My laundry does hotel linen. A hotel wrote to us on the Monday: "We offer you our linen contract for 12 months at £1,100 a month. Please reply by post." It reached us on the Wednesday. I had the flu, so my son wrote the reply for me: "We are happy to accept your offer of 12 months at £1,100 a month." That went first class, properly stamped and addressed, at 9am on Thursday. At 3pm on Thursday the hotel emailed: "Please ignore our letter, we are withdrawing it." I felt sick, and not only from the flu. Our letter reached them on Saturday. They say they pulled out two days before they heard from us, and I have already turned a school away.`,
    keys: {
      offer: { accept: ["We offer you our linen contract for 12 months at £1,100 a month"], allow: ["Please reply by post"], tip: "Look at the hotel's first letter." },
      acceptance: { accept: ["We are happy to accept your offer of 12 months at £1,100 a month"], allow: ["That went first class, properly stamped and addressed, at 9am on Thursday"], tip: "Mark the words that say yes to the hotel's terms." },
      obstacle: { accept: [], tip: "The hotel's email looks fatal. Had the acceptance already taken effect by 3pm on Thursday?" },
    },
    facts: { ...PLAIN, byPost: true, sentAt: 9, arrivesAt: 57, withdrawnAt: 15 },
    authorities: ["adams", "byrne"],
    hint: "Two messages crossed. Work out the moment each one took effect.",
    advice: "There is a contract. The hotel asked for a reply by post, so the postal rule applies and the acceptance took effect when it was posted at 9am on Thursday. A withdrawal only works when it reaches the other side, and this one came six hours too late.",
    changes: [
      { text: "The reply was lost in the post and never reached the hotel.", patch: { arrivesAt: null }, note: "Under the postal rule a properly posted acceptance binds even if it never arrives, as in Household Fire Insurance v Grant (1879)." },
      { text: "The hotel's email arrived at 8am on Thursday.", patch: { withdrawnAt: 8 }, note: "The offer was withdrawn an hour before the letter was posted, so there was nothing left to accept." },
      { text: "Grace accepted by email at 4pm on Thursday and posted nothing.", patch: { byPost: false, sentAt: 16, arrivesAt: 16 }, note: "The postal rule no longer helps. The 3pm withdrawal had already arrived when this acceptance was sent." },
    ],
  },
  {
    id: "flood",
    title: "The flooded shop",
    client: "Bronwen, bookseller",
    story: `When the river came up in January, the antiques shop next door was under a foot of water. The owner, Kit, was stuck abroad. We are not friends, we just share a wall. Nobody asked me to help, but I had the spare key, so I spent a whole weekend moving stock upstairs and running my own pump. I reckon I saved about £20,000 of furniture. Kit got back ten days later, saw it all and said: "I will pay you £1,500 for everything you did." I said: "That is very good of you, yes please." We shook hands and I wrote the figure in my diary. That was five months ago. Now Kit says business is slow and the money was never really owed. A promise is a promise, isn't it?`,
    keys: {
      offer: { accept: ["I will pay you £1,500 for everything you did"], tip: "Mark the promise of money, even if you doubt it can be enforced." },
      acceptance: { accept: ["That is very good of you, yes please"], allow: ["We shook hands"], tip: "Bronwen did say yes. Mark where." },
      obstacle: { accept: ["Nobody asked me to help", "I spent a whole weekend moving stock upstairs and running my own pump", "Kit got back ten days later"], tip: "Put the work and the promise in date order. Which came first?" },
    },
    facts: { ...PLAIN, consideration: "past" },
    authorities: ["roscorla"],
    hint: "What did Bronwen give in return for the £1,500 promise, and when?",
    advice: "No contract. Kit's promise was clear and Bronwen agreed to it, but the work was already finished and nobody had asked for it. That is past consideration, so nothing was given in exchange for the promise. A handshake and a diary note do not fix that.",
    changes: [
      { text: "Kit wrote the promise in a signed letter.", patch: {}, note: "Writing proves the promise but does not supply consideration. A properly executed deed would be different, because a deed needs none." },
      { text: "Kit promised £15,000, closer to the value saved.", patch: {}, note: "Courts do not ask whether consideration is a fair price, only whether there is any. Here there is still none." },
      { text: "Kit rang during the flood: \"Please save what you can and I will pay you for it.\"", patch: { consideration: "requested" }, note: "The work was requested and both sides expected payment, so the later promise only fixes the amount. This is the exception in Pao On v Lau Yiu Long." },
    ],
  },
  {
    id: "camper",
    title: "The campervan",
    client: "Rosa, nurse",
    story: `Sam and I have been married for eleven years and, on paper, we still are. Sam moved out last February and lives in Leeds with someone from the choir. We met in a café that March to sort out money. It was horrible. The campervan and its loan are both in Sam's name, so before I would leave I made Sam write this down and sign it: "If you pay off the £3,600 left on the campervan loan, I will transfer the campervan to you." I paid £300 a month from then on, on top of everything else. I made the last of the 12 payments this March, and the loan is cleared. Sam now says it was a private family matter, that we are still married, and that no judge would touch it. Sam also wants the van for the summer.`,
    keys: {
      offer: { accept: ["If you pay off the £3,600 left on the campervan loan, I will transfer the campervan to you"], tip: "Look for a promise made on a condition." },
      acceptance: { accept: ["I made the last of the 12 payments this March, and the loan is cleared", "I paid £300 a month from then on"], tip: "Sam's promise asked for an act. Where did Rosa do it?" },
      obstacle: { accept: [], tip: "Being married raises a presumption. What was the state of the marriage when the paper was signed?" },
    },
    facts: { ...PLAIN, reply: "conduct", setting: "separated" },
    authorities: ["merritt"],
    hint: "Two leading cases are about spouses and they come out differently. What separates them?",
    advice: "There is a contract. Sam promised the van if Rosa cleared the loan, and paying £3,600 was both acceptance and consideration. Promises between spouses are normally presumed not to be binding, but that does not apply once they have separated and are bargaining over money. The signed paper is strong evidence that they meant it.",
    changes: [
      { text: "Nothing was written down, but Sam admits saying it at the café.", patch: {}, note: "A contract like this does not need writing. The paper is only evidence, and Sam's admission does the same job." },
      { text: "Sam said it over breakfast while they were living happily together.", patch: { setting: "family" }, note: "Now the presumption in Balfour v Balfour applies. On these facts it looks like a household arrangement and not a legal bargain." },
      { text: "They had already divorced when they met at the café.", patch: {}, note: "That makes the intention to be bound even clearer. The answer stays the same." },
    ],
  },
  {
    id: "flour",
    title: "Two years of flour",
    client: "Anton, miller",
    story: `I mill flour, and I wanted one big customer instead of forty small ones. In September a bakery chain signed a letter to me: "We will buy 10 tonnes of flour from you every month for two years, at a price to be agreed between us." I signed underneath: "Agreed, and looking forward to it." We took photos. I bought a second van. We had never done business before, and in October we sat down to settle the price. I said £620 a tonne and they said £480. Three meetings later we had got nowhere, no flour had moved, and they went elsewhere. They signed a letter! Can I hold them to a fair price?`,
    keys: {
      offer: { accept: ["We will buy 10 tonnes of flour from you every month for two years"], allow: ["at a price to be agreed between us"], tip: "Mark the bakery's promise in the letter." },
      acceptance: { accept: ["Agreed, and looking forward to it"], tip: "Anton did say yes to the letter. Mark the words." },
      obstacle: { accept: ["at a price to be agreed between us", "Three meetings later we had got nowhere"], tip: "What would a court have to make up before it could enforce this letter?" },
    },
    facts: { ...PLAIN, terms: "toAgree" },
    authorities: ["may"],
    hint: "Both sides signed and meant business. Ask what Anton would tell a judge the price was.",
    advice: "No contract. Both sides signed and meant it, but they left the price to be agreed and never agreed it. That is an agreement to agree. A court may set a reasonable price when a sale contract says nothing about price, but not when the parties kept that decision for themselves. No past dealings or deliveries help to fill the gap.",
    changes: [
      { text: "Two solicitors witnessed the signatures.", patch: {}, note: "That shows they were serious, but intention was never the problem. The price is still missing." },
      { text: "The letter said: \"at the miller's published list price on the day of delivery\".", patch: { terms: "formula" }, note: "Nothing is left to agree. The price can be looked up on the day, so the term is certain enough." },
      { text: "They had traded on this letter for three years, and it sent price disputes to arbitration.", patch: { terms: "formula" }, note: "This is close to Foley v Classique Coaches. The deal had worked in practice and there was a way to settle the price, so the court upheld it." },
    ],
  },
  {
    id: "press",
    title: "The printing press",
    client: "Halima, machinery seller",
    story: `We sell printing machines. On 1 July we sent a customer our quotation for a press at £75,000, with our standard terms on the back, including one that lets us raise the price. The customer wrote back: "We order the press for £75,000 on the terms printed below." Their terms said nothing about price rises. At the bottom was a slip to tear off, and our sales desk signed it and sent it back: "We accept your order on the terms stated on it." Nobody here read the small print, because it was the week of the office move. Then steel went up and we billed £78,000, relying on our own terms. The customer refuses to pay the extra £3,000. My finance director says that if the forms do not match there is no contract at all. Is that right?`,
    keys: {
      offer: { accept: ["We order the press for £75,000 on the terms printed below"], allow: ["our quotation for a press at £75,000"], tip: "The quotation came first, but the customer's reply changed the terms. Which offer was left on the table?" },
      acceptance: { accept: ["We accept your order on the terms stated on it"], allow: ["our sales desk signed it and sent it back"], tip: "Look for the last document that says yes without changing anything." },
      obstacle: { accept: [], tip: "The forms did differ. Was that still a problem after the slip was signed?" },
    },
    facts: { ...PLAIN },
    authorities: ["butler"],
    hint: "Treat each form as a new offer and see which one is finally accepted.",
    advice: "There is a contract, but on the customer's terms, so the price stays at £75,000. The quotation was an offer. The order had different terms, so it was a counter-offer that ended the quotation. Signing the slip accepted that counter-offer. Not reading the small print is no defence to having agreed to it.",
    changes: [
      { text: "The slip came back marked: \"Accepted, but only on our standard terms.\"", patch: { reply: "counter" }, note: "That is a further counter-offer. Until the customer agrees to it, or acts on it, there is no agreement." },
      { text: "The slip was never signed, but the press was delivered and the customer kept it.", patch: { reply: "conduct" }, note: "Still a contract, made by conduct. The last form sent before delivery was the customer's, so its terms are likely to apply." },
      { text: "The order arrived, but the sales desk filed it unread and nothing was built.", patch: { reply: "silence" }, note: "The order was a counter-offer and nobody accepted it. With no reply and no conduct, there is no contract." },
    ],
  },
]

// ------------------------------------------------------------ Marking

const LABELS: { id: LabelId; label: string; colour: 1 | 2 | 4 }[] = [
  { id: "offer", label: "Offer", colour: 1 },
  { id: "acceptance", label: "Acceptance", colour: 2 },
  { id: "obstacle", label: "Obstacle", colour: 4 },
]

type Work = {
  marks: PassageMark[]
  links: Links
  authority: string
  stage: "draft" | "filed" | "closed"
  /** Which points were right the first time the advice was filed. */
  first: string[] | null
  tried: number[]
  current: number
}

const EMPTY: Work = { marks: [], links: {}, authority: "", stage: "draft", first: null, tried: [], current: -1 }
const POINTS = 6

type Span = { from: number; to: number }

function plainWord(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9]/g, "")
}

/** Every place where the phrase appears in the text, as word numbers. */
function findPhrase(text: string, phrase: string): Span[] {
  const words = passageWords(text).map(plainWord)
  const target = passageWords(phrase).map(plainWord)
  const found: Span[] = []
  if (target.length === 0) return found
  for (let i = 0; i + target.length <= words.length; i++) {
    if (target.every((t, j) => words[i + j] === t)) found.push({ from: i, to: i + target.length - 1 })
  }
  return found
}

function spansOf(text: string, phrases: string[]): Span[] {
  return phrases.flatMap((p) => findPhrase(text, p).slice(0, 1))
}

function inside(n: number, s: Span): boolean {
  return n >= s.from && n <= s.to
}

function labelRight(c: ClientCase, marks: PassageMark[], label: LabelId): boolean {
  const key = c.keys[label]
  const mine = marks.filter((m) => m.label === label)
  if (key.accept.length === 0) return mine.length === 0
  if (mine.length === 0) return false
  const accept = spansOf(c.story, key.accept)
  const all = accept.concat(spansOf(c.story, key.allow ?? []))
  const near = (m: PassageMark) => all.some((s) => Math.max(0, s.from - m.to, m.from - s.to) <= 2)
  if (!mine.every(near)) return false
  const words = new Set<number>()
  for (const m of mine) for (let n = m.from; n <= m.to; n++) words.add(n)
  const list = Array.from(words)
  if (list.filter((n) => !all.some((s) => inside(n, s))).length > 10) return false
  return accept.some((s) => list.filter((n) => inside(n, s)).length >= Math.min(3, s.to - s.from + 1))
}

type Item = { id: string; label: string; right: boolean; tip: string }

function markWork(c: ClientCase, w: Work): Item[] {
  const truth = linksOf(c.facts)
  const verdict = verdictOf(w.links)
  const wrongLink = LINKS.find((l) => w.links[l.id] !== truth[l.id])
  const items: Item[] = LABELS.map((l) => {
    const right = labelRight(c, w.marks, l.id)
    const none = c.keys[l.id].accept.length === 0
    return {
      id: l.id,
      label: right && none ? `${l.label}: none here` : `${l.label} in the story`,
      right,
      tip: c.keys[l.id].tip,
    }
  })
  items.push({
    id: "verdict",
    label: "Contract or no contract",
    right: verdict === verdictOf(truth),
    tip: verdict === "contract" ? "One of the links you kept does not hold." : "A link you broke can be defended.",
  })
  items.push({
    id: "links",
    label: "All four links",
    right: !wrongLink,
    tip: wrongLink ? `Look again at ${wrongLink.name.toLowerCase()}. ${wrongLink.question}` : "",
  })
  items.push({
    id: "authority",
    label: "Best authority",
    right: c.authorities.includes(w.authority),
    tip: "Choose the case that decides the point most in dispute here, on facts like these.",
  })
  return items
}

function modelMarks(c: ClientCase): PassageMark[] {
  return LABELS.flatMap((l) => spansOf(c.story, c.keys[l.id].accept).map((s) => ({ ...s, label: l.id })))
}

function modelWork(c: ClientCase): Work {
  return { ...EMPTY, marks: modelMarks(c), links: linksOf(c.facts), authority: c.authorities[0] }
}

function scoreOf(c: ClientCase, w: Work): number {
  return markWork(c, w).filter((i) => i.right).length
}

function flips(c: ClientCase, index: number): boolean {
  const change = c.changes[index]
  return !!change && isContract({ ...c.facts, ...change.patch }) !== isContract(c.facts)
}

// ------------------------------------------------------------ The chain

const ROW_H = 62
const LINK_X = 90

function Chain(props: { links: Links; label: string; onTap?: (id: LinkId) => void }) {
  const { links, onTap } = props
  const verdict = verdictOf(links)
  let drop = 0
  const rows = LINKS.map((l, i) => {
    const before = drop
    if (links[l.id] === "breaks") drop += 14
    return { ...l, state: links[l.id], cy: 42 + i * ROW_H, drop: before }
  })
  const sheetY = 42 + 4 * ROW_H - 22 + drop
  const sheetColour = verdict === "contract" ? colour("good") : verdict === "none" ? colour("bad") : colour("muted")
  const sheetText = verdict === "contract" ? "Contract" : verdict === "none" ? "No contract" : "Not decided"
  return (
    <Stage width={360} height={400} label={`${props.label}: ${sheetText}`}>
      {rows.map((r) => {
        const stroke = r.state === "holds" ? colour("good") : r.state === "breaks" ? colour("bad") : colour("muted")
        const status = r.state === "holds" ? "Holds" : r.state === "breaks" ? "Breaks" : "Not tested"
        const y = r.cy + r.drop
        const a11y = onTap
          ? {
              role: "button",
              tabIndex: 0,
              "aria-label": `${r.name}: ${status}`,
              onClick: () => onTap(r.id),
              onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  onTap(r.id)
                }
              },
              style: { cursor: "pointer" },
            }
          : {}
        return (
          <g key={r.id} {...a11y}>
            <rect x={4} y={r.cy - 28} width={352} height={56} rx={10} fill={onTap ? colour("surface") : "transparent"} stroke={onTap ? colour("border") : "none"} />
            {r.state === "breaks" ? (
              <g fill="none" stroke={stroke} strokeWidth={8} strokeLinecap="round">
                <path d={`M ${LINK_X - 15} ${y - 6} V ${y - 18} a 15 15 0 0 1 30 0 V ${y - 10}`} />
                <path d={`M ${LINK_X - 15} ${y + 16} V ${y + 32} a 15 15 0 0 0 30 0 V ${y + 12}`} />
              </g>
            ) : (
              <rect x={LINK_X - 15} y={y - 35} width={30} height={70} rx={15} fill="none" stroke={stroke} strokeWidth={8} strokeDasharray={r.state ? undefined : "7 6"} />
            )}
            <text x={150} y={r.cy - 2} fontSize={18} fontWeight={600} fill={colour("text")}>{r.name}</text>
            <text x={150} y={r.cy + 18} fontSize={14} fill={r.state ? stroke : colour("muted")}>{status}</text>
          </g>
        )
      })}
      <rect x={10} y={sheetY} width={160} height={50} rx={6} fill={colour("background")} stroke={sheetColour} strokeWidth={3} />
      <text x={LINK_X} y={sheetY + 32} fontSize={19} fontWeight={700} textAnchor="middle" fill={sheetColour}>{sheetText}</text>
    </Stage>
  )
}

// ------------------------------------------------------------ Goals

function GoalList(props: { items: { label: string; done: boolean; note: string }[] }) {
  const met = props.items.filter((g) => g.done).length
  return (
    <Stack gap="sm">
      <Text strong>Goals: {met} of {props.items.length} met</Text>
      {props.items.map((g) => (
        <Stack key={g.label} gap="sm">
          <Row gap="sm">
            <Badge tone={g.done ? "good" : "neutral"}>{g.done ? "Met" : "Not yet"}</Badge>
            <Text muted size="sm">{g.note}</Text>
          </Row>
          <Text size="sm">{g.label}</Text>
        </Stack>
      ))}
    </Stack>
  )
}

// ------------------------------------------------------------ The lab

export default function Lab() {
  const [work, setWork] = useSaved<Record<string, Work>>("client-files-v1", {})
  const [openId, setOpenId] = useSaved<string>("open-file-v1", CASES[0].id)
  const [recorded, setRecorded] = useSaved<boolean>("recorded-v1", false)
  const [view, setView] = useState<string>("model")
  const { record } = useAttempts()

  const c = CASES.find((x) => x.id === openId) ?? CASES[0]
  const w = work[c.id] ?? EMPTY
  const items = markWork(c, w)
  const closed = w.stage === "closed"
  const draft = w.stage === "draft"
  const ready = verdictOf(w.links) !== "undecided" && w.authority !== ""
  const baseContract = isContract(c.facts)

  const files = CASES.map((x) => work[x.id] ?? EMPTY)
  const closedCount = files.filter((f) => f.stage === "closed").length
  const verdictFirst = files.filter((f) => f.first?.includes("verdict")).length
  const flipFirst = CASES.filter((x, i) => files[i].tried.length > 0 && flips(x, files[i].tried[0])).length
  const total = files.reduce((sum, f) => sum + (f.first?.length ?? 0), 0)
  const next = CASES.find((x) => x.id !== c.id && (work[x.id] ?? EMPTY).stage !== "closed")

  function update(patch: Partial<Work>) {
    setWork((prev) => ({ ...prev, [c.id]: { ...(prev[c.id] ?? EMPTY), ...patch } }))
  }

  function open(id: string) {
    setOpenId(id)
    setView("model")
  }

  function close(first: string[]) {
    update({ stage: "closed", first })
    const others = CASES.filter((x) => x.id !== c.id).map((x) => work[x.id] ?? EMPTY)
    if (!recorded && others.every((f) => f.stage === "closed")) {
      const score = others.reduce((sum, f) => sum + (f.first?.length ?? 0), first.length)
      setRecorded(true)
      record({ score, outOf: CASES.length * POINTS })
    }
  }

  function fileAdvice() {
    const right = items.filter((i) => i.right).map((i) => i.id)
    const first = w.first ?? right
    if (right.length === POINTS) close(first)
    else update({ stage: "filed", first })
  }

  function tapLink(id: LinkId) {
    update({ links: { ...w.links, [id]: w.links[id] === "holds" ? "breaks" : "holds" } })
  }

  function tryChange(index: number) {
    update({ current: index, tried: w.tried.includes(index) ? w.tried : [...w.tried, index] })
  }

  function restart() {
    setWork({})
    setRecorded(false)
    open(CASES[0].id)
  }

  const change = c.changes[w.current]
  const changedFacts: Facts = change ? { ...c.facts, ...change.patch } : c.facts
  const changedContract = isContract(changedFacts)
  const changedFindings = assess(changedFacts)
  const brokenNow = LINKS.find((l) => !changedFindings[l.id].holds)

  const story = (
    <Card title={c.title} note={c.client}>
      <Stack>
        <Passage
          key={c.id}
          text={c.story}
          labels={LABELS}
          marks={closed && view === "model" ? modelMarks(c) : w.marks}
          onChange={(marks) => update({ marks })}
          locked={!draft}
        />
        {closed ? (
          <Segmented
            label="Marks shown"
            value={view}
            onChange={setView}
            options={[{ value: "model", label: "Model marks" }, { value: "mine", label: "Your marks" }]}
          />
        ) : (
          <Text muted size="sm">
            Mark the key phrase for the offer, the acceptance and anything that stops a contract. Some stories lack one or two of these.
          </Text>
        )}
        {draft && <Hint key={`hint-${c.id}`}>{c.hint}</Hint>}
      </Stack>
    </Card>
  )

  const advice = (
    <Stack>
      <Chain links={w.links} label="Your chain" onTap={draft ? tapLink : undefined} />
      {draft && (
        <Text muted size="sm">
          Tap a link to say it holds, and again to break it. Judge each one as if the others were fine.
        </Text>
      )}
      <Select
        label="Best authority"
        value={w.authority}
        onChange={(authority) => update({ authority })}
        disabled={!draft}
        options={[{ value: "", label: "Choose a case" }, ...AUTHORITIES.map((a) => ({ value: a.id, label: a.name }))]}
      />
      {draft && (
        <Stack gap="sm">
          <Button variant="primary" onClick={fileAdvice} disabled={!ready}>File advice</Button>
          {!ready && <Text muted size="sm">Test all four links and choose an authority first.</Text>}
        </Stack>
      )}
      {w.stage === "filed" && (
        <Stack>
          <Feedback tone="partial" title={`${items.filter((i) => i.right).length} of ${POINTS} points right`}>
            <Stack gap="sm">
              {items.map((i) => (
                <div key={i.id}>
                  <Row gap="sm">
                    <Badge tone={i.right ? "good" : "bad"}>{i.right ? "Right" : "Not yet"}</Badge>
                    <Text strong size="sm">{i.label}</Text>
                  </Row>
                  {!i.right && <Text size="sm">{i.tip}</Text>}
                </div>
              ))}
            </Stack>
          </Feedback>
          <Row>
            <Button variant="primary" onClick={() => update({ stage: "draft" })}>Revise</Button>
            <Button onClick={() => close(w.first ?? [])}>Show the advice</Button>
          </Row>
        </Stack>
      )}
      {closed && (
        <Feedback tone={items.every((i) => i.right) ? "right" : "info"} title={baseContract ? "There is a contract" : "There is no contract"}>
          <Stack gap="sm">
            <Text>{c.advice}</Text>
            <Text size="sm">Authority: {c.authorities.map(authorityName).join(" or ")}</Text>
            <Text size="sm" muted>First time: {w.first?.length ?? 0} of {POINTS}</Text>
          </Stack>
        </Feedback>
      )}
    </Stack>
  )

  return (
    <Stack gap="lg">
      <Stack gap="sm">
        <Row justify="between" align="end">
          <Select
            label="Client file"
            value={c.id}
            onChange={open}
            options={CASES.map((x, i) => ({
              value: x.id,
              label: `${i + 1}. ${x.title}${files[i].stage === "closed" ? " (closed)" : ""}`,
            }))}
          />
          {closed && next && <Button variant="primary" onClick={() => open(next.id)}>Next client</Button>}
        </Row>
        <Text>Mark the words that matter, test the four links, then file your advice.</Text>
      </Stack>

      <Split main={story} side={advice} />

      {closed && (
        <Card
          title="Change the story"
          note={baseContract ? "Find a change that would leave the client with no contract." : "Find a change that would give the client a contract."}
        >
          <Split
            main={
              <Stack>
                {c.changes.map((ch, i) => (
                  <Stack key={`${c.id}-${i}`} gap="sm">
                    {i > 0 && <Divider />}
                    <Text>{ch.text}</Text>
                    <Row>
                      <Button size="sm" pressed={w.current === i} onClick={() => tryChange(i)} label={`Try this change: ${ch.text}`}>
                        Try this change
                      </Button>
                      {w.tried.includes(i) && <Badge tone={flips(c, i) ? "good" : "neutral"}>{flips(c, i) ? "Flips it" : "Same answer"}</Badge>}
                    </Row>
                  </Stack>
                ))}
              </Stack>
            }
            side={
              <Stack>
                <Chain links={linksOf(changedFacts)} label={change ? "Chain after the change" : "Chain on the original facts"} />
                {change ? (
                  <Feedback
                    tone={changedContract !== baseContract ? "right" : "info"}
                    title={
                      changedContract !== baseContract
                        ? changedContract ? "Now there is a contract" : "Now there is no contract"
                        : changedContract ? "Still a contract" : "Still no contract"
                    }
                  >
                    <Stack gap="sm">
                      {brokenNow && <Text strong>{changedFindings[brokenNow.id].why}</Text>}
                      <Text>{change.note}</Text>
                    </Stack>
                  </Feedback>
                ) : (
                  <Text muted size="sm">This is the chain on the original facts. It redraws when you try a change.</Text>
                )}
                <Button
                  variant="quiet"
                  onClick={() =>
                    askBlitz(`In English contract law, what is the best argument against this advice, and why does it fail? "${c.advice}"`)
                  }
                >
                  Ask for the other side's argument
                </Button>
              </Stack>
            }
          />
        </Card>
      )}

      {closedCount === CASES.length && (
        <Results
          score={total}
          outOf={CASES.length * POINTS}
          items={CASES.map((x, i) => ({
            label: x.title,
            right: files[i].first?.length === POINTS,
            detail: `${files[i].first?.length ?? 0} of ${POINTS} first time. ${isContract(x.facts) ? "Contract" : "No contract"}: ${x.authorities.map(authorityName).join(" or ")}.`,
          }))}
          onRetry={restart}
        >
          <Text>The score counts the first time you filed each piece of advice.</Text>
        </Results>
      )}

      <Card>
        <Stack>
          <ProgressBar label="Files closed" value={closedCount} max={CASES.length} />
          <GoalList
            items={[
              { label: "Close all ten files", done: closedCount === CASES.length, note: `${closedCount} closed` },
              { label: "Get contract or no contract right first time in eight files", done: verdictFirst >= 8, note: `${verdictFirst} so far` },
              { label: "Flip the answer with your first change in six files", done: flipFirst >= 6, note: `${flipFirst} so far` },
            ]}
          />
          <Disclosure title="Case law shelf">
            <Stack gap="sm">
              {AUTHORITIES.map((a) => (
                <div key={a.id}>
                  <Text strong size="sm">{a.name}</Text>
                  <Text muted size="sm">{a.rule}</Text>
                </div>
              ))}
            </Stack>
          </Disclosure>
          <Text muted size="sm">
            The law is English law. The clients and events are made up. Assume everyone has capacity to contract.
          </Text>
        </Stack>
      </Card>
    </Stack>
  )
}

// ------------------------------------------------------------ Checks

function caseById(id: string): ClientCase {
  const found = CASES.find((c) => c.id === id)
  if (!found) throw new Error(`no case called ${id}`)
  return found
}

function markFor(c: ClientCase, phrase: string, label: LabelId): PassageMark[] {
  return spansOf(c.story, [phrase]).map((s) => ({ ...s, label }))
}

export const checks: Check[] = [
  {
    name: "Every key phrase appears exactly once in its story",
    run: () => {
      for (const c of CASES) {
        for (const l of LABELS) {
          for (const p of c.keys[l.id].accept.concat(c.keys[l.id].allow ?? [])) {
            const n = findPhrase(c.story, p).length
            if (n !== 1) return `expected 1 match in ${c.id} for "${p}", got ${n}`
          }
        }
      }
      return true
    },
  },
  {
    name: "Every authority in an answer is on the shelf",
    run: () => {
      for (const c of CASES) {
        if (c.authorities.length === 0) return `${c.id} has no authority`
        for (const a of c.authorities) if (!authorityName(a)) return `${c.id} points at missing authority ${a}`
      }
      return true
    },
  },
  {
    name: "The rules reach the expected answer in each file",
    run: () => {
      const expected: Record<string, LinkId | "contract"> = {
        van: "agreement", horsebox: "agreement", oak: "contract", chairs: "agreement", classes: "contract",
        linen: "contract", flood: "consideration", camper: "contract", flour: "certainty", press: "contract",
      }
      for (const c of CASES) {
        const a = assess(c.facts)
        const broken = LINKS.filter((l) => !a[l.id].holds).map((l) => l.id)
        const got = broken.length === 0 ? "contract" : broken.join("+")
        if (got !== expected[c.id]) return `${c.id}: expected ${expected[c.id]}, got ${got}`
      }
      return true
    },
  },
  {
    name: "Model advice gets full marks",
    run: () => {
      for (const c of CASES) {
        const wrong = markWork(c, modelWork(c)).filter((i) => !i.right).map((i) => i.id)
        if (wrong.length > 0) return `${c.id}: expected all right, but wrong on ${wrong.join(", ")}`
      }
      return true
    },
  },
  {
    name: "Other right answers pass",
    run: () => {
      const linen = caseById("linen")
      if (scoreOf(linen, { ...modelWork(linen), authority: "byrne" }) !== POINTS) return "expected Byrne to be accepted for the linen file"
      const chairs = caseById("chairs")
      if (!labelRight(chairs, markFor(chairs, "I never replied", "obstacle"), "obstacle")) return "expected \"I never replied\" to pass as the obstacle"
      const span = spansOf(chairs.story, chairs.keys.offer.accept)[0]
      const singles = [0, 1, 2, 3].map((n) => ({ from: span.from + n, to: span.from + n, label: "offer" }))
      return labelRight(chairs, singles, "offer") || "expected four words tapped one at a time to pass as the offer"
    },
  },
  {
    name: "A blank answer fails",
    run: () => {
      for (const c of CASES) {
        const right = markWork(c, EMPTY).filter((i) => i.right).map((i) => i.id)
        for (const id of ["offer", "verdict", "links", "authority"]) {
          if (right.includes(id)) return `${c.id}: a blank answer was marked right for ${id}`
        }
      }
      return true
    },
  },
  {
    name: "Typical mistakes fail",
    run: () => {
      const van = caseById("van")
      if (labelRight(van, markFor(van, "2019 Transit, 61,000 miles, £8,400. Good runner", "offer"), "offer")) return "the advert was accepted as the offer"
      const box = caseById("horsebox")
      if (labelRight(box, markFor(box, "Fine, £9,000 it is. I accept", "acceptance"), "acceptance")) return "\"I accept\" was accepted after a counter-offer"
      const linen = caseById("linen")
      if (labelRight(linen, markFor(linen, "Please ignore our letter, we are withdrawing it", "obstacle"), "obstacle")) return "the late withdrawal was accepted as an obstacle"
      const press = caseById("press")
      if (labelRight(press, markFor(press, "our quotation for a press at £75,000", "offer"), "offer")) return "the quotation alone was accepted as the offer"
      for (const c of CASES) {
        const everything = [{ from: 0, to: passageWords(c.story).length - 1, label: "offer" }]
        if (labelRight(c, everything, "offer")) return `${c.id}: marking the whole story passed as the offer`
      }
      const allHold: Links = { agreement: "holds", consideration: "holds", intention: "holds", certainty: "holds" }
      const got = scoreOf(van, { ...modelWork(van), links: allHold })
      return got === POINTS - 2 || `expected ${POINTS - 2} points for finding a contract over the van, got ${got}`
    },
  },
  {
    name: "Post, email and withdrawal take effect at the right time",
    run: () => {
      const post: Facts = { ...PLAIN, byPost: true, sentAt: 9, arrivesAt: 57, withdrawnAt: 15 }
      if (!isContract(post)) return "expected a posted acceptance to beat a later withdrawal"
      if (isContract({ ...post, byPost: false })) return "expected an acceptance arriving at 57 to lose to a withdrawal at 15"
      if (!isContract({ ...post, arrivesAt: null })) return "expected a lost letter to bind"
      if (isContract({ ...post, byPost: false, arrivesAt: null })) return "expected an email that never arrived not to bind"
      if (isContract({ ...post, withdrawnAt: 8 })) return "expected a withdrawal before posting to end the offer"
      return true
    },
  },
  {
    name: "Each file has a change that flips the answer and one that does not",
    run: () => {
      for (const c of CASES) {
        const n = c.changes.filter((_, i) => flips(c, i)).length
        if (n < 1 || n >= c.changes.length) return `${c.id}: expected some but not all changes to flip, got ${n} of ${c.changes.length}`
      }
      return true
    },
  },
  {
    name: "Model marks never overlap",
    run: () => {
      for (const c of CASES) {
        const marks = modelMarks(c).sort((a, b) => a.from - b.from)
        for (let i = 1; i < marks.length; i++) {
          if (marks[i].from <= marks[i - 1].to) return `${c.id}: marks overlap at word ${marks[i].from}`
        }
      }
      return true
    },
  },
]