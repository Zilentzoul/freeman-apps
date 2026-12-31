# Changelog

## Engine Room 2.4.3 and LetxCode Apps 2.0.3 - 2026-12-31
- New icons: the same two arrows, rendered in 3D, on the phone, the computer and at the opening. The desktop app keeps its icon until its next installer.

## Engine Room 2.4.2 and LetxCode Apps 2.0.2 - 2026-12-31
- What you have typed in a small window (a plan, an address to check) is kept if you press Escape by accident. A second Escape, or Cancel, leaves.
- **LetxCode Apps:** the words at the top of the page stay on one line on a phone.

## Engine Room 2.4.1 and LetxCode Apps 2.0.1 - 2026-12-31
- **The sign-in page fits the phone’s screen** when the app is opened. The page put the cursor in a box by itself, and the phone enlarged everything.
- The keyboard comes when a box is tapped on an iPhone or iPad, also in the app opened from the Home Screen. It could stay away, on the sign-in page above all.

## Engine Room 2.4.0 and database 1.4.0 - 2026-12-30
- **Maintenance.** Tick whole apps or single addresses and press one button. Every address is looked at from outside, on both hosts, the way a visitor's phone does: does it open, is it the right page, do both hosts have the same version, are its files and links there, is a secret key showing, is it protected, can it be installed. Databases are asked as a stranger would ask: awake, sign-up closed, private records refused.
- **The report comes by email as a PDF**, and stays in the Engine Room. It starts with what needs you, says what is new since the last check and what was put right, and ends with what a check like this can't see.
- **By itself, if you like:** every day, once a week or on the first of the month, at your hour. It can stay quiet when all is fine.
- Add, edit or delete an address. Forty are there to begin with.
- For whoever works on it: the checking is done by `apps-script/Care.gs`, beside `Enquiries.gs` in the owner's own Google account, with a one-time code from the database. It signs in nowhere and changes nothing. `node tests/care.test.mjs` tests the rules and the script; `node tests/care-page.mjs` the page.

## Engine Room 2.3.0 - 2026-12-30
- **An opening.** The LetxCode Apps page and the Engine Room each open with their own mark, which then goes to its place in the bar. It comes when the page is opened, not on a reload or from a link; a tap or a key skips it; it stays still for anyone who asked for less movement. No database change.

## Engine Room 2.2.0 and database 1.3.0 - 2026-12-28
- **Storage.** A bar for the database, the files, Google Drive and the Google Sheets: how full each is, and what to do when one is nearly full. Under it, every other app's database and files, as they were last night.
- **Every limit follows your Supabase plan.** Choose the plan once, and all the limits move with it; a bigger computer is noticed by itself.
- A small script in the owner's Google account reads Drive and the Sheets once a night. The launcher, the LetxCode site and the apps never wait for it, and have not changed.

## Engine Room 2.1.0 - 2026-12-26
- **A small hand-drawn key by the sign-in.** Its lines move for four seconds, then rest. It is not fetched on a slow line or with data saving, and stays still for anyone who asked their device for less motion. The launcher and the LetxCode Apps page have not changed. No database change.

## [2.0.0] and Engine Room 2.0.0 - 2026-12-23
A new design for the Windows launcher, the LetxCode Apps page and the Engine Room. Everything is where it was, and works as it did. No database change.
- **A row of doors.** Each app is a panel in its own colour, with its real icon and its name large. On the LetxCode Apps page the whole panel opens the app.
- **Light or dark, like your device.** It was always dark before.
- **The apps come first** on the LetxCode Apps page. The Windows download and the QR code moved under them.
- **The Engine Room** is one ruled page for each section. Buttons say what they do in words, and one button a page is filled in.
- Text comes in six sizes, all of it easier to read, and the pages load one font file less.
- **Fixed:** the first time the launcher is opened on a computer, an app could be offered as an update when nobody had opened an older one there. It says **Open** now.

For whoever works on the code: the design and its reasons are in `DESIGN.md`, and `tests/design.test.mjs` keeps to it.

## Engine Room 1.4.0 and database 1.2.0 - 2026-12-22
- **Sign in with a username or your email.** Choose the username on the new **Account** page. A wrong password and an unknown username get the same answer, and ten wrong tries pause that connection for 15 minutes.
- **Forgot your password?** on the sign-in page emails a link to choose a new one. It works once, for one hour, and opens only that form.
- **Change your password** on the Account page; the current one is asked for first. Every other device is signed out at once: a sign-in ended elsewhere used to keep working for up to an hour.
- Activity shows username and password changes under **Sign-in**, never what they are.

## [1.8.0] - 2026-12-22
- **QR codes, from this computer to a phone.** Each app's menu has **Get it on a phone**, and **On a phone** at the bottom opens them all: point a phone's camera at the code and tap the link.
- The LetxCode Apps page shows a code on computers, in the steps for a phone, and under each app, with **Save picture** (large, with the app's name, ready to print) and **Copy link**. A phone can show a code too, for someone beside you. The codes are made on the device and work without a connection.

## Engine Room 1.3.0 - 2026-12-22
- A **QR code** for each app shown in the launcher, to save as a picture for a poster or to send to a school.

## Engine Room 1.2.1 - 2026-12-22
- An app whose Updates were set to a private GitHub project, or one with no releases, showed "Couldn't reach GitHub (404)" and stayed at an old version, as Sankofa Schools did. Saving now checks this first: it follows the version file on the app's own site when there is one, and otherwise says what to choose.

## [1.7.0] - 2026-12-22
- **LetxCode Apps on phones, tablets, Mac and Linux.** The LetxCode Apps page is now the launcher for everything that is not Windows: every app with **Open**, and **Add to phone** with the right steps for the device in hand. The page can be kept as an app itself, and opens without a connection.
- **Ratings and reviews.** Anyone can give an app 1 to 5 stars and a few words. Stars count at once; LetxCode reads each review before it shows. In the Windows launcher, cards show the stars, and the menu has **Rate**.

## Engine Room 1.1.3 - 2026-12-22
- The Engine Room has its own icon: the LetxCode mark in amber on charcoal, like VoxPulse's Engine Room and TimeMaster's Control Room. It shows in the browser tab and when the Engine Room is added to a phone's home screen or a desktop. The LetxCode Apps page has its icon in every size too.

## Engine Room 1.2.0 and database 1.1.2 - 2026-12-22
- **Stars only**, in Reviews: ratings with no words, one line for each connection, with one button to stop counting them. Before, many one-star ratings from one place could pull an app's score down and the Engine Room showed none of them.

## [1.6.0] - 2026-12-22
- **New apps now appear by themselves.** The launcher reads the same list LetxCode keeps in its Engine Room, so an app added there is in every launcher the next time it opens or **Refresh** is pressed. Until now it read a fixed list, and only TimeMaster and VoxPulse ever showed.
- Apps get their own icon in the Start menu, on the taskbar and on the desktop, made from the picture on their website (PNG, JPEG or WebP).
- An app that moves to a new address opens there from the Start menu too, and two apps with the same name each keep their own shortcut.
- An installed app that LetxCode stops offering keeps its card, so you can still open it and uninstall it.
- Without a connection you see the list saved last time. **Our order** in Sort shows the apps as LetxCode arranged them.

## Engine Room 1.1.2 and database 1.1.1 - 2026-12-22
- System check shows the last keep-awake visit from the database itself. It asked GitHub before, which answers only about 60 questions an hour, so it could say "GitHub could not be asked just now".

## Engine Room 1.1.1 - 2026-12-22
- When you add an app with a very long title, its card uses just the name before the colon.

## Engine Room 1.1.0 - 2026-12-22 (the launcher stays at 1.5.1)
- **Add an app** is now: choose one of your GitHub projects, look at the card, press one button. The address, name, icon, short line, description, kind, colour and version are found for you, and everything else is under More details. Any icon the app has is found, down to its favicon, and checked to be a real picture.
- A banner drops from the top when a new version of the Engine Room is ready, with **What's new**, **Later** and **Refresh**. A Refresh button is always in the top bar. Neither loses what you are typing without asking.
- The database makes a copy of everything every Sunday by itself, with no keys to set up, and **Save a copy to this computer** is one button in System check. The GitHub copy job, which needed two secrets, is gone. Database 1.1.0.

## [1.5.1] - 2026-12-22
- A calmer window. Labels and buttons are written in ordinary letters in the apps' own typeface; before, nearly every one was in small spaced-out capitals.
- Each card says a thing once: its version at the top, **Update ready** when there is a newer one, and the new version on the button. The coloured line on the card's edge is gone, as the app's icon already carries its colour.
- A look audit (`scripts/look-audit.mjs`) now fails a release that brings these back, for the launcher, the LetxCode Apps page and the Engine Room.

## [1.5.0] - 2026-12-21
- **Update** for installed apps. When an installed app has a new version, its card's main button says **Update to 2.11.1** (in gold) instead of Open. Pressing it closes the app's window, clears the old copies of its pages and files that WebView2 keeps, and opens it again at the new version. You stay signed in: sign-ins, cookies and what the app keeps for you are never touched. **What's new** offers the same Update, and **Open TimeMaster without updating** stays in the card's … menu. An app's offline copies and any web notifications it had switched on are part of what is cleared, so an app that offers those may ask once again.
- Reading **What's new** of an installed app no longer counts as having it: the Update button stays until the app is updated or opened.
- Update and Uninstall keep to the app they are pressed on: an odd app id is refused, an app whose name starts the same way as another's ("time" and "time-master") never touches the other, and only real folders are cleared, never a link placed in the data folder (check `belongs_keeps_to_its_own_app`). Update waits until the app's window has really closed before opening it again.
- A new check (`update_clears_only_old_copies`) proves Update clears only the cache folders (Cache, Code Cache, GPU caches, Service Worker) and never Local Storage, IndexedDB, Network, cookies or saved logins.

## [1.4.0] - 2026-12-20
- A new look: a dark window with every app on a card, in the style of a modern app suite. Each card shows the app's live version, a **Website** link, **By LetxCode**, whether it is installed, the day it was last updated and one **Open** or **Install** button, with **Uninstall** and a **…** menu beside it (try without installing, open the website in your browser, what's new).
- **New version x → y** on a card when an app has changed since you last looked, with **What's new** listing the changes from the app itself. Opening the app or reading the changes clears it.
- **Search**, **Sort** (A–Z, Z–A, new versions first) and **Cards or List**, remembered on this computer. Installed apps come first, then **Not installed**.
- An update to LetxCode Apps itself is a slim strip above the apps (**What's new**, **Update and restart**, and a button to hide it until the next version). The footer says when the apps were last checked.
- Safer reading of each app's version: only from secure (https) addresses, never following a redirect to an insecure one, at most 64 KB, and shown as plain text without hidden direction marks.

## [1.3.1] - 2026-12-20
- A quieter update. When a new LetxCode Apps is out, one small **Update to 1.3.1** button sits beside **Check for new apps**, instead of a yellow band across the window that repeated the whole list of changes. **What's new** beside it shows the changes when you want them, with the same button to update. While it downloads the button says **Downloading…**; only a problem gets its own line.
- Pressing **Update** a second time, from **What's new**, while the first download runs no longer starts a second download.
- Safer updates: LetxCode Apps now checks the parsed download address, so only a file from its own GitHub releases can install, and it keeps the version number out of the file name unless it is a plain version.
- The apps themselves never need updating here: each one opens its live website, so TimeMaster and VoxPulse are always the newest version.

## [1.3.0] - 2026-12-19
- Apps open every time. In 1.2.0 the Open button could leave LetxCode Apps busy ("Working…") and sometimes no window came at all; now the app's window opens at once.
- Closing an app now closes it properly. Before, an app opened from the Start menu or the desktop icon left LetxCode Apps running out of sight, holding about 280 MB of memory until you signed out or restarted, and each opening carried a hidden second copy of the browser engine (about 530 MB instead of 280 MB).
- Clicking an app's icon twice while it opens gives one window, not two.
- A new check builds LetxCode Apps on Windows before every release and opens, reopens and closes an app to prove all of this.

## [1.2.0] - 2026-12-12
- The name is spelled LetxCode, as it should be: LetxCode Apps. After the update, your apps, sign-ins and desktop icons stay as they were; the Start menu entries move to a LetxCode Apps folder, and the LextCode Apps program removes itself. Computers still on Freeman Apps move straight to LetxCode Apps. The website button opens letxcode.netlify.app.

## [1.1.0] - 2026-12-12
- Freeman Apps is now LextCode Apps. After the update, your apps, sign-ins and desktop icons stay as they were; the Start menu entries move to a LextCode Apps folder, and the old Freeman Apps program removes itself. A new button, Ask LextCode to build something, opens the LextCode website.

## [1.0.1] - 2026-12-12
- App pictures show again. Freeman Apps now carries its own copy of each app's picture and Start menu icon, and uses the website's copy or its Cloudflare copy when it has none.

## [1.0.0] - 2026-12-12
- First release. Install TimeMaster and VoxPulse in one click, each in its own window with a Start menu entry and, if you want one, a desktop icon. Uninstall any app, or all of them, from the same window. Freeman Apps tells you when a newer version of itself is ready.
