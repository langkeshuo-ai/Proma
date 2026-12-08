# Main-Area Chat Closure Implementation Plan

> **For agentic workers:** Use `superpowers:executing-plans` to implement this plan task by task. Use test-first steps for every behavior change. Keep each task independently verifiable.

**Goal:** Make the primary Proma area Agent-only while preserving side-chat Q&A, stored Chat conversations, and Chat IPC.

**Architecture:** Remove Chat from the primary switcher model and guard all remaining primary-area activation paths. Keep legacy conversation data, Chat storage and IPC unchanged; a stale Chat activation returns to the preferred Agent tab, then another Agent tab, or the existing Agent landing state. Remove message-derived log content and unused `.mode-btn-selected` CSS. Measure the Agent list before deciding whether virtualization is justified.

**Tech Stack:** Electron, React, TypeScript, Jotai, Bun, existing `@tanstack/react-virtual` dependency.

**Spec:** `.context/proma-experience-audit-20261206.md`

## Global Constraints

- Do not read, migrate, delete, or upload real conversations.
- Preserve all old Chat conversation records, storage, and IPC.
- Preserve side-chat Chat/Agent switching and per-side-chat history.
- Do not run `reset`, `clean`, or `restore`; do not push.
- Do not delete old artifacts whose ownership or contents are uncertain.
- Do not add or upgrade dependencies; reuse the existing virtual-list dependency only if measurement supports it.
- Write tests first, observe the expected failure, then implement; verify a deliberate regression turns the same assertion red.
- Report full-suite failures by name and exit code; partial green is not a full pass.
- Commit only if the candidate's baseline and this task's exact changes can be safely distinguished.

## Review Focus

- A persisted Chat tab is active at startup: the primary area must show an Agent view or the existing Agent landing state, without changing conversation data. Test the legacy-tab fallback.
- An old Chat tab is clicked after an Agent tab exists: the Agent tab must stay or become active. Test the preferred-Agent and alternate-Agent fallback.
- Voice dictation targets a stale Chat tab: it must not create or change a Chat draft; route to an available Agent target or report delivery as unsuccessful. Test both outcomes.
- A side-chat switches to Chat while the primary area remains Agent: its local mode and independent history must remain unchanged. Keep and run `side-chat.test.ts`.
- A short message or generated title contains the original message: no Chat or Agent title log may expose that text. Capture actual production-path output in tests.

---

### Task 1: Make the switcher model Agent-only

**Files:**
- Modify: `apps/electron/src/renderer/lib/tab-switcher-model.ts`
- Create: `apps/electron/src/renderer/lib/tab-switcher-model.test.ts`
- Modify: `apps/electron/src/renderer/components/tabs/TabSwitcher.tsx`

**Interfaces:**
- Keep `buildTabSwitcherModel(input: BuildTabSwitcherModelInput): SwitcherModel` as the one production model builder.
- Its returned candidates and sections contain Agent sessions only. Keep collaboration grouping, status, workspace labels, and MRU ordering for Agent candidates.

- [ ] **Step 1: Add a failing model test.** In `tab-switcher-model.test.ts`, provide one active Chat conversation, one archived Chat conversation, and two Agent sessions with MRU order. Assert that no returned candidate or section contains a Chat item, and that Agent MRU/collaboration ordering remains correct.
- [ ] **Step 2: Run the test and confirm RED.** From `apps/electron`, run `bun test src/renderer/lib/tab-switcher-model.test.ts`. It must fail because the current model includes the active Chat conversation.
- [ ] **Step 3: Make the pure model Agent-only.** Remove Chat-only fields and the Chat candidate union from `BuildTabSwitcherModelInput` / `SwitcherModel`; retain the existing Agent candidate behavior and ordering.
- [ ] **Step 4: Replace the inline duplicate in `TabSwitcher.tsx`.** Call `buildTabSwitcherModel` with the Agent inputs, remove the duplicated inline builder, and remove the Chat candidate activation branch. Keep keyboard navigation and MRU behavior for Agent sessions.
- [ ] **Step 5: Re-run the model and switcher tests.** Run `bun test src/renderer/lib/tab-switcher-model.test.ts src/renderer/components/tabs/TabSwitcher.test.tsx` if the component test exists; otherwise run the model test and the app-shell focused test in Task 2. The model test must pass and the rendered switcher must not offer Chat.

### Task 2: Close every primary-area Chat route

**Files:**
- Create: `apps/electron/src/renderer/lib/main-area-navigation.ts`
- Create: `apps/electron/src/renderer/lib/main-area-navigation.test.ts`
- Modify: `apps/electron/src/renderer/components/app-shell/standalone-chat-entry.test.tsx`
- Modify: `apps/electron/src/renderer/components/app-shell/LeftSidebar.tsx`
- Modify: `apps/electron/src/renderer/components/app-shell/SearchDialog.tsx`
- Modify: `apps/electron/src/renderer/components/tabs/TabBar.tsx`
- Modify: `apps/electron/src/renderer/components/tabs/TabContent.tsx`
- Modify: `apps/electron/src/renderer/hooks/useOpenSession.ts`
- Modify: `apps/electron/src/renderer/hooks/useSyncActiveTabSideEffects.ts`
- Modify: `apps/electron/src/renderer/components/shortcuts/GlobalShortcuts.tsx`

**Interfaces:**
- Add `getAgentFallbackTab(tabs: readonly TabItem[], preferredSessionId: string | null): TabItem | null` in `main-area-navigation.ts`. It returns the Agent tab matching `preferredSessionId`; otherwise it returns the first Agent tab; otherwise it returns `null`. It never returns a Chat or preview tab.
- When a primary-area caller requests a Chat tab, keep any available Agent selection; if no Agent tab exists, set Agent mode and clear the current Chat selection so the existing Agent landing state renders. Do not create or mutate a Chat tab, and do not call the `onOpened` callback for a rejected Chat open.
- Keep Chat records and the persisted tab metadata format unchanged. Keep `main.tsx`'s existing Agent-only startup recovery behavior.

- [ ] **Step 1: Add fallback policy tests.** In `main-area-navigation.test.ts`, assert: the preferred Agent tab wins; when it is absent another Agent tab wins; Chat and preview tabs are skipped; an empty/Chat-only list returns `null`.
- [ ] **Step 2: Run the policy test and confirm RED.** From `apps/electron`, run `bun test src/renderer/lib/main-area-navigation.test.ts`. It must fail because the function does not exist.
- [ ] **Step 3: Add the minimal fallback selector.** Implement the exact `getAgentFallbackTab` contract above and make the policy tests pass.
- [ ] **Step 4: Add failing primary-entry regressions.** Extend `standalone-chat-entry.test.tsx` so its render helper can initialize `appModeAtom` as `chat`. Assert that the primary sidebar renders neither active Chat history nor archives in that state. Add a focused open-session regression that requests a legacy Chat tab while an Agent tab exists and asserts the active tab, `appModeAtom`, `currentAgentSessionIdAtom`, and `currentConversationIdAtom` resolve to the Agent; assert `onOpened` is not called. Add the no-Agent case and assert Agent mode, no current conversation, and the existing landing state.
- [ ] **Step 5: Run the new regressions and confirm RED.** Run the app-shell and open-session tests by exact file path. They must fail on current Chat activation/history behavior, not on test setup or missing DOM APIs.
- [ ] **Step 6: Guard the primary entry points.** Use the fallback policy in `useOpenSession` and `useSyncActiveTabSideEffects`; prevent `TabBar` from activating a legacy Chat tab; remove Chat choices and Chat history/archive branches from `LeftSidebar`; remove Chat search results/open handling from the primary `SearchDialog`; make `TabContent` use the Agent fallback rather than render a primary-area `ChatView` for a stale Chat tab.
- [ ] **Step 7: Guard voice-dictation fallback.** In `GlobalShortcuts.tsx`, when the active target is Chat, resolve an Agent fallback before changing drafts or selection. If no Agent target exists, do not write a Chat draft and acknowledge delivery as unsuccessful. Add a regression test that exercises the production listener for both an available Agent fallback and the no-Agent case.
- [ ] **Step 8: Run primary-area and side-chat regressions.** From the candidate root, run `bun test apps/electron/src/renderer/lib/main-area-navigation.test.ts apps/electron/src/renderer/components/app-shell/standalone-chat-entry.test.tsx apps/electron/src/renderer/lib/side-chat.test.ts` plus the new open-session and voice-dictation test files. All must pass; side-chat behavior and its per-chat state must remain unchanged.
- [ ] **Step 9: Run mutation checks.** Temporarily restore one Chat activation path at a time (switcher candidate, `useOpenSession`, and voice fallback), run its exact regression, and confirm it fails for the expected assertion. Restore the fix immediately and re-run the affected tests green. Do not leave a mutation in the worktree.

### Task 3: Stop message-derived logging

**Files:**
- Modify: `apps/electron/src/renderer/components/chat/ChatView.tsx`
- Modify: `apps/electron/src/main/lib/chat-service.ts`
- Modify: `apps/electron/src/main/lib/agent-orchestrator.ts`
- Modify: `apps/electron/src/main/lib/agent-orchestrator-replay.test.ts`
- Create: `apps/electron/src/main/lib/chat-service.test.ts`
- Create or extend: `apps/electron/src/renderer/components/chat/ChatView.log-privacy.test.tsx`

**Interfaces:**
- Preserve title generation, fallback-title content, network requests, and persisted titles.
- Logs may retain non-sensitive identifiers and status metadata, but must not include message bodies, `userMessage.slice(...)`, fallback titles derived from messages, or generated titles that can reproduce user text.

- [ ] **Step 1: Add actual-output tests before changing log calls.** In the existing Agent orchestrator replay harness, call the production `generateTitle` path with a unique sentinel message and capture `console` output. In `chat-service.test.ts`, call the production short-message fallback path with a unique sentinel and capture actual output. In the `ChatView` test, exercise the production send path with a unique sentinel and capture actual output. Assert that no captured log contains the sentinel or a title copied from it.
- [ ] **Step 2: Run each test and confirm RED.** Run the three targeted tests individually from `apps/electron`. Each must fail because the current production path logs the message fragment or message-derived title.
- [ ] **Step 3: Remove content-bearing log fields.** Remove the message slice and any short/fallback/generated title logging in `chat-service.ts` and `agent-orchestrator.ts`; remove the message-content log in `ChatView.tsx`. Keep safe status logs without message-derived text.
- [ ] **Step 4: Re-run the three actual-output tests.** They must pass with the sentinel absent while title-generation return values and callbacks remain unchanged.
- [ ] **Step 5: Run mutation checks.** Temporarily restore each content-bearing log statement and confirm its corresponding output test fails; restore the safe logging and re-run the tests green.
- [ ] **Step 6: Search the three production files for message-derived console arguments.** Review every remaining `console.*` statement in these files; no message value, fallback title, or generated title may reach a log.

### Task 4: Remove confirmed ghost CSS

**Files:**
- Modify: `apps/electron/src/renderer/styles/globals.css`

- [ ] **Step 1: Confirm the selector has no production consumer.** Search production TS/TSX for `.mode-btn-selected` and `mode-btn-selected`; record the exact command and zero-match output before editing.
- [ ] **Step 2: Remove the seven unused `.mode-btn-selected` theme selector groups.** Do not remove unrelated button styles.
- [ ] **Step 3: Confirm the selector remains unused.** Repeat the production-source search and inspect the CSS diff. Run the app-shell focused test from Task 2.

### Task 5: Measure performance and review old artifacts

**Files:**
- Create: `.context/proma-sidebar-performance-20261206.md` (measurement record; synthetic data only)
- No production list code changes unless measurements meet the threshold below.

- [ ] **Step 1: Build a synthetic Agent-list fixture.** Use 100, 1,000, and 5,000 synthetic Agent session records only. Do not read real session data. Record the fixture, repeat count, environment, and exact command so another engineer can reproduce it.
- [ ] **Step 2: Measure the current renderer.** For each size, record rendered row/DOM counts, first render or first visible paint time, and time to reveal/locate a selected row. Include at least five runs and report median and range.
- [ ] **Step 3: Apply the decision gate.** If row counts and timings do not show a repeatable user-visible degradation as list size grows, make no virtualization change. If they do, write the evidence and propose reuse of the already-declared `@tanstack/react-virtual`; do not implement virtualization without a new approved scope.
- [ ] **Step 4: Review artifact paths without reading user data.** Record `.suite-home-gAuezQ`, `.qa-driver`, and `officeParserTemp` as ownership-unconfirmed. Do not open `.xlsx` content and do not delete, move, or ignore these paths without confirmed ownership.

### Task 6: Validate, inspect scope, and commit only if safe

**Files:**
- Update: `.context/proma-experience-audit-20261206.md` with actual implementation and validation outcomes.
- Update: `.context/proma-acceptance-20261206.md` only if it is the appropriate running acceptance record; preserve earlier results and append new dated evidence.
- No other docs or artifacts unless the measured results require them.

- [ ] **Step 1: Run focused tests.** Run the new main-area, switcher-model, voice-dictation, log-privacy, and existing side-chat tests. Save exact output and exit codes.
- [ ] **Step 2: Run the full suite.** From the candidate root, run `bun run test`; save the full output and exit code. Full-suite pass requires 0 failures and 0 errors. If failures remain, name them and mark full-suite acceptance as not passed.
- [ ] **Step 3: Run workspace typechecks.** Run `bun run --filter='*' typecheck`; all six workspaces must exit 0.
- [ ] **Step 4: Run all five Electron builds.** Run `bun run --filter='@proma/electron' build:main && bun run --filter='@proma/electron' build:agent-runtime && bun run --filter='@proma/electron' build:terminal-runtime && bun run --filter='@proma/electron' build:preload && bun run --filter='@proma/electron' build:renderer`; record each result and any renderer chunk warning.
- [ ] **Step 5: Run isolated runtime checks.** Use only the isolated Electron instance and synthetic state. Verify Agent landing, legacy Chat tab fallback, Ctrl+Tab, no Chat history/search entry, voice fallback, and side-chat Chat Q&A. Do not open the user's formal Proma or real conversations.
- [ ] **Step 6: Run the development gate self-check.** Run `python -I ~/.atomcode/hooks/dev_gate_selfcheck.py`; require `DEV_GATE_SELFCHECK_PASS` and exit 0.
- [ ] **Step 7: Review the entire Git state before staging.** Compare tracked, staged, and untracked files with the initial snapshot. Do not run destructive Git commands. Because the candidate was reported with no HEAD and a mixed baseline, stop before commit if the task's exact changes cannot be isolated from the existing index and worktree.
- [ ] **Step 8: Commit only a verified, isolated increment.** If and only if the Git baseline is now valid and the exact task diff is safely separable, stage only these task files and create a local commit. Do not push. Otherwise report that no commit was made and preserve all files as-is.

## Success Criteria

1. The primary area cannot activate or display independent Chat through the switcher, tab bar, session opener, sidebar, search, stale-tab synchronization, or voice-dictation fallback.
2. Old Chat records and IPC remain unchanged; side-chat Chat Q&A, local mode switching, and per-side-chat history still pass.
3. Chat and Agent production-path log tests show no message body or message-derived title.
4. The inline `TabSwitcher` builder is removed in favor of the tested pure builder; confirmed unused `.mode-btn-selected` CSS is removed.
5. Performance measurements use only synthetic data and do not trigger an unapproved virtualization rewrite.
6. Full tests, six-workspace typecheck, five Electron builds, runtime checks, and the development self-check are each reported with fresh output and exit code; any failure remains explicit.
7. Uncertain old artifacts are preserved. No destructive cleanup or push occurs.
8. A local commit occurs only if this task's exact diff can be isolated safely; otherwise no commit is attempted.

## Validation Criteria

- Main-area regressions: `bun test apps/electron/src/renderer/lib/main-area-navigation.test.ts apps/electron/src/renderer/lib/tab-switcher-model.test.ts apps/electron/src/renderer/components/app-shell/standalone-chat-entry.test.tsx apps/electron/src/renderer/lib/side-chat.test.ts` plus the new open-session and voice-dictation test paths. Expected: all targeted tests pass after implementation, with the specified mutations turning their owning assertions red.
- Log privacy: run the orchestrator replay, chat-service title, and ChatView send-path tests. Expected: captured production log output does not contain the unique sentinel or its message-derived title; each restored-log mutation fails its test.
- CSS: production TS/TSX search for `mode-btn-selected` returns zero matches before and after removal; `globals.css` contains no `.mode-btn-selected` selector after removal.
- Full suite: `bun run test`; expected for a full pass: 0 failures, 0 errors, exit 0. Any nonzero result is reported as a failed full-suite validation with the actual summary.
- Typecheck: `bun run --filter='*' typecheck`; expected: six workspaces exit 0.
- Builds: the five commands in Task 6 Step 4; expected: every build exits 0.
- Development self-check: `python -I ~/.atomcode/hooks/dev_gate_selfcheck.py`; expected output includes `DEV_GATE_SELFCHECK_PASS`, exit 0.
- Runtime: isolated Electron only; synthetic state only; no real Chat record access.
- Git: inspect the initial and final status plus full staged/unstaged diffs. Never commit a mixed or unidentifiable baseline, and never push.
