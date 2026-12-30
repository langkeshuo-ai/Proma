# Agent Bridge Race Fix Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Prevent stale renderer loads, duplicate bridge submissions/retries, and lost completion events in the Agent bridge flow.

**Architecture:** Keep renderer load state scoped to the current panel instance and accept only the newest response. Add synchronous in-flight guards in the panel for submit/retry. Register a bridge run identity as soon as `runAgent` receives a queue run generation so preflight completion can resolve the bridge task before the normal start callback.

**Tech Stack:** React 18, Electron IPC, TypeScript, Bun tests.

---

### Task 1: Harden bridge panel async state

**Files:** `apps/electron/src/renderer/components/agent/AgentBridgePanel.tsx`

- Add mounted and request-sequence refs for message/task loads.
- Separate infrequent full message loading from two-second task polling.
- Ignore stale or post-unmount responses and show load failures.
- Add synchronous submit and per-task retry guards with visible retry state.

### Task 2: Preserve completion identity through preflight

**Files:** `apps/electron/src/main/lib/agent-service.ts`

- Register the bridge run identity when a queue run already has `runGeneration`.
- Keep normal `onRunStarted` registration idempotent and preserve completion matching.

### Task 3: Add regression coverage and package patch versions

**Files:** `apps/electron/src/main/lib/agent-bridge-service.test.ts`, `apps/electron/package.json`, `packages/shared/package.json`

- Cover retry re-entry and completion identity handling.
- Increment affected package patch versions.
- Run focused bridge tests, shared tests, and Electron typecheck.
