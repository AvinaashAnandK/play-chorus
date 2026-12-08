# Chorus

**Guess Reddit's most upvoted answer.** A daily game for Reddit, built on Devvit Web by The Common Room (Avinaash and Jagata).

Someone asked Reddit a question and thousands of people answered. Chorus shows you the question and gives you 25 seconds to name one of the answers Reddit upvoted most. Think Family Feud, with Reddit as the survey: every board is a real thread, ranked by real upvotes, and each one links back to the discussion it came from.

- App listing: https://developers.reddit.com/apps/play-chorus
- Play it: https://www.reddit.com/r/PlayChorus/comments/1yg43d4/ (in r/PlayChorus)

## How to play

1. Open the Chorus post and tap **Play today's threads**.
2. Read the question. It was asked on Reddit, and the board holds the eight most upvoted answers from that thread.
3. Type an answer and lock it in. Wrong guesses cost nothing, so keep guessing until one matches or the 25 seconds run out. Spelling doesn't have to be perfect, and other names for the same answer count.
4. Your first match ends the thread and scores by its rank on the board:

   | Rank | #1 | #2 | #3 | #4 | #5 | #6 | #7 | #8 | Any other answer in the thread (a "deep cut") | Out of time |
   |---|---|---|---|---|---|---|---|---|---|---|
   | Upvotes | 100 | 90 | 80 | 60 | 50 | 40 | 30 | 20 | 10 | 0 |

5. Three threads make a day, for a total out of 300. The results screen shows your answers, a share card and how the rest of the community did.

Extras:

- 💡 **Hint.** Each thread has one free hint that points towards the #1 answer. Using it shows on your share card.
- 🥚 **Easter eggs.** Some threads hide a joke answer that Reddit upvoted 500 times or more. Type it for +20 bonus upvotes. The thread carries on, so you still need a real answer.
- 🔥 **Streak.** Finish all three threads on the day they open to build a streak. It is saved to your Reddit account.
- **Archive.** Missed a day? Every earlier day stays playable. Archive days don't count towards the streak.
- **Comment my result.** After a day, you can post your squares and score to the post's comments. It only happens when you press the button, and it never includes the answers.
- **Source threads.** After each thread you can read the top comment for every answer and open the original Reddit thread.

Logged-out players can play too. Their results stay in the browser and move to their account the next time they open the game logged in.

## Daily schedule

Three new threads open every day at **00:00 UTC**, the same moment for every player. The date comes from the server, so a wrong clock on a phone doesn't change the day.

| Day | Opens (UTC) | Categories |
|---|---|---|
| Chorus #1 | Mon 7 Dec 2026 | Music · Travel · Language |
| Chorus #2 | Tue 8 Dec 2026 | Film · Safety · Food |
| Chorus #3 | Wed 9 Dec 2026 | Senses · Games · Childhood |
| Chorus #4 | Thu 10 Dec 2026 | Food · Places · Games |
| Chorus #5 | Fri 11 Dec 2026 | Body & health · Screen · Work & money |
| Chorus #6 | Sat 12 Dec 2026 | Work & money · Everyday life · Music |
| Chorus #7 | Sun 13 Dec 2026 | Nature · Food · Internet |
| Chorus #8 | Mon 14 Dec 2026 | Screen · Work & money · Places |
| Chorus #9 | Tue 15 Dec 2026 | Everyday life · Tech & stuff · Screen |
| Chorus #10 | Wed 16 Dec 2026 | Food · Nature · Everyday life |

Today's day opens by default, earlier days are in the Archive, and later days are locked (the Archive shows tomorrow's categories as a teaser). This first run has 10 days and 30 threads. After 16 December the last day stays open until more days are added.

## Where the boards come from

Nothing on a board is made up. Every answer, count and quote comes from a public Reddit thread.

- **Sources.** 30 threads: 26 from r/AskReddit, 2 from r/movies, 1 from r/NoStupidQuestions and 1 from r/Music. A thread needs at least 2,000 comments and 1,000 upvotes (1,000 comments for the topic subreddits), and a question that people anywhere in the world can answer.
- **Pulling the data.** We read each thread's top-level comments from Reddit with our own Reddit account (through the Composio Reddit connector) on 8 December 2026.
- **Building a board.** Comments that give the same answer are grouped together. Each comment counts as 1 plus its upvotes, and the eight groups with the most upvotes make the board, in that order. Every other group is a deep cut. We check the top comment of each answer by hand.
- **Jokes.** Joke answers are kept off the board however many upvotes they have. A joke with 500 or more upvotes comes back as an Easter egg.
- **Family-friendly.** Questions, board answers and deep cuts are family-friendly and not political. The quote shown for an answer is its best-voted comment without swearing. Easter eggs are the exception: they show whatever Reddit upvoted.
- **Accepted answers.** Each answer accepts its own keywords plus other names, abbreviations, regional names and common misspellings. Those were drafted with an LLM, and each one was replayed through the game's matcher and kept only if it lands on its own answer and on no other.
- **Hints** are written by hand.

The score a player sees (100, 90, 80 and so on) is fixed by rank. The real upvote counts decide the ranking and are shown with each answer's top comment.

## How it was built

Chorus is a Devvit Web app (Devvit 0.15) started from Reddit's bare template: plain JavaScript and CSS in the web view, a small Node server, no framework.

| Part | What it does |
|---|---|
| `public/splash.html`, `src/client/splash.js` | The post as it sits in the feed (inline). One screen, taps only: today's number and date, your progress and streak, and one button that opens the game. It loads no board data. |
| `public/game.html`, `src/client/game.js` | The game in expanded mode: cover, live thread, reveal, day results, archive and how to play. |
| `public/days/0.json` to `9.json` | The boards, three per day, bundled with the app and fetched when a day is opened. The web view makes no requests outside Reddit, and the fonts are bundled too. |
| `src/shared/schedule.ts` | The UTC schedule, scoring table and streak rules, shared by the web view and the server. |
| `src/server/server.ts` | Endpoints for the web view. Results, streaks, the day's player count, average and top scores live in Devvit Redis, per Reddit user. "Comment my result" posts on the player's behalf through the Reddit API. Moderators get two menu items: "Chorus: new game post", and "Chorus: clear my results (testing)" to replay days when testing or recording a demo. |

Reddit features used: interactive posts with inline and expanded modes, Redis, the Reddit API (custom post, pinned results comment, comments on behalf of the player), a moderator menu action, navigation to the source threads, and the login prompt for logged-out players.

### Run it

```bash
npm install
npm run sync      # copy the boards, styles and logo from the main project (needs ../data and ../v3)
npm run build
npx devvit upload
npx devvit playtest r/<a subreddit you moderate with fewer than 200 members>
```

To try the web view without Reddit, `npm run build && npm run mock` serves it on http://127.0.0.1:8791/ with a fake server (`MOCK_USER=` for logged out, `MOCK_TODAY=9` or `?today=9` to open a later day).

## Known limits

- The run has 10 days. New days need new boards, which we build and check by hand.
- Each day's boards are a static file inside the app, so a determined player could fetch a later day's file before it opens.
- Until the app is approved by Reddit, comments posted for players other than the app's owner come from the app account, and the comment names the player.
- Upvotes favour a single viral comment over many small ones, so a board can rank one very popular comment above an answer many people gave.
