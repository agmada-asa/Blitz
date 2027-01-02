/** Checks which way a page change slides, and which pages fit themselves to a phone's screen. */

import assert from "node:assert/strict"
import test from "node:test"

import { pageDirection } from "../lib/page-direction.ts"
import { fillsPhone, isStudyRoute } from "../lib/study-routes.ts"

test("tabs slide towards the one that was pressed", () => {
  assert.equal(pageDirection("/projects/a/practice", "/projects/a/cards"), "forward")
  assert.equal(pageDirection("/projects/a/cards", "/projects/a"), "back")
  assert.equal(pageDirection("/", "/settings"), "forward")
  assert.equal(pageDirection("/settings", "/chat"), "back")
})

test("going further in slides forward and coming out slides back", () => {
  assert.equal(pageDirection("/", "/projects/a"), "forward")
  assert.equal(pageDirection("/projects/a", "/projects/a/learn/u"), "forward")
  assert.equal(pageDirection("/projects/a/learn/u", "/projects/a"), "back")
  assert.equal(pageDirection("/projects/a/practice/exam/p", "/projects/a/practice"), "back")
  assert.equal(pageDirection("/projects/a", "/"), "back")
})

test("going to another part of the app follows the navigation, however deep the pages are", () => {
  assert.equal(pageDirection("/projects/a", "/chat"), "forward")
  assert.equal(pageDirection("/projects/a/learn/u", "/settings"), "forward")
  assert.equal(pageDirection("/chat", "/projects/a/learn/u"), "back")
  assert.equal(pageDirection("/notifications", "/review"), "back")
})

test("the guide is further in than Settings, which opens it", () => {
  assert.equal(pageDirection("/settings", "/guide"), "forward")
  assert.equal(pageDirection("/guide", "/settings"), "back")
  assert.equal(pageDirection("/guide", "/chat"), "back")
})

test("another project's tab isn't a tab of this one", () => {
  assert.equal(pageDirection("/projects/a/sources", "/projects/b/practice"), "forward")
})

test("Chat and a project's Cards fill the space above a phone's navigation bar", () => {
  assert.ok(fillsPhone("/chat"))
  assert.ok(fillsPhone("/projects/a/cards"))
  assert.ok(fillsPhone("/projects/a/sources/b"))
  assert.ok(!fillsPhone("/projects/a/sources"))
  assert.ok(!fillsPhone("/projects/a/sources/find"))
  assert.ok(!fillsPhone("/projects/a"))
  assert.ok(!fillsPhone("/projects/a/practice"))
  // The bar stays on it, unlike a page for studying one thing.
  assert.ok(!isStudyRoute("/projects/a/cards"))
})
