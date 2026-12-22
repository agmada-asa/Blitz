/**
 * The example labs shown on the Labs screen, across subjects, so a learner can
 * see what is worth asking for.
 *
 * Each was made by Blitz from the one request shown with it. The code is in
 * `lib/labs/examples/<slug>.tsx`, and `docs/labs.md` says how to add one.
 */

/** One example, as listed. */
export type LabExample = {
  slug: string
  /** Subject it is for, shown above the title. */
  subject: string
  title: string
  summary: string
  /** The request it was made from, word for word. */
  request: string
}

/** Every example, in the order shown. */
export const LAB_EXAMPLES: readonly LabExample[] = [
  {
    slug: "mutate-a-gene",
    subject: "Biology",
    title: "Mutate the beta-globin gene",
    summary: "Swap, insert or delete single bases in the human beta-globin gene and watch the protein change.",
    request: "Let me mutate a gene one base at a time and see what it does to the protein",
  },
  {
    slug: "mark-up-a-sonnet",
    subject: "English",
    title: "Mark up a sonnet",
    summary: "Mark a sonnet's imagery and argument, then compare your marks with a close reading and write your own.",
    request:
      "Give me a Shakespeare sonnet to mark up for imagery and argument, then show me what a close reading picks up that I missed",
  },
  {
    slug: "coffee-shop",
    subject: "Business",
    title: "Twelve weeks of coffee",
    summary: "Set the price, baristas and stock each week, open the shop, and keep it in profit for 12 weeks.",
    request: "Let me run a coffee shop for 12 weeks where I set the price, staff and stock and have to stay in profit",
  },
  {
    slug: "july-crisis",
    subject: "History",
    title: "Decide the July Crisis",
    summary:
      "Decide for each government in July 1914, watch the crisis spread or stop, then compare the real decisions.",
    request:
      "Put me in the July Crisis of 1914, deciding for each power in turn, then show me what they really did and why",
  },
  {
    slug: "is-there-a-contract",
    subject: "Law",
    title: "Is there a contract?",
    summary:
      "Mark up ten messy client stories, test each link of the contract, then change the facts to flip the answer.",
    request: "Give me messy client stories and make me work out whether there's a contract and why",
  },
  {
    slug: "stroop-test",
    subject: "Psychology",
    title: "Stroop test on yourself",
    summary: "Take a timed Stroop test, then clean, summarise, test and write up your own response times.",
    request: "Run the Stroop test on me and make me analyse my own results",
  },
  {
    slug: "who-pays-a-tax",
    subject: "Economics",
    title: "Who really pays a tax",
    summary: "Drag supply and demand, predict how a tax splits, then raise revenue with the least waste.",
    request: "Let me move supply and demand around and see who really pays a tax",
  },
  {
    slug: "titration",
    subject: "Chemistry",
    title: "Acid-base titration bench",
    summary: "Run a burette to the end point, collect concordant titres, then calculate the result and have it marked.",
    request: "Let me do an acid-base titration myself and mark my calculation at the end",
  },
  {
    slug: "ear-trainer",
    subject: "Music",
    title: "Interval and chord ear trainer",
    summary:
      "Listen to intervals and chords, rebuild them on a piano, and unlock harder levels as your ear improves.",
    request: "Train my ear on intervals and chords, getting harder as I get better",
  },
  {
    slug: "sql-exam",
    subject: "Computer science",
    title: "Hospital SQL practice exam",
    summary: "Sit a timed SQL paper on a made-up hospital database, then review your marks and correct mistakes.",
    request: "Make me a SQL practice exam on a made-up hospital database, timed and marked like a real one",
  },
]
