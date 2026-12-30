# Notifications

`/notifications` lists work in progress and recent results: question banks, past papers and mock exams, marking, Find sources, its imports, and chat replies. Each row links to where its result is used. Rows sit under the day they last changed, with a dot on unread ones. Lessons never notify, because the lesson shows its own progress. `/activity` is an old address that redirects here.

`activity.list` (`convex/activity.ts`) reads a bounded number of records per status and returns project names, task labels, progress, times and shortened errors. It never returns source text, replies or worker logs.

Question bank, paper and marking runs share a ten minute lease. The browser passes its minute clock as `now`, and a run still marked running past its lease shows as failed, so it can be tried again. A running row's timer counts from when the request started, including queueing and retries.

## Read state and browser alerts

Both are kept on the current device. Opening the page doesn't mark anything read: that happens when a row is opened, its dot is pressed, or **Mark all as read** is chosen.

With browser alerts turned on, Blitz announces work that finishes or fails while a page is open, and clicking an alert opens the result. The first load records what's already there without announcing it.

In the desktop app these are the system's own notifications, which the learner can turn off for Blitz. Electron doesn't say when they are: on macOS it reports a withheld one as shown. So the page asks the app (`electron/notification-status.mjs`) when it opens and each time the window gets focus, and shows **Notifications are off for Blitz** with a button to the system's settings.

| System | Where the answer comes from |
| --- | --- |
| macOS | Apple's API, through `electron/notification-status.m`. The downloaded app ships it built. An installed one compiles it once into its data folder, and can't tell without Apple's command line tools |
| Windows | The registry: the switch for `electron.app.Blitz`, the ID Electron gives the app, and the one for every app |
| Linux | GNOME's switch for Blitz. Other desktops aren't read |

When it can't tell, it shows nothing. Focus and Do Not Disturb don't count, since they're temporary.

A chat reply isn't announced while its chat is open on `/chat` or showing in a side pane (`replyAnnouncement` in `lib/notifications.ts`). A side pane's reply still sends the alert when the page is hidden, and is announced as usual once the pane is closed or showing something else.
