# 回声训练室导航与连续练习 Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans and verification-before-completion. This plan implements the user's 11 browser comments and local-first instruction.

**Goal:** Deliver a locally runnable V2.1.2 refinement with consistent navigation, beginner machine practice, positive feedback labels, and continuous rounds.

**Architecture:** Keep React Studio and Java APIs. Reuse the existing audio/transcription/comparison pipeline. Preserve archived reports; create or resume the next attempt with idempotent commands. Use the existing visual language and reusable controls.

**Tech Stack:** React, TypeScript, Tailwind, Java 21, Spring Boot, MySQL, Playwright.

**Spec:** User browser comments 1–11, 2026-12-25. Implementation choices below preserve their requested behavior.

## Global Constraints

- Wide and narrow navigation: 主页、创建、训练、工具箱、记录; same destinations and selected states.
- Remove sidebar identity card, duplicate create-room control, and top return-to-square control.
- 双人练习: 和家人朋友，两人一起练。 单人练习: 一人分饰两角，自己练。
- Positive labels precede existing labels, including self and speaker-to-listener feedback.
- New beginner card starts private machine practice using exactly one short sentence and real submitted recordings.
- Every completed mode has 再来一轮, retaining settings and participants without invitations.
- Local prototype and AI integration verification precede deployment. Never expose credentials or private recordings/transcripts. No local network configuration changes.

## Review Focus

- Duplicate or retried continuation requests must not create multiple rounds or erase reports.
- A listener can continue without reinvitation; both participants converge on current round.
- Refreshing and reopening reports retains labels and access controls.
- Guest beginner entry resumes after nickname login; double clicking creates one room.
- Wide/narrow navigation and action areas remain reachable without horizontal overflow.

## Tasks

- [x] Navigation, copy, duplicate controls, shared feedback options and server validation.
- [x] Room continuation, keyword placement, participant synchronization and report preservation.
- [x] Beginner material/audio, home card, direct route and machine/broadcast continuation.
- [x] Type checks, existing unit/integration suites and focused Playwright regression.
- [x] Local real-provider smoke using synthetic audio, responsive visual inspection and independent review.
- [x] Share local usable prototype and verification record; production deployment remains after local user acceptance.

## Progress

- Baseline is clean release/v2.1.2 at d3446ae in snail-echo-release-v211. Older working copy has unrelated uncommitted changes and is left untouched.
- UI and room flow work delegated to separate agents with non-overlapping ownership.
- Java 50/50 passed including all audio tests. Real beginner ASR/Ark browser flow passed. Navigation at 1366/390/320 passed. See ../2026-12-25-local-verification.md for evidence and scoped limitations.
- Independent review findings fixed: closed broadcast successor recovery, neutral feedback headings, obsolete browser selectors.
