// 更新履歴（src/data/changeLog.js）の、まだ公開していない履歴の日付を今日にする。
// sync-src.ps1 が、本番用へコピーする前に実行する。
//
//   node scripts/date-change-log.js           日付を書き換える
//   node scripts/date-change-log.js --check   書き込まず、対象だけ表示
//
// 本番用リポジトリの最新のコミットにある id を「公開済み」とする（本番用のフォルダは読むだけ）。
// 本番用でコミットするまでは未公開のままなので、同期し直せばその日の日付になる。
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "src", "data", "changeLog.js");
const PRODUCTION_DIR = path.join(__dirname, "..", "..", "damage-calculator");
// 履歴の 1 行。id と日付だけを読む
const ENTRY = /^(\s*\{ id: (\d+), date: ")([^"]*)(")/gm;

function publishedIds() {
    const result = spawnSync("git", ["-C", PRODUCTION_DIR, "show", "HEAD:src/data/changeLog.js"], { encoding: "utf8" });
    if (result.error) throw new Error(`git を実行できません: ${result.error.message}`);
    if (result.status !== 0) throw new Error(`本番用の更新履歴を読めません: ${result.stderr.trim()}`);
    const ids = [...result.stdout.matchAll(ENTRY)].map((entry) => Number(entry[2]));
    // 読み方が合わないまま、公開済みの日付を書き換えない
    if (ids.length === 0) throw new Error("本番用の更新履歴に id が見つかりません");
    return new Set(ids);
}

// 端末の時刻での今日（YYYY-MM-DD）
function today() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function main() {
    const check = process.argv.includes("--check");
    const published = publishedIds();
    const date = today();
    const oldText = fs.readFileSync(FILE, "utf8");
    const targets = [];
    const newText = oldText.replace(ENTRY, (line, head, id, oldDate, tail) => {
        if (published.has(Number(id))) return line;
        targets.push(oldDate === date ? `${id}（${date}）` : `${id}（${oldDate} → ${date}）`);
        return head + date + tail;
    });
    console.log(targets.length === 0 ? "更新履歴: 未公開のものはありません" : `更新履歴: 未公開 ${targets.length} 件 id ${targets.join("、")}`);
    if (newText === oldText) return;
    if (check) {
        console.log("（--check のため書き込みなし）");
        return;
    }
    fs.writeFileSync(FILE, newText, "utf8");
    console.log("日付を変えたので、開発用でも src/data/changeLog.js をコミットしてください");
}

try {
    main();
} catch (e) {
    console.error(e.message);
    process.exitCode = 1;
}
