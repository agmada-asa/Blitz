# Workspace chat

The Chat tab (`components/chat/chat-workspace.tsx`) is a general conversation with the provider picked in its model picker: Codex, Claude Code, OpenCode or Antigravity. A chat can stand alone or belong to a module, and can work in a module's project folder. The screen's parts sit beside it: sending in `use-chat-replies.ts`, the draft in `use-chat-composer.ts` and the agent's access in `use-chat-agent-settings.ts`. Teach sessions and Teach side chats are workspace chats too (see [Teach](teach.md)).

## Context

The composer attaches context as chips above the message field:

- **A study card**, from **Ask Blitz** on a question in a drill, test, exam results or Review, in the side pane beside it (see [Ask Blitz](practice.md#ask-blitz)). It's locked to the message, its first question always starts a new chat, and the card's module becomes the chat's module. `/chat?cardProjectId=…&cardId=…` opens the same thing as a full page.
- **A passage**, from the listening room, or from **Ask Blitz** on a page, a weak topic, a written exam answer or a unit's card, where the page, topic, answer or card is attached as text along with its module.
- **Modules**: up to three. A message brings their [closest passages](chat-citations.md#choosing-and-checking-passages), and the agent [opens their files](chat-citations.md#opening-the-files) for the rest.
- **Public links**, fetched through the same pinned route as `Add material`.
- **An interactive page** in this chat, when the learner has used it since their last message, with its state as text (see [interactive pages](interactive-blocks.md#in-a-chat)).
- **Files**: the prompt names each file and its text copy, images (up to 50 MB) go to the provider as images, made smaller when they are too large for one request, and every file is saved as a chat document and copied into the turn's `attachments/` folder (see [chat citations](chat-citations.md#source-storage)).

More than three files fold into one pill (`components/chat/attachment-list.tsx`): a list to take files off before sending, and a viewer after.

Only new attachments are sent with each message. Once an attachment is in the provider's thread its chip stays, because removing it can't remove it from the thread. Every attachment is wrapped as untrusted context. The server caps the message (4,000 characters), attachment text (96,000 characters) and the whole request (140,000 bytes).

### Annotations

Selecting words in a reply and typing opens a note on them that starts with what was typed (`hooks/use-typing-on-selection.ts`), as **Annotate** does with an empty one. Enter keeps the note and moves the cursor to the message box, so the next Enter sends it. Unsent notes sit on the reply as numbered marks and go with the next message.

### Sending without text

Annotations, files, links and a study card can be sent with no text. A project can't, since it only says where to look. `sendsWithoutText` decides this in the browser, and the request parser and `startTurn` check it again. The message is saved empty, and the prompt asks for a response to what is attached. Where a saved conversation is rebuilt or a stopped request is sent again, `lib/chat-request-text.ts` gives such a message words. A new chat started this way is named after its first attachment until its title is written.

As with a mention, files, annotations or a passage quoted from a lesson after a paused reply are sent as a message of their own. Behind a running reply, a quoted passage always waits its turn, and files and annotations do when there is no text.

### Mentions

Typing `@` in the composer lists lessons, files, labs, recordings, chats and projects, and picking one puts its name in the message. The message stays plain text (`@Week 3`), so titles, exports and every provider read it as it is; what the name points at travels beside it.

- **Rules** (`lib/chat-mentions.ts`): what counts as a mention, how the list is ranked, and how two things with one name are told apart. The browser and the server share it.
- **Composer**: `use-mention-options.ts` loads the list when it first opens and keeps it for 30 seconds, `mention-picker.tsx` handles the list and its keys, and `mention-parts.tsx` draws a mention. The field marks the names in its text; see [Markdown while typing](#markdown-while-typing).
- **Sending**: the request carries only `mentions: [{ type, id, label, projectId? }]`. `lib/server/chat-turn/mentions.ts` reads each one as the message arrives and adds it as an attachment marked with `mention`, which is what lets a saved message link its names. Its text goes in the turn's `attachments/` folder, which the prompt points to. A whole book's file there is only its opening part, and the prompt says so. At most 24,000 characters, from the parts nearest the question, are saved with the message, and a call's prompt holds those itself. A mentioned project is searched like an attached one.
- **Labs**: `lib/server/labs/app-text.ts` reads a lab's code and the work saved in its `data` folder. Links, hidden files, and data files named like keys, tokens or passwords are left out, since the text goes to an AI provider.
- **Limits**: up to 8 in a message. One that has been deleted stops the message with what to take out, and nothing is sent.
- **Paused and running replies**: a continuation can't add attachments, so a message with a mention is sent as a message of its own after a paused reply, and waits its turn behind a running one instead of steering it.

### Markdown while typing

The composer and the box a sent message is edited in (`components/chat/markdown-field.tsx`) show Markdown as formatting while it is typed, with its symbols dimmed so they can still be edited. The message stays plain text, so what is sent, copied and exported is what was typed.

- **The field** is still a plain text field. Once there is something to draw, a copy of its text underneath draws it and the field's own text turns clear. Nothing in the copy may change the width of a letter, or the cursor would drift from where it looks: bold is an outline, and code keeps the message's font.
- **What is formatted** comes from `lib/markdown-draft.ts`. It reads what starts a line itself and gives the rest to the parser that draws the sent message, so formulas, mentions and emphasis come out the same in both. `tests/markdown-draft.test.ts` compares the two.
- **Lists** (`lib/list-editing.ts`): a new line starts the next item, and an empty item ends the list. Tab puts an item inside the one above and Shift+Tab takes it out, with the numbers kept in order. Tab moves the focus as usual wherever there is nothing to nest.

Attached material is the main evidence for a reply. When it can't answer the question, or a tool would clearly help, the provider may use what it has, such as live web search on Codex; outside findings are kept apart from source citations.

## Working project and access

The composer's project control picks a **working project**. Without one, a chat runs in its own folder outside the repository (see [providers](providers.md#working-folders)); with one, it runs in that project's folder.

The access button in the model options sets how much the agent may do before it asks: **Plan**, **Ask first**, **Accept edits**, **Auto** or **Full access** (see [providers](providers.md#access)). It belongs to the chat (`chatAgents.setAccess`) and applies from the next message. A level the chat's provider lacks is shown but can't be chosen. Teach turns are always read-only.

## Requests

When the provider asks for a decision or input, the reply saves one short-lived request and the composer shows it in a panel above the message field: command, file, permission and tool approvals, Codex questions, and supported MCP form or URL handoffs. Answers go to `POST /api/chat/approval`. Reloading or switching back restores the panel. Allowing covers one operation, unless the learner picks the lasting choice beside it: **Accept all edits**, or **Allow in this chat** for one exact command. Both last for the chat and nothing else.

New Codex chats also get two Blitz tools (`lib/server/agent-request.ts`): one asks up to three structured questions, and one creates a confirmation checkpoint when the learner wants to approve a step that wouldn't otherwise ask. They work in every access level because they grant nothing.

## Pausing and steering

While a reply streams, the send button and the reply offer **Pause** (`POST /api/chat/pause`). Pausing keeps what was written as an interrupted reply. Sending a message now while it streams (the blue button, or ⌘Enter) stops the turn and carries on with that message as guidance. One that brings something new to read, with an attachment, a mention, an annotation or a quoted passage, or that is over 2,000 characters, can't guide a reply, so it is sent as its own message once the turn has stopped (`canSteer`). A paused reply docks the composer with `Add notes before continuing, or press Play to resume`; **Play** resumes as is, and notes steer the continuation. **Continue response** on the reply does the same, or **Retry response** if nothing arrived. A continuation can't add attachments.

**Queue**, or Enter, holds a message until the reply finishes. Queued messages wait in a tray over the composer (`components/chat/queued-messages.tsx`) and go one at a time, in order, each after the reply before it. Each can be sent now, ahead of the others, or deleted. Queued messages belong to their chat rather than to the open view (`lib/client/queued-chat-messages.ts`), so one queued in a reopened side pane, or after a reload while the reply still runs, goes too. After a reply that failed or was paused, they stay queued. One that can't be sent goes back to the front of the queue and waits for the learner. Queued messages aren't saved, so a reload drops them.

## Branching and editing

Editing a user message replaces it in the same chat. The edit goes to `POST /api/chat` with `editOf`, and `workspaceChats.startTurn` removes the original and everything after it in the transaction that saves the edit (`takeBackForEdit`), so an edit that is refused changes nothing and its field stays open. The message's own files, links, card, project and annotations go with the edit; what the message said about an interactive page is replaced if the browser describes that page again. What later messages attached is removed, and interactive pages go back to the version before them. Files the agent changed are not put back. The chat keeps its title, unless that was still its first message's own words and that message is the one edited. The next turn forks the chat's own thread at the last reply that is left, so the model forgets what was removed, and the old thread is deleted once the new one is bound (`replacedThread`), or once a branch that has still to copy it has run. When the edited message is the first one, came with files, links or a card, or can't be forked, the turn replays what is left of the transcript.

To keep both versions, branch from a reply first (**Continue in a new chat**). Branching copies the transcript, attachments and the learner's place in its interactive pages up to that reply into a new chat. On Codex and Claude Code the branch forks the original thread at that reply (`forkSource`), so it keeps everything the original had read; branches share the original's folder because Claude Code keeps sessions per folder. A Claude Code chat with a working project, every OpenCode and Antigravity chat, and any fork that fails replay the saved transcript into a new session instead.

## Providers and limits

The chat saves its own provider, model and reasoning (`workspaceChats.replySelection`), so later messages stay on it. When a reply stops at a provider's usage limit, or because the account can't use the chat's model (`model-unavailable`, such as after a plan ends), the chat or lesson offers to move to another signed-in provider (`components/chat/provider-handoff-offer.tsx`, `workspaceChats.handOff`), which carries the conversation over with `handoffPrompt`. When it is the model that is gone, it also offers to stay on the same provider, which sets the chat's model to `auto` and sends the stopped request again in the same session.

A chat turn has ten minutes, or an hour when it has full access to a project's folder, where it may be building a [lab](labs.md). A reply cut short by a blocked tool, a refusal or a safety check shows a short notice (`lib/turn-notices.ts`), as does one whose images the model couldn't all be shown; other runtime notices go to the server log.

## Long chats

Codex and Claude Code compact a full conversation by themselves, but as the next message arrives. In real chats that held up the reply by 31 to 57 seconds (December 2026), so Blitz compacts sooner, while the learner reads the last reply (`compactAfterReply`).

- Once a reply finishes, Blitz reads how full the open thread is. It compacts at 80%, or from 65% when less than 60,000 tokens are free (`shouldCompactAfterReply` in `lib/context-usage.ts`). A message whose passages are all new can add 20,000 or more, and Claude Code compacts by itself 33,000 before the end.
- A message that arrives before the compaction starts goes first. One that arrives during it waits.
- A reply held up for over two seconds, by this or by the runtime's own compaction, shows a **Compacting the chat** step in its working line.
- Calls, Plan first turns, failed or stopped replies, and a chat whose thread has closed are left to the runtime. Lessons compact after a reply in [their own way](teach.md#long-sessions).

A message carries only what the conversation doesn't hold yet, which keeps a chat from filling up and each reply quicker to start:

- **The rules for replies** (`workspaceChatInstructions`) are part of the thread's instructions, which the runtime sends once and keeps when it compacts. OpenCode and Antigravity have nowhere to put instructions, so there they still go ahead of each prompt. A resumed Codex thread keeps the instructions it began with, so the chat records which rules it was given (`agentRulesVersion`), and a message with others, such as the first one typed after a call, carries them once. So does the first on a copied thread, which a branch or an edited message makes.
- **Files** are named, not pasted in. The module's file list goes once, and the agent opens what it needs ([opening the files](chat-citations.md#opening-the-files)). A question about a whole topic can wait a few seconds more for its first words while it reads, and is usually finished as soon.
- **Passages** the thread already has are listed by how they start, under the same citation ID (`lib/server/chat-turn/held-passages.ts`). The whole text goes again after a compaction, a reply that failed or was stopped, a new or copied thread, or a restart of Blitz, and with a message sent while Blitz is still checking how full the thread is.

## Saving and failures

Typing the first letter of a message, or pressing Talk, opens the chat's agent through `POST /api/chat/open`, so the reply doesn't wait for it to load (see [providers](providers.md#lifetime)). A new chat has no ID yet, so the browser names its folder (`lib/chat-folder.ts`) and sends the name again with the first message.

`app/api/chat/route.ts` runs a turn in the steps under `lib/server/chat-turn/`. It saves the user's message before the provider starts, and the thread and turn IDs as soon as the provider accepts the turn. Streamed text is saved as it arrives, so the reply survives a reload. The browser reads a chat in two parts (`components/chat/use-saved-chat.ts`): `workspaceChats.transcript`, which never reads the reply being written, and `workspaceChats.liveReply`, which returns only that, so each save sends one message. The chat's `updatedAt` moves at most every 15 seconds meanwhile. `workspaceChats.get` still returns both together, for the MCP server and scripts. If the saved thread can't be resumed, the next message carries a bounded copy of the transcript (the latest 24 messages and 32 attachments, `lib/chat-replay.ts`) into a new session.

Convex stops a query or mutation that runs for more than a second, which a busy computer can cause for one that normally takes milliseconds. Nothing is saved by a stopped call, so both sides ask again a few times: the server's client (`lib/server/convex.ts`), and the browser's (`lib/client/retry-queries.ts`), which keeps the last answer on screen meanwhile so the page and an unsent message stay.

A failed turn shows recovery copy from `lastError`. The chat also keeps `lastErrorReason` (such as `turn-failed`, `transport`, `interrupted` or `usage-limit`) and `lastErrorDetail` with the provider's own message. Neither is shown; read them with `npx convex run workspaceChats:get '{"chatId":"..."}'`. A new turn clears all three.

When a chat with a working project finishes, Blitz refreshes the project's artifact list, skipping `Sources`, `attachments`, `Audio` and `Labs`. A failure there is logged and never loses the reply.

## The sidebar and chat menu

The sidebar (`components/chat/chat-history.tsx`) lists the 60 most recently active chats, by day under **Recent** or by module under **By project**, with a stable `chatId` URL for each. On a phone the list is a page of its own. Chats can be renamed, moved to another project, pinned, archived and deleted. **Export chat** copies or downloads the chat as Markdown, with or without the agent's working notes and tool calls. Replies have copy and read-aloud actions.

### Filing a chat under a project

A chat started in a project belongs to it. Any other new chat is filed while its first reply is written (`nameChat` in `lib/server/chat-turn/title.ts`):

1. If everything attached or mentioned comes from one project, the chat goes there. If it comes from several, the chat stays in none.
2. Otherwise the turn that writes the title also picks a project (`buildChatTitlePrompt`), from the names of the learner's projects and their units (`chatContext.filingProjects`, without archived ones). It answers with a name, not a number, because small models mixed the numbers up with ones in a name such as "Part 3". They also shorten names, so part of one counts when only one project has it.

An unclear message, a name that fits no project or more than one, or a failed turn leaves the chat in no project. Later messages don't file it. Blitz never changes the project of a chat that has one, so this can't undo a choice the learner has made meanwhile. Filing doesn't change the [working project](#working-project-and-access), and a chat that starts with one is filed there instead.

Files added to a chat Blitz filed itself (`isAutoFiled`) stay the chat's own, so a wrong guess can still be put right after a file is sent. Choosing a working project also replaces the guess. Like every chat in a project, it is deleted with it.

**Move to project** (`components/chat/move-chat-dialog.tsx`, `workspaceChats.moveToProject`) moves a chat, or takes it out of its project. It is refused once the chat has files stored in its project, because they are deleted with that project and only its chats may cite them. Files attached but not sent yet hold it there too, until they are sent or removed. A chat can't leave its project while a reply is being written, because the reply cites that project's files. A chat taken out of a project (`isTakenOut`) may still work in it, and stays out until the learner chooses a project for it.

### Jumping between messages

A chat with at least four of the learner's messages marks each one (`lib/client/message-markers.ts`). Where the chat is wide enough to have space beside its messages, the marks are ticks down its right edge, with a list on hover. Anywhere narrower, such as a phone or a side pane, the chat's **⋯** menu has **Your messages** instead, which lists them by day and can be searched. The ticks are drawn in `components/chat/message-markers.tsx` and the list in `components/chat/sent-messages-dialog.tsx`.

`components/chat/use-message-markers.ts` finds the messages by the `data-sent-message` attribute on their rows and works out which one is being read. The jump itself belongs to `use-follow-latest.ts`, which must not pull the learner back to a reply still being written.

### Where a chat scrolls

`components/chat/use-follow-latest.ts` decides when a chat scrolls by itself, in the Chat page and in side panes:

- A message sent from the composer glides to the top once, with enough room kept under it to stay there however short its reply is. A very long one stops with its end in view instead. Nothing else moves while the reply is thought about, written and finished.
- A message from the queue does the same only when the end was on screen. Someone still reading the last reply is left alone.
- The button above the composer goes to the end, and follows the reply from there until the learner scrolls up.

### A source beside the chat

`components/chat/use-list-room.ts` decides whether the list of chats stays beside an open source. It does when the list, 480 pixels of chat and 480 of source fit. The source gives up width first. A source dragged wider than what is left takes the list's place until it is dragged back or closed. How panes move is in [Motion](motion.md#side-panes).

### Deleting a chat

`workspaceChats.remove` deletes the chat with its messages, attachments and page states in one transaction. Its upload records, which can hold a lot of text, go afterwards in scheduled steps (`workspaceChats.purgeChatUploads`), and the worker's `threads` loop deletes its provider thread. Project deletion uses the same plan.

It refuses, with nothing deleted, when:

- The chat is too long to delete at once.
- A Codex or Claude Code reply is still starting and `bindTurn` hasn't saved its thread yet. Only saved threads can be cleaned up, because provider IDs sent with a turn aren't trusted to name one to delete. The dialog stays open and asks to try again in a few seconds. A turn idle for two minutes no longer counts, so a reply that died early can't block deletion.
