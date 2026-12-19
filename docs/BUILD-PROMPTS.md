# ProofShift — Runbook + bộ prompt cho Tirion

> Luật: **Tirion phải là công cụ chính để build.** File này chỉ là kế hoạch (được phép soạn trước). Mọi dòng code của `proofshift` nên do Tirion viết theo các prompt dưới đây.
> Nhớ bật ghi session của Tirion: dùng các đoạn session này để làm timelapse trong video và làm bằng chứng cho C1.
> Spec gốc: [SPEC-PROOFSHIFT.md](SPEC-PROOFSHIFT.md). Đọc mục 0 trước.

---

## A. Setup máy (WSL2 Ubuntu, khoảng 45 phút)

Chạy trong terminal **WSL Ubuntu**, không phải PowerShell.

```bash
sudo apt update && sudo apt install -y build-essential git jq unzip
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash && source ~/.bashrc
nvm install 22 && node -v            # cần >= 22.18
(type -p gh >/dev/null) || sudo apt install -y gh
gh auth login
curl -fsSL https://raw.githubusercontent.com/tirioncode/tirion/main/install.sh | sh
tirion --version
npm i -g @future-agi/omega && omega setup     # KHÔNG cài gì từ scope @omega/*
```

Kiểm tra tên export của Omega (S0):

```bash
mkdir -p ~/scratch/omega-probe && cd ~/scratch/omega-probe && npm init -y >/dev/null
npm i @future-agi/omega-core@1.5.0
node -e "import('@future-agi/omega-core').then(m=>{const want=['AgentWorkflowRunner','defineWorkflow','toolStep','agentStep','outputStep','CommandSubagentRunner','SubagentSupervisor','FileSubagentSessionStore','createShellSubagentProfile','LocalSandbox','agent','createOmega','createSpendBudgetLedger','createSpendBudgetedModelProvider','OmegaSpendBudgetExceededError'];for(const w of want)console.log((w in m?'OK  ':'MISS')+' '+w)})"
```

Mục nào ra `MISS` thì tìm tên đúng trong `node_modules/@future-agi/omega-core/dist/index.d.ts` và sửa lại mục 0 của spec.

## B. Tạo repo và Sonar

1. Fork `duongnq2798/timber` **tại tag `v5.0.0`** thành repo target, ví dụ `timber-nightshift-target`. Fork thêm một service Express/Fastify nhỏ làm target #2.
2. Tạo repo mới, public, license MIT: `proofshift`.
3. Vào SonarQube Cloud, import cả 3 repo (Project A, B, C) và bật automatic analysis. **Không chỉnh quality gate.**
4. **S1:** ghi lại số issue CODE_SMELL/BUG ≤ MAJOR của Project B vào `notes/spike.md`.
5. **S2:** mở tay 1 PR trivial trên repo target, chờ Sonar comment lên PR, rồi gọi thử:
   ```bash
   curl -s "https://sonarcloud.io/api/qualitygates/project_status?projectKey=<B>&pullRequest=<n>" | jq .
   curl -s "https://sonarcloud.io/api/issues/search?componentKeys=<B>&types=CODE_SMELL,BUG&resolved=false&ps=5" | jq '.total'
   ```
   Hai lệnh trên chạy không token. Nếu bị 401 thì thêm `-H "Authorization: Bearer $SONAR_TOKEN"` và ghi vào spec rằng giám khảo cần token.
6. **S3:** thử Tirion headless thủ công trên 1 issue:
   ```bash
   cd ~/timber-nightshift-target && git worktree add ../wt-probe -b probe
   tirion --prompt "Fix Sonar issue <rule> at <file>:<line>. Change nothing else." \
     --cd ../wt-probe --format result-json --prompt-permission-mode fail-on-ask \
     --timeout 600 2> probe.stderr > probe.json; echo "exit=$?"
   grep -i session probe.stderr | head; jq '{status:.outcome.status, sid:.session_id, cls:.exit_classification}' probe.json
   ```
   Lặp lại lần nữa, lần này nhấn Ctrl+C giữa chừng, rồi chạy `tirion --resume <sid> --prompt "continue"` và ghi lại hành vi. **Chép nguyên văn dòng session trong stderr vào spec**, vì P4 cần dùng.
7. **S4:** đo thời gian `verify_cpu` (chạy `time` cho từng lệnh trong `proofshift.yml`).

---

## C. Prompt cho Tirion (theo thứ tự; xong mỗi prompt thì test và commit)

Quy ước chung, dán vào đầu mỗi prompt, hoặc lưu thành `AGENTS.md` trong repo `proofshift` ở P1:

> Bạn đang build ProofShift theo `docs/SPEC.md` (bản sao của SPEC-PROOFSHIFT.md). TypeScript ESM, Node ≥ 22.18, vitest, eslint. Chỉ import Omega từ `@future-agi/omega-core` / `-sdk` / `-memory`, không bao giờ từ `@omega/*`. Không đưa secrets vào code. Hàm nhỏ, cognitive complexity < 15. Mỗi module có unit test. Chạy `npm test && npm run lint && npm run typecheck` trước khi kết thúc.

**P1 — Khung dự án**
> Tạo khung repo: `package.json` (scripts: build, test, lint, typecheck, crew, plug-test, report), `tsconfig.json`, eslint, vitest, `.env.example` (GITHUB_TOKEN, SONAR_TOKEN tùy chọn, TIRION_BUILD_PROVIDER_PROFILE, TIRION_BUILD_BASE_MODEL, TIRION_VORTEX_*), `.gitignore` (bỏ `.proofshift/`, `.env`), LICENSE MIT, README bản nháp, `AGENTS.md` với quy ước ở trên, và thư mục `src/ test/ runs/ docs/`. Thêm GitHub Action chạy test, lint, typecheck.

**P2 — Config**
> Viết `src/config.ts`: đọc `proofshift.yml` theo schema ở mục 3 của spec, validate bằng zod, báo lỗi rõ ràng. Thêm `proofshift.example.yml` cho 2 target. Test các case: thiếu trường, glob trong `refuse_paths`, giá trị mặc định.

**P3 — Sonar client**
> Viết `src/sonar.ts` dùng REST (fetch): `searchIssues(project, filter)` có phân trang, `getMeasures(project, metrics)`, `getPrGate(project, prNumber)` trả về `OK | ERROR | PENDING | NONE`, `showRule(key)`. Có token thì gửi `Authorization: Bearer`. Gặp 429 thì backoff. Test bằng fetch giả lập với fixture JSON thật lấy từ Spike S2 (lưu trong `test/fixtures/`).

**P4 — Tirion worker**
> Viết `src/tirion.ts`. Tạo profile bằng `createShellSubagentProfile` (command `tirion`, args `--prompt @<file> --cd <wt> --format result-json --prompt-permission-mode fail-on-ask --timeout 900 --max-model-requests 40`, `timeoutMs` 960000, `env` chỉ gồm các biến được phép). Chạy qua `SubagentSupervisor` + `FileSubagentSessionStore(.proofshift/subagents.json)`. Parse stderr để lấy session id ngay khi xuất hiện (định dạng dòng lấy từ Spike S3) và gọi callback `onSession(id)`. Map exit code: 0 ok; 1 failed (tính 1 lần thử); 75 retryable (không tính); 3 unknown-session; 130/143 interrupted. Có hàm `resume(sessionId)`. Test: parser stderr, mapping exit code, dựng args.

**P5 — Git và khóa idempotency**
> Viết `src/git.ts`: `issueKey(sonarKey, file, blobSha)` (sha1, 10 ký tự), `ensureWorktree(repo, key, baseSha)`, `findCommitWithTrailer(branch, key)`, `commitWithTrailers(key, attempt, msg)`, `changedFiles(base, head)`, `assertDiffScope(changed, allowed)`, `findRemoteBranch` / `findOpenPr` (qua `gh`), `rebaseOnto(base)`. Mọi hàm đều idempotent. Test với repo git tạm.

**P6 — State và ledger**
> Viết `src/state.ts`: state machine đúng như mục 5 của spec (kiểu dữ liệu và hàm chuyển trạng thái thuần, báo lỗi khi chuyển sai). Checkpoint ghi ra `.proofshift/checkpoints/<key>.json` theo kiểu ghi file tạm rồi rename. `runs/<date>/ledger.jsonl` chỉ ghi thêm, mỗi dòng có `ts`, `agent`, `key`, `from`, `to`, `detail`. Test tất cả các cạnh chuyển trạng thái và cả việc chuyển trạng thái không hợp lệ.

**P7 — Reconcile**
> Viết `src/reconcile.ts`: với mỗi checkpoint, kiểm tra thực tế theo bảng reconcile ở mục 5 của spec và trả về hành động tiếp theo (`skip | resumeTirion | rerunTirion | adoptPr | pollGate | merge | recreateWorktree`). Ghi log `skipped (already done, verified on remote)`. Đây là phần quan trọng nhất cho pull-the-plug, nên test từng hàng của bảng với git/gh/sonar giả lập.

**P8 — Agent và wiring Omega**
> Viết `src/agents/scout.ts`, `planner.ts`, `fixer.ts`, `verifier.ts` và `src/crew.ts`. Mỗi issue chạy bằng một workflow `defineWorkflow` + `AgentWorkflowRunner`, gồm các step: prepare → tirion → localVerify → openPr → gate → merge. `onEvent` lưu `workflow.checkpointed`; khi khởi động thì `runner.resume`. Scout/Planner/Verifier dùng `agent({handoffs, handoffPolicies})` + `createOmega`. Route "needs-human" có `requireApproval: true`, nên bị chặn và vào Refused. Budget dùng chung qua `createSpendBudgetLedger`, cộng thêm `usage` từ Tirion. Khi gate FAILED: đưa kết quả gate + các issue mới cho Tirion sửa, tối đa 2 vòng. Diff ra ngoài phạm vi thì Refused. Trước khi merge thì rebase rồi verify lại. Thêm `npm run crew -- --config proofshift.yml --hours 7`.

**P9 — plug-test**
> Viết `scripts/plug-test.ts`: chạy crew như tiến trình con, gửi SIGKILL tại một trạng thái chọn bằng `--at` (mặc định ngẫu nhiên), khởi động lại, chờ xong N issue, rồi kiểm tra: không có branch, PR hay commit trùng `ProofShift-Key`; không bước nào đã xong bị chạy lại (dựa vào ledger). In biên bản PASS/FAIL và ghi vào `runs/<date>/plug-test.md`.

**P10 — Morning Report**
> Viết `src/report.ts`: dựng `runs/<date>/morning-report.md` và `.html` (một trang, không phụ thuộc thư viện ngoài, in đẹp) **chỉ từ ledger + Sonar measures**, theo 7 mục ở mục 7 của spec, giọng biên bản bàn giao ca, ngắn và trung thực. Webhook Discord là tùy chọn. Test snapshot với một ledger mẫu.

**P11 — Dọn lỗi Sonar Project A (giữ lại vệt bằng chứng cho C1)**
> Đọc issue của Project A: `tirion` đã kết nối Vortex với Project A, hoặc dùng `curl api/issues/search`. Sửa từng nhóm issue, **mỗi nhóm một commit** có message `sonar: fix <rule> (<n> issues)`. Không squash. Lặp lại cho tới khi gate trên `main` PASSED.

**P12 — README và PRIOR-WORK**
> Hoàn thiện README: ProofShift làm gì, sơ đồ agent, phân vai so với Vortex, cách chạy, cách tự chạy pull-the-plug (`npm run plug-test`), danh sách tool phụ đã dùng (nếu có), bảng Sonar Before → After, link video. Viết `PRIOR-WORK.md`: Timber là repo target bên ngoài (fork tại v5.0.0, không dùng `timber/orchestrator`); ProofShift viết mới trong tuần thi.

---

## D. Đêm chạy thật (22/12, 22:30)

```bash
# WSL: giữ máy thức (Windows: Settings > Power > Never sleep, cắm sạc)
cd ~/proofshift && git pull && npm ci && npm run build
nohup npm run crew -- --config proofshift.yml --hours 7 > runs/$(date +%F)/night-shift.log 2>&1 &
echo $! > .proofshift/pid
```

**Không chạm vào máy cho tới sáng.** Sáng ra chạy `npm run report`, commit thư mục `runs/` và quét secrets (`git diff --cached | grep -iE "token|key|secret"`).

