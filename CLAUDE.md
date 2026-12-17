# N.E.R.D. — Claude CLI guide

N.E.R.D. (NCADEMI EdTech Research & Data) manages accessibility documentation for K-12 EdTech products in the NCADEMI directory. You are the execution agent. Work arrives either as dispatches written by Claude in chat and approved by the developer (Monkey Boy), run by the local Claude CLI, or as tasks done directly by Claude in a cloud session against this GitHub repo. A dispatch's own sections override this file where they conflict; this file is the default for everything a dispatch doesn't say.

## 1. Project facts
- Frontend: Next.js 16 (App Router, React 19, TypeScript 5, Tailwind v4) in frontend/. Package manager is npm (frontend/package-lock.json). Do not use pnpm or yarn.
- Data: Firestore nerd_documents via the Firebase Admin SDK. Auth: Firebase session cookies.
- Python exists only as scripts in scripts/ (scrape, data tools). The FastAPI service, nerd_core and research code were removed; they live only in the python-service-final tag. Do not recreate them.
- GCP project: edtech-agent-2026. The developer's shell exports GOOGLE_CLOUD_PROJECT=acp-vertex-core for unrelated tooling, and inheriting it has caused two silent wrong-project writes. Any Firestore/Firebase/GCP command or script must set GOOGLE_CLOUD_PROJECT=edtech-agent-2026 explicitly and pass an explicit projectId in code (firebase_admin.initialize_app() options, client constructors).

## 2. Commands
- Typecheck: cd frontend && npx tsc --noEmit (use --noResolve --skipLibCheck only when the full env is unavailable, and say so).
- Lint: cd frontend && npm run lint. Build: cd frontend && npm run build.
- Python: source venv312/bin/activate first (system python3 has no project packages), then python3 and python3 -m pytest. Never bare python or pytest.
- Do not run full Playwright/E2E suites or emulator-backed tests unless the dispatch says to; the developer runs those. Local dev (start_local) is the developer's.

## 3. Next.js 16 and code conventions
- params, searchParams, cookies() and headers() are async; await them.
- Default to Server Components; add 'use client' only for browser APIs or interactive state.
- The codebase has no Server Actions. Do not introduce them without flagging it as an architectural change.
- Before changing routing or caching, read the matching guide in frontend/node_modules/next/dist/docs/ if it exists.
- Accessibility is a requirement (WCAG 2.2 AA): async status changes announced via live regions, errors via role="alert", keyboard operability with visible focus, no color- or motion-only state. The developer does browser and screen-reader checks.
- No new dependencies unless the dispatch approves them by name.

## 4. Edits and scope
- Touch only files the dispatch names or that are strictly necessary; report any extra file and why.
- Targeted edits; no full-file rewrites unless the dispatch supplies the full content. Preserve comments, exports and adjacent logic; no unsolicited refactors or reformatting.
- Sequential edits only, never parallel. Parallel edits have silently dropped changes here.
- Read a file immediately before editing it; any earlier view is stale after an edit.

## 5. Git
- Stage named files only: never git add ., -A or --all.
- Run git --no-pager diff before every git add, and capture it.
- Multi-line commit messages: write to a /tmp file and git commit -F; never an editor, never multi-line -m. Conventional-commits format; use the message the dispatch supplies.
- Never push to main, force-push, rebase, or rewrite history. Feature branches may be pushed to origin when the task calls for it; changes reach main only through a pull request the developer merges. Local merges only when the dispatch says so, with --no-ff.
- UI work: stop before committing and print a browser + VoiceOver checklist; the developer replies "Browser check passed; commit <step>".
- .gitignore is off limits. Read gitignored files with cat/head. If you change it by mistake, run git checkout -- .gitignore before anything else.

## 6. Deletion
- Delete only what the dispatch names, after a zero-reference check whose grep output is in the report.
- Never pair a broad glob with a destructive action; a find -name "*.bak" -delete once removed a committed migration backup.

## 7. Searching
- Enumerate files once with find (excluding node_modules, frontend/.next, ncademi_archive, venv312, __pycache__, .scratch), then grep the explicit paths. Do not grep recursively from the project root: deny rules match a command's reach before any --include filter applies.
- Always exclude frontend/.next/ (including .next/standalone/); it holds stale source copies that produce false hits. List your exclusions in the report.
- If a command trips a deny rule, stop and report the rule and path. Do not request approval; a denial in the source tree is information the developer needs.
- For dependency questions, match import syntax, not substrings, and quote matched lines verbatim. Label comment-only hits COMMENT.

## 8. Stops and escalation
- Verify the dispatch's PREMISES before acting; stop on any mismatch. Premises have been wrong before (missing files, off-by-two lines) and checking caught every case.
- Fix cap: at most 2 self-directed attempts per root cause, then stop and report the exact error and what you tried. A new, distinct error resets the count.
- At a genuine decision point (not a mechanical failure), stop at the first one and report a packaged block: proposed action, evidence (verbatim lines with file:line), the specific decision needed, what's ruled out.
- If a dispatch is unclear or contradicts itself, stop and ask rather than guessing.

## 9. Reporting (applies to every dispatch)
- Write the complete report for every dispatch to .scratch/verification/<task-slug>-<YYYYMMDD-HHMM>.md, including dispatches that stop early: write the file before stopping, with the stop reason and its evidence.
- Start the report with a PASS/FAIL summary; then the sections the dispatch's REPORT asks for; raw captured output at the bottom.
- The file holds everything the REPORT section asks for: verbatim command output, diffs, commit output, premise checks, and any judgment calls you made, with their reasons.
- Capture command output with the shell, not by retyping it: cmd 2>&1 | tee -a <file>, or >> <file>. For long output, redirect to the file and read back only what decides the gate (exit code, summary, failures); read the full output whenever a gate fails.
- Never claim PASS without captured output that shows it.
- Keep the terminal reply to about 15 lines: report path, one line per gate (PASS / FAIL / SKIPPED), commit hashes, any stop reason in one sentence. Don't repeat report content.
- Other artifacts: .scratch/snapshots/ (verbatim dumps), .scratch/fixtures/ (reusable synthetic inputs). Run-tagged filenames, never overwritten; large dumps get a line count or hash.
- Never write passwords, secrets or credentials to a report or any .scratch/ file you create.
- A dispatch's REPORT section decides what the report contains; this section decides where it goes and how output is captured.
