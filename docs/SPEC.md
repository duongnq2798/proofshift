# SPEC — ProofShift: Behavior-Proven Overnight Refactoring Crew

> **Cuộc thi:** WeMakeDevs Night Shift · **Deadline:** 01:29 VN, Thu 24/12/2026 (23:59 IST 23/12)
> **Mục tiêu:** Grand Prize (Best use of both tools) + Best Morning Report.
> **Một câu:** Đội agent trên Omega kéo backlog SonarQube thật của một repo, giao **mọi** thay đổi code cho `tirion --prompt`, và **chỉ merge khi cả hai cổng đều pass**: SonarQube PR Quality Gate + bộ kiểm chứng hành vi tất định của chính repo đó.

Các điểm đánh dấu `[VERIFY]` là giả định chưa kiểm chứng. Phải chốt chúng trong Spike (mục 9) trước khi build.

## 0. Sự thật đã kiểm chứng (19/12) — đọc trước khi build

**Omega**
- Các gói npm hiện tại: `@future-agi/omega-core`, `-sdk`, `-memory`, CLI `@future-agi/omega` (bin `omega`), cùng phiên bản **1.5.0**, cần Node ≥ 22.18.
- ⚠️ **Code trong cookbook import từ `"@omega/core"`.** Đó là tên nội bộ trong monorepo. **Không cài `@omega/*`** (ban tổ chức cảnh báo đỏ, scope đó thuộc bên thứ ba). Khi chép code từ recipe, đổi import thành `@future-agi/omega-core`, rồi kiểm tra tên export bằng `node -e "import('@future-agi/omega-core').then(m=>console.log(Object.keys(m).join('\n')))"`.
- **Checkpoint (recipe 39 `39-crash-safe-workflow`):** `defineWorkflow({id,name,steps})`, các step `toolStep`/`agentStep`/`outputStep`, `new AgentWorkflowRunner({runtime, agents, onEvent})`. Event `workflow.checkpointed` mang `event.checkpoint`. Ghi checkpoint ra đĩa theo kiểu ghi file tạm rồi rename, có `await`. Resume bằng `runner.resume(workflow, {input}, {checkpoint})`. **Step đang chạy dở lúc crash sẽ chạy lại**, nên bắt buộc có idempotency key (khớp với thiết kế ở mục 5).
- **CLI worker (recipe 52):** `createShellSubagentProfile({id, name, command, args, env, timeoutMs})`. Mặc định 120 s, Tirion cần ≥ 900000. Task được đẩy vào **stdin của tiến trình con**, và Tirion nối text từ stdin vào prompt. Chạy bằng `CommandSubagentRunner().run({task, profile, sandbox, trace})`, cho ra `succeeded | failed | timed_out | cancelled` kèm exit code. Bản bền vững dùng `SubagentSupervisor({store: new FileSubagentSessionStore(path)})` với `start/wait/cancel/sweepStaleSessions`. **Omega không tự khởi động lại tiến trình con sau crash**, nên việc reconcile ở mục 5 vẫn là của ta. `LocalSandbox({inheritEnv:false})` chỉ truyền PATH, HOME, temp, nên phải khai báo `env` cho key của provider và `TIRION_VORTEX_*`.
- **Handoff (recipe 45):** `agent({id, instructions, model, handoffs:[...], handoffPolicies:[{toAgentId, requireApproval:true}]})`, `createOmega({providers, agents})`, `app.run(id, input, {maxHandoffs})`. Kết quả có `metadata.handoffChain` / `metadata.handoffBlocked`. Route có `requireApproval` dùng làm nhánh "Needs human" (không ai duyệt trong đêm, nên issue sẽ vào mục Refused của báo cáo sáng).
- **Budget (recipe 09):** `createSpendBudgetLedger({id, policy:{maxRunUsd, priceTable}})` dùng chung qua các lần chạy, kết hợp `createSpendBudgetedModelProvider(model, ledger)`. Vượt trần sẽ ném `OmegaSpendBudgetExceededError`. Ledger này **chỉ đo các lần Omega tự gọi model**. Chi phí Tirion phải cộng tay từ `usage` trong result-json, và giới hạn thêm bằng `--max-model-requests`.
- **Recipe 41 (chạy theo lịch đêm):** dùng CLI `omega durable-task due-run` / `omega worker` với file lịch có `lastRunAt`. Chỉ dùng để quét lại backlog theo nhịp, không phải lõi của hệ thống.

**Tirion**
- **Chạy native trên Windows** (cài bằng PowerShell `install.ps1`, nằm ở `%LOCALAPPDATA%\Programs\tirion`). Linux và macOS cũng được.
- **Session id không có trong luồng JSONL.** Nó được in ra **stderr ngay lúc khởi động** khi dùng định dạng máy, và có lại ở `session_id` trong result-json lúc kết thúc. Cách làm: parse stderr để checkpoint `sessionId` sớm `[VERIFY]` định dạng dòng.
- result-json có: `final_text`, `outcome.status`, `session_id`, `usage`, `exit_classification` ∈ {success, incomplete, failure, permission_fail, structured_output_invalid, budget_cap, connection_lost, cancelled}. Có `--output-schema` để ép output có cấu trúc, `--max-model-requests N`, và `--result-file`.
- Chọn provider/model cho từng lần chạy bằng `--build-provider-profile`, `--build-base-model`, hoặc env `TIRION_BUILD_PROVIDER_PROFILE` / `TIRION_BUILD_BASE_MODEL`.

**SonarQube Cloud**
- Automatic analysis tự phân tích PR trên GitHub. **Gate của PR chỉ xét điều kiện trên new code** (khớp với điểm sửa #1). Việc fork có được phân tích không thì chưa xác nhận `[VERIFY]` (S2).
- REST `api/qualitygates/project_status?pullRequest=` và việc đọc ẩn danh project public **chưa xác nhận** `[VERIFY]` (S2). Tham chiếu: `api-docs.sonarsource.com/content/cloud`.

**Máy của bạn (Windows)**
- Có: Node 24.12, npm 11.6, git 2.39, gh 2.101, WSL 3.0.5.
- **Thiếu: `tirion`, `omega`, `make`, `docker`, `ollama`.**
- **Makefile của Timber dùng `SHELL := /bin/bash` và `make`**, nên **chạy cả crew trong WSL2 (Ubuntu)**: Tirion có bản Linux, Node ≥ 22.18 cài bằng nvm. Thiếu Docker thì Scout dùng REST, không dùng MCP qua Docker.
- **S0 đã chạy xong (19/12) trong WSL distro `timber`** (Ubuntu 24.04, user `eric`, đã có sẵn make/gcc/git/gh/jq):
  - Node **v24.24.0** (default nvm; cũng đã cài thêm v22.24.0).
  - **Tirion 0.5.0.983** ở `~/.local/bin/tirion`, chỉ có CLI. Bản desktop bị bỏ qua vì thiếu `libxkbcommon-x11-0`, nhưng không cần cho headless.
  - **Omega CLI 1.5.0** (`omega`).
  - Probe tại `~/scratch/omega-probe`: **toàn bộ 27 tên export trong mục 0 đều có** trong `@future-agi/omega-core@1.5.0`. Ngoài ra còn có `DurableRunController`, `DurableRunWorker`, `FileDurableRunStore` và `FileWorkflowChildCheckpointStore`.
  - **Chưa làm (cần bạn tự làm, vì cần API key):** `omega setup --provider <vendor>` và cấu hình provider cho Tirion (`tirion` chạy lần đầu, hoặc `$TIRION_HOME/config/user-settings.toml`). Sudo trong distro này cần mật khẩu.
- **S4 đã chạy xong (19/12)** trên `~/nightshift/timber-v5` (tag v5.0.0, commit `6a1305e`). Repo có **300 file TS/TSX, khoảng 74,8 nghìn dòng**, không phải 1.109 file như ước tính trước. Root không dùng npm workspaces; 5 package độc lập là root, model-builder, orchestrator, source-scraper, texture-pipeline.
  - Thời gian (giây): `npm ci` cả 5 package ≈ 50 · lint 12 · typecheck 12 · test root 26 (73 test) · model-builder lint+test 68 · orchestrator lint+test 20 · silhouette mỗi monument ≈ 2–3. **Tổng `verify_cpu` ≈ 2,4 phút**, đạt mục tiêu < 3 phút. Có thể rút ngắn bằng cách chỉ test package bị sửa.
  - ⚠️ **Silhouette gate của `chua-mot-cot` đang FAIL ngay ở baseline** (31 audit, 8 defect). `khue-van-cac` thì PASS (28 audit, 0 defect). Vì vậy **không dùng silhouette gate dạng pass/fail.** Đổi sang **cổng "không hồi quy so với baseline"**: lưu kết quả audit của `baseSha`, rồi yêu cầu sau khi sửa thì tập defect không tăng và không có defect mới. Nếu được, so thêm hash của output hình học (GLB/JSON) giữa base và head: hash giống hệt là bằng chứng mạnh nhất cho "giữ nguyên hành vi". Cập nhật `proofshift.yml`: mỗi lệnh verify khai báo `mode: pass | no-regression`.
  - `make` dùng được trong WSL. Silhouette gate gọi `cd orchestrator && npx tsx src/cli.ts silhouette <monument>` (cần cài deps của orchestrator).
- **Repo mục tiêu đã tạo (19/12):** https://github.com/duongnq2798/timber-nightshift-target (public, `main` = v5.0.0 `6a1305e`, có tag `v5.0.0`). Clone trong WSL ở `~/nightshift/timber-target`.
- **SonarQube Cloud (19/12):** org `duongnq2798` (Free). GitHub App chỉ cài cho đúng 1 repo trên, đã tắt auto-import. **Project B key = `duongnq2798_timber-nightshift-target`**, dùng Automatic analysis, giữ Quality Gate mặc định.
- **S1 đạt (19/12):** 68.924 ncloc · **69 issue mở** (39 CODE_SMELL · 13 BUG · 17 VULNERABILITY; 12 CRITICAL · 49 MAJOR · 8 MINOR · 0 BLOCKER) · cognitive complexity 6365 · reliability D · maintainability A · hotspot 0. Gate trên `main` = **`NONE`** ngay lần phân tích đầu, khớp với điểm sửa #1 (đừng hứa "FAILED → PASSED" trên main).
  - `typescript:S8786` (regex có hiệu năng siêu tuyến tính, nguy cơ ReDoS) × **35**. Nằm chủ yếu trong `orchestrator/src/research/*` và `source-scraper/src/*`. Sửa được, nhưng phải chứng minh regex mới khớp y hệt regex cũ, nên đây là **đất diễn cho cổng hành vi**: Tirion viết thêm test tương đương trên mẫu input thật.
  - `typescript:S2871` (sort không có compare function, **BUG CRITICAL**) × **11**, trong đó **`model-builder/src/hypergraph.ts` ×3** và `model-builder/src/check.ts`. Đổi sang `localeCompare` **có thể đổi thứ tự**, tức có thể đổi output hình học. **Đây là cảnh demo hay nhất:** cổng no-regression/hash bắt được thay đổi, và hệ thống hoặc chứng minh hash giữ nguyên, hoặc từ chối. ⇒ Sửa filter: cho phép BUG CRITICAL đi qua khi có cổng hành vi bảo vệ.
  - `githubactions:S6505/S8543` × 7 (`.github/workflows/ci.yml`) ⇒ cho vào `refuse_paths` (chính sách supply chain của CI cần người quyết). `pythonsecurity:S8707` × 2 (`scripts/gpu/*.py`) ⇒ từ chối (ngoài stack TS). Log injection `S5145` × 4 và `S4036` PATH × 3 ⇒ cho phép, mức ưu tiên thấp.
  - Ứng viên sửa an toàn **≈ 55 issue**. Với 15–25 phút cho mỗi issue, như vậy dư cho 6–7 tiếng, **không cần target #2 để lấp thời gian**. Target #2 chỉ để chứng minh tính tổng quát.
- **S2 đạt (19/12):** PR #1 (chỉ sửa docs: thêm `NIGHTSHIFT.md`, nhánh `spike/s2-pr-gate`, **vẫn để mở**) được Sonar tự phân tích **khoảng 15 giây sau khi push**. Đọc ẩn danh (HTTP 200, không cần token):
  - `api/qualitygates/project_status?projectKey=<B>&pullRequest=<n>` cho ra `NONE` (đang chờ) rồi `OK`/`ERROR`, kèm `conditions` (new_reliability/security/maintainability_rating…).
  - `api/project_pull_requests/list?project=<B>` cho ra `status.qualityGateStatus` + **`commit.sha`**, nên Verifier **xác nhận được gate là của đúng `headSha`** trước khi merge (dùng cho reconcile).
  - `api/measures/component` và `api/issues/search` (có `facets`) cũng đọc ẩn danh được. Giám khảo chạy lại không cần token Sonar.
- **S3 đạt, có 3 điều chỉnh thiết kế (19/12).** Tirion 0.5.0.983, provider `anthropic` (stored key), model `claude-sonnet-5-5`. Log nằm ở `~/nightshift/s3/`.
  - **Run 1** (`typescript:S2871` @ `source-scraper/src/report.ts:69`): `completed/success`, **22 giây, 9 tool call, $0.09**. Diff 1 dòng (`.sort((a,b)=>a.localeCompare(b))`), `npm test` 32/32. Tirion tự nói rõ: thứ tự **có thể** đổi với key khác hoa/thường, và "đã kiểm tra bằng cách đọc, chưa chạy thật". Đây đúng là lý do cần cổng hành vi.
  - **Run 2** (`typescript:S8786` @ `source-scraper/src/clean.ts:115`): `kill -9` cả process group ở giây 15 (lúc Tirion mới đọc file, chưa sửa gì). **Không có service nền nào chạy tiếp**: tiến trình chết hẳn, worktree sạch, 20 giây sau vẫn sạch. Chạy lại đúng lệnh với `--session-id ps-s3-run2 --resume-existing` thì **vào lại đúng phiên `sess_11bcc112de3e3199`**: Tirion tự `git status` trước, rồi sửa regex thành `/(?<=\s)\|(?=\s)/` và thêm 17 test tương đương. Verifier chạy lại `npm test` ra **49/49 pass**.
  - **Điều chỉnh 1 — session id do Omega tự đặt (thay cho việc đọc stderr):** dùng `--session-id <issueKey> --resume-existing`. Id là slug/UUID ≤ 128 ký tự, không được bắt đầu bằng `sess_`. Cùng một lệnh dùng được cho cả lần đầu lẫn sau crash, nên **tự idempotent**. Stderr vẫn in `tirion: session sess_<hex>` và dòng tổng kết có chi phí, chỉ dùng để ghi log.
  - **Điều chỉnh 2 — stdin:** Tirion **nối stdin vào prompt**. Khi chạy từ script thì bắt buộc `< /dev/null`. Lần đầu quên thì Tirion "nuốt" luôn phần còn lại của script. Với `CommandSubagentRunner` (task được ghi vào stdin) thì **đưa toàn bộ prompt qua stdin** và chỉ dùng `--prompt "Do the task given on stdin."`, không dùng cả hai cách cùng lúc.
  - **Điều chỉnh 3 — `fail-on-ask` rất chặt:** lần resume bị `permission_fail` (exit 1), vì Tirion chạy một lệnh shell có command substitution / inline code ("effect cannot be statically bounded"). Trong khi đó `npm test 2>&1 | tail -15` ở run 1 thì được phép. ⇒ (a) prompt quy định **chỉ được chạy đúng lệnh** `npm --prefix <pkg> test` (không pipe, không `$()`, không `node -e`); (b) **Verifier tự chạy `verify_cpu`**, không tin vào kết quả test mà Tirion tự báo; (c) `permission_fail` có diff thì vẫn đưa qua Verifier, không có diff thì tính 1 lần thử. Có thể dùng thêm `--access-profile` cho phép `npm test` `[VERIFY]`. Lỗi kiểu này là **bằng chứng tốt cho "không có người chạm vào"** và nên đưa vào Morning Report.
  - **Sandbox trên WSL:** Tirion cảnh báo sandbox Linux **không bảo vệ được file** (user namespace không có capability, chỉ có seccomp). ⇒ Cô lập bằng worktree + kiểm tra phạm vi diff là **bắt buộc**, đừng dựa vào sandbox. Ghi điều này trung thực trong README.
  - **Chi phí thực tế:** khoảng $0.06–0.10 mỗi lần chạy Tirion (cache đọc tốt). Ước tính đêm chạy thật ≈ 55 issue × (1–2 lần) × ~$0.12 ≈ **$7–13**. Giữ `budget_usd: 15`.
  - Worktree thử nghiệm `~/nightshift/wt/s3-run1`, `s3-run2` (nhánh `proofshift/s3-run*`) **chỉ có ở local, chưa push**. Xóa sau bằng `git worktree remove`.
- Các bản Timber trên máy (`E:\1Hackathon2026\timber-pinned-dff0784`, …) là **bản cũ (tag v2.0.0)**, chưa có orchestrator hay silhouette-gate. Remote đã có tag **`v5.0.0`**, nên fork từ GitHub tại tag đó, rồi kiểm tra lại tên target `make monument/silhouette-gate` trong Makefile của v5 `[VERIFY]`.

---

## 1. Rubric → thiết kế

| Tiêu chí | Cái giám khảo cần thấy | ProofShift đáp ứng bằng |
|---|---|---|
| C1 Tirion + SonarQube (25) | Tirion là công cụ build chính; lỗi Sonar được tìm và sửa có vệt bằng chứng; gate pass trên code thật | Repo `proofshift` build bằng Tirion (giữ log session). Bảng Before → After trên target: số issue, maintainability rating, cognitive complexity. **Ít nhất 1 PR bị gate FAILED → Tirion sửa → PASSED → merge**, còn nguyên trong lịch sử PR. |
| C2 Omega (25) | Vai trò rõ, có bàn giao; không lặp việc sau restart; chạy ≥ 6h, log dễ đọc | 4 agent và các handoff tường minh; state machine cho từng issue có reconcile; khóa idempotency + commit trailer; log JSONL + bản tóm tắt dễ đọc. |
| C3 Hai tool phối hợp (20, tie-break) | **Best:** "Omega agents hand every code change to Tirion, and nothing gets merged until SonarQube passes it." | Code chỉ thay đổi qua `tirion --prompt`. Merge chỉ khi `qualitygate(pullRequest)=OK` **và** `verify_cpu` xanh. Không có đường tắt nào khác. |
| C4 Team thật có để chạy không (20) | Nỗi đau thật; kết quả đủ tin cậy | Cổng chứng minh bảo toàn hành vi; `refuse_paths`; trần ngân sách; tối đa 2 vòng; tổng quát qua `proofshift.yml`, chạy được trên 2 repo khác loại. |
| C5 Demo (10) | ≤ 3 phút: Tirion, Omega, pull-the-plug, Morning Report | Kịch bản ở mục 8. |

---

## 2. Phạm vi và ranh giới IP

- **Repo nộp bài `proofshift`:** tạo mới trong tuần thi, MIT, viết bằng **Tirion (công cụ chính)**. Các tool phụ (ví dụ Claude Code) phải liệt kê trong README. Có SonarQube Cloud **Project A**, gate mặc định PASS trên `main`, không chỉnh gate.
- **Target #1 (flagship):** fork của Timber v5.0.0, có SonarQube Cloud **Project B** (tạo mới trong tuần thi). Timber là **repo mục tiêu bên ngoài**. ProofShift **không import và không dùng `timber/orchestrator`**. Ghi rõ điều này trong `PRIOR-WORK.md`.
- **Target #2 (chứng minh tính tổng quát):** fork của một service Node/TS phổ biến (Express/Fastify). Có SonarQube Cloud **Project C**.
- **Ngoài phạm vi:** Dawn Patch (dependency), Playwright trong đường chạy mặc định, UI web phức tạp.

---

## 3. Cấu hình `proofshift.yml`

```yaml
budget_usd: 8                 # trần cho cả đêm (Omega recipe 09)
max_retries_per_issue: 2      # số vòng Tirion cho mỗi issue, quá thì Refused
pacing:
  sonar_poll_seconds: 30
  sonar_timeout_minutes: 20
targets:
  - name: timber
    repo: <owner>/timber-fork
    sonar_project: <org>_timber-fork
    base_branch: main
    verify_cpu:               # mặc định, không cần trình duyệt; giám khảo chạy lại được
      - npm run lint
      - npm run typecheck
      - npm test -- --workspace {{workspace}}
      - cd model-builder && npm run lint && npm test
      - cd orchestrator && npm run lint && npm test
      - { cmd: "make monument/silhouette-gate MONUMENT=chua-mot-cot", mode: no-regression }  # baseline đang có 8 defect
      - { cmd: "make monument/silhouette-gate MONUMENT=khue-van-cac", mode: pass }
    verify_e2e_optional:      # tắt mặc định (make verify/all có gọi Playwright)
      - npm run test:e2e
    refuse_paths:
      - model-builder/src/roof-surface.ts
      - ".github/workflows/**"   # chính sách CI/supply chain cần người quyết
      - "scripts/gpu/**/*.py"    # ngoài stack TS
      - "**/*.secret*"
    issue_filter:
      types: [CODE_SMELL, BUG, VULNERABILITY]
      max_severity: CRITICAL  # CRITICAL chỉ được qua khi cổng hành vi bảo vệ file đó; BLOCKER thì đưa người duyệt
      priority_rules: [typescript:S2871, typescript:S8786]   # 11 + 35 issue thật (S1)
  - name: express-svc
    repo: <owner>/<express-fork>
    sonar_project: <org>_<express-fork>
    base_branch: main
    verify_cpu: [npm run lint, npm test]
    refuse_paths: ["src/auth/**"]
```

---

## 4. Kiến trúc agent (Omega)

```
 Scout ──handoff──▶ Planner ──handoff──▶ WorktreeFixer ──handoff──▶ InvariantVerifier ──▶ (merge | retry → Fixer | Refused)
   │                                                                                           │
   └──────────────────────────────── MorningReporter ◀── đọc ledger + log ───────────────────────┘
```

| Agent | Input → Output | Tool | Omega |
|---|---|---|---|
| **Scout** | target → danh sách issue thô | Sonar: `search_sonar_issues_in_projects`, `search_security_hotspots`, `get_component_measures` (dự phòng: REST `api/issues/search`, `api/measures/component`) | tool-calling agent |
| **Planner** | issue thô → hàng đợi có ưu tiên + khóa | lọc `refuse_paths`/mức nghiêm trọng; gom các issue cùng file; xếp theo (ít rủi ro, giảm complexity nhiều) | recipe 09 (budget), 46 (planner–solver–verifier) |
| **WorktreeFixer** | 1 issue → 1 commit trên branch riêng | `git worktree`, `tirion --prompt` | recipe 52 (CLI subagent), 39/44 (checkpoint) |
| **InvariantVerifier** | commit → PR → quyết định | `verify_cpu`; `gh pr create/merge`; Sonar `get_project_quality_gate_status` cho PR (REST `api/qualitygates/project_status?pullRequest=`) | handoff ngược về Fixer khi FAIL (recipe 45) |
| **MorningReporter** | ledger → `runs/<date>/morning-report.md` + `.html` | đọc state + log | recipe 41 (lịch đêm) |

**Hợp đồng gọi Tirion (đã xác minh trong docs):**

```
tirion --prompt "Do the task given on stdin." \      # prompt đầy đủ đi qua stdin (CommandSubagentRunner)
  --cd <worktree> \
  --session-id ps-<issueKey> --resume-existing \     # Omega tự đặt id: cùng lệnh dùng cho lần đầu và sau crash
  --build-provider-profile anthropic --build-base-model claude-sonnet-5-5 \
  --format result-json --result-file .proofshift/tirion/<key>.json \
  --prompt-permission-mode fail-on-ask \
  --timeout 900 --max-model-requests 40
```

- Session id **do Omega tự đặt** (`ps-<issueKey>`) và được ghi vào checkpoint **trước khi** gọi Tirion. Sau crash, chạy lại đúng lệnh cũ (`--resume-existing`) là vào lại phiên (đã kiểm chứng ở S3). `session_id` (`sess_…`) trong result-json chỉ dùng để ghi log.
- Thêm `--max-model-requests 40` và (tùy chọn) `--output-schema` để Tirion trả về `{changed_files, summary, confidence}`.
- Xử lý exit code: `0` sang bước verify · `1` tính 1 lần thất bại · `75` chạy lại, không tính lần thất bại · `143/130` coi như bị ngắt và đi vào reconcile · `3` session không tồn tại thì reset worktree.
- Prompt gồm: rule key + đoạn mô tả rule (`show_rule`), file/dòng, giới hạn *"chỉ sửa issue này, không đổi hành vi, không đụng file ngoài X"*, và yêu cầu chạy `verify_cpu` trước khi kết thúc.
- Kết nối Vortex với **Project B/C** để pha Guide/Verify/Solve của Tirion chạy ngay trong vòng sửa (`TIRION_VORTEX_*`).

**Phân vai so với Vortex (phải nói rõ trong README và video):** Vortex sửa những issue *do chính thay đổi của Tirion tạo ra* trong một lần chạy. ProofShift làm những việc Vortex không làm: chọn **backlog có sẵn** để xử lý, chạy nhiều giờ, cô lập mỗi issue một worktree, chặn merge bằng cổng hành vi, từ chối có chính sách, chịu được crash, theo dõi ngân sách, và viết báo cáo.

---

## 5. State machine và pull-the-plug

Khóa idempotency cho mỗi issue: `key = sha1(sonarIssueKey + ":" + filePath + ":" + baseBlobSha)[:10]`.
- Branch tất định: `proofshift/<key>`.
- Commit trailer: `ProofShift-Key: <key>` và `ProofShift-Attempt: <n>`.

```
QUEUED → WORKTREE_READY → TIRION_RUNNING{sessionId,attempt} → LOCAL_VERIFIED
      → PR_OPEN{prNumber,headSha} → SONAR_PENDING → GATE_PASSED → MERGED
                                              ↘ GATE_FAILED → (attempt<2 ? TIRION_RUNNING : REFUSED)
LOCAL_VERIFY_FAILED → (attempt<2 ? TIRION_RUNNING : REFUSED)
```

**Reconcile khi khởi động lại.** Đối chiếu từng trạng thái với thực tế, không tin mù vào checkpoint:

| State lưu | Kiểm tra thực tế | Hành động |
|---|---|---|
| WORKTREE_READY | worktree có tồn tại? HEAD = baseSha? | không có thì tạo lại |
| TIRION_RUNNING | branch đã có commit mang trailer `<key>`? | có thì sang LOCAL_VERIFIED; không thì `tirion --resume <sessionId>`; nếu exit 3 thì `git reset --hard baseSha` và chạy lại (crash **không** tính là một lần thử) |
| LOCAL_VERIFIED | remote đã có branch hoặc PR? | có thì nhận PR cũ, **không tạo trùng** |
| PR_OPEN / SONAR_PENDING | PR còn mở? gate đã có kết quả cho `headSha`? | tiếp tục poll |
| GATE_PASSED | PR đã merge? | đã merge thì đánh dấu MERGED; chưa thì merge |
| MERGED / REFUSED | — | bỏ qua, ghi log `skipped (already done, verified on remote)` |

- Lưu trữ: mỗi issue là một workflow Omega (`AgentWorkflowRunner`). Checkpoint (`workflow.checkpointed`) được ghi xuống `.proofshift/checkpoints/<key>.json`, kèm `FileSubagentSessionStore` cho các phiên Tirion, và ledger `runs/<date>/ledger.jsonl` (chỉ ghi thêm). Khi khởi động: `supervisor.sweepStaleSessions()` → chạy reconcile theo bảng trên → `runner.resume(...)`.
- Script `npm run plug-test`: chạy crew, gửi SIGKILL vào một bước ngẫu nhiên (có tùy chọn `--at TIRION_RUNNING`), khởi động lại, rồi kiểm tra: không có branch, PR hay commit trùng; số bước lặp = 0. Script in ra biên bản kiểm tra.

---

## 6. Khả năng giám khảo chạy lại (top finalist)

- Project Sonar để **public**, nên Scout và Verifier đọc được REST mà không cần token. Chỉ việc merge và mở PR mới cần `GITHUB_TOKEN` của giám khảo trên fork của họ.
- Tirion có thể dùng Ollama (local), ghi trong `.env.example`.
- `verify_cpu` không cần trình duyệt; đo và ghi thời gian chạy thật vào README `[VERIFY]`.
- `npm run plug-test -- --target express-svc` là đường nhanh nhất cho giám khảo (repo nhỏ).

---

## 7. Morning Report (nhắm giải AirPods)

`runs/<date>/morning-report.md`, một bản `.html` một trang, và (tùy chọn) gửi Discord webhook. Viết theo giọng **biên bản bàn giao ca**, ngắn và trung thực.

1. **Dòng đầu:** `Ca đêm 6h41m · 14 issue đã sửa & merge · 3 từ chối · 1 lần bị kill lúc 03:12, hồi phục sạch · $3.12`
2. **Đã ship:** bảng PR (issue → rule → Δcomplexity → kết quả gate → cổng hành vi), kèm link.
3. **Trước → Sau** cho từng target: số issue, maintainability rating, cognitive complexity (số thật lấy từ `api/measures`).
4. **Gãy và tự hồi phục:** dòng thời gian crash/retry, PR bị gate FAILED và được sửa thế nào.
5. **Không dám đụng:** `refuse_paths`, issue quá 2 vòng, BLOCKER/CRITICAL, mỗi mục kèm lý do một câu.
6. **Hóa đơn:** số lần gọi Tirion, token/chi phí, thời gian chờ Sonar, % thời gian thực sự làm việc.
7. **Cần bạn:** tối đa 3 việc, mỗi việc một nút hoặc link.

Báo cáo dựng hoàn toàn từ ledger. Không con số nào được viết tay.

---

## 8. Demo video (≤ 2:50)

| Thời điểm | Cảnh |
|---|---|
| 0:00–0:15 | Morning Report dòng đầu. Bài toán: "để AI refactor qua đêm thì sợ nhất là sai hành vi". |
| 0:15–0:40 | Tirion build ProofShift (đoạn timelapse session) và SonarQube Project A PASSED. |
| 0:40–1:20 | Omega: Scout → Planner → Fixer gọi `tirion --prompt` → Verifier: `verify_cpu` + silhouette gate → PR gate **FAILED** → Tirion sửa → **PASSED** → merge. |
| 1:20–2:05 | **Pull-the-plug trực tiếp:** kill lúc TIRION_RUNNING → khởi động lại → reconcile log hiện "issues 1–6 skipped (verified on remote)", resume session, 0 bản trùng. |
| 2:05–2:35 | Log đêm 6h+ (đầu/cuối có timestamp) và Before → After trên Sonar Project B. |
| 2:35–2:50 | Mục "không dám đụng" + `proofshift.yml` chạy trên repo thứ 2 (tính tổng quát). |

---

## 9. Spike đầu tiên (khoảng 3 tiếng, chiều 21/12) — quyết định đi/dừng

| # | Việc | Pass khi | Nếu fail |
|---|---|---|---|
| S0 (45m) | Trong WSL2 Ubuntu: nvm + Node 22.18+, `build-essential` (make), gh, cài Tirion bản Linux, `npm i -g @future-agi/omega`, `omega setup`. In danh sách export của `@future-agi/omega-core` và đối chiếu với tên trong mục 0 | Có đủ `AgentWorkflowRunner`, `CommandSubagentRunner`, `SubagentSupervisor`, `createOmega`, `createSpendBudgetLedger` | Chép tên đúng từ `dist/index.d.ts` vào spec |
| S1 (1h) | Đưa fork Timber lên SonarQube Cloud (automatic analysis), đếm issue CODE_SMELL/BUG ≤ MAJOR ngoài `refuse_paths` | ≥ 20 issue sửa an toàn được | Thêm target #2 sớm, hoặc chọn repo phụ lớn hơn |
| S2 (45m) | Mở 1 PR tay trên fork, xác nhận Sonar phân tích PR và `api/qualitygates/project_status?pullRequest=` trả kết quả | có trạng thái gate cho PR | Bật phân tích bằng GitHub Actions (`sonarqube-scan-action`) |
| S3 (45m) | Omega recipe 52 gọi `tirion --prompt ... --format result-json --prompt-permission-mode fail-on-ask` trên 1 issue; lấy `session_id`; kill rồi `--resume` | sửa được + resume được | Bỏ resume, dùng phương án reset worktree về baseSha |
| S4 (30m) | Đo `verify_cpu` trên Timber v5 (trong WSL); thử SonarQube MCP qua Vortex (máy không có Docker) | verify < 3 phút; MCP trả issue | Scout và Verifier dùng REST; MCP chỉ dùng bên trong Tirion qua Vortex |

---

## 10. Sprint (sau khi nộp Fireworks)

**21/12 chiều–tối:** đăng ký, star `future-agi/omega`, tạo repo `proofshift` và Project A, chạy Spike S1–S4, khung `omega init` và `proofshift.yml`.

**22/12 ngày:**
1. Scout + Planner + ledger.
2. WorktreeFixer + state machine + reconcile.
3. Verifier (verify_cpu, PR, gate, merge, vòng retry).
4. `plug-test`.
5. MorningReporter.
6. Đẩy code lên `main`, để Sonar Project A bắt lỗi, dùng Tirion sửa cho tới khi PASSED (giữ nguyên commit, không squash).

**22/12 22:30 → 23/12 06:00:** chạy thật ≥ 6.5 giờ trên cả hai target. Tắt chế độ ngủ của máy và bật keep-awake. Không chạm tay vào máy.

**23/12:** kiểm tra log, commit `runs/`, quét secrets, quay video, đăng X và LinkedIn, điền feedback form, **nộp trước 22:00 VN** (dư 3.5 giờ).

---

## 11. Checklist tuân thủ luật

- [ ] Repo public, MIT, README (agent làm gì, cách chạy, danh sách tool phụ), `.env.example`, không có secrets.
- [ ] Project A gate mặc định của sự kiện PASS trên `main`; không chỉnh gate.
- [ ] `runs/` chứa log ≥ 6 giờ có timestamp thật, đầu và cuối; trong lúc chạy không có thao tác người (`fail-on-ask`).
- [ ] Video ≤ 3 phút có đủ Tirion, Omega, pull-the-plug và Morning Report.
- [ ] Đã gửi feedback form về Tirion và Omega.
- [ ] Chỉ cài các gói `@future-agi/omega-*` (không dùng scope `@omega`).
- [ ] `PRIOR-WORK.md`: Timber là target bên ngoài; ProofShift viết mới trong tuần thi.

## 12. Rủi ro chính

| Rủi ro | Giảm thiểu |
|---|---|
| Backlog quá mỏng cho 6 giờ | Target #2; issue nào bị Refused cũng vẫn được ghi báo cáo; không độn việc giả |
| Gate PR không bao giờ FAILED nên thiếu câu chuyện "red → green" | Ghi lại tự nhiên lần FAILED đầu tiên khi build; không cố tình tạo lỗi |
| Tirion sửa lan ra ngoài phạm vi | Kiểm diff: chỉ chấp nhận khi file đổi ⊆ file của issue (cộng test), nếu không thì từ chối |
| Main của target trôi trong đêm | Rebase trước khi merge rồi chạy lại verify |
| Chi phí LLM | `budget_usd`; dùng model rẻ cho issue dễ |

