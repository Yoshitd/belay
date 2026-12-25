# Belay

A control room for Claude Code agents on the Mac. Start several agents, watch what each one is doing, and bring the good changes into your project.

Belay is a Claude artifact that you install as a Mac app. It is plain JavaScript and CSS, with no build step.

## What it does

- Runs several Claude Code agents at once, each drawn as a climbing rope with a knot for every step.
- Shows the commands an agent asks for, so you can allow or refuse them.
- Has one agent review the work of another.
- Shows the changes and lets you bring them in or undo them. This part needs git.
- Starts agents with the pstack principles if you have the pstack plugin for Claude Code. You can turn this off in settings.
- Opens from any app with Option+Shift+B.

## Install

You need a Mac with the Claude desktop app. You also need Claude Code. Git is optional, but without it agents work directly in your folder and Belay cannot show or undo their changes.

1. Download this repo with **Code > Download ZIP**.
2. In the Claude desktop app, attach the zip and ask:

   > Create an artifact from the files in this zip, exactly as they are, titled Belay. Declare the capabilities desktop and sample.

3. Open the artifact and click **Install App**.

## Before you install

- Belay asks for full access, because it starts Claude Code and git on your Mac.
- Agents use your own Claude plan.

## Look at it in a browser

In this folder, run:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. You see a preview with sample data. The Mac features work only in the installed app.

## Credits

- Fonts: Oswald, Onest and IBM Plex Mono, under the SIL Open Font License. See `ds/fonts/LICENSES.txt`.
- Look: the [Cutaway design system](https://github.com/Yoshitd/cutaway-design-system).
- Matterhorn picture: made from a public-domain photo of about 1900, Library of Congress, LCCN 2001703299.

## Licence

MIT. See `LICENSE`. The fonts keep their own licence. See `ds/fonts/LICENSES.txt`.
