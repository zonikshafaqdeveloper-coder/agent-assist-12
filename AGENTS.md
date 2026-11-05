<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->
- Gemini fallback keys live in public.ai_keys (api_key column not selectable by clients); server reads them via geminiKeyPool(userId) and tries each in order — so users can add unlimited free keys without exposing them.
- Extension clicks/typing/key presses go through chrome.debugger (trusted CDP input), with content.js only locating elements — synthetic DOM events are ignored by React chat/social sites.
- Browser-step approvals store the pending action in task_steps.logs (PENDING_PREFIX) and resolveApproval executes it then resumes the vision loop — approving must actually perform the final click.
- Site flows that must be reliable (ai_chat, instagram_post/instagram_share) are composite extension actions run inside background.js, not step-by-step AI clicks — fewer AI round-trips means faster and fewer misclicks; the final publish action is always approval-gated.
- Autopilot (agent_settings.autopilot_mode, default ON) auto-runs a fresh plan client-side in TaskTimeline after planning — the browser tab must stay open for steps to keep executing; approval gates and the kill switch still pause/stop everything, and Auto-approve is a separate setting.
