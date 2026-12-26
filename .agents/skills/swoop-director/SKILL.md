---
name: swoop-director
description: Watch and edit the screen recording that is open in the Swoop editor. Use when the user asks to cut, speed up, zoom, add texts or steps, blur private information, restyle or polish a Swoop recording.
---

# Edit the open Swoop recording

1. Run `npm run agent -- guide` and follow it. It is the same guide the built-in AI panel uses.
2. Run `npm run agent -- tools` for the tools and their fields.
3. Call a tool with `npm run agent -- <tool> --file args.json`, or without fields: `npm run agent -- watch`.
4. Tools print the paths of the pictures they made. Open those files: they are how you see the video.

Edits appear in the open editor at once. Do not write `swoop_project.json` yourself while the editor is open.
