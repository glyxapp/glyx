# Feedback

People send feedback on [glyx.org/feedback/](https://glyx.org/feedback/), in English or Vietnamese. The app opens that page from the tray menu (*Send feedback*) and from *Settings › About & updates › Feedback*.

## 1. The ways in

| Way | For | Where it goes |
|---|---|---|
| Quick note (the form on the page) | Everyone, above all people without a GitHub account | A Google Form, then a Google Sheet. Anonymous unless an email is given |
| Quick note with screenshots, anonymous | Anyone who wants to add a screenshot without signing in | A Cloudflare Worker at `feedback.glyx.org` (`glyx-website/workers/feedback`): pictures go to Workers KV for 180 days, the note with links to them to the same Google Form. On (`CONFIG.upload`) |
| The form with pictures (a second Google Form) | Pictures when the worker is off (`CONFIG.upload` empty) | A Google Form with a *File upload* question: Google asks people to sign in, and pictures go to the form owner's Drive. The page links to it with what was typed and the version |
| Email | Longer stories, screenshots, anything private | `feedback@glyx.org`, which Cloudflare Email Routing forwards to the maker of Glyx |
| GitHub Issues: the *Bug report* and *Idea* templates | Experienced users | `glyxapp/glyx`. The Bug template gets the version filled in when the page was opened from the app |
| GitHub Discussions | Questions, showing off widgets and skins | Shown only when `CONFIG.discussions` is `true`, once Discussions is on for the repo |
| Security report | Everyone | GitHub Security Advisories, privately (SECURITY.md) |

GitHub's new-issue chooser (`.github/ISSUE_TEMPLATE/config.yml`) also points to the page, for anyone who would rather not use GitHub.

## 2. What the app sends

`feedback.rs` opens one fixed address, `https://glyx.org/feedback/?from=app&v=<version>&lang=<en|vi>`, with `&kind=` added when the kind is known. Nothing else goes with it: no log, no config, nothing that identifies the computer. The page fills the version into the *Glyx version* field; the user can change it, pick another from the releases listed on GitHub, or clear it before sending.

## 3. Making the Google Form

This is done once, with the Google account of whoever reads the feedback.

1. Go to [forms.new](https://forms.new) and name it "Glyx feedback".
2. Add five questions, each *Short answer* or *Paragraph*, none required. Do not use multiple choice, since the values the page sends would not match an option:
   - `Kind` (Short answer)
   - `Message` (Paragraph)
   - `Contact` (Short answer)
   - `Version` (Short answer)
   - `Attachments` (Paragraph): where the worker puts the links to pictures
3. ⚙ *Settings › Responses*: turn **off** *Collect email addresses* and turn **off** *Limit to 1 response*. Either one makes Google ask people to sign in, so the form is no longer anonymous and the page cannot send to it.
4. ⋮ › *Get pre-filled link*. Answer the first four questions with exactly `KIND`, `MESSAGE`, `CONTACT` and `VERSION` (leave `Attachments` empty), click *Get link*, then *Copy link*.
5. In the `glyx-website` repo, open `feedback/index.html`, paste the link into `CONFIG.form` (at the top of the second `<script>`) and publish.
6. Test it: open glyx.org/feedback/ and send a note. It should show up under the form's *Responses* tab. *Link to Sheets* gives a spreadsheet of them.

The page reads the form's id and each question's id (`entry.…`) from the pre-filled link, so reordering or renaming the questions breaks nothing. Steps 4–5 only need doing again when a question is added or removed.

### The form with pictures

A second Google Form, "Glyx feedback with screenshots", with `Message` (Paragraph), `Screenshots` (*File upload*, *Image* only, up to 5 files of 10 MB) and `Version` (Short answer). Get its pre-filled link as in step 4, with `MESSAGE` and `VERSION`, and paste it into `CONFIG.shotsForm`. The page offers it only while there is no worker.

### The worker for anonymous pictures

How to deploy it is in `glyx-website/workers/feedback/README.md` (`wrangler deploy`, which sets up the `feedback.glyx.org` domain). KV rather than R2, since R2 needs a payment method. On the Workers Free plan every limit is a hard cap: past it requests fail, nothing is billed. The form's question ids are in the worker's `wrangler.toml` too, to be changed there as well when a question is added or removed.

## 4. Spam

The page has a hidden field (a honeypot) that only bots fill in, and it will not send again within 30 seconds. Google Forms also throttles bursts. The worker takes at most 5 notes a minute from one connection, only real pictures (told by their first bytes), and can turn on Turnstile (`TURNSTILE_SECRET` and `CONFIG.turnstile`). Changing how notes are sent never needs a change to the app, since the app only opens the page.

## 5. Handling feedback

Read the Sheet once a week. Copy anything to act on into a GitHub issue labelled `from-feedback`, and never copy the sender's email into the issue.
