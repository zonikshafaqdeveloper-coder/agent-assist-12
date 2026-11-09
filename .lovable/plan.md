# Fix AutoPilot task completion and stalls

## What the repair covers
- Make each new command start its own Autopilot run, and continue from fresh step status after approvals or retries.
- Prevent overlapping timeline runs and browser commands from fighting over the same Chrome tab/debugger.
- Ensure failed or interrupted work is reported as failed/stopped rather than left showing “running” or “completed” prematurely.
- Keep publish approval gates intact, and only mark a publish verified after a successful page check.
- Repair Gemini text fallback so retired/unavailable model names do not block the agent when the user's key has usable models.
- Repackage the Chrome add-on and run focused checks plus the app build; verify the app flow where the available preview permits.

## Technical approach
- Fix stale React closures/task reuse in `TaskTimeline`; fetch current task steps before choosing the next step, and serialize one active run per timeline.
- Persist errors and respect pause/stop in the task/step state transitions; avoid marking unfinished steps complete.
- Process extension commands sequentially and make debugger attachment ownership robust, while preserving STOP and approval behavior.
- Discover Gemini models available to each saved key before text generation, and select only models that support `generateContent`; continue across valid candidates without logging keys.
- Update the extension package and the project roadmap after implementation.

## Not included
- No automatic publication without approval, no new integrations, and no promise that third-party sites remain unchanged. Real social-account posting cannot be verified without the user's logged-in Chrome session.
