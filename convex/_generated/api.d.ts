/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accessFields from "../accessFields.js";
import type * as activity from "../activity.js";
import type * as ai_provider_settings from "../ai_provider_settings.js";
import type * as audioSettings from "../audioSettings.js";
import type * as chatAgents from "../chatAgents.js";
import type * as chatBranches from "../chatBranches.js";
import type * as chatCitations from "../chatCitations.js";
import type * as chatContext from "../chatContext.js";
import type * as chatDeletion from "../chatDeletion.js";
import type * as chatFields from "../chatFields.js";
import type * as chatMentions from "../chatMentions.js";
import type * as chatTurns from "../chatTurns.js";
import type * as citationFields from "../citationFields.js";
import type * as conversations from "../conversations.js";
import type * as courseFiles from "../courseFiles.js";
import type * as exam from "../exam.js";
import type * as examFields from "../examFields.js";
import type * as labApps from "../labApps.js";
import type * as labFields from "../labFields.js";
import type * as labs from "../labs.js";
import type * as learning from "../learning.js";
import type * as mentionFields from "../mentionFields.js";
import type * as practice from "../practice.js";
import type * as preparation from "../preparation.js";
import type * as preparedSections from "../preparedSections.js";
import type * as progress from "../progress.js";
import type * as projectAgents from "../projectAgents.js";
import type * as projects from "../projects.js";
import type * as quizFields from "../quizFields.js";
import type * as receivedLessons from "../receivedLessons.js";
import type * as refresh from "../refresh.js";
import type * as refreshFields from "../refreshFields.js";
import type * as research from "../research.js";
import type * as researchFields from "../researchFields.js";
import type * as reviewFields from "../reviewFields.js";
import type * as runtimeThreads from "../runtimeThreads.js";
import type * as search from "../search.js";
import type * as settings from "../settings.js";
import type * as sharing from "../sharing.js";
import type * as sourceRetrieval from "../sourceRetrieval.js";
import type * as sourceUnits from "../sourceUnits.js";
import type * as sources from "../sources.js";
import type * as study from "../study.js";
import type * as teach from "../teach.js";
import type * as teachFields from "../teachFields.js";
import type * as teachUpdates from "../teachUpdates.js";
import type * as units from "../units.js";
import type * as vizStates from "../vizStates.js";
import type * as voiceFields from "../voiceFields.js";
import type * as walkthrough from "../walkthrough.js";
import type * as workspaceChats from "../workspaceChats.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accessFields: typeof accessFields;
  activity: typeof activity;
  ai_provider_settings: typeof ai_provider_settings;
  audioSettings: typeof audioSettings;
  chatAgents: typeof chatAgents;
  chatBranches: typeof chatBranches;
  chatCitations: typeof chatCitations;
  chatContext: typeof chatContext;
  chatDeletion: typeof chatDeletion;
  chatFields: typeof chatFields;
  chatMentions: typeof chatMentions;
  chatTurns: typeof chatTurns;
  citationFields: typeof citationFields;
  conversations: typeof conversations;
  courseFiles: typeof courseFiles;
  exam: typeof exam;
  examFields: typeof examFields;
  labApps: typeof labApps;
  labFields: typeof labFields;
  labs: typeof labs;
  learning: typeof learning;
  mentionFields: typeof mentionFields;
  practice: typeof practice;
  preparation: typeof preparation;
  preparedSections: typeof preparedSections;
  progress: typeof progress;
  projectAgents: typeof projectAgents;
  projects: typeof projects;
  quizFields: typeof quizFields;
  receivedLessons: typeof receivedLessons;
  refresh: typeof refresh;
  refreshFields: typeof refreshFields;
  research: typeof research;
  researchFields: typeof researchFields;
  reviewFields: typeof reviewFields;
  runtimeThreads: typeof runtimeThreads;
  search: typeof search;
  settings: typeof settings;
  sharing: typeof sharing;
  sourceRetrieval: typeof sourceRetrieval;
  sourceUnits: typeof sourceUnits;
  sources: typeof sources;
  study: typeof study;
  teach: typeof teach;
  teachFields: typeof teachFields;
  teachUpdates: typeof teachUpdates;
  units: typeof units;
  vizStates: typeof vizStates;
  voiceFields: typeof voiceFields;
  walkthrough: typeof walkthrough;
  workspaceChats: typeof workspaceChats;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
