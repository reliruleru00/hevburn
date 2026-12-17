// 恒星掃戦線の中央のボス（終焉を告げる邂逅）を、元データ（hbr.quest の latest.json の dimension）から DB に入れる。
//
//   node scripts/import-dimension.js            取り込む
//   node scripts/import-dimension.js --check    DB を書き換えず、入れる値だけ表示する
//   node scripts/import-dimension.js --refresh  今日すでに確認していても、latest.json を取得し直す
//   node scripts/import-dimension.js --offline  通信せず、保存済みの latest.json で取り込む
//
// ボスは 1 体（enemy_class 8 のうち、名前がボスの名前か「ボスの名前(」で始まる行のいちばん小さい番号）にまとめ、
// 難易度は enemy_level に、難易度ごとの DP・HP は enemy_level_gauge に入れる（通常の C〜X と、EX1〜EX_MAX）。
// ほかの同じボスの行は消す。
// enemy の行（防御値、DP・HP、耐性、破壊係数）は、初期値の難易度（DEFAULT_LEVEL）の値にする。
// 元データにない EX の値は、サイト（hbr.quest/dimensionbattle）と同じく、前後の 2 つの難易度から直線で計算する。
//
// latest.json の取得は 1 日 1 回まで（scripts/.cache/latest.json に保存。確認した日は state.json の latestCheckedAt）。
// 取り込んだあとは export-data.js で enemyList を出力し、enemy.xlsm の enemy・enemy_gauge シートは「全取得」で DB に合わせる。
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const CACHE_DIR = path.join(__dirname, ".cache");
const STATE_FILE = path.join(CACHE_DIR, "state.json");
const LATEST_FILE = path.join(CACHE_DIR, "latest.json");
const LATEST_URL = "https://master.hbr.quest/v1/latest.json";
const PSQL_ARGS = ["-X", "-w", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1",
    "-h", "localhost", "-d", "postgres", "-U", "postgres", "-f", "-"];

// 恒星掃戦線の enemy_class（src/utils/const.js の ENEMY_CLASS.STELLAR_SWEEP_FRONT）
const ENEMY_CLASS = 8;
// EX モードは EX1〜この数まで
const EX_MAX = 30;
// 敵を選んだときの難易度
const DEFAULT_LEVEL = "X";

// 耐性の名前 → enemy の列
const RESIST_COLUMN = {
    Slash: "physical_1", Stab: "physical_2", Strike: "physical_3",
    Fire: "element_1", Ice: "element_2", Thunder: "element_3", Light: "element_4", Dark: "element_5", Void: "element_0",
};

const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD

async function loadLatest({ refresh, offline }) {
    const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : {};
    const hasCache = fs.existsSync(LATEST_FILE);
    if (offline && !hasCache) throw new Error("保存済みの latest.json がありません。--offline を外して実行してください");
    if (!offline && (refresh || !hasCache || state.latestCheckedAt !== today())) {
        const response = await fetch(LATEST_URL, { signal: AbortSignal.timeout(120000) });
        if (!response.ok) throw new Error(`latest.json を取得できません（${response.status}）`);
        const text = await response.text();
        JSON.parse(text); // 壊れたものを保存しない
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        fs.writeFileSync(LATEST_FILE, text, "utf8");
        state.latestCheckedAt = today();
        fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 4) + "\n", "utf8");
    }
    console.log(`latest.json（最後の確認: ${state.latestCheckedAt ?? "なし"}）`);
    return JSON.parse(fs.readFileSync(LATEST_FILE, "utf8"));
}

// サイトと同じ直線の補間（range = lerp(a, b, invlerp(lo, hi, x))）
const lerp = (a, b, t) => a * (1 - t) + b * t;
const invlerp = (lo, hi, x) => Math.min(1, Math.max(0, (x - lo) / (hi - lo)));

// EX n の値。元データにあればそのまま、なければサイトの区切り（exModeThresholds）の前後から計算する
function exValues(exMode, n) {
    const exact = exMode.find((battle) => battle.d === n);
    const pick = (battle) => ({ stat: battle.rbl[0], dp: battle.dl[0], hp: battle.hl[0] });
    if (exact) return pick(exact);
    const levels = [...new Set(exMode.map((battle) => battle.d))];
    const thresholds = levels.length < 8 ? levels.slice(0, 4) : [1, 4, 7, 99];
    const index = thresholds.findIndex((value, i) => i < thresholds.length - 1 && n > value && n < thresholds[i + 1]);
    if (index < 0) throw new Error(`EX${n} の値を計算できません（元データの難易度: ${levels.join(", ")}）`);
    const lo = exMode.find((battle) => battle.d >= thresholds[index]);
    const hi = exMode.find((battle) => battle.d === thresholds[index + 1]);
    if (!lo || !hi) throw new Error(`EX${n} の計算に使う難易度が元データにありません`);
    const t = invlerp(thresholds[index], thresholds[index + 1], n);
    const a = pick(lo);
    const b = pick(hi);
    return { stat: Math.round(lerp(a.stat, b.stat, t)), dp: Math.round(lerp(a.dp, b.dp, t)), hp: Math.round(lerp(a.hp, b.hp, t)) };
}

function buildLevels(dimension) {
    const central = dimension.central.map((battle) => ({
        name: battle.dn, stat: battle.rbl[0], dp: battle.dl[0], hp: battle.hl[0],
    }));
    const ex = Array.from({ length: EX_MAX }, (_, i) => ({ name: `EX${i + 1}`, ...exValues(dimension.ex_mode, i + 1) }));
    const levels = [...central, ...ex].map((level, i) => ({ no: i + 1, ...level, isDefault: level.name === DEFAULT_LEVEL }));
    if (levels.filter((level) => level.isDefault).length !== 1) throw new Error(`初期値の難易度 ${DEFAULT_LEVEL} が 1 つに決まりません`);
    return levels;
}

// ボスの名前・耐性・破壊係数（中央の最後の難易度の値。難易度で変わらない）
function buildBoss(dimension) {
    const boss = dimension.central[dimension.central.length - 1].bn[0];
    const resist = Object.fromEntries(Object.values(RESIST_COLUMN).map((column) => [column, 100]));
    boss.r.filter(([name]) => RESIST_COLUMN[name]).forEach(([name, value]) => { resist[RESIST_COLUMN[name]] = 100 - value; });
    return { name: boss.n, destruction: boss.d[0], destructionLimit: boss.d[1], resist };
}

const sqlText = (value) => `'${String(value).replace(/'/g, "''")}'`;

function buildSql(boss, levels) {
    const def = levels.find((level) => level.isDefault);
    const like = sqlText(`${boss.name.replace(/[\\%_]/g, "\\$&")}(%`);
    const name = sqlText(boss.name);
    const target = `(select min(enemy_class_no) from enemy where enemy_class = ${ENEMY_CLASS} and (enemy_name = ${name} or enemy_name like ${like}))`;
    const gauges = [...(def.dp > 0 ? [[1, def.dp]] : []), [2, def.hp]];
    return `
begin;
create temp table target as select ${target} as no;
do $$ begin if (select no from target) is null then raise exception 'enemy_class ${ENEMY_CLASS} に ${boss.name} の行がありません'; end if; end $$;
update enemy set enemy_name = ${name}, enemy_stat = ${def.stat}, destruction = ${boss.destruction}, destruction_limit = ${boss.destructionLimit}
     , ${Object.entries(boss.resist).map(([column, value]) => `${column} = ${value}`).join(", ")}
 where enemy_class = ${ENEMY_CLASS} and enemy_class_no = (select no from target);
delete from enemy_gauge where enemy_class = ${ENEMY_CLASS} and enemy_class_no = (select no from target);
insert into enemy_gauge (enemy_class, enemy_class_no, gauge_no, gauge_kind, max_value) values
${gauges.map(([kind, value], i) => `    (${ENEMY_CLASS}, (select no from target), ${i + 1}, ${kind}, ${value})`).join(",\n")};
create temp table removed as select enemy_class_no from enemy
 where enemy_class = ${ENEMY_CLASS} and enemy_class_no <> (select no from target) and (enemy_name = ${name} or enemy_name like ${like});
delete from enemy_gauge where enemy_class = ${ENEMY_CLASS} and enemy_class_no in (select enemy_class_no from removed);
delete from enemy_level_gauge where enemy_class = ${ENEMY_CLASS} and enemy_class_no in (select enemy_class_no from removed);
delete from enemy_level where enemy_class = ${ENEMY_CLASS} and enemy_class_no in (select enemy_class_no from removed);
delete from enemy where enemy_class = ${ENEMY_CLASS} and enemy_class_no in (select enemy_class_no from removed);
delete from enemy_level_gauge where enemy_class = ${ENEMY_CLASS} and enemy_class_no = (select no from target);
delete from enemy_level where enemy_class = ${ENEMY_CLASS} and enemy_class_no = (select no from target);
insert into enemy_level (enemy_class, enemy_class_no, level_no, level_name, enemy_stat, is_default, is_ex) values
${levels.map((level) => `    (${ENEMY_CLASS}, (select no from target), ${level.no}, ${sqlText(level.name)}, ${level.stat}, ${level.isDefault ? 1 : "null"}, ${level.name.startsWith("EX") ? 1 : "null"})`).join(",\n")};
insert into enemy_level_gauge (enemy_class, enemy_class_no, level_no, gauge_no, gauge_kind, max_value) values
${levels.flatMap((level) => [...(level.dp > 0 ? [[1, level.dp]] : []), [2, level.hp]]
        .map(([kind, value], i) => `    (${ENEMY_CLASS}, (select no from target), ${level.no}, ${i + 1}, ${kind}, ${value})`)).join(",\n")};
select 'enemy_class ${ENEMY_CLASS} enemy_class_no ' || (select no from target) || ': ${boss.name.replace(/'/g, "''")}（消した行: '
    || coalesce((select string_agg(enemy_class_no::text, ', ' order by enemy_class_no) from removed), 'なし') || '）';
commit;
`;
}

function execSql(sql) {
    const result = spawnSync("psql", PSQL_ARGS, {
        input: sql,
        encoding: "utf8",
        env: { ...process.env, PGCLIENTENCODING: "UTF8" },
    });
    if (result.error) throw new Error(`psql を実行できません: ${result.error.message}`);
    if (result.status !== 0) throw new Error(result.stderr.trim());
    return result.stdout.replace(/\r\n/g, "\n").split("\n").filter((line) => line !== "");
}

async function main() {
    const args = process.argv.slice(2);
    const unknown = args.filter((arg) => !["--check", "--refresh", "--offline"].includes(arg));
    if (unknown.length > 0) throw new Error(`不明な引数: ${unknown.join(", ")}`);
    const latest = await loadLatest({ refresh: args.includes("--refresh"), offline: args.includes("--offline") });
    const dimension = latest.dimension?.db;
    if (!dimension?.central?.length || !dimension?.ex_mode?.length) throw new Error("latest.json に恒星掃戦線（dimension）のデータがありません");
    console.log(`恒星掃戦線: ${dimension.label}（${dimension.in_date.slice(0, 10)} 〜 ${dimension.out_date.slice(0, 10)}）`);

    const boss = buildBoss(dimension);
    const levels = buildLevels(dimension);
    console.log(`${boss.name}: 破壊係数 ${boss.destruction}、破壊率上限 ${boss.destructionLimit}%、耐性 `
        + Object.entries(boss.resist).filter(([, value]) => value !== 100).map(([column, value]) => `${column} ${value}`).join(" "));
    levels.forEach((level) => console.log(`  ${String(level.no).padStart(2)} ${level.name.padEnd(4)} 防御値 ${level.stat}`
        + `  DP ${level.dp.toLocaleString()}  HP ${level.hp.toLocaleString()}${level.isDefault ? "（初期値）" : ""}`));
    if (args.includes("--check")) {
        console.log("（--check のため DB は書き換えていません）");
        return;
    }
    execSql(buildSql(boss, levels)).forEach((line) => console.log(line));
    console.log("DB に入れました。node scripts/export-data.js enemyList で出力してください");
}

main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
});
