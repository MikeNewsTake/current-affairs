# YOs Current Affairs

A free, read-only news app. Readers pick their categories (Daily Flash, National, International, Sports, Business & Finance, Entertainment & Celebrity) and scroll the latest headlines. Tapping a story opens the full article on the publisher's own website.

Every 30 minutes, GitHub collects new headlines from publishers' official RSS feeds. GitHub Pages hosts the app for free. Nobody has to post news by hand.

## What's in this folder

| File | What it does |
| --- | --- |
| `index.html` | The app itself |
| `feeds.json` | The list of news sources for each category. Edit this to add or remove sources |
| `scripts/fetch-news.js` | Collects headlines from the feeds and saves them to `news.json` |
| `.github/workflows/update-news.yml` | Runs the collector every 30 minutes |
| `news.json` | The latest headlines. It is filled in automatically |
| `privacy.html` | A short privacy page |
| `manifest.webmanifest`, `sw.js`, `icons/` | Let people add the app to their home screen |

## Set it up (about 15 minutes, on a computer)

1. **Create a free GitHub account** at github.com.
2. **Create a repository.** Click **+ → New repository**. Name it, for example `current-affairs`, and choose **Public**. Then click **Create repository**.
3. **Upload the files.** On the new repository page, click **uploading an existing file**. Drag in everything from this folder, then click **Commit changes**.
   - The `.github` folder is hidden on most computers, so it often gets left out. If it's missing after the upload, click **Add file → Create new file** and type the name `.github/workflows/update-news.yml`. Paste in the contents of that file from this folder, then click **Commit changes**.
4. **Allow the updater to save headlines.** Go to **Settings → Actions → General → Workflow permissions**, choose **Read and write permissions**, and click **Save**.
5. **Turn on the website.** Go to **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, then branch **main** and folder **/ (root)**. Click **Save**.
6. **Fetch the first headlines.** Open the **Actions** tab, click **Update news → Run workflow**, and wait about a minute.
7. **Open your app** at `https://YOUR-USERNAME.github.io/current-affairs/`. It can take a few minutes to appear the first time.
8. **Share the link** in your WhatsApp group.

## Add it to the phone's home screen

- **Android (Chrome):** open the link, tap **⋮**, then tap **Add to Home screen**.
- **iPhone (Safari):** open the link, tap **Share**, then tap **Add to Home Screen**.

## Change the name or contact email

- In `index.html`, edit the two lines near the bottom marked `Settings you can change`. The contact email is optional and hidden by default. If you add one, use a separate email made for the app, because anything in these files is public.
- In `manifest.webmanifest`, edit `name` and `short_name`.

## Check which sources are working

Open **Actions → Update news → the latest run → Collect headlines**. Each feed is listed as `ok` with how many headlines it gave, or as `FAIL`. Feeds that fail are skipped automatically. To replace one, edit `feeds.json`.

When you add a source:
- Use only the publisher's **official RSS feed**. These are usually listed on a page called "RSS" at the bottom of the news site.
- Read the publisher's terms, and use only feeds that allow showing headlines with a link back to them.

## Staying on the right side of copyright

- The app shows only the headline, the publisher's own short summary, the source name and a link. It never copies full articles, photos or videos.
- Every story names its source and links to the original.
- The app is free, with no ads. Many publishers allow their RSS feeds to be used for non-commercial purposes like this, but terms vary, so check each one.
- If a publisher asks you to remove their headlines, delete their feeds from `feeds.json`.

This is general guidance, not legal advice.

## Good to know

- GitHub can run scheduled updates a few minutes late when it's busy.
- GitHub pauses scheduled workflows in repositories that have had no activity for 60 days. The updater's own commits normally keep the repository active. If the **Actions** tab ever shows that the workflow is disabled, click **Enable workflow**.
- Stories older than 48 hours are dropped, and each category keeps its newest 40 headlines.
