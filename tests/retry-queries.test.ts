/**
 * Checks that a query the database was too busy to answer is asked again
 * without failing the page, and that any other failure still shows.
 */
import assert from "node:assert/strict"
import test from "node:test"
import { makeFunctionReference } from "convex/server"

import { retryBusyQueries } from "../lib/client/retry-queries.ts"

const query = makeFunctionReference<"query">("workspaceChats:liveReply")
const args = { chatId: "chat-1" }
const busy = () =>
  new Error("[CONVEX Q(workspaceChats:liveReply)] Server Error\nFunction execution timed out (maximum duration: 1s)")

/** A client holding one query, whose answers a test gives by hand. */
function fakeClient(delays: number[]) {
  let answer: unknown
  let subscriptions = 0
  const live = new Set<() => void>()
  const client = {
    watchQuery: () => ({
      onUpdate(callback: () => void) {
        subscriptions += 1
        live.add(callback)
        return () => {
          live.delete(callback)
          // Convex forgets the answer once nothing listens.
          if (!live.size) answer = undefined
        }
      },
      localQueryResult() {
        if (answer instanceof Error) throw answer
        return answer
      },
    }),
  } as unknown as Parameters<typeof retryBusyQueries>[0]
  retryBusyQueries(client, delays)
  return {
    watch: () => client.watchQuery(query, args),
    give(value: unknown) {
      answer = value
      for (const callback of [...live]) callback()
    },
    /** Sets the answer the client still holds, telling nobody. */
    leaveBehind(value: unknown) {
      answer = value
    },
    subscriptions: () => subscriptions,
    live: () => live.size,
  }
}

/** Lets the retry timers of a millisecond or less run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 15))

test("a busy database keeps the last answer on screen and is asked again", async () => {
  const fake = fakeClient([1, 1])
  let updates = 0
  const stop = fake.watch().onUpdate(() => (updates += 1))
  fake.give(["first"])
  fake.give(busy())
  assert.deepEqual(fake.watch().localQueryResult(), ["first"])
  await settle()
  assert.equal(fake.subscriptions(), 2)
  // Subscribed again and not answered yet.
  assert.deepEqual(fake.watch().localQueryResult(), ["first"])
  assert.equal(updates, 1)
  fake.give(["second"])
  assert.deepEqual(fake.watch().localQueryResult(), ["second"])
  assert.equal(updates, 2)
  stop()
  assert.equal(fake.live(), 0)
})

test("a first answer that is late reads as loading", () => {
  const fake = fakeClient([1])
  const stop = fake.watch().onUpdate(() => {})
  fake.give(busy())
  assert.equal(fake.watch().localQueryResult(), undefined)
  stop()
})

test("a failure that lasts through every try is shown, and a later answer clears it", async () => {
  const fake = fakeClient([1, 1])
  let updates = 0
  fake.watch().onUpdate(() => (updates += 1))
  for (let attempt = 0; attempt < 3; attempt += 1) {
    fake.give(busy())
    await settle()
  }
  assert.throws(() => fake.watch().localQueryResult(), /timed out/)
  assert.equal(updates, 1)
  fake.give("back")
  assert.equal(fake.watch().localQueryResult(), "back")
})

test("a query that recovers during the wait isn't asked again", async () => {
  const fake = fakeClient([1])
  const stop = fake.watch().onUpdate(() => {})
  fake.give("first")
  fake.give(busy())
  fake.give("second")
  await settle()
  assert.equal(fake.subscriptions(), 1)
  assert.equal(fake.watch().localQueryResult(), "second")
  stop()
})

test("a page opened on a failure left behind reads as loading, then asks again", async () => {
  const fake = fakeClient([1])
  fake.give(busy())
  assert.equal(fake.watch().localQueryResult(), undefined)
  const stop = fake.watch().onUpdate(() => {})
  fake.give(busy())
  await settle()
  assert.equal(fake.subscriptions(), 2)
  stop()
})

test("a single read still fails once every try has", async () => {
  const fake = fakeClient([1])
  const watch = fake.watch()
  // As `client.query` does: it stops listening, then reads the answer.
  const read = new Promise((resolve, reject) => {
    const stop = watch.onUpdate(() => {
      stop()
      fake.leaveBehind(busy())
      try {
        resolve(watch.localQueryResult())
      } catch (error) {
        reject(error)
      }
    })
  })
  const failed = assert.rejects(read, /timed out/)
  fake.give(busy())
  await settle()
  fake.give(busy())
  await failed
})

test("any other failure is shown at once and not asked again", async () => {
  const fake = fakeClient([1])
  fake.watch().onUpdate(() => {})
  fake.give(new Error("Chat not found"))
  await settle()
  assert.throws(() => fake.watch().localQueryResult(), /Chat not found/)
  assert.equal(fake.subscriptions(), 1)
})

test("a page left during a wait isn't asked for again", async () => {
  const fake = fakeClient([1])
  const stopFirst = fake.watch().onUpdate(() => {})
  const stopSecond = fake.watch().onUpdate(() => {})
  assert.equal(fake.subscriptions(), 1)
  fake.give(busy())
  stopFirst()
  assert.equal(fake.live(), 1)
  stopSecond()
  await settle()
  assert.equal(fake.live(), 0)
  assert.equal(fake.subscriptions(), 1)
})
