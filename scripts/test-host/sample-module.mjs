/**
 * Fills an empty test database with a made-up module, so agents can test and
 * photograph Blitz without anyone's study data.
 *
 * Everything goes through the same public Convex functions the app uses, so the
 * data is always valid for the checkout's schema, and `scripts/smoke-start.mjs`
 * fails in CI when a change breaks it. The module covers the states most screens
 * need: a lesson part way through and its refresher cards, a unit not started, an
 * empty unit, a finished unit with cards, a lesson without any, weak and strong
 * topics, reviews due, a marked mock exam, an ordinary chat and one long enough
 * to get lost in.
 */

import { createHash, randomUUID } from "node:crypto"

/** The sample module's title, which also shows that a database is already filled. */
export const SAMPLE_TITLE = "Sample module: Computer Networks"

const DAY_MS = 24 * 60 * 60 * 1000

/** Text of the taught unit's notes, split into the passages citations point at. */
const PACKET_NOTES = [
  {
    title: "Packet switching",
    text: "Packet switching splits a message into packets that travel independently. Each packet carries a header with its source and destination addresses. Links are shared: a sender uses capacity only while it has packets to send, so many bursty users can share one link. Circuit switching instead reserves capacity for the whole call, even while nobody is talking.",
  },
  {
    title: "Delay",
    text: "A packet's delay has four parts. Processing delay is the time a router takes to read the header. Queueing delay is the wait behind other packets. Transmission delay is the time to push every bit onto the link, L / R for L bits at R bits per second. Propagation delay is the time a bit takes to cross the link, d / s for distance d at signal speed s.",
  },
  {
    title: "Layers",
    text: "Protocols are organised in layers. The application layer produces messages, the transport layer segments, the network layer datagrams and the link layer frames. Each layer adds its own header to what it receives from the layer above. This is called encapsulation.",
  },
]

/** Text of the notes in the unit that hasn't been taught. */
const TCP_NOTES = [
  {
    title: "Acknowledgements",
    text: "TCP numbers every byte. The receiver acknowledges the next byte it expects, so one acknowledgement covers everything before it. A segment that isn't acknowledged before the timer runs out is sent again.",
  },
  {
    title: "Congestion control",
    text: "TCP slows down when the network is congested. The congestion window grows quickly during slow start, then by about one segment per round trip. Three duplicate acknowledgements halve the window. A timeout sets it back to one segment.",
  },
]

/** The lesson's plan. The first two sections are taught, so Next section still has work to do. */
const OUTLINE = {
  title: "How packets travel",
  sections: [
    { id: "s1", title: "Packets and shared links", concepts: ["Packet switching", "Circuit switching"] },
    { id: "s2", title: "Where delay comes from", concepts: ["Transmission delay", "Propagation delay"] },
    { id: "s3", title: "Layers and headers", concepts: ["Encapsulation"] },
  ],
}

/**
 * Lesson quizzes, in the JSON the tutor writes. `picked` is the sample
 * learner's answer and is not part of the lesson.
 */
const LESSON_QUIZZES = {
  switching: {
    picked: 0,
    quiz: {
      id: "q1",
      concept: "Packet switching",
      type: "single-choice",
      question: "Why can packet switching serve more bursty users than circuit switching on the same link?",
      options: ["Capacity is used only while there are packets to send", "Packets travel faster than calls", "Packets don't need headers"],
      answer: 0,
      explanation: "Idle users take no capacity, so others can use it.",
    },
  },
  transmission: {
    picked: 1,
    quiz: {
      id: "q2",
      concept: "Transmission delay",
      type: "single-choice",
      question: "A link's rate doubles and its length stays the same. What happens to the transmission delay?",
      options: ["It halves", "It stays the same", "It doubles"],
      answer: 0,
      explanation: "Transmission delay is $L/R$, so doubling $R$ halves it. Propagation delay doesn't change.",
    },
  },
}

/** The taught sections' refresher cards. Each `passage` repeats what the lesson says about the idea. */
const REFRESH_DECK = {
  intro: {
    lede: "How the internet shares its links between packets, and where a packet's delay comes from.",
    thread: "What does a packet wait for on its way across a network?",
  },
  sections: [
    { id: "s1", title: "Packets and shared links", why: "Sharing links is what makes packets worth the trouble." },
    { id: "s2", title: "Where delay comes from", why: "Once links are shared, the next question is how long a packet takes." },
  ],
  cards: [
    {
      sectionId: "s1",
      concept: "Packet switching",
      front: "Packet switching",
      idea: "A message is split into packets that share links and find their own way.",
      example: "A road rather than a railway: nobody books the whole road for one trip.",
      fromLesson: "Every packet has a header saying where it is going, and finds its own way there.",
      passage: "The internet breaks each message into **packets**. Every packet has a header saying where it is going, and finds its own way there.",
      citations: [],
    },
    {
      sectionId: "s2",
      concept: "Transmission delay",
      front: "What sets $d_{trans}$?",
      idea: "The packet's length divided by the link's rate.",
      example: "$d_{trans} = L/R$, so 1,000 bits at 1 Mbps take 1 ms.",
      watchOut: "A shorter link doesn't change it.",
      passage: "- **Transmission delay** is the time to push every bit onto the link: $d_{trans} = L/R$.\n\nA faster link shortens the first. Only a shorter link shortens the second.",
      citations: [],
    },
    {
      sectionId: "s2",
      concept: "Propagation delay",
      front: "Propagation delay",
      idea: "The time one bit takes to cross the link.",
      example: "$d_{prop} = d/s$",
      fromLesson: "Only a shorter link shortens the second.",
      passage: "- **Propagation delay** is the time one bit takes to cross it: $d_{prop} = d/s$.\n\nA faster link shortens the first. Only a shorter link shortens the second.",
      citations: [],
    },
  ],
}

/**
 * Two units with only a short lesson: one finished and with cards of its own, so
 * cards can be mixed across units, and one part way through without any.
 */
const SHORT_UNITS = [
  {
    title: "Finding names with DNS",
    notes: [
      {
        title: "Resolving a name",
        text: "DNS turns a name such as example.com into an IP address. A resolver asks a root server, then the server for the top-level domain, then the authoritative server, and caches the answer for as long as its time to live allows.",
      },
    ],
    sections: [{ id: "s1", title: "Resolving a name", concepts: ["DNS resolver", "DNS caching"] }],
    text: "A name such as **example.com** has to become an address before anything can be sent. Your resolver asks the root server, then the top-level domain's server, then the authoritative server.\n\nIt keeps the answer for its time to live, so the next lookup is instant.",
    deck: {
      intro: { lede: "How a name becomes an address.", thread: "Who knows where example.com is?" },
      sections: [{ id: "s1", title: "Resolving a name", why: "Every connection by name starts here." }],
      cards: [
        {
          sectionId: "s1",
          concept: "DNS resolver",
          front: "What does a DNS resolver do?",
          idea: "It finds the address for a name by asking one server after another.",
          example: "For example.com it asks a root server, then the .com server, then example.com's own server.",
          passage: "Your resolver asks the root server, then the top-level domain's server, then the authoritative server.",
          citations: [],
        },
        {
          sectionId: "s1",
          concept: "DNS caching",
          front: "Why is the second lookup of a name instant?",
          idea: "The resolver kept the first answer, and may use it until its time to live runs out.",
          fromLesson: "It keeps the answer for its time to live, so the next lookup is instant.",
          watchOut: "A changed address can take until then to be noticed.",
          passage: "It keeps the answer for its time to live, so the next lookup is instant.",
          citations: [],
        },
      ],
    },
  },
  {
    title: "Links, frames and error detection",
    notes: [
      {
        title: "Frames",
        text: "The link layer wraps each datagram in a frame and moves it to the next node. A frame ends with a checksum, so a receiver can tell when bits were changed on the way.",
      },
    ],
    sections: [
      { id: "s1", title: "Frames", concepts: ["Framing"] },
      { id: "s2", title: "Checking for errors", concepts: ["Error detection"] },
    ],
    text: "The link layer has one job: get a datagram across **one link**. It wraps the datagram in a **frame**, with the next node's address at the front and a checksum at the end.",
  },
]

/** Practice questions, with how many days ago each was answered; unanswered ones have no `picked`. */
const BANK = [
  { concept: "Propagation delay", question: "Which delay depends on the length of the link?", options: ["Propagation delay", "Transmission delay", "Processing delay"], answer: 0, explanation: "Propagation delay is distance divided by signal speed.", picked: 1, daysAgo: 2 },
  { concept: "Propagation delay", question: "A 3,000 km link carries signals at $3 \\times 10^8$ m/s. What is the propagation delay?", options: ["10 ms", "1 ms", "100 ms"], answer: 0, explanation: "$3 \\times 10^6 / 3 \\times 10^8 = 0.01$ seconds.", picked: 2, daysAgo: 1 },
  { concept: "Circuit switching", question: "What does circuit switching reserve?", options: ["Capacity along the whole path", "A buffer at the receiver", "An address for each packet"], answer: 0, explanation: "The capacity is held for the whole call, used or not.", picked: 0, daysAgo: 6 },
  { concept: "Packet switching", question: "What does every packet carry in its header?", options: ["Source and destination addresses", "The full message", "The path it must take"], answer: 0, explanation: "Routers read the destination address to forward each packet.", picked: 0, daysAgo: 4 },
  { concept: "Transmission delay", question: "How long does a 1,000 bit packet take to send at 1 Mbps?", options: ["1 ms", "1 s", "10 ms"], answer: 0, explanation: "$1000 / 10^6 = 0.001$ seconds." },
  { concept: "Transmission delay", question: "Which change reduces transmission delay?", options: ["A faster link", "A shorter link", "A longer queue"], answer: 0, explanation: "Only packet size and link rate matter: $L/R$." },
]

/** The mock exam's questions, each with the sample learner's answer. */
const EXAM = [
  { number: "1", marks: 2, type: "single-choice", concept: "Packet switching", prompt: "Which statement describes packet switching?", options: ["Packets share links and travel independently", "Capacity is reserved before sending", "Every packet takes the same path"], correct: ["a"], explanation: "Packets are forwarded one at a time, using shared links.", selected: ["a"] },
  { number: "2", marks: 2, type: "single-choice", concept: "Propagation delay", prompt: "Which delay stays the same when a link's rate increases?", options: ["Propagation delay", "Transmission delay", "Both"], correct: ["a"], explanation: "Propagation delay depends on distance and signal speed only.", selected: ["b"] },
  {
    number: "3",
    marks: 4,
    type: "written",
    concept: "Encapsulation",
    prompt: "Explain what encapsulation means as a message moves down the layers.",
    modelAnswer: "Each layer takes what the layer above gives it and adds its own header, so a message becomes a segment, then a datagram, then a frame.",
    markScheme: [
      { point: "Each layer adds its own header", marks: 2 },
      { point: "Names the units: segment, datagram, frame", marks: 2 },
    ],
    text: "Every layer adds a header to the data from the layer above.",
    awarded: 2,
    feedback: "Right about the headers. Name what each layer's unit is called to get the other two marks.",
  },
]

/** The long chat's messages and replies: short, long and lower case questions, maths and a table. */
const LONG_CHAT = [
  ["Can you explain why TCP needs a three-way handshake and not two?", "Both sides have to prove two things: that they can send, and that they can receive. Two messages only prove that for one of them.\n\n1. **SYN.** The client sends its starting sequence number.\n2. **SYN-ACK.** The server acknowledges it and sends its own.\n3. **ACK.** The client acknowledges the server's number.\n\nAfter two messages the client knows the path works both ways, but the server doesn't know whether its reply arrived. The third message tells it."],
  ["ok so what happens if the ACK gets lost", "Usually nothing you'd notice. Acknowledgements are cumulative, so the next one covers for the one that went missing.\n\nIf it was the last one, nothing follows to cover for it. The sender's timer runs out and it sends the segment again. The receiver throws away the bytes it already has and acknowledges them again."],
  ["Can you do a worked example of slow start with a threshold of 8 and a loss at round 7? I want to see the window at every step, for Tahoe and for Reno, because the past paper asked for both", "Start with a window of 1 segment and a threshold of 8. The loss is spotted by three duplicate acknowledgements in round 7.\n\n| Round | Tahoe | Reno |\n| --- | --- | --- |\n| 1 | 1 | 1 |\n| 2 | 2 | 2 |\n| 3 | 4 | 4 |\n| 4 | 8 | 8 |\n| 5 | 9 | 9 |\n| 6 | 10 | 10 |\n| 7 (loss) | 11 | 11 |\n| 8 | 1 | 5 |\n| 9 | 2 | 6 |\n| 10 | 4 | 7 |\n\nThe window doubles until it reaches the threshold, then grows by one each round. After the loss the new threshold is half of 11, rounded down to 5. Tahoe goes back to 1 and Reno carries on from 5."],
  ["If $W$ is 64 KB and the round trip is 100 ms, what throughput do I get?", "The sender can have one full window in flight per round trip, so throughput is $W / RTT$.\n\n$64 \\times 1024 \\times 8 = 524288$ bits, and over $0.1$ seconds that is about **5.2 Mbps**. The link's own rate doesn't matter if it is faster than that."],
  ["When would you use UDP instead?", "When late data is worse than missing data, or when the exchange is too small to be worth a handshake.\n\n- **Voice and video calls.** A word that arrives a second late is no use.\n- **DNS lookups.** One question and one answer.\n- **Games.** The next position replaces the one that was lost."],
  ["Does DNS always use UDP?", "No. It normally starts with UDP, and uses TCP when the answer is too big or when copying a whole zone between servers."],
]

/** Wraps text in a fenced block, as the tutor's replies do. */
function fence(language, body) {
  return `\`\`\`${language}\n${body}\n\`\`\``
}

/**
 * Turns the tutor's quiz JSON into the parsed shape Convex stores, with options
 * identified by letter. Mirrors single-choice parsing in `lib/interactive-blocks.ts`.
 */
function parsedQuiz(quiz) {
  return {
    concept: quiz.concept,
    type: "single-choice",
    question: quiz.question,
    options: quiz.options.map((text, index) => ({ id: optionId(index), text })),
    correctOptionIds: [optionId(quiz.answer)],
    explanation: quiz.explanation,
  }
}

/** Returns the ID of the option at a zero-based position: a, b, c. */
function optionId(index) {
  return String.fromCharCode(97 + index)
}

/**
 * Calls a public Convex function over the local backend's HTTP API.
 * @param {string} url The local Convex URL.
 * @param {"query" | "mutation"} kind The function kind.
 * @param {string} path The function, as `module:name`.
 * @param {Record<string, unknown>} [args] Its arguments.
 * @throws With the function's name when it fails.
 */
export async function callConvex(url, kind, path, args = {}) {
  const response = await fetch(`${url}/api/${kind}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, args, format: "json" }),
    signal: AbortSignal.timeout(30_000),
  })
  const body = await response.json()
  if (body.status !== "success") throw new Error(`${path} failed: ${body.errorMessage ?? response.status}`)
  return body.value
}

/**
 * Adds the sample module, and an empty module, to a test database. Run it only
 * on a new database: a run that failed part way leaves an incomplete module.
 * @param {string} url The local Convex URL.
 * @returns {Promise<Record<string, string>>} Page paths by name, for `samplePath`.
 */
export async function seedSampleModule(url) {
  /** Runs one mutation. */
  const mutate = (path, args) => callConvex(url, "mutation", path, args)
  const now = Date.now()

  // The first-run walkthrough would cover every screenshot.
  await mutate("walkthrough:markSeen")
  await mutate("projects:createProject", { title: "Sample module: nothing added yet" })
  const projectId = await mutate("projects:createProject", { title: SAMPLE_TITLE })
  const [taught, untaught] = [
    await mutate("units:create", { projectId, title: "How packets travel" }),
    await mutate("units:create", { projectId, title: "Reliable delivery with TCP" }),
    await mutate("units:create", { projectId, title: "Routing" }),
  ]
  const packetSource = await addNotes(mutate, projectId, taught, "Packets and delay.md", PACKET_NOTES)
  await addNotes(mutate, projectId, untaught, "TCP.md", TCP_NOTES)

  /** Records an answer, which schedules the topic's next review. */
  const answer = (itemId, picked, daysAgo) =>
    mutate("learning:recordAnswerEvent", {
      clientEventId: randomUUID(),
      projectId,
      itemId,
      occurredAt: now - daysAgo * DAY_MS,
      answer: picked,
    })

  // The lesson: two sections, each with a quiz the learner answered.
  const { chatId } = await mutate("units:startTeach", { unitId: taught })
  for (const [section, message, body, { quiz, picked }] of [
    ["s1", "Teach me this unit.", `${fence("outline", JSON.stringify(OUTLINE))}\n\n${fence("section", "s1")}\n\nThe internet breaks each message into **packets**. Every packet has a header saying where it is going, and finds its own way there.\n\nThink of a road rather than a railway: nobody books the whole road for one trip. Circuit switching does book it, and holds the capacity even while nobody is talking.`, LESSON_QUIZZES.switching],
    ["s2", "Next section", `${fence("section", "s2")}\n\nTwo delays are easy to mix up:\n\n- **Transmission delay** is the time to push every bit onto the link: $d_{trans} = L/R$.\n- **Propagation delay** is the time one bit takes to cross it: $d_{prop} = d/s$.\n\nA faster link shortens the first. Only a shorter link shortens the second.`, LESSON_QUIZZES.transmission],
  ]) {
    const messageId = await addTurn(mutate, { chatId }, message, `${body}\n\n${fence("quiz", JSON.stringify(quiz))}`)
    await mutate("units:recordTeachProgress", {
      chatId,
      messageId: messageId.assistantMessageId,
      outline: OUTLINE,
      sectionId: section,
      coveredSourceIds: [packetSource],
    })
    const { itemId } = await mutate("teach:registerQuiz", {
      chatId,
      messageId: messageId.assistantMessageId,
      quiz: { id: quiz.id, ...parsedQuiz(quiz) },
    })
    await answer(itemId, optionId(picked), 3)
  }

  // The lesson's refresher cards, keyed to the lesson as it stands so they aren't out of date.
  const { deckId } = await mutate("refresh:start", { unitId: taught })
  const lesson = await callConvex(url, "query", "refresh:lessonContext", { unitId: taught })
  await mutate("refresh:save", {
    deckId,
    chatId,
    lessonAt: now,
    lessonKey: lesson.lessonKey,
    deck: REFRESH_DECK,
  })

  await addShortUnits(url, projectId)

  // The question bank, part answered so Practice shows weak and strong topics.
  const { generationId } = await mutate("practice:startGeneration", { unitId: taught, count: BANK.length })
  await mutate("practice:saveGeneratedQuestions", {
    generationId,
    questions: BANK.map(parsedQuiz),
    recaps: [{ concept: "Propagation delay", title: "Propagation delay", body: "The time one bit takes to cross the link: distance divided by signal speed." }],
    rejectedCount: 0,
  })
  await mutate("practice:finishGeneration", { generationId })
  const { items } = await callConvex(url, "query", "study:listStudyQuestions", {
    projectId,
    paginationOpts: { numItems: 20, cursor: null },
  })
  for (const entry of BANK) {
    if (entry.picked === undefined) continue
    const item = items.find((question) => question.prompt === entry.question)
    if (!item) throw new Error(`The sample question "${entry.question}" was not saved.`)
    await answer(item.itemId, optionId(entry.picked), entry.daysAgo)
  }

  // A mock exam, sat and marked.
  const { paperId, runStartedAt } = await mutate("exam:createMockPaper", { projectId, unitIds: [taught], minutes: 30 })
  await mutate("exam:savePaper", {
    paperId,
    runStartedAt,
    title: "Packets and delay",
    rejectedCount: 0,
    questions: EXAM.map(({ number, marks, type, concept, prompt, options, correct, explanation, modelAnswer, markScheme }, index) => ({
      id: `q${index + 1}`,
      number,
      marks,
      type,
      concept,
      prompt,
      unitId: taught,
      ...(options
        ? { options: options.map((text, position) => ({ id: optionId(position), text })), correctOptionIds: correct, explanation }
        : { modelAnswer, markScheme }),
    })),
  })
  const { attemptId } = await mutate("exam:startAttempt", { paperId })
  const submitted = await mutate("exam:submitAttempt", {
    attemptId,
    answers: EXAM.map(({ selected, text }, index) => ({
      questionId: `q${index + 1}`,
      ...(selected ? { selectedOptionIds: selected } : { text }),
    })),
  })
  for (const { itemId, selectedOptionIds } of submitted.evidence) await answer(itemId, selectedOptionIds[0], 0)
  await mutate("exam:saveGrades", {
    attemptId,
    gradingStartedAt: submitted.gradingStartedAt,
    grades: EXAM.flatMap(({ awarded, feedback }, index) =>
      awarded === undefined ? [] : [{ id: `q${index + 1}`, marks: awarded, feedback }]
    ),
  })

  const chat = await addTurn(
    mutate,
    { projectId },
    "What's the difference between transmission and propagation delay?",
    "**Transmission delay** is how long it takes to put the whole packet on the link, so it depends on the packet's size and the link's rate. **Propagation delay** is how long one bit takes to reach the other end, so it depends on the distance.\n\nOn a long, fast link, propagation delay is usually the bigger one."
  )
  let longChatId
  for (const [message, reply] of LONG_CHAT)
    longChatId = (await addTurn(mutate, longChatId ? { chatId: longChatId } : { projectId }, message, reply)).chatId
  await mutate("workspaceChats:rename", { chatId: longChatId, title: "TCP revision" })

  return {
    library: "/",
    module: `/projects/${projectId}`,
    lesson: `/projects/${projectId}/learn/${taught}`,
    test: `/projects/${projectId}/learn/${taught}?tab=test`,
    cards: `/projects/${projectId}/learn/${taught}?tab=cards`,
    listen: `/projects/${projectId}/learn/${taught}?tab=listen`,
    untaught: `/projects/${projectId}/learn/${untaught}`,
    practice: `/projects/${projectId}/practice`,
    drill: `/projects/${projectId}/practice/drill`,
    exam: `/projects/${projectId}/practice/exam/${paperId}`,
    results: `/projects/${projectId}/practice/exam/${paperId}?attempt=${attemptId}`,
    sources: `/projects/${projectId}/sources`,
    review: "/review",
    chat: `/chat?chatId=${chat.chatId}`,
    longchat: `/chat?chatId=${longChatId}`,
    settings: "/settings",
  }
}

/**
 * Adds `SHORT_UNITS` to a module, each with its first section taught.
 * @param {string} url The local Convex URL.
 * @param {string} projectId The module.
 */
export async function addShortUnits(url, projectId) {
  /** Runs one mutation. */
  const mutate = (path, args) => callConvex(url, "mutation", path, args)
  for (const { title, notes, sections, text, deck } of SHORT_UNITS) {
    const unitId = await mutate("units:create", { projectId, title })
    const sourceId = await addNotes(mutate, projectId, unitId, `${notes[0].title}.md`, notes)
    const { chatId } = await mutate("units:startTeach", { unitId })
    const outline = { title, sections }
    const reply = `${fence("outline", JSON.stringify(outline))}\n\n${fence("section", "s1")}\n\n${text}`
    const { assistantMessageId } = await addTurn(mutate, { chatId }, "Teach me this unit.", reply)
    await mutate("units:recordTeachProgress", {
      chatId,
      messageId: assistantMessageId,
      outline,
      sectionId: "s1",
      coveredSourceIds: [sourceId],
    })
    if (!deck) continue
    const { deckId } = await mutate("refresh:start", { unitId })
    const { lessonKey } = await callConvex(url, "query", "refresh:lessonContext", { unitId })
    await mutate("refresh:save", { deckId, chatId, lessonAt: Date.now(), lessonKey, deck })
  }
}

/**
 * Adds a ready text source to a unit, with a searchable passage per section.
 * @returns {Promise<string>} The source's ID.
 */
async function addNotes(mutate, projectId, unitId, filename, sections) {
  const extractedText = sections.map(({ title, text }) => `## ${title}\n\n${text}`).join("\n\n")
  const sourceId = await mutate("sources:createSource", { projectId, filename, kind: "markdown", extractedText })
  await mutate("sources:updateSource", { sourceId, status: "ready", summary: sections.map(({ title }) => title).join(", ") })
  await mutate("sourceRetrieval:replaceChunks", {
    projectId,
    sourceId,
    chunks: sections.map(({ title, text }, ordinal) => {
      const startOffset = extractedText.indexOf(text)
      return {
        ordinal,
        text,
        textHash: createHash("sha256").update(text).digest("hex"),
        startOffset,
        endOffset: startOffset + text.length,
        sectionTitle: title,
        references: [],
      }
    }),
  })
  await mutate("units:moveSource", { sourceId, unitId })
  return sourceId
}

/**
 * Saves a finished message and reply, without running a model. The provider
 * session doesn't exist, so the next real message replays the chat into a new
 * one, as it does for any chat whose session is gone.
 * @param {{chatId?: string, projectId?: string}} target An existing chat, or a new chat's module.
 * @returns {Promise<{chatId: string, assistantMessageId: string}>}
 */
async function addTurn(mutate, target, message, reply) {
  const { chatId, assistantMessageId } = await mutate("workspaceChats:startTurn", {
    ...target,
    providerId: "codex",
    clientMessageId: randomUUID(),
    message,
    attachments: [],
  })
  await mutate("workspaceChats:complete", {
    chatId,
    messageId: assistantMessageId,
    providerSessionId: randomUUID(),
    providerTurnId: randomUUID(),
    reply,
  })
  return { chatId, assistantMessageId }
}

/**
 * Resolves a page named by sample name or by path, so the same command works on
 * hosts whose IDs differ, such as the ones for before and after.
 * @param {string} page A name such as `practice`, a name with more path such as
 *   `module/listen`, or a path starting with `/`.
 * @param {Record<string, string>} pages The names from `seedSampleModule`.
 * @throws When the name is unknown.
 */
export function samplePath(page, pages) {
  if (page.startsWith("/")) return page
  const [name, ...rest] = page.split("/")
  if (!pages[name]) throw new Error(`No sample page called "${name}". Use a path starting with /, or one of: ${Object.keys(pages).join(", ")}.`)
  return [pages[name], ...rest].join("/")
}
