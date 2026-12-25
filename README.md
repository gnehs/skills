# skills

gnehs 的 [Agent Skills](https://agentskills.io/specification) 集合，可使用 [skills CLI](https://github.com/vercel-labs/skills) 安裝到 OpenCode、Claude Code、Codex、Cursor 等 agent。

## Skills

| Skill | 說明 |
| --- | --- |
| [`aina-invoice-manager`](./aina-invoice-manager/) | 在 Aina 從零做出可每日同步的「電子發票管家」：建資料庫、寫資料密集的查詢 APP、用專案密碼管理器登入財政部電子發票平台、以 onnxruntime-web WASM 辨識驗證碼、把載具發票與明細寫進 Aina、設定 cron 排程與同步紀錄。 |

## 安裝

用 skills CLI 安裝全部 skill：

```bash
npx skills add gnehs/skills
```

只安裝指定的 skill：

```bash
npx skills add gnehs/skills --skill aina-invoice-manager
```

也可以手動把 skill 資料夾複製到 agent 的 skills 目錄（例如 `.claude/skills/` 或 `.agents/skills/`）。

## 目錄結構

```
skills/
└── aina-invoice-manager/
    ├── SKILL.md
    └── references/
        ├── aina.json
        ├── package-additions.json
        ├── schema-ops.json
        ├── server/index.ts
        └── src/
            ├── App.tsx
            ├── app.css
            └── main.tsx
```

每個 skill 資料夾都有一份符合規格的 `SKILL.md`，附加的參考檔案放在各自的 `references/` 底下。
