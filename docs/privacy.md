# Privacy: the promise and the proof

What Producer keeps, what it never keeps, and the check behind each rule (TOOLS-177). The rules come from TOOLS-152. How each part works is in the [README](../README.md#privacy-what-is-kept-and-where).

## In plain words

> Producer is a private screen for you, the host. It listens so it can help you, and it forgets when you close the tab.
>
> **Your voice.** Your computer turns speech into text by itself. The sound is never recorded and never sent. There is one exception, and you have to pick it yourself: "Browser service". Then the maker of your browser gets your microphone's sound. The button says so before you press it.
>
> **Your guest.** You answer "Guest agreed" before the screen opens. Choose "No" and only your own microphone is used. Without headphones your microphone can still pick up your guest, so wear them.
>
> **Your words.** The text goes to the AI agent you connected, such as Claude Code. It passes through our server on the way and is not kept there. How long the agent's company keeps it depends on your account there. Without an agent the text stays in the tab.
>
> **Your Prompter.** "Show questions on my Prompter too" is on until you switch it off. While it is on, the suggestions also go to your own Prompter tab. In a solo show they pass through our server and then the Prompter's server; in a show with a guest your agent sends them to the Prompter's server itself. Neither server keeps them. Only the suggestion goes, not your plan or what was heard. A suggestion can repeat words from either.
>
> **Your viewers.** Chat messages stay in the open tab. They go to your agent only if you turn AI picks on or ask your agent to read the chat.
>
> **Your tablet.** If you pair a tablet, it shows what your computer's producer screen shows. The words pass through our server on their way and are not kept there. The tablet keeps nothing after you disconnect or close its tab.
>
> **When you close the tab.** The plan, the text, the chat and the report are gone. Only a report you copied or saved yourself stays, on your own computer.

## What is stored

| Where | What | How long |
| --- | --- | --- |
| Your browser | The speech model, about 81 MB. It holds no words of yours. | Until you clear this site's data |
| Our server | A note per connection to your agent: when it began, when it ends, whether you ended it, and the agent's name and version. It is filed under a scrambled code. | Up to 8 hours and a minute |
| Our server, only if you pair a tablet | A note per pairing: when it began, when it ends, and a scrambled key for each of the two screens. No code and no words. | Gone when you disconnect. If the internet is away at that moment, it goes once the connection is back, if that is within about five minutes and the tab is still open. Otherwise 10 minutes for an unused code, 8 hours for a paired tablet |
| Our server's memory | Your internet address with a count of recent requests, so nobody can flood the site. It is never saved to storage. | Until that copy of the server stops. Cloudflare decides when, so there is no fixed time |
| Your Prompter, if "Show questions on my Prompter too" is on | The Prompter's own short note, the same kind as ours | See the [Prompter](https://github.com/techiesreviews/prompter) |

## What is never stored

- Sound.
- What you or your guest said.
- The show plan, the questions, the suggestions and the report.
- Viewer names and chat messages.
- Your Restream sign-in. It lives in the open tab only.
- Cookies: there are none.

## The proof for each rule

| Rule | Proof |
| --- | --- |
| 1. The guest is asked first | `kit specs page` and `kit specs privacy`: with everything else ready, the producer screen stays shut until "Guest agreed" is answered. `kit specs page`: "No" uses the host's microphone only. |
| 2. A listening sign, and Stop works at once | `kit specs privacy`: Stop is on the screen, and pressing it ends the microphone and the studio tab. `kit specs speech` checks the sign itself. |
| 3. The sound stays on the computer | `kit specs speech`: the real model turns a recording into text with requests to this site only. `kit specs service`: the browser service is off until picked, and carries its warning. |
| 4. Words go to the host's own agent only, and suggestions to the host's own Prompter if that switch is on | `kit specs privacy`, switch off: words typed and said in a whole show are in no web request, and the only live connection is the relay. Switch on, in a solo show: the page passes on the suggestion's text and nothing else, and the Prompter tab gets only its token. `test/prompter-api.test.mjs`: our server sends that text on to the Prompter's fixed address. In a show with a guest the agent sends the suggestions itself, which these checks do not see. `test/relay.test.mjs`: the relay stores none of them. |
| 5. Nothing is stored on our side, and nothing is logged | `test/deploy-config.test.mjs`: no database, no file storage and no request log, on the live site and the test version. `test/relay.test.mjs`: the note holds four fields and is erased at its end. |
| 5b. A paired tablet | `test/pair.test.mjs`: the room keeps two times and two scrambled keys, passes the screen and the touches on, and is erased at its end. `kit specs tablet`: after a show and Disconnect the tablet and the server hold nothing of it. |
| 6. What the browser keeps | `kit specs privacy`: after a whole show there is no stored data, cookie or file, and a new tab knows nothing. `kit specs speech`: only the model files stay. No report file exists until "Save report" is pressed. |
| 7. Viewer chat is not stored | `kit specs restream` (made-up sign-in and chat) and `kit specs demo` (the demo chat) both end with nothing stored in the browser. |
| 8. No secret in the public repo | `test/repo-guard.test.mjs`: every file is searched for keys, tokens and private keys. |

## What this does not prove

- That the Prompter's server keeps nothing. That is checked in the [Prompter's own repo](https://github.com/techiesreviews/prompter).
- How long the agent's company or the browser's maker keeps what it receives. That is their policy and the host's account setting.
- That a guest's "yes" is enough under Dutch and EU law. Asking in writing is the careful minimum. This is not legal advice.
- A real Restream account and a real show. These checks use made-up speech, chat and sign-ins.
